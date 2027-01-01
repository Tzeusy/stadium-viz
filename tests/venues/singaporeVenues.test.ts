import { describe, expect, it } from 'vitest';
import {
  buildAcousticProxyMesh,
  intersectRayMesh,
  OCTAVE_BANDS_HZ,
  simulateSeatAcoustics,
  synthesizeBinauralRir,
  type AcousticRuntimeConfig,
} from '../../src/acoustics';
import { createSingaporeIndoorStadium } from '../../src/venues/singaporeIndoorStadium';
import { createSingaporeNationalStadium } from '../../src/venues/singaporeNationalStadium';
import type { AcousticPreset, VenueDefinition } from '../../src/venues/types';

function presetToConfig(preset: AcousticPreset): AcousticRuntimeConfig {
  return {
    canopyHeightM: preset.canopyHeightM,
    chamberDoorOpenness: preset.chamberDoorOpenness,
    bannerAbsorption: preset.bannerAbsorption,
    roofOpenRatio: preset.roofOpenRatio,
    soundSourceMode: preset.soundSourceMode,
  };
}

function assertNoSeatOverlaps(venue: VenueDefinition, minSepM = 0.45): void {
  const cellSize = 0.5;
  const grid = new Map<string, number[]>();
  const minSepSq = minSepM * minSepM;
  let minObservedSq = Infinity;

  for (let i = 0; i < venue.seats.length; i++) {
    const p = venue.seats[i]!.position;
    const cx = Math.floor(p.x / cellSize);
    const cy = Math.floor(p.y / cellSize);
    const cz = Math.floor(p.z / cellSize);

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const key = `${cx + dx},${cy + dy},${cz + dz}`;
          const neighbors = grid.get(key);
          if (!neighbors) continue;
          for (const j of neighbors) {
            const q = venue.seats[j]!.position;
            const d2 =
              (p.x - q.x) ** 2 + (p.y - q.y) ** 2 + (p.z - q.z) ** 2;
            if (d2 < minObservedSq) minObservedSq = d2;
            expect(
              d2,
              `[${venue.id}] Seats ${venue.seats[i]!.id} and ${venue.seats[j]!.id} overlap (dist=${Math.sqrt(d2).toFixed(3)}m)`,
            ).toBeGreaterThanOrEqual(minSepSq);
          }
        }
      }
    }

    const selfKey = `${cx},${cy},${cz}`;
    const bucket = grid.get(selfKey);
    if (bucket) {
      bucket.push(i);
    } else {
      grid.set(selfKey, [i]);
    }
  }

  expect(Math.sqrt(minObservedSq)).toBeGreaterThanOrEqual(minSepM);
}

function assertSharedVenueInvariants(venue: VenueDefinition): void {
  const { widthM, minZM, maxZM, ceilingHeightM } = venue.dimensions;
  const halfW = widthM / 2;

  // Frozen shared constants
  expect(Object.isFrozen(venue.dimensions)).toBe(true);
  expect(Object.isFrozen(venue.stage)).toBe(true);
  expect(Object.isFrozen(venue.balconies)).toBe(true);
  expect(Object.isFrozen(venue.architecture)).toBe(true);
  expect(Object.isFrozen(venue.surfaceMaterials)).toBe(true);
  expect(Object.isFrozen(venue.acousticPresets)).toBe(true);

  // Unique IDs, contiguous instanceIndex, valid defaultSeatId, tier counts
  const seenIds = new Set<string>();
  for (let i = 0; i < venue.seats.length; i++) {
    const seat = venue.seats[i]!;
    expect(seenIds.has(seat.id)).toBe(false);
    seenIds.add(seat.id);
    expect(seat.instanceIndex).toBe(i);

    // Physical bounds & map2D invariants
    expect(Math.abs(seat.position.x)).toBeLessThan(halfW);
    expect(seat.position.z).toBeGreaterThan(minZM);
    expect(seat.position.z).toBeLessThan(maxZM);
    expect(seat.position.y).toBeGreaterThanOrEqual(0);
    expect(seat.eyePosition.y).toBeCloseTo(seat.position.y + 1.18, 2);
    expect(seat.eyePosition.y).toBeLessThan(ceilingHeightM - 2.0);
    expect(seat.sightline.distanceToStageM).toBeGreaterThan(4.0);
    expect(seat.map2D.x).toBeGreaterThanOrEqual(0);
    expect(seat.map2D.x).toBeLessThanOrEqual(1);
    expect(seat.map2D.y).toBeGreaterThanOrEqual(0);
    expect(seat.map2D.y).toBeLessThanOrEqual(1);

    if (seat.sightline.underOverhang) {
      expect(seat.sightline.overhangClearanceM).not.toBeNull();
      expect(seat.sightline.overhangClearanceM!).toBeGreaterThan(1.5);
    } else {
      expect(seat.sightline.overhangClearanceM).toBeNull();
    }
  }

  expect(seenIds.has(venue.defaultSeatId)).toBe(true);
  expect(venue.capacity.total).toBe(venue.seats.length);
  expect(venue.capacity.standard + venue.capacity.choir).toBe(
    venue.capacity.total,
  );

  const tierSum = venue.tiers.reduce((acc, tier) => {
    const actual = venue.seats.filter((s) => s.tierId === tier.id).length;
    expect(tier.seatCount).toBe(actual);
    expect(actual).toBeGreaterThan(0);
    return acc + tier.seatCount;
  }, 0);
  expect(tierSum).toBe(venue.capacity.total);

  // Sound source unit direction vectors & weight sums == 1.0
  const sourceGroups = [
    venue.stage.orchestraSources,
    venue.stage.soloSources,
    venue.stage.paSources,
  ];
  for (const group of sourceGroups) {
    expect(group.length).toBeGreaterThan(0);
    const weightSum = group.reduce((acc, src) => acc + src.weight, 0);
    expect(weightSum).toBeCloseTo(1.0, 5);
    for (const src of group) {
      const len = Math.hypot(
        src.direction.x,
        src.direction.y,
        src.direction.z,
      );
      expect(len).toBeCloseTo(1.0, 6);
    }
  }

  // Acoustic presets bounded
  for (const preset of venue.acousticPresets) {
    expect(preset.canopyHeightM).toBeNull();
    expect(preset.chamberDoorOpenness).toBeGreaterThanOrEqual(0);
    expect(preset.chamberDoorOpenness).toBeLessThanOrEqual(1);
    expect(preset.bannerAbsorption).toBeGreaterThanOrEqual(0);
    expect(preset.bannerAbsorption).toBeLessThanOrEqual(1);
    expect(preset.roofOpenRatio).toBeGreaterThanOrEqual(0);
    expect(preset.roofOpenRatio).toBeLessThanOrEqual(1);
  }
}

describe('Singapore Indoor Stadium venue model', () => {
  it('satisfies architectural metadata, capacity, determinism, and hard geometry invariants', () => {
    const first = createSingaporeIndoorStadium();
    const second = createSingaporeIndoorStadium();

    expect(first).toEqual(second);
    expect(first.id).toBe('singapore-indoor-stadium');
    expect(first.name).toBe('Singapore Indoor Stadium');
    expect(first.city).toBe('Singapore');
    expect(first.country).toBe('Singapore');
    expect(first.enclosureType).toBe('domed-arena');
    expect(first.canopy).toBeNull();
    expect(first.architecture.wallTreatment).toBe('acoustic-baffles');
    expect(first.architecture.stageShape).toBe('end-stage');
    expect(first.architecture.rearStageFeature).toBe('led-wall');
    expect(first.dimensions).toEqual({
      widthM: 76,
      minZM: -26,
      maxZM: 56,
      ceilingHeightM: 32,
      hallVolumeM3: 145000,
      reverbChamberVolumeM3: 0,
    });
    expect(first.balconies.length).toBeGreaterThanOrEqual(1);
    expect(first.balconies.some((b) => b.tierId === 'upper-bowl')).toBe(true);
    expect(first.capacity.total).toBeGreaterThanOrEqual(1600);
    expect(first.capacity.total).toBeLessThanOrEqual(2000);
    expect(first.tiers.map((t) => t.id)).toEqual([
      'arena-floor',
      'lower-bowl',
      'upper-bowl',
    ]);

    assertSharedVenueInvariants(first);
    assertNoSeatOverlaps(first, 0.45);
  });

  it('models real upper-bowl overhangs over rear lower-bowl rows and clear elevated sightlines', () => {
    const venue = createSingaporeIndoorStadium();

    const floorSeats = venue.seats.filter((s) => s.tierId === 'arena-floor');
    const lowerBowlSeats = venue.seats.filter((s) => s.tierId === 'lower-bowl');
    const upperBowlSeats = venue.seats.filter((s) => s.tierId === 'upper-bowl');

    expect(floorSeats.every((s) => !s.sightline.underOverhang)).toBe(true);

    const lowerUnder = lowerBowlSeats.filter((s) => s.sightline.underOverhang);
    const lowerOpen = lowerBowlSeats.filter((s) => !s.sightline.underOverhang);
    expect(lowerUnder.length).toBeGreaterThan(100);
    expect(lowerOpen.length).toBeGreaterThan(100);
    expect(
      lowerUnder.every(
        (s) =>
          s.sightline.overhangClearanceM !== null &&
          s.sightline.overhangClearanceM > 1.5,
      ),
    ).toBe(true);

    expect(upperBowlSeats.every((s) => !s.sightline.underOverhang)).toBe(true);
    expect(upperBowlSeats.every((s) => s.facingPitchRad < 0)).toBe(true);
  });

  it('runs cleanly through simulateSeatAcoustics across presets and seating tiers', () => {
    const venue = createSingaporeIndoorStadium();
    const concertPreset = venue.acousticPresets.find(
      (p) => p.id === 'concert-pa',
    )!;
    const unpluggedPreset = venue.acousticPresets.find(
      (p) => p.id === 'acoustic-unplugged',
    )!;

    expect(concertPreset).toBeDefined();
    expect(unpluggedPreset).toBeDefined();
    expect(concertPreset.roofOpenRatio).toBe(0);
    expect(concertPreset.bannerAbsorption).toBeCloseTo(0.35, 3);
    expect(concertPreset.targetRt60Sec).toBeCloseTo(2.1, 2);
    expect(unpluggedPreset.bannerAbsorption).toBeCloseTo(0.75, 3);
    expect(unpluggedPreset.targetRt60Sec).toBeCloseTo(1.65, 2);

    const floorSeat = venue.seats.find((s) => s.id === 'AF-D-15')!;
    const lowerUnderSeat = venue.seats.find(
      (s) => s.tierId === 'lower-bowl' && s.sightline.underOverhang,
    )!;
    const upperRearSeat = venue.seats.find((s) => s.id === 'UB-C-F-17')!;

    const concertCfg = presetToConfig(concertPreset);
    const unpluggedCfg = presetToConfig(unpluggedPreset);

    const mesh = buildAcousticProxyMesh(venue, concertCfg);
    expect(mesh.triangles.some((t) => t.role === 'canopy')).toBe(false);
    expect(mesh.triangles.some((t) => t.role === 'balcony')).toBe(true);

    // Every seat's overhang flag must match actual 3D upward ray intersection against proxy mesh
    for (const seat of venue.seats) {
      const upHit = intersectRayMesh(
        seat.eyePosition,
        { x: 0, y: 1, z: 0 },
        200,
        mesh,
      );
      expect(upHit).not.toBeNull();
      expect(upHit!.role).toBe(
        seat.sightline.underOverhang ? 'balcony' : 'ceiling',
      );
    }

    const simFloor = simulateSeatAcoustics(venue, floorSeat, concertCfg, {
      seed: 101,
      rayCount: 200,
      proxyMesh: mesh,
    });
    const simUnder = simulateSeatAcoustics(venue, lowerUnderSeat, concertCfg, {
      seed: 101,
      rayCount: 200,
      proxyMesh: mesh,
    });
    const simUpper = simulateSeatAcoustics(venue, upperRearSeat, concertCfg, {
      seed: 101,
      rayCount: 200,
      proxyMesh: mesh,
    });
    const simUnplugged = simulateSeatAcoustics(venue, floorSeat, unpluggedCfg, {
      seed: 101,
      rayCount: 200,
    });

    for (const res of [simFloor, simUnder, simUpper, simUnplugged]) {
      expect(res.analysis.rt60ByBandSec.length).toBe(OCTAVE_BANDS_HZ.length);
      expect(Number.isFinite(res.analysis.rt60MidSec)).toBe(true);
      expect(res.analysis.rt60MidSec).toBeGreaterThan(1.0);
      expect(res.analysis.rt60MidSec).toBeLessThan(3.0);
      expect(Number.isFinite(res.analysis.c80Db)).toBe(true);
      expect(Number.isFinite(res.analysis.drrDb)).toBe(true);
      expect(res.analysis.overallScore).toBeGreaterThanOrEqual(0);
      expect(res.analysis.overallScore).toBeLessThanOrEqual(100);
    }

    // Floor seat is closer and more direct than upper bowl rear
    expect(simFloor.analysis.directArrivalMs).toBeLessThan(
      simUpper.analysis.directArrivalMs,
    );
    expect(simFloor.analysis.drrDb).toBeGreaterThan(simUpper.analysis.drrDb);

    // Under-overhang lower bowl has reduced overhead sky/ceiling visibility
    expect(simUnder.analysis.overheadVisibility).toBeLessThan(
      simFloor.analysis.overheadVisibility,
    );

    // Unplugged preset with heavier acoustic banners lowers arena RT60
    expect(simUnplugged.analysis.rt60MidSec).toBeLessThan(
      simFloor.analysis.rt60MidSec - 0.15,
    );

    const rir = synthesizeBinauralRir(simFloor, {
      sampleRate: 44100,
      seed: 101,
    });
    expect(rir.left.length).toBeGreaterThan(4410);
    expect(rir.left.every((v) => Number.isFinite(v))).toBe(true);
    expect(rir.right.every((v) => Number.isFinite(v))).toBe(true);
  });
});

describe('Singapore National Stadium venue model', () => {
  it('satisfies architectural metadata, capacity, determinism, and hard geometry invariants', () => {
    const first = createSingaporeNationalStadium();
    const second = createSingaporeNationalStadium();

    expect(first).toEqual(second);
    expect(first.id).toBe('singapore-national-stadium');
    expect(first.name).toBe('Singapore National Stadium');
    expect(first.city).toBe('Singapore');
    expect(first.country).toBe('Singapore');
    expect(first.enclosureType).toBe('retractable-roof');
    expect(first.canopy).toBeNull();
    expect(first.architecture.wallTreatment).toBe('concrete-bowl');
    expect(first.architecture.stageShape).toBe('end-stage');
    expect(first.architecture.rearStageFeature).toBe('led-wall');
    expect(first.dimensions).toEqual({
      widthM: 112,
      minZM: -30,
      maxZM: 92,
      ceilingHeightM: 54,
      hallVolumeM3: 480000,
      reverbChamberVolumeM3: 0,
    });
    expect(first.balconies.map((b) => b.tierId)).toEqual([
      'mid-tier',
      'upper-tier',
    ]);
    expect(first.capacity.total).toBeGreaterThanOrEqual(1800);
    expect(first.capacity.total).toBeLessThanOrEqual(2200);
    expect(first.tiers.map((t) => t.id)).toEqual([
      'pitch-floor',
      'lower-tier',
      'mid-tier',
      'upper-tier',
    ]);

    assertSharedVenueInvariants(first);
    assertNoSeatOverlaps(first, 0.45);
  });

  it('models multi-tier overhangs on back rows of lower-tier and mid-tier', () => {
    const venue = createSingaporeNationalStadium();

    const pitch = venue.seats.filter((s) => s.tierId === 'pitch-floor');
    const lower = venue.seats.filter((s) => s.tierId === 'lower-tier');
    const mid = venue.seats.filter((s) => s.tierId === 'mid-tier');
    const upper = venue.seats.filter((s) => s.tierId === 'upper-tier');

    expect(pitch.every((s) => !s.sightline.underOverhang)).toBe(true);

    const lowerUnder = lower.filter((s) => s.sightline.underOverhang);
    const lowerOpen = lower.filter((s) => !s.sightline.underOverhang);
    expect(lowerUnder.length).toBeGreaterThan(100);
    expect(lowerOpen.length).toBeGreaterThan(100);
    expect(
      lowerUnder.every(
        (s) =>
          s.sightline.overhangClearanceM !== null &&
          s.sightline.overhangClearanceM > 1.5,
      ),
    ).toBe(true);

    const midUnder = mid.filter((s) => s.sightline.underOverhang);
    const midOpen = mid.filter((s) => !s.sightline.underOverhang);
    expect(midUnder.length).toBeGreaterThan(100);
    expect(midOpen.length).toBeGreaterThan(100);
    expect(
      midUnder.every(
        (s) =>
          s.sightline.overhangClearanceM !== null &&
          s.sightline.overhangClearanceM > 1.5,
      ),
    ).toBe(true);

    expect(upper.every((s) => !s.sightline.underOverhang)).toBe(true);
    expect(upper.every((s) => s.facingPitchRad < 0)).toBe(true);
  });

  it('shows dramatically lower RT60 when retractable roof opens vs closed in simulateSeatAcoustics', () => {
    const venue = createSingaporeNationalStadium();
    const closedPreset = venue.acousticPresets.find(
      (p) => p.id === 'stadium-roof-closed',
    )!;
    const openPreset = venue.acousticPresets.find(
      (p) => p.id === 'stadium-roof-open',
    )!;

    expect(closedPreset).toBeDefined();
    expect(openPreset).toBeDefined();
    expect(closedPreset.roofOpenRatio).toBe(0);
    expect(closedPreset.soundSourceMode).toBe('pa-line-array');
    expect(closedPreset.bannerAbsorption).toBeCloseTo(0.25, 3);
    expect(closedPreset.targetRt60Sec).toBeCloseTo(2.4, 2);

    expect(openPreset.roofOpenRatio).toBe(1);
    expect(openPreset.soundSourceMode).toBe('pa-line-array');
    expect(openPreset.bannerAbsorption).toBeCloseTo(0.1, 3);
    expect(openPreset.targetRt60Sec).toBeCloseTo(0.95, 2);

    const defaultSeat = venue.seats.find((s) => s.id === venue.defaultSeatId)!;
    const pitchSeat = venue.seats.find((s) => s.id === 'PF-E-15')!;
    const midUnderSeat = venue.seats.find(
      (s) => s.tierId === 'mid-tier' && s.sightline.underOverhang,
    )!;
    const upperRearSeat = venue.seats.find((s) => s.id === 'UT-C-F-14')!;

    const closedCfg = presetToConfig(closedPreset);
    const openCfg = presetToConfig(openPreset);

    // Every seat's overhang flag must match actual 3D upward ray intersection against proxy mesh
    const mesh = buildAcousticProxyMesh(venue, closedCfg);
    for (const seat of venue.seats) {
      const upHit = intersectRayMesh(
        seat.eyePosition,
        { x: 0, y: 1, z: 0 },
        200,
        mesh,
      );
      expect(upHit).not.toBeNull();
      expect(upHit!.role).toBe(
        seat.sightline.underOverhang ? 'balcony' : 'ceiling',
      );
    }

    const simClosed = simulateSeatAcoustics(venue, defaultSeat, closedCfg, {
      seed: 202,
      rayCount: 200,
    });
    const simOpen = simulateSeatAcoustics(venue, defaultSeat, openCfg, {
      seed: 202,
      rayCount: 200,
    });
    const simPitchClosed = simulateSeatAcoustics(venue, pitchSeat, closedCfg, {
      seed: 202,
      rayCount: 200,
    });
    const simMidUnderClosed = simulateSeatAcoustics(
      venue,
      midUnderSeat,
      closedCfg,
      {
        seed: 202,
        rayCount: 200,
      },
    );
    const simUpperOpen = simulateSeatAcoustics(venue, upperRearSeat, openCfg, {
      seed: 202,
      rayCount: 200,
    });

    for (const res of [
      simClosed,
      simOpen,
      simPitchClosed,
      simMidUnderClosed,
      simUpperOpen,
    ]) {
      expect(res.analysis.rt60ByBandSec.length).toBe(OCTAVE_BANDS_HZ.length);
      expect(Number.isFinite(res.analysis.rt60MidSec)).toBe(true);
      expect(Number.isFinite(res.analysis.c80Db)).toBe(true);
      expect(Number.isFinite(res.analysis.drrDb)).toBe(true);
      expect(res.analysis.overallScore).toBeGreaterThanOrEqual(0);
      expect(res.analysis.overallScore).toBeLessThanOrEqual(100);
    }

    // Retractable roof open drastically reduces RT60 compared to roof closed
    expect(simClosed.analysis.rt60MidSec).toBeGreaterThan(2.0);
    expect(simOpen.analysis.rt60MidSec).toBeLessThan(1.3);
    expect(
      simClosed.analysis.rt60MidSec - simOpen.analysis.rt60MidSec,
    ).toBeGreaterThan(0.8);

    // Open roof also yields higher clarity (C80) than reverberant closed dome
    expect(simOpen.analysis.c80Db).toBeGreaterThan(simClosed.analysis.c80Db);

    // Overhang physically shades upper hemisphere visibility on deep mid-tier seat
    expect(simMidUnderClosed.analysis.overheadVisibility).toBeLessThan(
      simPitchClosed.analysis.overheadVisibility,
    );

    const rirOpen = synthesizeBinauralRir(simOpen, {
      sampleRate: 44100,
      seed: 202,
    });
    expect(rirOpen.left.length).toBeGreaterThan(4410);
    expect(rirOpen.left.every((v) => Number.isFinite(v))).toBe(true);
    expect(rirOpen.right.every((v) => Number.isFinite(v))).toBe(true);
  });

  it('keeps balcony seats close to and supported by their acoustic/3D balcony decks (no floating or sunken seats)', () => {
    for (const venue of [
      createSingaporeIndoorStadium(),
      createSingaporeNationalStadium(),
    ]) {
      const balconyByTier = new Map(venue.balconies.map((b) => [b.tierId, b]));
      for (const seat of venue.seats) {
        const b = balconyByTier.get(seat.tierId);
        if (!b) continue;
        const absX = Math.abs(seat.position.x);
        let deckY: number | null = null;
        if (seat.position.z >= b.frontZ && seat.position.z <= b.rearZ) {
          const t = (seat.position.z - b.frontZ) / (b.rearZ - b.frontZ);
          deckY = b.frontY + t * (b.rearY - b.frontY);
        }
        if (
          absX >= b.sideInnerX &&
          absX <= b.sideOuterX &&
          seat.position.z >= b.sideStartZ &&
          seat.position.z <= b.rearZ
        ) {
          const t = (absX - b.sideInnerX) / (b.sideOuterX - b.sideInnerX);
          const sideY = b.sideFrontY + t * (b.sideRearY - b.sideFrontY);
          deckY = deckY === null ? sideY : Math.max(deckY, sideY);
        }
        if (deckY !== null) {
          // Seat must rest on or cleanly above its structural slab without floating > 2.2m
          expect(
            seat.position.y,
            `${venue.id} ${seat.id} sunk below balcony deck (${seat.position.y} < ${deckY.toFixed(2)})`,
          ).toBeGreaterThanOrEqual(deckY - 0.15);
          expect(
            seat.position.y - deckY,
            `${venue.id} ${seat.id} floating too high above balcony deck`,
          ).toBeLessThanOrEqual(2.2);
        }
      }
    }
  });

  it('declares frozen, internally consistent exact-to-aggregated seat lookup specs on both downsampled stadiums', () => {
    for (const venue of [
      createSingaporeIndoorStadium(),
      createSingaporeNationalStadium(),
    ]) {
      const agg = venue.seatLookupAggregation;
      expect(agg, `${venue.id} should define seatLookupAggregation`).toBeDefined();
      expect(Object.isFrozen(agg)).toBe(true);
      expect(Object.isFrozen(agg!.numberedSections)).toBe(true);
      expect(Object.isFrozen(agg!.floorZones)).toBe(true);
      expect(agg!.realWorldCapacity).toBeGreaterThan(venue.capacity.total);

      const validTierSectionPairs = new Set(
        venue.seats.map((s) => `${s.tierId}::${s.sectionId}`),
      );
      const validTierIds = new Set(venue.tiers.map((t) => t.id));
      const coveredSections = new Set<number>();
      const slicesByTarget = new Map<string, Array<readonly [number, number]>>();

      for (const block of agg!.numberedSections) {
        expect(validTierIds.has(block.targetTierId)).toBe(true);
        const pairKey = `${block.targetTierId}::${block.targetSectionId}`;
        expect(
          validTierSectionPairs.has(pairKey),
          `${venue.id} missing target pair ${pairKey}`,
        ).toBe(true);
        expect(block.sectionStart).toBeLessThanOrEqual(block.sectionEnd);
        expect(block.rowOrder.length).toBeGreaterThan(0);
        expect(block.seatsPerSectionRow).toBeGreaterThan(0);

        const slice = block.targetSeatSlice ?? ([0, 1] as const);
        expect(slice[0]).toBeGreaterThanOrEqual(0);
        expect(slice[1]).toBeLessThanOrEqual(1);
        expect(slice[0]).toBeLessThan(slice[1]);
        const existingSlices = slicesByTarget.get(pairKey) ?? [];
        for (const prev of existingSlices) {
          const overlaps = slice[0] < prev[1] && prev[0] < slice[1];
          expect(
            overlaps,
            `${venue.id} overlapping targetSeatSlice [${slice.join(',')}] vs [${prev.join(',')}] on ${pairKey}`,
          ).toBe(false);
        }
        existingSlices.push(slice);
        slicesByTarget.set(pairKey, existingSlices);

        for (let s = block.sectionStart; s <= block.sectionEnd; s++) {
          expect(
            coveredSections.has(s),
            `${venue.id} duplicate section ${s}`,
          ).toBe(false);
          coveredSections.add(s);
        }
      }

      for (const zone of agg!.floorZones) {
        expect(validTierIds.has(zone.targetTierId)).toBe(true);
        expect(zone.aliases.length).toBeGreaterThan(0);
        expect(zone.rowOrder.length).toBeGreaterThan(0);
        expect(zone.seatsPerRow).toBeGreaterThan(0);
        expect(zone.xSpan[0]).toBeLessThan(zone.xSpan[1]);
        expect(zone.zSpan[0]).toBeLessThan(zone.zSpan[1]);
      }
    }
  });
});
