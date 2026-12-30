import { getVenueById } from '../../venues/registry';
import type { PriceCategory, Seat, VenueDefinition } from '../../venues/types';
import {
  UnknownEventTicketingError,
  UnknownVenueTicketingError,
  type FetchSnapshotOptions,
  type IntervalScheduler,
  type LiveEventSeatMap,
  type LiveSeatMapAdapter,
  type SeatAvailabilityChange,
  type SeatAvailabilityPatch,
  type SeatAvailabilityStatus,
  type SeatTicketingState,
  type SubscribeSeatUpdatesOptions,
} from './types';

function hashString32(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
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

const DEFAULT_SCHEDULER: IntervalScheduler = {
  schedule(fn, intervalMs) {
    const id = setInterval(fn, intervalMs);
    return () => clearInterval(id);
  },
};

const PRICE_TABLE_SGD: Record<string, Record<PriceCategory, number>> = {
  symphonic: { CAT1: 148, CAT2: 118, CAT3: 88, CAT4: 58, CAT5: 38 },
  chamber: { CAT1: 118, CAT2: 92, CAT3: 68, CAT4: 48, CAT5: 32 },
  amplified: { CAT1: 168, CAT2: 138, CAT3: 108, CAT4: 78, CAT5: 48 },
  'concert-pa': { CAT1: 248, CAT2: 198, CAT3: 158, CAT4: 118, CAT5: 88 },
  'acoustic-unplugged': { CAT1: 198, CAT2: 158, CAT3: 128, CAT4: 98, CAT5: 68 },
  'stadium-roof-closed': { CAT1: 328, CAT2: 268, CAT3: 208, CAT4: 148, CAT5: 98 },
  'stadium-roof-open': { CAT1: 298, CAT2: 238, CAT3: 188, CAT4: 138, CAT5: 88 },
};

interface MockEventTemplate {
  readonly eventId: string;
  readonly title: string;
  readonly subtitle: string;
  readonly dateIso: string;
  readonly acousticPresetId: string;
  readonly demandFactor: number;
}

const MOCK_EVENTS_BY_VENUE: Readonly<
  Record<string, readonly MockEventTemplate[]>
> = {
  'esplanade-concert-hall': [
    {
      eventId: 'esplanade-sso-mahler5',
      title: 'SSO Gala: Mahler Symphony No. 5',
      subtitle: 'Full Symphony Orchestra • Open Reverb Chambers',
      dateIso: '2027-01-16T19:30:00+08:00',
      acousticPresetId: 'symphonic',
      demandFactor: 0.62,
    },
    {
      eventId: 'esplanade-chamber-recital',
      title: 'Chamber Spotlight: Violin & Piano Recital',
      subtitle: 'Intimate Recital • Lowered Acoustic Canopy',
      dateIso: '2027-01-23T20:00:00+08:00',
      acousticPresetId: 'chamber',
      demandFactor: 0.44,
    },
    {
      eventId: 'esplanade-amplified-live',
      title: 'Esplanade Presents: Acoustic & Electronic Live',
      subtitle: 'Amplified Line Array PA • Closed Chambers',
      dateIso: '2027-02-05T20:00:00+08:00',
      acousticPresetId: 'amplified',
      demandFactor: 0.72,
    },
  ],
  'singapore-indoor-stadium': [
    {
      eventId: 'indoor-arena-world-tour',
      title: 'Kallang Arena Live: World Tour Night 1',
      subtitle: 'End-Stage Concert PA • Flown J-Array',
      dateIso: '2027-02-14T20:00:00+08:00',
      acousticPresetId: 'concert-pa',
      demandFactor: 0.68,
    },
    {
      eventId: 'indoor-arena-unplugged',
      title: 'Acoustic Showcase: Unplugged in the Bowl',
      subtitle: 'Damped Arena Banners • Intimate Soundstage',
      dateIso: '2027-02-20T19:30:00+08:00',
      acousticPresetId: 'acoustic-unplugged',
      demandFactor: 0.48,
    },
  ],
  'singapore-national-stadium': [
    {
      eventId: 'national-stadium-dome-gala',
      title: 'National Stadium Tour: Enclosed Dome Show',
      subtitle: 'Retractable Roof Closed • Full Stadium Line Arrays',
      dateIso: '2027-03-06T19:30:00+08:00',
      acousticPresetId: 'stadium-roof-closed',
      demandFactor: 0.74,
    },
    {
      eventId: 'national-stadium-open-sky',
      title: 'Under the Kallang Sky: Open-Roof Festival',
      subtitle: 'Retractable Roof Open • Low-Reverb Open-Air Acoustics',
      dateIso: '2027-03-13T20:00:00+08:00',
      acousticPresetId: 'stadium-roof-open',
      demandFactor: 0.58,
    },
  ],
};

function getWheelchairSeatIds(venue: VenueDefinition): ReadonlySet<string> {
  // Preserve canonical Esplanade accessible row Q end-aisle seats
  if (venue.id === 'esplanade-concert-hall') {
    return new Set(['FS-Q-01', 'FS-Q-36']);
  }
  // Venue-agnostic fallback: pick first & last seats of the front center row of tier 1 (or tier 0)
  const targetTierId = venue.tiers[1]?.id ?? venue.tiers[0]?.id;
  if (!targetTierId) return new Set();
  const tierSeats = venue.seats.filter((s) => s.tierId === targetTierId);
  const firstRow = tierSeats[0]?.row;
  const rowSeats = tierSeats
    .filter((s) => s.row === firstRow && s.sectionId === tierSeats[0]?.sectionId)
    .sort((a, b) => a.number - b.number);
  if (rowSeats.length === 0) return new Set();
  const ids = new Set<string>([rowSeats[0]!.id]);
  if (rowSeats.length > 1) {
    ids.add(rowSeats[rowSeats.length - 1]!.id);
  }
  return ids;
}

function computeSeatStatus(
  wheelchairIds: ReadonlySet<string>,
  seat: Seat,
  demandFactor: number,
  rand: () => number,
): SeatAvailabilityStatus {
  if (wheelchairIds.has(seat.id)) {
    return 'wheelchair';
  }

  const categoryDemandBoost: Record<PriceCategory, number> = {
    CAT1: 0.22,
    CAT2: 0.12,
    CAT3: 0.0,
    CAT4: -0.1,
    CAT5: -0.18,
  };

  const soldProb = Math.min(
    0.92,
    Math.max(0.08, demandFactor + categoryDemandBoost[seat.priceCategory]),
  );
  const r = rand();
  if (r < soldProb) return 'sold';
  if (r < soldProb + 0.06) return 'held';
  return 'available';
}

export class MockLiveSeatMapAdapter implements LiveSeatMapAdapter {
  readonly id = 'mock-live-sg';
  readonly label = 'Simulated Live Feed (Singapore Venues)';
  readonly isLiveFeed = false;

  async fetchEventSnapshots(
    venueId: string,
    options?: FetchSnapshotOptions,
  ): Promise<readonly LiveEventSeatMap[]> {
    const venue = getVenueById(venueId);
    const templates = MOCK_EVENTS_BY_VENUE[venueId];
    if (!venue || !templates) {
      throw new UnknownVenueTicketingError(venueId);
    }

    const baseSeed = options?.seed ?? 20261230;
    const updatedAtIso = options?.nowIso ?? '2026-12-30T12:00:00.000Z';
    const wheelchairIds = getWheelchairSeatIds(venue);

    return templates.map((tpl, idx) => {
      const rand = createMulberry32(baseSeed + idx * 9973);
      const prices = PRICE_TABLE_SGD[tpl.acousticPresetId]!;
      const seatStates: Record<string, SeatTicketingState> = {};

      for (const seat of venue.seats) {
        seatStates[seat.id] = {
          status: computeSeatStatus(wheelchairIds, seat, tpl.demandFactor, rand),
          price: prices[seat.priceCategory],
          category: seat.priceCategory,
        };
      }

      return {
        eventId: tpl.eventId,
        venueId: venue.id,
        title: tpl.title,
        subtitle: tpl.subtitle,
        dateIso: tpl.dateIso,
        currency: 'SGD',
        acousticPresetId: tpl.acousticPresetId,
        updatedAtIso,
        seatStates,
      };
    });
  }

  subscribeSeatUpdates(
    venueId: string,
    eventId: string,
    onUpdate: (patch: SeatAvailabilityPatch) => void,
    options?: SubscribeSeatUpdatesOptions,
  ): () => void {
    const venue = getVenueById(venueId);
    const templates = MOCK_EVENTS_BY_VENUE[venueId];
    if (!venue || !templates) {
      throw new UnknownVenueTicketingError(venueId);
    }

    const trimmedEventId = eventId.trim();
    if (
      !trimmedEventId ||
      !templates.some((tpl) => tpl.eventId === trimmedEventId)
    ) {
      throw new UnknownEventTicketingError(venueId, eventId);
    }

    const intervalMs = options?.intervalMs ?? 5000;
    if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
      throw new RangeError(
        `Ticketing subscription intervalMs must be a positive finite number, received ${String(intervalMs)}.`,
      );
    }

    const rand = createMulberry32(
      ((options?.seed ?? 1337) ^ hashString32(trimmedEventId) ^ 0x51f15e) >>> 0,
    );
    const scheduler = options?.scheduler ?? DEFAULT_SCHEDULER;
    // Live mode defaults to wall clock; callers/tests pass explicit clock for deterministic replay.
    const clock = options?.clock ?? (() => new Date().toISOString());

    const wheelchairIds = getWheelchairSeatIds(venue);
    const mutablePool = venue.seats.filter((s) => !wheelchairIds.has(s.id));

    return scheduler.schedule(() => {
      if (mutablePool.length === 0) return;

      const count = 2 + Math.floor(rand() * 3);
      const changes: SeatAvailabilityChange[] = [];
      const used = new Set<string>();

      for (let i = 0; i < count; i++) {
        const seat = mutablePool[Math.floor(rand() * mutablePool.length)]!;
        if (used.has(seat.id)) continue;
        used.add(seat.id);
        const roll = rand();
        const status: SeatAvailabilityStatus =
          roll < 0.45 ? 'available' : roll < 0.72 ? 'held' : 'sold';
        changes.push({ seatId: seat.id, status });
      }

      onUpdate({
        eventId: trimmedEventId,
        updatedAtIso: clock(),
        changes,
      });
    }, intervalMs);
  }
}
