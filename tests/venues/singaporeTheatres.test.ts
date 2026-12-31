import { describe, expect, it } from 'vitest';
import {
  buildAcousticProxyMesh,
  computeVenueAcousticHeatmap,
  intersectRayMesh,
  OCTAVE_BANDS_HZ,
  simulateSeatAcoustics,
  synthesizeBinauralRir,
  type AcousticRuntimeConfig,
} from '../../src/acoustics';
import { createCapitolTheatre } from '../../src/venues/capitolTheatre';
import { createEsplanadeTheatre } from '../../src/venues/esplanadeTheatre';
import { getVenueById, listVenues } from '../../src/venues/registry';
import { createSandsTheatreMbs } from '../../src/venues/sandsTheatreMbs';
import { createTheStarTheatre } from '../../src/venues/theStarTheatre';
import type { AcousticPreset, VenueDefinition } from '../../src/venues/types';
import { createVictoriaConcertHall } from '../../src/venues/victoriaConcertHall';
import { createVictoriaTheatre } from '../../src/venues/victoriaTheatre';
import {
  balconyFrontZAtX,
  computeBalconyDeckY,
} from '../../src/venues/venueBuilderUtils';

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
  const overlaps: string[] = [];

  for (let i = 0; i < venue.seats.length; i += 1) {
    const p = venue.seats[i]!.position;
    const cx = Math.floor(p.x / cellSize);
    const cy = Math.floor(p.y / cellSize);
    const cz = Math.floor(p.z / cellSize);

    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const key = `${cx + dx},${cy + dy},${cz + dz}`;
          const neighbors = grid.get(key);
          if (!neighbors) continue;
          for (const j of neighbors) {
            const q = venue.seats[j]!.position;
            const d2 =
              (p.x - q.x) ** 2 + (p.y - q.y) ** 2 + (p.z - q.z) ** 2;
            if (d2 < minObservedSq) minObservedSq = d2;
            if (d2 < minSepSq && overlaps.length < 5) {
              overlaps.push(
                `${venue.seats[i]!.id} & ${venue.seats[j]!.id} (${Math.sqrt(d2).toFixed(3)}m)`,
              );
            }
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

  expect(overlaps, `[${venue.id}] Seat overlaps detected`).toEqual([]);
  expect(Math.sqrt(minObservedSq)).toBeGreaterThanOrEqual(minSepM);
}

function assertTheatreGeometryAndPhysics(venue: VenueDefinition): void {
  const { widthM, minZM, maxZM, ceilingHeightM } = venue.dimensions;
  const halfW = widthM / 2;

  expect(Object.isFrozen(venue.dimensions)).toBe(true);
  expect(Object.isFrozen(venue.stage)).toBe(true);
  expect(Object.isFrozen(venue.balconies)).toBe(true);
  expect(Object.isFrozen(venue.architecture)).toBe(true);
  expect(Object.isFrozen(venue.surfaceMaterials)).toBe(true);
  expect(Object.isFrozen(venue.acousticPresets)).toBe(true);

  const seenIds = new Set<string>();
  const balconyByTier = new Map(venue.balconies.map((b) => [b.tierId, b]));
  const violations: string[] = [];
  const pushViolation = (msg: string) => {
    if (violations.length < 10) violations.push(msg);
  };

  for (let i = 0; i < venue.seats.length; i += 1) {
    const seat = venue.seats[i]!;
    if (seenIds.has(seat.id)) pushViolation(`Duplicate seat ID ${seat.id}`);
    seenIds.add(seat.id);
    if (seat.instanceIndex !== i) {
      pushViolation(`${seat.id} instanceIndex ${seat.instanceIndex} !== ${i}`);
    }
    if (Math.abs(seat.position.x) >= halfW) {
      pushViolation(`${seat.id} x=${seat.position.x} out of bounds`);
    }
    if (seat.position.z <= minZM || seat.position.z >= maxZM) {
      pushViolation(`${seat.id} z=${seat.position.z} out of bounds`);
    }
    if (seat.position.y < 0) {
      pushViolation(`${seat.id} y=${seat.position.y} < 0`);
    }
    if (Math.abs(seat.eyePosition.y - (seat.position.y + 1.18)) > 0.01) {
      pushViolation(`${seat.id} eyeY mismatch`);
    }
    if (seat.eyePosition.y >= ceilingHeightM - 2.0) {
      pushViolation(`${seat.id} eyeY too close to ceiling`);
    }
    if (seat.sightline.distanceToStageM <= 4.0) {
      pushViolation(`${seat.id} too close to stage`);
    }
    if (
      seat.map2D.x < 0 ||
      seat.map2D.x > 1 ||
      seat.map2D.y < 0 ||
      seat.map2D.y > 1
    ) {
      pushViolation(`${seat.id} map2D out of [0,1]`);
    }

    if (seat.sightline.underOverhang) {
      if (
        seat.sightline.overhangClearanceM === null ||
        seat.sightline.overhangClearanceM <= 1.5
      ) {
        pushViolation(
          `${seat.id} low overhang clearance=${String(seat.sightline.overhangClearanceM)}`,
        );
      }
    } else if (seat.sightline.overhangClearanceM !== null) {
      pushViolation(`${seat.id} unexpected overhangClearanceM when not under overhang`);
    }

    // Balcony seats rest flush on their structural slab (curved rear deck or side gallery)
    const b = balconyByTier.get(seat.tierId);
    if (b) {
      const absX = Math.abs(seat.position.x);
      const localFrontZ = balconyFrontZAtX(b, seat.position.x, halfW);
      let deckY: number | null = null;
      if (seat.position.z >= localFrontZ - 0.05 && seat.position.z <= b.rearZ + 0.05) {
        deckY = computeBalconyDeckY(b, seat.position.z, seat.position.x, halfW);
      }
      if (
        b.hasSideGalleries !== false &&
        absX >= b.sideInnerX - 0.05 &&
        absX <= b.sideOuterX + 0.05 &&
        seat.position.z >= b.sideStartZ - 0.05 &&
        seat.position.z <= b.sideEndZ + 0.05
      ) {
        const t = Math.min(
          1,
          Math.max(
            0,
            (absX - b.sideInnerX) / Math.max(0.001, b.sideOuterX - b.sideInnerX),
          ),
        );
        const sideY = b.sideFrontY + t * (b.sideRearY - b.sideFrontY);
        deckY = deckY === null ? sideY : Math.max(deckY, sideY);
      }
      if (deckY === null) {
        pushViolation(`${seat.id} outside its balcony deck`);
      } else if (
        seat.position.y < deckY - 0.06 ||
        seat.position.y - deckY > 0.06
      ) {
        pushViolation(
          `${seat.id} y=${seat.position.y} misaligned with deckY=${deckY.toFixed(2)}`,
        );
      }
    }

    // No seat footprint may overlap or clip an open recessed orchestra pit cutout, apron wall, or rail
    const pit = venue.architecture.orchestraPit;
    if (pit && pit.depthM > 0.1) {
      const pitHalfW =
        Math.min(venue.dimensions.widthM - 0.4, pit.widthM ?? venue.stage.widthM) / 2;
      const pitZ0 = venue.stage.frontEdgeZ;
      const pitZ1 = Math.min(
        venue.dimensions.maxZM - 0.2,
        pitZ0 + Math.max(0.5, pit.depthM),
      );
      if (
        Math.abs(seat.position.x) <= pitHalfW + 0.26 &&
        seat.position.z >= pitZ0 - 0.26 &&
        seat.position.z <= pitZ1 + 0.34
      ) {
        pushViolation(
          `${seat.id} overlaps orchestra pit cutout/rail (x=${seat.position.x.toFixed(2)}, z=${seat.position.z.toFixed(2)}, pitZ=[${pitZ0.toFixed(2)},${pitZ1.toFixed(2)}])`,
        );
      }
    }
  }

  expect(seenIds.has(venue.defaultSeatId)).toBe(true);
  expect(venue.capacity.total).toBe(venue.seats.length);
  expect(venue.capacity.standard + venue.capacity.choir).toBe(venue.capacity.total);

  const tierSum = venue.tiers.reduce((acc, tier) => {
    const actual = venue.seats.filter((s) => s.tierId === tier.id).length;
    expect(tier.seatCount).toBe(actual);
    expect(actual).toBeGreaterThan(0);
    return acc + tier.seatCount;
  }, 0);
  expect(tierSum).toBe(venue.capacity.total);

  for (const group of [
    venue.stage.orchestraSources,
    venue.stage.soloSources,
    venue.stage.paSources,
  ]) {
    expect(group.length).toBeGreaterThan(0);
    const weightSum = group.reduce((acc, src) => acc + src.weight, 0);
    expect(weightSum).toBeCloseTo(1.0, 5);
    for (const src of group) {
      const len = Math.hypot(src.direction.x, src.direction.y, src.direction.z);
      expect(len).toBeCloseTo(1.0, 6);
    }
  }

  for (const preset of venue.acousticPresets) {
    if (venue.canopy && preset.canopyHeightM !== null) {
      expect(preset.canopyHeightM).toBeGreaterThanOrEqual(venue.canopy.minHeightM);
      expect(preset.canopyHeightM).toBeLessThanOrEqual(venue.canopy.maxHeightM);
    } else if (!venue.canopy) {
      expect(preset.canopyHeightM).toBeNull();
    }
    expect(preset.chamberDoorOpenness).toBeGreaterThanOrEqual(0);
    expect(preset.chamberDoorOpenness).toBeLessThanOrEqual(1);
    expect(preset.bannerAbsorption).toBeGreaterThanOrEqual(0);
    expect(preset.bannerAbsorption).toBeLessThanOrEqual(1);
    expect(preset.roofOpenRatio).toBe(0);
  }

  assertNoSeatOverlaps(venue, 0.45);

  // Upward 3D ray against canopy-free proxy mesh must agree 100% with
  // seat.sightline.underOverhang for every single seat, AND every seat across
  // all tiers (including side boxes/wings) must clear balconies, proscenium,
  // and orchestra pit walls to BOTH stage.focusPoint and stage front edge.
  const cfg = presetToConfig(venue.acousticPresets[0]!);
  const mesh = buildAcousticProxyMesh(venue, { ...cfg, canopyHeightM: null });
  const focus = venue.stage.focusPoint;
  const frontEdge = {
    x: 0,
    y: venue.stage.heightM + 0.1,
    z: venue.stage.frontEdgeZ - 0.5,
  };

  for (const seat of venue.seats) {
    const upHit = intersectRayMesh(
      seat.eyePosition,
      { x: 0, y: 1, z: 0 },
      200,
      mesh,
    );
    const expectedRole = seat.sightline.underOverhang ? 'balcony' : 'ceiling';
    if (!upHit || upHit.role !== expectedRole) {
      pushViolation(
        `${seat.id} overhang mismatch (underOverhang=${String(seat.sightline.underOverhang)}, hit=${upHit?.role ?? 'null'})`,
      );
    }

    for (const [label, target] of [
      ['focus', focus],
      ['stage-edge', frontEdge],
    ] as const) {
      const dx = target.x - seat.eyePosition.x;
      const dy = target.y - seat.eyePosition.y;
      const dz = target.z - seat.eyePosition.z;
      const dist = Math.hypot(dx, dy, dz);
      const sightHit = intersectRayMesh(
        seat.eyePosition,
        { x: dx / dist, y: dy / dist, z: dz / dist },
        dist - 0.15,
        mesh,
      );
      if (sightHit) {
        const hitPlane = mesh.triangles[sightHit.triIndex]?.planeKey ?? '';
        if (sightHit.role === 'balcony' || hitPlane.startsWith('proscenium-')) {
          pushViolation(
            `${seat.id} ${label} sightline blocked by ${hitPlane} at t=${sightHit.t.toFixed(2)}m`,
          );
        }
      }
    }
  }

  // ISO sightline C-value check across every seating section & tier
  const rowsBySection = new Map<string, Map<string, VenueDefinition['seats'][number][]>>();
  for (const seat of venue.seats) {
    let rowMap = rowsBySection.get(seat.sectionId);
    if (!rowMap) {
      rowMap = new Map();
      rowsBySection.set(seat.sectionId, rowMap);
    }
    let bucket = rowMap.get(seat.row);
    if (!bucket) {
      bucket = [];
      rowMap.set(seat.row, bucket);
    }
    bucket.push(seat);
  }
  for (const [sectionId, rowMap] of rowsBySection) {
    const rows = [...rowMap.values()]
      .map((arr) => {
        const mid = arr[Math.floor(arr.length / 2)]!;
        return {
          row: mid.row,
          eyeY: mid.eyePosition.y,
          dF: Math.hypot(mid.eyePosition.x - focus.x, mid.eyePosition.z - focus.z),
          dE: Math.hypot(mid.eyePosition.x - frontEdge.x, mid.eyePosition.z - frontEdge.z),
        };
      })
      .sort((a, b) => a.dF - b.dF);
    for (let i = 1; i < rows.length; i += 1) {
      const cur = rows[i]!;
      const prev = rows[i - 1]!;
      if (cur.dF - prev.dF < 0.25) continue;
      const cFocusMm =
        ((cur.eyeY - focus.y) * (prev.dF / cur.dF) - (prev.eyeY - focus.y)) *
        1000;
      const cEdgeMm =
        ((cur.eyeY - frontEdge.y) * (prev.dE / cur.dE) -
          (prev.eyeY - frontEdge.y)) *
        1000;
      if (cFocusMm < 65) {
        pushViolation(
          `${sectionId} ${prev.row}->${cur.row} low focus C-value=${cFocusMm.toFixed(1)}mm`,
        );
      }
      if (cEdgeMm < 20) {
        pushViolation(
          `${sectionId} ${prev.row}->${cur.row} low stage-edge C-value=${cEdgeMm.toFixed(1)}mm`,
        );
      }
    }
  }

  expect(violations, `[${venue.id}] Geometry/sightline invariant violations`).toEqual([]);
}

describe('Singapore theatres venue suite (6 exact-capacity venues)', () => {
  it('registers all 9 Singapore venues with consistent metadata, official URLs, and exact capacities', () => {
    const all = listVenues();
    expect(all.length).toBe(9);

    const expectedTotals: Record<string, number> = {
      'esplanade-concert-hall': 1825,
      'esplanade-theatre': 1948,
      'victoria-concert-hall': 673,
      'victoria-theatre': 614,
      'the-star-theatre': 5142,
      'sands-theatre-mbs': 2155,
      'capitol-theatre': 977,
      'singapore-indoor-stadium': 1890,
      'singapore-national-stadium': 2100,
    };

    for (const [id, expectedSeats] of Object.entries(expectedTotals)) {
      const summary = all.find((v) => v.id === id);
      expect(summary, `Missing venue summary for ${id}`).toBeDefined();
      expect(summary!.totalSeats).toBe(expectedSeats);
      expect(summary!.officialUrl).toMatch(/^https:\/\//);

      const full = getVenueById(id);
      expect(full).toBeDefined();
      expect(full!.capacity.total).toBe(expectedSeats);
      expect(full!.name).toBe(summary!.name);
    }
  });

  it('Victoria Concert Hall models exact 673 seats (538 Stalls A-W + 135 Circle A-E), Klais organ, translucent reflectors, and rear-only Circle', () => {
    const first = createVictoriaConcertHall();
    const second = createVictoriaConcertHall();
    expect(first).toEqual(second);

    expect(first.capacity.total).toBe(673);
    expect(first.tiers.map((t) => [t.id, t.seatCount])).toEqual([
      ['stalls', 538],
      ['circle', 135],
    ]);
    expect(first.dimensions.hallVolumeM3).toBe(9600);
    expect(first.architecture.wallTreatment).toBe('neoclassical-plaster');
    expect(first.architecture.stageShape).toBe('rectangular');
    expect(first.architecture.rearStageFeature).toBe('pipe-organ');
    expect(first.architecture.canopyStyle).toBe('translucent-reflectors');
    expect(first.canopy).not.toBeNull();
    expect(first.balconies[0]!.hasSideGalleries).toBe(false);

    // 23 stalls rows (A-W) and 5 rear Circle rows (A-E) at authentic <1.1m pitch
    const stallsRows = new Set(
      first.seats.filter((s) => s.tierId === 'stalls').map((s) => s.row),
    );
    expect(stallsRows.size).toBe(23);
    expect(stallsRows.has('W')).toBe(true);
    const circleA = first.seats.find((s) => s.tierId === 'circle' && s.row === 'A')!;
    const circleB = first.seats.find((s) => s.tierId === 'circle' && s.row === 'B')!;
    expect(circleB.position.z - circleA.position.z).toBeLessThan(1.1);

    assertTheatreGeometryAndPhysics(first);

    const mesh = buildAcousticProxyMesh(
      first,
      presetToConfig(first.acousticPresets[0]!),
    );
    expect(mesh.triangles.some((t) => t.role === 'canopy')).toBe(true);
    expect(mesh.triangles.some((t) => t.planeKey.includes('-side-'))).toBe(false);
    expect(mesh.triangles.some((t) => t.planeKey.startsWith('proscenium-'))).toBe(
      false,
    );
  });

  it('The Star Theatre models exact 5,142 seats (Stalls A-F, Circle 1 G-N + Box A-D, Circle 2 P-V), sculpted horseshoe, and <58m max throw', () => {
    const first = createTheStarTheatre();
    const second = createTheStarTheatre();
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));

    expect(first.capacity.total).toBe(5142);
    expect(first.tiers.map((t) => [t.id, t.seatCount])).toEqual([
      ['stalls', 1903],
      ['circle-1', 1812],
      ['circle-2', 1427],
    ]);
    expect(first.dimensions.hallVolumeM3).toBe(56000);
    expect(first.architecture.wallTreatment).toBe('sculpted-theatre');
    expect(first.architecture.stageShape).toBe('proscenium');
    expect(first.architecture.rearStageFeature).toBe('led-wall');
    expect(first.balconies[0]!.hasSideGalleries).toBe(true);
    expect(first.balconies[1]!.hasSideGalleries).toBe(false);
    expect((first.balconies[0]!.frontCurveDepthM ?? 0)).toBeGreaterThan(3.0);
    expect((first.balconies[1]!.frontCurveDepthM ?? 0)).toBeGreaterThan(3.0);

    // Authentic sections: Stalls A-F, Circle 1 G-N + Wing Boxes BX-A..D (48), Circle 2 P-V
    const boxSeats = first.seats.filter((s) => s.sectionId.startsWith('BX-'));
    expect(boxSeats.length).toBe(48);
    expect(first.seats.some((s) => s.sectionId === 'ST-A')).toBe(true);
    expect(first.seats.some((s) => s.sectionId === 'C1-G')).toBe(true);
    expect(first.seats.some((s) => s.sectionId === 'C2-P')).toBe(true);

    // Authentic intimate horseshoe max throw (<58 m from stage focus)
    const maxDist = Math.max(
      ...first.seats.map((s) => s.sightline.distanceToStageM),
    );
    expect(maxDist).toBeLessThan(58);

    assertTheatreGeometryAndPhysics(first);

    const mesh = buildAcousticProxyMesh(
      first,
      presetToConfig(first.acousticPresets[0]!),
    );
    expect(mesh.triangles.some((t) => t.planeKey === 'proscenium-wall-left')).toBe(
      true,
    );
    expect(mesh.triangles.some((t) => t.planeKey === 'proscenium-header')).toBe(
      true,
    );
    expect(mesh.eyringSurfaceAreaM2).toBeLessThan(mesh.totalSurfaceAreaM2);

    // Full 5,142-seat analytical heatmap completes cleanly and scores every seat
    const heatmap = computeVenueAcousticHeatmap(
      first,
      presetToConfig(first.acousticPresets[0]!),
    );
    expect(Object.keys(heatmap.seats).length).toBe(5142);
    expect(heatmap.maxScore).toBeGreaterThan(heatmap.minScore);
  });

  it('Esplanade Theatre models exact 1,948 seats across Stalls, Foyer Stalls, and 3 curved horseshoe Circles with orchestra pit and 14m proscenium', () => {
    const venue = createEsplanadeTheatre();
    expect(venue.capacity.total).toBe(1948);
    expect(venue.tiers.map((t) => [t.id, t.seatCount])).toEqual([
      ['stalls', 578],
      ['foyer-stalls', 208],
      ['circle-1', 424],
      ['circle-2', 394],
      ['circle-3', 344],
    ]);
    expect(venue.dimensions.hallVolumeM3).toBe(16500);
    expect(venue.architecture.stageShape).toBe('proscenium');
    expect(venue.architecture.rearStageFeature).toBe('proscenium-curtain');
    expect(venue.architecture.prosceniumHeightM).toBe(14);
    expect(venue.architecture.orchestraPit).toBeDefined();
    expect(venue.balconies.length).toBe(3);
    expect(venue.balconies.every((b) => b.hasSideGalleries === true)).toBe(true);
    expect(venue.balconies.every((b) => (b.frontCurveDepthM ?? 0) > 1.5)).toBe(
      true,
    );

    assertTheatreGeometryAndPhysics(venue);

    const mesh = buildAcousticProxyMesh(
      venue,
      presetToConfig(venue.acousticPresets[0]!),
    );
    expect(mesh.triangles.some((t) => t.planeKey === 'proscenium-header')).toBe(
      true,
    );
    expect(venue.architecture.orchestraPit!.depthM).toBeGreaterThan(2.0);
    expect(venue.architecture.orchestraPit!.recessedY).toBeLessThan(0);
    expect(
      mesh.triangles.some((t) => t.planeKey === 'balcony-circle-1-side-left'),
    ).toBe(true);
    expect(mesh.eyringSurfaceAreaM2).toBeLessThan(mesh.totalSurfaceAreaM2);
  });

  it('Sands Theatre MBS models exact 2,155 seats (Stalls + VIP Boxes 1-6, curved Dress Circle + Boxes 7-8, curved rear-only Grand Circle) with orchestra pit', () => {
    const venue = createSandsTheatreMbs();
    expect(venue.capacity.total).toBe(2155);
    expect(venue.tiers.map((t) => [t.id, t.seatCount])).toEqual([
      ['stalls', 983],
      ['dress-circle', 562],
      ['grand-circle', 610],
    ]);
    expect(venue.dimensions.hallVolumeM3).toBe(21500);
    expect(venue.architecture.stageShape).toBe('proscenium');
    expect(venue.architecture.prosceniumHeightM).toBe(12);
    expect(venue.architecture.orchestraPit).toBeDefined();
    expect(venue.balconies[0]!.hasSideGalleries).toBe(true);
    expect(venue.balconies[1]!.hasSideGalleries).toBe(false);
    expect(venue.balconies.every((b) => (b.frontCurveDepthM ?? 0) > 1.5)).toBe(
      true,
    );
    // Stalls VIP Boxes 1-6 (36 seats) + Dress Circle VIP Boxes 7-8 (32 seats)
    expect(
      venue.seats.filter((s) => s.sectionId === 'BX-L' || s.sectionId === 'BX-R')
        .length,
    ).toBe(36);
    expect(
      venue.seats.filter((s) => s.sectionId === 'DC-L' || s.sectionId === 'DC-R')
        .length,
    ).toBe(32);

    assertTheatreGeometryAndPhysics(venue);

    const mesh = buildAcousticProxyMesh(
      venue,
      presetToConfig(venue.acousticPresets[0]!),
    );
    expect(
      mesh.triangles.some((t) => t.planeKey === 'balcony-dress-circle-side-left'),
    ).toBe(true);
    expect(
      mesh.triangles.some((t) => t.planeKey.startsWith('balcony-grand-circle-side-')),
    ).toBe(false);
    expect(venue.architecture.orchestraPit!.depthM).toBeGreaterThan(2.0);
    expect(venue.architecture.orchestraPit!.recessedY).toBeLessThan(0);
  });

  it('Victoria Theatre (614 seats incl. pit rows PA-PD) and Capitol Theatre (977 seats, Dress Circle) satisfy exact capacity, architecture, and geometry invariants', () => {
    const vt = createVictoriaTheatre();
    expect(vt.capacity.total).toBe(614);
    expect(vt.tiers.map((t) => [t.id, t.seatCount])).toEqual([
      ['stalls', 380],
      ['circle', 234],
    ]);
    expect(vt.dimensions.hallVolumeM3).toBe(6400);
    expect(vt.stage.widthM).toBe(10);
    expect(vt.stage.depthM).toBe(15);
    expect(vt.architecture.prosceniumHeightM).toBe(8.2);
    // Raised hydraulic pit lift supports rows PA-PD with no open subfloor pit hole
    expect(vt.architecture.orchestraPit).toBeUndefined();
    expect(vt.architecture.wallTreatment).toBe('neoclassical-plaster');
    expect(vt.architecture.stageShape).toBe('proscenium');
    expect(vt.architecture.rearStageFeature).toBe('proscenium-curtain');
    // Removable pit-lift rows PA(14), PB(19), PC(22), PD(23) = 78 seats
    const pitRows = vt.seats.filter((s) =>
      ['PA', 'PB', 'PC', 'PD'].includes(s.row),
    );
    expect(pitRows.length).toBe(78);
    assertTheatreGeometryAndPhysics(vt);

    const cap = createCapitolTheatre();
    expect(cap.capacity.total).toBe(977);
    expect(cap.tiers.map((t) => [t.id, t.seatCount])).toEqual([
      ['stalls', 625],
      ['dress-circle', 352],
    ]);
    expect(cap.dimensions.widthM).toBeGreaterThanOrEqual(30);
    expect(cap.dimensions.hallVolumeM3).toBe(12000);
    expect(cap.architecture.prosceniumHeightM).toBe(9.5);
    expect(cap.architecture.wallTreatment).toBe('art-deco-fluted');
    expect(cap.architecture.stageShape).toBe('proscenium');
    expect(cap.architecture.rearStageFeature).toBe('proscenium-curtain');
    expect(cap.balconies[0]!.hasSideGalleries).toBe(false);
    expect((cap.balconies[0]!.frontCurveDepthM ?? 0)).toBeGreaterThan(1.0);
    assertTheatreGeometryAndPhysics(cap);
  });

  it('produces physically distinct acoustic responses across concert hall vs spoken drama vs concert theatre and synthesizes valid binaural RIRs', () => {
    const vch = getVenueById('victoria-concert-hall')!;
    const vt = getVenueById('victoria-theatre')!;
    const star = getVenueById('the-star-theatre')!;
    const cap = getVenueById('capitol-theatre')!;

    const vchSeat = vch.seats.find((s) => s.id === vch.defaultSeatId)!;
    const vtSeat = vt.seats.find((s) => s.id === vt.defaultSeatId)!;
    const starFront = star.seats.find((s) => s.id === star.defaultSeatId)!;
    const starUnder = star.seats.find(
      (s) => s.tierId === 'stalls' && s.sightline.underOverhang,
    )!;
    const capSeat = cap.seats.find((s) => s.id === cap.defaultSeatId)!;

    const simVch = simulateSeatAcoustics(
      vch,
      vchSeat,
      presetToConfig(vch.acousticPresets[0]!),
      { seed: 303, rayCount: 160 },
    );
    const simVt = simulateSeatAcoustics(
      vt,
      vtSeat,
      presetToConfig(vt.acousticPresets[0]!),
      { seed: 303, rayCount: 160 },
    );
    const simStarPa = simulateSeatAcoustics(
      star,
      starFront,
      presetToConfig(star.acousticPresets[0]!),
      { seed: 303, rayCount: 160 },
    );
    const simStarUnder = simulateSeatAcoustics(
      star,
      starUnder,
      presetToConfig(star.acousticPresets[0]!),
      { seed: 303, rayCount: 160 },
    );
    const simStarPops = simulateSeatAcoustics(
      star,
      starFront,
      presetToConfig(star.acousticPresets[2]!),
      { seed: 303, rayCount: 160 },
    );
    const simCap = simulateSeatAcoustics(
      cap,
      capSeat,
      presetToConfig(cap.acousticPresets[1]!),
      { seed: 303, rayCount: 160 },
    );

    for (const res of [simVch, simVt, simStarPa, simStarUnder, simStarPops, simCap]) {
      expect(res.analysis.rt60ByBandSec.length).toBe(OCTAVE_BANDS_HZ.length);
      expect(Number.isFinite(res.analysis.rt60MidSec)).toBe(true);
      expect(res.analysis.rt60MidSec).toBeGreaterThan(0.6);
      expect(res.analysis.rt60MidSec).toBeLessThan(2.5);
      expect(Number.isFinite(res.analysis.c80Db)).toBe(true);
      expect(res.analysis.overallScore).toBeGreaterThanOrEqual(0);
      expect(res.analysis.overallScore).toBeLessThanOrEqual(100);
    }

    // Classical Victoria Concert Hall is more reverberant than speech-damped Victoria Theatre & Capitol cinema gala
    expect(simVch.analysis.rt60MidSec).toBeGreaterThan(
      simVt.analysis.rt60MidSec + 0.25,
    );
    expect(simVch.analysis.rt60MidSec).toBeGreaterThan(
      simCap.analysis.rt60MidSec + 0.25,
    );

    // Overhang physically reduces overhead visibility on under-balcony Star Theatre seat
    expect(simStarUnder.analysis.overheadVisibility).toBeLessThan(
      simStarPa.analysis.overheadVisibility,
    );

    // Retracted banners in Symphonic Pops yields longer RT60 than Concert PA damping
    expect(simStarPops.analysis.rt60MidSec).toBeGreaterThan(
      simStarPa.analysis.rt60MidSec + 0.1,
    );

    const rir = synthesizeBinauralRir(simVch, { sampleRate: 44100, seed: 303 });
    expect(rir.left.length).toBeGreaterThan(4410);
    expect(rir.left.every((v) => Number.isFinite(v))).toBe(true);
    expect(rir.right.every((v) => Number.isFinite(v))).toBe(true);
  });
});
