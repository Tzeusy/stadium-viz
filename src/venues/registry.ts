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

export function listVenues(): readonly VenueSummary[] {
  return VENUE_FACTORIES.map((entry) => ({ ...entry.summary }));
}

export function getVenueById(venueId: string): VenueDefinition | undefined {
  const entry = VENUE_FACTORIES.find((item) => item.summary.id === venueId);
  return entry ? entry.create() : undefined;
}

export function buildSeatIndex(venue: VenueDefinition): ReadonlyMap<string, Seat> {
  const map = new Map<string, Seat>();
  for (const seat of venue.seats) {
    map.set(seat.id, seat);
  }
  return map;
}
