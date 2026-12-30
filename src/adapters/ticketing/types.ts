import type { PriceCategory } from '../../venues/types';

export type SeatAvailabilityStatus = 'available' | 'sold' | 'held' | 'wheelchair';

export interface SeatTicketingState {
  readonly status: SeatAvailabilityStatus;
  readonly price: number;
  readonly category: PriceCategory;
}

export interface LiveEventSeatMap {
  readonly eventId: string;
  readonly venueId: string;
  readonly title: string;
  readonly subtitle: string;
  readonly dateIso: string;
  readonly currency: 'SGD' | 'USD';
  readonly acousticPresetId: string;
  readonly updatedAtIso: string;
  readonly seatStates: Readonly<Record<string, SeatTicketingState>>;
}

export interface SeatAvailabilityChange {
  readonly seatId: string;
  readonly status: SeatAvailabilityStatus;
}

export interface SeatAvailabilityPatch {
  readonly eventId: string;
  readonly updatedAtIso: string;
  readonly changes: readonly SeatAvailabilityChange[];
}

export interface IntervalScheduler {
  schedule(fn: () => void, intervalMs: number): () => void;
}

export interface FetchSnapshotOptions {
  readonly seed?: number;
  readonly nowIso?: string;
}

export interface SubscribeSeatUpdatesOptions {
  readonly seed?: number;
  readonly intervalMs?: number;
  readonly scheduler?: IntervalScheduler;
  readonly clock?: () => string;
}

export interface LiveSeatMapAdapter {
  readonly id: string;
  readonly label: string;
  readonly isLiveFeed: boolean;
  fetchEventSnapshots(
    venueId: string,
    options?: FetchSnapshotOptions,
  ): Promise<readonly LiveEventSeatMap[]>;
  subscribeSeatUpdates(
    venueId: string,
    eventId: string,
    onUpdate: (patch: SeatAvailabilityPatch) => void,
    options?: SubscribeSeatUpdatesOptions,
  ): () => void;
}

export class UnknownVenueTicketingError extends Error {
  readonly venueId: string;

  constructor(venueId: string) {
    super(`Ticketing adapter cannot resolve unknown venue "${venueId}".`);
    this.name = 'UnknownVenueTicketingError';
    this.venueId = venueId;
  }
}

export class UnknownEventTicketingError extends Error {
  readonly venueId: string;
  readonly eventId: string;

  constructor(venueId: string, eventId: string) {
    super(
      `Ticketing adapter cannot resolve event "${eventId}" for venue "${venueId}".`,
    );
    this.name = 'UnknownEventTicketingError';
    this.venueId = venueId;
    this.eventId = eventId;
  }
}

export class TicketingAdapterNotConfiguredError extends Error {
  readonly adapterId: string;

  constructor(adapterId: string, guidance: string) {
    super(`Ticketing adapter "${adapterId}" is not configured: ${guidance}`);
    this.name = 'TicketingAdapterNotConfiguredError';
    this.adapterId = adapterId;
  }
}
