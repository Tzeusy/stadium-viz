import type {
  BalconySpec,
  Vec2,
  Vec3,
  VenueDimensions,
} from './types';

export const SEATED_EYE_OFFSET_M = 1.18;

export function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const value of Object.values(obj as Record<string, unknown>)) {
      deepFreeze(value);
    }
  }
  return obj;
}

export function normalizeVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len === 0) {
    throw new RangeError('Cannot normalize zero-length direction vector.');
  }
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

export function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function padSeatNumber(num: number): string {
  return num < 10 ? `0${num}` : `${num}`;
}

export function toNormalizedMap2D(
  dimensions: VenueDimensions,
  x: number,
  z: number,
): Vec2 {
  const nx = (x + dimensions.widthM / 2) / dimensions.widthM;
  const ny = (z - dimensions.minZM) / (dimensions.maxZM - dimensions.minZM);
  return { x: round3(nx), y: round3(ny) };
}

/**
 * Evaluates the world Z coordinate of a balcony's front lip at horizontal position `x`,
 * accounting for optional parabolic horseshoe/fan curvature (`frontCurveDepthM > 0`).
 * Shared identically by venue seat builders, `proxyGeometry.ts`, and `VenueSceneBuilder.ts`.
 */
export function balconyFrontZAtX(
  balcony: BalconySpec,
  x: number,
  venueHalfW: number,
): number {
  const curveDepth = balcony.frontCurveDepthM ?? 0;
  if (curveDepth <= 0.001) return balcony.frontZ;
  const outerX = Math.max(0.5, Math.min(venueHalfW, balcony.sideOuterX));
  const u = Math.min(1, Math.abs(x) / outerX);
  return balcony.frontZ - curveDepth * u * u;
}

export function computeBalconyDeckY(
  balcony: BalconySpec,
  z: number,
  x = 0,
  venueHalfW = balcony.sideOuterX,
): number {
  const frontZ = balconyFrontZAtX(balcony, x, venueHalfW);
  const span = Math.max(0.001, balcony.rearZ - frontZ);
  const t = Math.min(1, Math.max(0, (z - frontZ) / span));
  return balcony.frontY + t * (balcony.rearY - balcony.frontY);
}

/**
 * Evaluates the exact linearly sloped floor elevation of a side gallery / wing-box
 * balcony deck at horizontal distance `absX` from hall centerline, matching both
 * `proxyGeometry.ts` and `VenueSceneBuilder.ts`'s sloped extruded side wedge.
 */
export function computeSideGalleryDeckY(
  balcony: BalconySpec,
  absX: number,
): number {
  const span = Math.max(0.001, balcony.sideOuterX - balcony.sideInnerX);
  const t = Math.min(1, Math.max(0, (absX - balcony.sideInnerX) / span));
  return balcony.sideFrontY + t * (balcony.sideRearY - balcony.sideFrontY);
}

/**
 * Computes exact overhang & soffit clearance matching `buildAcousticProxyMesh`
 * across one or more candidate upper balconies (supporting curved rear balconies
 * and optional side-gallery wings).
 */
export function checkOverhangAgainstBalconies(
  upperBalconies: readonly BalconySpec[],
  pos: Vec3,
  eyeY: number,
  venueHalfW: number,
): { readonly underOverhang: boolean; readonly clearanceM: number | null } {
  const absX = Math.abs(pos.x);
  let bestClearance: number | null = null;

  for (const upper of upperBalconies) {
    const outerX = Math.min(venueHalfW, upper.sideOuterX);
    const localFrontZ = balconyFrontZAtX(upper, pos.x, venueHalfW);

    // Rear balcony underside soffit (curved or straight)
    if (
      pos.z >= localFrontZ &&
      pos.z <= upper.rearZ &&
      absX <= outerX
    ) {
      const span = Math.max(0.001, upper.rearZ - localFrontZ);
      const t = Math.min(1, Math.max(0, (pos.z - localFrontZ) / span));
      const soffitY =
        upper.soffitFrontY + t * (upper.soffitRearY - upper.soffitFrontY);
      const clearance = soffitY - eyeY;
      if (clearance > 0 && (bestClearance === null || clearance < bestClearance)) {
        bestClearance = clearance;
      }
    }

    // Side gallery underside soffit (only when side wings exist)
    const hasSide =
      upper.hasSideGalleries !== false &&
      upper.sideEndZ > upper.sideStartZ &&
      outerX > upper.sideInnerX + 0.05;
    if (
      hasSide &&
      absX >= upper.sideInnerX &&
      absX <= outerX &&
      pos.z >= upper.sideStartZ &&
      pos.z <= upper.sideEndZ
    ) {
      const clearance = upper.sideSoffitY - eyeY;
      if (clearance > 0 && (bestClearance === null || clearance < bestClearance)) {
        bestClearance = clearance;
      }
    }
  }

  if (bestClearance === null) {
    return { underOverhang: false, clearanceM: null };
  }
  return { underOverhang: true, clearanceM: round3(bestClearance) };
}

export interface RowBlockSpec<B extends string = string> {
  readonly block: B;
  readonly count: number;
}

export interface RowSeatPosition<B extends string = string> {
  readonly x: number;
  readonly block: B;
  readonly seatNum: number;
}

/**
 * Arranges symmetric or asymmetric multi-block seating rows (e.g. 3-block L/C/R
 * or 5-block FL/L/C/R/FR) centered around x = 0 with fixed seat pitch and aisle gaps.
 */
export function makeMultiBlockRowPositions<B extends string>(
  blocks: readonly RowBlockSpec<B>[],
  seatPitchM: number,
  aisleWidthM: number,
): RowSeatPosition<B>[] {
  const nonEmpty = blocks.filter((b) => b.count > 0);
  if (nonEmpty.length === 0) return [];

  let totalSeats = 0;
  for (const b of nonEmpty) {
    totalSeats += b.count;
  }
  const aisleCount = nonEmpty.length - 1;
  const totalSpan =
    (totalSeats - nonEmpty.length) * seatPitchM + aisleCount * aisleWidthM;

  const result: RowSeatPosition<B>[] = [];
  let cursorX = -totalSpan / 2;
  let seatNum = 1;

  for (let bIdx = 0; bIdx < nonEmpty.length; bIdx += 1) {
    const b = nonEmpty[bIdx]!;
    for (let i = 0; i < b.count; i += 1) {
      result.push({
        x: cursorX,
        block: b.block,
        seatNum: seatNum++,
      });
      if (i + 1 < b.count) {
        cursorX += seatPitchM;
      }
    }
    if (bIdx + 1 < nonEmpty.length) {
      cursorX += aisleWidthM;
    }
  }

  return result;
}
