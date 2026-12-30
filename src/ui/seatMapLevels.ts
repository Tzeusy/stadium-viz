import type {
  Seat,
  VenueDefinition,
  VenueTierId,
  VenueTierMeta,
} from '../venues/types';

export interface SeatMapLevelGroup {
  readonly levelIndex: number;
  /** Compact architectural floor badge (e.g. "L1", "L2", "L3", "L4", or "B1"). */
  readonly badge: string;
  /** Compact tier short code(s) on this level (e.g. "ST·FS", "C1·CH", "C3"). */
  readonly shortCode: string;
  /** Human-readable level title (e.g. "Stalls · Foyer Stalls", "Circle 3"). */
  readonly name: string;
  readonly tiers: readonly VenueTierMeta[];
  readonly tierIds: readonly VenueTierId[];
  readonly seats: readonly Seat[];
  readonly seatCount: number;
  /** Minimum physical seat floor elevation (meters) across all seats on this level. */
  readonly minElevationM: number;
  /** Maximum physical seat floor elevation (meters) across all seats on this level. */
  readonly maxElevationM: number;
  /** Representative elevation (meters) used for the compact floor-rail badge. */
  readonly representativeElevationM: number;
  /** Compact rail elevation label (e.g. "0m", "+6m", "+10m", "+14m"). */
  readonly elevationShortLabel: string;
  /** Detailed elevation range label (e.g. "0.0–3.7 m", "+14.1–16.1 m"). */
  readonly elevationRangeLabel: string;
}

export function formatElevationShort(
  meters: number,
  isBaseLevel: boolean,
): string {
  if (!Number.isFinite(meters)) return '0m';
  const rounded = Math.round(meters);
  if (rounded === 0 || (isBaseLevel && Math.abs(meters) < 0.5)) {
    return '0m';
  }
  return rounded > 0 ? `+${rounded}m` : `${rounded}m`;
}

export function formatElevationRange(minM: number, maxM: number): string {
  if (!Number.isFinite(minM) || !Number.isFinite(maxM)) return '0.0 m';
  const low = Math.min(minM, maxM);
  const high = Math.max(minM, maxM);
  const lowSign = low >= 0.5 ? '+' : '';
  if (Math.abs(high - low) < 0.15) {
    return `${lowSign}${low.toFixed(1)} m`;
  }
  return `${lowSign}${low.toFixed(1)}–${high.toFixed(1)} m`;
}

/**
 * Group a venue's tiers and seats into physically ordered elevation levels
 * (ascending from lowest floor to highest balcony/tier).
 *
 * Venue-agnostic: works for single-level halls, multi-floor proscenium theatres,
 * shoebox concert halls with co-level tiers (e.g. Stalls + Foyer Stalls on L1),
 * arenas, and multi-tier stadiums.
 */
export function buildVenueElevationLevels(
  venue: VenueDefinition,
): readonly SeatMapLevelGroup[] {
  const tierById = new Map<VenueTierId, VenueTierMeta>();
  const tiersByLevel = new Map<number, VenueTierMeta[]>();

  for (const tier of venue.tiers) {
    tierById.set(tier.id, tier);
    const list = tiersByLevel.get(tier.levelIndex);
    if (list) {
      list.push(tier);
    } else {
      tiersByLevel.set(tier.levelIndex, [tier]);
    }
  }

  const seatsByLevel = new Map<number, Seat[]>();
  const seatsByTier = new Map<VenueTierId, Seat[]>();
  for (const seat of venue.seats) {
    const tierList = seatsByTier.get(seat.tierId);
    if (tierList) {
      tierList.push(seat);
    } else {
      seatsByTier.set(seat.tierId, [seat]);
    }

    const tier = tierById.get(seat.tierId);
    const levelIdx = tier ? tier.levelIndex : 0;
    const levelList = seatsByLevel.get(levelIdx);
    if (levelList) {
      levelList.push(seat);
    } else {
      seatsByLevel.set(levelIdx, [seat]);
    }
  }

  const sortedLevelIndices = Array.from(tiersByLevel.keys()).sort(
    (a, b) => a - b,
  );

  // Fallback for degenerate venues with seats but no declared tiers
  if (sortedLevelIndices.length === 0 && venue.seats.length > 0) {
    sortedLevelIndices.push(0);
    tiersByLevel.set(0, []);
  }

  let nonNegativeOrdinal = 0;

  return sortedLevelIndices.map((levelIndex, idx) => {
    const tiers = tiersByLevel.get(levelIndex) ?? [];
    const seats = seatsByLevel.get(levelIndex) ?? [];
    const badge =
      levelIndex < 0
        ? `B${Math.abs(levelIndex)}`
        : `L${++nonNegativeOrdinal}`;

    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const s of seats) {
      if (s.position.y < minY) minY = s.position.y;
      if (s.position.y > maxY) maxY = s.position.y;
    }
    if (!Number.isFinite(minY) || !Number.isFinite(maxY)) {
      minY = 0;
      maxY = 0;
    }

    // Use the primary (first non-empty) tier's front floor height as the concise
    // elevation badge so co-level rear-stage tiers (e.g. Choir Stalls behind
    // stage on Esplanade L2) don't under-report the main balcony height.
    let representativeElevationM = minY;
    for (const t of tiers) {
      const tSeats = seatsByTier.get(t.id);
      if (tSeats && tSeats.length > 0) {
        let tMinY = Number.POSITIVE_INFINITY;
        for (const s of tSeats) {
          if (s.position.y < tMinY) tMinY = s.position.y;
        }
        if (Number.isFinite(tMinY)) {
          representativeElevationM = tMinY;
          break;
        }
      }
    }

    const isBaseLevel = idx === 0 && levelIndex === 0;
    const shortCode =
      tiers.length > 0
        ? tiers.map((t) => t.shortCode).join('·')
        : badge;
    const name =
      tiers.length > 0
        ? tiers.map((t) => t.name).join(' · ')
        : venue.name;

    return {
      levelIndex,
      badge,
      shortCode,
      name,
      tiers,
      tierIds: tiers.map((t) => t.id),
      seats,
      seatCount: seats.length,
      minElevationM: minY,
      maxElevationM: maxY,
      representativeElevationM,
      elevationShortLabel: formatElevationShort(
        representativeElevationM,
        isBaseLevel,
      ),
      elevationRangeLabel: formatElevationRange(minY, maxY),
    };
  });
}

/** Resolve which elevation level group owns a given seat. */
export function resolveLevelForSeat(
  levels: readonly SeatMapLevelGroup[],
  seat: Seat | null | undefined,
): SeatMapLevelGroup | null {
  if (!seat) return null;
  for (const level of levels) {
    if (level.tierIds.includes(seat.tierId)) {
      return level;
    }
  }
  return levels[0] ?? null;
}

/** Step one elevation floor up or down, clamped to the venue's available levels. */
export function stepElevationLevel(
  levels: readonly SeatMapLevelGroup[],
  currentLevelIndex: number | null,
  direction: 'up' | 'down',
): number | null {
  if (levels.length === 0) return null;
  if (currentLevelIndex === null) {
    return direction === 'up'
      ? levels[levels.length - 1]!.levelIndex
      : levels[0]!.levelIndex;
  }
  const idx = levels.findIndex((l) => l.levelIndex === currentLevelIndex);
  if (idx === -1) return levels[0]!.levelIndex;
  const nextIdx =
    direction === 'up'
      ? Math.min(levels.length - 1, idx + 1)
      : Math.max(0, idx - 1);
  return levels[nextIdx]!.levelIndex;
}

/**
 * Compute subtle non-interactive reference seats rendered behind the active level
 * so upper balconies stay spatially anchored to the main floor & stage, and lower
 * bowls retain outer-tier proportion.
 */
export function computeGhostReferenceSeats(
  levels: readonly SeatMapLevelGroup[],
  activeLevelIndex: number,
): readonly Seat[] {
  if (levels.length <= 1) return [];
  const baseLevel = levels[0]!;
  if (activeLevelIndex !== baseLevel.levelIndex) {
    return baseLevel.seats;
  }
  return levels[1]?.seats ?? [];
}
