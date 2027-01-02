import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { VenueAcousticHeatmap } from '../acoustics/types';
import type {
  LiveEventSeatMap,
  SeatAvailabilityStatus,
} from '../adapters/ticketing/types';
import type {
  BalconySpec,
  Seat,
  SoundSourceMode,
  VenueDefinition,
} from '../venues/types';
import { balconyFrontZAtX } from '../venues/venueBuilderUtils';
import {
  buildSymphonicOrchestraBeacons,
  inferStageInstrumentKind,
  OrchestraSpriteAtlas,
} from './OrchestraStageSprites';
import type {
  ProceduralMaterialLibrary,
  VenueMaterialSet,
} from './ProceduralMaterials';
import {
  DEFAULT_CROWD_HEIGHT_CM,
  clampPersonHeightCm,
  computeAudienceMemberDimensions,
} from './sightlineHeights';
import {
  normalizeHeatmapMetric,
  sampleHeatmapRgb,
} from './heatmapColors';
import {
  DEFAULT_SEAT_COLOR_MODE,
  type AcousticHeatmapMetric,
  type CrowdMode,
  type SeatColorMode,
  type StageSoundSourceBeacon,
} from './types';

const MODEL_URLS = {
  seat: './models/concert-seat.glb',
  piano: './models/grand-piano.glb',
  lineArray: './models/line-array.glb',
} as const;

const AVAILABILITY_COLORS: Readonly<Record<SeatAvailabilityStatus, THREE.Color>> =
  {
    available: new THREE.Color('#10b981'), // Emerald
    sold: new THREE.Color('#334155'), // Slate
    held: new THREE.Color('#f59e0b'), // Amber
    wheelchair: new THREE.Color('#06b6d4'), // Cyan
  };

const COLOR_SELECTED = new THREE.Color('#fde047');
const COLOR_COMPARE_A = new THREE.Color('#38bdf8');
const COLOR_COMPARE_B = new THREE.Color('#f472b6');
const COLOR_SEARCH_MATCH = new THREE.Color('#2dd4bf');
const COLOR_HOVER_MIX = new THREE.Color('#fff7d6');

const DEFAULT_BEACON_COLORS = [
  '#f5b041',
  '#38bdf8',
  '#a78bfa',
  '#34d399',
  '#fb7185',
] as const;

interface SeatAssetGeometries {
  readonly upholstery: THREE.BufferGeometry;
  readonly woodShell: THREE.BufferGeometry;
  readonly metalFrame: THREE.BufferGeometry | null;
}

interface HeroAssetCache {
  seatPromise: Promise<SeatAssetGeometries | null> | null;
  pianoPromise: Promise<THREE.Group | null> | null;
  lineArrayPromise: Promise<THREE.Group | null> | null;
  seatGeometries: SeatAssetGeometries | null;
  pianoTemplate: THREE.Group | null;
  lineArrayTemplate: THREE.Group | null;
}

interface CanopyCableRef {
  readonly mesh: THREE.Mesh;
  readonly baseOffsetY: number;
}

interface StageBeaconRef {
  readonly group: THREE.Group;
  readonly outerRing: THREE.Mesh;
  readonly innerRing: THREE.Mesh;
  readonly sprite: THREE.Sprite;
  readonly baseSpriteScale: number;
  readonly baseY: number;
  readonly phase: number;
  readonly weight: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function sampleHeatmapRamp(t01: number, out: THREE.Color): THREE.Color {
  const [r, g, b] = sampleHeatmapRgb(t01);
  return out.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
}

function extractSeatGeometriesFromGltf(gltf: GLTF): SeatAssetGeometries | null {
  gltf.scene.updateMatrixWorld(true);

  let upholstery: THREE.BufferGeometry | null = null;
  let woodShell: THREE.BufferGeometry | null = null;
  let metalFrame: THREE.BufferGeometry | null = null;

  gltf.scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) {
      return;
    }

    const name = `${obj.name} ${obj.parent?.name ?? ''}`.toLowerCase();
    const matName = Array.isArray(obj.material)
      ? obj.material.map((m) => m.name).join(' ').toLowerCase()
      : (obj.material?.name ?? '').toLowerCase();

    const baked = obj.geometry.clone();
    baked.applyMatrix4(obj.matrixWorld);
    baked.computeVertexNormals();

    if (name.includes('upholstery') || matName.includes('velvet')) {
      upholstery?.dispose();
      upholstery = baked;
    } else if (matName.includes('metal') || name.includes('metal')) {
      metalFrame?.dispose();
      metalFrame = baked;
    } else if (!woodShell) {
      woodShell = baked;
    } else if (!metalFrame) {
      metalFrame = baked;
    } else {
      baked.dispose();
    }
  });

  if (!upholstery || !woodShell) {
    (upholstery as THREE.BufferGeometry | null)?.dispose();
    (woodShell as THREE.BufferGeometry | null)?.dispose();
    (metalFrame as THREE.BufferGeometry | null)?.dispose();
    disposeObjectTree(gltf.scene);
    return null;
  }

  disposeObjectTree(gltf.scene);
  return { upholstery, woodShell, metalFrame };
}

function mergeSimpleBoxGeometries(
  parts: ReadonlyArray<{
    readonly w: number;
    readonly h: number;
    readonly d: number;
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly rx?: number;
  }>,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let vertexOffset = 0;

  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3(1, 1, 1);
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();

  for (const part of parts) {
    const box = new THREE.BoxGeometry(part.w, part.h, part.d);
    euler.set(part.rx ?? 0, 0, 0);
    quat.setFromEuler(euler);
    pos.set(part.x, part.y, part.z);
    matrix.compose(pos, quat, scl);
    normalMat.getNormalMatrix(matrix);

    const posAttr = box.getAttribute('position');
    const normAttr = box.getAttribute('normal');
    const uvAttr = box.getAttribute('uv');
    const idxAttr = box.getIndex();

    for (let i = 0; i < posAttr.count; i += 1) {
      v.fromBufferAttribute(posAttr, i).applyMatrix4(matrix);
      positions.push(v.x, v.y, v.z);
      n.fromBufferAttribute(normAttr, i).applyMatrix3(normalMat).normalize();
      normals.push(n.x, n.y, n.z);
      uvs.push(uvAttr.getX(i), uvAttr.getY(i));
    }

    if (idxAttr) {
      for (let i = 0; i < idxAttr.count; i += 1) {
        indices.push(idxAttr.getX(i) + vertexOffset);
      }
    }

    vertexOffset += posAttr.count;
    box.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(positions, 3),
  );
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  merged.setIndex(indices);
  return merged;
}

function createProceduralFallbackSeat(): SeatAssetGeometries {
  const upholstery = mergeSimpleBoxGeometries([
    // Plush seat cushion
    { w: 0.44, h: 0.11, d: 0.44, x: 0, y: 0.44, z: 0.04, rx: -0.05 },
    // Contoured upholstered backrest
    { w: 0.44, h: 0.5, d: 0.09, x: 0, y: 0.72, z: -0.17, rx: -0.14 },
  ]);

  const woodShell = mergeSimpleBoxGeometries([
    // Rear timber acoustic back shell
    { w: 0.46, h: 0.52, d: 0.04, x: 0, y: 0.72, z: -0.22, rx: -0.14 },
    // Left & right contoured timber armrests
    { w: 0.05, h: 0.05, d: 0.42, x: -0.245, y: 0.62, z: 0.0 },
    { w: 0.05, h: 0.05, d: 0.42, x: 0.245, y: 0.62, z: 0.0 },
  ]);

  const metalFrame = mergeSimpleBoxGeometries([
    { w: 0.04, h: 0.6, d: 0.06, x: -0.245, y: 0.3, z: -0.05 },
    { w: 0.04, h: 0.6, d: 0.06, x: 0.245, y: 0.3, z: -0.05 },
    { w: 0.52, h: 0.04, d: 0.24, x: 0, y: 0.02, z: -0.05 },
  ]);

  return { upholstery, woodShell, metalFrame };
}

function createProceduralFallbackPiano(materials: VenueMaterialSet): THREE.Group {
  const group = new THREE.Group();
  group.name = 'FallbackGrandPiano';

  const ebonyMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#101114'),
    roughness: 0.14,
    metalness: 0.22,
  });

  const body = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.34, 2.25), ebonyMat);
  body.position.set(0, 0.88, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const lid = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.05, 2.15), ebonyMat);
  lid.position.set(-0.22, 1.38, 0);
  lid.rotation.z = 0.48;
  lid.castShadow = true;
  group.add(lid);

  const keybed = new THREE.Mesh(
    new THREE.BoxGeometry(1.38, 0.08, 0.26),
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#f7f4ec'),
      roughness: 0.35,
    }),
  );
  keybed.position.set(0, 0.78, -1.16);
  group.add(keybed);

  const legGeo = new THREE.CylinderGeometry(0.045, 0.035, 0.72, 10);
  const legPositions: Array<[number, number]> = [
    [-0.6, -0.9],
    [0.6, -0.9],
    [0, 0.92],
  ];
  for (const [lx, lz] of legPositions) {
    const leg = new THREE.Mesh(legGeo, ebonyMat);
    leg.position.set(lx, 0.36, lz);
    leg.castShadow = true;
    group.add(leg);
  }

  const propStick = new THREE.Mesh(
    new THREE.CylinderGeometry(0.015, 0.015, 0.82, 8),
    materials.metalRail,
  );
  propStick.position.set(0.54, 1.38, 0.25);
  propStick.rotation.z = 0.22;
  group.add(propStick);

  return group;
}

function createProceduralFallbackLineArray(
  materials: VenueMaterialSet,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'FallbackLineArray';

  const bumper = new THREE.Mesh(
    new THREE.BoxGeometry(1.25, 0.14, 0.92),
    materials.darkSteel,
  );
  group.add(bumper);

  const cabGeo = new THREE.BoxGeometry(1.12, 0.28, 0.62);
  for (let i = 0; i < 8; i += 1) {
    const cab = new THREE.Mesh(cabGeo, materials.darkSteel);
    const angle = i * 0.055;
    cab.position.set(0, -0.26 - i * 0.31, -i * i * 0.012);
    cab.rotation.x = angle;
    cab.castShadow = true;
    group.add(cab);
  }

  return group;
}

function createVolumetricBeamGeometry(
  topRadius: number,
  bottomRadius: number,
  height: number,
): THREE.CylinderGeometry {
  const geo = new THREE.CylinderGeometry(
    topRadius,
    bottomRadius,
    height,
    24,
    1,
    true,
  );
  const pos = geo.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 1) {
    const y = pos.getY(i);
    // Smooth fade at both ends, strongest in upper-mid shaft
    const norm = (y + height / 2) / height; // 0 bottom .. 1 top
    const intensity = Math.pow(norm, 0.75) * (1 - Math.pow(norm, 4) * 0.35);
    colors[i * 3] = 1.0 * intensity;
    colors[i * 3 + 1] = 0.87 * intensity;
    colors[i * 3 + 2] = 0.66 * intensity;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

export interface FloorRiserSegment {
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly yawRad: number;
  readonly sectionId: string;
  readonly row: string;
}

export interface AisleLedPlacement {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yawRad: number;
}

const MATERIAL_TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'bumpMap',
  'alphaMap',
  'lightMap',
  'displacementMap',
] as const;

function pointToSegmentDistXZ(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-8) {
    return Math.hypot(px - ax, pz - az);
  }
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / lenSq, 0, 1);
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/**
 * Pure, venue-agnostic floor riser layout generator. Groups non-balcony seats
 * by `(sectionId, row)`, splits across aisle gaps, and subdivides curved rows
 * into chord-hugging oriented slabs strictly below `seat.position.y` so no
 * riser ever crosses open pitch/arena floor or clips above any seat.
 */
export function computeFloorRiserLayout(venue: VenueDefinition): {
  readonly risers: readonly FloorRiserSegment[];
  readonly leds: readonly AisleLedPlacement[];
} {
  const balconyTierIds = new Set(venue.balconies.map((b) => b.tierId));
  const rowGroups = new Map<string, Seat[]>();

  for (const seat of venue.seats) {
    if (balconyTierIds.has(seat.tierId)) continue;
    const key = `${seat.sectionId}::${seat.row}`;
    const bucket = rowGroups.get(key);
    if (bucket) {
      bucket.push(seat);
    } else {
      rowGroups.set(key, [seat]);
    }
  }

  // Estimate per-section minimum row pitch so riser depth stays cleanly inside its own row
  const sectionRowCentroids = new Map<
    string,
    Array<{ x: number; z: number; row: string }>
  >();
  for (const seats of rowGroups.values()) {
    const first = seats[0];
    if (!first) continue;
    let sx = 0;
    let sz = 0;
    for (const s of seats) {
      sx += s.position.x;
      sz += s.position.z;
    }
    const list = sectionRowCentroids.get(first.sectionId) ?? [];
    list.push({ x: sx / seats.length, z: sz / seats.length, row: first.row });
    sectionRowCentroids.set(first.sectionId, list);
  }

  const sectionRiserDepth = new Map<string, number>();
  for (const [secId, centroids] of sectionRowCentroids) {
    let minDist = Infinity;
    for (let i = 0; i < centroids.length; i += 1) {
      const a = centroids[i]!;
      for (let j = i + 1; j < centroids.length; j += 1) {
        const b = centroids[j]!;
        const d = Math.hypot(b.x - a.x, b.z - a.z);
        if (d > 0.35 && d < minDist) {
          minDist = d;
        }
      }
    }
    const depth = Number.isFinite(minDist)
      ? clamp(minDist * 0.86, 0.56, 1.15)
      : 0.82;
    sectionRiserDepth.set(secId, depth);
  }

  const risers: FloorRiserSegment[] = [];
  const leds: AisleLedPlacement[] = [];

  for (const seats of rowGroups.values()) {
    if (seats.length === 0) continue;
    let rowMinY = Infinity;
    for (const s of seats) {
      if (s.position.y < rowMinY) rowMinY = s.position.y;
    }
    // Skip flat ground-level rows resting directly on the subfloor
    if (rowMinY <= 0.04) continue;

    seats.sort((a, b) => a.number - b.number);

    // Estimate nominal seat-to-seat spacing within this row
    const steps: number[] = [];
    for (let i = 0; i + 1 < seats.length; i += 1) {
      const a = seats[i]!;
      const b = seats[i + 1]!;
      const d = Math.hypot(
        b.position.x - a.position.x,
        b.position.z - a.position.z,
      );
      if (d > 0.2 && d < 4.5) steps.push(d);
    }
    steps.sort((a, b) => a - b);
    const nominalStep =
      steps.length > 0 ? clamp(steps[Math.floor(steps.length / 2)]!, 0.52, 2.2) : 0.62;
    const gapBreakDist = Math.max(2.6, nominalStep * 2.25);

    const firstSeat = seats[0]!;
    const depth = sectionRiserDepth.get(firstSeat.sectionId) ?? 0.82;
    const endPad = Math.min(0.46, nominalStep * 0.64);

    // Split row into contiguous runs across central aisle gaps
    const runs: Seat[][] = [];
    let currentRun: Seat[] = [firstSeat];
    for (let i = 1; i < seats.length; i += 1) {
      const prev = seats[i - 1]!;
      const cur = seats[i]!;
      const dist = Math.hypot(
        cur.position.x - prev.position.x,
        cur.position.z - prev.position.z,
      );
      if (dist > gapBreakDist) {
        runs.push(currentRun);
        currentRun = [cur];
      } else {
        currentRun.push(cur);
      }
    }
    runs.push(currentRun);

    for (const run of runs) {
      // Subdivide curved runs greedily so chord deviation never exceeds 0.05 m
      let startIdx = 0;
      while (startIdx < run.length) {
        let endIdx = run.length - 1;
        while (endIdx > startIdx + 1) {
          const a = run[startIdx]!;
          const b = run[endIdx]!;
          let maxDev = 0;
          for (let k = startIdx + 1; k < endIdx; k += 1) {
            const p = run[k]!;
            const dev = pointToSegmentDistXZ(
              p.position.x,
              p.position.z,
              a.position.x,
              a.position.z,
              b.position.x,
              b.position.z,
            );
            if (dev > maxDev) maxDev = dev;
          }
          if (maxDev <= 0.05) {
            break;
          }
          endIdx = Math.floor((startIdx + endIdx) / 2);
        }

        const segStart = run[startIdx]!;
        const segEnd = run[endIdx]!;
        let segMinY = Infinity;
        for (let k = startIdx; k <= endIdx; k += 1) {
          const py = run[k]!.position.y;
          if (py < segMinY) segMinY = py;
        }
        const height = segMinY - 0.004;

        if (height > 0.04) {
          const dx = segEnd.position.x - segStart.position.x;
          const dz = segEnd.position.z - segStart.position.z;
          const chordLen = Math.hypot(dx, dz);
          const yawRad =
            chordLen > 0.01
              ? Math.atan2(-dz, dx)
              : segStart.facingYawRad + Math.PI / 2;
          const width = chordLen + endPad;
          const cx = (segStart.position.x + segEnd.position.x) / 2;
          const cz = (segStart.position.z + segEnd.position.z) / 2;

          risers.push({
            cx,
            cy: height / 2,
            cz,
            width,
            height,
            depth,
            yawRad,
            sectionId: segStart.sectionId,
            row: segStart.row,
          });
        }

        if (endIdx >= run.length - 1) {
          break;
        }
        startIdx = endIdx;
      }

      // Subtle warm aisle-edge LED markers flanking each elevated row run
      const runFirst = run[0]!;
      const runLast = run[run.length - 1]!;
      const rdx = runLast.position.x - runFirst.position.x;
      const rdz = runLast.position.z - runFirst.position.z;
      const rLen = Math.hypot(rdx, rdz);
      const tx = rLen > 0.01 ? rdx / rLen : 1;
      const tz = rLen > 0.01 ? rdz / rLen : 0;
      const runYaw = rLen > 0.01 ? Math.atan2(-rdz, rdx) : 0;

      if (runFirst.position.y > 0.04) {
        leds.push({
          x: runFirst.position.x - tx * (endPad * 0.55),
          y: runFirst.position.y + 0.022,
          z: runFirst.position.z - tz * (endPad * 0.55),
          yawRad: runYaw,
        });
      }
      if (runLast !== runFirst && runLast.position.y > 0.04) {
        leds.push({
          x: runLast.position.x + tx * (endPad * 0.55),
          y: runLast.position.y + 0.022,
          z: runLast.position.z + tz * (endPad * 0.55),
          yawRad: runYaw,
        });
      }
    }
  }

  return { risers, leds };
}

export interface AudienceMemberPlacement {
  readonly seatId: string;
  readonly seatIndex: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yawRad: number;
  readonly heightScale: number;
  readonly widthScale: number;
  readonly crownHeightM: number;
  readonly attireHex: string;
  readonly hairHex: string;
}

const AUDIENCE_ATTIRE_PALETTE = [
  '#232833',
  '#1e2a3c',
  '#35222d',
  '#22312d',
  '#322823',
  '#2c303b',
  '#3c2228',
  '#3a332b',
  '#25303c',
  '#332c39',
] as const;

const AUDIENCE_HAIR_PALETTE = [
  '#1a1715',
  '#2a211b',
  '#3b2d22',
  '#4a3a2d',
  '#231e1b',
  '#5a534e',
  '#2f261e',
  '#171516',
] as const;

function hashSeatSeed(index: number, salt: number): number {
  let h = (Math.imul(index + 1, 2654435761) ^ Math.imul(salt + 17, 2246822519)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 3266489917) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Pure deterministic seated-audience layout generator for sightline obstruction
 * inspection. Populates realistic human seated heights centered on crowdHeightCm
 * (default 170 cm → ~1.21 m – 1.37 m crown vs 1.18 m eye level) with natural
 * posture jitter, always excluding the active Seat POV seat so the camera never
 * clips inside its own occupant.
 */
export function computeAudienceLayout(
  venue: VenueDefinition,
  crowdMode: CrowdMode,
  ticketingMap: LiveEventSeatMap | null,
  povHiddenSeatId: string | null,
  crowdHeightCm: number = DEFAULT_CROWD_HEIGHT_CM,
): readonly AudienceMemberPlacement[] {
  if (crowdMode === 'empty') {
    return [];
  }

  const out: AudienceMemberPlacement[] = [];
  const validTicketMap =
    ticketingMap && ticketingMap.venueId === venue.id ? ticketingMap : null;

  for (let i = 0; i < venue.seats.length; i += 1) {
    const seat = venue.seats[i]!;
    if (seat.id === povHiddenSeatId) {
      continue;
    }

    const hOcc = hashSeatSeed(seat.instanceIndex, 1) % 100;
    if (crowdMode === 'full') {
      // Realistic ~92% sold-out house with occasional natural empty gaps
      if (hOcc >= 92) continue;
    } else if (crowdMode === 'tickets') {
      if (validTicketMap) {
        const st = validTicketMap.seatStates[seat.id]?.status;
        if (st !== 'sold' && st !== 'held') continue;
      } else if (hOcc >= 58) {
        continue;
      }
    }

    const hHeight = (hashSeatSeed(seat.instanceIndex, 2) & 0xffff) / 65535;
    const hWidth = (hashSeatSeed(seat.instanceIndex, 3) & 0xffff) / 65535;
    const hYaw = (hashSeatSeed(seat.instanceIndex, 4) & 0xffff) / 65535;
    const hShift = (hashSeatSeed(seat.instanceIndex, 5) & 0xffff) / 65535;
    const hAttire = hashSeatSeed(seat.instanceIndex, 6) % AUDIENCE_ATTIRE_PALETTE.length;
    const hHair = hashSeatSeed(seat.instanceIndex, 7) % AUDIENCE_HAIR_PALETTE.length;

    const dims = computeAudienceMemberDimensions(crowdHeightCm, hHeight, hWidth);
    const yawJitter = (hYaw - 0.5) * 0.22; // ±6.3 deg natural head/torso angle
    const lateralJitter = (hShift - 0.5) * 0.036; // ±1.8 cm lateral seating offset

    const rightX = Math.cos(seat.facingYawRad);
    const rightZ = -Math.sin(seat.facingYawRad);

    out.push({
      seatId: seat.id,
      seatIndex: i,
      x: seat.position.x + rightX * lateralJitter,
      y: seat.position.y + dims.seatPanOffsetY,
      z: seat.position.z + rightZ * lateralJitter,
      yawRad: seat.facingYawRad + yawJitter,
      heightScale: dims.heightScale,
      widthScale: dims.widthScale,
      crownHeightM: dims.crownHeightM,
      attireHex: AUDIENCE_ATTIRE_PALETTE[hAttire]!,
      hairHex: AUDIENCE_HAIR_PALETTE[hHair]!,
    });
  }

  return out;
}

function mergeNormalizedGeometries(
  parts: ReadonlyArray<{
    readonly geo: THREE.BufferGeometry;
    readonly pos?: readonly [number, number, number];
    readonly rot?: readonly [number, number, number];
    readonly scl?: readonly [number, number, number];
  }>,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let vertexOffset = 0;

  const mat = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const posV = new THREE.Vector3();
  const sclV = new THREE.Vector3();
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();

  for (const part of parts) {
    posV.set(part.pos?.[0] ?? 0, part.pos?.[1] ?? 0, part.pos?.[2] ?? 0);
    euler.set(part.rot?.[0] ?? 0, part.rot?.[1] ?? 0, part.rot?.[2] ?? 0);
    quat.setFromEuler(euler);
    sclV.set(part.scl?.[0] ?? 1, part.scl?.[1] ?? 1, part.scl?.[2] ?? 1);
    mat.compose(posV, quat, sclV);
    normalMat.getNormalMatrix(mat);

    const posAttr = part.geo.getAttribute('position');
    const normAttr = part.geo.getAttribute('normal');
    const idxAttr = part.geo.getIndex();

    for (let i = 0; i < posAttr.count; i += 1) {
      v.fromBufferAttribute(posAttr, i).applyMatrix4(mat);
      positions.push(v.x, v.y, v.z);
      n.fromBufferAttribute(normAttr, i).applyMatrix3(normalMat).normalize();
      normals.push(n.x, n.y, n.z);
    }

    if (idxAttr) {
      for (let i = 0; i < idxAttr.count; i += 1) {
        indices.push(idxAttr.getX(i) + vertexOffset);
      }
    } else {
      for (let i = 0; i < posAttr.count; i += 1) {
        indices.push(i + vertexOffset);
      }
    }

    vertexOffset += posAttr.count;
    part.geo.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  merged.setIndex(indices);
  return merged;
}

interface CurvedPoint3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

function appendIndexedStrip(
  positions: number[],
  uvs: number[],
  indices: number[],
  ringA: readonly CurvedPoint3[],
  ringB: readonly CurvedPoint3[],
  uvScale = 0.25,
  flipDiagonal = false,
): void {
  const n = ringA.length;
  if (n < 2 || ringB.length !== n) return;
  const base = positions.length / 3;
  let arcA = 0;
  let arcB = 0;

  for (let i = 0; i < n; i += 1) {
    const a = ringA[i]!;
    const b = ringB[i]!;
    if (i > 0) {
      const pa = ringA[i - 1]!;
      const pb = ringB[i - 1]!;
      arcA += Math.hypot(a.x - pa.x, a.y - pa.y, a.z - pa.z);
      arcB += Math.hypot(b.x - pb.x, b.y - pb.y, b.z - pb.z);
    }
    const spanV = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
    uvs.push(arcA * uvScale, 0, arcB * uvScale, spanV * uvScale);
  }

  for (let i = 0; i < n - 1; i += 1) {
    const a0 = base + i * 2;
    const b0 = a0 + 1;
    const a1 = a0 + 2;
    const b1 = a0 + 3;
    if (flipDiagonal) {
      indices.push(a0, a1, b0, a1, b1, b0);
    } else {
      indices.push(a0, a1, b1, a0, b1, b0);
    }
  }
}

function appendIndexedQuad(
  positions: number[],
  uvs: number[],
  indices: number[],
  p0: CurvedPoint3,
  p1: CurvedPoint3,
  p2: CurvedPoint3,
  p3: CurvedPoint3,
  uvScale = 0.25,
): void {
  const base = positions.length / 3;
  const uLen = Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z) * uvScale;
  const vLen = Math.hypot(p3.x - p0.x, p3.y - p0.y, p3.z - p0.z) * uvScale;
  positions.push(
    p0.x, p0.y, p0.z,
    p1.x, p1.y, p1.z,
    p2.x, p2.y, p2.z,
    p3.x, p3.y, p3.z,
  );
  uvs.push(0, 0, uLen, 0, uLen, vLen, 0, vLen);
  indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/**
 * Builds a closed solid wedge BufferGeometry (top deck, underside soffit,
 * curved front lip, rear wall, and left/right caps) matching `balconyFrontZAtX`
 * and `computeBalconyDeckY` closely via a subdivided (x × z) top/soffit mesh.
 */
function createCurvedBalconyDeckGeometry(
  b: BalconySpec,
  xs: readonly number[],
  fzs: readonly number[],
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const zSteps = 6;

  const topGrid: CurvedPoint3[][] = [];
  const botGrid: CurvedPoint3[][] = [];

  for (let iz = 0; iz <= zSteps; iz += 1) {
    const t = iz / zSteps;
    const yTop = b.frontY + t * (b.rearY - b.frontY);
    const yBot = b.soffitFrontY + t * (b.soffitRearY - b.soffitFrontY);
    const topRow: CurvedPoint3[] = [];
    const botRow: CurvedPoint3[] = [];
    for (let i = 0; i < xs.length; i += 1) {
      const x = xs[i]!;
      const z = fzs[i]! + t * (b.rearZ - fzs[i]!);
      topRow.push({ x, y: yTop, z });
      botRow.push({ x, y: yBot, z });
    }
    topGrid.push(topRow);
    botGrid.push(botRow);
  }

  // Outward CCW strips: top (+Y), soffit (-Y), front lip (-Z), rear wall (+Z)
  for (let iz = 0; iz < zSteps; iz += 1) {
    appendIndexedStrip(positions, uvs, indices, topGrid[iz + 1]!, topGrid[iz]!);
    appendIndexedStrip(positions, uvs, indices, botGrid[iz]!, botGrid[iz + 1]!);
  }
  appendIndexedStrip(positions, uvs, indices, topGrid[0]!, botGrid[0]!);
  appendIndexedStrip(positions, uvs, indices, botGrid[zSteps]!, topGrid[zSteps]!);

  // Left (-X) and right (+X) closed end caps
  const last = xs.length - 1;
  for (let iz = 0; iz < zSteps; iz += 1) {
    appendIndexedQuad(
      positions,
      uvs,
      indices,
      botGrid[iz]![0]!,
      botGrid[iz + 1]![0]!,
      topGrid[iz + 1]![0]!,
      topGrid[iz]![0]!,
    );
    appendIndexedQuad(
      positions,
      uvs,
      indices,
      botGrid[iz]![last]!,
      topGrid[iz]![last]!,
      topGrid[iz + 1]![last]!,
      botGrid[iz + 1]![last]!,
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a closed curved architectural ribbon (used for curved parapet fascias
 * and curved under-fascia LED cove strips).
 */
function createCurvedRibbonGeometry(
  xs: readonly number[],
  zFronts: readonly number[],
  zBacks: readonly number[],
  yBot: number,
  yTop: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const frontTop: CurvedPoint3[] = [];
  const frontBot: CurvedPoint3[] = [];
  const backTop: CurvedPoint3[] = [];
  const backBot: CurvedPoint3[] = [];

  for (let i = 0; i < xs.length; i += 1) {
    const x = xs[i]!;
    const zf = zFronts[i]!;
    const zb = zBacks[i]!;
    frontTop.push({ x, y: yTop, z: zf });
    frontBot.push({ x, y: yBot, z: zf });
    backTop.push({ x, y: yTop, z: zb });
    backBot.push({ x, y: yBot, z: zb });
  }

  // Front (-Z), back (+Z), top (+Y), bottom (-Y)
  appendIndexedStrip(positions, uvs, indices, frontTop, frontBot);
  appendIndexedStrip(positions, uvs, indices, backBot, backTop);
  appendIndexedStrip(positions, uvs, indices, backTop, frontTop);
  appendIndexedStrip(positions, uvs, indices, frontBot, backBot);

  const last = xs.length - 1;
  appendIndexedQuad(
    positions,
    uvs,
    indices,
    frontBot[0]!,
    backBot[0]!,
    backTop[0]!,
    frontTop[0]!,
  );
  appendIndexedQuad(
    positions,
    uvs,
    indices,
    frontBot[last]!,
    frontTop[last]!,
    backTop[last]!,
    backBot[last]!,
  );

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

interface OrchestraPitBounds {
  readonly widthM: number;
  readonly halfW: number;
  readonly depthM: number;
  readonly z0: number;
  readonly z1: number;
  readonly midZ: number;
  readonly floorY: number;
  readonly depthY: number;
}

/**
 * Resolves clamped subfloor/liner orchestra pit dimensions identically for
 * both `buildFloorAndAisles` (subfloor cutout) and `buildOrchestraPit`.
 */
function resolveOrchestraPitBounds(
  venue: VenueDefinition,
): OrchestraPitBounds | null {
  const pit = venue.architecture.orchestraPit;
  if (!pit || pit.depthM <= 0.1) return null;
  const widthM = Math.min(
    venue.dimensions.widthM - 0.4,
    pit.widthM ?? venue.stage.widthM,
  );
  const z0 = venue.stage.frontEdgeZ;
  const z1 = Math.min(
    venue.dimensions.maxZM - 0.2,
    z0 + Math.max(0.5, pit.depthM),
  );
  const depthM = z1 - z0;
  if (widthM <= 0.2 || depthM <= 0.2) return null;
  const floorY = Math.min(-0.35, pit.recessedY);
  return {
    widthM,
    halfW: widthM / 2,
    depthM,
    z0,
    z1,
    midZ: (z0 + z1) / 2,
    floorY,
    depthY: -floorY,
  };
}

/**
 * Builds a closed stadium corner bowl deck bridging the quadrant
 * `[sideInnerX..outerX] × [frontZ..rearZ]` seamlessly between the sloped side
 * bowl (`sideDeck`) and rear bowl (`rearDeck`) with top `max(rearDeckY, sideDeckY)`
 * and bottom flush on `rearDeck`'s top surface (never dipping below lower soffits).
 */
function createStadiumCornerDeckGeometry(
  b: BalconySpec,
  sign: -1 | 1,
  outerX: number,
): THREE.BufferGeometry {
  const n = 6;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const xMin = sign > 0 ? b.sideInnerX : -outerX;
  const xMax = sign > 0 ? outerX : -b.sideInnerX;
  const zMin = b.frontZ;
  const zMax = b.rearZ;
  const sideSpan = Math.max(0.001, b.sideOuterX - b.sideInnerX);
  const rearSpan = Math.max(0.001, b.rearZ - b.frontZ);

  const topGrid: CurvedPoint3[][] = [];
  const botGrid: CurvedPoint3[][] = [];

  for (let iz = 0; iz <= n; iz += 1) {
    const z = zMin + (iz / n) * (zMax - zMin);
    const v = clamp((z - b.frontZ) / rearSpan, 0, 1);
    const rearY = b.frontY + v * (b.rearY - b.frontY);
    const topRow: CurvedPoint3[] = [];
    const botRow: CurvedPoint3[] = [];
    for (let ix = 0; ix <= n; ix += 1) {
      const x = xMin + (ix / n) * (xMax - xMin);
      const u = clamp((Math.abs(x) - b.sideInnerX) / sideSpan, 0, 1);
      const sideY = b.sideFrontY + u * (b.sideRearY - b.sideFrontY);
      topRow.push({ x, y: Math.max(rearY, sideY), z });
      botRow.push({ x, y: rearY, z });
    }
    topGrid.push(topRow);
    botGrid.push(botRow);
  }

  // Top (+Y) and bottom (-Y) strips — mirror top quad diagonal for right corner (sign > 0)
  // so both left & right stadium corners fold strictly along the max(rearY, sideY) V-crease
  for (let iz = 0; iz < n; iz += 1) {
    appendIndexedStrip(
      positions,
      uvs,
      indices,
      topGrid[iz + 1]!,
      topGrid[iz]!,
      0.25,
      sign > 0,
    );
    appendIndexedStrip(positions, uvs, indices, botGrid[iz]!, botGrid[iz + 1]!);
  }

  // Front (-Z at iz=0) and rear (+Z at iz=n) walls
  appendIndexedStrip(positions, uvs, indices, topGrid[0]!, botGrid[0]!);
  appendIndexedStrip(positions, uvs, indices, botGrid[n]!, topGrid[n]!);

  // Left (-X at ix=0) and right (+X at ix=n) side walls
  for (let iz = 0; iz < n; iz += 1) {
    appendIndexedQuad(
      positions,
      uvs,
      indices,
      botGrid[iz]![0]!,
      botGrid[iz + 1]![0]!,
      topGrid[iz + 1]![0]!,
      topGrid[iz]![0]!,
    );
    appendIndexedQuad(
      positions,
      uvs,
      indices,
      botGrid[iz]![n]!,
      topGrid[iz]![n]!,
      topGrid[iz + 1]![n]!,
      botGrid[iz + 1]![n]!,
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createSeatedAudienceGeometries(): {
  readonly body: THREE.BufferGeometry;
  readonly head: THREE.BufferGeometry;
} {
  // Contoured seated human silhouette: tapered torso + rounded shoulders + lap
  const body = mergeNormalizedGeometries([
    {
      geo: new THREE.CylinderGeometry(0.142, 0.122, 0.44, 10),
      pos: [0, 0.68, -0.055],
      scl: [1.22, 1.0, 0.66],
    },
    {
      geo: new THREE.SphereGeometry(0.162, 10, 8),
      pos: [0, 0.89, -0.055],
      scl: [1.26, 0.56, 0.64],
    },
    {
      geo: new THREE.CylinderGeometry(0.13, 0.115, 0.24, 8),
      pos: [0, 0.52, 0.055],
      rot: [Math.PI / 2, 0, 0],
      scl: [1.18, 1.0, 0.62],
    },
  ]);

  // Neck + realistically proportioned ovoid head (crown = 1.264 m at scale 1.0)
  const head = mergeNormalizedGeometries([
    {
      geo: new THREE.CylinderGeometry(0.044, 0.052, 0.11, 8),
      pos: [0, 0.99, -0.042],
    },
    {
      geo: new THREE.SphereGeometry(0.095, 12, 10),
      pos: [0, 1.155, -0.035],
      scl: [0.92, 1.15, 1.02],
    },
  ]);

  body.userData.sharedAssetGeometry = true;
  head.userData.sharedAssetGeometry = true;
  return { body, head };
}

function disposeObjectTree(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const lights = new Set<THREE.Light>();
  const instancedMeshes = new Set<THREE.InstancedMesh>();

  root.traverse((obj) => {
    if (obj instanceof THREE.Light) {
      lights.add(obj);
    }
    if (obj instanceof THREE.InstancedMesh) {
      instancedMeshes.add(obj);
    }
    if (
      obj instanceof THREE.Mesh ||
      obj instanceof THREE.Line ||
      obj instanceof THREE.LineSegments ||
      obj instanceof THREE.Points ||
      obj instanceof THREE.Sprite
    ) {
      // Never dispose THREE.Sprite's shared module-level singleton geometry
      if (
        obj.geometry &&
        !(obj instanceof THREE.Sprite) &&
        !obj.userData.sharedAssetGeometry
      ) {
        geometries.add(obj.geometry);
      }
      if (obj.material && !obj.userData.sharedVenueMaterial) {
        if (Array.isArray(obj.material)) {
          for (const m of obj.material) {
            if (!m.userData.sharedVenueMaterial) {
              materials.add(m);
            }
          }
        } else if (!obj.material.userData.sharedVenueMaterial) {
          materials.add(obj.material);
        }
      }
    }
  });

  for (const m of materials) {
    const rec = m as unknown as Record<string, unknown>;
    for (const slot of MATERIAL_TEXTURE_SLOTS) {
      const val = rec[slot];
      if (val instanceof THREE.Texture && !val.userData?.sharedVenueTexture) {
        textures.add(val);
      }
    }
  }

  for (const inst of instancedMeshes) {
    inst.dispose();
  }
  for (const l of lights) {
    l.dispose();
  }
  for (const g of geometries) {
    g.dispose();
  }
  for (const t of textures) {
    t.dispose();
  }
  for (const m of materials) {
    m.dispose();
  }
}

/**
 * 100% venue-agnostic architectural 3D scene builder driven purely by
 * VenueDefinition. Builds shell treatments, retractable roof leaves, stage &
 * rear stage landmarks, adjustable acoustic canopy, balconies, volumetric
 * lighting, instanced seating with 3 live color modes + O(1) picking, stage
 * sound source beacons, and seamless async upgrades to Blender .glb hero assets.
 */
export class VenueSceneBuilder {
  readonly root = new THREE.Group();

  private readonly materialLib: ProceduralMaterialLibrary;
  private readonly spriteAtlas = new OrchestraSpriteAtlas();
  private readonly loader = new GLTFLoader();
  private readonly assetCache: HeroAssetCache = {
    seatPromise: null,
    pianoPromise: null,
    lineArrayPromise: null,
    seatGeometries: null,
    pianoTemplate: null,
    lineArrayTemplate: null,
  };

  private venue: VenueDefinition | null = null;
  private materials: VenueMaterialSet | null = null;
  private venueGeneration = 0;
  private disposed = false;
  private hasCustomStageSources = false;
  private hasPianoBeacon = false;

  // Dynamic architectural groups & animated references
  private venueRoot: THREE.Group | null = null;
  private canopyGroup: THREE.Group | null = null;
  private canopyCables: CanopyCableRef[] = [];
  private currentCanopyY = 0;
  private targetCanopyY = 0;
  private canopyCeilingY = 24;

  private roofLeftLeaf: THREE.Object3D | null = null;
  private roofRightLeaf: THREE.Object3D | null = null;
  private roofMaxSlideM = 0;
  private currentRoofOpenRatio = 0;
  private targetRoofOpenRatio = 0;
  private skyDomeMesh: THREE.Mesh | null = null;
  private skyLight: THREE.HemisphereLight | null = null;
  private sceneRef: THREE.Scene | null = null;

  private pianoSlot: THREE.Group | null = null;
  private paArraySlot: THREE.Group | null = null;
  private volumetricsGroup: THREE.Group | null = null;
  private externalModelGroup: THREE.Group | null = null;
  private stageBeaconGroup: THREE.Group | null = null;
  private stageBeacons: StageBeaconRef[] = [];

  // Seating & seated audience instanced meshes + selection/compare visual halos
  private seatGroup: THREE.Group | null = null;
  private seatUpholsteryMesh: THREE.InstancedMesh | null = null;
  private seatWoodMesh: THREE.InstancedMesh | null = null;
  private seatMetalMesh: THREE.InstancedMesh | null = null;
  private fallbackSeatGeos: SeatAssetGeometries | null = null;

  private audienceBodyMesh: THREE.InstancedMesh | null = null;
  private audienceHeadMesh: THREE.InstancedMesh | null = null;
  private audienceGeos: {
    readonly body: THREE.BufferGeometry;
    readonly head: THREE.BufferGeometry;
  } | null = null;
  private audienceBodyMat: THREE.MeshStandardMaterial | null = null;
  private audienceHeadMat: THREE.MeshStandardMaterial | null = null;
  private audienceInstanceToSeatIndex: number[] = [];
  private crowdMode: CrowdMode = 'full';
  private crowdHeightCm: number = DEFAULT_CROWD_HEIGHT_CM;

  private seatIndexById = new Map<string, number>();
  private selectedHalo: THREE.Mesh | null = null;
  private compareAHalo: THREE.Mesh | null = null;
  private compareBHalo: THREE.Mesh | null = null;
  private searchHighlightGroup: THREE.Group | null = null;
  private searchHaloGeo: THREE.TorusGeometry | null = null;
  private searchHaloMat: THREE.MeshBasicMaterial | null = null;

  // Live visual state
  private seatColorMode: SeatColorMode = DEFAULT_SEAT_COLOR_MODE;
  private ticketingMap: LiveEventSeatMap | null = null;
  private acousticHeatmap: VenueAcousticHeatmap | null = null;
  private heatmapMetric: AcousticHeatmapMetric = 'overallScore';
  private selectedSeatId: string | null = null;
  private povHiddenSeatId: string | null = null;
  private hoveredSeatId: string | null = null;
  private compareSeatAId: string | null = null;
  private compareSeatBId: string | null = null;
  private highlightedSeatIds = new Set<string>();
  private soundSourceMode: SoundSourceMode = 'orchestra';
  private volumetricsEnabled = true;
  private audioEnergy = 0;
  private smoothedAudioEnergy = 0;

  private readonly raycaster = new THREE.Raycaster();
  private readonly ndcVec = new THREE.Vector2();
  private readonly scratchColor = new THREE.Color();
  private readonly scratchWoodColor = new THREE.Color();
  private readonly baseSeatColor = new THREE.Color();
  private readonly baseWoodColor = new THREE.Color();

  constructor(materialLib: ProceduralMaterialLibrary) {
    this.materialLib = materialLib;
    this.root.name = 'VenueSceneRoot';
  }

  buildVenue(venue: VenueDefinition, scene: THREE.Scene): void {
    this.clearCurrentVenue();
    this.venueGeneration += 1;
    const gen = this.venueGeneration;

    this.venue = venue;
    this.sceneRef = scene;
    this.hasCustomStageSources = false;
    if (this.ticketingMap && this.ticketingMap.venueId !== venue.id) {
      this.ticketingMap = null;
    }
    if (this.acousticHeatmap && this.acousticHeatmap.venueId !== venue.id) {
      this.acousticHeatmap = null;
    }
    this.materials = this.materialLib.createVenueMaterialSet(venue.architecture);

    // Mark shared venue materials so sub-group disposals don't prematurely destroy them
    for (const val of Object.values(this.materials)) {
      if (val instanceof THREE.Material) {
        val.userData.sharedVenueMaterial = true;
      }
    }

    const vRoot = new THREE.Group();
    vRoot.name = `Venue_${venue.id}`;
    this.venueRoot = vRoot;
    this.root.add(vRoot);

    this.seatIndexById.clear();
    for (let i = 0; i < venue.seats.length; i += 1) {
      const seat = venue.seats[i];
      if (seat) {
        this.seatIndexById.set(seat.id, i);
      }
    }

    const initialPreset = venue.acousticPresets[0];
    this.soundSourceMode = initialPreset?.soundSourceMode ?? 'orchestra';
    this.currentRoofOpenRatio = initialPreset?.roofOpenRatio ?? 0;
    this.targetRoofOpenRatio = this.currentRoofOpenRatio;

    this.configureAtmosphere(venue, scene);
    this.buildLightingRig(venue, vRoot);
    this.buildSkyAndEnclosure(venue, vRoot, this.materials);
    this.buildFloorAndAisles(venue, vRoot, this.materials);
    this.buildStageAndProps(venue, vRoot, this.materials, gen);
    this.buildRearStageFeature(venue, vRoot, this.materials);
    this.buildCanopy(venue, vRoot, this.materials);
    this.buildBalconies(venue, vRoot, this.materials);
    this.buildInstancedSeating(venue, vRoot, this.materials, gen);
    this.buildSeatedAudience(venue, vRoot);
    this.buildSelectionHalos(vRoot);

    this.stageBeaconGroup = new THREE.Group();
    this.stageBeaconGroup.name = 'StageSoundBeacons';
    vRoot.add(this.stageBeaconGroup);

    // Initialize default beacons from active sound source mode
    this.syncDefaultBeaconsFromStage(venue);

    // Optional custom external venue GLB override
    if (venue.architecture.externalModelUrl) {
      this.loadExternalVenueModel(
        venue.architecture.externalModelUrl,
        vRoot,
        gen,
      );
    }

    this.applySoundSourceVisibility();
    this.applyRoofTransformImmediate();
    this.recolorAllSeats();
  }

  private configureAtmosphere(
    venue: VenueDefinition,
    scene: THREE.Scene,
  ): void {
    const depth = Math.max(20, venue.dimensions.maxZM - venue.dimensions.minZM);
    const bgColor = new THREE.Color(venue.architecture.palette.shellHex).multiplyScalar(
      0.55,
    );
    if (
      venue.enclosureType === 'retractable-roof' ||
      venue.enclosureType === 'open-air-stadium'
    ) {
      bgColor.set('#080d1a');
    }
    scene.background = bgColor;
    const fogDensity = clamp(0.0021 * (46 / depth), 0.00055, 0.0028);
    scene.fog = new THREE.FogExp2(bgColor.getHex(), fogDensity);
  }

  private buildLightingRig(venue: VenueDefinition, parent: THREE.Group): void {
    const { widthM, minZM, maxZM, ceilingHeightM } = venue.dimensions;
    const isWarmHall = venue.enclosureType === 'enclosed-hall';
    const isStadium = venue.architecture.wallTreatment === 'concrete-bowl';

    const hemi = new THREE.HemisphereLight(
      isWarmHall ? '#ffefd6' : '#dceaff',
      isWarmHall ? '#3c281b' : '#1b2436',
      isWarmHall ? 0.92 : 0.95,
    );
    this.skyLight = hemi;
    parent.add(hemi);

    // Key architectural directional stage light with soft venue-fitted shadows
    const keyLight = new THREE.DirectionalLight(
      isWarmHall ? '#ffe2b8' : '#f4f8ff',
      isWarmHall ? 2.25 : 2.45,
    );
    keyLight.position.set(
      widthM * 0.16,
      ceilingHeightM * 0.88,
      venue.stage.frontEdgeZ + Math.max(10, (maxZM - minZM) * 0.22),
    );
    keyLight.target.position.set(
      venue.stage.focusPoint.x,
      venue.stage.heightM,
      venue.stage.focusPoint.z,
    );
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.04;
    const shadowHalf = Math.min(72, Math.max(widthM, maxZM - minZM) * 0.62);
    keyLight.shadow.camera.left = -shadowHalf;
    keyLight.shadow.camera.right = shadowHalf;
    keyLight.shadow.camera.top = shadowHalf;
    keyLight.shadow.camera.bottom = -shadowHalf;
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = ceilingHeightM * 2.6 + (maxZM - minZM);
    parent.add(keyLight);
    parent.add(keyLight.target);

    // Stage accent uplight & warm grazing house lights (kept to 4 point lights for 60fps)
    const decayDist = Math.max(widthM, maxZM - minZM) * 1.25;
    const stageWarm = new THREE.PointLight(
      isWarmHall ? '#ffd498' : '#d6e9ff',
      isStadium ? 290 : isWarmHall ? (widthM > 40 ? 185 : 115) : 180,
      decayDist,
      1.55,
    );
    stageWarm.position.set(
      0,
      Math.min(ceilingHeightM * 0.55, venue.stage.heightM + 10.5),
      venue.stage.focusPoint.z + 2.0,
    );
    parent.add(stageWarm);

    const wallWashColor = isWarmHall ? '#ffc278' : '#8ec4ff';
    const washIntensity = isStadium
      ? 250
      : isWarmHall
        ? widthM > 40
          ? 165
          : 95
        : 155;
    const washZ = venue.stage.frontEdgeZ + (maxZM - venue.stage.frontEdgeZ) * 0.38;

    const leftWash = new THREE.PointLight(
      wallWashColor,
      washIntensity,
      decayDist,
      1.58,
    );
    leftWash.position.set(
      -widthM * 0.36,
      ceilingHeightM * 0.48,
      washZ,
    );
    parent.add(leftWash);

    const rightWash = new THREE.PointLight(
      wallWashColor,
      washIntensity,
      decayDist,
      1.58,
    );
    rightWash.position.set(
      widthM * 0.36,
      ceilingHeightM * 0.48,
      washZ,
    );
    parent.add(rightWash);

    // Rear house warm architectural fill so balconies & back seating read cleanly
    const rearFill = new THREE.PointLight(
      isWarmHall ? '#ffd49e' : '#b8d5fa',
      isStadium ? 230 : isWarmHall ? (widthM > 40 ? 155 : 95) : 150,
      decayDist,
      1.6,
    );
    rearFill.position.set(
      0,
      ceilingHeightM * 0.65,
      maxZM - (maxZM - venue.stage.frontEdgeZ) * 0.25,
    );
    parent.add(rearFill);
  }

  private buildSkyAndEnclosure(
    venue: VenueDefinition,
    parent: THREE.Group,
    mats: VenueMaterialSet,
  ): void {
    const { widthM, minZM, maxZM, ceilingHeightM } = venue.dimensions;
    const halfW = widthM / 2;
    const depthM = maxZM - minZM;
    const midZ = (minZM + maxZM) / 2;
    const wallT = 0.65;

    // Deep twilight night sky dome for open-air or retractable-roof venues
    if (
      venue.enclosureType === 'retractable-roof' ||
      venue.enclosureType === 'open-air-stadium'
    ) {
      const skyRadius = Math.max(widthM, depthM, ceilingHeightM) * 2.1;
      const skyGeo = new THREE.SphereGeometry(skyRadius, 32, 20);
      const pos = skyGeo.getAttribute('position');
      const colors = new Float32Array(pos.count * 3);
      const horizon = new THREE.Color('#13213c');
      const zenith = new THREE.Color('#040814');
      const tmp = new THREE.Color();
      for (let i = 0; i < pos.count; i += 1) {
        const ny = clamp(pos.getY(i) / skyRadius, 0, 1);
        tmp.copy(horizon).lerp(zenith, Math.pow(ny, 0.55));
        colors[i * 3] = tmp.r;
        colors[i * 3 + 1] = tmp.g;
        colors[i * 3 + 2] = tmp.b;
      }
      skyGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const skyMat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.BackSide,
        fog: false,
      });
      const skyDome = new THREE.Mesh(skyGeo, skyMat);
      skyDome.position.set(0, 0, midZ);
      this.skyDomeMesh = skyDome;
      parent.add(skyDome);

      // Subtle night sky stars above the bowl
      const starCount = 260;
      const starPos = new Float32Array(starCount * 3);
      for (let i = 0; i < starCount; i += 1) {
        const theta = ((i * 137.508) % 360) * (Math.PI / 180);
        const phi = 0.12 + ((i * 0.6180339) % 1) * 0.92;
        const r = skyRadius * 0.92;
        starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
        starPos[i * 3 + 1] = Math.abs(r * Math.cos(phi)) + ceilingHeightM * 0.3;
        starPos[i * 3 + 2] = midZ + r * Math.sin(phi) * Math.sin(theta);
      }
      const starGeo = new THREE.BufferGeometry();
      starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
      const starMat = new THREE.PointsMaterial({
        color: new THREE.Color('#dbeafe'),
        size: 1.4,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.72,
        fog: false,
      });
      parent.add(new THREE.Points(starGeo, starMat));
    }

    // Outer acoustic shell perimeter walls
    const sideWallGeo = new THREE.BoxGeometry(wallT, ceilingHeightM, depthM);
    const leftWall = new THREE.Mesh(sideWallGeo, mats.shell);
    leftWall.position.set(-halfW - wallT / 2, ceilingHeightM / 2, midZ);
    leftWall.receiveShadow = true;
    parent.add(leftWall);

    const rightWall = new THREE.Mesh(sideWallGeo, mats.shell);
    rightWall.position.set(halfW + wallT / 2, ceilingHeightM / 2, midZ);
    rightWall.receiveShadow = true;
    parent.add(rightWall);

    const endWallGeo = new THREE.BoxGeometry(
      widthM + wallT * 2,
      ceilingHeightM,
      wallT,
    );
    const upstageWall = new THREE.Mesh(endWallGeo, mats.shell);
    upstageWall.position.set(0, ceilingHeightM / 2, minZM - wallT / 2);
    upstageWall.receiveShadow = true;
    parent.add(upstageWall);

    const rearWall = new THREE.Mesh(endWallGeo, mats.shell);
    rearWall.position.set(0, ceilingHeightM / 2, maxZM + wallT / 2);
    rearWall.receiveShadow = true;
    parent.add(rearWall);

    // Wall architectural treatments driven strictly by wallTreatment
    const { wallTreatment } = venue.architecture;
    if (wallTreatment === 'timber-louvres') {
      this.buildTimberLouvreArchitecture(venue, parent, mats);
    } else if (wallTreatment === 'sculpted-theatre') {
      this.buildSculptedTheatreArchitecture(venue, parent, mats);
    } else if (wallTreatment === 'neoclassical-plaster') {
      this.buildNeoclassicalTheatreArchitecture(venue, parent, mats);
    } else if (wallTreatment === 'art-deco-fluted') {
      this.buildArtDecoTheatreArchitecture(venue, parent, mats);
    } else if (wallTreatment === 'acoustic-baffles') {
      this.buildAcousticBaffleArenaArchitecture(venue, parent, mats);
    } else {
      this.buildConcreteBowlStadiumArchitecture(venue, parent, mats);
    }

    // Roof / ceiling structure driven by enclosureType
    if (venue.enclosureType === 'retractable-roof') {
      this.buildRetractableRoof(venue, parent, mats);
    } else if (venue.enclosureType !== 'open-air-stadium') {
      const ceiling = new THREE.Mesh(
        new THREE.BoxGeometry(widthM + wallT * 2, 0.7, depthM + wallT * 2),
        mats.shell,
      );
      ceiling.position.set(0, ceilingHeightM + 0.35, midZ);
      parent.add(ceiling);
    }
  }

  private buildTimberLouvreArchitecture(
    venue: VenueDefinition,
    parent: THREE.Group,
    mats: VenueMaterialSet,
  ): void {
    const { widthM, minZM, maxZM, ceilingHeightM } = venue.dimensions;
    const halfW = widthM / 2;
    const depthM = maxZM - minZM;
    const midZ = (minZM + maxZM) / 2;

    // Textured slatted acoustic panels lining side & rear walls
    const sidePanelGeo = new THREE.BoxGeometry(0.18, ceilingHeightM - 1.2, depthM - 0.8);
    for (const sign of [-1, 1] as const) {
      const panel = new THREE.Mesh(sidePanelGeo, mats.wallFeature);
      panel.position.set(sign * (halfW - 0.14), ceilingHeightM / 2, midZ);
      panel.receiveShadow = true;
      parent.add(panel);
    }

    // Sculptural 3D vertical acoustic timber fins + pilaster shadow reveals
    const finSpacing = 0.85;
    const finCountPerSide = Math.max(12, Math.floor((depthM - 2) / finSpacing));
    const finGeo = new THREE.BoxGeometry(0.24, ceilingHeightM - 1.6, 0.11);
    const finInst = new THREE.InstancedMesh(
      finGeo,
      mats.woodPrimary,
      finCountPerSide * 2,
    );
    finInst.receiveShadow = true;
    const dummy = new THREE.Object3D();
    let idx = 0;
    for (const sign of [-1, 1] as const) {
      for (let i = 0; i < finCountPerSide; i += 1) {
        const z = minZM + 1.0 + i * finSpacing;
        const isPilaster = i % 5 === 0;
        dummy.position.set(
          sign * (halfW - (isPilaster ? 0.32 : 0.2)),
          ceilingHeightM / 2,
          z,
        );
        dummy.scale.set(isPilaster ? 1.85 : 1, 1, isPilaster ? 2.4 : 1);
        dummy.updateMatrix();
        finInst.setMatrixAt(idx++, dummy.matrix);
      }
    }
    finInst.instanceMatrix.needsUpdate = true;
    parent.add(finInst);

    // Warm grazing architectural cornice & base wall-wash LED coves
    const coveGeo = new THREE.BoxGeometry(0.12, 0.14, depthM - 1.8);
    for (const sign of [-1, 1] as const) {
      const upperCove = new THREE.Mesh(coveGeo, mats.warmEmissive);
      upperCove.position.set(sign * (halfW - 0.48), ceilingHeightM - 0.85, midZ);
      parent.add(upperCove);

      const lowerCove = new THREE.Mesh(coveGeo, mats.aisleLed);
      lowerCove.position.set(sign * (halfW - 0.42), 0.22, midZ);
      parent.add(lowerCove);
    }

    // Coffered acoustic timber ceiling beams
    const beamCount = Math.max(5, Math.floor(depthM / 6.2));
    const beamGeo = new THREE.BoxGeometry(widthM - 0.8, 0.55, 0.55);
    for (let i = 0; i < beamCount; i += 1) {
      const z = minZM + ((i + 0.5) / beamCount) * depthM;
      const beam = new THREE.Mesh(beamGeo, mats.woodAccent);
      beam.position.set(0, ceilingHeightM - 0.3, z);
      parent.add(beam);
    }
  }

  private buildSculptedTheatreArchitecture(
    venue: VenueDefinition,
    parent: THREE.Group,
    mats: VenueMaterialSet,
  ): void {
    const { widthM, minZM, maxZM, ceilingHeightM } = venue.dimensions;
    const halfW = widthM / 2;
    const depthM = maxZM - minZM;
    const midZ = (minZM + maxZM) / 2;

    const sculptedGroup = new THREE.Group();
    sculptedGroup.name = 'SculptedTheatreArchitecture';
    parent.add(sculptedGroup);

    // Warm contoured acoustic timber base cladding along both side walls
    const sidePanelGeo = new THREE.BoxGeometry(
      0.18,
      ceilingHeightM - 1.0,
      depthM - 0.8,
    );
    for (const sign of [-1, 1] as const) {
      const panel = new THREE.Mesh(sidePanelGeo, mats.wallFeature);
      panel.position.set(sign * (halfW - 0.14), ceilingHeightM / 2, midZ);
      panel.receiveShadow = true;
      sculptedGroup.add(panel);
    }

    // Sweeping warm terraced acoustic wood wall ribs with organic undulating relief
    const ribSpacing = 1.35;
    const ribCountPerSide = Math.max(12, Math.floor((depthM - 2.4) / ribSpacing));
    const ribGeo = new THREE.BoxGeometry(0.32, ceilingHeightM - 1.8, 0.24);
    const ribInst = new THREE.InstancedMesh(
      ribGeo,
      mats.woodPrimary,
      ribCountPerSide * 2,
    );
    ribInst.receiveShadow = true;
    const dummy = new THREE.Object3D();
    let ribIdx = 0;
    for (const sign of [-1, 1] as const) {
      for (let i = 0; i < ribCountPerSide; i += 1) {
        const t = i / Math.max(1, ribCountPerSide - 1);
        const z = minZM + 1.2 + t * (depthM - 2.4);
        const wave = 0.65 + 0.55 * Math.sin(t * Math.PI * 3.5);
        const depthScale = 0.8 + 0.9 * wave;
        dummy.position.set(
          sign * (halfW - 0.18 - depthScale * 0.14),
          ceilingHeightM / 2,
          z,
        );
        dummy.rotation.set(0, sign * Math.cos(t * Math.PI * 3.5) * 0.12, 0);
        dummy.scale.set(depthScale, 1, 1);
        dummy.updateMatrix();
        ribInst.setMatrixAt(ribIdx++, dummy.matrix);
      }
    }
    ribInst.instanceMatrix.needsUpdate = true;
    sculptedGroup.add(ribInst);

    // Sculpted horizontal architectural wave bands wrapping both auditorium walls
    const bandFracs = [0.22, 0.43, 0.64, 0.83];
    const bandSegs = Math.max(10, Math.floor((depthM - 2.0) / 3.2));
    const segLen = (depthM - 2.0) / bandSegs;
    const bandGeo = new THREE.BoxGeometry(0.46, 0.52, segLen * 0.96);
    const bandInst = new THREE.InstancedMesh(
      bandGeo,
      mats.woodAccent,
      bandFracs.length * bandSegs * 2,
    );
    bandInst.receiveShadow = true;
    let bandIdx = 0;
    for (const sign of [-1, 1] as const) {
      for (let b = 0; b < bandFracs.length; b += 1) {
        const baseY = ceilingHeightM * bandFracs[b]!;
        for (let s = 0; s < bandSegs; s += 1) {
          const t = (s + 0.5) / bandSegs;
          const z = minZM + 1.0 + t * (depthM - 2.0);
          const waveY = Math.sin(t * Math.PI * 2 + b * 0.9) * 0.42;
          const waveX = 0.24 + 0.18 * (0.5 + 0.5 * Math.cos(t * Math.PI * 3 + b));
          dummy.position.set(sign * (halfW - 0.18 - waveX), baseY + waveY, z);
          dummy.rotation.set(
            Math.cos(t * Math.PI * 2 + b * 0.9) * 0.045,
            0,
            sign * 0.08,
          );
          dummy.scale.set(0.85 + waveX, 1, 1);
          dummy.updateMatrix();
          bandInst.setMatrixAt(bandIdx++, dummy.matrix);
        }
      }
    }
    bandInst.instanceMatrix.needsUpdate = true;
    sculptedGroup.add(bandInst);

    // Warm indirect brass trim rails & glowing architectural light coves (no stadium floodlights)
    const brassTrimGeo = new THREE.BoxGeometry(0.14, 0.1, depthM - 1.6);
    const warmCoveGeo = new THREE.BoxGeometry(0.1, 0.11, depthM - 2.0);
    for (const sign of [-1, 1] as const) {
      for (const yFrac of [0.22, 0.64, 0.85]) {
        const brass = new THREE.Mesh(brassTrimGeo, mats.metalRail);
        brass.position.set(sign * (halfW - 0.52), ceilingHeightM * yFrac + 0.28, midZ);
        sculptedGroup.add(brass);
      }

      const upperCove = new THREE.Mesh(warmCoveGeo, mats.warmEmissive);
      upperCove.position.set(sign * (halfW - 0.56), ceilingHeightM * 0.85 - 0.08, midZ);
      sculptedGroup.add(upperCove);

      const midCove = new THREE.Mesh(warmCoveGeo, mats.aisleLed);
      midCove.position.set(sign * (halfW - 0.56), ceilingHeightM * 0.43 - 0.28, midZ);
      sculptedGroup.add(midCove);
    }

    // Suspended sculptural timber ceiling clouds spanning the auditorium volume
    const cloudStartZ = Math.max(minZM + 3.0, venue.stage.frontEdgeZ - 2.0);
    const cloudEndZ = maxZM - 3.0;
    const cloudSpanZ = Math.max(6.0, cloudEndZ - cloudStartZ);
    const cloudRows = Math.max(4, Math.min(8, Math.floor(cloudSpanZ / 6.5)));
    const cloudDepth = Math.min(4.2, (cloudSpanZ / cloudRows) * 0.66);

    for (let i = 0; i < cloudRows; i += 1) {
      const t = cloudRows === 1 ? 0.5 : i / (cloudRows - 1);
      const z = cloudStartZ + (0.08 + t * 0.84) * cloudSpanZ;
      const archLift = Math.sin(t * Math.PI) * 0.45;
      const cloudY = ceilingHeightM - 1.45 + archLift;
      const cloudW = widthM * (0.76 + Math.sin(t * Math.PI) * 0.1);

      const cloudGroup = new THREE.Group();
      cloudGroup.position.set(0, cloudY, z);
      cloudGroup.rotation.x = 0.055 - t * 0.09;

      const centerCloud = new THREE.Mesh(
        new THREE.BoxGeometry(cloudW * 0.56, 0.28, cloudDepth),
        mats.woodPrimary,
      );
      cloudGroup.add(centerCloud);

      for (const sign of [-1, 1] as const) {
        const wing = new THREE.Mesh(
          new THREE.BoxGeometry(cloudW * 0.24, 0.24, cloudDepth * 0.9),
          mats.woodAccent,
        );
        wing.position.set(sign * (cloudW * 0.39), 0.18, 0);
        wing.rotation.z = sign * 0.15;
        cloudGroup.add(wing);

        const trim = new THREE.Mesh(
          new THREE.BoxGeometry(cloudW * 0.92, 0.07, 0.07),
          mats.metalRail,
        );
        trim.position.set(0, -0.14, sign * (cloudDepth * 0.46));
        cloudGroup.add(trim);
      }

      const uplight = new THREE.Mesh(
        new THREE.BoxGeometry(cloudW * 0.52, 0.06, 0.12),
        mats.warmEmissive,
      );
      uplight.position.set(0, 0.18, 0);
      cloudGroup.add(uplight);

      sculptedGroup.add(cloudGroup);
    }
  }

  private buildNeoclassicalTheatreArchitecture(
    venue: VenueDefinition,
    parent: THREE.Group,
    mats: VenueMaterialSet,
  ): void {
    const { widthM, minZM, maxZM, ceilingHeightM } = venue.dimensions;
    const halfW = widthM / 2;
    const depthM = maxZM - minZM;
    const midZ = (minZM + maxZM) / 2;

    // Classical lime-plaster upper wall panels + rich timber wainscoting dado
    const dadoH = Math.min(3.4, ceilingHeightM * 0.22);
    const upperH = Math.max(2, ceilingHeightM - dadoH - 0.8);
    const upperPanelGeo = new THREE.BoxGeometry(0.18, upperH, depthM - 0.8);
    const dadoGeo = new THREE.BoxGeometry(0.26, dadoH, depthM - 0.8);
    const corniceGeo = new THREE.BoxGeometry(0.42, 0.48, depthM - 0.6);
    const chairRailGeo = new THREE.BoxGeometry(0.32, 0.14, depthM - 0.6);
    const coveGeo = new THREE.BoxGeometry(0.12, 0.12, depthM - 1.6);

    for (const sign of [-1, 1] as const) {
      const upper = new THREE.Mesh(upperPanelGeo, mats.wallFeature);
      upper.position.set(sign * (halfW - 0.14), dadoH + upperH / 2, midZ);
      upper.receiveShadow = true;
      parent.add(upper);

      const dado = new THREE.Mesh(dadoGeo, mats.woodAccent);
      dado.position.set(sign * (halfW - 0.18), dadoH / 2, midZ);
      dado.receiveShadow = true;
      parent.add(dado);

      const chairRail = new THREE.Mesh(chairRailGeo, mats.metalRail);
      chairRail.position.set(sign * (halfW - 0.2), dadoH + 0.06, midZ);
      parent.add(chairRail);

      const cornice = new THREE.Mesh(corniceGeo, mats.woodPrimary);
      cornice.position.set(sign * (halfW - 0.26), ceilingHeightM - 0.45, midZ);
      parent.add(cornice);

      const upperCove = new THREE.Mesh(coveGeo, mats.warmEmissive);
      upperCove.position.set(sign * (halfW - 0.52), ceilingHeightM - 0.78, midZ);
      parent.add(upperCove);
    }

    // Classical fluted pilasters with bases & gilded capitals lining both side walls
    const baySpacing = 3.8;
    const pilasterCount = Math.max(6, Math.floor((depthM - 3) / baySpacing));
    const shaftH = Math.max(3, ceilingHeightM - dadoH - 1.2);
    const shaftGeo = new THREE.BoxGeometry(0.34, shaftH, 0.56);
    const capGeo = new THREE.BoxGeometry(0.46, 0.36, 0.72);
    const sconceGeo = new THREE.CylinderGeometry(0.12, 0.08, 0.34, 8);

    const shaftInst = new THREE.InstancedMesh(
      shaftGeo,
      mats.woodPrimary,
      pilasterCount * 2,
    );
    const capInst = new THREE.InstancedMesh(
      capGeo,
      mats.metalRail,
      pilasterCount * 2,
    );
    const sconceInst = new THREE.InstancedMesh(
      sconceGeo,
      mats.warmEmissive,
      pilasterCount * 2,
    );
    const dummy = new THREE.Object3D();
    let idx = 0;

    for (const sign of [-1, 1] as const) {
      for (let i = 0; i < pilasterCount; i += 1) {
        const z = minZM + 1.8 + ((i + 0.5) / pilasterCount) * (depthM - 3.6);
        dummy.position.set(sign * (halfW - 0.28), dadoH + shaftH / 2, z);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        shaftInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(sign * (halfW - 0.34), dadoH + shaftH + 0.16, z);
        dummy.updateMatrix();
        capInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(
          sign * (halfW - 0.54),
          dadoH + Math.min(2.6, shaftH * 0.34),
          z,
        );
        dummy.updateMatrix();
        sconceInst.setMatrixAt(idx, dummy.matrix);
        idx += 1;
      }
    }
    shaftInst.instanceMatrix.needsUpdate = true;
    capInst.instanceMatrix.needsUpdate = true;
    sconceInst.instanceMatrix.needsUpdate = true;
    parent.add(shaftInst, capInst, sconceInst);

    // Coffered classical ceiling grid (transverse + longitudinal ribs)
    const transCount = Math.max(5, Math.floor(depthM / 4.8));
    const transGeo = new THREE.BoxGeometry(widthM - 0.9, 0.44, 0.42);
    for (let i = 0; i < transCount; i += 1) {
      const z = minZM + ((i + 0.5) / transCount) * depthM;
      const beam = new THREE.Mesh(transGeo, mats.woodPrimary);
      beam.position.set(0, ceilingHeightM - 0.26, z);
      parent.add(beam);
    }

    const longGeo = new THREE.BoxGeometry(0.38, 0.36, depthM - 1.2);
    for (const frac of [-0.28, 0, 0.28]) {
      const rib = new THREE.Mesh(longGeo, mats.woodAccent);
      rib.position.set(widthM * frac, ceilingHeightM - 0.24, midZ);
      parent.add(rib);
    }
  }

  private buildArtDecoTheatreArchitecture(
    venue: VenueDefinition,
    parent: THREE.Group,
    mats: VenueMaterialSet,
  ): void {
    const { widthM, minZM, maxZM, ceilingHeightM } = venue.dimensions;
    const halfW = widthM / 2;
    const depthM = maxZM - minZM;
    const midZ = (minZM + maxZM) / 2;

    // 1930s Art Deco champagne plaster upper walls + dark burled walnut dado
    const dadoH = Math.min(3.2, ceilingHeightM * 0.2);
    const upperH = Math.max(2, ceilingHeightM - dadoH - 0.8);
    const upperGeo = new THREE.BoxGeometry(0.18, upperH, depthM - 0.8);
    const dadoGeo = new THREE.BoxGeometry(0.28, dadoH, depthM - 0.8);
    const coveGeo = new THREE.BoxGeometry(0.12, 0.14, depthM - 1.8);

    for (const sign of [-1, 1] as const) {
      const upper = new THREE.Mesh(upperGeo, mats.wallFeature);
      upper.position.set(sign * (halfW - 0.14), dadoH + upperH / 2, midZ);
      upper.receiveShadow = true;
      parent.add(upper);

      const dado = new THREE.Mesh(dadoGeo, mats.woodAccent);
      dado.position.set(sign * (halfW - 0.19), dadoH / 2, midZ);
      dado.receiveShadow = true;
      parent.add(dado);

      // Stepped Art Deco horizontal speed-line brass bands & indirect coves
      for (const yFrac of [0.22, 0.86, 0.93]) {
        const band = new THREE.Mesh(
          new THREE.BoxGeometry(0.22, 0.11, depthM - 1.0),
          mats.metalRail,
        );
        band.position.set(sign * (halfW - 0.24), ceilingHeightM * yFrac, midZ);
        parent.add(band);
      }

      const cove = new THREE.Mesh(coveGeo, mats.warmEmissive);
      cove.position.set(sign * (halfW - 0.46), ceilingHeightM - 0.9, midZ);
      parent.add(cove);
    }

    // Stepped fluted Art Deco wall piers with vertical gilded lighting fins
    const bayCount = Math.max(6, Math.floor((depthM - 3) / 4.2));
    const pierH = Math.max(3, ceilingHeightM - dadoH - 1.1);
    const pierGeo = new THREE.BoxGeometry(0.42, pierH, 0.72);
    const fluteGeo = new THREE.BoxGeometry(0.52, pierH * 0.92, 0.2);
    const decoLampGeo = new THREE.BoxGeometry(0.12, Math.min(3.2, pierH * 0.36), 0.16);

    const pierInst = new THREE.InstancedMesh(
      pierGeo,
      mats.woodPrimary,
      bayCount * 2,
    );
    const fluteInst = new THREE.InstancedMesh(
      fluteGeo,
      mats.metalRail,
      bayCount * 2,
    );
    const lampInst = new THREE.InstancedMesh(
      decoLampGeo,
      mats.warmEmissive,
      bayCount * 2,
    );
    const dummy = new THREE.Object3D();
    let idx = 0;

    for (const sign of [-1, 1] as const) {
      for (let i = 0; i < bayCount; i += 1) {
        const z = minZM + 1.8 + ((i + 0.5) / bayCount) * (depthM - 3.6);
        dummy.position.set(sign * (halfW - 0.3), dadoH + pierH / 2, z);
        dummy.updateMatrix();
        pierInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(sign * (halfW - 0.36), dadoH + pierH / 2, z);
        dummy.updateMatrix();
        fluteInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(
          sign * (halfW - 0.6),
          dadoH + pierH * 0.52,
          z,
        );
        dummy.updateMatrix();
        lampInst.setMatrixAt(idx, dummy.matrix);
        idx += 1;
      }
    }
    pierInst.instanceMatrix.needsUpdate = true;
    fluteInst.instanceMatrix.needsUpdate = true;
    lampInst.instanceMatrix.needsUpdate = true;
    parent.add(pierInst, fluteInst, lampInst);

    // Iconic Art Deco stepped ceiling dome medallion & radiating gilded sunburst ribs
    const domeZ = (venue.stage.frontEdgeZ + maxZM) * 0.45;
    const maxRadius = Math.min(widthM * 0.34, depthM * 0.24);
    for (let ring = 0; ring < 3; ring += 1) {
      const r = maxRadius * (1 - ring * 0.26);
      const torus = new THREE.Mesh(
        new THREE.TorusGeometry(r, 0.16, 10, 32),
        ring === 1 ? mats.warmEmissive : mats.metalRail,
      );
      torus.rotation.x = Math.PI / 2;
      torus.position.set(0, ceilingHeightM - 0.28 - ring * 0.12, domeZ);
      parent.add(torus);
    }

    const rayGeo = new THREE.BoxGeometry(maxRadius * 1.9, 0.16, 0.18);
    for (let i = 0; i < 6; i += 1) {
      const ray = new THREE.Mesh(rayGeo, mats.metalRail);
      ray.position.set(0, ceilingHeightM - 0.22, domeZ);
      ray.rotation.y = (i * Math.PI) / 6;
      parent.add(ray);
    }
  }

  private buildAcousticBaffleArenaArchitecture(
    venue: VenueDefinition,
    parent: THREE.Group,
    mats: VenueMaterialSet,
  ): void {
    const { widthM, minZM, maxZM, ceilingHeightM } = venue.dimensions;
    const halfW = widthM / 2;
    const depthM = maxZM - minZM;
    const midZ = (minZM + maxZM) / 2;

    // Dramatic angled steel space-frame roof trusses spanning the arena
    const trussCount = Math.max(6, Math.floor(depthM / 9.5));
    const trussSpanGeo = new THREE.BoxGeometry(widthM - 0.6, 1.05, 0.65);
    const trussChordGeo = new THREE.BoxGeometry(widthM - 0.6, 0.28, 0.28);
    for (let i = 0; i < trussCount; i += 1) {
      const z = minZM + ((i + 0.5) / trussCount) * depthM;
      const mainTruss = new THREE.Mesh(trussSpanGeo, mats.darkSteel);
      mainTruss.position.set(0, ceilingHeightM - 0.9, z);
      parent.add(mainTruss);

      const lowerChord = new THREE.Mesh(trussChordGeo, mats.metalRail);
      lowerChord.position.set(0, ceilingHeightM - 2.2, z);
      parent.add(lowerChord);
    }

    // Diamond acoustic wall baffles arrayed along upper perimeter walls
    const baffleCols = Math.max(10, Math.floor(depthM / 4.2));
    const baffleGeo = new THREE.BoxGeometry(0.35, 2.2, 2.2);
    const baffleInst = new THREE.InstancedMesh(
      baffleGeo,
      mats.wallFeature,
      baffleCols * 4,
    );
    const dummy = new THREE.Object3D();
    let idx = 0;
    for (const sign of [-1, 1] as const) {
      for (let row = 0; row < 2; row += 1) {
        const y = ceilingHeightM * (row === 0 ? 0.56 : 0.78);
        for (let c = 0; c < baffleCols; c += 1) {
          const z = minZM + 2.5 + (c / baffleCols) * (depthM - 5);
          dummy.position.set(sign * (halfW - 0.45), y, z);
          dummy.rotation.set(Math.PI / 4, 0, 0);
          dummy.updateMatrix();
          baffleInst.setMatrixAt(idx++, dummy.matrix);
        }
      }
    }
    baffleInst.instanceMatrix.needsUpdate = true;
    parent.add(baffleInst);

    // Arena concourse glowing light strips along both side walls
    const stripGeo = new THREE.BoxGeometry(0.18, 0.22, depthM - 4);
    for (const sign of [-1, 1] as const) {
      const midStrip = new THREE.Mesh(stripGeo, mats.floodlightEmissive);
      midStrip.position.set(sign * (halfW - 0.35), ceilingHeightM * 0.42, midZ);
      parent.add(midStrip);

      const topStrip = new THREE.Mesh(stripGeo, mats.aisleLed);
      topStrip.position.set(sign * (halfW - 0.35), ceilingHeightM - 1.6, midZ);
      parent.add(topStrip);
    }
  }

  private buildConcreteBowlStadiumArchitecture(
    venue: VenueDefinition,
    parent: THREE.Group,
    mats: VenueMaterialSet,
  ): void {
    const { widthM, minZM, maxZM, ceilingHeightM } = venue.dimensions;
    const halfW = widthM / 2;
    const depthM = maxZM - minZM;
    const midZ = (minZM + maxZM) / 2;

    // Sweeping arched stadium structural steel/concrete ribs curving over the bowl
    const ribCount = Math.max(7, Math.floor(depthM / 13.5));
    const archSegments = 16;
    const ribGeo = new THREE.BoxGeometry(1.1, 1.35, 1.25);

    const totalRibSegs = ribCount * archSegments;
    const ribInst = new THREE.InstancedMesh(
      ribGeo,
      mats.woodPrimary,
      totalRibSegs,
    );
    const dummy = new THREE.Object3D();
    let idx = 0;

    for (let r = 0; r < ribCount; r += 1) {
      const z = minZM + ((r + 0.5) / ribCount) * depthM;
      for (let s = 0; s < archSegments; s += 1) {
        const t = (s + 0.5) / archSegments; // 0 left .. 1 right
        const angle = t * Math.PI; // 0 .. PI
        const x = -Math.cos(angle) * (halfW - 0.7);
        const y =
          ceilingHeightM * 0.38 +
          Math.sin(angle) * (ceilingHeightM * 0.62 - 0.6);
        dummy.position.set(x, y, z);
        dummy.rotation.set(0, 0, Math.cos(angle) * 0.78);
        dummy.scale.set((widthM / archSegments) * 1.15, 1, 1);
        dummy.updateMatrix();
        ribInst.setMatrixAt(idx++, dummy.matrix);
      }
    }
    ribInst.instanceMatrix.needsUpdate = true;
    parent.add(ribInst);

    // Glowing perimeter stadium floodlight ring around the upper oculus rim
    const ringY = ceilingHeightM * 0.86;
    const sideFloodGeo = new THREE.BoxGeometry(0.45, 0.55, depthM * 0.82);
    for (const sign of [-1, 1] as const) {
      const bar = new THREE.Mesh(sideFloodGeo, mats.floodlightEmissive);
      bar.position.set(sign * (halfW * 0.76), ringY, midZ);
      parent.add(bar);
    }

    const endFloodGeo = new THREE.BoxGeometry(widthM * 0.68, 0.55, 0.45);
    const frontFlood = new THREE.Mesh(endFloodGeo, mats.floodlightEmissive);
    frontFlood.position.set(0, ringY, minZM + depthM * 0.1);
    parent.add(frontFlood);

    const rearFlood = new THREE.Mesh(endFloodGeo, mats.floodlightEmissive);
    rearFlood.position.set(0, ringY, maxZM - depthM * 0.1);
    parent.add(rearFlood);
  }

  private buildRetractableRoof(
    venue: VenueDefinition,
    parent: THREE.Group,
    mats: VenueMaterialSet,
  ): void {
    const { widthM, minZM, maxZM, ceilingHeightM } = venue.dimensions;
    const halfW = widthM / 2;
    const depthM = maxZM - minZM;
    const midZ = (minZM + maxZM) / 2;

    // Permanent perimeter oculus rim framing the central sliding shutter aperture
    const rimMarginX = widthM * 0.18;
    const sideRimGeo = new THREE.BoxGeometry(rimMarginX, 1.2, depthM + 1.2);
    for (const sign of [-1, 1] as const) {
      const rim = new THREE.Mesh(sideRimGeo, mats.darkSteel);
      rim.position.set(
        sign * (halfW - rimMarginX / 2),
        ceilingHeightM - 0.5,
        midZ,
      );
      parent.add(rim);
    }

    // Two massive arched dome shutter leaves that slide open along X
    const apertureW = widthM - rimMarginX * 2 + 1.2;
    const leafW = apertureW / 2 + 0.5;
    const leafDepth = depthM * 0.92;

    const buildShutterLeaf = (sign: -1 | 1): THREE.Group => {
      const leafGroup = new THREE.Group();
      leafGroup.name = sign < 0 ? 'RoofLeafLeft' : 'RoofLeafRight';

      const shell = new THREE.Mesh(
        new THREE.BoxGeometry(leafW, 0.55, leafDepth),
        mats.roofLeaf,
      );
      shell.position.set(sign * (leafW / 2), 0, 0);
      shell.rotation.z = -sign * 0.065;
      leafGroup.add(shell);

      // Transverse structural steel ribs across each moving leaf
      const ribCount = Math.max(5, Math.floor(leafDepth / 14));
      const leafRibGeo = new THREE.BoxGeometry(leafW - 0.4, 0.95, 0.65);
      for (let i = 0; i < ribCount; i += 1) {
        const z = -leafDepth / 2 + ((i + 0.5) / ribCount) * leafDepth;
        const rib = new THREE.Mesh(leafRibGeo, mats.darkSteel);
        rib.position.set(sign * (leafW / 2), -0.35, z);
        rib.rotation.z = -sign * 0.065;
        leafGroup.add(rib);
      }

      // Leading sealing edge girder
      const leadEdge = new THREE.Mesh(
        new THREE.BoxGeometry(0.75, 1.1, leafDepth),
        mats.metalRail,
      );
      leadEdge.position.set(0, -0.1, 0);
      leafGroup.add(leadEdge);

      leafGroup.position.set(0, ceilingHeightM - 0.25, midZ);
      return leafGroup;
    };

    this.roofLeftLeaf = buildShutterLeaf(-1);
    this.roofRightLeaf = buildShutterLeaf(1);
    this.roofMaxSlideM = leafW * 0.84;

    parent.add(this.roofLeftLeaf);
    parent.add(this.roofRightLeaf);
  }

  private buildFloorAndAisles(
    venue: VenueDefinition,
    parent: THREE.Group,
    mats: VenueMaterialSet,
  ): void {
    const { widthM, minZM, maxZM } = venue.dimensions;
    const halfW = widthM / 2;
    const depthM = maxZM - minZM;
    const midZ = (minZM + maxZM) / 2;

    // Base structural subfloor (cut cleanly around recessed orchestra pit when present)
    const pitBounds = resolveOrchestraPitBounds(venue);
    if (pitBounds) {
      const { halfW: pitHalfW, z0: pitZ0, z1: pitZ1 } = pitBounds;

      const addSubfloorSlab = (
        xMin: number,
        xMax: number,
        zMin: number,
        zMax: number,
      ): void => {
        const w = xMax - xMin;
        const d = zMax - zMin;
        if (w <= 0.05 || d <= 0.05) return;
        const slab = new THREE.Mesh(
          new THREE.BoxGeometry(w, 0.4, d),
          mats.floor,
        );
        slab.name = 'SubfloorSlab';
        slab.position.set((xMin + xMax) / 2, -0.2, (zMin + zMax) / 2);
        slab.receiveShadow = true;
        parent.add(slab);
      };

      addSubfloorSlab(-halfW, halfW, minZM, pitZ0);
      addSubfloorSlab(-halfW, halfW, pitZ1, maxZM);
      addSubfloorSlab(-halfW, -pitHalfW, pitZ0, pitZ1);
      addSubfloorSlab(pitHalfW, halfW, pitZ0, pitZ1);
    } else {
      const baseFloor = new THREE.Mesh(
        new THREE.BoxGeometry(widthM, 0.4, depthM),
        mats.floor,
      );
      baseFloor.name = 'SubfloorSlab';
      baseFloor.position.set(0, -0.2, midZ);
      baseFloor.receiveShadow = true;
      parent.add(baseFloor);
    }

    // Build stepped/raked main floor & lower-bowl risers grouped by (sectionId, row)
    // so risers hug curved rows, never cross open floor, and stay strictly below seats
    const { risers, leds } = computeFloorRiserLayout(venue);

    if (risers.length > 0) {
      const riserGeo = new THREE.BoxGeometry(1, 1, 1);
      const riserInst = new THREE.InstancedMesh(
        riserGeo,
        mats.floor,
        risers.length,
      );
      riserInst.name = 'FloorRisers';
      riserInst.receiveShadow = true;

      const dummy = new THREE.Object3D();
      for (let i = 0; i < risers.length; i += 1) {
        const r = risers[i]!;
        dummy.position.set(r.cx, r.cy, r.cz);
        dummy.rotation.set(0, r.yawRad, 0);
        dummy.scale.set(r.width, r.height, r.depth);
        dummy.updateMatrix();
        riserInst.setMatrixAt(i, dummy.matrix);
      }
      riserInst.instanceMatrix.needsUpdate = true;
      parent.add(riserInst);
    }

    if (leds.length > 0) {
      const ledGeo = new THREE.BoxGeometry(0.14, 0.04, 0.62);
      const ledInst = new THREE.InstancedMesh(
        ledGeo,
        mats.aisleLed,
        leds.length,
      );

      const dummy = new THREE.Object3D();
      for (let i = 0; i < leds.length; i += 1) {
        const l = leds[i]!;
        dummy.position.set(l.x, l.y, l.z);
        dummy.rotation.set(0, l.yawRad, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        ledInst.setMatrixAt(i, dummy.matrix);
      }
      ledInst.instanceMatrix.needsUpdate = true;
      parent.add(ledInst);
    }
  }

  private buildStageAndProps(
    venue: VenueDefinition,
    parent: THREE.Group,
    mats: VenueMaterialSet,
    gen: number,
  ): void {
    const { widthM, depthM, heightM, frontEdgeZ } = venue.stage;
    const { stageShape } = venue.architecture;
    const stageRearZ = frontEdgeZ - depthM;

    const stageGroup = new THREE.Group();
    stageGroup.name = 'StageAssembly';
    parent.add(stageGroup);

    if (stageShape === 'semi-circular') {
      // Sculpted curved semi-circular concert apron + upstage timber deck
      const apronDepth = Math.min(depthM * 0.36, 4.2);
      const halfW = widthM / 2;

      const cleanShape = new THREE.Shape();
      const rearLocalY = -stageRearZ;
      const curveStartY = -(frontEdgeZ - apronDepth);
      cleanShape.moveTo(-halfW, rearLocalY);
      cleanShape.lineTo(halfW, rearLocalY);
      cleanShape.lineTo(halfW, curveStartY);
      cleanShape.absellipse(
        0,
        curveStartY,
        halfW,
        apronDepth,
        0,
        -Math.PI,
        true,
        0,
      );
      cleanShape.closePath();

      const stageGeo = new THREE.ExtrudeGeometry(cleanShape, {
        depth: heightM,
        bevelEnabled: true,
        bevelThickness: 0.05,
        bevelSize: 0.05,
        bevelSegments: 2,
        curveSegments: 36,
      });
      stageGeo.rotateX(-Math.PI / 2);

      const stageMesh = new THREE.Mesh(stageGeo, mats.stageDeck);
      stageMesh.receiveShadow = true;
      stageMesh.castShadow = true;
      stageGroup.add(stageMesh);

      // Concentric tiered orchestral upstage risers
      for (let tier = 0; tier < 3; tier += 1) {
        const rRadius = Math.max(3.5, halfW * (0.72 - tier * 0.14));
        const riserH = 0.24;
        const riser = new THREE.Mesh(
          new THREE.CylinderGeometry(
            rRadius,
            rRadius + 0.08,
            riserH,
            28,
            1,
            false,
            Math.PI * 0.65,
            Math.PI * 0.7,
          ),
          mats.woodPrimary,
        );
        riser.position.set(
          0,
          heightM + riserH * (tier + 0.5),
          frontEdgeZ - depthM * 0.22 - tier * 1.15,
        );
        riser.receiveShadow = true;
        stageGroup.add(riser);
      }

      // Warm stage apron footlight pucks along the curve
      const footCount = 11;
      const footGeo = new THREE.BoxGeometry(0.42, 0.08, 0.14);
      for (let i = 0; i < footCount; i += 1) {
        const t = (i + 0.5) / footCount;
        const ang = Math.PI * (0.12 + t * 0.76);
        const fx = Math.cos(ang) * (halfW * 0.92);
        const fz = frontEdgeZ - apronDepth + Math.sin(ang) * (apronDepth * 0.94);
        const puck = new THREE.Mesh(footGeo, mats.warmEmissive);
        puck.position.set(fx, heightM + 0.04, fz);
        puck.rotation.y = ang - Math.PI / 2;
        stageGroup.add(puck);
      }
    } else if (stageShape === 'proscenium') {
      // Classic lyric/Broadway proscenium stage deck + architectural arch frame
      const deck = new THREE.Mesh(
        new THREE.BoxGeometry(widthM, heightM, depthM),
        mats.stageDeck,
      );
      deck.position.set(0, heightM / 2, frontEdgeZ - depthM / 2);
      deck.receiveShadow = true;
      deck.castShadow = true;
      stageGroup.add(deck);

      // Forestage apron lip & recessed brass edge trim + warm footlights
      const apronTrim = new THREE.Mesh(
        new THREE.BoxGeometry(widthM + 0.16, 0.16, 0.18),
        mats.stageTrim,
      );
      apronTrim.position.set(0, heightM - 0.06, frontEdgeZ + 0.05);
      stageGroup.add(apronTrim);

      const footCount = Math.max(7, Math.min(15, Math.floor(widthM / 1.8)));
      const footGeo = new THREE.BoxGeometry(0.38, 0.07, 0.12);
      for (let i = 0; i < footCount; i += 1) {
        const u = (i + 0.5) / footCount - 0.5;
        const puck = new THREE.Mesh(footGeo, mats.warmEmissive);
        puck.position.set(u * (widthM * 0.88), heightM + 0.035, frontEdgeZ - 0.14);
        stageGroup.add(puck);
      }

      // Architectural Proscenium Arch Frame framing the stagehouse opening
      const proscGroup = new THREE.Group();
      proscGroup.name = 'ProsceniumArchAssembly';
      const venueHalfW = venue.dimensions.widthM / 2;
      const ceilingH = venue.dimensions.ceilingHeightM;
      const proscZ = frontEdgeZ - Math.min(1.5, depthM * 0.14);
      const openHalfW = Math.min(venueHalfW - 0.6, widthM / 2 + 0.45);
      const defaultOpenH = Math.min(11.5, Math.max(6.8, widthM * 0.56));
      const openTopY = Math.min(
        ceilingH - 1.2,
        heightM + (venue.architecture.prosceniumHeightM ?? defaultOpenH),
      );
      const pierW = Math.max(0.5, venueHalfW - openHalfW);
      const headerH = Math.max(0.9, ceilingH - openTopY);
      const archDepth = 0.85;

      // Left & right proscenium splay piers + gilded inner pilasters
      for (const sign of [-1, 1] as const) {
        const pier = new THREE.Mesh(
          new THREE.BoxGeometry(pierW, ceilingH, archDepth),
          mats.woodPrimary,
        );
        pier.position.set(
          sign * (openHalfW + pierW / 2),
          ceilingH / 2,
          proscZ,
        );
        pier.castShadow = true;
        pier.receiveShadow = true;
        proscGroup.add(pier);

        const innerTrim = new THREE.Mesh(
          new THREE.BoxGeometry(0.28, openTopY, archDepth + 0.24),
          mats.metalRail,
        );
        innerTrim.position.set(sign * (openHalfW + 0.1), openTopY / 2, proscZ + 0.06);
        proscGroup.add(innerTrim);

        // Gathered velvet side curtain legs inside the opening
        const legW = Math.min(1.4, openHalfW * 0.12);
        const leg = new THREE.Mesh(
          new THREE.BoxGeometry(legW, Math.max(2, openTopY - heightM), 0.22),
          mats.prosceniumCurtain,
        );
        leg.position.set(
          sign * (openHalfW - legW * 0.45),
          heightM + (openTopY - heightM) / 2,
          proscZ - 0.22,
        );
        proscGroup.add(leg);
      }

      // Upper proscenium architrave header & gilded cornice frieze
      const header = new THREE.Mesh(
        new THREE.BoxGeometry(openHalfW * 2 + 0.3, headerH, archDepth),
        mats.woodPrimary,
      );
      header.position.set(0, openTopY + headerH / 2, proscZ);
      header.castShadow = true;
      proscGroup.add(header);

      const lintelTrim = new THREE.Mesh(
        new THREE.BoxGeometry(openHalfW * 2 + 0.7, 0.32, archDepth + 0.28),
        mats.metalRail,
      );
      lintelTrim.position.set(0, openTopY + 0.14, proscZ + 0.08);
      proscGroup.add(lintelTrim);

      // Draped grand velvet valance pelmet under the lintel
      const valanceH = Math.min(1.35, (openTopY - heightM) * 0.15);
      const valance = new THREE.Mesh(
        new THREE.BoxGeometry(openHalfW * 2 - 0.2, valanceH, 0.26),
        mats.prosceniumCurtain,
      );
      valance.position.set(0, openTopY - valanceH / 2, proscZ - 0.2);
      proscGroup.add(valance);

      const archGlow = new THREE.Mesh(
        new THREE.BoxGeometry(openHalfW * 1.92, 0.08, 0.1),
        mats.warmEmissive,
      );
      archGlow.position.set(0, openTopY + 0.36, proscZ + archDepth / 2 + 0.08);
      proscGroup.add(archGlow);

      stageGroup.add(proscGroup);
    } else {
      // Crisp beveled architectural rectangular / end-stage / arena concert deck
      const deck = new THREE.Mesh(
        new THREE.BoxGeometry(widthM, heightM, depthM),
        mats.stageDeck,
      );
      deck.position.set(0, heightM / 2, frontEdgeZ - depthM / 2);
      deck.receiveShadow = true;
      deck.castShadow = true;
      stageGroup.add(deck);

      // Metallic front edge fascia & glowing stage apron safety LED strip
      const trim = new THREE.Mesh(
        new THREE.BoxGeometry(widthM + 0.12, 0.16, 0.16),
        mats.stageTrim,
      );
      trim.position.set(0, heightM - 0.06, frontEdgeZ + 0.04);
      stageGroup.add(trim);

      const frontLed = new THREE.Mesh(
        new THREE.BoxGeometry(widthM - 0.6, 0.08, 0.08),
        mats.aisleLed,
      );
      frontLed.position.set(0, heightM - 0.22, frontEdgeZ + 0.05);
      stageGroup.add(frontLed);

      // Upstage performance risers
      for (let tier = 0; tier < 2; tier += 1) {
        const rw = widthM * (0.76 - tier * 0.18);
        const rd = depthM * 0.22;
        const rh = 0.32;
        const riser = new THREE.Mesh(
          new THREE.BoxGeometry(rw, rh, rd),
          mats.woodAccent,
        );
        riser.position.set(
          0,
          heightM + rh * (tier + 0.5),
          stageRearZ + rd * (0.8 + tier * 0.9),
        );
        riser.receiveShadow = true;
        stageGroup.add(riser);
      }
    }

    // Optional sunken orchestra pit recess immediately downstage of stage apron
    if (venue.architecture.orchestraPit) {
      this.buildOrchestraPit(venue, stageGroup, mats);
    }

    // Grand Piano slot (visible in 'orchestra' and 'solo' modes)
    const pianoAnchor = venue.stage.soloSources[0]?.position ?? {
      x: -Math.min(1.2, widthM * 0.04),
      y: heightM,
      z: frontEdgeZ - Math.min(3.5, depthM * 0.28),
    };
    const pianoSlot = new THREE.Group();
    pianoSlot.name = 'GrandPianoSlot';
    pianoSlot.position.set(pianoAnchor.x, heightM, pianoAnchor.z);
    pianoSlot.rotation.y = 0.28; // Open lid angled projecting toward audience
    stageGroup.add(pianoSlot);
    this.pianoSlot = pianoSlot;

    if (this.assetCache.pianoTemplate) {
      pianoSlot.add(this.cloneTemplateWithShadows(this.assetCache.pianoTemplate));
    } else {
      pianoSlot.add(createProceduralFallbackPiano(mats));
      void this.ensurePianoAssetLoaded().then((template) => {
        if (!template || this.venueGeneration !== gen || !this.pianoSlot) {
          return;
        }
        this.replaceGroupChildren(
          this.pianoSlot,
          this.cloneTemplateWithShadows(template),
        );
      });
    }

    // Flown Line Array PA slot (visible in 'pa-line-array' mode)
    const paSlot = new THREE.Group();
    paSlot.name = 'LineArraySlot';
    stageGroup.add(paSlot);
    this.paArraySlot = paSlot;
    this.populateLineArrays(venue, paSlot, mats, gen);

    // Subtle volumetric stage spotlight shafts (toggleable via graphicsSettings)
    this.buildVolumetricSpotlights(venue, stageGroup);
  }

  private buildOrchestraPit(
    venue: VenueDefinition,
    parent: THREE.Group,
    mats: VenueMaterialSet,
  ): void {
    const pitBounds = resolveOrchestraPitBounds(venue);
    if (!pitBounds) return;

    const pitGroup = new THREE.Group();
    pitGroup.name = 'OrchestraPitAssembly';

    const {
      depthM: pitDepth,
      widthM: pitWidth,
      halfW: pitHalfW,
      floorY: pitFloorY,
      depthY: pitDepthY,
      z0: pitZ0,
      z1: pitZ1,
      midZ: pitMidZ,
    } = pitBounds;

    // Dark sunken acoustic pit floor
    const pitFloor = new THREE.Mesh(
      new THREE.BoxGeometry(pitWidth + 0.24, 0.24, pitDepth + 0.24),
      mats.shell,
    );
    pitFloor.position.set(0, pitFloorY - 0.12, pitMidZ);
    pitFloor.receiveShadow = true;
    pitGroup.add(pitFloor);

    // Recessed upstage pit liner wall beneath stage apron
    const upstageWall = new THREE.Mesh(
      new THREE.BoxGeometry(pitWidth, pitDepthY, 0.14),
      mats.woodAccent,
    );
    upstageWall.position.set(0, pitFloorY + pitDepthY / 2, pitZ0 + 0.07);
    upstageWall.receiveShadow = true;
    pitGroup.add(upstageWall);

    // Left & right recessed pit end walls
    const sideWallGeo = new THREE.BoxGeometry(0.14, pitDepthY, pitDepth);
    for (const sign of [-1, 1] as const) {
      const sideWall = new THREE.Mesh(sideWallGeo, mats.woodAccent);
      sideWall.position.set(
        sign * (pitHalfW - 0.07),
        pitFloorY + pitDepthY / 2,
        pitMidZ,
      );
      sideWall.receiveShadow = true;
      pitGroup.add(sideWall);
    }

    // Recessed acoustic pit apron wall separating pit from Row A (strictly below sightlines)
    const apronTopY = 0.38;
    const apronH = apronTopY - pitFloorY;
    const apronWall = new THREE.Mesh(
      new THREE.BoxGeometry(pitWidth + 0.16, apronH, 0.16),
      mats.woodPrimary,
    );
    apronWall.position.set(0, pitFloorY + apronH / 2, pitZ1 - 0.08);
    apronWall.castShadow = true;
    apronWall.receiveShadow = true;
    pitGroup.add(apronWall);

    // Warm recessed orchestral stand-light cove along upstage pit wall
    const pitGlow = new THREE.Mesh(
      new THREE.BoxGeometry(pitWidth * 0.86, 0.06, 0.08),
      mats.aisleLed,
    );
    pitGlow.position.set(0, Math.min(-0.18, pitFloorY + 0.65), pitZ0 + 0.18);
    pitGroup.add(pitGlow);

    // Slim low brass conductor / pit guard rail (y = 0.55 m, strictly below front-row eye height)
    const railY = 0.55;
    const railBar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.02, 0.02, pitWidth, 10),
      mats.metalRail,
    );
    railBar.rotation.z = Math.PI / 2;
    railBar.position.set(0, railY, pitZ1);
    pitGroup.add(railBar);

    const postCount = Math.max(4, Math.ceil(pitWidth / 2.2) + 1);
    const postH = Math.max(0.08, railY - apronTopY);
    const postGeo = new THREE.CylinderGeometry(0.014, 0.014, postH, 8);
    for (let i = 0; i < postCount; i += 1) {
      const u = i / (postCount - 1) - 0.5;
      const post = new THREE.Mesh(postGeo, mats.metalRail);
      post.position.set(u * (pitWidth - 0.16), apronTopY + postH / 2, pitZ1);
      pitGroup.add(post);
    }

    parent.add(pitGroup);
  }

  private populateLineArrays(
    venue: VenueDefinition,
    paSlot: THREE.Group,
    mats: VenueMaterialSet,
    gen: number,
  ): void {
    const placeAll = (template: THREE.Group | null): void => {
      this.clearGroupChildren(paSlot);
      const scale = clamp(venue.dimensions.widthM / 34, 0.9, 1.85);
      for (const src of venue.stage.paSources) {
        const instance = template
          ? this.cloneTemplateWithShadows(template)
          : createProceduralFallbackLineArray(mats);
        // Line array origin is at top rigging bumper; lift slightly so acoustic center matches src.position.y
        instance.position.set(
          src.position.x,
          src.position.y + 1.45 * scale,
          src.position.z,
        );
        const yaw = Math.atan2(src.direction.x, src.direction.z);
        instance.rotation.set(0, yaw, 0);
        instance.scale.setScalar(scale);
        paSlot.add(instance);
      }
    };

    if (this.assetCache.lineArrayTemplate) {
      placeAll(this.assetCache.lineArrayTemplate);
    } else {
      placeAll(null);
      void this.ensureLineArrayAssetLoaded().then((template) => {
        if (!template || this.venueGeneration !== gen || !this.paArraySlot) {
          return;
        }
        placeAll(template);
      });
    }
  }

  private buildVolumetricSpotlights(
    venue: VenueDefinition,
    parent: THREE.Group,
  ): void {
    const volGroup = new THREE.Group();
    volGroup.name = 'VolumetricSpotlights';
    volGroup.visible = this.volumetricsEnabled;
    this.volumetricsGroup = volGroup;
    parent.add(volGroup);

    const { ceilingHeightM } = venue.dimensions;
    const beamTopY = venue.canopy
      ? Math.min(ceilingHeightM - 1.5, venue.canopy.defaultHeightM + 1.5)
      : Math.min(ceilingHeightM - 2, venue.stage.heightM + 22);
    const beamH = Math.max(6, beamTopY - venue.stage.heightM);
    const isWarmHall = venue.enclosureType === 'enclosed-hall';

    const beamGeo = createVolumetricBeamGeometry(
      0.32,
      Math.max(2.6, venue.stage.widthM * 0.14),
      beamH,
    );
    const beamMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      color: new THREE.Color(isWarmHall ? '#ffe2b0' : '#c8e4ff'),
      transparent: true,
      opacity: isWarmHall ? 0.052 : 0.044,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const spread = Math.min(venue.stage.widthM * 0.34, 14);
    const beamSpecs = [
      { x: -spread, z: venue.stage.focusPoint.z + 1.2, tiltX: -0.14, tiltZ: 0.16 },
      { x: -spread * 0.45, z: venue.stage.focusPoint.z, tiltX: -0.1, tiltZ: 0.06 },
      { x: 0, z: venue.stage.focusPoint.z - 0.4, tiltX: -0.12, tiltZ: 0 },
      { x: spread * 0.45, z: venue.stage.focusPoint.z, tiltX: -0.1, tiltZ: -0.06 },
      { x: spread, z: venue.stage.focusPoint.z + 1.2, tiltX: -0.14, tiltZ: -0.16 },
    ];

    for (const spec of beamSpecs) {
      const cone = new THREE.Mesh(beamGeo, beamMat);
      cone.position.set(spec.x, venue.stage.heightM + beamH * 0.5, spec.z);
      cone.rotation.set(spec.tiltX, 0, spec.tiltZ);
      volGroup.add(cone);
    }
  }

  private buildRearStageFeature(
    venue: VenueDefinition,
    parent: THREE.Group,
    mats: VenueMaterialSet,
  ): void {
    const feature = venue.architecture.rearStageFeature;
    if (feature === 'none' || feature === 'open-bowl') {
      return;
    }

    const { widthM, minZM, ceilingHeightM } = venue.dimensions;
    const stageH = venue.stage.heightM;

    if (feature === 'pipe-organ') {
      // Towering symmetric 5-tower architectural concert pipe organ facade
      const organGroup = new THREE.Group();
      organGroup.name = 'PipeOrganFacade';
      const organW = Math.min(widthM * 0.58, 16.5);
      const organBaseY = stageH + Math.min(4.8, ceilingHeightM * 0.22);
      const organH = Math.min(11.5, ceilingHeightM - organBaseY - 2.2);
      const organZ = minZM + 0.85;

      // Sculptural warm oak windchest & tower casework
      const caseMain = new THREE.Mesh(
        new THREE.BoxGeometry(organW, organH * 0.28, 1.3),
        mats.woodAccent,
      );
      caseMain.position.set(0, organBaseY + organH * 0.14, organZ);
      organGroup.add(caseMain);

      const cornice = new THREE.Mesh(
        new THREE.BoxGeometry(organW + 0.6, 0.36, 1.55),
        mats.woodPrimary,
      );
      cornice.position.set(0, organBaseY + organH * 0.29, organZ + 0.08);
      organGroup.add(cornice);

      const backdrop = new THREE.Mesh(
        new THREE.BoxGeometry(organW - 0.6, organH * 0.86, 0.5),
        mats.shell,
      );
      backdrop.position.set(0, organBaseY + organH * 0.55, organZ - 0.25);
      organGroup.add(backdrop);

      // 84 graduated brushed-pewter organ pipes across 5 architectural towers
      const pipeCount = 84;
      const pipeGeo = new THREE.CylinderGeometry(0.085, 0.085, 1.0, 10);
      const pipeInst = new THREE.InstancedMesh(
        pipeGeo,
        mats.organPipe,
        pipeCount,
      );
      const dummy = new THREE.Object3D();

      for (let i = 0; i < pipeCount; i += 1) {
        const u = (i / (pipeCount - 1)) * 2 - 1; // -1 .. +1
        const absU = Math.abs(u);
        // 5-tower symmetric silhouette: tall center tower, tall outer bass towers, graceful inner flats
        const centerWave = Math.exp(-Math.pow(absU / 0.24, 2));
        const outerWave = Math.exp(-Math.pow((absU - 0.82) / 0.19, 2));
        const midWave = Math.exp(-Math.pow((absU - 0.48) / 0.14, 2)) * 0.65;
        const heightFactor = clamp(
          0.32 + Math.max(centerWave, outerWave * 0.92, midWave) * 0.68,
          0.3,
          1.0,
        );
        const h = organH * 0.78 * heightFactor;
        const radiusScale = 0.65 + heightFactor * 0.85;
        const zCurve = (centerWave * 0.42 + outerWave * 0.34) * 0.7;

        dummy.position.set(
          u * (organW * 0.46),
          organBaseY + organH * 0.29 + h / 2,
          organZ + 0.32 + zCurve,
        );
        dummy.scale.set(radiusScale, h, radiusScale);
        dummy.updateMatrix();
        pipeInst.setMatrixAt(i, dummy.matrix);
      }
      pipeInst.instanceMatrix.needsUpdate = true;
      organGroup.add(pipeInst);

      // Warm grazing uplight bar illuminating the metallic pipes
      const uplightBar = new THREE.Mesh(
        new THREE.BoxGeometry(organW * 0.92, 0.1, 0.12),
        mats.warmEmissive,
      );
      uplightBar.position.set(0, organBaseY + organH * 0.31, organZ + 0.82);
      organGroup.add(uplightBar);

      parent.add(organGroup);
    } else if (feature === 'proscenium-curtain') {
      // Rich pleated theatrical cyclorama / velvet stagehouse backdrop + overhead lighting battens
      const curtainGroup = new THREE.Group();
      curtainGroup.name = 'ProsceniumCurtainBackdrop';
      const curtainW = Math.min(venue.stage.widthM * 0.96, widthM - 1.2);
      const defaultCurtainH = Math.max(7.2, venue.stage.widthM * 0.56);
      const curtainH = Math.min(
        ceilingHeightM - stageH - 1.6,
        venue.architecture.prosceniumHeightM ?? defaultCurtainH,
      );
      const curtainZ = venue.stage.frontEdgeZ - venue.stage.depthM + 0.65;

      const backdrop = new THREE.Mesh(
        new THREE.BoxGeometry(curtainW, curtainH, 0.34),
        mats.prosceniumCurtain,
      );
      backdrop.position.set(0, stageH + curtainH / 2, curtainZ);
      backdrop.receiveShadow = true;
      curtainGroup.add(backdrop);

      const cycGlow = new THREE.Mesh(
        new THREE.BoxGeometry(curtainW * 0.92, 0.1, 0.12),
        mats.warmEmissive,
      );
      cycGlow.position.set(0, stageH + 0.08, curtainZ + 0.28);
      curtainGroup.add(cycGlow);

      const battenCount = 3;
      const battenGeo = new THREE.CylinderGeometry(0.06, 0.06, curtainW * 0.92, 8);
      battenGeo.rotateZ(Math.PI / 2);
      for (let i = 0; i < battenCount; i += 1) {
        const bz =
          venue.stage.frontEdgeZ -
          venue.stage.depthM * (0.3 + i * 0.26);
        const batten = new THREE.Mesh(battenGeo, mats.darkSteel);
        batten.position.set(0, stageH + curtainH - 0.5, bz);
        curtainGroup.add(batten);
      }

      parent.add(curtainGroup);
    } else if (feature === 'led-wall') {
      // Monumental concert LED video screen framed in rigging steel upstage
      const ledW = Math.min(venue.stage.widthM * 0.92, widthM * 0.56);
      const ledH = Math.min(ledW * 0.42, ceilingHeightM * 0.42);
      const ledY = stageH + ledH * 0.5 + 1.6;
      const ledZ = venue.stage.frontEdgeZ - venue.stage.depthM + 0.75;

      const frame = new THREE.Mesh(
        new THREE.BoxGeometry(ledW + 0.9, ledH + 0.9, 0.55),
        mats.darkSteel,
      );
      frame.position.set(0, ledY, ledZ - 0.18);
      parent.add(frame);

      const screen = new THREE.Mesh(
        new THREE.PlaneGeometry(ledW, ledH),
        mats.ledWall,
      );
      screen.position.set(0, ledY, ledZ + 0.12);
      parent.add(screen);

      // Flanking concert side-screen IMAG wings
      const wingW = ledW * 0.24;
      const wingH = ledH * 0.72;
      for (const sign of [-1, 1] as const) {
        const wingFrame = new THREE.Mesh(
          new THREE.BoxGeometry(wingW + 0.5, wingH + 0.5, 0.35),
          mats.darkSteel,
        );
        wingFrame.position.set(
          sign * (ledW * 0.5 + wingW * 0.68),
          ledY,
          ledZ + 1.4,
        );
        wingFrame.rotation.y = -sign * 0.26;
        parent.add(wingFrame);

        const wingScreen = new THREE.Mesh(
          new THREE.PlaneGeometry(wingW, wingH),
          mats.ledWall,
        );
        wingScreen.position.set(
          sign * (ledW * 0.5 + wingW * 0.68) - sign * 0.06,
          ledY,
          ledZ + 1.6,
        );
        wingScreen.rotation.y = -sign * 0.26;
        parent.add(wingScreen);
      }
    }
  }

  private buildCanopy(
    venue: VenueDefinition,
    parent: THREE.Group,
    mats: VenueMaterialSet,
  ): void {
    this.canopyGroup = null;
    this.canopyCables = [];
    if (!venue.canopy) {
      return;
    }

    const { defaultHeightM, panelCount, widthM, zMinM, zMaxM } = venue.canopy;
    this.currentCanopyY = defaultHeightM;
    this.targetCanopyY = defaultHeightM;
    this.canopyCeilingY = venue.dimensions.ceilingHeightM;

    const canopyRoot = new THREE.Group();
    canopyRoot.name = 'AcousticCanopyAssembly';
    canopyRoot.position.set(0, defaultHeightM, 0);
    this.canopyGroup = canopyRoot;
    parent.add(canopyRoot);

    const panels = Math.max(1, panelCount);
    const spanZ = Math.max(2, zMaxM - zMinM);

    if (venue.architecture.canopyStyle === 'translucent-reflectors') {
      // Sleek frosted glass/acrylic suspended acoustic reflector panes with thin brushed-steel framing
      const rows =
        panels < 6
          ? panels
          : Math.max(
              2,
              Math.round(Math.sqrt((panels * spanZ) / Math.max(1, widthM))),
            );
      const cols = Math.max(1, Math.ceil(panels / rows));
      const paneW = (widthM / cols) * 0.84;
      const paneD = (spanZ / rows) * 0.78;
      const paneT = 0.08;

      const paneGeo = new THREE.BoxGeometry(paneW, paneT, paneD);
      const rimLongGeo = new THREE.BoxGeometry(paneW + 0.04, paneT + 0.015, 0.032);
      const rimShortGeo = new THREE.BoxGeometry(0.032, paneT + 0.015, paneD + 0.04);
      const cableGeo = new THREE.CylinderGeometry(0.012, 0.012, 1, 6);

      let placed = 0;
      for (let r = 0; r < rows && placed < panels; r += 1) {
        const remaining = panels - placed;
        const rowCols = Math.min(cols, remaining);
        const rowT = rows === 1 ? 0.5 : r / (rows - 1);
        const z = zMinM + (0.1 + rowT * 0.8) * spanZ;
        const rowSpanW = (rowCols / cols) * widthM;

        for (let c = 0; c < rowCols; c += 1) {
          const colU = rowCols === 1 ? 0 : (c / (rowCols - 1)) * 2 - 1;
          const x =
            rowCols === 1
              ? 0
              : -rowSpanW / 2 + ((c + 0.5) / rowCols) * rowSpanW;
          const archY =
            Math.sin(rowT * Math.PI) * 0.32 + (1 - Math.abs(colU)) * 0.14;

          const reflectorGroup = new THREE.Group();
          reflectorGroup.position.set(x, archY, z);
          reflectorGroup.rotation.x = 0.05 - rowT * 0.1;

          const pane = new THREE.Mesh(paneGeo, mats.translucentCanopy);
          pane.castShadow = false;
          reflectorGroup.add(pane);

          for (const sign of [-1, 1] as const) {
            const fbRim = new THREE.Mesh(rimLongGeo, mats.metalRail);
            fbRim.position.set(0, 0, sign * (paneD / 2));
            reflectorGroup.add(fbRim);

            const lrRim = new THREE.Mesh(rimShortGeo, mats.metalRail);
            lrRim.position.set(sign * (paneW / 2), 0, 0);
            reflectorGroup.add(lrRim);
          }

          canopyRoot.add(reflectorGroup);

          // Subtle paired tension cables extending up to ceiling
          for (const sign of [-1, 1] as const) {
            const cable = new THREE.Mesh(cableGeo, mats.metalRail);
            cable.position.set(x + sign * (paneW * 0.38), archY, z);
            canopyRoot.add(cable);
            this.canopyCables.push({ mesh: cable, baseOffsetY: archY + paneT / 2 });
          }

          placed += 1;
        }
      }

      this.updateCanopyCables();
      return;
    }

    const panelDepth = (spanZ / panels) * 0.84;
    const cableGeo = new THREE.CylinderGeometry(0.024, 0.024, 1, 6);
    const bulbGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.06, 12);

    for (let i = 0; i < panels; i += 1) {
      const t = panels === 1 ? 0.5 : i / (panels - 1);
      const z = zMinM + (t * 0.86 + 0.07) * spanZ;
      const archY = Math.sin(t * Math.PI) * 0.65;
      const panelW = widthM * (0.9 + Math.sin(t * Math.PI) * 0.14);

      // Sculptural faceted triple-segment acoustic reflector cloud
      const cloudGroup = new THREE.Group();
      cloudGroup.position.set(0, archY, z);
      cloudGroup.rotation.x = 0.06 - t * 0.12; // Gently angled to project stage energy to house

      const centerSlab = new THREE.Mesh(
        new THREE.BoxGeometry(panelW * 0.56, 0.24, panelDepth),
        mats.canopyPanel,
      );
      centerSlab.castShadow = true;
      cloudGroup.add(centerSlab);

      for (const sign of [-1, 1] as const) {
        const wing = new THREE.Mesh(
          new THREE.BoxGeometry(panelW * 0.25, 0.2, panelDepth * 0.92),
          mats.canopyPanel,
        );
        wing.position.set(sign * (panelW * 0.39), 0.14, 0);
        wing.rotation.z = sign * 0.14;
        wing.castShadow = true;
        cloudGroup.add(wing);

        // Brushed steel structural edge rim
        const rail = new THREE.Mesh(
          new THREE.BoxGeometry(panelW * 0.96, 0.08, 0.08),
          mats.metalRail,
        );
        rail.position.set(0, 0.14, sign * (panelDepth * 0.48));
        cloudGroup.add(rail);
      }

      // Recessed warm downlight bulbs underneath each canopy cloud
      const bulbOffsets = [-0.34, -0.11, 0.11, 0.34];
      for (const bx of bulbOffsets) {
        const bulb = new THREE.Mesh(bulbGeo, mats.warmEmissive);
        bulb.position.set(bx * panelW, -0.13, 0);
        cloudGroup.add(bulb);
      }

      canopyRoot.add(cloudGroup);

      // Tension cables extending cleanly up to ceiling (length updated dynamically)
      for (const sign of [-1, 1] as const) {
        const cable = new THREE.Mesh(cableGeo, mats.metalRail);
        cable.position.set(sign * (panelW * 0.36), archY, z);
        canopyRoot.add(cable);
        this.canopyCables.push({ mesh: cable, baseOffsetY: archY + 0.12 });
      }
    }

    this.updateCanopyCables();
  }

  private updateCanopyCables(): void {
    if (!this.canopyGroup) return;
    for (const ref of this.canopyCables) {
      const worldTop = this.canopyCeilingY;
      const worldBottom = this.currentCanopyY + ref.baseOffsetY;
      const len = Math.max(0.2, worldTop - worldBottom);
      ref.mesh.scale.set(1, len, 1);
      ref.mesh.position.y = ref.baseOffsetY + len / 2;
    }
  }

  private buildBalconies(
    venue: VenueDefinition,
    parent: THREE.Group,
    mats: VenueMaterialSet,
  ): void {
    const halfW = venue.dimensions.widthM / 2;

    for (const b of venue.balconies) {
      this.buildSingleBalcony(b, halfW, parent, mats);
    }
  }

  private buildSingleBalcony(
    b: BalconySpec,
    halfW: number,
    parent: THREE.Group,
    mats: VenueMaterialSet,
  ): void {
    const group = new THREE.Group();
    group.name = `Balcony_${b.tierId}`;
    parent.add(group);

    const outerX = Math.min(halfW - 0.1, b.sideOuterX);
    const fullW = outerX * 2;
    const rearDepth = Math.max(0.8, b.rearZ - b.frontZ);
    const rearMidZ = (b.frontZ + b.rearZ) / 2;
    const parapetH = b.parapetHeightM ?? 0.66;
    const sideParapetH = b.sideParapetHeightM ?? 0.72;
    const fasciaH = Math.max(0.55, b.frontY - b.soffitFrontY + parapetH);
    const fasciaTopY = b.soffitFrontY + fasciaH;
    const railH = Math.max(parapetH + 0.24, b.railHeightM ?? parapetH + 0.44);
    const railY = b.frontY + railH;
    const isCurved = (b.frontCurveDepthM ?? 0) > 0.01;
    const hasSideGalleries =
      b.hasSideGalleries !== false &&
      b.sideEndZ > b.sideStartZ &&
      outerX > b.sideInnerX + 0.05;
    // Clamp front parapet fascia & balustrade to ±sideInnerX when side wings join the balcony
    const fasciaOuterX = hasSideGalleries
      ? Math.min(outerX, b.sideInnerX)
      : outerX;
    const fasciaW = fasciaOuterX * 2;
    const railRadius = 0.028;
    const baseShoeH = 0.055;
    const postRadius = 0.016;
    const postDummy = new THREE.Object3D();

    if (isCurved) {
      // 1. Curved horseshoe / fan rear balcony subdivided across 16 smooth segments
      const segments = 16;
      const halfSeg = segments / 2;
      const xs: number[] = [];
      const fzs: number[] = [];
      for (let i = 0; i <= segments; i += 1) {
        const x = i === halfSeg ? 0 : -outerX + (i / segments) * fullW;
        xs.push(x);
        fzs.push(balconyFrontZAtX(b, x, halfW));
      }

      const rearDeck = new THREE.Mesh(
        createCurvedBalconyDeckGeometry(b, xs, fzs),
        mats.balconySoffit,
      );
      rearDeck.castShadow = true;
      rearDeck.receiveShadow = true;
      group.add(rearDeck);

      const fXs: number[] = [];
      const fFzs: number[] = [];
      for (let i = 0; i <= segments; i += 1) {
        const x =
          i === halfSeg
            ? 0
            : -fasciaOuterX + (i / segments) * fasciaW;
        fXs.push(x);
        fFzs.push(balconyFrontZAtX(b, x, halfW));
      }

      const fascia = new THREE.Mesh(
        createCurvedRibbonGeometry(
          fXs,
          fFzs.map((z) => z - 0.25),
          fFzs.map((z) => z + 0.09),
          b.soffitFrontY,
          fasciaTopY,
        ),
        mats.woodPrimary,
      );
      fascia.castShadow = true;
      fascia.receiveShadow = true;
      group.add(fascia);

      const ledOuterX = Math.max(0.4, fasciaOuterX - 0.3);
      const ledXs: number[] = [];
      const ledFzs: number[] = [];
      for (let i = 0; i <= segments; i += 1) {
        const x = i === halfSeg ? 0 : -ledOuterX + (i / segments) * (ledOuterX * 2);
        ledXs.push(x);
        ledFzs.push(balconyFrontZAtX(b, x, halfW));
      }
      const fasciaLed = new THREE.Mesh(
        createCurvedRibbonGeometry(
          ledXs,
          ledFzs.map((z) => z - 0.29),
          ledFzs.map((z) => z - 0.21),
          b.soffitFrontY + 0.14 - 0.0375,
          b.soffitFrontY + 0.14 + 0.0375,
        ),
        mats.aisleLed,
      );
      group.add(fasciaLed);

      // Curved safety balustrade: base clamp shoe + clear tempered glass + stanchions + brushed metal top handrail
      const rearRailingGroup = new THREE.Group();
      rearRailingGroup.name = 'BalconyRearRailing';

      const baseShoe = new THREE.Mesh(
        createCurvedRibbonGeometry(
          fXs,
          fFzs.map((z) => z - 0.095),
          fFzs.map((z) => z - 0.025),
          fasciaTopY,
          fasciaTopY + baseShoeH,
        ),
        mats.metalRail,
      );
      baseShoe.name = 'BalconyRailBaseShoe';
      rearRailingGroup.add(baseShoe);

      const glassBotY = fasciaTopY + baseShoeH * 0.7;
      const glassTopY = Math.max(glassBotY + 0.06, railY - railRadius * 0.7);
      const glassMesh = new THREE.Mesh(
        createCurvedRibbonGeometry(
          fXs,
          fFzs.map((z) => z - 0.072),
          fFzs.map((z) => z - 0.048),
          glassBotY,
          glassTopY,
        ),
        mats.balustradeGlass,
      );
      glassMesh.name = 'BalconyGlassBalustrade';
      glassMesh.userData.isTransparentBalustrade = true;
      rearRailingGroup.add(glassMesh);

      const railCurve = new THREE.CatmullRomCurve3(
        fXs.map((x, i) => new THREE.Vector3(x, railY, fFzs[i]! - 0.06)),
      );
      const rearRail = new THREE.Mesh(
        new THREE.TubeGeometry(railCurve, 28, railRadius, 10, false),
        mats.metalRail,
      );
      rearRail.name = 'BalconyTopHandrail';
      rearRailingGroup.add(rearRail);

      const postH = Math.max(0.08, railY - fasciaTopY);
      const postCount = Math.max(4, Math.ceil(fasciaW / 2.2) + 1);
      const postSpan = Math.max(0.4, fasciaW - 0.12);
      const postInst = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(postRadius, postRadius, postH, 8),
        mats.metalRail,
        postCount,
      );
      postInst.name = 'BalconyRailPosts';
      for (let i = 0; i < postCount; i += 1) {
        const u = i / (postCount - 1) - 0.5;
        const px = u * postSpan;
        const pz = balconyFrontZAtX(b, px, halfW) - 0.06;
        postDummy.position.set(px, fasciaTopY + postH / 2, pz);
        postDummy.rotation.set(0, 0, 0);
        postDummy.scale.set(1, 1, 1);
        postDummy.updateMatrix();
        postInst.setMatrixAt(i, postDummy.matrix);
      }
      postInst.instanceMatrix.needsUpdate = true;
      rearRailingGroup.add(postInst);

      group.add(rearRailingGroup);
    } else {
      // 1. Sloped rear center balcony wedge (exact top deck & underside soffit profile!)
      const deckShape = new THREE.Shape();
      deckShape.moveTo(b.frontZ, b.soffitFrontY);
      deckShape.lineTo(b.rearZ, b.soffitRearY);
      deckShape.lineTo(b.rearZ, b.rearY);
      deckShape.lineTo(b.frontZ, b.frontY);
      deckShape.closePath();

      const deckGeo = new THREE.ExtrudeGeometry(deckShape, {
        depth: fullW,
        bevelEnabled: false,
      });
      // Map (shapeX=z, shapeY=y, extrudeZ=x) cleanly into world (x, y, z)
      deckGeo.rotateY(-Math.PI / 2);
      deckGeo.translate(outerX, 0, 0);

      const rearDeck = new THREE.Mesh(deckGeo, mats.balconySoffit);
      rearDeck.castShadow = true;
      rearDeck.receiveShadow = true;
      group.add(rearDeck);

      // Sculptural beveled acoustic timber/concrete front parapet fascia
      const fascia = new THREE.Mesh(
        new THREE.BoxGeometry(fasciaW, fasciaH, 0.34),
        mats.woodPrimary,
      );
      fascia.position.set(0, b.soffitFrontY + fasciaH / 2, b.frontZ - 0.08);
      fascia.castShadow = true;
      fascia.receiveShadow = true;
      group.add(fascia);

      // Warm architectural fascia cove LED accent strip
      const fasciaLed = new THREE.Mesh(
        new THREE.BoxGeometry(Math.max(0.4, fasciaW - 0.6), 0.075, 0.08),
        mats.aisleLed,
      );
      fasciaLed.position.set(0, b.soffitFrontY + 0.14, b.frontZ - 0.25);
      group.add(fasciaLed);

      // Straight safety balustrade: base clamp shoe + clear tempered glass + stanchions + brushed metal top handrail
      const rearRailingGroup = new THREE.Group();
      rearRailingGroup.name = 'BalconyRearRailing';
      const railZ = b.frontZ - 0.06;

      const baseShoe = new THREE.Mesh(
        new THREE.BoxGeometry(fasciaW, baseShoeH, 0.075),
        mats.metalRail,
      );
      baseShoe.name = 'BalconyRailBaseShoe';
      baseShoe.position.set(0, fasciaTopY + baseShoeH / 2, railZ);
      rearRailingGroup.add(baseShoe);

      const glassBotY = fasciaTopY + baseShoeH * 0.7;
      const glassTopY = Math.max(glassBotY + 0.06, railY - railRadius * 0.7);
      const glassH = glassTopY - glassBotY;
      const glassMesh = new THREE.Mesh(
        new THREE.BoxGeometry(Math.max(0.2, fasciaW - 0.08), glassH, 0.024),
        mats.balustradeGlass,
      );
      glassMesh.name = 'BalconyGlassBalustrade';
      glassMesh.userData.isTransparentBalustrade = true;
      glassMesh.position.set(0, glassBotY + glassH / 2, railZ);
      rearRailingGroup.add(glassMesh);

      const rearRail = new THREE.Mesh(
        new THREE.CylinderGeometry(railRadius, railRadius, fasciaW + 0.056, 12),
        mats.metalRail,
      );
      rearRail.name = 'BalconyTopHandrail';
      rearRail.rotation.z = Math.PI / 2;
      rearRail.position.set(0, railY, railZ);
      rearRailingGroup.add(rearRail);

      const postH = Math.max(0.08, railY - fasciaTopY);
      const postCount = Math.max(4, Math.ceil(fasciaW / 2.2) + 1);
      const postSpan = Math.max(0.4, fasciaW - 0.12);
      const postInst = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(postRadius, postRadius, postH, 8),
        mats.metalRail,
        postCount,
      );
      postInst.name = 'BalconyRailPosts';
      for (let i = 0; i < postCount; i += 1) {
        const u = i / (postCount - 1) - 0.5;
        postDummy.position.set(u * postSpan, fasciaTopY + postH / 2, railZ);
        postDummy.rotation.set(0, 0, 0);
        postDummy.scale.set(1, 1, 1);
        postDummy.updateMatrix();
        postInst.setMatrixAt(i, postDummy.matrix);
      }
      postInst.instanceMatrix.needsUpdate = true;
      rearRailingGroup.add(postInst);

      group.add(rearRailingGroup);
    }

    // 2. Side gallery balconies (left & right wings — omitted for rear-only balconies)
    if (hasSideGalleries) {
      const sideLen = Math.max(0.8, b.sideEndZ - b.sideStartZ);
      const sideMidZ = (b.sideStartZ + b.sideEndZ) / 2;
      const sideSoffitY = Math.min(b.sideSoffitY, b.sideFrontY - 0.25);
      const tOuter = Math.min(
        1,
        Math.max(
          0,
          (outerX - b.sideInnerX) / Math.max(0.001, b.sideOuterX - b.sideInnerX),
        ),
      );
      const sideTopOuterY = Math.max(
        b.sideFrontY,
        b.sideFrontY + tOuter * (b.sideRearY - b.sideFrontY),
      );
      const sideSlabH = Math.max(0.25, b.sideFrontY - sideSoffitY);
      const sideFasciaH = sideSlabH + sideParapetH;
      const sideFasciaTopY = sideSoffitY + sideFasciaH;
      const sideRailH = Math.max(
        sideParapetH + 0.24,
        b.sideRailHeightM ?? sideParapetH + 0.48,
      );
      const sideRailY = b.sideFrontY + sideRailH;
      const needsCornerFill =
        !isCurved &&
        b.rearZ > b.frontZ + 0.5 &&
        b.sideRearY > b.frontY + 1.5;

      for (const sign of [-1, 1] as const) {
        const innerEdgeX = sign * b.sideInnerX;
        const outerEdgeX = sign * outerX;

        // Sloped side gallery wedge matching acoustic proxy ramp from innerEdgeX to outerEdgeX
        const sideShape = new THREE.Shape();
        if (sign > 0) {
          sideShape.moveTo(innerEdgeX, sideSoffitY);
          sideShape.lineTo(outerEdgeX, sideSoffitY);
          sideShape.lineTo(outerEdgeX, sideTopOuterY);
          sideShape.lineTo(innerEdgeX, b.sideFrontY);
        } else {
          sideShape.moveTo(outerEdgeX, sideSoffitY);
          sideShape.lineTo(innerEdgeX, sideSoffitY);
          sideShape.lineTo(innerEdgeX, b.sideFrontY);
          sideShape.lineTo(outerEdgeX, sideTopOuterY);
        }
        sideShape.closePath();

        const sideDeckGeo = new THREE.ExtrudeGeometry(sideShape, {
          depth: sideLen,
          bevelEnabled: false,
        });
        sideDeckGeo.translate(0, 0, b.sideStartZ);

        const sideDeck = new THREE.Mesh(sideDeckGeo, mats.balconySoffit);
        sideDeck.castShadow = true;
        sideDeck.receiveShadow = true;
        group.add(sideDeck);

        // Deep wrap-around stadium corner bowl deck seamlessly joining sideDeck & rearDeck
        if (needsCornerFill) {
          const cornerDeck = new THREE.Mesh(
            createStadiumCornerDeckGeometry(b, sign, outerX),
            mats.balconySoffit,
          );
          cornerDeck.castShadow = true;
          cornerDeck.receiveShadow = true;
          group.add(cornerDeck);
        }

        // Sculpted inner gallery fascia
        const sideFascia = new THREE.Mesh(
          new THREE.BoxGeometry(0.28, sideFasciaH, sideLen),
          mats.woodPrimary,
        );
        sideFascia.position.set(
          innerEdgeX,
          sideSoffitY + sideFasciaH / 2,
          sideMidZ,
        );
        sideFascia.castShadow = true;
        group.add(sideFascia);

        // Warm underside gallery glow strip
        const sideLed = new THREE.Mesh(
          new THREE.BoxGeometry(0.08, 0.065, Math.max(0.4, sideLen - 0.5)),
          mats.aisleLed,
        );
        sideLed.position.set(
          innerEdgeX - sign * 0.15,
          sideSoffitY + 0.12,
          sideMidZ,
        );
        group.add(sideLed);

        // Side gallery safety balustrade: base shoe + clear tempered glass + stanchions + brushed metal top handrail + front end-cap guard
        const sideRailingGroup = new THREE.Group();
        sideRailingGroup.name =
          sign < 0 ? 'BalconySideRailing_L' : 'BalconySideRailing_R';

        const sideBaseShoe = new THREE.Mesh(
          new THREE.BoxGeometry(0.075, baseShoeH, sideLen),
          mats.metalRail,
        );
        sideBaseShoe.name = 'BalconyRailBaseShoe';
        sideBaseShoe.position.set(
          innerEdgeX,
          sideFasciaTopY + baseShoeH / 2,
          sideMidZ,
        );
        sideRailingGroup.add(sideBaseShoe);

        const sideGlassBotY = sideFasciaTopY + baseShoeH * 0.7;
        const sideGlassTopY = Math.max(
          sideGlassBotY + 0.06,
          sideRailY - railRadius * 0.7,
        );
        const sideGlassH = sideGlassTopY - sideGlassBotY;
        const sideGlass = new THREE.Mesh(
          new THREE.BoxGeometry(
            0.024,
            sideGlassH,
            Math.max(0.2, sideLen - 0.08),
          ),
          mats.balustradeGlass,
        );
        sideGlass.name = 'BalconyGlassBalustrade';
        sideGlass.userData.isTransparentBalustrade = true;
        sideGlass.position.set(
          innerEdgeX,
          sideGlassBotY + sideGlassH / 2,
          sideMidZ,
        );
        sideRailingGroup.add(sideGlass);

        const sideRail = new THREE.Mesh(
          new THREE.CylinderGeometry(railRadius, railRadius, sideLen + 0.056, 12),
          mats.metalRail,
        );
        sideRail.name = 'BalconyTopHandrail';
        sideRail.rotation.x = Math.PI / 2;
        sideRail.position.set(innerEdgeX, sideRailY, sideMidZ);
        sideRailingGroup.add(sideRail);

        const sidePostH = Math.max(0.08, sideRailY - sideFasciaTopY);
        // Steep upper galleries with tall frameless base-shoe glass (>0.58 m) cantilever from the
        // continuous base shoe and anchor at the rear junction post so zero vertical corner/middle
        // mullions cross patrons' steep downward sightlines through the glass.
        const isFramelessTallGlass = sidePostH > 0.58;
        const sidePostCount = isFramelessTallGlass
          ? 1
          : Math.max(3, Math.ceil(sideLen / 2.2) + 1);
        const sidePostInst = new THREE.InstancedMesh(
          new THREE.CylinderGeometry(postRadius, postRadius, sidePostH, 8),
          mats.metalRail,
          sidePostCount,
        );
        sidePostInst.name = 'BalconyRailPosts';
        for (let i = 0; i < sidePostCount; i += 1) {
          const pz = isFramelessTallGlass
            ? b.sideEndZ
            : b.sideStartZ + (i / (sidePostCount - 1)) * sideLen;
          postDummy.position.set(
            innerEdgeX,
            sideFasciaTopY + sidePostH / 2,
            pz,
          );
          postDummy.rotation.set(0, 0, 0);
          postDummy.scale.set(1, 1, 1);
          postDummy.updateMatrix();
          sidePostInst.setMatrixAt(i, postDummy.matrix);
        }
        sidePostInst.instanceMatrix.needsUpdate = true;
        sideRailingGroup.add(sidePostInst);

        // Open front end-cap guard along z = sideStartZ (closes the stage-facing gallery drop)
        const endSpanX = Math.abs(outerEdgeX - innerEdgeX);
        if (endSpanX > 0.35) {
          const outerGuardTopY = Math.max(sideRailY, sideTopOuterY + 0.85);
          const endStart = new THREE.Vector3(innerEdgeX, sideRailY, b.sideStartZ);
          const endFinish = new THREE.Vector3(
            outerEdgeX,
            outerGuardTopY,
            b.sideStartZ,
          );
          const endDelta = new THREE.Vector3().subVectors(endFinish, endStart);
          const endRailLen = endDelta.length();
          if (endRailLen > 0.1) {
            const endRail = new THREE.Mesh(
              new THREE.CylinderGeometry(railRadius, railRadius, endRailLen, 10),
              mats.metalRail,
            );
            endRail.name = 'BalconyEndReturnHandrail';
            endRail.position.copy(endStart).addScaledVector(endDelta, 0.5);
            endRail.quaternion.setFromUnitVectors(
              new THREE.Vector3(0, 1, 0),
              endDelta.clone().normalize(),
            );
            sideRailingGroup.add(endRail);
          }

          // Wall-side end post anchoring the return handrail into the outer deck edge
          const outerPostH = Math.max(0.15, outerGuardTopY - sideTopOuterY);
          const outerPost = new THREE.Mesh(
            new THREE.CylinderGeometry(postRadius, postRadius, outerPostH, 8),
            mats.metalRail,
          );
          outerPost.name = 'BalconyEndOuterPost';
          outerPost.position.set(
            outerEdgeX - sign * 0.04,
            sideTopOuterY + outerPostH / 2,
            b.sideStartZ,
          );
          sideRailingGroup.add(outerPost);

          // Sloped clear tempered glass end panel spanning cleanly from inner corner post to outer wall
          const endGlassPositions: number[] = [];
          const endGlassUvs: number[] = [];
          const endGlassIndices: number[] = [];
          appendIndexedQuad(
            endGlassPositions,
            endGlassUvs,
            endGlassIndices,
            { x: innerEdgeX, y: b.sideFrontY, z: b.sideStartZ },
            { x: outerEdgeX, y: sideTopOuterY, z: b.sideStartZ },
            {
              x: outerEdgeX,
              y: outerGuardTopY - railRadius,
              z: b.sideStartZ,
            },
            { x: innerEdgeX, y: sideRailY - railRadius, z: b.sideStartZ },
          );
          const endGlassGeo = new THREE.BufferGeometry();
          endGlassGeo.setAttribute(
            'position',
            new THREE.Float32BufferAttribute(endGlassPositions, 3),
          );
          endGlassGeo.setAttribute(
            'uv',
            new THREE.Float32BufferAttribute(endGlassUvs, 2),
          );
          endGlassGeo.setIndex(endGlassIndices);
          endGlassGeo.computeVertexNormals();
          const endGlass = new THREE.Mesh(endGlassGeo, mats.balustradeGlass);
          endGlass.name = 'BalconyEndGlassBalustrade';
          endGlass.userData.isTransparentBalustrade = true;
          sideRailingGroup.add(endGlass);
        }

        group.add(sideRailingGroup);
      }
    }

    // Subtle aisle runner step light along rear balcony edge
    const rearMidLed = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.04, rearDepth * 0.86),
      mats.aisleLed,
    );
    rearMidLed.position.set(
      0,
      (b.frontY + b.rearY) / 2 + 0.04,
      rearMidZ,
    );
    rearMidLed.rotation.x = -Math.atan2(b.rearY - b.frontY, rearDepth);
    group.add(rearMidLed);
  }

  private buildInstancedSeating(
    venue: VenueDefinition,
    parent: THREE.Group,
    mats: VenueMaterialSet,
    gen: number,
  ): void {
    const seatGroup = new THREE.Group();
    seatGroup.name = 'InstancedSeatingGroup';
    this.seatGroup = seatGroup;
    parent.add(seatGroup);

    const activeGeos =
      this.assetCache.seatGeometries ?? this.getOrCreateFallbackSeatGeos();
    this.populateSeatInstancedMeshes(venue, seatGroup, mats, activeGeos);

    if (!this.assetCache.seatGeometries) {
      void this.ensureSeatAssetLoaded().then((loaded) => {
        if (
          !loaded ||
          this.venueGeneration !== gen ||
          !this.seatGroup ||
          !this.venue ||
          !this.materials
        ) {
          return;
        }
        this.populateSeatInstancedMeshes(
          this.venue,
          this.seatGroup,
          this.materials,
          loaded,
        );
        this.recolorAllSeats();
      });
    }
  }

  private getOrCreateFallbackSeatGeos(): SeatAssetGeometries {
    if (!this.fallbackSeatGeos) {
      this.fallbackSeatGeos = createProceduralFallbackSeat();
      this.fallbackSeatGeos.upholstery.userData.sharedAssetGeometry = true;
      this.fallbackSeatGeos.woodShell.userData.sharedAssetGeometry = true;
      if (this.fallbackSeatGeos.metalFrame) {
        this.fallbackSeatGeos.metalFrame.userData.sharedAssetGeometry = true;
      }
    }
    return this.fallbackSeatGeos;
  }

  private populateSeatInstancedMeshes(
    venue: VenueDefinition,
    seatGroup: THREE.Group,
    mats: VenueMaterialSet,
    geos: SeatAssetGeometries,
  ): void {
    this.disposeSeatInstancedMeshes();

    const count = venue.seats.length;
    if (count === 0) {
      return;
    }

    const upholsteryMesh = new THREE.InstancedMesh(
      geos.upholstery,
      mats.seatUpholstery,
      count,
    );
    upholsteryMesh.name = 'SeatsUpholstery';
    upholsteryMesh.castShadow = count <= 4000;
    upholsteryMesh.receiveShadow = true;
    upholsteryMesh.userData.sharedAssetGeometry = true;

    const woodMesh = new THREE.InstancedMesh(
      geos.woodShell,
      mats.seatWoodShell,
      count,
    );
    woodMesh.name = 'SeatsWoodFrame';
    woodMesh.receiveShadow = true;
    woodMesh.userData.sharedAssetGeometry = true;

    let metalMesh: THREE.InstancedMesh | null = null;
    if (geos.metalFrame) {
      metalMesh = new THREE.InstancedMesh(
        geos.metalFrame,
        mats.seatMetalFrame,
        count,
      );
      metalMesh.name = 'SeatsMetalStanchions';
      metalMesh.userData.sharedAssetGeometry = true;
    }

    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i += 1) {
      const seat = venue.seats[i];
      if (!seat) continue;
      dummy.position.set(seat.position.x, seat.position.y, seat.position.z);
      // concert-seat.glb faces +Z which aligns directly with seat.facingYawRad
      dummy.rotation.set(0, seat.facingYawRad, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();

      upholsteryMesh.setMatrixAt(i, dummy.matrix);
      woodMesh.setMatrixAt(i, dummy.matrix);
      metalMesh?.setMatrixAt(i, dummy.matrix);
    }

    upholsteryMesh.instanceMatrix.needsUpdate = true;
    woodMesh.instanceMatrix.needsUpdate = true;
    if (metalMesh) {
      metalMesh.instanceMatrix.needsUpdate = true;
    }

    // Ensure accurate bounding sphere for fast, rock-solid GPU raycasting
    upholsteryMesh.computeBoundingSphere();

    this.seatUpholsteryMesh = upholsteryMesh;
    this.seatWoodMesh = woodMesh;
    this.seatMetalMesh = metalMesh;

    seatGroup.add(upholsteryMesh);
    seatGroup.add(woodMesh);
    if (metalMesh) {
      seatGroup.add(metalMesh);
    }
  }

  private disposeSeatInstancedMeshes(): void {
    const meshes = [
      this.seatUpholsteryMesh,
      this.seatWoodMesh,
      this.seatMetalMesh,
    ];
    for (const mesh of meshes) {
      if (mesh) {
        mesh.parent?.remove(mesh);
        mesh.dispose();
      }
    }
    this.seatUpholsteryMesh = null;
    this.seatWoodMesh = null;
    this.seatMetalMesh = null;
  }

  private buildSeatedAudience(
    venue: VenueDefinition,
    parent: THREE.Group,
  ): void {
    this.disposeAudienceInstancedMeshes();

    const count = venue.seats.length;
    if (count === 0) return;

    if (!this.audienceGeos) {
      this.audienceGeos = createSeatedAudienceGeometries();
    }
    if (!this.audienceBodyMat) {
      this.audienceBodyMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color('#ffffff'),
        roughness: 0.86,
        metalness: 0.04,
      });
      this.audienceBodyMat.userData.sharedVenueMaterial = true;
    }
    if (!this.audienceHeadMat) {
      this.audienceHeadMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color('#ffffff'),
        roughness: 0.72,
        metalness: 0.06,
      });
      this.audienceHeadMat.userData.sharedVenueMaterial = true;
    }

    const bodyMesh = new THREE.InstancedMesh(
      this.audienceGeos.body,
      this.audienceBodyMat,
      count,
    );
    bodyMesh.name = 'SeatedAudienceBodies';
    bodyMesh.castShadow = count <= 3000;
    bodyMesh.receiveShadow = true;
    bodyMesh.userData.sharedAssetGeometry = true;

    const headMesh = new THREE.InstancedMesh(
      this.audienceGeos.head,
      this.audienceHeadMat,
      count,
    );
    headMesh.name = 'SeatedAudienceHeads';
    headMesh.castShadow = count <= 3000;
    headMesh.receiveShadow = true;
    headMesh.userData.sharedAssetGeometry = true;

    this.audienceBodyMesh = bodyMesh;
    this.audienceHeadMesh = headMesh;
    parent.add(bodyMesh);
    parent.add(headMesh);

    this.refreshAudienceInstances();
  }

  private disposeAudienceInstancedMeshes(): void {
    for (const mesh of [this.audienceBodyMesh, this.audienceHeadMesh]) {
      if (mesh) {
        mesh.parent?.remove(mesh);
        mesh.dispose();
      }
    }
    this.audienceBodyMesh = null;
    this.audienceHeadMesh = null;
    this.audienceInstanceToSeatIndex = [];
  }

  private refreshAudienceInstances(): void {
    if (!this.venue || !this.audienceBodyMesh || !this.audienceHeadMesh) {
      return;
    }

    const isVisible = this.crowdMode !== 'empty';
    this.audienceBodyMesh.visible = isVisible;
    this.audienceHeadMesh.visible = isVisible;
    if (!isVisible) {
      this.audienceBodyMesh.count = 0;
      this.audienceHeadMesh.count = 0;
      this.audienceInstanceToSeatIndex = [];
      return;
    }

    const placements = computeAudienceLayout(
      this.venue,
      this.crowdMode,
      this.ticketingMap,
      this.povHiddenSeatId,
      this.crowdHeightCm,
    );

    const dummy = new THREE.Object3D();
    const bodyCol = new THREE.Color();
    const headCol = new THREE.Color();
    const seatIndices: number[] = new Array(placements.length);

    for (let i = 0; i < placements.length; i += 1) {
      const p = placements[i]!;
      seatIndices[i] = p.seatIndex;
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.yawRad, 0);
      dummy.scale.set(p.widthScale, p.heightScale, p.widthScale);
      dummy.updateMatrix();
      this.audienceBodyMesh.setMatrixAt(i, dummy.matrix);
      this.audienceHeadMesh.setMatrixAt(i, dummy.matrix);

      bodyCol.set(p.attireHex);
      headCol.set(p.hairHex);
      this.audienceBodyMesh.setColorAt(i, bodyCol);
      this.audienceHeadMesh.setColorAt(i, headCol);
    }

    this.audienceInstanceToSeatIndex = seatIndices;
    this.audienceBodyMesh.count = placements.length;
    this.audienceHeadMesh.count = placements.length;
    this.audienceBodyMesh.instanceMatrix.needsUpdate = true;
    this.audienceHeadMesh.instanceMatrix.needsUpdate = true;
    if (this.audienceBodyMesh.instanceColor) {
      this.audienceBodyMesh.instanceColor.needsUpdate = true;
    }
    if (this.audienceHeadMesh.instanceColor) {
      this.audienceHeadMesh.instanceColor.needsUpdate = true;
    }
    this.audienceBodyMesh.computeBoundingSphere();
    this.audienceHeadMesh.computeBoundingSphere();
  }

  private buildSelectionHalos(parent: THREE.Group): void {
    const createHalo = (hex: string, name: string): THREE.Mesh => {
      const mesh = new THREE.Mesh(
        new THREE.TorusGeometry(0.42, 0.045, 10, 28),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(hex).multiplyScalar(1.45),
          transparent: true,
          opacity: 0.95,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      mesh.name = name;
      mesh.rotation.x = Math.PI / 2;
      mesh.visible = false;
      parent.add(mesh);
      return mesh;
    };

    this.selectedHalo = createHalo('#fde047', 'SelectedSeatHalo');
    this.compareAHalo = createHalo('#38bdf8', 'CompareSeatAHalo');
    this.compareBHalo = createHalo('#f472b6', 'CompareSeatBHalo');

    const group = new THREE.Group();
    group.name = 'SearchMatchHalos';
    this.searchHighlightGroup = group;
    parent.add(group);
  }

  private updateHaloPlacements(): void {
    const positionHalo = (
      halo: THREE.Mesh | null,
      seatId: string | null,
    ): void => {
      if (!halo || !this.venue || !seatId || seatId === this.povHiddenSeatId) {
        if (halo) halo.visible = false;
        return;
      }
      const idx = this.seatIndexById.get(seatId);
      const seat = idx !== undefined ? this.venue.seats[idx] : undefined;
      if (!seat) {
        halo.visible = false;
        return;
      }
      halo.position.set(
        seat.position.x,
        seat.position.y + 1.12,
        seat.position.z,
      );
      halo.visible = true;
    };

    positionHalo(this.selectedHalo, this.selectedSeatId);
    positionHalo(this.compareAHalo, this.compareSeatAId);
    positionHalo(this.compareBHalo, this.compareSeatBId);
    this.updateSearchHighlightHalos();
  }

  private updateSearchHighlightHalos(): void {
    const group = this.searchHighlightGroup;
    if (!group) return;
    while (group.children.length > 0) {
      const child = group.children[0];
      if (!child) break;
      group.remove(child);
    }
    if (!this.venue || this.highlightedSeatIds.size === 0) return;

    if (!this.searchHaloGeo) {
      this.searchHaloGeo = new THREE.TorusGeometry(0.46, 0.052, 10, 28);
      this.searchHaloGeo.userData.sharedAssetGeometry = true;
    }
    if (!this.searchHaloMat) {
      this.searchHaloMat = new THREE.MeshBasicMaterial({
        color: COLOR_SEARCH_MATCH.clone().multiplyScalar(1.5),
        transparent: true,
        opacity: 0.94,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.searchHaloMat.userData.sharedVenueMaterial = true;
    }

    for (const seatId of this.highlightedSeatIds) {
      if (seatId === this.selectedSeatId || seatId === this.povHiddenSeatId) {
        continue;
      }
      const idx = this.seatIndexById.get(seatId);
      const seat = idx !== undefined ? this.venue.seats[idx] : undefined;
      if (!seat) continue;

      const halo = new THREE.Mesh(this.searchHaloGeo, this.searchHaloMat);
      halo.rotation.x = Math.PI / 2;
      halo.position.set(
        seat.position.x,
        seat.position.y + 1.18,
        seat.position.z,
      );
      halo.userData.sharedAssetGeometry = true;
      halo.userData.sharedVenueMaterial = true;
      group.add(halo);
    }
  }

  /**
   * Hides selection/compare halos and any seated audience occupant on the seat
   * currently occupied in Seat POV so nothing blocks the eye-level sightline.
   */
  setPovOccupiedSeat(seatId: string | null): void {
    if (this.povHiddenSeatId === seatId) return;
    this.povHiddenSeatId = seatId;
    this.updateHaloPlacements();
    this.refreshAudienceInstances();
  }

  setCrowdMode(mode: CrowdMode): void {
    if (this.crowdMode === mode) return;
    this.crowdMode = mode;
    this.refreshAudienceInstances();
  }

  setCrowdHeightCm(heightCm: number): void {
    const clamped = clampPersonHeightCm(heightCm, DEFAULT_CROWD_HEIGHT_CM);
    if (this.crowdHeightCm === clamped) return;
    this.crowdHeightCm = clamped;
    this.refreshAudienceInstances();
  }

  // ---------------------------------------------------------------------------
  // Public Interactive State Setters
  // ---------------------------------------------------------------------------

  setSelectedSeat(seatId: string | null): void {
    const prev = this.selectedSeatId;
    this.selectedSeatId = seatId;
    this.recolorSingleSeat(prev);
    this.recolorSingleSeat(seatId);
    this.updateHaloPlacements();
  }

  setHoveredSeat(seatId: string | null): void {
    if (this.hoveredSeatId === seatId) return;
    const prev = this.hoveredSeatId;
    this.hoveredSeatId = seatId;
    this.recolorSingleSeat(prev);
    this.recolorSingleSeat(seatId);
  }

  setCompareSeats(seatAId: string | null, seatBId: string | null): void {
    const prevA = this.compareSeatAId;
    const prevB = this.compareSeatBId;
    this.compareSeatAId = seatAId;
    this.compareSeatBId = seatBId;
    this.recolorSingleSeat(prevA);
    this.recolorSingleSeat(prevB);
    this.recolorSingleSeat(seatAId);
    this.recolorSingleSeat(seatBId);
    this.updateHaloPlacements();
  }

  setHighlightedSeats(seatIds: readonly string[]): void {
    const prevIds = [...this.highlightedSeatIds];
    this.highlightedSeatIds.clear();
    for (const id of seatIds) {
      if (this.seatIndexById.has(id)) {
        this.highlightedSeatIds.add(id);
      }
    }
    const dirty = new Set<string>([...prevIds, ...this.highlightedSeatIds]);
    for (const id of dirty) {
      this.recolorSingleSeat(id);
    }
    this.updateSearchHighlightHalos();
  }

  setSeatColorMode(mode: SeatColorMode): void {
    this.seatColorMode = mode;
    this.recolorAllSeats();
  }

  setTicketingMap(eventMap: LiveEventSeatMap | null): void {
    this.ticketingMap = eventMap;
    if (this.seatColorMode === 'availability') {
      this.recolorAllSeats();
    }
    if (this.crowdMode === 'tickets') {
      this.refreshAudienceInstances();
    }
  }

  setAcousticHeatmap(
    heatmap: VenueAcousticHeatmap | null,
    metric: AcousticHeatmapMetric = 'overallScore',
  ): void {
    this.acousticHeatmap = heatmap;
    this.heatmapMetric = metric;
    if (this.seatColorMode === 'acoustic-heatmap') {
      this.recolorAllSeats();
    }
  }

  setCanopyHeight(heightM: number | null): void {
    if (!this.venue?.canopy || heightM === null) {
      return;
    }
    this.targetCanopyY = clamp(
      heightM,
      this.venue.canopy.minHeightM,
      this.venue.canopy.maxHeightM,
    );
  }

  setRoofOpenRatio(ratio: number): void {
    this.targetRoofOpenRatio = clamp(ratio, 0, 1);
  }

  setSoundSourceMode(mode: SoundSourceMode): void {
    this.soundSourceMode = mode;
    this.applySoundSourceVisibility();
    if (this.venue && !this.hasCustomStageSources) {
      this.syncDefaultBeaconsFromStage(this.venue);
    }
  }

  setVolumetricsEnabled(enabled: boolean): void {
    this.volumetricsEnabled = enabled;
    if (this.volumetricsGroup) {
      this.volumetricsGroup.visible = enabled;
    }
  }

  setAudioEnergy(level01: number): void {
    this.audioEnergy = clamp(level01, 0, 1);
  }

  setStageSoundSources(sources: readonly StageSoundSourceBeacon[]): void {
    this.hasCustomStageSources = sources.length > 0;
    this.applyStageSoundSources(sources);
  }

  private applyStageSoundSources(
    sources: readonly StageSoundSourceBeacon[],
  ): void {
    if (!this.stageBeaconGroup) {
      return;
    }
    this.clearStageBeacons();
    this.hasPianoBeacon = sources.some(
      (s) => inferStageInstrumentKind(s) === 'piano',
    );
    this.applySoundSourceVisibility();

    if (sources.length === 0) {
      return;
    }

    const ringGeo = new THREE.TorusGeometry(0.54, 0.028, 10, 28);
    const innerRingGeo = new THREE.TorusGeometry(0.32, 0.018, 8, 22);
    let pedestalGeo: THREE.CylinderGeometry | null = null;
    const stageWidthScale = this.venue
      ? clamp(this.venue.stage.widthM / 18, 0.78, 1.35)
      : 1.0;

    for (let i = 0; i < sources.length; i += 1) {
      const src = sources[i];
      if (!src) continue;
      const hex =
        src.colorHex ??
        DEFAULT_BEACON_COLORS[i % DEFAULT_BEACON_COLORS.length] ??
        '#f5b041';
      const baseColor = new THREE.Color(hex);
      const instrument = inferStageInstrumentKind(src);
      const shortLabel =
        src.shortLabel ??
        src.label.split('(')[0]?.trim().slice(0, 14) ??
        instrument;

      const beaconRoot = new THREE.Group();
      beaconRoot.name = `StageBeacon_${src.id}`;
      beaconRoot.position.set(src.position.x, src.position.y, src.position.z);

      const stageY = this.venue?.stage.heightM ?? 0;
      const dropY = stageY - src.position.y;
      const floorOffsetY = dropY < -0.05 && dropY > -10 ? dropY + 0.05 : -0.35;

      const ringMat = new THREE.MeshBasicMaterial({
        color: baseColor.clone().multiplyScalar(1.35),
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });

      const outerRing = new THREE.Mesh(ringGeo, ringMat);
      outerRing.rotation.x = Math.PI / 2;
      outerRing.position.y = floorOffsetY;
      beaconRoot.add(outerRing);

      const innerRing = new THREE.Mesh(innerRingGeo, ringMat);
      innerRing.rotation.x = Math.PI / 2;
      innerRing.position.y = floorOffsetY + 0.04;
      beaconRoot.add(innerRing);

      // Ground/stage spotlight pedestal directly beneath the instrument section
      if (dropY < -0.1 && dropY > -10) {
        if (!pedestalGeo) {
          pedestalGeo = new THREE.CylinderGeometry(0.46, 0.54, 0.04, 24);
        }
        const pedestal = new THREE.Mesh(
          pedestalGeo,
          new THREE.MeshBasicMaterial({
            color: baseColor,
            transparent: true,
            opacity: 0.22,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        );
        pedestal.position.y = dropY + 0.03;
        beaconRoot.add(pedestal);
      }

      // Billboard architectural instrument sprite floating cleanly at musician height
      const spriteTex = this.spriteAtlas.getTexture(instrument, hex, shortLabel);
      const spriteMat = new THREE.SpriteMaterial({
        map: spriteTex,
        transparent: true,
        depthWrite: false,
        alphaTest: 0.04,
      });
      const sprite = new THREE.Sprite(spriteMat);
      sprite.name = `StageInstrumentSprite_${src.id}`;
      const baseSpriteScale =
        1.55 * stageWidthScale * (src.spriteScale ?? 1.0);
      sprite.scale.set(baseSpriteScale, baseSpriteScale, 1);
      sprite.position.y = 0.22;
      beaconRoot.add(sprite);

      this.stageBeaconGroup.add(beaconRoot);
      this.stageBeacons.push({
        group: beaconRoot,
        outerRing,
        innerRing,
        sprite,
        baseSpriteScale,
        baseY: src.position.y,
        phase: i * 0.95,
        weight: src.weight ?? 1,
      });
    }
  }

  pickSeatAtNdc(
    ndcX: number,
    ndcY: number,
    camera: THREE.Camera,
  ): string | null {
    if (!this.seatUpholsteryMesh || !this.venue) {
      return null;
    }
    this.ndcVec.set(ndcX, ndcY);
    this.raycaster.setFromCamera(this.ndcVec, camera);
    const targets: THREE.Object3D[] = [this.seatUpholsteryMesh];
    if (this.crowdMode !== 'empty') {
      if (this.audienceBodyMesh) targets.push(this.audienceBodyMesh);
      if (this.audienceHeadMesh) targets.push(this.audienceHeadMesh);
    }
    const hits = this.raycaster.intersectObjects(targets, false);
    const first = hits[0];
    if (!first || first.instanceId === undefined) {
      return null;
    }
    const seatIdx =
      first.object === this.audienceBodyMesh ||
      first.object === this.audienceHeadMesh
        ? this.audienceInstanceToSeatIndex[first.instanceId]
        : first.instanceId;
    if (seatIdx === undefined) {
      return null;
    }
    return this.venue.seats[seatIdx]?.id ?? null;
  }

  getSeatById(seatId: string): Seat | null {
    if (!this.venue) return null;
    const idx = this.seatIndexById.get(seatId);
    if (idx === undefined) return null;
    return this.venue.seats[idx] ?? null;
  }

  // ---------------------------------------------------------------------------
  // Per-Frame Animation Update
  // ---------------------------------------------------------------------------

  update(dtSec: number, elapsedSec: number): void {
    const dt = Math.min(0.05, Math.max(0.001, dtSec));

    // Smooth vertical acoustic canopy animation
    if (
      this.canopyGroup &&
      Math.abs(this.targetCanopyY - this.currentCanopyY) > 0.002
    ) {
      const alpha = 1 - Math.exp(-5.5 * dt);
      this.currentCanopyY += (this.targetCanopyY - this.currentCanopyY) * alpha;
      this.canopyGroup.position.y = this.currentCanopyY;
      this.updateCanopyCables();
    }

    // Smooth retractable roof leaf sliding animation
    if (
      this.roofLeftLeaf &&
      this.roofRightLeaf &&
      Math.abs(this.targetRoofOpenRatio - this.currentRoofOpenRatio) > 0.001
    ) {
      const alpha = 1 - Math.exp(-3.4 * dt);
      this.currentRoofOpenRatio +=
        (this.targetRoofOpenRatio - this.currentRoofOpenRatio) * alpha;
      this.applyRoofTransformImmediate();
    }

    // Smooth audio energy envelope for stage beacons & LED wall pulse
    const energyAlpha = 1 - Math.exp(-12 * dt);
    this.smoothedAudioEnergy +=
      (this.audioEnergy - this.smoothedAudioEnergy) * energyAlpha;

    for (const b of this.stageBeacons) {
      const hoverY = Math.sin(elapsedSec * 1.8 + b.phase) * 0.04;
      const pulse =
        1 +
        Math.sin(elapsedSec * 3.2 + b.phase) * 0.05 +
        this.smoothedAudioEnergy * 0.36 * b.weight;
      b.group.position.y = b.baseY + hoverY;
      b.outerRing.scale.setScalar(pulse);
      b.innerRing.scale.setScalar(0.92 + (pulse - 1) * 1.25);
      const spriteScale =
        b.baseSpriteScale * (1 + this.smoothedAudioEnergy * 0.12 * b.weight);
      b.sprite.scale.set(spriteScale, spriteScale, 1);
    }

    if (this.materials?.ledWall) {
      this.materials.ledWall.emissiveIntensity =
        1.05 + this.smoothedAudioEnergy * 0.75;
    }

    // Gentle hover animation on active selection/compare seat halos
    const haloPulse = 1 + Math.sin(elapsedSec * 4.2) * 0.08;
    if (this.selectedHalo?.visible) {
      this.selectedHalo.scale.setScalar(haloPulse);
    }
    if (this.compareAHalo?.visible) {
      this.compareAHalo.scale.setScalar(haloPulse);
    }
    if (this.compareBHalo?.visible) {
      this.compareBHalo.scale.setScalar(haloPulse);
    }
    if (this.searchHighlightGroup && this.searchHighlightGroup.children.length > 0) {
      const searchPulse = 1 + Math.sin(elapsedSec * 4.6) * 0.1;
      for (const child of this.searchHighlightGroup.children) {
        child.scale.setScalar(searchPulse);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Internal Colorization, Roof & Async GLB Helpers
  // ---------------------------------------------------------------------------

  private applyRoofTransformImmediate(): void {
    const slide = this.currentRoofOpenRatio * this.roofMaxSlideM;
    if (this.roofLeftLeaf) {
      this.roofLeftLeaf.position.x = -slide;
    }
    if (this.roofRightLeaf) {
      this.roofRightLeaf.position.x = slide;
    }
    if (this.skyLight && this.venue?.enclosureType === 'retractable-roof') {
      // Opening roof lets subtle cool twilight sky illumination enter the stadium bowl
      this.skyLight.intensity = 0.92 + this.currentRoofOpenRatio * 0.36;
    }
    if (
      this.sceneRef?.fog instanceof THREE.FogExp2 &&
      this.venue?.enclosureType === 'retractable-roof'
    ) {
      const closedColor = new THREE.Color(
        this.venue.architecture.palette.shellHex,
      ).multiplyScalar(0.6);
      const openSkyColor = new THREE.Color('#0a152b');
      this.sceneRef.fog.color
        .copy(closedColor)
        .lerp(openSkyColor, this.currentRoofOpenRatio);
    }
  }

  private applySoundSourceVisibility(): void {
    const isPa = this.soundSourceMode === 'pa-line-array';
    if (this.pianoSlot) {
      // Show the 3D Grand Piano in Solo mode or when an active track includes a piano stem,
      // keeping full symphonic Orchestra stages clear of conductor-podium collisions
      this.pianoSlot.visible =
        this.soundSourceMode === 'solo' || (!isPa && this.hasPianoBeacon);
    }
    if (this.paArraySlot) {
      this.paArraySlot.visible = isPa;
    }
  }

  private syncDefaultBeaconsFromStage(venue: VenueDefinition): void {
    if (this.soundSourceMode === 'orchestra') {
      this.applyStageSoundSources(buildSymphonicOrchestraBeacons(venue.stage));
      return;
    }

    const sourceList =
      this.soundSourceMode === 'pa-line-array'
        ? venue.stage.paSources
        : venue.stage.soloSources;

    this.applyStageSoundSources(
      sourceList.map((src, i) => ({
        id: src.id,
        label: src.label,
        position: src.position,
        weight: src.weight,
        colorHex: DEFAULT_BEACON_COLORS[i % DEFAULT_BEACON_COLORS.length],
        instrument:
          this.soundSourceMode === 'pa-line-array' ? 'speaker' : 'piano',
      })),
    );
  }

  private computeSeatColor(seat: Seat, out: THREE.Color): THREE.Color {
    if (!this.venue) {
      return out.set('#6c1f28');
    }

    // Priority highlights sit cleanly above any seat color mode
    if (seat.id === this.selectedSeatId) {
      return out.copy(COLOR_SELECTED);
    }
    if (seat.id === this.compareSeatAId) {
      return out.copy(COLOR_COMPARE_A);
    }
    if (seat.id === this.compareSeatBId) {
      return out.copy(COLOR_COMPARE_B);
    }
    if (this.highlightedSeatIds.has(seat.id)) {
      return out.copy(COLOR_SEARCH_MATCH);
    }

    if (
      this.seatColorMode === 'availability' &&
      this.ticketingMap &&
      this.ticketingMap.venueId === this.venue.id
    ) {
      const state = this.ticketingMap.seatStates[seat.id];
      const status: SeatAvailabilityStatus = state?.status ?? 'available';
      out.copy(AVAILABILITY_COLORS[status]);
    } else if (
      this.seatColorMode === 'acoustic-heatmap' &&
      this.acousticHeatmap &&
      this.acousticHeatmap.venueId === this.venue.id
    ) {
      const score = this.acousticHeatmap.seats[seat.id];
      if (!score) {
        out.set('#334155');
      } else {
        const norm = normalizeHeatmapMetric(
          score,
          this.acousticHeatmap,
          this.heatmapMetric,
        );
        sampleHeatmapRamp(norm, out);
      }
    } else {
      // Architectural velvet palette with organic deterministic per-row shading
      this.baseSeatColor.set(this.venue.architecture.palette.seatFabricHex);
      const rowHash = ((seat.instanceIndex * 2654435761) >>> 24) / 255;
      const shade = 1.12 + rowHash * 0.18;
      out.copy(this.baseSeatColor).multiplyScalar(shade);
    }

    if (seat.id === this.hoveredSeatId) {
      out.lerp(COLOR_HOVER_MIX, 0.52);
    }

    return out;
  }

  private computeSeatWoodColor(
    seat: Seat,
    upholsteryColor: THREE.Color,
    out: THREE.Color,
  ): THREE.Color {
    if (!this.venue) {
      return out.set('#8b5a34');
    }

    const isPriority =
      seat.id === this.selectedSeatId ||
      seat.id === this.compareSeatAId ||
      seat.id === this.compareSeatBId ||
      this.highlightedSeatIds.has(seat.id);

    const hasHeatmapOverlay =
      this.seatColorMode === 'acoustic-heatmap' &&
      this.acousticHeatmap !== null &&
      this.acousticHeatmap.venueId === this.venue.id;
    const hasAvailabilityOverlay =
      this.seatColorMode === 'availability' &&
      this.ticketingMap !== null &&
      this.ticketingMap.venueId === this.venue.id;

    // In availability/heatmap modes (or for selected/compare seats), tint the
    // visible chair backrest shell too so 3D seat states read crisply from behind!
    if (isPriority || hasHeatmapOverlay || hasAvailabilityOverlay) {
      return out.copy(upholsteryColor).multiplyScalar(0.88);
    }

    const isWarmHall = this.venue.enclosureType === 'enclosed-hall';
    this.baseWoodColor
      .set(this.venue.architecture.palette.woodAccentHex)
      .lerp(new THREE.Color('#7a4e2c'), isWarmHall ? 0.35 : 0.1);
    const rowHash = ((seat.instanceIndex * 2654435761) >>> 24) / 255;
    return out.copy(this.baseWoodColor).multiplyScalar(1.06 + rowHash * 0.14);
  }

  private recolorAllSeats(): void {
    if (!this.seatUpholsteryMesh || !this.venue) {
      return;
    }
    const seats = this.venue.seats;
    for (let i = 0; i < seats.length; i += 1) {
      const seat = seats[i];
      if (!seat) continue;
      this.computeSeatColor(seat, this.scratchColor);
      this.seatUpholsteryMesh.setColorAt(i, this.scratchColor);
      if (this.seatWoodMesh) {
        this.computeSeatWoodColor(seat, this.scratchColor, this.scratchWoodColor);
        this.seatWoodMesh.setColorAt(i, this.scratchWoodColor);
      }
    }
    if (this.seatUpholsteryMesh.instanceColor) {
      this.seatUpholsteryMesh.instanceColor.needsUpdate = true;
    }
    if (this.seatWoodMesh?.instanceColor) {
      this.seatWoodMesh.instanceColor.needsUpdate = true;
    }
  }

  private recolorSingleSeat(seatId: string | null): void {
    if (!seatId || !this.seatUpholsteryMesh || !this.venue) {
      return;
    }
    const idx = this.seatIndexById.get(seatId);
    if (idx === undefined) return;
    const seat = this.venue.seats[idx];
    if (!seat) return;
    this.computeSeatColor(seat, this.scratchColor);
    this.seatUpholsteryMesh.setColorAt(idx, this.scratchColor);
    if (this.seatUpholsteryMesh.instanceColor) {
      this.seatUpholsteryMesh.instanceColor.needsUpdate = true;
    }
    if (this.seatWoodMesh) {
      this.computeSeatWoodColor(seat, this.scratchColor, this.scratchWoodColor);
      this.seatWoodMesh.setColorAt(idx, this.scratchWoodColor);
      if (this.seatWoodMesh.instanceColor) {
        this.seatWoodMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  private loadGltfSafe(url: string): Promise<GLTF | null> {
    if (typeof fetch === 'undefined') {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      try {
        this.loader.load(
          url,
          (gltf) => resolve(gltf),
          undefined,
          () => resolve(null),
        );
      } catch {
        resolve(null);
      }
    });
  }

  private ensureSeatAssetLoaded(): Promise<SeatAssetGeometries | null> {
    if (this.disposed) {
      return Promise.resolve(null);
    }
    if (this.assetCache.seatGeometries) {
      return Promise.resolve(this.assetCache.seatGeometries);
    }
    if (!this.assetCache.seatPromise) {
      this.assetCache.seatPromise = this.loadGltfSafe(MODEL_URLS.seat).then(
        (gltf) => {
          if (!gltf) return null;
          if (this.disposed) {
            disposeObjectTree(gltf.scene);
            return null;
          }
          const extracted = extractSeatGeometriesFromGltf(gltf);
          if (extracted) {
            extracted.upholstery.userData.sharedAssetGeometry = true;
            extracted.woodShell.userData.sharedAssetGeometry = true;
            if (extracted.metalFrame) {
              extracted.metalFrame.userData.sharedAssetGeometry = true;
            }
            this.assetCache.seatGeometries = extracted;
          }
          return extracted;
        },
      );
    }
    return this.assetCache.seatPromise;
  }

  private ensurePianoAssetLoaded(): Promise<THREE.Group | null> {
    if (this.disposed) {
      return Promise.resolve(null);
    }
    if (this.assetCache.pianoTemplate) {
      return Promise.resolve(this.assetCache.pianoTemplate);
    }
    if (!this.assetCache.pianoPromise) {
      this.assetCache.pianoPromise = this.loadGltfSafe(MODEL_URLS.piano).then(
        (gltf) => {
          if (!gltf) return null;
          if (this.disposed) {
            disposeObjectTree(gltf.scene);
            return null;
          }
          this.markSharedAssetTree(gltf.scene);
          this.assetCache.pianoTemplate = gltf.scene;
          return gltf.scene;
        },
      );
    }
    return this.assetCache.pianoPromise;
  }

  private ensureLineArrayAssetLoaded(): Promise<THREE.Group | null> {
    if (this.disposed) {
      return Promise.resolve(null);
    }
    if (this.assetCache.lineArrayTemplate) {
      return Promise.resolve(this.assetCache.lineArrayTemplate);
    }
    if (!this.assetCache.lineArrayPromise) {
      this.assetCache.lineArrayPromise = this.loadGltfSafe(
        MODEL_URLS.lineArray,
      ).then((gltf) => {
        if (!gltf) return null;
        if (this.disposed) {
          disposeObjectTree(gltf.scene);
          return null;
        }
        this.markSharedAssetTree(gltf.scene);
        this.assetCache.lineArrayTemplate = gltf.scene;
        return gltf.scene;
      });
    }
    return this.assetCache.lineArrayPromise;
  }

  private loadExternalVenueModel(
    url: string,
    parent: THREE.Group,
    gen: number,
  ): void {
    void this.loadGltfSafe(url).then((gltf) => {
      if (!gltf || this.disposed || this.venueGeneration !== gen) {
        if (gltf) disposeObjectTree(gltf.scene);
        return;
      }
      const extGroup = new THREE.Group();
      extGroup.name = 'ExternalVenueModelOverride';
      gltf.scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
      extGroup.add(gltf.scene);
      this.externalModelGroup = extGroup;
      parent.add(extGroup);
    });
  }

  private markSharedAssetTree(root: THREE.Object3D): void {
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.userData.sharedAssetGeometry = true;
        obj.userData.sharedVenueMaterial = true;
        if (Array.isArray(obj.material)) {
          for (const m of obj.material) {
            m.userData.sharedVenueMaterial = true;
          }
        } else if (obj.material) {
          obj.material.userData.sharedVenueMaterial = true;
        }
      }
    });
  }

  private cloneTemplateWithShadows(template: THREE.Group): THREE.Group {
    const clone = template.clone(true);
    clone.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        obj.userData.sharedAssetGeometry = true;
        obj.userData.sharedVenueMaterial = true;
      }
    });
    return clone;
  }

  private clearGroupChildren(group: THREE.Group): void {
    while (group.children.length > 0) {
      const child = group.children[0];
      if (!child) break;
      group.remove(child);
      disposeObjectTree(child);
    }
  }

  private replaceGroupChildren(
    group: THREE.Group,
    replacement: THREE.Object3D,
  ): void {
    this.clearGroupChildren(group);
    group.add(replacement);
  }

  private clearStageBeacons(): void {
    if (this.stageBeaconGroup) {
      this.clearGroupChildren(this.stageBeaconGroup);
    }
    this.stageBeacons = [];
  }

  clearCurrentVenue(): void {
    this.disposeSeatInstancedMeshes();
    this.disposeAudienceInstancedMeshes();
    this.clearStageBeacons();

    if (this.venueRoot) {
      this.root.remove(this.venueRoot);
      disposeObjectTree(this.venueRoot);
      this.venueRoot = null;
    }

    if (this.materials) {
      this.materials.dispose();
      this.materials = null;
    }

    this.canopyGroup = null;
    this.canopyCables = [];
    this.roofLeftLeaf = null;
    this.roofRightLeaf = null;
    this.skyDomeMesh = null;
    this.skyLight = null;
    this.pianoSlot = null;
    this.paArraySlot = null;
    this.volumetricsGroup = null;
    this.externalModelGroup = null;
    this.stageBeaconGroup = null;
    this.seatGroup = null;
    this.selectedHalo = null;
    this.compareAHalo = null;
    this.compareBHalo = null;
    this.searchHighlightGroup = null;
    this.highlightedSeatIds.clear();
    this.povHiddenSeatId = null;
    this.venue = null;
    this.seatIndexById.clear();
  }

  dispose(): void {
    this.disposed = true;
    this.venueGeneration += 1;
    this.clearCurrentVenue();
    this.spriteAtlas.dispose();

    if (this.searchHaloGeo) {
      this.searchHaloGeo.dispose();
      this.searchHaloGeo = null;
    }
    if (this.searchHaloMat) {
      this.searchHaloMat.dispose();
      this.searchHaloMat = null;
    }

    this.assetCache.seatPromise = null;
    this.assetCache.pianoPromise = null;
    this.assetCache.lineArrayPromise = null;

    if (this.fallbackSeatGeos) {
      this.fallbackSeatGeos.upholstery.dispose();
      this.fallbackSeatGeos.woodShell.dispose();
      this.fallbackSeatGeos.metalFrame?.dispose();
      this.fallbackSeatGeos = null;
    }

    if (this.audienceGeos) {
      this.audienceGeos.body.dispose();
      this.audienceGeos.head.dispose();
      this.audienceGeos = null;
    }
    if (this.audienceBodyMat) {
      this.audienceBodyMat.dispose();
      this.audienceBodyMat = null;
    }
    if (this.audienceHeadMat) {
      this.audienceHeadMat.dispose();
      this.audienceHeadMat = null;
    }

    if (this.assetCache.seatGeometries) {
      this.assetCache.seatGeometries.upholstery.dispose();
      this.assetCache.seatGeometries.woodShell.dispose();
      this.assetCache.seatGeometries.metalFrame?.dispose();
      this.assetCache.seatGeometries = null;
    }

    const disposeAssetRoot = (root: THREE.Group | null): void => {
      if (!root) return;
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            for (const m of obj.material) m.dispose();
          } else {
            obj.material?.dispose();
          }
        }
      });
    };

    disposeAssetRoot(this.assetCache.pianoTemplate);
    disposeAssetRoot(this.assetCache.lineArrayTemplate);
    this.assetCache.pianoTemplate = null;
    this.assetCache.lineArrayTemplate = null;
    this.sceneRef = null;
    void this.skyDomeMesh;
    void this.externalModelGroup;
  }
}
