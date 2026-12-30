import { createEsplanadeConcertHall } from './esplanadeConcertHall';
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
