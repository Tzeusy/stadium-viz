import { createEsplanadeConcertHall } from './esplanadeConcertHall';
import { createSingaporeIndoorStadium } from './singaporeIndoorStadium';
import { createSingaporeNationalStadium } from './singaporeNationalStadium';
import type { Seat, VenueDefinition, VenueSummary } from './types';

type VenueFactory = () => VenueDefinition;

const VENUE_FACTORIES: ReadonlyArray<{
  readonly summary: VenueSummary;
  readonly create: VenueFactory;
}> = [
  {
    summary: {
      id: 'esplanade-concert-hall',
      name: 'Esplanade Concert Hall',
      city: 'Singapore',
      country: 'Singapore',
      totalSeats: 1825,
      architectureStyle: 'Modified Shoebox-with-Galleries',
    },
    create: createEsplanadeConcertHall,
  },
  {
    summary: {
      id: 'singapore-indoor-stadium',
      name: 'Singapore Indoor Stadium',
      city: 'Singapore',
      country: 'Singapore',
      totalSeats: 1890,
      architectureStyle: 'Diamond-Roof Multi-Purpose Arena',
    },
    create: createSingaporeIndoorStadium,
  },
  {
    summary: {
      id: 'singapore-national-stadium',
      name: 'Singapore National Stadium',
      city: 'Singapore',
      country: 'Singapore',
      totalSeats: 2100,
      architectureStyle: '310 m Free-Span Retractable Dome Stadium',
    },
    create: createSingaporeNationalStadium,
  },
];

const VENUE_CACHE = new Map<string, VenueDefinition>();

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const prop of Object.values(value as Record<string, unknown>)) {
      deepFreeze(prop);
    }
  }
  return value;
}

export function listVenues(): readonly VenueSummary[] {
  return VENUE_FACTORIES.map((entry) => ({ ...entry.summary }));
}

export function getVenueById(venueId: string): VenueDefinition | undefined {
  const cached = VENUE_CACHE.get(venueId);
  if (cached) return cached;
  const entry = VENUE_FACTORIES.find((item) => item.summary.id === venueId);
  if (!entry) return undefined;
  const venue = deepFreeze(entry.create());
  VENUE_CACHE.set(venueId, venue);
  return venue;
}

export function buildSeatIndex(venue: VenueDefinition): ReadonlyMap<string, Seat> {
  const map = new Map<string, Seat>();
  for (const seat of venue.seats) {
    map.set(seat.id, seat);
  }
  return map;
}
