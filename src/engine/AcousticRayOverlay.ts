import * as THREE from 'three/webgpu';
import type { AcousticRayPath } from '../acoustics/types';
import type { CameraMode } from './types';

const COLOR_DIRECT = new THREE.Color('#34d399'); // Emerald direct path
const COLOR_EARLY = new THREE.Color('#fbbf24'); // Warm gold early canopy/wall reflections (<45 ms)
const COLOR_LATE = new THREE.Color('#38bdf8'); // Cyan late reverberation

const EARLY_REFLECTION_CUTOFF_MS = 45;
const MAX_VISIBLE_RAYS = 14;
const PULSE_CYCLE_SEC = 2.6;
const VISUAL_WAVE_SPEED_MPS = 26;
const OVERVIEW_LISTENER_TRIM_M = 0.28;
const POV_LISTENER_TRIM_M = 2.4;

function trimPolylineTail(
  points: readonly THREE.Vector3[],
  trimDistM: number,
): THREE.Vector3[] {
  if (points.length < 2 || trimDistM <= 0) {
    return points.map((p) => p.clone());
  }
  const out = points.map((p) => p.clone());
  let remaining = trimDistM;
  while (out.length >= 2 && remaining > 0) {
    const last = out[out.length - 1]!;
    const prev = out[out.length - 2]!;
    const segLen = last.distanceTo(prev);
    if (segLen <= remaining + 0.05) {
      out.pop();
      remaining -= segLen;
    } else {
      const keepRatio = (segLen - remaining) / segLen;
      last.lerpVectors(prev, last, keepRatio);
      remaining = 0;
    }
  }
  return out;
}

interface AnimatedRayTrack {
  readonly points: ReadonlyArray<THREE.Vector3>;
  readonly cumLengths: readonly number[];
  readonly totalLength: number;
  readonly color: THREE.Color;
  readonly pulseScale: number;
  readonly isDirect: boolean;
}

/**
 * Volumetric, animated 3D acoustic wavefront visualization:
 * - Energy-scaled glowing 3D cylindrical beams (replaces 1-px WebGL lines)
 *   • Emerald = Direct sound path from stage to seat
 *   • Gold    = Early reflections (< 45 ms, canopy & lateral walls)
 *   • Cyan    = Late reverberant bounces (>= 45 ms)
 * - Animated travelling wavefront pulse beads moving at proportional physical
 *   arrival speed so direct → early → late arrival order is immediately visible
 * - Glowing surface reflection impact nodes at wall/canopy/balcony bounces
 */
export class AcousticRayOverlay {
  readonly group = new THREE.Group();

  private beamMesh: THREE.InstancedMesh | null = null;
  private pulseMesh: THREE.InstancedMesh | null = null;
  private bounceNodesMesh: THREE.InstancedMesh | null = null;

  private readonly unitBeamGeo: THREE.CylinderGeometry;
  private readonly beamMat: THREE.MeshBasicMaterial;
  private readonly pulseGeo: THREE.SphereGeometry;
  private readonly pulseMat: THREE.MeshBasicMaterial;
  private readonly bounceGeo: THREE.TorusGeometry;
  private readonly bounceMat: THREE.MeshBasicMaterial;

  private animatedTracks: AnimatedRayTrack[] = [];
  private maxTrackLength = 0;
  private lastRays: readonly AcousticRayPath[] = [];
  private cameraMode: CameraMode = 'overview';
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpMid = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpMat = new THREE.Matrix4();

  private visible = false;

  constructor() {
    this.group.name = 'AcousticRayOverlay';
    this.group.visible = this.visible;

    // Unit cylinder (height 1 along +Y, radius 1) scaled per ray segment
    this.unitBeamGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
    this.beamMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffffff'),
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.pulseGeo = new THREE.SphereGeometry(0.115, 14, 12);
    this.pulseMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffffff'),
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.bounceGeo = new THREE.TorusGeometry(0.22, 0.04, 10, 22);
    this.bounceMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffffff'),
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.group.visible = visible;
  }

  setCameraMode(mode: CameraMode): void {
    if (this.cameraMode === mode) return;
    this.cameraMode = mode;
    if (this.lastRays.length > 0) {
      this.rebuildFromRays(this.lastRays);
    }
  }

  setRays(rays: readonly AcousticRayPath[]): void {
    this.lastRays = rays;
    this.rebuildFromRays(rays);
  }

  private rebuildFromRays(rays: readonly AcousticRayPath[]): void {
    this.clearGeometry();

    if (rays.length === 0) {
      return;
    }

    const isPov = this.cameraMode === 'seat-pov';
    const trimTailM = isPov ? POV_LISTENER_TRIM_M : OVERVIEW_LISTENER_TRIM_M;

    // Curate top strongest rays (Direct first, then strongest Early, then Late)
    // so the 3D hall remains legible rather than tangled wireframe spaghetti
    const directRays = rays.filter((r) => r.isDirect && r.points.length >= 2);
    const earlyRays = rays
      .filter(
        (r) =>
          !r.isDirect &&
          r.delayMs < EARLY_REFLECTION_CUTOFF_MS &&
          r.points.length >= 2,
      )
      .sort((a, b) => b.energy - a.energy);
    const lateRays = rays
      .filter(
        (r) =>
          !r.isDirect &&
          r.delayMs >= EARLY_REFLECTION_CUTOFF_MS &&
          r.points.length >= 2,
      )
      .sort((a, b) => b.energy - a.energy);

    const curated: AcousticRayPath[] = [
      ...directRays.slice(0, 3),
      ...earlyRays.slice(0, 7),
      ...lateRays.slice(0, Math.max(0, MAX_VISIBLE_RAYS - Math.min(3, directRays.length) - Math.min(7, earlyRays.length))),
    ];

    interface SegmentItem {
      readonly a: THREE.Vector3;
      readonly b: THREE.Vector3;
      readonly radius: number;
      readonly color: THREE.Color;
    }
    interface BounceItem {
      readonly pos: THREE.Vector3;
      readonly normalHint: THREE.Vector3;
      readonly color: THREE.Color;
      readonly scale: number;
    }

    const segments: SegmentItem[] = [];
    const bounces: BounceItem[] = [];
    const tracks: AnimatedRayTrack[] = [];

    for (const ray of curated) {
      const rawPts = ray.points.map((p) => new THREE.Vector3(p.x, p.y, p.z));
      const pts = trimPolylineTail(rawPts, trimTailM);
      if (pts.length < 2) continue;

      const isDirect = ray.isDirect;
      const isEarly = !isDirect && ray.delayMs < EARLY_REFLECTION_CUTOFF_MS;
      const baseColor = isDirect
        ? COLOR_DIRECT
        : isEarly
          ? COLOR_EARLY
          : COLOR_LATE;

      const energyBoost = Math.max(0.65, Math.min(1.45, 0.78 + ray.energy * 0.85));
      const baseRadius = isPov
        ? isDirect
          ? 0.024
          : isEarly
            ? 0.016
            : 0.011
        : isDirect
          ? 0.044
          : isEarly
            ? 0.028
            : 0.018;

      const cumLengths: number[] = [0];
      let totalLen = 0;

      for (let i = 0; i < pts.length - 1; i += 1) {
        const a = pts[i]!;
        const b = pts[i + 1]!;
        const segLen = a.distanceTo(b);
        totalLen += segLen;
        cumLengths.push(totalLen);
        if (segLen < 0.05) continue;

        const segFade = 1 - (i / pts.length) * 0.24;
        const segColor = baseColor.clone().multiplyScalar(energyBoost * segFade * (isDirect ? 1.35 : isEarly ? 1.1 : 0.8));
        segments.push({
          a,
          b,
          radius: baseRadius * (1 - (i / pts.length) * 0.18),
          color: segColor,
        });
      }

      if (totalLen > 0.2) {
        tracks.push({
          points: pts,
          cumLengths,
          totalLength: totalLen,
          color: baseColor.clone().multiplyScalar(1.5),
          pulseScale: isPov
            ? isDirect
              ? 0.92
              : isEarly
                ? 0.74
                : 0.56
            : isDirect
              ? 1.2
              : isEarly
                ? 0.95
                : 0.72,
          isDirect,
        });
      }

      // Surface bounce rings oriented roughly perpendicular to the incoming+outgoing bisector
      for (let i = 1; i < pts.length - 1; i += 1) {
        const prev = pts[i - 1]!;
        const curr = pts[i]!;
        const next = pts[i + 1]!;
        const inDir = prev.clone().sub(curr).normalize();
        const outDir = next.clone().sub(curr).normalize();
        const bisector = inDir.add(outDir);
        if (bisector.lengthSq() < 1e-4) {
          bisector.set(0, 1, 0);
        } else {
          bisector.normalize();
        }
        bounces.push({
          pos: curr,
          normalHint: bisector,
          color: baseColor.clone().multiplyScalar(1.35),
          scale: isEarly ? 1.25 : 0.9,
        });
      }
    }

    this.animatedTracks = tracks;
    this.maxTrackLength = tracks.reduce(
      (maxLen, tr) => Math.max(maxLen, tr.totalLength),
      0,
    );

    // 1. Volumetric glowing 3D energy beams
    if (segments.length > 0) {
      const beamInst = new THREE.InstancedMesh(
        this.unitBeamGeo,
        this.beamMat,
        segments.length,
      );
      beamInst.name = 'VolumetricAcousticBeams';
      beamInst.frustumCulled = false;

      for (let i = 0; i < segments.length; i += 1) {
        const seg = segments[i]!;
        this.tmpDir.subVectors(seg.b, seg.a);
        const len = this.tmpDir.length();
        if (len < 1e-4) continue;
        this.tmpDir.divideScalar(len);
        this.tmpMid.addVectors(seg.a, seg.b).multiplyScalar(0.5);
        this.tmpQuat.setFromUnitVectors(this.tmpUp, this.tmpDir);
        this.tmpScale.set(seg.radius, len, seg.radius);
        this.tmpMat.compose(this.tmpMid, this.tmpQuat, this.tmpScale);
        beamInst.setMatrixAt(i, this.tmpMat);
        beamInst.setColorAt(i, seg.color);
      }
      beamInst.instanceMatrix.needsUpdate = true;
      if (beamInst.instanceColor) {
        beamInst.instanceColor.needsUpdate = true;
      }
      this.beamMesh = beamInst;
      this.group.add(beamInst);
    }

    // 2. Animated travelling wavefront pulse beads (2 pulses per ray staggered by half cycle)
    if (tracks.length > 0) {
      const pulseCount = tracks.length * 2;
      const pulseInst = new THREE.InstancedMesh(
        this.pulseGeo,
        this.pulseMat,
        pulseCount,
      );
      pulseInst.name = 'AcousticWavefrontPulses';
      pulseInst.frustumCulled = false;

      for (let i = 0; i < tracks.length; i += 1) {
        const tr = tracks[i]!;
        pulseInst.setColorAt(i * 2, tr.color);
        pulseInst.setColorAt(i * 2 + 1, tr.color);
      }
      if (pulseInst.instanceColor) {
        pulseInst.instanceColor.needsUpdate = true;
      }
      this.pulseMesh = pulseInst;
      this.group.add(pulseInst);
      this.updatePulsePositions(0);
    }

    // 3. Glowing surface reflection impact rings at bounce surfaces
    if (bounces.length > 0) {
      const mesh = new THREE.InstancedMesh(
        this.bounceGeo,
        this.bounceMat,
        bounces.length,
      );
      mesh.name = 'AcousticBounceRings';
      mesh.frustumCulled = false;

      const zAxis = new THREE.Vector3(0, 0, 1);
      for (let i = 0; i < bounces.length; i += 1) {
        const b = bounces[i]!;
        this.tmpQuat.setFromUnitVectors(zAxis, b.normalHint);
        this.tmpScale.setScalar(b.scale);
        this.tmpMat.compose(b.pos, this.tmpQuat, this.tmpScale);
        mesh.setMatrixAt(i, this.tmpMat);
        mesh.setColorAt(i, b.color);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) {
        mesh.instanceColor.needsUpdate = true;
      }
      this.bounceNodesMesh = mesh;
      this.group.add(mesh);
    }
  }

  update(elapsedSec: number): void {
    if (!this.visible) return;
    const glowPulse = 0.9 + Math.sin(elapsedSec * 2.4) * 0.1;
    const baseOpacity = this.cameraMode === 'seat-pov' ? 0.32 : 0.4;
    this.beamMat.opacity = baseOpacity * glowPulse;
    this.bounceMat.opacity = 0.8 * glowPulse + 0.12;
    this.updatePulsePositions(elapsedSec);
  }

  private updatePulsePositions(elapsedSec: number): void {
    if (!this.pulseMesh || this.animatedTracks.length === 0) return;

    const maxTravel = PULSE_CYCLE_SEC * VISUAL_WAVE_SPEED_MPS;
    const cycleSpan = Math.max(maxTravel, this.maxTrackLength * 1.15);
    const identQuat = this.tmpQuat.identity();

    for (let i = 0; i < this.animatedTracks.length; i += 1) {
      const track = this.animatedTracks[i]!;

      for (let pIdx = 0; pIdx < 2; pIdx += 1) {
        const instIdx = i * 2 + pIdx;
        const phaseSec =
          (elapsedSec + pIdx * (PULSE_CYCLE_SEC * 0.5)) % PULSE_CYCLE_SEC;
        const distAlong = (phaseSec / PULSE_CYCLE_SEC) * cycleSpan;

        if (distAlong > track.totalLength) {
          // Pulse already arrived at seat — hide cleanly until next emission wave
          this.tmpScale.set(0, 0, 0);
          this.tmpMat.compose(
            track.points[track.points.length - 1]!,
            identQuat,
            this.tmpScale,
          );
          this.pulseMesh.setMatrixAt(instIdx, this.tmpMat);
          continue;
        }

        this.sampleTrackPosition(track, distAlong, this.tmpMid);
        // Smooth fade-in at emitter; in Seat POV fade out gracefully ahead of the eye,
        // in Overview give a smooth arrival pulse at the seat
        const norm = distAlong / Math.max(0.01, track.totalLength);
        const env =
          norm < 0.08
            ? norm / 0.08
            : this.cameraMode === 'seat-pov' && norm > 0.82
              ? Math.max(0, (1 - norm) / 0.18)
              : norm > 0.92
                ? 1 + Math.sin(((norm - 0.92) / 0.08) * Math.PI) * 0.35
                : 1;
        this.tmpScale.setScalar(track.pulseScale * env);
        this.tmpMat.compose(this.tmpMid, identQuat, this.tmpScale);
        this.pulseMesh.setMatrixAt(instIdx, this.tmpMat);
      }
    }

    this.pulseMesh.instanceMatrix.needsUpdate = true;
  }

  private sampleTrackPosition(
    track: AnimatedRayTrack,
    dist: number,
    out: THREE.Vector3,
  ): THREE.Vector3 {
    const { points, cumLengths } = track;
    for (let seg = 0; seg < points.length - 1; seg += 1) {
      const startLen = cumLengths[seg]!;
      const endLen = cumLengths[seg + 1]!;
      if (dist <= endLen || seg === points.length - 2) {
        const span = Math.max(1e-5, endLen - startLen);
        const t = Math.max(0, Math.min(1, (dist - startLen) / span));
        this.tmpA.copy(points[seg]!);
        this.tmpB.copy(points[seg + 1]!);
        return out.lerpVectors(this.tmpA, this.tmpB, t);
      }
    }
    return out.copy(points[points.length - 1]!);
  }

  private clearGeometry(): void {
    const meshes: Array<THREE.InstancedMesh | null> = [
      this.beamMesh,
      this.pulseMesh,
      this.bounceNodesMesh,
    ];
    for (const mesh of meshes) {
      if (mesh) {
        this.group.remove(mesh);
        mesh.dispose();
      }
    }
    this.beamMesh = null;
    this.pulseMesh = null;
    this.bounceNodesMesh = null;
    this.animatedTracks = [];
    this.maxTrackLength = 0;
  }

  dispose(): void {
    this.clearGeometry();
    this.unitBeamGeo.dispose();
    this.beamMat.dispose();
    this.pulseGeo.dispose();
    this.pulseMat.dispose();
    this.bounceGeo.dispose();
    this.bounceMat.dispose();
  }
}
