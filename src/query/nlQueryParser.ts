import {
  formatAggregatedSeatSummary,
  resolveAggregatedSeatExpression,
  type AggregatedSeatMappingInfo,
} from './aggregatedSeatLookup';
import type { VenueAcousticHeatmap } from '../acoustics/types';
import type { LiveEventSeatMap } from '../adapters/ticketing/types';
import type {
  AcousticPreset,
  PriceCategory,
  Seat,
  VenueDefinition,
  VenueSummary,
  VenueTierId,
  VenueTierMeta,
} from '../venues/types';

export interface QueryTrackSummary {
  readonly id: string;
  readonly title: string;
  readonly composer?: string;
}

export interface QueryContext {
  readonly venue: VenueDefinition;
  readonly availableVenues: readonly VenueSummary[];
  readonly eventMap?: LiveEventSeatMap | null;
  readonly heatmap?: VenueAcousticHeatmap | null;
  readonly availableTracks?: readonly QueryTrackSummary[];
}

export type RecommendationCriterion =
  | 'best-acoustics'
  | 'clearest-sound'
  | 'most-direct'
  | 'best-available'
  | 'best-center-view'
  | 'cheapest-available'
  | 'behind-orchestra'
  | 'under-balcony'
  | 'front-row'
  | 'elevated-view';

export interface AcousticAdjustmentPatch {
  readonly canopyHeightM?: number;
  readonly chamberDoorOpenness?: number;
  readonly bannerAbsorption?: number;
  readonly roofOpenRatio?: number;
}

export type OverlayTarget = 'sound-rays' | 'heatmap' | 'overview-camera';
export type OverlayAction = 'show' | 'hide' | 'toggle' | 'reset';

export type AudioControlCommand =
  | 'play'
  | 'pause'
  | 'set-dry'
  | 'set-wet'
  | 'select-track';

export interface SelectSeatIntent {
  readonly type: 'select-seat';
  readonly rawQuery: string;
  readonly seat: Seat;
  readonly matchedSeats: readonly Seat[];
  readonly matchKind: 'exact-id' | 'shorthand' | 'fuzzy' | 'aggregated';
  readonly aggregatedMapping?: AggregatedSeatMappingInfo;
  readonly summary: string;
}

export interface SeatMatchPreview {
  readonly seats: readonly Seat[];
  readonly aggregatedMapping: AggregatedSeatMappingInfo | null;
}

export interface CompareSeatsIntent {
  readonly type: 'compare-seats';
  readonly rawQuery: string;
  readonly seatA: Seat;
  readonly seatB: Seat;
  readonly summary: string;
}

export interface RecommendSeatIntent {
  readonly type: 'recommend-seat';
  readonly rawQuery: string;
  readonly criterion: RecommendationCriterion;
  readonly seat: Seat;
  readonly candidates: readonly Seat[];
  readonly availableOnly: boolean;
  readonly tierFilterId: VenueTierId | null;
  readonly score: number;
  readonly usedHeatmap: boolean;
  readonly usedEventMap: boolean;
  readonly summary: string;
}

export interface SwitchVenueIntent {
  readonly type: 'switch-venue';
  readonly rawQuery: string;
  readonly venue: VenueSummary;
  readonly alreadyActive: boolean;
  readonly summary: string;
}

export interface SetAcousticPresetIntent {
  readonly type: 'set-acoustic-preset';
  readonly rawQuery: string;
  readonly preset: AcousticPreset;
  readonly summary: string;
}

export interface AdjustAcousticsIntent {
  readonly type: 'adjust-acoustics';
  readonly rawQuery: string;
  readonly patch: AcousticAdjustmentPatch;
  readonly supported: boolean;
  readonly clamped: boolean;
  readonly notice: string | null;
  readonly summary: string;
}

export interface ToggleOverlayIntent {
  readonly type: 'toggle-overlay';
  readonly rawQuery: string;
  readonly target: OverlayTarget;
  readonly action: OverlayAction;
  readonly enabled: boolean | null;
  readonly summary: string;
}

export interface AudioControlIntent {
  readonly type: 'audio-control';
  readonly rawQuery: string;
  readonly command: AudioControlCommand;
  readonly track: QueryTrackSummary | null;
  readonly summary: string;
}

export interface NotFoundIntent {
  readonly type: 'not-found';
  readonly rawQuery: string;
  readonly reason: string;
  readonly closestSeat: Seat | null;
  readonly suggestions: readonly string[];
  readonly summary: string;
}

export interface HelpIntent {
  readonly type: 'help';
  readonly rawQuery: string;
  readonly guidance: string;
  readonly examples: readonly string[];
  readonly summary: string;
}

export interface UnknownIntent {
  readonly type: 'unknown';
  readonly rawQuery: string;
  readonly guidance: string;
  readonly examples: readonly string[];
  readonly summary: string;
}

export type ParsedQueryIntent =
  | SelectSeatIntent
  | CompareSeatsIntent
  | RecommendSeatIntent
  | SwitchVenueIntent
  | SetAcousticPresetIntent
  | AdjustAcousticsIntent
  | ToggleOverlayIntent
  | AudioControlIntent
  | NotFoundIntent
  | HelpIntent
  | UnknownIntent;

interface SectionDescriptor {
  readonly sectionId: string;
  readonly sectionLabel: string;
  readonly tierId: VenueTierId;
  readonly tierShortCode: string;
  readonly seats: readonly Seat[];
}

interface AreaMatch {
  readonly kind: 'tier' | 'section';
  readonly label: string;
  readonly tierId: VenueTierId;
  readonly sectionId: string | null;
  readonly seats: readonly Seat[];
  readonly score: number;
  readonly exact: boolean;
}

type SeatResolutionOutcome =
  | {
      readonly status: 'found';
      readonly seat: Seat;
      readonly matchedSeats: readonly Seat[];
      readonly matchKind: 'exact-id' | 'shorthand' | 'fuzzy' | 'aggregated';
      readonly aggregatedMapping?: AggregatedSeatMappingInfo;
    }
  | {
      readonly status: 'not-found';
      readonly reason: string;
      readonly closestSeat: Seat | null;
    }
  | {
      readonly status: 'no-match';
    };

const PRICE_CATEGORY_CHEAPNESS: Readonly<Record<PriceCategory, number>> = {
  CAT5: 5,
  CAT4: 4,
  CAT3: 3,
  CAT2: 2,
  CAT1: 1,
};

const PRICE_CATEGORY_PRESTIGE: Readonly<Record<PriceCategory, number>> = {
  CAT1: 5,
  CAT2: 4,
  CAT3: 3,
  CAT4: 2,
  CAT5: 1,
};

const STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'at',
  'for',
  'from',
  'in',
  'is',
  'me',
  'my',
  'of',
  'on',
  'please',
  'the',
  'to',
  'with',
]);

const PRESET_FILLER_WORDS = new Set([
  'acoustic',
  'acoustics',
  'activate',
  'apply',
  'config',
  'configuration',
  'enable',
  'mode',
  'preset',
  'profile',
  'select',
  'set',
  'setting',
  'switch',
  'to',
  'use',
]);

const GENERIC_VENUE_NOUNS = new Set([
  'arena',
  'auditorium',
  'concert',
  'hall',
  'stadium',
  'theatre',
  'theater',
  'venue',
]);

const GENERIC_PRESET_SINGLE_WORDS = new Set([
  'open',
  'closed',
  'concert',
  'stadium',
  'arena',
  'hall',
  'roof',
  'theatre',
  'theater',
]);

const GENERIC_TRACK_TOKENS = new Set([
  'no',
  'op',
  'in',
  'major',
  'minor',
  'flat',
  'sharp',
  'suite',
  'symphony',
  'canon',
]);

const NON_SEAT_COMPACT_TOKENS = new Set([
  'c80',
  'd50',
  'rt60',
  'lf80',
  't20',
  't30',
  'edt',
  'itdg',
  'drr',
]);

const NON_SEAT_TWO_LETTER_PREFIXES = new Set([
  'as',
  'at',
  'by',
  'do',
  'go',
  'if',
  'in',
  'is',
  'it',
  'me',
  'my',
  'no',
  'of',
  'on',
  'op',
  'or',
  'so',
  'to',
  'up',
  'we',
]);

const VENUE_FILLER_WORDS = new Set([
  'change',
  'go',
  'load',
  'open',
  'select',
  'show',
  'switch',
  'the',
  'to',
  'venue',
  'view',
  'visit',
]);

function normalizeWhitespace(input: string): string {
  return input.trim().replace(/\s+/g, ' ');
}

function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function tokenize(input: string): string[] {
  const norm = normalizeText(input);
  return norm ? norm.split(' ') : [];
}

function normalizeSeatId(input: string): string {
  return input
    .trim()
    .toUpperCase()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .split('-')
    .map((segment) =>
      /^\d+$/.test(segment) ? String(Number.parseInt(segment, 10)) : segment,
    )
    .join('-');
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function extractNumericMarkers(tokens: readonly string[]): Set<string> {
  const markers = new Set<string>();
  for (const token of tokens) {
    const matches = token.match(/\d+/g);
    if (!matches) continue;
    for (const m of matches) {
      markers.add(String(Number.parseInt(m, 10)));
    }
  }
  return markers;
}

function levenshtein1(a: string, b: string): number {
  if (a === b) return 0;
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > 1) return 2;

  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < lenA && j < lenB) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else {
      edits++;
      if (edits > 1) return 2;
      if (lenA > lenB) {
        i++;
      } else if (lenB > lenA) {
        j++;
      } else {
        i++;
        j++;
      }
    }
  }
  if (i < lenA || j < lenB) edits++;
  return edits;
}

function matchSingleToken(queryToken: string, candidateToken: string): number {
  if (queryToken === candidateToken) return 1.0;
  if (
    queryToken.length >= 3 &&
    /^[a-z]+$/.test(queryToken) &&
    /^[a-z]+$/.test(candidateToken)
  ) {
    if (candidateToken.startsWith(queryToken)) return 0.82;
    if (
      queryToken.length >= 4 &&
      candidateToken.length >= 4 &&
      levenshtein1(queryToken, candidateToken) === 1
    ) {
      return 0.68;
    }
  }
  return 0;
}

function scoreTokenMatch(
  queryTokens: readonly string[],
  candidateTokens: readonly string[],
  aliasTokens: readonly string[] = [],
): number {
  if (queryTokens.length === 0 || candidateTokens.length === 0) return 0;

  const queryNums = extractNumericMarkers(queryTokens);
  const allCandidateTokens =
    aliasTokens.length > 0
      ? [...new Set([...candidateTokens, ...aliasTokens])]
      : candidateTokens;
  const candidateNums = extractNumericMarkers(allCandidateTokens);

  if (queryNums.size > 0) {
    for (const num of queryNums) {
      if (!candidateNums.has(num)) return 0;
    }
  } else if (candidateNums.size > 0) {
    // If the candidate has a distinguishing tier/section number (e.g. Circle 2),
    // avoid matching an unnumbered query unless no exact match exists; apply a steep penalty.
  }

  let matchedScore = 0;
  const matchedCandidateIndices = new Set<number>();

  for (const qt of queryTokens) {
    let bestTokenScore = 0;
    let bestIdx = -1;
    for (let i = 0; i < allCandidateTokens.length; i++) {
      const s = matchSingleToken(qt, allCandidateTokens[i]!);
      if (s > bestTokenScore) {
        bestTokenScore = s;
        bestIdx = i;
      }
    }
    if (bestTokenScore === 0) {
      return 0;
    }
    matchedScore += bestTokenScore;
    if (bestIdx >= 0 && bestIdx < candidateTokens.length) {
      matchedCandidateIndices.add(bestIdx);
    }
  }

  const queryCoverage = matchedScore / queryTokens.length;
  const targetCoverage = matchedCandidateIndices.size / candidateTokens.length;
  const unnumberedPenalty =
    queryNums.size === 0 && candidateNums.size > 0 ? 18 : 0;

  return Math.max(
    0,
    60 * queryCoverage + 30 * targetCoverage - unnumberedPenalty,
  );
}

function getValidEventMap(ctx: QueryContext): LiveEventSeatMap | null {
  if (!ctx.eventMap) return null;
  if (ctx.eventMap.venueId !== ctx.venue.id) return null;
  return ctx.eventMap;
}

function getValidHeatmap(ctx: QueryContext): VenueAcousticHeatmap | null {
  if (!ctx.heatmap) return null;
  if (ctx.heatmap.venueId !== ctx.venue.id) return null;
  return ctx.heatmap;
}

function collectSectionDescriptors(
  venue: VenueDefinition,
): readonly SectionDescriptor[] {
  const tierShortCodeById = new Map<string, string>();
  for (const tier of venue.tiers) {
    tierShortCodeById.set(tier.id, tier.shortCode);
  }

  const bySectionId = new Map<
    string,
    {
      sectionId: string;
      sectionLabel: string;
      tierId: VenueTierId;
      tierShortCode: string;
      seats: Seat[];
    }
  >();

  for (const seat of venue.seats) {
    const existing = bySectionId.get(seat.sectionId);
    if (existing) {
      existing.seats.push(seat);
    } else {
      bySectionId.set(seat.sectionId, {
        sectionId: seat.sectionId,
        sectionLabel: seat.sectionLabel,
        tierId: seat.tierId,
        tierShortCode: tierShortCodeById.get(seat.tierId) ?? '',
        seats: [seat],
      });
    }
  }

  return [...bySectionId.values()];
}

function pickBestCenteredSeat(seats: readonly Seat[]): Seat | null {
  if (seats.length === 0) return null;
  let best = seats[0]!;
  for (let i = 1; i < seats.length; i++) {
    const cand = seats[i]!;
    const bestIsSide = best.sightline.quality === 'side-angle' ? 1 : 0;
    const candIsSide = cand.sightline.quality === 'side-angle' ? 1 : 0;
    if (candIsSide !== bestIsSide) {
      if (candIsSide < bestIsSide) best = cand;
      continue;
    }
    if (cand.sightline.horizontalAngleDeg !== best.sightline.horizontalAngleDeg) {
      if (cand.sightline.horizontalAngleDeg < best.sightline.horizontalAngleDeg) {
        best = cand;
      }
      continue;
    }
    const candAbsX = Math.abs(cand.position.x);
    const bestAbsX = Math.abs(best.position.x);
    if (candAbsX !== bestAbsX) {
      if (candAbsX < bestAbsX) best = cand;
      continue;
    }
    if (cand.instanceIndex < best.instanceIndex) {
      best = cand;
    }
  }
  return best;
}

function pickClosestNumberSeat(
  rowSeats: readonly Seat[],
  requestedNumber: number,
): Seat | null {
  if (rowSeats.length === 0) return null;
  let minNum = rowSeats[0]!.number;
  let maxNum = rowSeats[0]!.number;
  for (let i = 1; i < rowSeats.length; i++) {
    const n = rowSeats[i]!.number;
    if (n < minNum) minNum = n;
    if (n > maxNum) maxNum = n;
  }
  // Clamp huge out-of-range integers to [minNum, maxNum] to avoid float64 precision collapse
  const clampedTarget = Number.isFinite(requestedNumber)
    ? Math.max(minNum, Math.min(maxNum, requestedNumber))
    : requestedNumber > 0
      ? maxNum
      : minNum;

  let best = rowSeats[0]!;
  let bestDiff = Math.abs(best.number - clampedTarget);

  for (let i = 1; i < rowSeats.length; i++) {
    const cand = rowSeats[i]!;
    const diff = Math.abs(cand.number - clampedTarget);
    if (diff < bestDiff) {
      best = cand;
      bestDiff = diff;
      continue;
    }
    if (diff === bestDiff) {
      const bestIsSide = best.sightline.quality === 'side-angle' ? 1 : 0;
      const candIsSide = cand.sightline.quality === 'side-angle' ? 1 : 0;
      if (candIsSide < bestIsSide) {
        best = cand;
        continue;
      }
      if (
        candIsSide === bestIsSide &&
        cand.sightline.horizontalAngleDeg < best.sightline.horizontalAngleDeg
      ) {
        best = cand;
        continue;
      }
      if (
        candIsSide === bestIsSide &&
        cand.sightline.horizontalAngleDeg ===
          best.sightline.horizontalAngleDeg &&
        cand.instanceIndex < best.instanceIndex
      ) {
        best = cand;
      }
    }
  }

  return best;
}

function matchArea(
  areaQuery: string,
  venue: VenueDefinition,
): AreaMatch | null {
  const normQuery = normalizeText(areaQuery);
  const queryTokens = tokenize(areaQuery);
  if (!normQuery || queryTokens.length === 0) return null;

  const seatsByTier = new Map<VenueTierId, Seat[]>();
  for (const seat of venue.seats) {
    const bucket = seatsByTier.get(seat.tierId);
    if (bucket) {
      bucket.push(seat);
    } else {
      seatsByTier.set(seat.tierId, [seat]);
    }
  }

  const candidates: AreaMatch[] = [];

  for (const tier of venue.tiers) {
    const tierSeats = seatsByTier.get(tier.id) ?? [];
    if (tierSeats.length === 0) continue;

    const normName = normalizeText(tier.name);
    const normId = normalizeText(tier.id);
    const normShort = normalizeText(tier.shortCode);

    if (
      normQuery === normName ||
      normQuery === normId ||
      (normShort.length > 0 && normQuery === normShort)
    ) {
      candidates.push({
        kind: 'tier',
        label: tier.name,
        tierId: tier.id,
        sectionId: null,
        seats: tierSeats,
        score: 100,
        exact: true,
      });
      continue;
    }

    const nameScore = scoreTokenMatch(queryTokens, tokenize(tier.name), [
      ...tokenize(tier.id),
      ...tokenize(tier.shortCode),
    ]);
    if (nameScore >= 55) {
      candidates.push({
        kind: 'tier',
        label: tier.name,
        tierId: tier.id,
        sectionId: null,
        seats: tierSeats,
        score: nameScore,
        exact: false,
      });
    }
  }

  const sections = collectSectionDescriptors(venue);
  for (const section of sections) {
    const normSecLabel = normalizeText(section.sectionLabel);
    const normSecId = normalizeText(section.sectionId);

    if (normQuery === normSecLabel || normQuery === normSecId) {
      candidates.push({
        kind: 'section',
        label: section.sectionLabel,
        tierId: section.tierId,
        sectionId: section.sectionId,
        seats: section.seats,
        score: 102,
        exact: true,
      });
      continue;
    }

    const secAliases = [
      ...tokenize(section.sectionId),
      ...tokenize(section.tierShortCode),
    ];
    const secScore = scoreTokenMatch(
      queryTokens,
      tokenize(section.sectionLabel),
      secAliases,
    );
    if (secScore >= 55) {
      candidates.push({
        kind: 'section',
        label: section.sectionLabel,
        tierId: section.tierId,
        sectionId: section.sectionId,
        seats: section.seats,
        score: secScore,
        exact: false,
      });
    }
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    // On equal score, prefer broader tier match over an arbitrary single section
    if (a.kind !== b.kind) return a.kind === 'tier' ? -1 : 1;
    const aFirst = a.seats[0]?.instanceIndex ?? Number.MAX_SAFE_INTEGER;
    const bFirst = b.seats[0]?.instanceIndex ?? Number.MAX_SAFE_INTEGER;
    return aFirst - bFirst;
  });

  return candidates[0]!;
}

interface ParsedSeatParts {
  readonly areaQuery: string;
  readonly row: string;
  readonly number: number | null;
  readonly looksLikeSeatSpec: boolean;
}

function parseSeatParts(cleanedExpr: string): ParsedSeatParts | null {
  const expr = normalizeWhitespace(cleanedExpr).replace(/[,;]+/g, ' ');

  // 1. Explicit "Row <R> [Seat|#] <N>" after area: e.g. "Tier 2 Row B Seat 12", "Upper Deck Row E 12"
  const explicitAfter = expr.match(
    /^(.+?)\s+row\s+([a-z]{1,3}|\d{1,3})(?:\s+(?:seat|no\.?|#)?\s*(-?\d+))?$/i,
  );
  if (explicitAfter) {
    const areaQuery = explicitAfter[1]!.trim();
    const row = explicitAfter[2]!.toUpperCase();
    const number =
      explicitAfter[3] !== undefined
        ? Number.parseInt(explicitAfter[3], 10)
        : null;
    return { areaQuery, row, number, looksLikeSeatSpec: true };
  }

  // 2. Reversed "Row <R> Seat <N> <area>": e.g. "Row D Seat 14 Lower Bowl"
  const explicitBefore = expr.match(
    /^row\s+([a-z]{1,3}|\d{1,3})\s+(?:seat|no\.?|#)\s*(-?\d+)\s+(.+)$/i,
  );
  if (explicitBefore) {
    return {
      areaQuery: explicitBefore[3]!.trim(),
      row: explicitBefore[1]!.toUpperCase(),
      number: Number.parseInt(explicitBefore[2]!, 10),
      looksLikeSeatSpec: true,
    };
  }

  // 3. Hyphenated seat-ID shape: e.g. "LB-H-99", "T2-C-B-99", "S102-4-99"
  const hyphenId = expr.match(
    /^([a-z0-9]+(?:-[a-z0-9]+)*)-([a-z]{1,3}|\d{1,3})-(-?\d+)$/i,
  );
  if (hyphenId) {
    return {
      areaQuery: hyphenId[1]!,
      row: hyphenId[2]!.toUpperCase(),
      number: Number.parseInt(hyphenId[3]!, 10),
      looksLikeSeatSpec: true,
    };
  }

  // 4. Compact "<area> <row><number>" or "<area> <row>-<number>" or "<area> <row> <number>":
  //    e.g. "Main Floor D14", "Gallery C20", "Tier 1 A-10", "Lower Bowl B 8"
  const compact = expr.match(/^(.+?)\s+([a-z]{1,2})([- ]?)(-?\d+)$/i);
  if (compact) {
    const areaQuery = compact[1]!.trim();
    const row = compact[2]!.toUpperCase();
    const sep = compact[3]!;
    const num = Number.parseInt(compact[4]!, 10);
    // Avoid matching phrases like "row 12"
    if (row !== 'ROW' && !/^row$/i.test(areaQuery)) {
      // Only treat as unmistakable seat spec if row & number are glued/hyphenated (e.g. D14, D-14)
      const looksLikeSeatSpec = sep !== ' ';
      return {
        areaQuery,
        row,
        number: num,
        looksLikeSeatSpec,
      };
    }
  }

  // 5. Space-separated "<area> <row> seat <number>" or "<area> <row> #<number>"
  const rowSeat = expr.match(
    /^(.+?)\s+([a-z]{1,2})\s+(?:seat|no\.?|#)\s*(-?\d+)$/i,
  );
  if (rowSeat) {
    return {
      areaQuery: rowSeat[1]!.trim(),
      row: rowSeat[2]!.toUpperCase(),
      number: Number.parseInt(rowSeat[3]!, 10),
      looksLikeSeatSpec: true,
    };
  }

  // 6. Bare "Row <R> [Seat|#] <N>" without an area prefix:
  //    e.g. "Row P 27", "Row P-27", "Row P27", "Row D Seat 14", "Row H"
  const bareRowAlphaSeat = expr.match(
    /^row\s+([a-z]{1,2})[- ]?(?:(?:seat|no\.?|#)\s*)?(-?\d+)$/i,
  );
  if (bareRowAlphaSeat) {
    return {
      areaQuery: '',
      row: bareRowAlphaSeat[1]!.toUpperCase(),
      number: Number.parseInt(bareRowAlphaSeat[2]!, 10),
      looksLikeSeatSpec: true,
    };
  }
  const bareRowNumSeat = expr.match(
    /^row\s+(\d{1,3})\s+(?:(?:seat|no\.?|#)\s*)?(-?\d+)$/i,
  );
  if (bareRowNumSeat) {
    return {
      areaQuery: '',
      row: bareRowNumSeat[1]!.toUpperCase(),
      number: Number.parseInt(bareRowNumSeat[2]!, 10),
      looksLikeSeatSpec: true,
    };
  }
  const bareRowOnly = expr.match(/^row\s+([a-z]{1,3}|\d{1,3})$/i);
  if (bareRowOnly) {
    return {
      areaQuery: '',
      row: bareRowOnly[1]!.toUpperCase(),
      number: null,
      looksLikeSeatSpec: true,
    };
  }

  // 7. Bare compact "<row><number>" or "<row>-<number>" without area prefix:
  //    e.g. "p27", "P-27", "D14", "B10" (venue tier short codes are checked dynamically in Step 2b)
  const bareCompact = expr.match(/^([a-z]{1,2})[- ]?(-?\d+)$/i);
  if (bareCompact) {
    const rowLower = bareCompact[1]!.toLowerCase();
    const compactNorm = `${rowLower}${bareCompact[2]!}`;
    if (
      NON_SEAT_COMPACT_TOKENS.has(compactNorm) ||
      NON_SEAT_TWO_LETTER_PREFIXES.has(rowLower)
    ) {
      return null;
    }
    return {
      areaQuery: '',
      row: bareCompact[1]!.toUpperCase(),
      number: Number.parseInt(bareCompact[2]!, 10),
      looksLikeSeatSpec: !expr.includes(' '),
    };
  }

  return null;
}

function stripSeatLeadIn(raw: string): {
  readonly cleaned: string;
  readonly hadExplicitSeatVerb: boolean;
  readonly hadExplicitSeatKeyword: boolean;
} {
  const trimmed = normalizeWhitespace(raw).replace(/[?!.;,]+$/g, '').trim();
  const hadExplicitSeatKeyword = /\b(?:seat|row)\b/i.test(trimmed);
  const match = trimmed.match(
    /^(?:(?:go\s+to|jump\s+to|select|find|show|view(?:\s+from)?|sit(?:\s+(?:in|at))?|move\s+to|fly\s+to|focus(?:\s+on)?)\s+(?:seat\s+)?|seat\s+)(.+)$/i,
  );
  if (match) {
    return {
      cleaned: match[1]!.replace(/[?!.;,]+$/g, '').trim(),
      hadExplicitSeatVerb: true,
      hadExplicitSeatKeyword,
    };
  }
  return {
    cleaned: trimmed,
    hadExplicitSeatVerb: false,
    hadExplicitSeatKeyword,
  };
}

function resolveSeatExpression(
  rawExpr: string,
  venue: VenueDefinition,
  treatUnresolvedAsNotFound = false,
): SeatResolutionOutcome {
  const { cleaned, hadExplicitSeatVerb, hadExplicitSeatKeyword } =
    stripSeatLeadIn(rawExpr);
  if (!cleaned) return { status: 'no-match' };

  const upperExact = cleaned.toUpperCase();
  const canonical = normalizeSeatId(cleaned);

  // Step 1: Exact or canonical seat ID lookup
  for (const seat of venue.seats) {
    if (seat.id.toUpperCase() === upperExact) {
      return { status: 'found', seat, matchedSeats: [seat], matchKind: 'exact-id' };
    }
  }
  for (const seat of venue.seats) {
    if (normalizeSeatId(seat.id) === canonical) {
      return { status: 'found', seat, matchedSeats: [seat], matchKind: 'exact-id' };
    }
  }

  // Step 1b: Venue-agnostic exact-to-aggregated seat lookup for downsampled venues
  // (e.g. "Section 424 Row M Seat 15", "222 Row 15 Seat 12", "PB1 Row C Seat 5")
  const aggregatedOutcome = resolveAggregatedSeatExpression(cleaned, venue);
  if (aggregatedOutcome) {
    if (aggregatedOutcome.status === 'found') {
      return {
        status: 'found',
        seat: aggregatedOutcome.seat,
        matchedSeats: [aggregatedOutcome.seat],
        matchKind: 'aggregated',
        aggregatedMapping: aggregatedOutcome.mapping,
      };
    }
    return {
      status: 'not-found',
      reason: aggregatedOutcome.reason,
      closestSeat: aggregatedOutcome.closestSeat,
    };
  }

  // Step 2: Structured shorthand/fuzzy resolution
  const parts = parseSeatParts(cleaned);
  if (!parts) {
    const looksLikeId = /^[a-z0-9]{1,8}(?:-[a-z0-9]{1,6}){1,3}$/i.test(cleaned);
    if (hadExplicitSeatVerb || treatUnresolvedAsNotFound || looksLikeId) {
      return {
        status: 'not-found',
        reason: `No seat matching "${cleaned}" was found in ${venue.name}.`,
        closestSeat: null,
      };
    }
    return { status: 'no-match' };
  }

  // Step 2b: Bare row+seat shorthand without a tier/section prefix (e.g. "p27", "B10", "row H 19")
  if (parts.areaQuery === '') {
    // Dynamically protect any venue tier short code (e.g. "C1", "T1", "LB1") unless
    // the user explicitly qualified with "seat" or "row"
    const matchesTierShortCode = venue.tiers.some(
      (t) => t.shortCode.toLowerCase() === cleaned.toLowerCase(),
    );
    if (matchesTierShortCode && !hadExplicitSeatKeyword) {
      return { status: 'no-match' };
    }

    const rowUpper = parts.row.toUpperCase();
    const primaryTier = findPrimaryTierInVenue(venue);
    const tierOrder = [...venue.tiers].sort((a, b) => {
      if (primaryTier && a.id === primaryTier.id) return -1;
      if (primaryTier && b.id === primaryTier.id) return 1;
      return a.levelIndex - b.levelIndex;
    });

    // Collect EVERY matching seat across all tiers & sections (primary tier first)
    if (parts.number !== null) {
      const allMatched: Seat[] = [];
      for (const tier of tierOrder) {
        const tierMatches = venue.seats.filter(
          (s) =>
            s.tierId === tier.id &&
            s.row.toUpperCase() === rowUpper &&
            s.number === parts.number,
        );
        if (tierMatches.length > 0) {
          const sortedTier = [...tierMatches].sort(
            (a, b) =>
              Math.abs(a.position.x) - Math.abs(b.position.x) ||
              a.id.localeCompare(b.id),
          );
          allMatched.push(...sortedTier);
        }
      }
      if (allMatched.length > 0) {
        return {
          status: 'found',
          seat: allMatched[0]!,
          matchedSeats: allMatched,
          matchKind: 'shorthand',
        };
      }
    }

    // Otherwise check whether the row exists anywhere in the venue
    const allRowSeats = venue.seats.filter(
      (s) => s.row.toUpperCase() === rowUpper,
    );
    if (allRowSeats.length > 0) {
      const preferredTier = tierOrder.find((t) =>
        allRowSeats.some((s) => s.tierId === t.id),
      );
      const scopedRowSeats = preferredTier
        ? allRowSeats.filter((s) => s.tierId === preferredTier.id)
        : allRowSeats;

      if (parts.number === null) {
        // Return center seat of every tier that contains this row
        const rowRepresentatives: Seat[] = [];
        for (const tier of tierOrder) {
          const inTier = allRowSeats.filter((s) => s.tierId === tier.id);
          const rep = pickBestCenteredSeat(inTier);
          if (rep) rowRepresentatives.push(rep);
        }
        const primaryRep = rowRepresentatives[0] ?? pickBestCenteredSeat(scopedRowSeats);
        if (primaryRep) {
          return {
            status: 'found',
            seat: primaryRep,
            matchedSeats:
              rowRepresentatives.length > 0 ? rowRepresentatives : [primaryRep],
            matchKind: 'fuzzy',
          };
        }
      } else {
        let minNum = Number.POSITIVE_INFINITY;
        let maxNum = Number.NEGATIVE_INFINITY;
        for (const s of scopedRowSeats) {
          if (s.number < minNum) minNum = s.number;
          if (s.number > maxNum) maxNum = s.number;
        }
        const closestSeat = pickClosestNumberSeat(scopedRowSeats, parts.number);
        const areaLabel = preferredTier?.name ?? venue.name;
        return {
          status: 'not-found',
          reason: `Seat ${parts.number} is out of range for ${areaLabel} Row ${parts.row} (valid seats: ${minNum}–${maxNum}).`,
          closestSeat,
        };
      }
    }

    if (
      hadExplicitSeatKeyword ||
      treatUnresolvedAsNotFound ||
      parts.looksLikeSeatSpec
    ) {
      return {
        status: 'not-found',
        reason: `Row ${parts.row} was not found in ${venue.name}.`,
        closestSeat: null,
      };
    }
    return { status: 'no-match' };
  }

  const area = matchArea(parts.areaQuery, venue);
  if (!area) {
    if (
      hadExplicitSeatVerb ||
      treatUnresolvedAsNotFound ||
      parts.looksLikeSeatSpec
    ) {
      return {
        status: 'not-found',
        reason: `No tier or section matching "${parts.areaQuery}" exists in ${venue.name}.`,
        closestSeat: null,
      };
    }
    return { status: 'no-match' };
  }

  const rowSeats = area.seats.filter(
    (s) => s.row.toUpperCase() === parts.row.toUpperCase(),
  );

  if (rowSeats.length === 0) {
    const distinctRows = [...new Set(area.seats.map((s) => s.row))];
    const rowPreview =
      distinctRows.length <= 6
        ? distinctRows.join(', ')
        : `${distinctRows[0]}–${distinctRows[distinctRows.length - 1]}`;
    return {
      status: 'not-found',
      reason: `Row ${parts.row} does not exist in ${area.label} (valid rows: ${rowPreview}).`,
      closestSeat: pickBestCenteredSeat(area.seats),
    };
  }

  if (parts.number === null) {
    const centerSeat = pickBestCenteredSeat(rowSeats);
    if (!centerSeat) {
      return {
        status: 'not-found',
        reason: `No seats found in ${area.label} Row ${parts.row}.`,
        closestSeat: null,
      };
    }
    return {
      status: 'found',
      seat: centerSeat,
      matchedSeats: [centerSeat],
      matchKind: 'fuzzy',
    };
  }

  const exactNumSeats = rowSeats.filter((s) => s.number === parts.number);
  if (exactNumSeats.length === 0) {
    let minNum = Number.POSITIVE_INFINITY;
    let maxNum = Number.NEGATIVE_INFINITY;
    for (const s of rowSeats) {
      if (s.number < minNum) minNum = s.number;
      if (s.number > maxNum) maxNum = s.number;
    }
    const closestSeat = pickClosestNumberSeat(rowSeats, parts.number);
    return {
      status: 'not-found',
      reason: `Seat ${parts.number} is out of range for ${area.label} Row ${parts.row} (valid seats: ${minNum}–${maxNum}).`,
      closestSeat,
    };
  }

  const sortedExact = [...exactNumSeats].sort(
    (a, b) =>
      Math.abs(a.position.x) - Math.abs(b.position.x) ||
      a.id.localeCompare(b.id),
  );
  return {
    status: 'found',
    seat: sortedExact[0]!,
    matchedSeats: sortedExact,
    matchKind: area.exact ? 'shorthand' : 'fuzzy',
  };
}

/**
 * Pure live-search helper returning matching seats along with any exact-to-aggregated
 * ticket mapping metadata for downsampled venues. Safe to invoke on every keystroke.
 */
export function findSeatMatchPreview(
  rawQuery: string,
  venue: VenueDefinition,
  maxResults = 16,
): SeatMatchPreview {
  const trimmed = normalizeWhitespace(rawQuery);
  if (trimmed.length < 2) {
    return { seats: [], aggregatedMapping: null };
  }

  const results: Seat[] = [];
  const seen = new Set<string>();
  const push = (seat: Seat): void => {
    if (seen.has(seat.id) || results.length >= maxResults) return;
    seen.add(seat.id);
    results.push(seat);
  };

  let aggregatedMapping: AggregatedSeatMappingInfo | null = null;
  const outcome = resolveSeatExpression(trimmed, venue, false);
  if (outcome.status === 'found') {
    for (const seat of outcome.matchedSeats) {
      push(seat);
    }
    if (outcome.aggregatedMapping) {
      aggregatedMapping = outcome.aggregatedMapping;
    }
  }

  // Also include raw seat-ID prefix matches when typing a hyphenated ID (e.g. "ST-P-2" -> ST-P-02, ST-P-20..29)
  // Skip when an aggregated stadium ticket already resolved so we never mix aggregated and raw-ID matches.
  if (
    !aggregatedMapping &&
    results.length < maxResults &&
    trimmed.includes('-') &&
    /^[a-z0-9-]+$/i.test(trimmed)
  ) {
    const upperPrefix = trimmed.toUpperCase();
    const canonPrefix = normalizeSeatId(trimmed);
    if (canonPrefix.length >= 3) {
      for (const seat of venue.seats) {
        if (
          seat.id.toUpperCase().startsWith(upperPrefix) ||
          normalizeSeatId(seat.id).startsWith(canonPrefix)
        ) {
          push(seat);
          if (results.length >= maxResults) break;
        }
      }
    }
  }

  return { seats: results, aggregatedMapping };
}

/**
 * Pure live-search helper returning all matching seats for a seat query
 * (exact ID, aggregated stadium ticket, bare row+seat shorthand across all tiers, or area + row + seat).
 * Safe to invoke on every keystroke in Ctrl+K without side effects.
 */
export function findSeatMatches(
  rawQuery: string,
  venue: VenueDefinition,
  maxResults = 16,
): readonly Seat[] {
  return findSeatMatchPreview(rawQuery, venue, maxResults).seats;
}

function findPrimaryTierInVenue(venue: VenueDefinition): VenueTierMeta | null {
  if (venue.tiers.length === 0) return null;
  const defaultSeat = venue.seats.find((s) => s.id === venue.defaultSeatId);
  if (defaultSeat) {
    const tier = venue.tiers.find((t) => t.id === defaultSeat.tierId);
    if (tier) return tier;
  }
  return venue.tiers[0]!;
}

function formatSeatShorthand(seat: Seat, venue: VenueDefinition): string {
  const tier = venue.tiers.find((t) => t.id === seat.tierId);
  if (tier) {
    return `${tier.name} ${seat.row}${seat.number}`;
  }
  return seat.id;
}

export function buildSuggestedQueries(ctx: QueryContext): readonly string[] {
  const suggestions: string[] = [];
  const seen = new Set<string>();
  const pushUnique = (q: string): void => {
    const key = q.trim().toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    suggestions.push(q.trim());
  };

  const { venue } = ctx;
  const defaultSeat =
    venue.seats.find((s) => s.id === venue.defaultSeatId) ??
    venue.seats[0] ??
    null;

  // 1. Concrete seat shorthand from active venue (preferring real-world ticket example on downsampled stadiums)
  if (venue.seatLookupAggregation?.sampleQuery) {
    pushUnique(venue.seatLookupAggregation.sampleQuery);
  } else if (defaultSeat) {
    pushUnique(formatSeatShorthand(defaultSeat, venue));
  }

  // 2. Compare two distinct real seats (preferring contrasting tiers)
  if (defaultSeat && venue.seats.length >= 2) {
    const contrastingSeat =
      venue.seats.find(
        (s) => s.id !== defaultSeat.id && s.tierId !== defaultSeat.tierId,
      ) ?? venue.seats.find((s) => s.id !== defaultSeat.id);
    if (contrastingSeat) {
      pushUnique(`compare ${defaultSeat.id} vs ${contrastingSeat.id}`);
    }
  }

  // 3. Acoustic / availability recommendation tailored to context
  const eventMap = getValidEventMap(ctx);
  const hasAvailableSeat =
    eventMap !== null &&
    venue.seats.some((s) => eventMap.seatStates[s.id]?.status === 'available');
  if (hasAvailableSeat) {
    pushUnique('best available seat');
  } else {
    pushUnique('best acoustics');
  }

  // 4. Venue-specific physical acoustic control (strictly gated by capabilities)
  if (venue.enclosureType === 'retractable-roof') {
    pushUnique('open roof');
  } else if (venue.canopy !== null) {
    const span = venue.canopy.maxHeightM - venue.canopy.minHeightM;
    const rawTarget =
      span >= 2
        ? Math.round(venue.canopy.minHeightM + span * 0.25)
        : round2(venue.canopy.minHeightM);
    const targetM = clamp(
      rawTarget,
      venue.canopy.minHeightM,
      venue.canopy.maxHeightM,
    );
    pushUnique(`canopy ${targetM}m`);
  } else if (venue.dimensions.reverbChamberVolumeM3 > 0) {
    pushUnique('open chambers');
  }

  // 5. Real acoustic preset from active venue
  if (venue.acousticPresets.length > 0) {
    const preset = venue.acousticPresets[1] ?? venue.acousticPresets[0]!;
    const suffix = /\bmode\b/i.test(preset.name) ? '' : ' mode';
    pushUnique(`${preset.name}${suffix}`);
  }

  // 6. Switch venue, audio track, or venue-supported sightline recommendation
  const otherVenue = ctx.availableVenues.find((v) => v.id !== venue.id);
  if (otherVenue) {
    pushUnique(`switch to ${otherVenue.name}`);
  } else if (ctx.availableTracks && ctx.availableTracks.length > 0) {
    const track = ctx.availableTracks[0]!;
    pushUnique(`play ${track.composer ?? track.title}`);
  } else if (venue.seats.some((s) => s.sightline.quality === 'rear-stage')) {
    pushUnique('behind the orchestra');
  } else if (venue.seats.some((s) => s.sightline.underOverhang)) {
    pushUnique('under balcony');
  } else {
    pushUnique('show sound rays');
  }

  // Top up deterministically to 5–6 suggestions using universal safe commands
  const fallbacks = [
    'best acoustics',
    'best center view',
    'front row',
    'show sound rays',
    'show heatmap',
    'reset overview',
  ];
  for (const fb of fallbacks) {
    if (suggestions.length >= 6) break;
    pushUnique(fb);
  }

  return suggestions.slice(0, 6);
}

function buildGuidanceText(ctx: QueryContext): string {
  const tier = findPrimaryTierInVenue(ctx.venue);
  const tierHint = ctx.venue.seatLookupAggregation?.sampleQuery
    ? `e.g. "${ctx.venue.seatLookupAggregation.sampleQuery}"`
    : tier
      ? `e.g. "${tier.name}"`
      : 'any section';
  const hasEventMap = getValidEventMap(ctx) !== null;
  const capabilities: string[] = [
    `jump to a seat (${tierHint})`,
    'compare two seats',
    hasEventMap
      ? 'find best acoustics or cheapest available'
      : 'find best acoustics or sightlines',
  ];
  if (ctx.venue.enclosureType === 'retractable-roof') {
    capabilities.push('open/close the retractable roof');
  }
  if (ctx.venue.canopy !== null) {
    capabilities.push('adjust the acoustic canopy');
  }
  if (ctx.venue.acousticPresets.length > 0) {
    capabilities.push('switch acoustic presets');
  }
  if (ctx.availableVenues.length > 1) {
    capabilities.push('switch venues');
  }
  capabilities.push('toggle overlays or control audio');
  return `Try asking ${ctx.venue.name} to ${capabilities.join(', ')}.`;
}

function makeNotFound(
  rawQuery: string,
  reason: string,
  ctx: QueryContext,
  closestSeat: Seat | null = null,
  extraSuggestions: readonly string[] = [],
): NotFoundIntent {
  const merged: string[] = [];
  const seen = new Set<string>();
  const add = (s: string): void => {
    const key = s.trim().toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    merged.push(s.trim());
  };

  if (closestSeat) {
    add(closestSeat.id);
  }
  for (const s of extraSuggestions) {
    add(s);
  }
  for (const s of buildSuggestedQueries(ctx)) {
    if (merged.length >= 5) break;
    add(s);
  }

  return {
    type: 'not-found',
    rawQuery,
    reason,
    closestSeat,
    suggestions: merged.slice(0, 5),
    summary: closestSeat
      ? `${reason} Closest valid seat: ${closestSeat.label} (${closestSeat.id}).`
      : reason,
  };
}

function parseHelp(rawQuery: string, ctx: QueryContext): HelpIntent | null {
  const trimmed = normalizeWhitespace(rawQuery);
  const norm = normalizeText(trimmed);

  if (
    trimmed.length === 0 ||
    trimmed === '?' ||
    /^(?:help|commands|examples|usage|what can i ask|what can i do|how to use|list commands)$/.test(
      norm,
    )
  ) {
    const examples = buildSuggestedQueries(ctx);
    const guidance = buildGuidanceText(ctx);
    return {
      type: 'help',
      rawQuery,
      guidance,
      examples,
      summary: guidance,
    };
  }
  return null;
}

function parseToggleOverlay(
  rawQuery: string,
): ToggleOverlayIntent | null {
  const norm = normalizeText(rawQuery);

  // Sound rays
  if (/\b(?:sound\s+rays?|acoustic\s+rays?|rays?)\b/.test(norm)) {
    if (/^(?:show|enable|display|turn on|open|activate)\b/.test(norm) || /\bon$/.test(norm)) {
      return {
        type: 'toggle-overlay',
        rawQuery,
        target: 'sound-rays',
        action: 'show',
        enabled: true,
        summary: 'Showing 3D acoustic ray paths.',
      };
    }
    if (/^(?:hide|disable|clear|remove|turn off|close)\b/.test(norm) || /\boff$/.test(norm)) {
      return {
        type: 'toggle-overlay',
        rawQuery,
        target: 'sound-rays',
        action: 'hide',
        enabled: false,
        summary: 'Hiding 3D acoustic ray paths.',
      };
    }
    if (/^(?:toggle\s+)?(?:sound\s+rays?|acoustic\s+rays?|rays?)$/.test(norm)) {
      return {
        type: 'toggle-overlay',
        rawQuery,
        target: 'sound-rays',
        action: 'toggle',
        enabled: null,
        summary: 'Toggling 3D acoustic ray paths.',
      };
    }
  }

  // Acoustic heatmap
  if (/\b(?:heat\s?map|acoustic\s+map)\b/.test(norm)) {
    if (/^(?:show|enable|display|turn on|open|activate)\b/.test(norm) || /\bon$/.test(norm)) {
      return {
        type: 'toggle-overlay',
        rawQuery,
        target: 'heatmap',
        action: 'show',
        enabled: true,
        summary: 'Showing venue acoustic heatmap.',
      };
    }
    if (/^(?:hide|disable|clear|remove|turn off|close)\b/.test(norm) || /\boff$/.test(norm)) {
      return {
        type: 'toggle-overlay',
        rawQuery,
        target: 'heatmap',
        action: 'hide',
        enabled: false,
        summary: 'Hiding venue acoustic heatmap.',
      };
    }
    if (/^(?:toggle\s+)?(?:acoustic\s+)?(?:heat\s?map|acoustic\s+map)$/.test(norm)) {
      return {
        type: 'toggle-overlay',
        rawQuery,
        target: 'heatmap',
        action: 'toggle',
        enabled: null,
        summary: 'Toggling venue acoustic heatmap.',
      };
    }
  }

  // Overview camera / reset camera
  if (
    /^(?:reset\s+overview|overview\s+camera|reset\s+camera|reset\s+view|overview|hall\s+overview|venue\s+overview|stadium\s+overview|arena\s+overview|exit\s+seat|leave\s+seat|camera\s+overview|show\s+overview)$/.test(
      norm,
    )
  ) {
    return {
      type: 'toggle-overlay',
      rawQuery,
      target: 'overview-camera',
      action: 'reset',
      enabled: true,
      summary: 'Resetting camera to venue overview.',
    };
  }

  return null;
}

function matchTrack(
  query: string,
  tracks: readonly QueryTrackSummary[],
  options: { readonly bareFallback?: boolean } = {},
): QueryTrackSummary | null {
  const normQuery = normalizeText(query);
  const queryTokens = tokenize(query).filter((t) => !STOPWORDS.has(t));
  if (!normQuery || queryTokens.length === 0 || tracks.length === 0) {
    return null;
  }

  let bestTrack: QueryTrackSummary | null = null;
  let bestScore = 0;

  for (const track of tracks) {
    const normId = normalizeText(track.id);
    const normTitle = normalizeText(track.title);
    const normComposer = normalizeText(track.composer ?? '');

    if (
      normQuery === normId ||
      normQuery === normTitle ||
      (normComposer.length > 0 && normQuery === normComposer)
    ) {
      return track;
    }

    if (options.bareFallback) {
      const hasDistinctiveAlpha = queryTokens.some(
        (t) =>
          /^[a-z]{3,}$/.test(t) &&
          !GENERIC_TRACK_TOKENS.has(t),
      );
      if (!hasDistinctiveAlpha) continue;
    }

    const combinedTokens = [
      ...new Set([
        ...tokenize(track.id),
        ...tokenize(track.title),
        ...tokenize(track.composer ?? ''),
      ]),
    ].filter((t) => !STOPWORDS.has(t));

    let matched = 0;
    let totalScore = 0;
    for (const qt of queryTokens) {
      let tokenBest = 0;
      for (const ct of combinedTokens) {
        const s = matchSingleToken(qt, ct);
        if (s > tokenBest) tokenBest = s;
      }
      if (tokenBest > 0) {
        matched++;
        totalScore += tokenBest;
      }
    }

    if (matched === 0) continue;
    const coverage = totalScore / queryTokens.length;
    // Require strong coverage of requested tokens
    if (coverage < 0.65) continue;

    const composerBonus =
      normComposer.length > 0 &&
      queryTokens.some((qt) => tokenize(normComposer).includes(qt))
        ? 10
        : 0;
    const score = coverage * 80 + composerBonus + (matched / combinedTokens.length) * 10;

    if (score > bestScore) {
      bestScore = score;
      bestTrack = track;
    }
  }

  return bestTrack;
}

function parseAudioControl(
  rawQuery: string,
  ctx: QueryContext,
): AudioControlIntent | NotFoundIntent | null {
  const norm = normalizeText(rawQuery);

  // Bare play / resume
  if (/^(?:play|play audio|play music|play track|resume|resume audio|start audio|start playback|unpause)$/.test(norm)) {
    return {
      type: 'audio-control',
      rawQuery,
      command: 'play',
      track: null,
      summary: 'Starting audio playback.',
    };
  }

  // Pause / stop
  if (/^(?:pause|pause audio|pause music|stop|stop audio|stop music|stop playback|mute|mute audio)$/.test(norm)) {
    return {
      type: 'audio-control',
      rawQuery,
      command: 'pause',
      track: null,
      summary: 'Pausing audio playback.',
    };
  }

  // Dry / bypass hall acoustics
  if (
    /^(?:dry|dry audio|dry signal|dry mode|anechoic|bypass|bypass hall|bypass reverb|bypass acoustics|disable hall|disable hall acoustics|turn off hall|hall off|wet off)$/.test(
      norm,
    )
  ) {
    return {
      type: 'audio-control',
      rawQuery,
      command: 'set-dry',
      track: null,
      summary: 'Switching to dry anechoic audio (hall acoustics bypassed).',
    };
  }

  // Wet / hall acoustics (guard against "best hall acoustics" recommendation!)
  if (
    /^(?:wet|wet audio|wet signal|wet mode|hall acoustics|hall reverb|enable hall|enable hall acoustics|enable acoustics|turn on hall|hall on|spatial audio|room acoustics)$/.test(
      norm,
    )
  ) {
    return {
      type: 'audio-control',
      rawQuery,
      command: 'set-wet',
      track: null,
      summary: 'Enabling spatial hall acoustics (wet audio).',
    };
  }

  // Explicit track request: "play <track>", "listen to <track>", "track <track>"
  const trackMatch = rawQuery
    .trim()
    .match(/^(?:play|listen\s+to|load\s+track|select\s+track|switch\s+track\s+to|track)\s+(.+)$/i);
  if (trackMatch) {
    const requested = trackMatch[1]!.trim();
    const tracks = ctx.availableTracks ?? [];
    const found = matchTrack(requested, tracks);
    if (found) {
      const label = found.composer
        ? `${found.title} — ${found.composer}`
        : found.title;
      return {
        type: 'audio-control',
        rawQuery,
        command: 'select-track',
        track: found,
        summary: `Playing track: ${label}.`,
      };
    }

    const trackSuggestions = tracks
      .slice(0, 3)
      .map((t) => `play ${t.composer ?? t.title}`);
    const reason =
      tracks.length === 0
        ? `No audio tracks are loaded to play "${requested}".`
        : `No audio track matching "${requested}" was found.`;
    return makeNotFound(rawQuery, reason, ctx, null, trackSuggestions);
  }

  return null;
}

function matchAcousticPreset(
  rawQuery: string,
  presets: readonly AcousticPreset[],
  options: { readonly allowDescriptionMatch?: boolean } = {},
): AcousticPreset | null {
  if (presets.length === 0) return null;

  const rawNorm = normalizeText(rawQuery);
  const rawTokens = tokenize(rawQuery);
  const strippedTokens = rawTokens.filter((t) => !PRESET_FILLER_WORDS.has(t));
  const effectiveTokens =
    strippedTokens.length > 0 ? strippedTokens : rawTokens;
  const effectiveNorm = effectiveTokens.join(' ');
  const hadExplicitPresetKeyword = rawTokens.some(
    (t) => t === 'mode' || t === 'preset' || t === 'profile',
  );

  if (!effectiveNorm) return null;

  // Reject bare generic single words like "open", "closed", "concert", "stadium", "arena"
  if (
    !hadExplicitPresetKeyword &&
    !options.allowDescriptionMatch &&
    effectiveTokens.length === 1 &&
    GENERIC_PRESET_SINGLE_WORDS.has(effectiveTokens[0]!)
  ) {
    return null;
  }

  let bestPreset: AcousticPreset | null = null;
  let bestScore = 0;
  let tie = false;

  for (const preset of presets) {
    const normId = normalizeText(preset.id);
    const normName = normalizeText(preset.name);

    if (
      rawNorm === normId ||
      rawNorm === normName ||
      effectiveNorm === normId ||
      effectiveNorm === normName
    ) {
      return preset;
    }

    const nameAndIdTokens = [
      ...new Set([...tokenize(preset.id), ...tokenize(preset.name)]),
    ].filter((t) => !STOPWORDS.has(t));

    // Direct token score against id + name
    let score = scoreTokenMatch(effectiveTokens, nameAndIdTokens);

    // Also allow matching when all query tokens are present in name/id (e.g. "chamber" -> "Chamber & Recital")
    if (score === 0 && effectiveTokens.length === 1) {
      const qt = effectiveTokens[0]!;
      if (
        qt.length >= 2 &&
        nameAndIdTokens.some((ct) => matchSingleToken(qt, ct) >= 0.8)
      ) {
        score = 68;
      }
    }

    // Secondary match against soundSourceMode / description only when explicit preset/mode word or enabled
    if (score === 0 && (hadExplicitPresetKeyword || options.allowDescriptionMatch)) {
      const descTokens = [
        ...new Set([
          ...tokenize(preset.description),
          ...tokenize(preset.soundSourceMode),
        ]),
      ].filter((t) => !STOPWORDS.has(t));
      const descScore = scoreTokenMatch(effectiveTokens, descTokens);
      if (descScore >= 55) {
        score = descScore * 0.7;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestPreset = preset;
      tie = false;
    } else if (score === bestScore && score > 0) {
      tie = true;
    }
  }

  // Require high confidence and no ambiguous tie on bare fallback
  if (tie && !hadExplicitPresetKeyword) return null;
  return bestScore >= 58 ? bestPreset : null;
}

function parseRatioValue(raw: string): number | null {
  const pctMatch = raw.match(/(-?\d+(?:\.\d+)?)\s*%/);
  if (pctMatch) {
    return Number.parseFloat(pctMatch[1]!) / 100;
  }
  const numMatch = raw.match(/(?:^|\s)(-?\d+(?:\.\d+)?)(?:\s|$)/);
  if (numMatch) {
    return Number.parseFloat(numMatch[1]!);
  }
  return null;
}

function parseAdjustAcoustics(
  rawQuery: string,
  ctx: QueryContext,
): AdjustAcousticsIntent | SetAcousticPresetIntent | null {
  const norm = normalizeText(rawQuery);
  const { venue } = ctx;

  // 1. Canopy controls
  if (/\bcanopy\b/.test(norm)) {
    if (venue.canopy === null) {
      const notice = `${venue.name} does not have an adjustable acoustic canopy.`;
      return {
        type: 'adjust-acoustics',
        rawQuery,
        patch: {},
        supported: false,
        clamped: false,
        notice,
        summary: notice,
      };
    }

    const { minHeightM, maxHeightM, defaultHeightM } = venue.canopy;
    const heightMatch = rawQuery.match(
      /(-?\d+(?:\.\d+)?)\s*(?:m|meters?|metres?)?\b/i,
    );

    if (heightMatch) {
      const requested = Number.parseFloat(heightMatch[1]!);
      const clampedVal = round2(clamp(requested, minHeightM, maxHeightM));
      const clamped = requested < minHeightM || requested > maxHeightM;
      const notice = clamped
        ? `Clamped canopy height from ${requested} m to valid range ${minHeightM}–${maxHeightM} m (${clampedVal} m).`
        : null;
      return {
        type: 'adjust-acoustics',
        rawQuery,
        patch: { canopyHeightM: clampedVal },
        supported: true,
        clamped,
        notice,
        summary: clamped
          ? `Canopy set to ${clampedVal} m (clamped to ${minHeightM}–${maxHeightM} m).`
          : `Setting acoustic canopy height to ${clampedVal} m.`,
      };
    }

    if (/\b(?:lower|drop|down|low|min|minimum|lowest|descend)\b/.test(norm)) {
      return {
        type: 'adjust-acoustics',
        rawQuery,
        patch: { canopyHeightM: minHeightM },
        supported: true,
        clamped: false,
        notice: null,
        summary: `Lowering acoustic canopy to ${minHeightM} m.`,
      };
    }

    if (/\b(?:raise|lift|up|high|elevate|max|maximum|highest|ascend)\b/.test(norm)) {
      return {
        type: 'adjust-acoustics',
        rawQuery,
        patch: { canopyHeightM: maxHeightM },
        supported: true,
        clamped: false,
        notice: null,
        summary: `Raising acoustic canopy to ${maxHeightM} m.`,
      };
    }

    if (/\b(?:reset|default|standard|normal)\b/.test(norm)) {
      return {
        type: 'adjust-acoustics',
        rawQuery,
        patch: { canopyHeightM: defaultHeightM },
        supported: true,
        clamped: false,
        notice: null,
        summary: `Resetting acoustic canopy to default height (${defaultHeightM} m).`,
      };
    }

    return {
      type: 'adjust-acoustics',
      rawQuery,
      patch: { canopyHeightM: defaultHeightM },
      supported: true,
      clamped: false,
      notice: null,
      summary: `Acoustic canopy range is ${minHeightM}–${maxHeightM} m (default ${defaultHeightM} m).`,
    };
  }

  // 2. Roof controls vs roof presets ("roof open"/"roof closed" -> preset if venue defines one, else direct control)
  if (/\broof\b/.test(norm)) {
    const isImperativeRoofControl =
      /^(?:open|close|shut|retract|cover|uncover)\s+(?:the\s+)?roof\b/.test(
        norm,
      );
    const hasExplicitPresetWord = /\b(?:mode|preset|profile)\b/.test(norm);

    // If phrased as preset ("roof open", "roof closed", "roof open mode"), check venue presets first
    if (!isImperativeRoofControl || hasExplicitPresetWord) {
      const matchedPreset = matchAcousticPreset(rawQuery, venue.acousticPresets);
      if (matchedPreset) {
        return {
          type: 'set-acoustic-preset',
          rawQuery,
          preset: matchedPreset,
          summary: `Applying acoustic preset: ${matchedPreset.name}.`,
        };
      }
    }

    let targetRatio: number | null = null;
    const explicitRatio = parseRatioValue(rawQuery);
    if (explicitRatio !== null) {
      targetRatio = explicitRatio;
    } else if (/\bhalf\b/.test(norm)) {
      targetRatio = 0.5;
    } else if (/\b(?:open|retract|uncover)\b/.test(norm)) {
      targetRatio = 1;
    } else if (/\b(?:close|closed|shut|cover)\b/.test(norm)) {
      targetRatio = 0;
    }

    if (targetRatio !== null) {
      if (venue.enclosureType !== 'retractable-roof') {
        const notice = `${venue.name} has a fixed enclosure (${venue.enclosureType}) without a retractable roof.`;
        return {
          type: 'adjust-acoustics',
          rawQuery,
          patch: {},
          supported: false,
          clamped: false,
          notice,
          summary: notice,
        };
      }

      const clampedRatio = round2(clamp(targetRatio, 0, 1));
      const clamped = targetRatio < 0 || targetRatio > 1;
      const notice = clamped
        ? `Clamped roof open ratio to valid range 0–100% (${Math.round(clampedRatio * 100)}%).`
        : null;
      const summary =
        clampedRatio === 1
          ? `Opening retractable roof at ${venue.name}.`
          : clampedRatio === 0
            ? `Closing retractable roof at ${venue.name}.`
            : `Setting retractable roof openness to ${Math.round(clampedRatio * 100)}%.`;

      return {
        type: 'adjust-acoustics',
        rawQuery,
        patch: { roofOpenRatio: clampedRatio },
        supported: true,
        clamped,
        notice,
        summary,
      };
    }
  }

  // 3. Coupled reverberation chamber door controls (distinguished from singular "chamber mode" preset!)
  const mentionsChamberControl =
    /\bchambers\b/.test(norm) ||
    /\b(?:reverb|reverberation)\s+chambers?\b/.test(norm) ||
    /\bchamber\s+doors?\b/.test(norm) ||
    /\b(?:open|close|shut)\s+(?:the\s+)?chambers?\b/.test(norm);

  if (mentionsChamberControl) {
    if (venue.dimensions.reverbChamberVolumeM3 <= 0) {
      const notice = `${venue.name} does not have coupled reverberation chambers.`;
      return {
        type: 'adjust-acoustics',
        rawQuery,
        patch: {},
        supported: false,
        clamped: false,
        notice,
        summary: notice,
      };
    }

    const explicitRatio = parseRatioValue(rawQuery);
    let targetRatio: number | null = explicitRatio;
    if (targetRatio === null) {
      if (/\bhalf\b/.test(norm)) {
        targetRatio = 0.5;
      } else if (/\b(?:open|enable|on)\b/.test(norm)) {
        targetRatio = 1;
      } else if (/\b(?:close|closed|shut|disable|off)\b/.test(norm)) {
        targetRatio = 0;
      }
    }

    if (targetRatio !== null) {
      const clampedRatio = round2(clamp(targetRatio, 0, 1));
      const clamped = targetRatio < 0 || targetRatio > 1;
      return {
        type: 'adjust-acoustics',
        rawQuery,
        patch: { chamberDoorOpenness: clampedRatio },
        supported: true,
        clamped,
        notice: clamped
          ? `Clamped reverberation chamber door openness to 0–100%.`
          : null,
        summary:
          clampedRatio === 1
            ? 'Opening coupled reverberation chambers (100%).'
            : clampedRatio === 0
              ? 'Closing coupled reverberation chambers (0%).'
              : `Setting reverberation chamber openness to ${Math.round(clampedRatio * 100)}%.`,
      };
    }
  }

  // 4. Acoustic banner / curtain controls
  if (/\b(?:banners?|drapes?|curtains?)\b/.test(norm)) {
    const explicitRatio = parseRatioValue(rawQuery);
    let targetRatio: number | null = explicitRatio;
    if (targetRatio === null) {
      if (/\b(?:deploy|drop|lower|extend|enable|show|on|down)\b/.test(norm)) {
        targetRatio = 1;
      } else if (
        /\b(?:retract|raise|stow|hide|remove|disable|off|up)\b/.test(norm)
      ) {
        targetRatio = 0;
      }
    }

    if (targetRatio !== null) {
      const clampedRatio = round2(clamp(targetRatio, 0, 1));
      const clamped = targetRatio < 0 || targetRatio > 1;
      return {
        type: 'adjust-acoustics',
        rawQuery,
        patch: { bannerAbsorption: clampedRatio },
        supported: true,
        clamped,
        notice: clamped
          ? `Clamped acoustic banner absorption to 0–100%.`
          : null,
        summary:
          clampedRatio === 1
            ? 'Deploying acoustic absorption banners (100%).'
            : clampedRatio === 0
              ? 'Retracting acoustic absorption banners (0%).'
              : `Setting acoustic banners to ${Math.round(clampedRatio * 100)}%.`,
      };
    }
  }

  return null;
}

function parseCompareSeats(
  rawQuery: string,
  ctx: QueryContext,
): CompareSeatsIntent | NotFoundIntent | null {
  const trimmed = normalizeWhitespace(rawQuery).replace(/[?!.;]+$/g, '').trim();

  let leftExpr: string | null = null;
  let rightExpr: string | null = null;

  const explicitCompare = trimmed.match(
    /^(?:compare|a\/b|ab|diff)\s+(.+?)\s+(?:and|vs\.?|versus|with|to|&)\s+(.+)$/i,
  );
  if (explicitCompare) {
    leftExpr = explicitCompare[1]!.trim();
    rightExpr = explicitCompare[2]!.trim();
  } else {
    const commaCompare = trimmed.match(
      /^(?:compare|a\/b|ab|diff)\s+([^,]+?)\s*,\s*(.+)$/i,
    );
    if (commaCompare) {
      leftExpr = commaCompare[1]!.trim();
      rightExpr = commaCompare[2]!.trim();
    } else {
      const vsCompare = trimmed.match(/^(.+?)\s+(?:vs\.?|versus)\s+(.+)$/i);
      if (vsCompare) {
        leftExpr = vsCompare[1]!.trim();
        rightExpr = vsCompare[2]!.trim();
      }
    }
  }

  if (!leftExpr || !rightExpr) return null;

  const resA = resolveSeatExpression(leftExpr, ctx.venue, true);
  const resB = resolveSeatExpression(rightExpr, ctx.venue, true);

  if (resA.status === 'found' && resB.status === 'found') {
    const descA = resA.aggregatedMapping
      ? `${resA.aggregatedMapping.queriedLabel} (→ ${resA.seat.id})`
      : `${resA.seat.label} (${resA.seat.id})`;
    const descB = resB.aggregatedMapping
      ? `${resB.aggregatedMapping.queriedLabel} (→ ${resB.seat.id})`
      : `${resB.seat.label} (${resB.seat.id})`;
    return {
      type: 'compare-seats',
      rawQuery,
      seatA: resA.seat,
      seatB: resB.seat,
      summary: `Comparing ${descA} vs ${descB}.`,
    };
  }

  const errors: string[] = [];
  let closestSeat: Seat | null = null;
  if (resA.status !== 'found') {
    errors.push(
      resA.status === 'not-found'
        ? resA.reason
        : `Could not resolve "${leftExpr}".`,
    );
    if (resA.status === 'not-found' && resA.closestSeat) {
      closestSeat = resA.closestSeat;
    }
  }
  if (resB.status !== 'found') {
    errors.push(
      resB.status === 'not-found'
        ? resB.reason
        : `Could not resolve "${rightExpr}".`,
    );
    if (!closestSeat && resB.status === 'not-found' && resB.closestSeat) {
      closestSeat = resB.closestSeat;
    }
  }

  return makeNotFound(rawQuery, errors.join(' '), ctx, closestSeat);
}

interface RecommendationDetection {
  readonly criterion: RecommendationCriterion;
  readonly availableOnly: boolean;
  readonly tierFilterId: VenueTierId | null;
  readonly sectionFilterId: string | null;
  readonly unresolvedScopeClause: string | null;
}

const NON_LOCATION_SCOPE_PHRASES = new Set([
  'sale',
  'music',
  'orchestra',
  'symphony',
  'concert',
  'acoustics',
  'sound',
  'audio',
  'sightlines',
  'sightline',
  'view',
  'me',
  'us',
  'this venue',
  'this hall',
  'this stadium',
  'venue',
  'hall',
  'stadium',
  'arena',
]);

function extractOptionalTierFilter(
  rawQuery: string,
  matchedPhrase: string,
  venue: VenueDefinition,
): {
  readonly tierId: VenueTierId | null;
  readonly sectionId: string | null;
  readonly unresolvedClause: string | null;
} {
  // Strip the matched recommendation phrase so words like "balcony" in "under balcony"
  // are never mistaken for a tier named "Balcony".
  const remainder = normalizeWhitespace(
    rawQuery
      .replace(new RegExp(matchedPhrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), ' ')
      .replace(/[?!.;,]+$/g, ''),
  );
  if (!remainder) {
    return { tierId: null, sectionId: null, unresolvedClause: null };
  }

  // Check explicit "in <area>" / "at <area>" / "on <area>" clause first
  const scoped = remainder.match(/\b(?:in|at|on|for)\s+(?:the\s+)?(.+)$/i);
  if (scoped) {
    const clause = scoped[1]!.replace(/[?!.;,]+$/g, '').trim();
    const normClause = normalizeText(clause);
    if (clause && !NON_LOCATION_SCOPE_PHRASES.has(normClause)) {
      const area = matchArea(clause, venue);
      if (area) {
        return {
          tierId: area.tierId,
          sectionId: area.sectionId,
          unresolvedClause: null,
        };
      }
      // Explicit location qualifier like "in Circle 1" on National Stadium must fail visibly
      if (/\b(?:in|at|on)\b/i.test(scoped[0]!)) {
        return { tierId: null, sectionId: null, unresolvedClause: clause };
      }
    }
  }

  // Also check if a full tier name or shortCode appears in the remaining query text
  const normRemainder = normalizeText(remainder);
  const remainderTokens = new Set(tokenize(remainder));

  const matchedTiers: { tier: VenueTierMeta; specificity: number }[] = [];
  for (const tier of venue.tiers) {
    const normName = normalizeText(tier.name);
    if (
      normName.length >= 3 &&
      new RegExp(`\\b${normName.replace(/\s+/g, '\\s+')}\\b`).test(normRemainder)
    ) {
      matchedTiers.push({ tier, specificity: normName.length });
      continue;
    }
    const normShort = normalizeText(tier.shortCode);
    if (normShort.length >= 2 && remainderTokens.has(normShort)) {
      matchedTiers.push({ tier, specificity: normShort.length });
    }
  }

  if (matchedTiers.length === 0) {
    return { tierId: null, sectionId: null, unresolvedClause: null };
  }
  matchedTiers.sort((a, b) => b.specificity - a.specificity);
  return {
    tierId: matchedTiers[0]!.tier.id,
    sectionId: null,
    unresolvedClause: null,
  };
}

const RECOMMENDATION_PATTERNS: ReadonlyArray<{
  readonly criterion: RecommendationCriterion;
  readonly pattern: RegExp;
}> = [
  {
    criterion: 'cheapest-available',
    pattern:
      /\b(?:cheapest(?:\s+(?:available|seat|ticket))?|lowest\s+price|most\s+affordable|least\s+expensive|budget\s+seat)\b/i,
  },
  {
    criterion: 'clearest-sound',
    pattern:
      /\b(?:clearest\s+(?:sound|audio|acoustics|seat)|highest\s+clarity|most\s+clarity|best\s+clarity|crispest\s+sound|best\s+c80|highest\s+c80|clear\s+acoustics)\b/i,
  },
  {
    criterion: 'most-direct',
    pattern:
      /\b(?:most\s+direct(?:\s+sound)?|highest\s+drr|best\s+drr|direct\s+sound|most\s+intimate|least\s+reverb|driest\s+seat)\b/i,
  },
  {
    criterion: 'best-center-view',
    pattern:
      /\b(?:best\s+center\s+view|center\s+view|best\s+sight\s?line|best\s+view|best\s+visual|dead\s+center|center\s+seat|unobstructed\s+center)\b/i,
  },
  {
    criterion: 'behind-orchestra',
    pattern:
      /\b(?:behind\s+(?:the\s+)?(?:orchestra|stage|performers?|band)|rear\s+stage|conductor\s+view|facing\s+(?:the\s+)?conductor)\b/i,
  },
  {
    criterion: 'under-balcony',
    pattern:
      /\b(?:under\s+(?:the\s+)?(?:balcony|overhang|gallery)|balcony\s+shadow|overhang\s+seat)\b/i,
  },
  {
    criterion: 'front-row',
    pattern:
      /\b(?:front\s+row|first\s+row|closest\s+(?:seat|to\s+(?:the\s+)?stage)|nearest\s+(?:seat|to\s+(?:the\s+)?stage))\b/i,
  },
  {
    criterion: 'elevated-view',
    pattern:
      /\b(?:elevated\s+(?:view|seat)|panoramic\s+view|high\s+view|highest\s+view|balcony\s+view|bird'?s?\s+eye|upper\s+view|top\s+view)\b/i,
  },
  {
    criterion: 'best-available',
    pattern:
      /\b(?:best\s+available(?:\s+seat)?|top\s+available(?:\s+seat)?|best\s+open\s+seat|best\s+ticket|best\s+seat\s+available)\b/i,
  },
  {
    criterion: 'best-acoustics',
    pattern:
      /\b(?:best\s+(?:acoustics|sound|audio|hall\s+acoustics|listening\s+seat|seat)|(?:acoustic\s+)?sweet\s+spot|optimal\s+acoustics|top\s+acoustics)\b/i,
  },
];

function detectRecommendation(
  rawQuery: string,
  venue: VenueDefinition,
): RecommendationDetection | null {
  const norm = normalizeText(rawQuery);
  const asksAvailable =
    /\b(?:available|open\s+seats?|for\s+sale|buyable|not\s+sold|unsold)\b/.test(
      norm,
    );

  let criterion: RecommendationCriterion | null = null;
  let matchedPhrase = '';

  for (const entry of RECOMMENDATION_PATTERNS) {
    const match = rawQuery.match(entry.pattern);
    if (match) {
      criterion = entry.criterion;
      matchedPhrase = match[0];
      break;
    }
  }

  if (!criterion) return null;

  const availableOnly =
    asksAvailable ||
    criterion === 'best-available' ||
    criterion === 'cheapest-available';

  const scope = extractOptionalTierFilter(
    rawQuery,
    matchedPhrase,
    venue,
  );

  return {
    criterion,
    availableOnly,
    tierFilterId: scope.tierId,
    sectionFilterId: scope.sectionId,
    unresolvedScopeClause: scope.unresolvedClause,
  };
}

function computeDistanceRange(seats: readonly Seat[]): {
  readonly min: number;
  readonly max: number;
} {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const s of seats) {
    if (s.sightline.distanceToStageM < min) min = s.sightline.distanceToStageM;
    if (s.sightline.distanceToStageM > max) max = s.sightline.distanceToStageM;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return { min: 0, max: 1 };
  }
  return { min, max };
}

function normalizeDistance(
  dist: number,
  range: { readonly min: number; readonly max: number },
): number {
  const span = range.max - range.min;
  if (span <= 1e-6) return 0.5;
  return (dist - range.min) / span;
}

function geometricAcousticScore(
  seat: Seat,
  distRange: { readonly min: number; readonly max: number },
): number {
  const normDist = normalizeDistance(seat.sightline.distanceToStageM, distRange);
  let score = 50;
  switch (seat.sightline.quality) {
    case 'unobstructed':
      score += 24;
      break;
    case 'elevated':
      score += 18;
      break;
    case 'side-angle':
      score += 8;
      break;
    case 'under-balcony':
      score -= 14;
      break;
    case 'rear-stage':
      score -= 22;
      break;
  }
  if (seat.sightline.underOverhang) {
    score -= 15;
  }
  score -= Math.abs(normDist - 0.38) * 28;
  score -= seat.sightline.horizontalAngleDeg * 0.45;
  return score;
}

function executeRecommendation(
  rawQuery: string,
  detection: RecommendationDetection,
  ctx: QueryContext,
): RecommendSeatIntent | NotFoundIntent {
  const { venue } = ctx;
  const eventMap = getValidEventMap(ctx);
  const heatmap = getValidHeatmap(ctx);

  if (detection.unresolvedScopeClause !== null) {
    return makeNotFound(
      rawQuery,
      `No section or tier matching "${detection.unresolvedScopeClause}" exists in ${venue.name}.`,
      ctx,
    );
  }

  let pool: Seat[] = [...venue.seats];
  if (detection.sectionFilterId !== null) {
    const sectionSeats = pool.filter(
      (s) => s.sectionId === detection.sectionFilterId,
    );
    if (sectionSeats.length > 0) {
      pool = sectionSeats;
    }
  } else if (detection.tierFilterId !== null) {
    const tierSeats = pool.filter((s) => s.tierId === detection.tierFilterId);
    if (tierSeats.length > 0) {
      pool = tierSeats;
    }
  }

  // Structural quality filters for position-specific queries
  if (detection.criterion === 'behind-orchestra') {
    pool = pool.filter((s) => s.sightline.quality === 'rear-stage');
    if (pool.length === 0) {
      return makeNotFound(
        rawQuery,
        `${venue.name} has no seats positioned behind the stage or orchestra.`,
        ctx,
      );
    }
  } else if (detection.criterion === 'under-balcony') {
    pool = pool.filter(
      (s) =>
        s.sightline.underOverhang || s.sightline.quality === 'under-balcony',
    );
    if (pool.length === 0) {
      return makeNotFound(
        rawQuery,
        `${venue.name} has no seats beneath a balcony overhang.`,
        ctx,
      );
    }
  } else if (detection.criterion === 'front-row') {
    const frontal = pool.filter((s) => s.sightline.quality !== 'rear-stage');
    if (frontal.length > 0) {
      pool = frontal;
    }
  } else if (detection.criterion === 'elevated-view') {
    const elevated = pool.filter((s) => s.sightline.quality === 'elevated');
    if (elevated.length > 0) {
      pool = elevated;
    } else {
      const frontal = pool.filter((s) => s.sightline.quality !== 'rear-stage');
      if (frontal.length > 0) {
        pool = frontal;
      }
    }
  }

  // Availability filtering when requested and live event map is present
  let usedEventMap = false;
  if (detection.availableOnly && eventMap !== null) {
    usedEventMap = true;
    pool = pool.filter(
      (s) => eventMap.seatStates[s.id]?.status === 'available',
    );
    if (pool.length === 0) {
      return makeNotFound(
        rawQuery,
        `No available seats match "${normalizeWhitespace(rawQuery)}" in ${eventMap.title}.`,
        ctx,
      );
    }
  }

  if (pool.length === 0) {
    return makeNotFound(
      rawQuery,
      `No seats in ${venue.name} match "${normalizeWhitespace(rawQuery)}".`,
      ctx,
    );
  }

  const distRange = computeDistanceRange(venue.seats);
  const poolHasHeatmap =
    heatmap !== null && pool.some((s) => heatmap.seats[s.id] !== undefined);

  let usedHeatmap = false;
  const scored: { seat: Seat; score: number }[] = [];

  for (const seat of pool) {
    const heat = heatmap?.seats[seat.id];
    const ticket = eventMap?.seatStates[seat.id];
    let score = 0;

    switch (detection.criterion) {
      case 'best-acoustics': {
        if (poolHasHeatmap) {
          usedHeatmap = true;
          score = heat ? heat.overallScore : Number.NEGATIVE_INFINITY;
        } else {
          score = geometricAcousticScore(seat, distRange);
        }
        break;
      }
      case 'clearest-sound': {
        if (poolHasHeatmap) {
          usedHeatmap = true;
          score = heat ? heat.c80Db : Number.NEGATIVE_INFINITY;
        } else {
          const normDist = normalizeDistance(
            seat.sightline.distanceToStageM,
            distRange,
          );
          score =
            (seat.sightline.quality === 'unobstructed' ? 25 : 0) +
            (seat.sightline.quality === 'rear-stage' ? -30 : 0) +
            (seat.sightline.underOverhang ? -18 : 10) -
            normDist * 30 -
            seat.sightline.horizontalAngleDeg * 0.5;
        }
        break;
      }
      case 'most-direct': {
        if (poolHasHeatmap) {
          usedHeatmap = true;
          score = heat ? heat.drrDb : Number.NEGATIVE_INFINITY;
        } else {
          score =
            -seat.sightline.distanceToStageM +
            (seat.sightline.quality === 'rear-stage' ? -40 : 0) +
            (seat.sightline.underOverhang ? -10 : 0);
        }
        break;
      }
      case 'best-available': {
        if (poolHasHeatmap) {
          usedHeatmap = true;
          score = heat ? heat.overallScore : Number.NEGATIVE_INFINITY;
        } else {
          score =
            geometricAcousticScore(seat, distRange) +
            PRICE_CATEGORY_PRESTIGE[seat.priceCategory] * 4;
        }
        break;
      }
      case 'best-center-view': {
        const normDist = normalizeDistance(
          seat.sightline.distanceToStageM,
          distRange,
        );
        let qualityScore = 0;
        switch (seat.sightline.quality) {
          case 'unobstructed':
            qualityScore = 40;
            break;
          case 'elevated':
            qualityScore = 25;
            break;
          case 'side-angle':
            qualityScore = -15;
            break;
          case 'under-balcony':
            qualityScore = -25;
            break;
          case 'rear-stage':
            qualityScore = -50;
            break;
        }
        score =
          qualityScore +
          (seat.sightline.underOverhang ? -20 : 20) -
          seat.sightline.horizontalAngleDeg * 2.5 -
          Math.abs(seat.position.x) * 1.5 -
          Math.abs(normDist - 0.3) * 15 -
          Math.abs(seat.sightline.verticalAngleDeg) * 0.8;
        break;
      }
      case 'cheapest-available': {
        if (usedEventMap && ticket) {
          // Strict negative price so equal-price seats tie-break deterministically by instanceIndex
          score = -ticket.price;
        } else {
          score = PRICE_CATEGORY_CHEAPNESS[seat.priceCategory];
        }
        break;
      }
      case 'behind-orchestra': {
        score =
          -seat.sightline.horizontalAngleDeg * 2.0 -
          seat.sightline.distanceToStageM * 0.5;
        break;
      }
      case 'under-balcony': {
        score =
          (seat.sightline.quality === 'under-balcony' ? 30 : 0) -
          seat.sightline.horizontalAngleDeg * 1.5 -
          seat.sightline.distanceToStageM * 0.25;
        break;
      }
      case 'front-row': {
        score = -seat.sightline.distanceToStageM;
        break;
      }
      case 'elevated-view': {
        score =
          (seat.sightline.underOverhang ? -20 : 20) +
          seat.position.y * 0.5 -
          seat.sightline.horizontalAngleDeg * 1.5 -
          seat.sightline.distanceToStageM * 0.2;
        break;
      }
    }

    scored.push({ seat, score });
  }

  // Deterministic descending score sort; ties ALWAYS broken by ascending seat.instanceIndex
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.seat.instanceIndex - b.seat.instanceIndex;
  });

  const top = scored[0]!;
  const candidates = scored.slice(0, 5).map((entry) => entry.seat);

  const summary = buildRecommendationSummary(
    detection.criterion,
    top.seat,
    usedEventMap,
    usedHeatmap,
    eventMap,
    heatmap,
  );

  return {
    type: 'recommend-seat',
    rawQuery,
    criterion: detection.criterion,
    seat: top.seat,
    candidates,
    availableOnly: detection.availableOnly,
    tierFilterId: detection.tierFilterId,
    score: round2(top.score),
    usedHeatmap,
    usedEventMap,
    summary,
  };
}

function buildRecommendationSummary(
  criterion: RecommendationCriterion,
  seat: Seat,
  usedEventMap: boolean,
  usedHeatmap: boolean,
  eventMap: LiveEventSeatMap | null,
  heatmap: VenueAcousticHeatmap | null,
): string {
  const heat = heatmap?.seats[seat.id];
  const ticket = eventMap?.seatStates[seat.id];
  const seatDesc = `${seat.label} (${seat.id})`;

  switch (criterion) {
    case 'best-acoustics':
      return usedHeatmap && heat
        ? `Best acoustics: ${seatDesc} — score ${heat.overallScore.toFixed(1)}, C80 ${heat.c80Db.toFixed(1)} dB.`
        : `Best estimated acoustics: ${seatDesc}.`;
    case 'clearest-sound':
      return usedHeatmap && heat
        ? `Clearest sound: ${seatDesc} — C80 ${heat.c80Db.toFixed(1)} dB.`
        : `Clearest direct listening seat: ${seatDesc}.`;
    case 'most-direct':
      return usedHeatmap && heat
        ? `Most direct sound: ${seatDesc} — DRR ${heat.drrDb.toFixed(1)} dB.`
        : `Most direct sound: ${seatDesc} (${seat.sightline.distanceToStageM.toFixed(1)} m from stage).`;
    case 'best-available':
      return usedEventMap && ticket
        ? `Best available seat: ${seatDesc} (${eventMap!.currency} ${ticket.price}).`
        : `Best recommended seat: ${seatDesc} (no live ticketing map loaded).`;
    case 'best-center-view':
      return `Best center sightline: ${seatDesc} (${seat.sightline.horizontalAngleDeg.toFixed(1)}° off-axis).`;
    case 'cheapest-available':
      return usedEventMap && ticket
        ? `Cheapest available seat: ${seatDesc} (${eventMap!.currency} ${ticket.price}).`
        : `Lowest price tier seat: ${seatDesc} (${seat.priceCategory}, no live pricing loaded).`;
    case 'behind-orchestra':
      return `Behind-stage perspective: ${seatDesc}.`;
    case 'under-balcony':
      return `Under-balcony seat: ${seatDesc}.`;
    case 'front-row':
      return `Closest front-row seat: ${seatDesc} (${seat.sightline.distanceToStageM.toFixed(1)} m from stage).`;
    case 'elevated-view':
      return `Elevated panoramic view: ${seatDesc}.`;
  }
}

function canonicalizeVenueToken(token: string): string {
  return token === 'theater' ? 'theatre' : token;
}

function matchAvailableVenue(
  targetExpr: string,
  availableVenues: readonly VenueSummary[],
  options: { readonly bareFallback?: boolean } = {},
): {
  readonly venue: VenueSummary | null;
  readonly ambiguous: boolean;
  readonly candidates: readonly VenueSummary[];
} {
  const normTarget = normalizeText(targetExpr).replace(/\btheater\b/g, 'theatre');
  const queryTokens = tokenize(targetExpr)
    .map(canonicalizeVenueToken)
    .filter((t) => !VENUE_FILLER_WORDS.has(t));
  if (!normTarget || queryTokens.length === 0 || availableVenues.length === 0) {
    return { venue: null, ambiguous: false, candidates: [] };
  }

  // On bare fallback, never switch venues on a lone generic architectural noun ("stadium", "concert", "hall", "arena", "theatre")
  if (
    options.bareFallback &&
    queryTokens.length === 1 &&
    GENERIC_VENUE_NOUNS.has(queryTokens[0]!)
  ) {
    return { venue: null, ambiguous: false, candidates: [] };
  }

  // Compute token document frequencies across venues so distinguishing tokens weigh higher
  const tokenDocFreq = new Map<string, number>();
  const venueTokenSets = availableVenues.map((v) => {
    const tokens = new Set(
      [...tokenize(v.name), ...tokenize(v.id)].map(canonicalizeVenueToken),
    );
    for (const t of tokens) {
      tokenDocFreq.set(t, (tokenDocFreq.get(t) ?? 0) + 1);
    }
    return tokens;
  });

  const scoredCandidates: Array<{
    readonly venue: VenueSummary;
    readonly score: number;
    readonly weightedCoverage: number;
    readonly matchedAllQueryTokens: boolean;
  }> = [];

  for (let idx = 0; idx < availableVenues.length; idx++) {
    const venue = availableVenues[idx]!;
    const normName = normalizeText(venue.name).replace(/\btheater\b/g, 'theatre');
    const normId = normalizeText(venue.id).replace(/\btheater\b/g, 'theatre');

    if (normTarget === normName || normTarget === normId) {
      return { venue, ambiguous: false, candidates: [venue] };
    }

    const vTokens = [...venueTokenSets[idx]!];
    let matchedWeight = 0;
    let totalWeight = 0;
    let matchedCount = 0;

    for (const qt of queryTokens) {
      const df = tokenDocFreq.get(qt) ?? 1;
      const idf = 1 / df + 0.25;
      totalWeight += idf;

      let bestTok = 0;
      for (const vt of vTokens) {
        const s = matchSingleToken(qt, vt);
        if (s > bestTok) bestTok = s;
      }
      if (bestTok > 0) {
        matchedCount++;
        matchedWeight += bestTok * idf;
      }
    }

    if (matchedCount === 0) continue;
    const queryCoverage = matchedCount / queryTokens.length;
    if (queryCoverage < 0.75) continue;

    const weightedCoverage = matchedWeight / totalWeight;
    const specificity = matchedCount / vTokens.length;
    const substringBonus =
      normName.includes(normTarget) || normTarget.includes(normName) ? 15 : 0;

    const score = weightedCoverage * 70 + specificity * 20 + substringBonus;
    if (score >= 60) {
      scoredCandidates.push({
        venue,
        score,
        weightedCoverage,
        matchedAllQueryTokens: matchedCount === queryTokens.length,
      });
    }
  }

  if (scoredCandidates.length === 0) {
    return { venue: null, ambiguous: false, candidates: [] };
  }

  // If 2+ venues match 100% of every query token with identical token-match
  // quality (e.g., "Victoria" / "Vict" matching both Victoria Concert Hall &
  // Victoria Theatre, or "Esplanade" / "Esplanad" matching both Esplanade venues),
  // refuse silently favoring whichever twin has fewer words.
  const fullCoverageCandidates = scoredCandidates.filter(
    (c) => c.matchedAllQueryTokens,
  );
  if (fullCoverageCandidates.length >= 2) {
    const maxCov = Math.max(
      ...fullCoverageCandidates.map((c) => c.weightedCoverage),
    );
    const tiedBestCoverage = fullCoverageCandidates.filter(
      (c) => Math.abs(c.weightedCoverage - maxCov) <= 1e-6,
    );
    if (tiedBestCoverage.length >= 2) {
      return {
        venue: null,
        ambiguous: true,
        candidates: tiedBestCoverage.map((c) => c.venue),
      };
    }
  }

  scoredCandidates.sort((a, b) => b.score - a.score);
  const top = scoredCandidates[0]!;
  const tiedTop = scoredCandidates.filter(
    (c) => Math.abs(c.score - top.score) <= 1e-6,
  );
  if (tiedTop.length >= 2) {
    return {
      venue: null,
      ambiguous: true,
      candidates: tiedTop.map((c) => c.venue),
    };
  }

  return { venue: top.venue, ambiguous: false, candidates: [top.venue] };
}

function parseExplicitSwitchVenue(
  rawQuery: string,
  ctx: QueryContext,
): SwitchVenueIntent | SetAcousticPresetIntent | NotFoundIntent | null {
  const trimmed = normalizeWhitespace(rawQuery).replace(/[?!.;]+$/g, '').trim();

  // Explicit venue switch verbs
  const strictVenueMatch = trimmed.match(
    /^(?:switch\s+(?:venue\s+)?to|change\s+venue\s+to|select\s+venue|load\s+venue|open\s+venue)\s+(.+)$/i,
  );
  if (strictVenueMatch) {
    const target = strictVenueMatch[1]!.trim();
    const {
      venue: matchedVenue,
      ambiguous,
      candidates,
    } = matchAvailableVenue(target, ctx.availableVenues);
    if (matchedVenue) {
      const alreadyActive = matchedVenue.id === ctx.venue.id;
      return {
        type: 'switch-venue',
        rawQuery,
        venue: matchedVenue,
        alreadyActive,
        summary: alreadyActive
          ? `Already viewing ${matchedVenue.name}.`
          : `Switching venue to ${matchedVenue.name}.`,
      };
    }

    if (ambiguous) {
      const suggestionPool =
        candidates.length > 0 ? candidates : ctx.availableVenues;
      const venueSuggestions = suggestionPool
        .slice(0, 4)
        .map((v) => `switch to ${v.name}`);
      return makeNotFound(
        rawQuery,
        `"${target}" matches multiple venues. Please be more specific.`,
        ctx,
        null,
        venueSuggestions,
      );
    }

    // Allow "switch to chamber mode" to route cleanly to acoustic presets
    const matchedPreset = matchAcousticPreset(target, ctx.venue.acousticPresets, {
      allowDescriptionMatch: true,
    });
    if (matchedPreset) {
      return {
        type: 'set-acoustic-preset',
        rawQuery,
        preset: matchedPreset,
        summary: `Applying acoustic preset: ${matchedPreset.name}.`,
      };
    }

    const venueSuggestions = ctx.availableVenues
      .slice(0, 4)
      .map((v) => `switch to ${v.name}`);
    return makeNotFound(
      rawQuery,
      `No venue matching "${target}" is available.`,
      ctx,
      null,
      venueSuggestions,
    );
  }

  // Softer navigation verbs ("open <venue>", "go to <venue>", "load <venue>", "visit <venue>", "select <venue>")
  const softMatch = trimmed.match(/^(?:open|go\s+to|load|visit|select)\s+(.+)$/i);
  if (softMatch) {
    const target = softMatch[1]!.trim();
    const seatAttempt = resolveSeatExpression(target, ctx.venue, false);
    if (seatAttempt.status === 'found') {
      return null;
    }

    const {
      venue: matchedVenue,
      ambiguous,
      candidates,
    } = matchAvailableVenue(target, ctx.availableVenues);
    if (matchedVenue) {
      const alreadyActive = matchedVenue.id === ctx.venue.id;
      return {
        type: 'switch-venue',
        rawQuery,
        venue: matchedVenue,
        alreadyActive,
        summary: alreadyActive
          ? `Already viewing ${matchedVenue.name}.`
          : `Switching venue to ${matchedVenue.name}.`,
      };
    }

    if (ambiguous && candidates.length >= 2) {
      const venueSuggestions = candidates
        .slice(0, 4)
        .map((v) => `switch to ${v.name}`);
      return makeNotFound(
        rawQuery,
        `"${target}" matches multiple venues. Please be more specific.`,
        ctx,
        null,
        venueSuggestions,
      );
    }
  }

  return null;
}

export function parseNaturalLanguageQuery(
  rawQuery: string,
  ctx: QueryContext,
): ParsedQueryIntent {
  // 1. Empty or explicit help
  const helpIntent = parseHelp(rawQuery, ctx);
  if (helpIntent) return helpIntent;

  // 2. Compare two seats (checked before single-seat and other intents)
  const compareIntent = parseCompareSeats(rawQuery, ctx);
  if (compareIntent) return compareIntent;

  // 3. Visual overlays & camera reset
  const overlayIntent = parseToggleOverlay(rawQuery);
  if (overlayIntent) return overlayIntent;

  // 4. Audio playback, dry/wet bypass, and track selection
  const audioIntent = parseAudioControl(rawQuery, ctx);
  if (audioIntent) return audioIntent;

  // 5. Direct physical acoustic controls (canopy, roof, chambers, banners)
  const acousticControlIntent = parseAdjustAcoustics(rawQuery, ctx);
  if (acousticControlIntent) return acousticControlIntent;

  // 6. Explicit venue switching ("switch to ...", "open ...", "go to ...")
  const switchVenueIntent = parseExplicitSwitchVenue(rawQuery, ctx);
  if (switchVenueIntent) return switchVenueIntent;

  // 7. Seat recommendations ("best acoustics", "cheapest available", "front row", etc.)
  const recDetection = detectRecommendation(rawQuery, ctx.venue);
  if (recDetection) {
    return executeRecommendation(rawQuery, recDetection, ctx);
  }

  // 8. Acoustic presets (matched dynamically from ctx.venue.acousticPresets)
  const preset = matchAcousticPreset(rawQuery, ctx.venue.acousticPresets);
  if (preset) {
    return {
      type: 'set-acoustic-preset',
      rawQuery,
      preset,
      summary: `Applying acoustic preset: ${preset.name}.`,
    };
  }

  // 9. Single seat lookup (exact ID, aggregated stadium ticket, shorthand, or fuzzy tier/section + row + seat)
  const seatOutcome = resolveSeatExpression(rawQuery, ctx.venue, false);
  if (seatOutcome.status === 'found') {
    const count = seatOutcome.matchedSeats.length;
    const summary = seatOutcome.aggregatedMapping
      ? formatAggregatedSeatSummary(seatOutcome.seat, seatOutcome.aggregatedMapping)
      : count > 1
        ? `Highlighted ${count} seats matching "${normalizeWhitespace(rawQuery)}" — showing ${seatOutcome.seat.label} (${seatOutcome.seat.id}).`
        : `Selected ${seatOutcome.seat.label} (${seatOutcome.seat.id}).`;
    return {
      type: 'select-seat',
      rawQuery,
      seat: seatOutcome.seat,
      matchedSeats: seatOutcome.matchedSeats,
      matchKind: seatOutcome.matchKind,
      aggregatedMapping: seatOutcome.aggregatedMapping,
      summary,
    };
  }
  if (seatOutcome.status === 'not-found') {
    return makeNotFound(
      rawQuery,
      seatOutcome.reason,
      ctx,
      seatOutcome.closestSeat,
    );
  }

  // 10. Bare venue name fallback (e.g. "National Stadium", "Indoor Stadium")
  const {
    venue: bareVenue,
    ambiguous: bareVenueAmbiguous,
    candidates: bareVenueCandidates,
  } = matchAvailableVenue(rawQuery, ctx.availableVenues, { bareFallback: true });
  if (bareVenue) {
    const alreadyActive = bareVenue.id === ctx.venue.id;
    return {
      type: 'switch-venue',
      rawQuery,
      venue: bareVenue,
      alreadyActive,
      summary: alreadyActive
        ? `Already viewing ${bareVenue.name}.`
        : `Switching venue to ${bareVenue.name}.`,
    };
  }

  // 11. Bare track match fallback (unambiguous track composer/title; checked before bare venue ambiguity so tracks are never shadowed)
  if (ctx.availableTracks && ctx.availableTracks.length > 0) {
    const bareTrack = matchTrack(rawQuery, ctx.availableTracks, {
      bareFallback: true,
    });
    if (bareTrack) {
      const label = bareTrack.composer
        ? `${bareTrack.title} — ${bareTrack.composer}`
        : bareTrack.title;
      return {
        type: 'audio-control',
        rawQuery,
        command: 'select-track',
        track: bareTrack,
        summary: `Playing track: ${label}.`,
      };
    }
  }

  // 11b. Bare twin-venue ambiguity (e.g. bare "Victoria" or "Esplanade")
  if (bareVenueAmbiguous && bareVenueCandidates.length >= 2) {
    const venueSuggestions = bareVenueCandidates
      .slice(0, 4)
      .map((v) => `switch to ${v.name}`);
    return makeNotFound(
      rawQuery,
      `"${normalizeWhitespace(rawQuery)}" matches multiple venues. Please be more specific.`,
      ctx,
      null,
      venueSuggestions,
    );
  }

  // 12. Unknown fallback with dynamic venue-tailored examples
  const examples = buildSuggestedQueries(ctx);
  const guidance = buildGuidanceText(ctx);
  return {
    type: 'unknown',
    rawQuery,
    guidance,
    examples,
    summary: `Didn't understand "${normalizeWhitespace(rawQuery)}". ${guidance}`,
  };
}
