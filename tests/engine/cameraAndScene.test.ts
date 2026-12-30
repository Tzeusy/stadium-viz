import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { CameraRig, computeFloorRiserLayout } from '../../src/engine';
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
});
