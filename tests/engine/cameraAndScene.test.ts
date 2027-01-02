import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import {
  AUDIENCE_BASE_CROWN_HEIGHT_M,
  AUDITORIUM_SEAT_PAN_HEIGHT_M,
  buildSymphonicOrchestraBeacons,
  CameraRig,
  clampPersonHeightCm,
  colorWithAlpha,
  computeAudienceLayout,
  computeFloorRiserLayout,
  computeSeatedCrownHeightM,
  computeSeatedEyeHeightM,
  computeViewerEyeOffsetDeltaM,
  DEFAULT_CROWD_HEIGHT_CM,
  DEFAULT_SEAT_COLOR_MODE,
  DEFAULT_VIEWER_HEIGHT_CM,
  HEATMAP_COLOR_STOPS,
  HEATMAP_CSS_GRADIENT,
  normalizeHeatmapMetric,
  parseHeightQueryParam,
  ProceduralMaterialLibrary,
  sampleHeatmapCss,
  sampleHeatmapRgb,
  VenueSceneBuilder,
} from '../../src/engine';
import type { VenueAcousticHeatmap } from '../../src/acoustics';
import { MockLiveSeatMapAdapter } from '../../src/adapters/ticketing';
import { getVenueById, listVenues } from '../../src/venues/registry';

function pointInsideOrientedBoxXZ(
  px: number,
  pz: number,
  cx: number,
  cz: number,
  width: number,
  depth: number,
  yawRad: number,
): boolean {
  const dx = px - cx;
  const dz = pz - cz;
  // Inverse Y-rotation: local +X = (cos(yaw), -sin(yaw)), local +Z = (sin(yaw), cos(yaw))
  const c = Math.cos(yawRad);
  const s = Math.sin(yawRad);
  const localX = dx * c - dz * s;
  const localZ = dx * s + dz * c;
  return Math.abs(localX) <= width / 2 && Math.abs(localZ) <= depth / 2;
}

describe('3D Engine CameraRig & Venue Riser Invariants', () => {
  it('keeps overview camera strictly inside interior walls & ceiling across all venues and 360° orbits', () => {
    const venues = listVenues();
    expect(venues.length).toBeGreaterThanOrEqual(3);

    for (const summary of venues) {
      const venue = getVenueById(summary.id)!;
      const rig = new CameraRig(16 / 9);
      rig.configureForVenue(venue);

      const halfW = venue.dimensions.widthM / 2;
      const { minZM, maxZM, ceilingHeightM } = venue.dimensions;

      // Test initial overview camera position
      expect(Math.abs(rig.camera.position.x)).toBeLessThan(halfW - 0.5);
      expect(rig.camera.position.z).toBeGreaterThan(minZM + 0.5);
      expect(rig.camera.position.z).toBeLessThan(maxZM - 0.5);
      expect(rig.camera.position.y).toBeGreaterThan(1.5);
      expect(rig.camera.position.y).toBeLessThan(ceilingHeightM - 0.5);

      // Sweep full 360° azimuth, polar elevations, and extreme zoom-out radii
      for (let azDeg = 0; azDeg < 360; azDeg += 15) {
        const az = (azDeg * Math.PI) / 180;
        for (const polar of [0.3, 0.8, 1.15, 1.45]) {
          for (const radius of [10, 40, 120, 240]) {
            const pos = rig.computeOverviewPositionForAngles(az, polar, radius);
            expect(Math.abs(pos.x)).toBeLessThan(halfW - 0.5);
            expect(pos.z).toBeGreaterThan(minZM + 0.5);
            expect(pos.z).toBeLessThan(maxZM - 0.5);
            expect(pos.y).toBeGreaterThanOrEqual(2.2);
            expect(pos.y).toBeLessThan(ceilingHeightM - 0.5);
          }
        }
      }
    }
  });

  it('emits positive head-yaw delta when turning left in Seat POV (matching SpatialAudioEngine +pan to right ear)', () => {
    const venue = getVenueById('esplanade-concert-hall')!;
    const seat = venue.seats.find((s) => s.id === venue.defaultSeatId)!;
    const rig = new CameraRig(16 / 9);
    rig.configureForVenue(venue);

    const emitted: number[] = [];
    const listeners = new Map<string, (e: unknown) => void>();
    const fakeEl = {
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        listeners.set(type, fn);
      },
      removeEventListener: (type: string) => {
        listeners.delete(type);
      },
      setPointerCapture: () => {},
      releasePointerCapture: () => {},
      getBoundingClientRect: () => ({
        left: 0,
        top: 0,
        width: 1000,
        height: 600,
      }),
    } as unknown as HTMLElement;

    rig.attach(fakeEl, {
      onHeadYawOffsetChange: (delta) => emitted.push(delta),
    });
    rig.setReducedMotion(true);
    rig.flyToSeat(seat, true);
    rig.update(0.016);

    const forwardBefore = new THREE.Vector3();
    rig.camera.getWorldDirection(forwardBefore);

    // Dragging left (-dx) turns camera CCW around +Y (looking left toward -X when facing -Z)
    listeners.get('pointerdown')?.({
      button: 0,
      pointerId: 1,
      clientX: 400,
      clientY: 300,
    });
    listeners.get('pointermove')?.({
      pointerId: 1,
      clientX: 280,
      clientY: 300,
    });
    listeners.get('pointerup')?.({
      pointerId: 1,
      clientX: 280,
      clientY: 300,
    });
    rig.update(0.016);

    const forwardAfterLeft = new THREE.Vector3();
    rig.camera.getWorldDirection(forwardAfterLeft);
    // Cross product forwardBefore x forwardAfterLeft has +Y for a leftward (CCW) head turn
    const turnCrossY =
      forwardBefore.z * forwardAfterLeft.x -
      forwardBefore.x * forwardAfterLeft.z;
    expect(turnCrossY).toBeGreaterThan(0.1);

    expect(emitted.length).toBeGreaterThan(0);
    expect(emitted[emitted.length - 1]!).toBeGreaterThan(0.1);
    rig.dispose();
  });

  it('generates floor risers that never clip above any seat or cross open pitch/arena floor across all venues', () => {
    for (const summary of listVenues()) {
      const venue = getVenueById(summary.id)!;
      const { risers, leds } = computeFloorRiserLayout(venue);

      expect(risers.length).toBeGreaterThan(0);
      expect(leds.length).toBeGreaterThan(0);

      // Verify zero seats in the entire venue are buried/clipped by any floor riser
      let clippedSeats = 0;
      for (const seat of venue.seats) {
        for (const r of risers) {
          const topY = r.cy + r.height / 2;
          if (topY <= seat.position.y + 0.001) continue;
          if (
            pointInsideOrientedBoxXZ(
              seat.position.x,
              seat.position.z,
              r.cx,
              r.cz,
              r.width,
              r.depth,
              r.yawRad,
            )
          ) {
            clippedSeats += 1;
            break;
          }
        }
      }
      expect(clippedSeats).toBe(0);

      // Verify no wall-like riser crosses the open central floor of large arenas/stadiums
      if (venue.dimensions.widthM >= 60) {
        for (const r of risers) {
          const spansAcrossCenter =
            r.width > 35 && Math.abs(r.cx) < 8 && r.height > 1.2;
          expect(spansAcrossCenter).toBe(false);
        }
      }
    }
  });

  it('populates realistic seated audience heights, respects ticketed/empty modes, and excludes occupied POV seat', async () => {
    const adapter = new MockLiveSeatMapAdapter();

    for (const summary of listVenues()) {
      const venue = getVenueById(summary.id)!;
      const povSeatId = venue.defaultSeatId;

      const full = computeAudienceLayout(venue, 'full', null, povSeatId);
      expect(full.length).toBeGreaterThan(Math.floor(venue.seats.length * 0.85));
      expect(full.some((m) => m.seatId === povSeatId)).toBe(false);

      for (const member of full) {
        expect(member.crownHeightM).toBeGreaterThanOrEqual(1.2);
        expect(member.crownHeightM).toBeLessThanOrEqual(1.4);
      }

      const empty = computeAudienceLayout(venue, 'empty', null, povSeatId);
      expect(empty.length).toBe(0);

      const snapshots = await adapter.fetchEventSnapshots(venue.id);
      const eventMap = snapshots[0] ?? null;
      const ticketed = computeAudienceLayout(
        venue,
        'tickets',
        eventMap,
        povSeatId,
      );
      expect(ticketed.some((m) => m.seatId === povSeatId)).toBe(false);
      if (eventMap) {
        for (const member of ticketed) {
          const status = eventMap.seatStates[member.seatId]?.status;
          expect(status === 'sold' || status === 'held').toBe(true);
        }
      }
    }
  });

  it('memoizes frozen VenueDefinitions and renders/clears 3D multi-seat search highlight halos cleanly', () => {
    const v1 = getVenueById('esplanade-concert-hall')!;
    const v2 = getVenueById('esplanade-concert-hall')!;
    expect(v1).toBe(v2);
    expect(Object.isFrozen(v1)).toBe(true);
    expect(Object.isFrozen(v1.seats)).toBe(true);

    const materialLib = new ProceduralMaterialLibrary(2);
    const builder = new VenueSceneBuilder(materialLib);
    const scene = new THREE.Scene();

    builder.buildVenue(v1, scene);
    builder.setSelectedSeat('ST-B-10');
    builder.setHighlightedSeats(['ST-B-10', 'C1-C-B-10', 'C2-C-B-10', 'CH-B-10']);

    const haloGroup = builder.root.getObjectByName('SearchMatchHalos');
    expect(haloGroup).toBeDefined();
    // 3 non-selected highlighted seats get teal search halos (selected seat keeps gold halo)
    expect(haloGroup!.children.length).toBe(3);

    // Clearing highlights removes all search halos cleanly
    builder.setHighlightedSeats([]);
    expect(haloGroup!.children.length).toBe(0);

    builder.dispose();
    materialLib.dispose();
  });

  it('builds 3D scenes for all theatre architectural primitives (proscenium arch, neoclassical, Art Deco, rear-only balconies, 5,142-seat Star Theatre)', () => {
    const materialLib = new ProceduralMaterialLibrary(2);
    const builder = new VenueSceneBuilder(materialLib);
    const scene = new THREE.Scene();

    // 1. Victoria Concert Hall: neoclassical plaster + pipe organ + canopy + rear-only balcony
    const vch = getVenueById('victoria-concert-hall')!;
    builder.buildVenue(vch, scene);
    expect(builder.root.getObjectByName('PipeOrganFacade')).toBeDefined();
    expect(builder.root.getObjectByName('AcousticCanopyAssembly')).toBeDefined();
    expect(builder.root.getObjectByName('ProsceniumArchAssembly')).toBeUndefined();
    // Rear-only balcony omits left/right side gallery wings (only rear deck + fascia + LED + rail + aisle LED = 5 children)
    const vchCircleBalcony = builder.root.getObjectByName('Balcony_circle');
    expect(vchCircleBalcony).toBeDefined();
    expect(vchCircleBalcony!.children.length).toBe(5);

    // 2. Capitol Theatre: Art Deco fluted walls + proscenium arch + velvet curtain backdrop + curved rear-only Dress Circle
    const cap = getVenueById('capitol-theatre')!;
    builder.buildVenue(cap, scene);
    expect(builder.root.getObjectByName('ProsceniumArchAssembly')).toBeDefined();
    expect(builder.root.getObjectByName('ProsceniumCurtainBackdrop')).toBeDefined();
    const capBalcony = builder.root.getObjectByName('Balcony_dress-circle');
    expect(capBalcony).toBeDefined();
    expect(capBalcony!.children.length).toBe(5);

    // 3. Esplanade Theatre and Sands Theatre MBS: recessed OrchestraPitAssembly;
    // Victoria Theatre runs with raised pit lift for 614-seat layout (no open pit hole)
    for (const pitVenueId of ['esplanade-theatre', 'sands-theatre-mbs']) {
      const pv = getVenueById(pitVenueId)!;
      builder.buildVenue(pv, scene);
      expect(
        builder.root.getObjectByName('OrchestraPitAssembly'),
        `[${pitVenueId}] missing OrchestraPitAssembly`,
      ).toBeDefined();
    }
    const vt = getVenueById('victoria-theatre')!;
    builder.buildVenue(vt, scene);
    expect(builder.root.getObjectByName('OrchestraPitAssembly')).toBeUndefined();

    // 4. The Star Theatre (5,142 seats): sculpted theatre + proscenium arch + LED wall + high-density shadow caps
    const star = getVenueById('the-star-theatre')!;
    builder.buildVenue(star, scene);
    expect(builder.root.getObjectByName('ProsceniumArchAssembly')).toBeDefined();
    expect(builder.root.getObjectByName('SculptedTheatreArchitecture')).toBeDefined();
    const seatsMesh = builder.root.getObjectByName('SeatsUpholstery') as
      | THREE.InstancedMesh
      | undefined;
    expect(seatsMesh).toBeDefined();
    expect(seatsMesh!.count).toBe(5142);
    // Dense 5,142-seat theatre disables per-seat & per-audience shadow casting to preserve 60fps
    expect(seatsMesh!.castShadow).toBe(false);
    const audienceBodies = builder.root.getObjectByName('SeatedAudienceBodies') as
      | THREE.InstancedMesh
      | undefined;
    const audienceHeads = builder.root.getObjectByName('SeatedAudienceHeads') as
      | THREE.InstancedMesh
      | undefined;
    expect(audienceBodies?.castShadow).toBe(false);
    expect(audienceHeads?.castShadow).toBe(false);

    builder.dispose();
    materialLib.dispose();
  });

  it('maintains zero 3D structural sightline blocks and solid physical floor/deck support underneath seats across all 9 venues', () => {
    const materialLib = new ProceduralMaterialLibrary(2);
    const builder = new VenueSceneBuilder(materialLib);
    const scene = new THREE.Scene();
    const raycaster = new THREE.Raycaster();
    const origin = new THREE.Vector3();
    const seatBase = new THREE.Vector3();
    const downDir = new THREE.Vector3(0, -1, 0);
    const focus = new THREE.Vector3();
    const frontEdge = new THREE.Vector3();
    const dir = new THREE.Vector3();

    const violations: string[] = [];

    for (const summary of listVenues()) {
      const venue = getVenueById(summary.id)!;
      builder.buildVenue(venue, scene);
      builder.root.updateMatrixWorld(true);

      const blockers: THREE.Object3D[] = [];
      const supports: THREE.Object3D[] = [];
      builder.root.traverse((obj) => {
        if (!(obj as THREE.Mesh).isMesh) return;
        if (obj.name === 'SubfloorSlab' || obj.name === 'FloorRisers') {
          supports.push(obj);
        }
        let cur: THREE.Object3D | null = obj;
        while (cur) {
          if (cur.name.startsWith('Balcony_')) {
            // Clear tempered glass balustrades are transparent (patrons look through them)
            // and vertical glass panes are not walkable floor supports; all opaque structural
            // decks, parapets, metal base shoes, stanchion posts, and handrails remain checked.
            if (!obj.userData.isTransparentBalustrade) {
              blockers.push(obj);
              supports.push(obj);
            }
            break;
          }
          if (
            cur.name === 'ProsceniumArchAssembly' ||
            cur.name === 'OrchestraPitAssembly'
          ) {
            blockers.push(obj);
            break;
          }
          cur = cur.parent;
        }
      });

      const isStadium = venue.dimensions.widthM >= 60;
      const maxFloatGapM = isStadium ? 2.2 : 0.16;

      focus.set(
        venue.stage.focusPoint.x,
        venue.stage.focusPoint.y,
        venue.stage.focusPoint.z,
      );
      frontEdge.set(0, venue.stage.heightM + 0.1, venue.stage.frontEdgeZ - 0.5);

      // Check first, middle, and last seat of EVERY section/row across all 9 venues
      // (covers every balcony lip, curved wing, side box, corner row, pit edge, and overhang edge cleanly within budget)
      const rowGroups = new Map<string, typeof venue.seats[number][]>();
      for (const seat of venue.seats) {
        const key = `${seat.sectionId}|${seat.row}`;
        let group = rowGroups.get(key);
        if (!group) {
          group = [];
          rowGroups.set(key, group);
        }
        group.push(seat);
      }

      for (const rowSeats of rowGroups.values()) {
        const sampleIndices = new Set<number>([
          0,
          Math.floor(rowSeats.length / 2),
          rowSeats.length - 1,
        ]);
        for (const idx of sampleIndices) {
          const seat = rowSeats[idx]!;
          origin.set(seat.eyePosition.x, seat.eyePosition.y, seat.eyePosition.z);

          for (const [label, target] of [
            ['focus', focus],
            ['edge', frontEdge],
          ] as const) {
            dir.subVectors(target, origin);
            const dist = dir.length();
            dir.divideScalar(dist);
            raycaster.set(origin, dir);
            raycaster.near = 0.05;
            raycaster.far = dist - 0.15;
            const hits = raycaster.intersectObjects(blockers, false);
            if (hits.length > 0 && violations.length < 10) {
              violations.push(
                `${venue.id}:${seat.id} (${label}) hit ${hits[0]!.object.parent?.name ?? 'mesh'} at ${hits[0]!.distance.toFixed(2)}m`,
              );
            }
          }

          // Downward support ray starting 0.65m above seat base so any seat buried up to 65cm
          // inside a deck hits the top face instead of bypassing front-face culling
          seatBase.set(seat.position.x, seat.position.y + 0.65, seat.position.z);
          raycaster.set(seatBase, downDir);
          raycaster.near = 0.0;
          raycaster.far = maxFloatGapM + 0.65;
          const supportHits = raycaster.intersectObjects(supports, false);
          if (supportHits.length === 0 && violations.length < 10) {
            violations.push(
              `${venue.id}:${seat.id} floating >${maxFloatGapM}m with no 3D floor/deck support beneath (y=${seat.position.y.toFixed(2)})`,
            );
          } else if (supportHits.length > 0) {
            const topY = supportHits[0]!.point.y;
            if (topY > seat.position.y + 0.07 && violations.length < 10) {
              violations.push(
                `${venue.id}:${seat.id} sunk ${(topY - seat.position.y).toFixed(2)}m into 3D deck`,
              );
            }
          }
        }
      }
    }

    builder.dispose();
    materialLib.dispose();
    expect(violations).toEqual([]);
  });

  it('places authentic 11-section orchestral instrument sprites inside stage bounds across all 9 venues and disposes cleanly', () => {
    const materialLib = new ProceduralMaterialLibrary(2);
    const builder = new VenueSceneBuilder(materialLib);
    const scene = new THREE.Scene();

    for (const summary of listVenues()) {
      const venue = getVenueById(summary.id)!;
      const beacons = buildSymphonicOrchestraBeacons(venue.stage);
      expect(beacons.length).toBe(11);

      const halfStageW = venue.stage.widthM / 2;
      const stageRearZ = venue.stage.frontEdgeZ - venue.stage.depthM;
      for (const b of beacons) {
        expect(Math.abs(b.position.x)).toBeLessThan(halfStageW);
        expect(b.position.z).toBeGreaterThan(stageRearZ);
        expect(b.position.z).toBeLessThan(venue.stage.frontEdgeZ);
        expect(b.position.y).toBeGreaterThan(venue.stage.heightM);
        expect(b.instrument).toBeDefined();
      }

      // Authentic symphonic seating geometry: Violins I stage-left, Cellos & Basses stage-right,
      // Conductor downstage center, Timpani upstage rear
      const conductor = beacons.find((b) => b.id === 'orch-conductor')!;
      const violins1 = beacons.find((b) => b.id === 'orch-violins-1')!;
      const cellos = beacons.find((b) => b.id === 'orch-cellos')!;
      const basses = beacons.find((b) => b.id === 'orch-double-basses')!;
      const timpani = beacons.find((b) => b.id === 'orch-timpani')!;
      expect(violins1.position.x).toBeLessThan(-1);
      expect(cellos.position.x).toBeGreaterThan(1);
      expect(basses.position.x).toBeGreaterThan(cellos.position.x - 0.1);
      expect(conductor.position.z).toBeGreaterThan(timpani.position.z);
    }

    // Verify 3D Sprite attachment, singleton geometry protection, piano visibility & clean disposal
    const esplanade = getVenueById('esplanade-concert-hall')!;
    builder.buildVenue(esplanade, scene);
    const beaconGroup = builder.root.getObjectByName('StageSoundBeacons');
    expect(beaconGroup).toBeDefined();
    let spriteCount = 0;
    let firstSpriteGeo: THREE.BufferGeometry | null = null;
    beaconGroup!.traverse((obj) => {
      if (obj instanceof THREE.Sprite) {
        spriteCount += 1;
        if (!firstSpriteGeo) firstSpriteGeo = obj.geometry;
      }
    });
    expect(spriteCount).toBe(11);
    expect(firstSpriteGeo).not.toBeNull();

    // Global THREE.Sprite._geometry singleton must NEVER be disposed during rebuilds or dispose()
    let spriteGeoDisposeEvents = 0;
    const onSpriteGeoDispose = () => {
      spriteGeoDisposeEvents += 1;
    };
    firstSpriteGeo!.addEventListener('dispose', onSpriteGeoDispose);

    // Full symphonic Orchestra hides GrandPianoSlot so Conductor podium never clips into piano
    const pianoSlot = builder.root.getObjectByName('GrandPianoSlot');
    expect(pianoSlot).toBeDefined();
    expect(pianoSlot!.visible).toBe(false);

    // Solo mode shows GrandPianoSlot; PA Array hides it
    builder.setSoundSourceMode('solo');
    expect(pianoSlot!.visible).toBe(true);
    builder.setAudioEnergy(0.7);
    builder.update(0.016, 1.0);
    builder.setSoundSourceMode('pa-line-array');
    expect(pianoSlot!.visible).toBe(false);
    builder.update(0.016, 1.1);

    // Custom piano beacon in orchestra mode re-enables GrandPianoSlot cleanly
    builder.setSoundSourceMode('orchestra');
    builder.setStageSoundSources([
      {
        id: 'satie-piano',
        label: 'Concert Grand Piano',
        instrument: 'piano',
        position: { x: -3, y: 2, z: -4 },
        colorHex: '#f80',
      },
    ]);
    expect(pianoSlot!.visible).toBe(true);

    // colorWithAlpha safely handles 3-char hex, 6-char hex, 8-char hex, named colors, and rgb()
    expect(colorWithAlpha('#f80', 0.5)).toBe('rgba(255, 136, 0, 0.5)');
    expect(colorWithAlpha('#f5b041', 0.33)).toMatch(/^rgba\(\d+, \d+, \d+, 0\.33\)$/);
    expect(colorWithAlpha('#f5b041cc', 0.8)).toMatch(/^rgba\(\d+, \d+, \d+, 0\.8\)$/);
    expect(colorWithAlpha('gold', 0.6)).toMatch(/^rgba\(\d+, \d+, \d+, 0\.6\)$/);
    expect(colorWithAlpha('rgb(10, 20, 30)', 0.4)).toBe('rgba(10, 20, 30, 0.4)');

    builder.dispose();
    materialLib.dispose();
    firstSpriteGeo!.removeEventListener('dispose', onSpriteGeoDispose);
    expect(spriteGeoDisposeEvents).toBe(0);
  });

  it('adjusts Seat POV eye height and seated crowd dummy heights accurately around 170 cm default while keeping silhouettes planted on seat pans', () => {
    // 1. Pure anthropometric helpers & clamping
    expect(DEFAULT_VIEWER_HEIGHT_CM).toBe(170);
    expect(DEFAULT_CROWD_HEIGHT_CM).toBe(170);
    expect(computeViewerEyeOffsetDeltaM(170)).toBe(0);
    expect(computeSeatedEyeHeightM(170)).toBeCloseTo(1.18, 4);
    expect(computeSeatedEyeHeightM(190)).toBeCloseTo(1.18 + 0.09, 4);
    expect(computeSeatedEyeHeightM(150)).toBeCloseTo(1.18 - 0.09, 4);
    expect(computeSeatedCrownHeightM(190) - computeSeatedCrownHeightM(170)).toBeCloseTo(
      0.104,
      4,
    );
    expect(clampPersonHeightCm(50)).toBe(100);
    expect(clampPersonHeightCm(280)).toBe(220);
    expect(clampPersonHeightCm(Number.NaN)).toBe(170);
    expect(parseHeightQueryParam('162')).toBe(162);
    expect(parseHeightQueryParam('bad')).toBe(170);
    expect(parseHeightQueryParam(null)).toBe(170);

    // 2. CameraRig adjusts Seat POV eye height live and recomputes pitch
    const venue = getVenueById('esplanade-concert-hall')!;
    const seat = venue.seats.find((s) => s.id === venue.defaultSeatId)!;
    const rig = new CameraRig(16 / 9);
    rig.setReducedMotion(true);
    rig.configureForVenue(venue);
    rig.flyToSeat(seat, true);
    rig.update(0.016);
    expect(rig.camera.position.y).toBeCloseTo(seat.eyePosition.y, 4);

    // Taller viewer (195 cm): eye rises by +0.1125 m
    const tallDelta = computeViewerEyeOffsetDeltaM(195);
    rig.setViewerEyeOffsetDeltaM(tallDelta);
    rig.update(0.016);
    expect(rig.camera.position.y).toBeCloseTo(seat.eyePosition.y + tallDelta, 4);

    // Shorter viewer (145 cm): eye lowers by -0.1125 m
    const shortDelta = computeViewerEyeOffsetDeltaM(145);
    rig.setViewerEyeOffsetDeltaM(shortDelta);
    rig.update(0.016);
    expect(rig.camera.position.y).toBeCloseTo(seat.eyePosition.y + shortDelta, 4);

    // 3. Seated crowd dummy height scales mean crown height by 0.52 * deltaH and pivots strictly at seat pan (0.45 m)
    const meanCrown = (crowdHeightCm: number) => {
      const members = computeAudienceLayout(
        venue,
        'full',
        null,
        seat.id,
        crowdHeightCm,
      );
      expect(members.length).toBeGreaterThan(1000);
      let sum = 0;
      for (const m of members) {
        const s = venue.seats[m.seatIndex]!;
        // Seat pan world Y must stay planted at seat.position.y + 0.45 m regardless of crowd height
        const worldPanY = m.y + AUDITORIUM_SEAT_PAN_HEIGHT_M * m.heightScale;
        expect(worldPanY).toBeCloseTo(
          s.position.y + AUDITORIUM_SEAT_PAN_HEIGHT_M,
          4,
        );
        // Crown world Y must equal seat.position.y + m.crownHeightM
        const worldCrownY = m.y + AUDIENCE_BASE_CROWN_HEIGHT_M * m.heightScale;
        expect(worldCrownY).toBeCloseTo(s.position.y + m.crownHeightM, 4);
        sum += m.crownHeightM;
      }
      return sum / members.length;
    };

    const avg150 = meanCrown(150);
    const avg170 = meanCrown(170);
    const avg195 = meanCrown(195);
    const avg105 = meanCrown(105);

    expect(avg105).toBeLessThan(avg150);
    expect(avg150).toBeLessThan(avg170);
    expect(avg170).toBeLessThan(avg195);
    expect(avg195 - avg170).toBeCloseTo(0.25 * 0.52, 2);
    expect(avg170 - avg150).toBeCloseTo(0.2 * 0.52, 2);

    // 4. VenueSceneBuilder updates instanced audience cleanly on setCrowdHeightCm
    const materialLib = new ProceduralMaterialLibrary(2);
    const builder = new VenueSceneBuilder(materialLib);
    const scene = new THREE.Scene();
    builder.buildVenue(venue, scene);
    builder.setCrowdHeightCm(190);
    const headsMesh = builder.root.getObjectByName(
      'SeatedAudienceHeads',
    ) as THREE.InstancedMesh | undefined;
    expect(headsMesh).toBeDefined();
    expect(headsMesh!.count).toBeGreaterThan(1000);

    builder.dispose();
    materialLib.dispose();
    rig.dispose();
  });

  it('defaults 3D seating to acoustic heatmap mode with a Red -> Blue -> Green (worst -> average -> best) color ramp', () => {
    // 1. Default mode & shared Red -> Blue -> Green ramp invariants
    expect(DEFAULT_SEAT_COLOR_MODE).toBe('acoustic-heatmap');
    expect(HEATMAP_COLOR_STOPS.length).toBeGreaterThanOrEqual(3);

    const worstRgb = sampleHeatmapRgb(0);
    const avgRgb = sampleHeatmapRgb(0.5);
    const bestRgb = sampleHeatmapRgb(1);

    // Worst = Red, Average = Blue, Best = Green
    expect(worstRgb).toEqual([239, 68, 68]);
    expect(avgRgb).toEqual([59, 130, 246]);
    expect(bestRgb).toEqual([34, 197, 94]);
    expect(worstRgb[0]).toBeGreaterThan(worstRgb[1]);
    expect(worstRgb[0]).toBeGreaterThan(worstRgb[2]);
    expect(avgRgb[2]).toBeGreaterThan(avgRgb[0]);
    expect(avgRgb[2]).toBeGreaterThan(avgRgb[1]);
    expect(bestRgb[1]).toBeGreaterThan(bestRgb[0]);
    expect(bestRgb[1]).toBeGreaterThan(bestRgb[2]);

    // Clamping & non-finite safety
    expect(sampleHeatmapRgb(-1)).toEqual(worstRgb);
    expect(sampleHeatmapRgb(2)).toEqual(bestRgb);
    expect(sampleHeatmapRgb(Number.NaN)).toEqual(avgRgb);
    expect(sampleHeatmapRgb(Number.POSITIVE_INFINITY)).toEqual(avgRgb);
    expect(sampleHeatmapCss(0)).toBe('rgb(239, 68, 68)');
    expect(sampleHeatmapCss(0.5)).toBe('rgb(59, 130, 246)');
    expect(sampleHeatmapCss(1)).toBe('rgb(34, 197, 94)');
    expect(HEATMAP_CSS_GRADIENT).toContain('#ef4444 0%');
    expect(HEATMAP_CSS_GRADIENT).toContain('#3b82f6 50%');
    expect(HEATMAP_CSS_GRADIENT).toContain('#22c55e 100%');

    // Normalization boundary checks including zero-span (all-equal) degeneracy
    const venue = getVenueById('esplanade-concert-hall')!;
    const pickableSeats = venue.seats.filter(
      (s) => s.id !== venue.defaultSeatId,
    );
    const worstSeat = pickableSeats[0]!;
    const avgSeat = pickableSeats[1]!;
    const bestSeat = pickableSeats[2]!;

    const heatmap: VenueAcousticHeatmap = {
      venueId: venue.id,
      minScore: 40,
      maxScore: 100,
      seats: Object.fromEntries(
        venue.seats.map((s) => {
          const overallScore =
            s.id === worstSeat.id
              ? 40
              : s.id === avgSeat.id
                ? 70
                : s.id === bestSeat.id
                  ? 100
                  : 70;
          return [
            s.id,
            {
              seatId: s.id,
              c80Db: 1,
              drrDb: 0,
              rt60MidSec: 1.8,
              warmth: 1.05,
              overallScore,
            },
          ];
        }),
      ),
    };

    expect(
      normalizeHeatmapMetric(
        heatmap.seats[worstSeat.id]!,
        heatmap,
        'overallScore',
      ),
    ).toBe(0);
    expect(
      normalizeHeatmapMetric(
        heatmap.seats[avgSeat.id]!,
        heatmap,
        'overallScore',
      ),
    ).toBeCloseTo(0.5, 6);
    expect(
      normalizeHeatmapMetric(
        heatmap.seats[bestSeat.id]!,
        heatmap,
        'overallScore',
      ),
    ).toBe(1);
    expect(
      normalizeHeatmapMetric(
        heatmap.seats[avgSeat.id]!,
        { ...heatmap, minScore: 80, maxScore: 80 },
        'overallScore',
      ),
    ).toBe(0.5);

    // 2. Fresh VenueSceneBuilder paints 3D seats with heatmap automatically (no setSeatColorMode needed)
    const materialLib = new ProceduralMaterialLibrary(2);
    const builder = new VenueSceneBuilder(materialLib);
    const scene = new THREE.Scene();
    builder.buildVenue(venue, scene);
    builder.setAcousticHeatmap(heatmap, 'overallScore');

    const upholsteryMesh = builder.root.getObjectByName(
      'SeatsUpholstery',
    ) as THREE.InstancedMesh | undefined;
    expect(upholsteryMesh).toBeDefined();

    const readSrgb = (seatIdx: number): [number, number, number] => {
      const col = new THREE.Color();
      upholsteryMesh!.getColorAt(seatIdx, col);
      const out = { r: 0, g: 0, b: 0 };
      col.getRGB(out, THREE.SRGBColorSpace);
      return [
        Math.round(out.r * 255),
        Math.round(out.g * 255),
        Math.round(out.b * 255),
      ];
    };

    expect(readSrgb(worstSeat.instanceIndex)).toEqual([239, 68, 68]);
    expect(readSrgb(avgSeat.instanceIndex)).toEqual([59, 130, 246]);
    expect(readSrgb(bestSeat.instanceIndex)).toEqual([34, 197, 94]);

    // 3. Stale-venue heatmap falls back cleanly to architectural fabric colors
    builder.setAcousticHeatmap({ ...heatmap, venueId: 'other-venue' }, 'overallScore');
    expect(readSrgb(bestSeat.instanceIndex)).not.toEqual([34, 197, 94]);

    // 4. Switching to architectural mode clears heatmap tint; switching back restores it
    builder.setAcousticHeatmap(heatmap, 'overallScore');
    expect(readSrgb(bestSeat.instanceIndex)).toEqual([34, 197, 94]);
    builder.setSeatColorMode('architectural');
    expect(readSrgb(bestSeat.instanceIndex)).not.toEqual([34, 197, 94]);
    builder.setSeatColorMode('acoustic-heatmap');
    expect(readSrgb(bestSeat.instanceIndex)).toEqual([34, 197, 94]);

    builder.dispose();
    materialLib.dispose();
  });

  it('builds complete architectural balcony balustrades (base shoe, safety glass, stanchions, handrails, and side end-caps) above front-row edges across all 9 venues', () => {
    const materialLib = new ProceduralMaterialLibrary(2);
    const builder = new VenueSceneBuilder(materialLib);
    const scene = new THREE.Scene();

    for (const summary of listVenues()) {
      const venue = getVenueById(summary.id)!;
      builder.buildVenue(venue, scene);
      builder.root.updateMatrixWorld(true);

      const halfW = venue.dimensions.widthM / 2;
      for (const b of venue.balconies) {
        const balcGroup = builder.root.getObjectByName(`Balcony_${b.tierId}`);
        expect(balcGroup, `[${venue.id}] missing Balcony_${b.tierId}`).toBeDefined();

        const rearRailing = balcGroup!.getObjectByName('BalconyRearRailing');
        expect(rearRailing, `[${venue.id}:${b.tierId}] missing BalconyRearRailing`).toBeDefined();
        expect(rearRailing!.getObjectByName('BalconyRailBaseShoe')).toBeDefined();
        const rearGlass = rearRailing!.getObjectByName('BalconyGlassBalustrade');
        expect(rearGlass).toBeDefined();
        expect(rearGlass!.userData.isTransparentBalustrade).toBe(true);
        const rearRail = rearRailing!.getObjectByName('BalconyTopHandrail');
        expect(rearRail).toBeDefined();
        const rearPosts = rearRailing!.getObjectByName('BalconyRailPosts') as
          | THREE.InstancedMesh
          | undefined;
        expect(rearPosts?.count).toBeGreaterThanOrEqual(4);

        const rearRailBox = new THREE.Box3().setFromObject(rearRail!);
        const rearRailCenterY = (rearRailBox.min.y + rearRailBox.max.y) / 2;
        expect(rearRailCenterY - b.frontY).toBeGreaterThanOrEqual(1.0);

        const outerX = Math.min(halfW - 0.1, b.sideOuterX);
        const hasSides =
          b.hasSideGalleries !== false &&
          b.sideEndZ > b.sideStartZ &&
          outerX > b.sideInnerX + 0.05;

        if (hasSides) {
          for (const sideName of ['BalconySideRailing_L', 'BalconySideRailing_R'] as const) {
            const sideRailing = balcGroup!.getObjectByName(sideName);
            expect(sideRailing, `[${venue.id}:${b.tierId}] missing ${sideName}`).toBeDefined();
            expect(sideRailing!.getObjectByName('BalconyRailBaseShoe')).toBeDefined();
            const sideGlass = sideRailing!.getObjectByName('BalconyGlassBalustrade');
            expect(sideGlass).toBeDefined();
            expect(sideGlass!.userData.isTransparentBalustrade).toBe(true);
            const sideRail = sideRailing!.getObjectByName('BalconyTopHandrail');
            expect(sideRail).toBeDefined();
            const sidePosts = sideRailing!.getObjectByName('BalconyRailPosts') as
              | THREE.InstancedMesh
              | undefined;
            expect(sidePosts?.count).toBeGreaterThanOrEqual(1);
            expect(sideRailing!.getObjectByName('BalconyEndReturnHandrail')).toBeDefined();
            const endGlass = sideRailing!.getObjectByName('BalconyEndGlassBalustrade');
            expect(endGlass).toBeDefined();
            expect(endGlass!.userData.isTransparentBalustrade).toBe(true);

            const sideRailBox = new THREE.Box3().setFromObject(sideRail!);
            const sideRailCenterY = (sideRailBox.min.y + sideRailBox.max.y) / 2;
            expect(sideRailCenterY - b.sideFrontY).toBeGreaterThanOrEqual(1.1);
          }
        }
      }
    }

    // Specific Esplanade Concert Hall Circle 1 right side gallery check (guards front-row floor clearance)
    const esplanade = getVenueById('esplanade-concert-hall')!;
    builder.buildVenue(esplanade, scene);
    builder.root.updateMatrixWorld(true);
    const c1RightSeat = esplanade.seats.find((s) => s.id === 'C1-R-A-01')!;
    const c1RightRail = builder.root
      .getObjectByName('Balcony_circle-1')!
      .getObjectByName('BalconySideRailing_R')!
      .getObjectByName('BalconyTopHandrail')!;
    const railBox = new THREE.Box3().setFromObject(c1RightRail);
    const railCenterY = (railBox.min.y + railBox.max.y) / 2;
    expect(railCenterY - c1RightSeat.position.y).toBeGreaterThanOrEqual(0.7);

    builder.dispose();
    materialLib.dispose();
  });
});
