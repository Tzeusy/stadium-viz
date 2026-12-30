import { describe, expect, it } from 'vitest';
import { createEsplanadeConcertHall } from '../../src/venues/esplanadeConcertHall';
import {
  buildSeatIndex,
  getVenueById,
  listVenues,
} from '../../src/venues/registry';

describe('Esplanade Concert Hall venue model', () => {
  it('generates exact published capacity: 1,628 main house + 197 choir = 1,825 seats', () => {
    const venue = createEsplanadeConcertHall();
    const choirSeats = venue.seats.filter((s) => s.tierId === 'choir');
    const mainHouseSeats = venue.seats.filter((s) => s.tierId !== 'choir');

    expect(mainHouseSeats.length).toBe(1628);
    expect(choirSeats.length).toBe(197);
    expect(venue.seats.length).toBe(1825);
    expect(venue.capacity.standard).toBe(1628);
    expect(venue.capacity.choir).toBe(197);
    expect(venue.capacity.total).toBe(1825);

    const tierSum = venue.tiers.reduce((acc, tier) => {
      const actual = venue.seats.filter((s) => s.tierId === tier.id).length;
      expect(tier.seatCount).toBe(actual);
      return acc + tier.seatCount;
    }, 0);
    expect(tierSum).toBe(venue.capacity.total);
  });

  it('is strictly deterministic across repeated constructions and protects shared constants', () => {
    const first = createEsplanadeConcertHall();
    const second = createEsplanadeConcertHall();
    expect(first).toEqual(second);
    expect(Object.isFrozen(first.dimensions)).toBe(true);
    expect(Object.isFrozen(first.stage)).toBe(true);
    expect(Object.isFrozen(first.balconies)).toBe(true);
    expect(Object.isFrozen(first.acousticPresets)).toBe(true);
  });

  it('assigns globally unique seat IDs, valid defaultSeatId, and consistent buildSeatIndex', () => {
    const venue = createEsplanadeConcertHall();
    const index = buildSeatIndex(venue);
    expect(index.size).toBe(venue.seats.length);
    expect(index.has(venue.defaultSeatId)).toBe(true);

    for (let i = 0; i < venue.seats.length; i++) {
      const seat = venue.seats[i]!;
      expect(seat.instanceIndex).toBe(i);
      expect(index.get(seat.id)).toBe(seat);
    }
  });

  it('keeps all seats physically non-overlapping (>= 0.45m 3D separation)', () => {
    const venue = createEsplanadeConcertHall();
    const cellSize = 0.5;
    const grid = new Map<string, number[]>();
    const minSepSq = 0.45 * 0.45;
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
                `Seats ${venue.seats[i]!.id} and ${venue.seats[j]!.id} overlap (dist=${Math.sqrt(d2).toFixed(3)}m)`,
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

    expect(Math.sqrt(minObservedSq)).toBeGreaterThanOrEqual(0.45);
  });

  it('places every seat within bounds with accurate facing vectors, map2D range, and balcony overhangs', () => {
    const venue = createEsplanadeConcertHall();
    const { widthM, minZM, maxZM, ceilingHeightM } = venue.dimensions;
    const halfW = widthM / 2;

    for (const seat of venue.seats) {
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
    }

    // Front stalls face -Z and look slightly upward toward stage focus
    const frontStalls = venue.seats.filter(
      (s) => s.tierId === 'stalls' && s.row === 'A',
    );
    expect(frontStalls.every((s) => !s.sightline.underOverhang)).toBe(true);
    expect(frontStalls.every((s) => Math.abs(s.facingYawRad) > Math.PI / 2)).toBe(
      true,
    );
    expect(frontStalls.every((s) => s.facingPitchRad > 0)).toBe(true);

    // Foyer Stalls sit under Circle 1 overhang
    const foyerStalls = venue.seats.filter((s) => s.tierId === 'foyer-stalls');
    expect(foyerStalls.every((s) => s.sightline.underOverhang)).toBe(true);
    expect(
      foyerStalls.every(
        (s) =>
          s.sightline.overhangClearanceM !== null &&
          s.sightline.overhangClearanceM > 1.5,
      ),
    ).toBe(true);

    // Circle 1 rear rows (C-E) and Circle 1 side galleries sit under Circle 2 slab
    const c1RearDeep = venue.seats.filter(
      (s) => s.sectionId === 'C1-C' && ['C', 'D', 'E'].includes(s.row),
    );
    expect(c1RearDeep.every((s) => s.sightline.underOverhang)).toBe(true);
    expect(
      c1RearDeep.every(
        (s) =>
          s.sightline.overhangClearanceM !== null &&
          s.sightline.overhangClearanceM > 1.2,
      ),
    ).toBe(true);

    const c1Side = venue.seats.filter(
      (s) => s.sectionId === 'C1-L' || s.sectionId === 'C1-R',
    );
    expect(c1Side.length).toBe(84);
    expect(c1Side.every((s) => s.sightline.underOverhang)).toBe(true);
    expect(c1Side.every((s) => s.sightline.quality === 'side-angle')).toBe(true);
    expect(
      c1Side.every(
        (s) =>
          s.sightline.overhangClearanceM !== null &&
          s.sightline.overhangClearanceM > 1.5,
      ),
    ).toBe(true);

    // Elevated Circle 3 center seats look downward toward stage
    const c3Center = venue.seats.filter((s) => s.sectionId === 'C3-C');
    expect(c3Center.every((s) => s.facingPitchRad < 0)).toBe(true);
    expect(c3Center.every((s) => !s.sightline.underOverhang)).toBe(true);

    // Choir stalls sit upstage and face +Z
    const choir = venue.seats.filter((s) => s.tierId === 'choir');
    expect(choir.every((s) => s.position.z < -11.5)).toBe(true);
    expect(choir.every((s) => s.sightline.quality === 'rear-stage')).toBe(true);
    expect(choir.every((s) => Math.abs(s.facingYawRad) < Math.PI / 2)).toBe(
      true,
    );
  });

  it('defines normalized acoustic sound sources and bounded Esplanade variable presets', () => {
    const venue = createEsplanadeConcertHall();

    const sourceGroups = [
      venue.stage.orchestraSources,
      venue.stage.soloSources,
      venue.stage.paSources,
    ];
    for (const group of sourceGroups) {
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

    for (const preset of venue.acousticPresets) {
      if (venue.canopy && preset.canopyHeightM !== null) {
        expect(preset.canopyHeightM).toBeGreaterThanOrEqual(
          venue.canopy.minHeightM,
        );
        expect(preset.canopyHeightM).toBeLessThanOrEqual(
          venue.canopy.maxHeightM,
        );
      }
      expect(preset.chamberDoorOpenness).toBeGreaterThanOrEqual(0);
      expect(preset.chamberDoorOpenness).toBeLessThanOrEqual(1);
      expect(preset.bannerAbsorption).toBeGreaterThanOrEqual(0);
      expect(preset.bannerAbsorption).toBeLessThanOrEqual(1);
      expect(preset.roofOpenRatio).toBeGreaterThanOrEqual(0);
      expect(preset.roofOpenRatio).toBeLessThanOrEqual(1);
    }

    const symphonic = venue.acousticPresets.find((p) => p.id === 'symphonic')!;
    const chamber = venue.acousticPresets.find((p) => p.id === 'chamber')!;
    const amplified = venue.acousticPresets.find((p) => p.id === 'amplified')!;

    expect(symphonic.targetRt60Sec).toBeGreaterThanOrEqual(1.8);
    expect(symphonic.targetRt60Sec).toBeLessThanOrEqual(2.2);
    expect(chamber.targetRt60Sec).toBeGreaterThanOrEqual(1.55);
    expect(chamber.targetRt60Sec).toBeLessThan(symphonic.targetRt60Sec);
    expect(chamber.canopyHeightM!).toBeLessThan(symphonic.canopyHeightM!);
    expect(amplified.soundSourceMode).toBe('pa-line-array');
  });

  it('keeps registry summaries consistent with venue definitions and returns undefined for unknown IDs', () => {
    const all = listVenues();
    expect(all.length).toBeGreaterThanOrEqual(1);
    for (const summary of all) {
      const full = getVenueById(summary.id);
      expect(full).toBeDefined();
      expect(summary.name).toBe(full!.name);
      expect(summary.city).toBe(full!.city);
      expect(summary.country).toBe(full!.country);
      expect(summary.totalSeats).toBe(full!.capacity.total);
      expect(summary.architectureStyle).toBe(full!.architectureStyle);
    }
    expect(getVenueById('nonexistent-venue')).toBeUndefined();
  });
});
