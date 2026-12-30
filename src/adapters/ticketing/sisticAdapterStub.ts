import {
  TicketingAdapterNotConfiguredError,
  type FetchSnapshotOptions,
  type LiveEventSeatMap,
  type LiveSeatMapAdapter,
  type SeatAvailabilityPatch,
  type SubscribeSeatUpdatesOptions,
} from './types';

export interface SisticAdapterConfig {
  readonly proxyEndpoint: string;
  readonly apiKey?: string;
}

/**
 * Integration seam for SISTIC Singapore live event seat feeds.
 *
 * Browsers cannot query SISTIC seat endpoints directly due to CORS and partner
 * auth requirements; callers supply a backend proxy endpoint adhering to the
 * LiveSeatMapAdapter contract. Fails visibly when unconfigured.
 */
export class SisticAdapterStub implements LiveSeatMapAdapter {
  readonly id = 'sistic-sg';
  readonly label = 'SISTIC Singapore (Live Feed)';
  readonly isLiveFeed = true;
  private readonly config: SisticAdapterConfig | null;

  constructor(config?: SisticAdapterConfig) {
    this.config = config ?? null;
  }

  private assertConfigured(): SisticAdapterConfig {
    if (!this.config || !this.config.proxyEndpoint.trim()) {
      throw new TicketingAdapterNotConfiguredError(
        this.id,
        'Configure a SISTIC backend proxyEndpoint before fetching live seat availability.',
      );
    }
    return this.config;
  }

  async fetchEventSnapshots(
    _venueId: string,
    _options?: FetchSnapshotOptions,
  ): Promise<readonly LiveEventSeatMap[]> {
    this.assertConfigured();
    throw new TicketingAdapterNotConfiguredError(
      this.id,
      'SISTIC proxy transport is not yet connected in this local build.',
    );
  }

  subscribeSeatUpdates(
    _venueId: string,
    _eventId: string,
    _onUpdate: (patch: SeatAvailabilityPatch) => void,
    _options?: SubscribeSeatUpdatesOptions,
  ): () => void {
    this.assertConfigured();
    throw new TicketingAdapterNotConfiguredError(
      this.id,
      'SISTIC live seat stream is not yet connected in this local build.',
    );
  }
}
