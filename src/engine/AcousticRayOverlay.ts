import * as THREE from 'three/webgpu';
import type { AcousticRayPath } from '../acoustics/types';

const COLOR_DIRECT = new THREE.Color('#34d399'); // Emerald direct path
const COLOR_EARLY = new THREE.Color('#fbbf24'); // Amber canopy / early reflections (<35 ms)
const COLOR_LATE = new THREE.Color('#38bdf8'); // Cyan lateral / late reflections

const EARLY_REFLECTION_CUTOFF_MS = 35;

/**
 * 3D acoustic ray & bounce-point visualization overlay:
 * - Emerald direct sound path
 * - Amber early / canopy reflections (< 35 ms)
 * - Cyan lateral / late reverberant reflections
 * Batched into 3 line draws + 1 instanced bounce-node mesh for 60fps clarity.
 */
export class AcousticRayOverlay {
  readonly group = new THREE.Group();

  private directLines: THREE.LineSegments | null = null;
  private earlyLines: THREE.LineSegments | null = null;
  private lateLines: THREE.LineSegments | null = null;
  private bounceNodesMesh: THREE.InstancedMesh | null = null;

  private readonly directMat: THREE.LineBasicMaterial;
  private readonly earlyMat: THREE.LineBasicMaterial;
  private readonly lateMat: THREE.LineBasicMaterial;
  private readonly bounceGeo: THREE.SphereGeometry;
  private readonly bounceMat: THREE.MeshBasicMaterial;

  private visible = true;

  constructor() {
    this.group.name = 'AcousticRayOverlay';
    this.group.visible = this.visible;

    this.directMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.earlyMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.lateMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.bounceGeo = new THREE.SphereGeometry(0.16, 10, 10);
    this.bounceMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffffff'),
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.group.visible = visible;
  }

  setRays(rays: readonly AcousticRayPath[]): void {
    this.clearGeometry();

    if (rays.length === 0) {
      return;
    }

    const directPos: number[] = [];
    const directCol: number[] = [];
    const earlyPos: number[] = [];
    const earlyCol: number[] = [];
    const latePos: number[] = [];
    const lateCol: number[] = [];

    const bounces: Array<{
      x: number;
      y: number;
      z: number;
      color: THREE.Color;
      scale: number;
    }> = [];

    for (const ray of rays) {
      const pts = ray.points;
      if (pts.length < 2) continue;

      const isDirect = ray.isDirect;
      const isEarly = !isDirect && ray.delayMs < EARLY_REFLECTION_CUTOFF_MS;
      const baseColor = isDirect
        ? COLOR_DIRECT
        : isEarly
          ? COLOR_EARLY
          : COLOR_LATE;
      const targetPos = isDirect
        ? directPos
        : isEarly
          ? earlyPos
          : latePos;
      const targetCol = isDirect
        ? directCol
        : isEarly
          ? earlyCol
          : lateCol;

      const energyBoost = Math.max(0.45, Math.min(1.4, 0.65 + ray.energy * 0.9));

      for (let i = 0; i < pts.length - 1; i += 1) {
        const a = pts[i];
        const b = pts[i + 1];
        if (!a || !b) continue;

        targetPos.push(a.x, a.y, a.z, b.x, b.y, b.z);

        // Subtle brightness gradient from emitter toward listener
        const fadeA = (1 - (i / pts.length) * 0.25) * energyBoost;
        const fadeB = (1 - ((i + 1) / pts.length) * 0.3) * energyBoost;

        targetCol.push(
          Math.min(1.8, baseColor.r * fadeA),
          Math.min(1.8, baseColor.g * fadeA),
          Math.min(1.8, baseColor.b * fadeA),
          Math.min(1.8, baseColor.r * fadeB),
          Math.min(1.8, baseColor.g * fadeB),
          Math.min(1.8, baseColor.b * fadeB),
        );
      }

      // Collect intermediate surface bounce points
      for (let i = 1; i < pts.length - 1; i += 1) {
        const p = pts[i];
        if (!p) continue;
        bounces.push({
          x: p.x,
          y: p.y,
          z: p.z,
          color: baseColor,
          scale: isEarly ? 1.15 : 0.85,
        });
      }
    }

    this.directLines = this.buildLineSegments(
      directPos,
      directCol,
      this.directMat,
      'DirectAcousticRays',
    );
    this.earlyLines = this.buildLineSegments(
      earlyPos,
      earlyCol,
      this.earlyMat,
      'EarlyReflectionRays',
    );
    this.lateLines = this.buildLineSegments(
      latePos,
      lateCol,
      this.lateMat,
      'LateReflectionRays',
    );

    if (this.directLines) this.group.add(this.directLines);
    if (this.earlyLines) this.group.add(this.earlyLines);
    if (this.lateLines) this.group.add(this.lateLines);

    if (bounces.length > 0) {
      const mesh = new THREE.InstancedMesh(
        this.bounceGeo,
        this.bounceMat,
        bounces.length,
      );
      mesh.name = 'AcousticBounceNodes';
      mesh.frustumCulled = false;

      const dummy = new THREE.Object3D();
      const tint = new THREE.Color();
      for (let i = 0; i < bounces.length; i += 1) {
        const b = bounces[i];
        if (!b) continue;
        dummy.position.set(b.x, b.y, b.z);
        dummy.scale.setScalar(b.scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        tint.copy(b.color).multiplyScalar(1.35);
        mesh.setColorAt(i, tint);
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
    const pulse = 0.88 + Math.sin(elapsedSec * 2.6) * 0.12;
    this.directMat.opacity = 0.88 * pulse + 0.1;
    this.earlyMat.opacity = 0.72 * pulse + 0.08;
    this.bounceMat.opacity = 0.82 * pulse + 0.14;
  }

  private buildLineSegments(
    positions: number[],
    colors: number[],
    material: THREE.LineBasicMaterial,
    name: string,
  ): THREE.LineSegments | null {
    if (positions.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(positions, 3),
    );
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const lines = new THREE.LineSegments(geo, material);
    lines.name = name;
    lines.frustumCulled = false;
    return lines;
  }

  private clearGeometry(): void {
    const meshes: Array<THREE.LineSegments | null> = [
      this.directLines,
      this.earlyLines,
      this.lateLines,
    ];
    for (const line of meshes) {
      if (line) {
        this.group.remove(line);
        line.geometry.dispose();
      }
    }
    this.directLines = null;
    this.earlyLines = null;
    this.lateLines = null;

    if (this.bounceNodesMesh) {
      this.group.remove(this.bounceNodesMesh);
      this.bounceNodesMesh.dispose();
      this.bounceNodesMesh = null;
    }
  }

  dispose(): void {
    this.clearGeometry();
    this.directMat.dispose();
    this.earlyMat.dispose();
    this.lateMat.dispose();
    this.bounceGeo.dispose();
    this.bounceMat.dispose();
  }
}
