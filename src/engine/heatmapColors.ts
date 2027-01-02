import type {
  SeatHeatmapScore,
  VenueAcousticHeatmap,
} from '../acoustics/types';
import type { AcousticHeatmapMetric } from './types';

export interface HeatmapColorStop {
  /** Normalized stop position in [0, 1] (0 = worst, 0.5 = average, 1 = best). */
  readonly position: number;
  /** Hex sRGB string matching `rgb`. */
  readonly hex: string;
  /** Integer sRGB channels in [0, 255]. */
  readonly rgb: readonly [number, number, number];
}

/**
 * Shared acoustic heatmap color ramp used across 2D seat maps, CSS legends,
 * and 3D instanced auditorium seats:
 *   0.00 -> Red   (worst)
 *   0.50 -> Blue  (average)
 *   1.00 -> Green (best)
 *
 * Intermediate stops at 0.25 and 0.75 preserve saturation and contrast on dark
 * UI surfaces and PBR-lit 3D seating without muddy desaturated grey bands.
 */
export const HEATMAP_COLOR_STOPS: readonly HeatmapColorStop[] = Object.freeze([
  Object.freeze({
    position: 0.0,
    hex: '#ef4444',
    rgb: Object.freeze([239, 68, 68] as const),
  }),
  Object.freeze({
    position: 0.25,
    hex: '#ab4bc4',
    rgb: Object.freeze([171, 75, 196] as const),
  }),
  Object.freeze({
    position: 0.5,
    hex: '#3b82f6',
    rgb: Object.freeze([59, 130, 246] as const),
  }),
  Object.freeze({
    position: 0.75,
    hex: '#2aa8a8',
    rgb: Object.freeze([42, 168, 168] as const),
  }),
  Object.freeze({
    position: 1.0,
    hex: '#22c55e',
    rgb: Object.freeze([34, 197, 94] as const),
  }),
]);

/**
 * CSS linear-gradient string derived directly from `HEATMAP_COLOR_STOPS` so the
 * legend bar can never drift out of sync with 2D SVG dots or 3D seat colors.
 */
export const HEATMAP_CSS_GRADIENT: string = `linear-gradient(90deg, ${HEATMAP_COLOR_STOPS.map(
  (stop) => `${stop.hex} ${Math.round(stop.position * 100)}%`,
).join(', ')})`;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.max(0, Math.min(1, value));
}

/**
 * Samples the Red -> Blue -> Green heatmap ramp in sRGB space for a normalized
 * score in [0, 1]. Non-finite inputs safely resolve to 0.5 (average / blue).
 */
export function sampleHeatmapRgb(
  t01: number,
): readonly [number, number, number] {
  const t = clamp01(t01);
  const first = HEATMAP_COLOR_STOPS[0]!;
  const last = HEATMAP_COLOR_STOPS[HEATMAP_COLOR_STOPS.length - 1]!;

  if (t <= first.position) return first.rgb;
  if (t >= last.position) return last.rgb;

  for (let i = 0; i < HEATMAP_COLOR_STOPS.length - 1; i += 1) {
    const c0 = HEATMAP_COLOR_STOPS[i]!;
    const c1 = HEATMAP_COLOR_STOPS[i + 1]!;
    if (t <= c1.position) {
      const span = Math.max(1e-9, c1.position - c0.position);
      const localT = (t - c0.position) / span;
      return [
        Math.round(c0.rgb[0] + (c1.rgb[0] - c0.rgb[0]) * localT),
        Math.round(c0.rgb[1] + (c1.rgb[1] - c0.rgb[1]) * localT),
        Math.round(c0.rgb[2] + (c1.rgb[2] - c0.rgb[2]) * localT),
      ];
    }
  }

  return last.rgb;
}

/**
 * Formats a sampled heatmap color as a CSS `rgb(r, g, b)` string for 2D SVG/DOM.
 */
export function sampleHeatmapCss(t01: number): string {
  const [r, g, b] = sampleHeatmapRgb(t01);
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Normalizes a seat's heatmap score for the selected acoustic metric into [0, 1]
 * (0 = worst, 0.5 = average, 1 = best). Shared by both 2D and 3D renderers.
 */
export function normalizeHeatmapMetric(
  score: SeatHeatmapScore,
  heatmap: VenueAcousticHeatmap,
  metric: AcousticHeatmapMetric,
): number {
  switch (metric) {
    case 'overallScore': {
      const span = heatmap.maxScore - heatmap.minScore;
      if (!Number.isFinite(span) || span <= 0) {
        return 0.5;
      }
      return clamp01((score.overallScore - heatmap.minScore) / span);
    }
    case 'c80Db':
      // Clarity C80 typically spans -4 dB (reverberant) to +8 dB (very clear)
      return clamp01((score.c80Db + 4) / 12);
    case 'drrDb':
      // Direct-to-Reverberant Ratio spans -10 dB to +6 dB
      return clamp01((score.drrDb + 10) / 16);
    case 'rt60MidSec':
      // Sweet-spot reverberation richness mapped 0.8 s .. 2.5 s
      return clamp01((score.rt60MidSec - 0.8) / 1.7);
    case 'warmth':
      return clamp01((score.warmth - 0.7) / 0.7);
  }
}
