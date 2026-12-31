import type {
  BandValues,
  Seat,
  SoundSourceSpec,
  Vec3,
  VenueDefinition,
} from '../venues/types';
import {
  buildAcousticProxyMesh,
  intersectRayMesh,
  pointInTriangle,
} from './proxyGeometry';
import {
  OCTAVE_BANDS_HZ,
  SPEED_OF_SOUND_MPS,
  type AcousticArrival,
  type AcousticProxyMesh,
  type AcousticRayPath,
  type AcousticRuntimeConfig,
  type AcousticSurfaceRole,
  type EnergyDecayPoint,
  type SeatAcousticAnalysis,
  type SeatHeatmapScore,
  type SeatSimulationResult,
  type SlapBackRisk,
  type VenueAcousticHeatmap,
} from './types';

/** ISO 9613-1 air absorption in dB/m at 20°C, 50% RH for [125, 250, 500, 1k, 2k, 4k Hz]. */
const AIR_ABSORPTION_DB_PER_M: BandValues = [
  0.0004, 0.0012, 0.0028, 0.0052, 0.0108, 0.029,
];

/** Energy attenuation coefficient m (Np/m) for Sabine/Eyring air term: dB/m * ln(10)/10. */
const AIR_ATTEN_NP_PER_M: BandValues = [
  0.000092, 0.000276, 0.000645, 0.001197, 0.002487, 0.006678,
];

const DIFFRACTION_ATTENUATION: BandValues = [0.55, 0.45, 0.32, 0.22, 0.14, 0.08];

const BAND_COUNT = OCTAVE_BANDS_HZ.length;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function vecSub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function vecDot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function vecNorm(v: Vec3): { dir: Vec3; len: number } {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-9) {
    return { dir: { x: 0, y: 0, z: 1 }, len: 0 };
  }
  return {
    dir: { x: v.x / len, y: v.y / len, z: v.z / len },
    len,
  };
}

function airAttenuationBand(distM: number, bandIndex: number): number {
  const dbLoss = AIR_ABSORPTION_DB_PER_M[bandIndex]! * distM;
  return Math.pow(10, -dbLoss / 10);
}

function getActiveSources(
  venue: VenueDefinition,
  config: AcousticRuntimeConfig,
): readonly SoundSourceSpec[] {
  if (config.soundSourceMode === 'solo') return venue.stage.soloSources;
  if (config.soundSourceMode === 'pa-line-array') return venue.stage.paSources;
  return venue.stage.orchestraSources;
}

interface EffectiveMaterial {
  readonly absorption: BandValues;
  readonly scattering: number;
}

function computeEffectiveMaterials(
  venue: VenueDefinition,
  config: AcousticRuntimeConfig,
): Record<AcousticSurfaceRole, EffectiveMaterial> {
  const m = venue.surfaceMaterials;
  const bannerFactor = clamp(config.bannerAbsorption, 0, 1) * 0.45;
  const chamberOpen =
    venue.dimensions.reverbChamberVolumeM3 > 0
      ? clamp(config.chamberDoorOpenness, 0, 1)
      : 0;
  const roofOpen =
    venue.enclosureType === 'open-air-stadium'
      ? 1
      : clamp(config.roofOpenRatio, 0, 1);

  const wallAbs = OCTAVE_BANDS_HZ.map((_, b) => {
    const base = m.walls.absorption[b]!;
    const withBanners =
      base * (1 - bannerFactor) + m.banner.absorption[b]! * bannerFactor;
    // Open reverberation chambers couple walls into low-absorption reverberant volume
    const chamberFactor = chamberOpen * 0.22;
    return clamp(
      withBanners * (1 - chamberFactor) +
        m.reverbChamber.absorption[b]! * chamberFactor,
      0.02,
      0.99,
    );
  }) as unknown as BandValues;

  const ceilingAbs = OCTAVE_BANDS_HZ.map((_, b) =>
    clamp(
      m.ceiling.absorption[b]! * (1 - roofOpen) + 1.0 * roofOpen,
      0.02,
      1.0,
    ),
  ) as unknown as BandValues;

  return {
    stage: m.stage,
    walls: { absorption: wallAbs, scattering: m.walls.scattering },
    ceiling: { absorption: ceilingAbs, scattering: m.ceiling.scattering },
    floor: m.floor,
    balcony: m.balcony,
    canopy: m.canopy,
    reverbChamber: m.reverbChamber,
    banner: m.banner,
  };
}

/**
 * Computes physical 6-band reverberation time RT60 via Eyring-Sabine with
 * ISO air attenuation, coupled chamber volume, and open-sky energy escape.
 */
function computeVenueRt60ByBand(
  venue: VenueDefinition,
  config: AcousticRuntimeConfig,
  mesh: AcousticProxyMesh,
  materials: Record<AcousticSurfaceRole, EffectiveMaterial>,
): BandValues {
  const chamberOpen =
    venue.dimensions.reverbChamberVolumeM3 > 0
      ? clamp(config.chamberDoorOpenness, 0, 1)
      : 0;
  const roofOpen =
    venue.enclosureType === 'open-air-stadium'
      ? 1
      : clamp(config.roofOpenRatio, 0, 1);

  const effectiveVolumeM3 =
    venue.dimensions.hallVolumeM3 +
    venue.dimensions.reverbChamberVolumeM3 * chamberOpen * 1.45;

  const S = Math.max(1, mesh.eyringSurfaceAreaM2 ?? mesh.totalSurfaceAreaM2);
  const rt60: number[] = [];

  for (let b = 0; b < BAND_COUNT; b++) {
    let weightedAbs = 0;
    for (const tri of mesh.triangles) {
      weightedAbs +=
        tri.areaM2 * (tri.eyringWeight ?? 1) * materials[tri.role].absorption[b]!;
    }
    const alphaBar = clamp(weightedAbs / S, 0.02, 0.985);
    const eyringAbsArea = -S * Math.log(1 - alphaBar);
    const airTerm = 4 * AIR_ATTEN_NP_PER_M[b]! * effectiveVolumeM3;
    let t60 = (0.161 * effectiveVolumeM3) / Math.max(1, eyringAbsArea + airTerm);

    // Open-sky stadiums/retractable open roofs lose upward acoustic energy on first transit
    if (roofOpen > 0) {
      const outdoorFloor = 0.45 + 0.004 * Math.sqrt(venue.dimensions.hallVolumeM3);
      const outdoorCeiling = clamp(outdoorFloor, 0.55, 1.15);
      t60 = t60 * (1 - roofOpen) + Math.min(t60, outdoorCeiling) * roofOpen;
    }

    rt60.push(clamp(t60, 0.25, 4.2));
  }

  return rt60 as unknown as BandValues;
}

/**
 * Venue-agnostic default seated forward orientation: smoothly blends toward the
 * longitudinal ±Z axis for frontal rows (weighted by cos^2 of angle to Z so there
 * is zero discontinuity across z = focus.z in horseshoe or in-the-round bowls).
 */
export function computeSeatedListenerYaw(
  seat: Seat,
  venue: VenueDefinition,
): number {
  const focus = venue.stage.focusPoint;
  const dx = focus.x - seat.eyePosition.x;
  const dz = focus.z - seat.eyePosition.z;
  const horizSq = dx * dx + dz * dz;
  if (horizSq < 1e-6) return seat.facingYawRad;

  const axisYaw = dz < 0 ? Math.PI : 0;
  let delta = seat.facingYawRad - axisYaw;
  while (delta > Math.PI) delta -= 2 * Math.PI;
  while (delta < -Math.PI) delta += 2 * Math.PI;

  // Smooth cos^2 weight: 0.65 pull toward axis when straight ahead/behind, 0 at side flanks (dz = 0)
  const cos2ToAxis = (dz * dz) / horizSq;
  const axisPull = 0.65 * cos2ToAxis;
  return seat.facingYawRad - delta * axisPull;
}

function arrivalDirectionAngles(
  listenerEye: Vec3,
  incomingPoint: Vec3,
  listenerYawRad: number,
): { azimuthRad: number; elevationRad: number } {
  const toSource = vecSub(incomingPoint, listenerEye);
  const { dir, len } = vecNorm(toSource);
  if (len < 1e-6) return { azimuthRad: 0, elevationRad: 0 };

  // Listener forward & right vectors in right-handed Y-up space
  const fwdX = Math.sin(listenerYawRad);
  const fwdZ = Math.cos(listenerYawRad);
  const rightX = -Math.cos(listenerYawRad);
  const rightZ = Math.sin(listenerYawRad);

  const localFwd = dir.x * fwdX + dir.z * fwdZ;
  const localRight = dir.x * rightX + dir.z * rightZ;
  const azimuthRad = Math.atan2(localRight, localFwd);
  const elevationRad = Math.asin(clamp(dir.y, -1, 1));
  return { azimuthRad, elevationRad };
}

const HF_BEAM_WEIGHTS: BandValues = [0.15, 0.25, 0.45, 0.72, 1.0, 1.35];
const DIRECTIVITY_Q_CACHE = new Map<number, BandValues>();

function evalRawDirectivityBand(
  cosTheta: number,
  directivityExponent: number,
  bandIndex: number,
): number {
  const baseCardioid = Math.pow(
    clamp(0.5 + 0.5 * cosTheta, 0.14, 1.0),
    directivityExponent * 1.4,
  );
  const offAxis = clamp((1 - cosTheta) * 0.5, 0, 1);
  const hfPenalty = Math.pow(
    1 - 0.52 * offAxis,
    HF_BEAM_WEIGHTS[bandIndex]! * (0.6 + directivityExponent),
  );
  return baseCardioid * hfPenalty;
}

/**
 * Computes power-conserving spherical Directivity Factor Q_b = 4*PI / int D_b(Omega) dOmega
 * so directional transducers (PA line arrays, brass, soloists) concentrate energy on-axis
 * while radiating unit total power into the reverberant field.
 */
function getDirectivityQFactors(directivityExponent: number): BandValues {
  const key = Math.round(directivityExponent * 1000);
  const cached = DIRECTIVITY_Q_CACHE.get(key);
  if (cached) return cached;

  const steps = 32;
  const qVals: number[] = [];
  for (let b = 0; b < BAND_COUNT; b++) {
    let mean = 0;
    for (let i = 0; i < steps; i++) {
      // Midpoint quadrature over cos(theta) in [-1, 1] (dOmega / 4*PI = d(cosTheta) / 2)
      const cosT = -1 + ((i + 0.5) / steps) * 2;
      mean += evalRawDirectivityBand(cosT, directivityExponent, b) / steps;
    }
    qVals.push(clamp(1 / Math.max(0.05, mean), 1.0, 5.5));
  }
  const result = qVals as unknown as BandValues;
  DIRECTIVITY_Q_CACHE.set(key, result);
  return result;
}

function sourceDirectivityBands(
  source: SoundSourceSpec,
  rayDirFromSource: Vec3,
): BandValues {
  const cosTheta = clamp(vecDot(source.direction, rayDirFromSource), -1, 1);
  const qFactors = getDirectivityQFactors(source.directivityExponent);
  return OCTAVE_BANDS_HZ.map(
    (_, b) =>
      evalRawDirectivityBand(cosTheta, source.directivityExponent, b) *
      qFactors[b]!,
  ) as unknown as BandValues;
}

/**
 * Estimates fraction of upper hemisphere open above listenerEye without treating
 * tall outer walls as overhangs. Uses mirror-symmetric ±x ray pairs across a steep
 * overhead cone (elevation ~33°..80°) and counts only overhead balcony slabs or
 * elevated upper decks above listenerEye as obstructions.
 */
function measureOverheadVisibility(
  listenerEye: Vec3,
  mesh: AcousticProxyMesh,
): number {
  const pairs = 8;
  let openHits = 0;
  const totalSamples = pairs * 2;

  for (let i = 0; i < pairs; i++) {
    const phi = ((i + 0.5) / pairs) * Math.PI; // 0..PI in +x half-space
    // Overhead cone (~50°..85° elevation) so distant rear balconies behind open stalls are not miscounted as overhangs
    const sinElev = 0.77 + (i + 0.5) * (0.22 / pairs);
    const cosElev = Math.sqrt(Math.max(0, 1 - sinElev * sinElev));
    const baseDx = Math.sin(phi) * cosElev;
    const baseDz = Math.cos(phi) * cosElev;

    for (const signX of [-1, 1] as const) {
      const dir: Vec3 = {
        x: signX * baseDx,
        y: sinElev,
        z: baseDz,
      };
      const hit = intersectRayMesh(listenerEye, dir, 200, mesh);
      const isOverhangObstruction =
        hit !== null &&
        (hit.role === 'balcony' ||
          (hit.role === 'floor' && hit.point.y > listenerEye.y + 0.3));
      if (!isOverhangObstruction) {
        openHits += 1;
      }
    }
  }

  return openHits / totalSamples;
}

function sampleHemisphereDirection(
  normal: Vec3,
  u1: number,
  u2: number,
): Vec3 {
  // Cosine-weighted hemisphere around surface normal
  const r = Math.sqrt(clamp(u1, 0, 1));
  const theta = 2 * Math.PI * u2;
  const xLocal = r * Math.cos(theta);
  const yLocal = r * Math.sin(theta);
  const zLocal = Math.sqrt(Math.max(0, 1 - u1));

  // Build orthonormal basis (t, b, normal)
  const up: Vec3 =
    Math.abs(normal.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const tx = up.y * normal.z - up.z * normal.y;
  const ty = up.z * normal.x - up.x * normal.z;
  const tz = up.x * normal.y - up.y * normal.x;
  const tLen = Math.hypot(tx, ty, tz) || 1;
  const t = { x: tx / tLen, y: ty / tLen, z: tz / tLen };
  const b = {
    x: normal.y * t.z - normal.z * t.y,
    y: normal.z * t.x - normal.x * t.z,
    z: normal.x * t.y - normal.y * t.x,
  };

  return {
    x: t.x * xLocal + b.x * yLocal + normal.x * zLocal,
    y: t.y * xLocal + b.y * yLocal + normal.y * zLocal,
    z: t.z * xLocal + b.z * yLocal + normal.z * zLocal,
  };
}

function reflectDirection(dir: Vec3, normal: Vec3): Vec3 {
  const d = vecDot(dir, normal);
  return {
    x: dir.x - 2 * d * normal.x,
    y: dir.y - 2 * d * normal.y,
    z: dir.z - 2 * d * normal.z,
  };
}

function lerpDir(a: Vec3, b: Vec3, t: number): Vec3 {
  const raw = {
    x: a.x * (1 - t) + b.x * t,
    y: a.y * (1 - t) + b.y * t,
    z: a.z * (1 - t) + b.z * t,
  };
  return vecNorm(raw).dir;
}

export interface SimulateSeatOptions {
  readonly seed?: number;
  readonly rayCount?: number;
  readonly maxBounces?: number;
  readonly listenerYawRad?: number;
  readonly proxyMesh?: AcousticProxyMesh;
  /** Optional override sound sources (e.g. a single positioned musical stem). */
  readonly customSources?: readonly SoundSourceSpec[];
}

/**
 * Runs deterministic multi-band acoustic simulation (direct + 1st-order specular
 * image sources + multi-bounce NEE ray tracing + Eyring-coupled tail + ISO 3382-1
 * analysis) for any seat in any VenueDefinition.
 */
export function simulateSeatAcoustics(
  venue: VenueDefinition,
  seat: Seat,
  config: AcousticRuntimeConfig,
  options?: SimulateSeatOptions,
): SeatSimulationResult {
  const seed = options?.seed ?? 1337;
  const rayCount = Math.max(48, Math.min(2000, options?.rayCount ?? 360));
  const maxBounces = Math.max(2, Math.min(8, options?.maxBounces ?? 5));

  const mesh = options?.proxyMesh ?? buildAcousticProxyMesh(venue, config);
  const materials = computeEffectiveMaterials(venue, config);
  const rt60ByBandSec = computeVenueRt60ByBand(venue, config, mesh, materials);
  const sources =
    options?.customSources && options.customSources.length > 0
      ? options.customSources
      : getActiveSources(venue, config);
  const totalSourceWeight = Math.max(
    1e-6,
    sources.reduce((acc, s) => acc + s.weight, 0),
  );
  const listenerEye = seat.eyePosition;
  const listenerYawRad =
    options?.listenerYawRad ?? computeSeatedListenerYaw(seat, venue);

  const overheadVisibility = measureOverheadVisibility(listenerEye, mesh);
  const arrivals: AcousticArrival[] = [];

  let minDirectMs = Number.POSITIVE_INFINITY;
  let directEnergyMidSum = 0;
  let directOccludedCount = 0;
  const directDelayBySource = new Map<string, number>();

  // 1. Direct sound + 1st-order exact specular image sources per active source
  for (const src of sources) {
    const toListenerVec = vecSub(listenerEye, src.position);
    const { dir: toListenerDir, len: dist } = vecNorm(toListenerVec);
    const delayMs = (dist / SPEED_OF_SOUND_MPS) * 1000;
    directDelayBySource.set(src.id, delayMs);
    if (delayMs < minDirectMs) minDirectMs = delayMs;

    const hit = intersectRayMesh(src.position, toListenerDir, dist - 0.05, mesh);
    const occluded = hit !== null;
    if (occluded) directOccludedCount += 1;

    const directivity = sourceDirectivityBands(src, toListenerDir);
    // Point-source intensity in unit-power scaling: I_dir = 1 / (4*PI * r^2) matching Sabine 4/R
    const spreading = 1 / (4 * Math.PI * (dist * dist + 0.25));
    const bands = OCTAVE_BANDS_HZ.map((_, b) => {
      const air = airAttenuationBand(dist, b);
      const diff = occluded ? DIFFRACTION_ATTENUATION[b]! : 1.0;
      return src.weight * spreading * directivity[b]! * air * diff;
    }) as unknown as BandValues;

    directEnergyMidSum += (bands[2]! + bands[3]!) * 0.5;
    const angles = arrivalDirectionAngles(
      listenerEye,
      src.position,
      listenerYawRad,
    );

    arrivals.push({
      delayMs,
      bands,
      azimuthRad: angles.azimuthRad,
      elevationRad: angles.elevationRad,
      order: 0,
      isDirect: true,
      sourceId: src.id,
      surfaceRoles: [],
      points: [src.position, listenerEye],
    });

    // Exact 1st-order specular reflections across all proxy triangles (deduplicated per plane)
    const seenPlanes = new Set<string>();
    for (let ti = 0; ti < mesh.triangles.length; ti++) {
      const tri = mesh.triangles[ti]!;
      const planeTag = `${src.id}:${tri.planeKey}`;
      if (seenPlanes.has(planeTag)) continue;

      // Skip open-sky ceiling reflections if absorption ~ 1
      if (materials[tri.role].absorption[3]! >= 0.995) continue;

      const dSrc = vecDot(vecSub(src.position, tri.v0), tri.normal);
      const dLst = vecDot(vecSub(listenerEye, tri.v0), tri.normal);
      // Source and listener must be on the same side of the reflector plane
      if (dSrc * dLst <= 1e-4) continue;

      // Mirror source across triangle plane
      const img: Vec3 = {
        x: src.position.x - 2 * dSrc * tri.normal.x,
        y: src.position.y - 2 * dSrc * tri.normal.y,
        z: src.position.z - 2 * dSrc * tri.normal.z,
      };

      const imgToLst = vecSub(listenerEye, img);
      const denom = vecDot(imgToLst, tri.normal);
      if (Math.abs(denom) < 1e-7) continue;

      const tPlane = vecDot(vecSub(tri.v0, img), tri.normal) / denom;
      if (tPlane <= 1e-4 || tPlane >= 1 - 1e-4) continue;

      const reflPt: Vec3 = {
        x: img.x + imgToLst.x * tPlane,
        y: img.y + imgToLst.y * tPlane,
        z: img.z + imgToLst.z * tPlane,
      };

      if (!pointInTriangle(reflPt, tri)) continue;

      // Validate visibility on both legs
      const leg1 = vecNorm(vecSub(reflPt, src.position));
      const leg2 = vecNorm(vecSub(listenerEye, reflPt));
      if (leg1.len < 0.05 || leg2.len < 0.05) continue;

      const block1 = intersectRayMesh(
        src.position,
        leg1.dir,
        leg1.len - 0.04,
        mesh,
        ti,
      );
      if (block1) continue;
      const block2 = intersectRayMesh(
        reflPt,
        leg2.dir,
        leg2.len - 0.04,
        mesh,
        ti,
      );
      if (block2) continue;

      seenPlanes.add(planeTag);

      const totalDist = leg1.len + leg2.len;
      const reflDelayMs = (totalDist / SPEED_OF_SOUND_MPS) * 1000;
      const dirBands = sourceDirectivityBands(src, leg1.dir);
      const mat = materials[tri.role];
      const specularWeight = 0.85 * (1 - 0.35 * mat.scattering);
      const reflSpread = 1 / (4 * Math.PI * (totalDist * totalDist + 0.25));

      const reflBands = OCTAVE_BANDS_HZ.map((_, b) => {
        const reflCoeff = 1 - mat.absorption[b]!;
        const air = airAttenuationBand(totalDist, b);
        return src.weight * specularWeight * reflSpread * dirBands[b]! * reflCoeff * air;
      }) as unknown as BandValues;

      const reflAngles = arrivalDirectionAngles(
        listenerEye,
        reflPt,
        listenerYawRad,
      );

      arrivals.push({
        delayMs: reflDelayMs,
        bands: reflBands,
        azimuthRad: reflAngles.azimuthRad,
        elevationRad: reflAngles.elevationRad,
        order: 1,
        isDirect: false,
        isSpecularImage: true,
        sourceId: src.id,
        surfaceRoles: [tri.role],
        points: [src.position, reflPt, listenerEye],
      });
    }
  }

  // 2. Seeded stochastic multi-bounce ray tracing with Next-Event Estimation (NEE)
  const rand = createMulberry32(seed ^ (seat.instanceIndex * 2654435761));
  const raysPerSource = Math.max(16, Math.round(rayCount / sources.length));
  let tracedRays = 0;

  for (const src of sources) {
    for (let r = 0; r < raysPerSource; r++) {
      tracedRays += 1;

      // Stratified Fibonacci sphere direction with tiny seeded jitter
      const z = 1 - (2 * (r + rand())) / raysPerSource;
      const radius = Math.sqrt(Math.max(0, 1 - z * z));
      const phi = (r + rand() * 0.25) * 2.399963229728653;
      let dir: Vec3 = {
        x: Math.cos(phi) * radius,
        y: z,
        z: Math.sin(phi) * radius,
      };
      let origin = src.position;
      let pathDist = 0;
      let skipTri = -1;

      const dirInit = sourceDirectivityBands(src, dir);
      const energy = new Float64Array(BAND_COUNT);
      for (let b = 0; b < BAND_COUNT; b++) {
        energy[b] = (src.weight * dirInit[b]!) / raysPerSource;
      }

      const pathPoints: Vec3[] = [src.position];
      const pathRoles: AcousticSurfaceRole[] = [];

      for (let bounce = 1; bounce <= maxBounces; bounce++) {
        const hit = intersectRayMesh(origin, dir, 250, mesh, skipTri);
        if (!hit) break;

        pathDist += hit.t;
        const mat = materials[hit.role];
        let bandSum = 0;
        for (let b = 0; b < BAND_COUNT; b++) {
          const survive = (1 - mat.absorption[b]!) * airAttenuationBand(hit.t, b);
          energy[b] = energy[b]! * survive;
          bandSum += energy[b]!;
        }
        if (bandSum < 1e-8) break;

        pathPoints.push(hit.point);
        pathRoles.push(hit.role);

        // Next-Event Estimation: Lambertian diffuse bounce contribution (1/PI normalized;
        // 1st-order specular energy is already captured by image sources, so bounce 1 contributes diffuse scatter only)
        const toLst = vecNorm(vecSub(listenerEye, hit.point));
        const cosOut = vecDot(hit.normal, toLst.dir);
        if (cosOut > 0.02 && toLst.len > 0.15) {
          const occluded = intersectRayMesh(
            hit.point,
            toLst.dir,
            toLst.len - 0.04,
            mesh,
            hit.triIndex,
          );
          if (!occluded) {
            const totalDist = pathDist + toLst.len;
            const delayMs = (totalDist / SPEED_OF_SOUND_MPS) * 1000;
            const brdfWeight =
              bounce === 1
                ? (mat.scattering * 0.65) / Math.PI
                : (0.25 + 0.75 * mat.scattering) / Math.PI;
            const neeFactor =
              (cosOut * brdfWeight) / (toLst.len * toLst.len + 2.5);
            const arrBands = OCTAVE_BANDS_HZ.map(
              (_, b) => energy[b]! * neeFactor * airAttenuationBand(toLst.len, b),
            ) as unknown as BandValues;

            const angles = arrivalDirectionAngles(
              listenerEye,
              hit.point,
              listenerYawRad,
            );

            arrivals.push({
              delayMs,
              bands: arrBands,
              azimuthRad: angles.azimuthRad,
              elevationRad: angles.elevationRad,
              order: bounce,
              isDirect: false,
              sourceId: src.id,
              surfaceRoles: [...pathRoles],
              points: [...pathPoints, listenerEye],
            });
          }
        }

        // Next bounce direction blends specular reflection and cosine-weighted diffuse scatter
        const specDir = reflectDirection(dir, hit.normal);
        const diffDir = sampleHemisphereDirection(hit.normal, rand(), rand());
        dir = lerpDir(specDir, diffDir, mat.scattering);
        origin = hit.point;
        skipTri = hit.triIndex;
      }
    }
  }

  // 3. Build 6-band 1ms echogram + smooth diffuse Eyring-coupled late tail
  const directArrivalMs = Number.isFinite(minDirectMs) ? minDirectMs : 10;
  const maxRt60 = Math.max(...rt60ByBandSec);
  const tailDurationMs = Math.min(
    3600,
    Math.max(700, Math.round(directArrivalMs + maxRt60 * 1150)),
  );
  const binCount = tailDurationMs + 1;

  // Diffuse late tail starts around the hall mixing time and decays with exact 6-band RT60
  const roofOpen =
    venue.enclosureType === 'open-air-stadium'
      ? 1
      : clamp(config.roofOpenRatio, 0, 1);
  const mixingDelayMs = clamp(
    Math.sqrt(venue.dimensions.hallVolumeM3) * 0.38,
    24,
    95,
  );
  const tailStartMs = directArrivalMs + mixingDelayMs;
  const crossfadeMs = 30;

  // Apply complementary fade-out to stochastic NEE arrivals past tailStartMs so early NEE
  // and the statistical late tail crossfade smoothly without double-counting energy.
  const effectiveArrivals: AcousticArrival[] = [];
  for (const arr of arrivals) {
    if (!arr.isDirect && !arr.isSpecularImage && arr.delayMs > tailStartMs) {
      if (arr.delayMs >= tailStartMs + crossfadeMs) {
        continue;
      }
      const w = 1 - (arr.delayMs - tailStartMs) / crossfadeMs;
      const fadedBands = arr.bands.map((v) => v * w) as unknown as BandValues;
      effectiveArrivals.push({ ...arr, bands: fadedBands });
    } else {
      effectiveArrivals.push(arr);
    }
  }

  const bandEchogram: Float64Array[] = OCTAVE_BANDS_HZ.map(
    () => new Float64Array(binCount),
  );

  let earlyLateralMid = 0;
  let earlyTotalMid = 0;

  for (const arr of effectiveArrivals) {
    const bin = Math.round(arr.delayMs);
    if (bin < 0 || bin >= binCount) continue;
    for (let b = 0; b < BAND_COUNT; b++) {
      bandEchogram[b]![bin] = bandEchogram[b]![bin]! + arr.bands[b]!;
    }
    const mid = (arr.bands[2]! + arr.bands[3]!) * 0.5;
    const relMs = arr.delayMs - directArrivalMs;
    if (relMs >= 0 && relMs <= 80) {
      earlyTotalMid += mid;
      if (!arr.isDirect && relMs >= 5) {
        // ISO 3382-1 3D figure-of-8 lateral weighting: (cos(elev) * sin(azimuth))^2
        const lateralProj = Math.cos(arr.elevationRad) * Math.sin(arr.azimuthRad);
        earlyLateralMid += mid * lateralProj * lateralProj;
      }
    }
  }

  // Under-balcony overhang physically shadows upper-hall diffuse tail (higher frequencies more strongly)
  const overhangBandFactor: BandValues = [
    0.58 + 0.42 * overheadVisibility,
    0.52 + 0.48 * overheadVisibility,
    0.44 + 0.56 * overheadVisibility,
    0.36 + 0.64 * overheadVisibility,
    0.26 + 0.74 * overheadVisibility,
    0.16 + 0.84 * overheadVisibility,
  ];

  // Statistical reverberant energy remaining past t_mix: exact Sabine (4 / R_room)
  // decayed by exp(-13.8155 * t_mix / RT60) and attenuated by open-sky escape & overhang shadowing
  const S = Math.max(1, mesh.eyringSurfaceAreaM2 ?? mesh.totalSurfaceAreaM2);
  const tailBandEnergyArr: number[] = [];
  const mixingDelaySec = mixingDelayMs / 1000;

  for (let b = 0; b < BAND_COUNT; b++) {
    let weightedAbs = 0;
    for (const tri of mesh.triangles) {
      weightedAbs +=
        tri.areaM2 * (tri.eyringWeight ?? 1) * materials[tri.role].absorption[b]!;
    }
    const alphaBar = clamp(weightedAbs / S, 0.03, 0.98);
    const roomConstant = (S * alphaBar) / (1 - alphaBar);
    const openSkyDamp = 1 - 0.82 * roofOpen;
    const lateRemainFrac = Math.exp(
      (-13.815510557964274 * mixingDelaySec) / Math.max(0.15, rt60ByBandSec[b]!),
    );
    const baseTailTotal =
      ((4.0 * lateRemainFrac * openSkyDamp * totalSourceWeight) /
        Math.max(20, roomConstant)) *
      overhangBandFactor[b]! *
      airAttenuationBand(seat.sightline.distanceToStageM * 1.4, b);

    tailBandEnergyArr.push(baseTailTotal);

    const tauSec = rt60ByBandSec[b]! / 13.815510557964274; // ln(1e6)
    const decayPerMs = Math.exp(-0.001 / Math.max(0.02, tauSec));
    const startBin = Math.min(binCount - 1, Math.round(tailStartMs));
    const fadeBins = crossfadeMs;

    // Normalize discrete sum (including complementary fade-in ramp) to exact baseTailTotal
    let shapeSum = 0;
    let envUnit = 1;
    for (let t = startBin; t < binCount; t++) {
      const ramp = t - startBin < fadeBins ? (t - startBin + 1) / fadeBins : 1;
      shapeSum += envUnit * ramp;
      envUnit *= decayPerMs;
    }
    let e = baseTailTotal / Math.max(1e-9, shapeSum);

    for (let t = startBin; t < binCount; t++) {
      const ramp = t - startBin < fadeBins ? (t - startBin + 1) / fadeBins : 1;
      bandEchogram[b]![t] = bandEchogram[b]![t]! + e * ramp;
      e *= decayPerMs;
    }
  }

  const tailBandEnergy = tailBandEnergyArr as unknown as BandValues;

  // 4. ISO 3382-1 Metrics & Schroeder Backward Integration (500 Hz + 1 kHz mid-band)
  const midEchogram = new Float64Array(binCount);
  const totalBandEnergy = new Float64Array(BAND_COUNT);
  for (let b = 0; b < BAND_COUNT; b++) {
    let sum = 0;
    const arr = bandEchogram[b]!;
    for (let t = 0; t < binCount; t++) sum += arr[t]!;
    totalBandEnergy[b] = Math.max(1e-12, sum);
  }
  for (let t = 0; t < binCount; t++) {
    midEchogram[t] = (bandEchogram[2]![t]! + bandEchogram[3]![t]!) * 0.5;
  }

  const directBin = Math.max(0, Math.min(binCount - 1, Math.round(directArrivalMs)));
  const bin50 = Math.min(binCount - 1, directBin + 50);
  const bin80 = Math.min(binCount - 1, directBin + 80);

  let eEarly50 = 0;
  let eEarly80 = 0;
  let eLate80 = 0;
  let eTotalMid = 0;
  for (let t = directBin; t < binCount; t++) {
    const v = midEchogram[t]!;
    eTotalMid += v;
    if (t <= bin50) eEarly50 += v;
    if (t <= bin80) eEarly80 += v;
    else eLate80 += v;
  }

  const c80Db =
    10 * Math.log10(Math.max(1e-12, eEarly80) / Math.max(1e-12, eLate80));
  const d50Pct = clamp((eEarly50 / Math.max(1e-12, eTotalMid)) * 100, 0, 100);
  const reverberantMid = Math.max(1e-12, eTotalMid - directEnergyMidSum);
  const drrDb = 10 * Math.log10(Math.max(1e-12, directEnergyMidSum) / reverberantMid);

  // Schroeder backward integration from directBin onward
  const edc = new Float64Array(binCount);
  let running = 0;
  for (let t = binCount - 1; t >= directBin; t--) {
    running += midEchogram[t]!;
    edc[t] = running;
  }
  const edc0 = Math.max(1e-12, edc[directBin]!);

  // Early Decay Time (0 dB -> -10 dB extrapolated x6, sub-millisecond interpolated)
  let tMinus10Ms = (rt60ByBandSec[2]! + rt60ByBandSec[3]!) * 0.5 * (1000 / 6);
  let prevDb = 0;
  for (let t = directBin; t < binCount; t++) {
    const db = 10 * Math.log10(Math.max(1e-12, edc[t]!) / edc0);
    if (db <= -10) {
      if (t > directBin && prevDb > -10) {
        const frac = (-10 - prevDb) / Math.min(-1e-6, db - prevDb);
        tMinus10Ms = Math.max(20, t - 1 - directBin + clamp(frac, 0, 1));
      } else {
        tMinus10Ms = Math.max(20, t - directBin);
      }
      break;
    }
    prevDb = db;
  }
  const edtSec = clamp((tMinus10Ms * 6) / 1000, 0.2, 4.5);

  // Sample clean EDC curve (32 evenly spaced points for UI graphing)
  const edcPoints: EnergyDecayPoint[] = [];
  const curveSpanMs = Math.min(binCount - 1 - directBin, Math.round(maxRt60 * 1000));
  const numSamples = 32;
  for (let i = 0; i < numSamples; i++) {
    const relMs = Math.round((i / (numSamples - 1)) * Math.max(100, curveSpanMs));
    const idx = Math.min(binCount - 1, directBin + relMs);
    const db = clamp(
      10 * Math.log10(Math.max(1e-12, edc[idx]!) / edc0),
      -60,
      0,
    );
    edcPoints.push({ timeMs: relMs, db: Math.round(db * 10) / 10 });
  }

  // Initial Time Delay Gap (ITDG): earliest architectural reflection (canopy/walls/ceiling/balcony)
  // measured per-source beyond 5ms Haas direct-sound fusion window
  const architecturalRoles = new Set<AcousticSurfaceRole>([
    'canopy',
    'walls',
    'ceiling',
    'balcony',
  ]);
  const directThreshold = directEnergyMidSum * 0.015;
  let itdgMs = 45;
  const sortedArchReflections = arrivals
    .filter((a) => {
      if (a.isDirect) return false;
      const srcDirect = directDelayBySource.get(a.sourceId) ?? directArrivalMs;
      const rel = a.delayMs - srcDirect;
      if (rel < 5.0) return false;
      return a.surfaceRoles.some((r) => architecturalRoles.has(r));
    })
    .map((a) => ({
      arrival: a,
      relMs: a.delayMs - (directDelayBySource.get(a.sourceId) ?? directArrivalMs),
    }))
    .sort((a, b) => a.relMs - b.relMs);

  for (const item of sortedArchReflections) {
    const mid = (item.arrival.bands[2]! + item.arrival.bands[3]!) * 0.5;
    if (item.arrival.isSpecularImage || mid >= directThreshold) {
      itdgMs = item.relMs;
      break;
    }
  }

  const sortedNonDirect = effectiveArrivals
    .filter((a) => !a.isDirect && a.delayMs > directArrivalMs + 1.5)
    .sort((a, b) => a.delayMs - b.delayMs);

  const lf80 = clamp(earlyLateralMid / Math.max(1e-12, earlyTotalMid), 0, 1);
  const rt60MidSec = (rt60ByBandSec[2]! + rt60ByBandSec[3]!) * 0.5;
  const bassRatio =
    (rt60ByBandSec[0]! + rt60ByBandSec[1]!) /
    Math.max(0.1, rt60ByBandSec[2]! + rt60ByBandSec[3]!);

  // Relative 6-band frequency response normalized to 1 kHz (band 3) + overall presence shift
  const refMid = Math.max(1e-12, totalBandEnergy[3]!);
  const frequencyResponseDb = OCTAVE_BANDS_HZ.map((_, b) => {
    const db = 10 * Math.log10(totalBandEnergy[b]! / refMid);
    return Math.round(clamp(db, -18, 12) * 100) / 100;
  }) as unknown as BandValues;

  // Slap-back echo risk: check isolated high-energy late specular/early reflections > 65ms after direct
  let maxLateSpikeRatio = 0;
  for (const a of sortedNonDirect) {
    if (a.delayMs - directArrivalMs < 65) continue;
    const mid = (a.bands[2]! + a.bands[3]!) * 0.5;
    const ratio = mid / Math.max(1e-12, directEnergyMidSum);
    if (ratio > maxLateSpikeRatio) maxLateSpikeRatio = ratio;
  }
  const slapBackRisk: SlapBackRisk =
    maxLateSpikeRatio > 0.14
      ? 'high'
      : maxLateSpikeRatio > 0.06
        ? 'moderate'
        : 'low';

  // Balanced musical acoustic score (0..100)
  const idealC80 = config.soundSourceMode === 'pa-line-array' ? 4.0 : 0.5;
  const clarityScore = clamp(100 - Math.abs(c80Db - idealC80) * 10, 20, 100);
  const intimacyScore = clamp(100 - Math.max(0, itdgMs - 22) * 1.8, 25, 100);
  const envelopmentScore = clamp(100 - Math.abs(lf80 - 0.24) * 200, 30, 100);
  const balanceScore = clamp(
    100 - Math.abs(frequencyResponseDb[5]!) * 4.5 - (directOccludedCount > 0 ? 18 : 0),
    20,
    100,
  );
  const overallScore = Math.round(
    clamp(
      clarityScore * 0.34 +
        intimacyScore * 0.24 +
        envelopmentScore * 0.22 +
        balanceScore * 0.2,
      0,
      100,
    ),
  );

  const characterSummary = buildCharacterSummary({
    c80Db,
    drrDb,
    itdgMs,
    lf80,
    overheadVisibility,
    directOccluded: directOccludedCount === sources.length,
    trebleDb: frequencyResponseDb[5]!,
    slapBackRisk,
  });

  // Top 36 strongest visual rays (direct + prominent 1st/2nd-order reflections) for 3D overlay
  const visualRays: AcousticRayPath[] = [...effectiveArrivals]
    .sort((a, b) => {
      if (a.isDirect !== b.isDirect) return a.isDirect ? -1 : 1;
      const ea = a.bands[2]! + a.bands[3]!;
      const eb = b.bands[2]! + b.bands[3]!;
      return eb - ea;
    })
    .slice(0, 36)
    .map((a) => ({
      points: a.points,
      delayMs: Math.round(a.delayMs * 10) / 10,
      energy: (a.bands[2]! + a.bands[3]!) * 0.5,
      order: a.order,
      surfaceRoles: a.surfaceRoles,
      sourceId: a.sourceId,
      azimuthRad: a.azimuthRad,
      elevationRad: a.elevationRad,
      isDirect: a.isDirect,
    }));

  const analysis: SeatAcousticAnalysis = {
    seatId: seat.id,
    venueId: venue.id,
    directArrivalMs: Math.round(directArrivalMs * 100) / 100,
    directGain: Math.sqrt(Math.max(0, directEnergyMidSum)),
    directSoundOccluded: directOccludedCount === sources.length,
    overheadVisibility: Math.round(overheadVisibility * 100) / 100,
    rt60ByBandSec: rt60ByBandSec.map(
      (v) => Math.round(v * 100) / 100,
    ) as unknown as BandValues,
    rt60MidSec: Math.round(rt60MidSec * 100) / 100,
    edtSec: Math.round(edtSec * 100) / 100,
    c80Db: Math.round(c80Db * 100) / 100,
    d50Pct: Math.round(d50Pct * 10) / 10,
    drrDb: Math.round(drrDb * 100) / 100,
    itdgMs: Math.round(itdgMs * 10) / 10,
    lf80: Math.round(lf80 * 1000) / 1000,
    bassRatio: Math.round(bassRatio * 100) / 100,
    frequencyResponseDb,
    energyDecayCurveDb: edcPoints,
    slapBackRisk,
    overallScore,
    characterSummary,
    visualRays,
    stats: {
      tracedRays,
      proxyTriangles: mesh.triangles.length,
      arrivalCount: effectiveArrivals.length,
    },
  };

  const referenceEnergy10m = totalSourceWeight / (4 * Math.PI * 100);

  return {
    seatId: seat.id,
    venueId: venue.id,
    config,
    arrivals: effectiveArrivals,
    analysis,
    tailStartMs,
    tailBandEnergy,
    referenceEnergy10m,
  };
}

function buildCharacterSummary(p: {
  c80Db: number;
  drrDb: number;
  itdgMs: number;
  lf80: number;
  overheadVisibility: number;
  directOccluded: boolean;
  trebleDb: number;
  slapBackRisk: SlapBackRisk;
}): string {
  const parts: string[] = [];

  if (p.directOccluded) {
    parts.push('Obstructed direct path with diffracted upper frequencies');
  } else if (p.drrDb >= 1.0) {
    parts.push('Immediate, crisp direct presence');
  } else if (p.c80Db >= -1.0) {
    parts.push('Well-balanced direct clarity and blended hall resonance');
  } else {
    parts.push('Lush, highly reverberant orchestral bloom');
  }

  if (p.overheadVisibility < 0.45) {
    parts.push('under-balcony overhang softens overhead reverberation and top-end air');
  } else if (p.itdgMs < 24) {
    parts.push('intimate early reflections from canopy/walls');
  } else if (p.lf80 >= 0.2) {
    parts.push('strong lateral envelopment');
  }

  if (p.trebleDb < -4.5) {
    parts.push('warmer rolled-off treble');
  }
  if (p.slapBackRisk === 'high') {
    parts.push('noticeable late wall echo risk');
  }

  return `${parts.join('; ')}.`;
}

/**
 * Fast analytical + geometric sweep across every seat in ANY VenueDefinition
 * for painting 2D/3D acoustic heatmaps without stalling the UI thread.
 */
export function computeVenueAcousticHeatmap(
  venue: VenueDefinition,
  config: AcousticRuntimeConfig,
): VenueAcousticHeatmap {
  const mesh = buildAcousticProxyMesh(venue, config);
  const materials = computeEffectiveMaterials(venue, config);
  const rt60ByBand = computeVenueRt60ByBand(venue, config, mesh, materials);
  const rt60MidSec =
    Math.round(((rt60ByBand[2]! + rt60ByBand[3]!) * 0.5) * 100) / 100;
  const bassRatio =
    (rt60ByBand[0]! + rt60ByBand[1]!) /
    Math.max(0.1, rt60ByBand[2]! + rt60ByBand[3]!);

  const sources = getActiveSources(venue, config);
  const S = Math.max(1, mesh.eyringSurfaceAreaM2 ?? mesh.totalSurfaceAreaM2);
  let midAbs = 0;
  for (const tri of mesh.triangles) {
    midAbs +=
      tri.areaM2 *
      (tri.eyringWeight ?? 1) *
      (materials[tri.role].absorption[2]! + materials[tri.role].absorption[3]!) *
      0.5;
  }
  const alphaBar = clamp(midAbs / S, 0.03, 0.98);
  const roomConstant = (S * alphaBar) / (1 - alphaBar);
  const roofOpen =
    venue.enclosureType === 'open-air-stadium'
      ? 1
      : clamp(config.roofOpenRatio, 0, 1);

  const seats: Record<string, SeatHeatmapScore> = {};
  if (venue.seats.length === 0) {
    return { venueId: venue.id, seats, minScore: 0, maxScore: 0 };
  }
  let minScore = 100;
  let maxScore = 0;

  const audienceDepthM = Math.max(
    12,
    Math.abs(venue.dimensions.maxZM - venue.stage.frontEdgeZ),
  );
  const idealDist = Math.min(audienceDepthM * 0.52, 22);

  const totalHeatmapWeight = Math.max(
    1e-6,
    sources.reduce((acc, s) => acc + s.weight, 0),
  );

  for (const seat of venue.seats) {
    let directMid = 0;
    for (const src of sources) {
      const { dir, len } = vecNorm(vecSub(seat.eyePosition, src.position));
      const directivity = sourceDirectivityBands(src, dir);
      const air = airAttenuationBand(len, 3);
      directMid +=
        (src.weight * ((directivity[2]! + directivity[3]!) * 0.5) * air) /
        (4 * Math.PI * (len * len + 0.25));
    }

    const overhangShadow = seat.sightline.underOverhang ? 0.55 : 1.0;
    const revEnergy =
      ((4.0 * (1 - 0.82 * roofOpen) * totalHeatmapWeight) /
        Math.max(20, roomConstant)) *
      overhangShadow;

    const drrDb =
      10 * Math.log10(Math.max(1e-12, directMid) / Math.max(1e-12, revEnergy));
    const earlyFraction = clamp(
      1 - Math.exp(-0.08 / Math.max(0.05, rt60MidSec / 13.8155)),
      0.08,
      0.92,
    );
    const earlyEnergy = directMid + revEnergy * earlyFraction * 0.85;
    const lateEnergy = Math.max(1e-12, revEnergy * (1 - earlyFraction * 0.85));
    const c80Db = 10 * Math.log10(earlyEnergy / lateEnergy);

    const idealC80 = config.soundSourceMode === 'pa-line-array' ? 4.0 : 0.5;
    const clarityTerm = clamp(100 - Math.abs(c80Db - idealC80) * 11, 20, 100);
    const anglePenalty = Math.max(0, seat.sightline.horizontalAngleDeg - 35) * 0.45;
    const overhangPenalty = seat.sightline.underOverhang ? 10 : 0;
    const distBalance = clamp(
      100 - Math.abs(seat.sightline.distanceToStageM - idealDist) * 1.4,
      35,
      100,
    );

    const overallScore = Math.round(
      clamp(
        clarityTerm * 0.55 + distBalance * 0.45 - anglePenalty - overhangPenalty,
        0,
        100,
      ),
    );
    if (overallScore < minScore) minScore = overallScore;
    if (overallScore > maxScore) maxScore = overallScore;

    seats[seat.id] = {
      seatId: seat.id,
      c80Db: Math.round(c80Db * 100) / 100,
      drrDb: Math.round(drrDb * 100) / 100,
      rt60MidSec,
      warmth: Math.round(bassRatio * 100) / 100,
      overallScore,
    };
  }

  return {
    venueId: venue.id,
    seats,
    minScore,
    maxScore,
  };
}
