/**
 * Pure anthropometric helpers converting standing human heights (cm) into
 * physically accurate auditorium seated eye height and seated crowd crown
 * height (meters above the floor deck).
 *
 * Based on ISO 7250 adult seated proportions on a standard 0.45 m auditorium
 * seat pan:
 * - Seated eye height above pan ≈ 0.45 × standing stature (170 cm → 1.18 m above floor)
 * - Seated crown height above pan ≈ 0.52 × standing stature (170 cm → ~1.29 m above floor)
 */

export const DEFAULT_VIEWER_HEIGHT_CM = 170;
export const DEFAULT_CROWD_HEIGHT_CM = 170;
export const MIN_PERSON_HEIGHT_CM = 100;
export const MAX_PERSON_HEIGHT_CM = 220;

/** Standard auditorium seat pan height above the local floor deck (meters). */
export const AUDITORIUM_SEAT_PAN_HEIGHT_M = 0.45;
/** Crown height of the unscaled seated audience geometry (local y = 0 at floor). */
export const AUDIENCE_BASE_CROWN_HEIGHT_M = 1.264;
/** Seated eye height of the 170 cm default adult above the floor deck (matches venue SEATED_EYE_OFFSET_M). */
export const DEFAULT_SEATED_EYE_HEIGHT_M = 1.18;
/** Average seated crown height of the 170 cm default adult above the floor deck. */
export const DEFAULT_SEATED_CROWN_HEIGHT_M = 1.28928;
/** Ratio of sitting eye height change to standing height change (ISO 7250). */
export const SEATED_EYE_STATURE_RATIO = 0.45;
/** Ratio of sitting crown height change to standing height change (ISO 7250). */
export const SEATED_CROWN_STATURE_RATIO = 0.52;
/** Default adult seated crown jitter half-span around crowd average (±8.2 cm at 170 cm). */
export const CROWD_CROWN_JITTER_HALF_SPAN_M = 0.082;

export interface SightlineHeightSettings {
  readonly viewerHeightCm: number;
  readonly crowdHeightCm: number;
}

export const DEFAULT_SIGHTLINE_HEIGHTS: SightlineHeightSettings = Object.freeze(
  {
    viewerHeightCm: DEFAULT_VIEWER_HEIGHT_CM,
    crowdHeightCm: DEFAULT_CROWD_HEIGHT_CM,
  },
);

export function clampPersonHeightCm(
  cm: number,
  fallback: number = DEFAULT_VIEWER_HEIGHT_CM,
): number {
  if (!Number.isFinite(cm)) {
    return fallback;
  }
  const rounded = Math.round(cm);
  return Math.max(MIN_PERSON_HEIGHT_CM, Math.min(MAX_PERSON_HEIGHT_CM, rounded));
}

export function parseHeightQueryParam(
  raw: string | null,
  fallback: number = DEFAULT_VIEWER_HEIGHT_CM,
): number {
  if (raw === null || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return clampPersonHeightCm(parsed, fallback);
}

/**
 * Signed vertical offset (meters) applied to a seat's default 170 cm eyePosition.y.
 * Returns 0 at 170 cm, negative for shorter viewers, positive for taller viewers.
 */
export function computeViewerEyeOffsetDeltaM(viewerHeightCm: number): number {
  const clamped = clampPersonHeightCm(viewerHeightCm, DEFAULT_VIEWER_HEIGHT_CM);
  return ((clamped - DEFAULT_VIEWER_HEIGHT_CM) / 100) * SEATED_EYE_STATURE_RATIO;
}

/** Seated eye height above the local floor deck (meters) for a standing height in cm. */
export function computeSeatedEyeHeightM(viewerHeightCm: number): number {
  return DEFAULT_SEATED_EYE_HEIGHT_M + computeViewerEyeOffsetDeltaM(viewerHeightCm);
}

/** Average seated crown height above the local floor deck (meters) for a standing height in cm. */
export function computeSeatedCrownHeightM(crowdHeightCm: number): number {
  const clamped = clampPersonHeightCm(crowdHeightCm, DEFAULT_CROWD_HEIGHT_CM);
  return (
    DEFAULT_SEATED_CROWN_HEIGHT_M +
    ((clamped - DEFAULT_CROWD_HEIGHT_CM) / 100) * SEATED_CROWN_STATURE_RATIO
  );
}

export interface AudienceMemberDimensions {
  readonly crownHeightM: number;
  readonly heightScale: number;
  readonly widthScale: number;
  /** Vertical offset added to seat.position.y so scaling pivots cleanly at the 0.45 m seat pan. */
  readonly seatPanOffsetY: number;
}

/**
 * Deterministic seated silhouette dimensions for an audience member given the
 * configured average crowd height (cm) and uniform [0..1] per-seat jitter hashes.
 *
 * Vertical scaling pivots around AUDITORIUM_SEAT_PAN_HEIGHT_M (0.45 m) so shorter
 * or taller silhouettes stay firmly planted on the chair cushion without sinking
 * or floating.
 */
export function computeAudienceMemberDimensions(
  crowdHeightCm: number,
  heightHash01: number,
  widthHash01: number,
): AudienceMemberDimensions {
  const clampedCm = clampPersonHeightCm(crowdHeightCm, DEFAULT_CROWD_HEIGHT_CM);
  const meanCrownM = computeSeatedCrownHeightM(clampedCm);

  const baseUpperM =
    AUDIENCE_BASE_CROWN_HEIGHT_M - AUDITORIUM_SEAT_PAN_HEIGHT_M;
  const defaultUpperM =
    DEFAULT_SEATED_CROWN_HEIGHT_M - AUDITORIUM_SEAT_PAN_HEIGHT_M;
  const targetMeanUpperM = Math.max(
    0.32,
    meanCrownM - AUDITORIUM_SEAT_PAN_HEIGHT_M,
  );

  // Scale natural adult variation smoothly with upper-body height so short crowds stay above seat pan
  const jitterScale = Math.max(
    0.55,
    Math.min(1.15, targetMeanUpperM / defaultUpperM),
  );
  const clampedHeightHash = Math.max(0, Math.min(1, heightHash01));
  const clampedWidthHash = Math.max(0, Math.min(1, widthHash01));
  const jitterM =
    (clampedHeightHash - 0.5) * 2 * CROWD_CROWN_JITTER_HALF_SPAN_M * jitterScale;

  const crownHeightM = Math.max(
    AUDITORIUM_SEAT_PAN_HEIGHT_M + 0.3,
    meanCrownM + jitterM,
  );
  const heightScale =
    (crownHeightM - AUDITORIUM_SEAT_PAN_HEIGHT_M) / baseUpperM;

  // Pivot vertical scale at AUDITORIUM_SEAT_PAN_HEIGHT_M so local y = 0.45 stays fixed in world space
  const seatPanOffsetY = AUDITORIUM_SEAT_PAN_HEIGHT_M * (1 - heightScale);

  const statureWidthFactor = Math.max(
    0.78,
    Math.min(1.14, clampedCm / DEFAULT_CROWD_HEIGHT_CM),
  );
  const widthScale = (0.92 + clampedWidthHash * 0.16) * statureWidthFactor;

  return {
    crownHeightM,
    heightScale,
    widthScale,
    seatPanOffsetY,
  };
}
