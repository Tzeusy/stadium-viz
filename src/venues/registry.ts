import { createCapitolTheatre } from './capitolTheatre';
import { createEsplanadeConcertHall } from './esplanadeConcertHall';
import { createEsplanadeTheatre } from './esplanadeTheatre';
import { createSandsTheatreMbs } from './sandsTheatreMbs';
import { createSingaporeIndoorStadium } from './singaporeIndoorStadium';
import { createSingaporeNationalStadium } from './singaporeNationalStadium';
import { createTheStarTheatre } from './theStarTheatre';
import { createVictoriaConcertHall } from './victoriaConcertHall';
import { createVictoriaTheatre } from './victoriaTheatre';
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
      acousticsDesigner: 'Artec Consultants (Russell Johnson)',
      officialUrl: 'https://www.esplanade.com/venues-and-spaces/concert-hall',
    },
    create: createEsplanadeConcertHall,
  },
  {
    summary: {
      id: 'esplanade-theatre',
      name: 'Esplanade Theatre',
      city: 'Singapore',
      country: 'Singapore',
      totalSeats: 1948,
      architectureStyle: '4-Level European Horseshoe Opera & Lyric Theatre',
      acousticsDesigner: 'Artec Consultants & DP Architects (2002)',
      officialUrl: 'https://www.esplanade.com/venues-and-spaces/theatre',
    },
    create: createEsplanadeTheatre,
  },
  {
    summary: {
      id: 'victoria-concert-hall',
      name: 'Victoria Concert Hall',
      city: 'Singapore',
      country: 'Singapore',
      totalSeats: 673,
      architectureStyle: 'Neo-Classical Shoebox Concert Hall (1905 / 2014)',
      acousticsDesigner: 'Arup Acoustics & Kahle Acoustics (W Architects, 2014)',
      officialUrl:
        'https://artshousegroup.sg/victoria-theatre-and-victoria-concert-hall',
    },
    create: createVictoriaConcertHall,
  },
  {
    summary: {
      id: 'victoria-theatre',
      name: 'Victoria Theatre',
      city: 'Singapore',
      country: 'Singapore',
      totalSeats: 614,
      architectureStyle: 'Heritage Neo-Classical Proscenium Theatre (1862 / 2014)',
      acousticsDesigner: 'Arup Acoustics & W Architects (2014)',
      officialUrl:
        'https://artshousegroup.sg/victoria-theatre-and-victoria-concert-hall',
    },
    create: createVictoriaTheatre,
  },
  {
    summary: {
      id: 'the-star-theatre',
      name: 'The Star Theatre',
      city: 'Singapore',
      country: 'Singapore',
      totalSeats: 5142,
      architectureStyle: '5,142-Seat Horseshoe Performing Arts & Concert Theatre',
      acousticsDesigner: 'Artec Consultants & Aedas (Andrew Bromberg, 2012)',
      officialUrl: 'https://www.thestar.sg/the-star-theatre/',
    },
    create: createTheStarTheatre,
  },
  {
    summary: {
      id: 'sands-theatre-mbs',
      name: 'Sands Theatre at Marina Bay Sands',
      city: 'Singapore',
      country: 'Singapore',
      totalSeats: 2155,
      architectureStyle: 'Broadway / West End 3-Tier Proscenium Theatre',
      acousticsDesigner: 'Moshe Safdie & Arup Acoustics (2010)',
      officialUrl:
        'https://www.marinabaysands.com/entertainment/sands-theatre.html',
    },
    create: createSandsTheatreMbs,
  },
  {
    summary: {
      id: 'capitol-theatre',
      name: 'Capitol Theatre',
      city: 'Singapore',
      country: 'Singapore',
      totalSeats: 977,
      architectureStyle: '1930s Art Deco Proscenium & Domed Heritage Theatre',
      acousticsDesigner:
        'Keys & Dowdeswell (1930) / Shimizu & Arup Restoration (2015)',
      officialUrl: 'https://capitolsingapore.com/capitol-theatre/',
    },
    create: createCapitolTheatre,
  },
  {
    summary: {
      id: 'singapore-indoor-stadium',
      name: 'Singapore Indoor Stadium',
      city: 'Singapore',
      country: 'Singapore',
      totalSeats: 1890,
      architectureStyle: 'Diamond-Roof Multi-Purpose Arena',
      acousticsDesigner: 'Kenzo Tange & Associates / RSP Acoustics',
      officialUrl:
        'https://www.thekallang.com.sg/venues-and-amenities/singapore-indoor-stadium/',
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
      acousticsDesigner: 'Arup Sport & DP Architects',
      officialUrl:
        'https://www.thekallang.com.sg/venues-and-amenities/national-stadium/',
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
