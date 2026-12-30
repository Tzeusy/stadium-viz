import type { Seat } from '../venues/types';

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 6;

const INITIAL_GRID_CELL_PX = 8;
const FLAT_GRID_CELL_LIMIT = 65_536;
const SMALL_N_DIRECT_THRESHOLD = 64;
const COINCIDENT_EPSILON_SQ = 1e-8; // 1e-4 px squared

export interface SeatMapZoomState {
  readonly scale: number;
  readonly panX: number;
  readonly panY: number;
}

export interface ZoomedViewBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly viewBox: string;
}

export type SeatToSvgFn = (
  nx: number,
  ny: number,
) => { readonly cx: number; readonly cy: number };

export const DEFAULT_ZOOM_STATE: SeatMapZoomState = Object.freeze({
  scale: MIN_ZOOM,
  panX: 0,
  panY: 0,
});

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function formatSvgCoord(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

/**
 * Compute the exact minimum non-zero center-to-center distance (in SVG px)
 * between projected visible seats using a fast O(N) 2D spatial hash grid
 * (8 px initial cell size, doubling only when sparse layouts exceed 8 px).
 *
 * Returns `Infinity` when fewer than 2 distinct projected seats exist.
 */
export function computeProjectedMinSeatSpacing(
  seats: readonly Seat[],
  toSvg: SeatToSvgFn,
): number {
  const rawCount = seats.length;
  if (rawCount < 2) return Number.POSITIVE_INFINITY;

  const xs = new Float64Array(rawCount);
  const ys = new Float64Array(rawCount);
  let n = 0;
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < rawCount; i++) {
    const seat = seats[i]!;
    const pt = toSvg(seat.map2D.x, seat.map2D.y);
    if (!Number.isFinite(pt.cx) || !Number.isFinite(pt.cy)) continue;
    xs[n] = pt.cx;
    ys[n] = pt.cy;
    if (pt.cx < minX) minX = pt.cx;
    if (pt.cx > maxX) maxX = pt.cx;
    if (pt.cy < minY) minY = pt.cy;
    if (pt.cy > maxY) maxY = pt.cy;
    n += 1;
  }

  if (n < 2) return Number.POSITIVE_INFINITY;

  const maxSpan = Math.hypot(maxX - minX, maxY - minY);
  if (maxSpan * maxSpan <= COINCIDENT_EPSILON_SQ) {
    return Number.POSITIVE_INFINITY;
  }

  // Exact direct search for small seat sets avoids grid setup overhead
  if (n <= SMALL_N_DIRECT_THRESHOLD) {
    let minDistSq = Number.POSITIVE_INFINITY;
    for (let i = 0; i < n; i++) {
      const xi = xs[i]!;
      const yi = ys[i]!;
      for (let j = i + 1; j < n; j++) {
        const dx = xi - xs[j]!;
        const dy = yi - ys[j]!;
        const dSq = dx * dx + dy * dy;
        if (dSq > COINCIDENT_EPSILON_SQ && dSq < minDistSq) {
          minDistSq = dSq;
        }
      }
    }
    return Number.isFinite(minDistSq)
      ? Math.sqrt(minDistSq)
      : Number.POSITIVE_INFINITY;
  }

  const next = new Int32Array(n);
  let cellSize = INITIAL_GRID_CELL_PX;

  for (;;) {
    const invCell = 1 / cellSize;
    const cols = Math.floor((maxX - minX) * invCell) + 1;
    const rows = Math.floor((maxY - minY) * invCell) + 1;
    let minDistSq = Number.POSITIVE_INFINITY;

    if (cols * rows <= FLAT_GRID_CELL_LIMIT) {
      const head = new Int32Array(cols * rows);
      head.fill(-1);

      for (let i = 0; i < n; i++) {
        const gx = Math.floor((xs[i]! - minX) * invCell);
        const gy = Math.floor((ys[i]! - minY) * invCell);
        const cellIdx = gy * cols + gx;
        next[i] = head[cellIdx]!;
        head[cellIdx] = i;
      }

      const checkCellPair = (headA: number, headB: number): void => {
        for (let i = headA; i !== -1; i = next[i]!) {
          const xi = xs[i]!;
          const yi = ys[i]!;
          for (let j = headB; j !== -1; j = next[j]!) {
            const dx = xi - xs[j]!;
            const dy = yi - ys[j]!;
            const dSq = dx * dx + dy * dy;
            if (dSq > COINCIDENT_EPSILON_SQ && dSq < minDistSq) {
              minDistSq = dSq;
            }
          }
        }
      };

      for (let gy = 0; gy < rows; gy++) {
        const rowOffset = gy * cols;
        const nextRowOffset = (gy + 1) * cols;
        const hasNextRow = gy + 1 < rows;

        for (let gx = 0; gx < cols; gx++) {
          const headA = head[rowOffset + gx]!;
          if (headA === -1) continue;

          // Pairs within the same cell
          for (let i = headA; i !== -1; i = next[i]!) {
            const xi = xs[i]!;
            const yi = ys[i]!;
            for (let j = next[i]!; j !== -1; j = next[j]!) {
              const dx = xi - xs[j]!;
              const dy = yi - ys[j]!;
              const dSq = dx * dx + dy * dy;
              if (dSq > COINCIDENT_EPSILON_SQ && dSq < minDistSq) {
                minDistSq = dSq;
              }
            }
          }

          // Four forward neighbor cells cover every adjacent pair once
          if (gx + 1 < cols) {
            const east = head[rowOffset + gx + 1]!;
            if (east !== -1) checkCellPair(headA, east);
          }
          if (hasNextRow) {
            if (gx > 0) {
              const sw = head[nextRowOffset + gx - 1]!;
              if (sw !== -1) checkCellPair(headA, sw);
            }
            const south = head[nextRowOffset + gx]!;
            if (south !== -1) checkCellPair(headA, south);
            if (gx + 1 < cols) {
              const se = head[nextRowOffset + gx + 1]!;
              if (se !== -1) checkCellPair(headA, se);
            }
          }
        }
      }
    } else {
      const buckets = new Map<string, number[]>();
      const coords = new Map<string, readonly [number, number]>();

      for (let i = 0; i < n; i++) {
        const gx = Math.floor((xs[i]! - minX) * invCell);
        const gy = Math.floor((ys[i]! - minY) * invCell);
        const key = `${gx},${gy}`;
        let list = buckets.get(key);
        if (!list) {
          list = [];
          buckets.set(key, list);
          coords.set(key, [gx, gy]);
        }
        list.push(i);
      }

      const checkBucketPair = (
        listA: readonly number[],
        listB: readonly number[],
      ): void => {
        for (let a = 0; a < listA.length; a++) {
          const i = listA[a]!;
          const xi = xs[i]!;
          const yi = ys[i]!;
          for (let b = 0; b < listB.length; b++) {
            const j = listB[b]!;
            const dx = xi - xs[j]!;
            const dy = yi - ys[j]!;
            const dSq = dx * dx + dy * dy;
            if (dSq > COINCIDENT_EPSILON_SQ && dSq < minDistSq) {
              minDistSq = dSq;
            }
          }
        }
      };

      for (const [key, listA] of buckets) {
        for (let a = 0; a < listA.length; a++) {
          const i = listA[a]!;
          const xi = xs[i]!;
          const yi = ys[i]!;
          for (let b = a + 1; b < listA.length; b++) {
            const j = listA[b]!;
            const dx = xi - xs[j]!;
            const dy = yi - ys[j]!;
            const dSq = dx * dx + dy * dy;
            if (dSq > COINCIDENT_EPSILON_SQ && dSq < minDistSq) {
              minDistSq = dSq;
            }
          }
        }

        const [gx, gy] = coords.get(key)!;
        const neighborKeys = [
          `${gx + 1},${gy}`,
          `${gx - 1},${gy + 1}`,
          `${gx},${gy + 1}`,
          `${gx + 1},${gy + 1}`,
        ];
        for (const nKey of neighborKeys) {
          const listB = buckets.get(nKey);
          if (listB) checkBucketPair(listA, listB);
        }
      }
    }

    // Any pair closer than cellSize must occupy the same or adjacent cell, so
    // finding a pair below cellSize proves global minimality.
    const guaranteedBound = cellSize * 0.999;
    if (minDistSq <= guaranteedBound * guaranteedBound) {
      return Math.sqrt(minDistSq);
    }
    if (cellSize >= maxSpan) {
      return Number.isFinite(minDistSq)
        ? Math.sqrt(minDistSq)
        : Number.POSITIVE_INFINITY;
    }
    cellSize = Math.min(maxSpan, cellSize * 2);
  }
}

/**
 * Derive an overlap-free SVG seat dot radius from projected minimum seat spacing.
 *
 * Prefers `clamp(minPx * 0.41, compact ? 0.72 : 0.82, compact ? 2.5 : 3.2)` while
 * strictly enforcing `dotRadius * 2 <= minPx * 0.85` so dense mini-plans (e.g.
 * 5,142-seat The Star Theatre) never produce overlapping seat dots.
 */
export function computeOptimalDotRadius(
  seats: readonly Seat[],
  toSvg: SeatToSvgFn,
  compact = false,
): number {
  const preferredMin = compact ? 0.72 : 0.82;
  const maxRadius = compact ? 2.5 : 3.2;
  const minPx = computeProjectedMinSeatSpacing(seats, toSvg);

  if (!Number.isFinite(minPx) || minPx <= 0) {
    return maxRadius;
  }

  const noOverlapCap = minPx * 0.425;
  const effectiveMin = Math.min(preferredMin, noOverlapCap);
  const effectiveMax = Math.min(maxRadius, noOverlapCap);
  const clamped = clamp(minPx * 0.41, effectiveMin, effectiveMax);

  // Floor to 0.01 px so rounding can never exceed the 0.85 * minPx diameter bound
  const floored = Math.floor(clamped * 100) / 100;
  return floored > 0 ? floored : clamped;
}

/**
 * Clamp zoom scale to [MIN_ZOOM, MAX_ZOOM] and keep the zoomed viewBox
 * strictly inside [0..svgW, 0..svgH].
 */
export function clampZoomState(
  state: SeatMapZoomState,
  svgW: number,
  svgH: number,
): SeatMapZoomState {
  const safeW = Number.isFinite(svgW) && svgW > 0 ? svgW : 1;
  const safeH = Number.isFinite(svgH) && svgH > 0 ? svgH : 1;
  const rawScale = Number.isFinite(state.scale) ? state.scale : MIN_ZOOM;
  const scale = clamp(rawScale, MIN_ZOOM, MAX_ZOOM);

  if (scale <= MIN_ZOOM) {
    return DEFAULT_ZOOM_STATE;
  }

  const maxPanX = Math.max(0, safeW - safeW / scale);
  const maxPanY = Math.max(0, safeH - safeH / scale);
  const rawPanX = Number.isFinite(state.panX) ? state.panX : 0;
  const rawPanY = Number.isFinite(state.panY) ? state.panY : 0;

  return {
    scale,
    panX: clamp(rawPanX, 0, maxPanX),
    panY: clamp(rawPanY, 0, maxPanY),
  };
}

/**
 * Zoom smoothly around an SVG anchor coordinate so the anchored point remains
 * stationary in screen coordinates (modulo boundary clamping).
 */
export function zoomAroundPoint(
  state: SeatMapZoomState,
  nextScale: number,
  anchorSvgX: number,
  anchorSvgY: number,
  svgW: number,
  svgH: number,
): SeatMapZoomState {
  const safeW = Number.isFinite(svgW) && svgW > 0 ? svgW : 1;
  const safeH = Number.isFinite(svgH) && svgH > 0 ? svgH : 1;
  const current = clampZoomState(state, safeW, safeH);
  const rawTarget = Number.isFinite(nextScale) ? nextScale : MIN_ZOOM;
  const targetScale = clamp(rawTarget, MIN_ZOOM, MAX_ZOOM);

  if (targetScale <= MIN_ZOOM) {
    return DEFAULT_ZOOM_STATE;
  }

  const curW = safeW / current.scale;
  const curH = safeH / current.scale;
  const anchorX = Number.isFinite(anchorSvgX)
    ? anchorSvgX
    : current.panX + curW * 0.5;
  const anchorY = Number.isFinite(anchorSvgY)
    ? anchorSvgY
    : current.panY + curH * 0.5;

  const scaleRatio = current.scale / targetScale;
  const nextPanX = anchorX - (anchorX - current.panX) * scaleRatio;
  const nextPanY = anchorY - (anchorY - current.panY) * scaleRatio;

  return clampZoomState(
    { scale: targetScale, panX: nextPanX, panY: nextPanY },
    safeW,
    safeH,
  );
}

/**
 * Translate the zoomed viewBox by a delta in base SVG units, clamped within bounds.
 */
export function panZoomState(
  state: SeatMapZoomState,
  deltaSvgX: number,
  deltaSvgY: number,
  svgW: number,
  svgH: number,
): SeatMapZoomState {
  const safeW = Number.isFinite(svgW) && svgW > 0 ? svgW : 1;
  const safeH = Number.isFinite(svgH) && svgH > 0 ? svgH : 1;
  const current = clampZoomState(state, safeW, safeH);
  if (current.scale <= MIN_ZOOM) {
    return DEFAULT_ZOOM_STATE;
  }
  const dx = Number.isFinite(deltaSvgX) ? deltaSvgX : 0;
  const dy = Number.isFinite(deltaSvgY) ? deltaSvgY : 0;
  return clampZoomState(
    {
      scale: current.scale,
      panX: current.panX + dx,
      panY: current.panY + dy,
    },
    safeW,
    safeH,
  );
}

/**
 * Compute the bounded SVG viewBox rectangle & string for a zoom/pan state.
 */
export function computeZoomedViewBox(
  state: SeatMapZoomState,
  svgW: number,
  svgH: number,
): ZoomedViewBox {
  const safeW = Number.isFinite(svgW) && svgW > 0 ? svgW : 1;
  const safeH = Number.isFinite(svgH) && svgH > 0 ? svgH : 1;
  const clamped = clampZoomState(state, safeW, safeH);
  const width = safeW / clamped.scale;
  const height = safeH / clamped.scale;
  const x = clamped.panX;
  const y = clamped.panY;
  return {
    x,
    y,
    width,
    height,
    viewBox: `${formatSvgCoord(x)} ${formatSvgCoord(y)} ${formatSvgCoord(width)} ${formatSvgCoord(height)}`,
  };
}

/**
 * Map a DOM client pointer coordinate to exact SVG coordinates accounting for
 * default SVG `preserveAspectRatio="xMidYMid meet"` letterboxing.
 */
export function clientPointToSvg(
  clientX: number,
  clientY: number,
  rect: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  },
  viewBox: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
): { readonly svgX: number; readonly svgY: number; readonly pxPerUnit: number } {
  const safeRectW = rect.width > 0 ? rect.width : 1;
  const safeRectH = rect.height > 0 ? rect.height : 1;
  const safeVbW = viewBox.width > 0 ? viewBox.width : 1;
  const safeVbH = viewBox.height > 0 ? viewBox.height : 1;

  const pxPerUnit = Math.min(safeRectW / safeVbW, safeRectH / safeVbH);
  const contentW = safeVbW * pxPerUnit;
  const contentH = safeVbH * pxPerUnit;
  const padLeft = (safeRectW - contentW) * 0.5;
  const padTop = (safeRectH - contentH) * 0.5;

  return {
    svgX: viewBox.x + (clientX - rect.left - padLeft) / pxPerUnit,
    svgY: viewBox.y + (clientY - rect.top - padTop) / pxPerUnit,
    pxPerUnit,
  };
}
