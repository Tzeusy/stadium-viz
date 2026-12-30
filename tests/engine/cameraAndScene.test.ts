import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import {
  CameraRig,
  computeAudienceLayout,
  computeFloorRiserLayout,
  ProceduralMaterialLibrary,
  VenueSceneBuilder,
} from '../../src/engine';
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

    // 2. Capitol Theatre: Art Deco fluted walls + proscenium arch + velvet curtain backdrop
    const cap = getVenueById('capitol-theatre')!;
    builder.buildVenue(cap, scene);
    expect(builder.root.getObjectByName('ProsceniumArchAssembly')).toBeDefined();
    expect(builder.root.getObjectByName('ProsceniumCurtainBackdrop')).toBeDefined();

    // 3. The Star Theatre (5,142 seats): proscenium arch + LED wall + high-density shadow caps
    const star = getVenueById('the-star-theatre')!;
    builder.buildVenue(star, scene);
    expect(builder.root.getObjectByName('ProsceniumArchAssembly')).toBeDefined();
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
});
