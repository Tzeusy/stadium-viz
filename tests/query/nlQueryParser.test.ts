import { describe, expect, it } from 'vitest';
import type {
  SeatHeatmapScore,
  VenueAcousticHeatmap,
} from '../../src/acoustics/types';
import { MockLiveSeatMapAdapter } from '../../src/adapters/ticketing/mockLiveAdapter';
import type {
  LiveEventSeatMap,
  SeatTicketingState,
} from '../../src/adapters/ticketing/types';
import {
  buildSuggestedQueries,
  findSeatMatches,
  parseNaturalLanguageQuery,
  type QueryContext,
  type QueryTrackSummary,
} from '../../src/query';
import { createEsplanadeConcertHall } from '../../src/venues/esplanadeConcertHall';
import { createSingaporeIndoorStadium } from '../../src/venues/singaporeIndoorStadium';
import { createSingaporeNationalStadium } from '../../src/venues/singaporeNationalStadium';
import { getVenueById, listVenues } from '../../src/venues/registry';
import type {
  Seat,
  VenueDefinition,
  VenueSummary,
} from '../../src/venues/types';

const SAMPLE_VENUES: readonly VenueSummary[] = [
  {
    id: 'esplanade-concert-hall',
    name: 'Esplanade Concert Hall',
    city: 'Singapore',
    country: 'Singapore',
    totalSeats: 1825,
    architectureStyle: 'Modified Shoebox-with-Galleries',
  },
  {
    id: 'national-stadium-sg',
    name: 'Singapore National Stadium',
    city: 'Singapore',
    country: 'Singapore',
    totalSeats: 55000,
    architectureStyle: 'Retractable-Roof Domed Bowl',
  },
  {
    id: 'singapore-indoor-stadium',
    name: 'Singapore Indoor Stadium',
    city: 'Singapore',
    country: 'Singapore',
    totalSeats: 12000,
    architectureStyle: 'Enclosed Multi-Purpose Arena',
  },
  {
    id: 'auriga-retractable-arena',
    name: 'Auriga Retractable Arena',
    city: 'Metropolis',
    country: 'Testland',
    totalSeats: 16,
    architectureStyle: 'Retractable-Roof Stadium',
  },
];

const SAMPLE_TRACKS: readonly QueryTrackSummary[] = [
  {
    id: 'pachelbel-canon',
    title: 'Canon in D Major',
    composer: 'Johann Pachelbel',
  },
  {
    id: 'beethoven-sym5',
    title: 'Symphony No. 5 in C Minor',
    composer: 'Ludwig van Beethoven',
  },
  {
    id: 'bach-cello-suite1',
    title: 'Cello Suite No. 1 in G Major',
    composer: 'Johann Sebastian Bach',
  },
  {
    id: 'satie-gymnopedie1',
    title: 'Gymnopedie No. 1',
    composer: 'Erik Satie',
  },
];

function buildSyntheticRetractableArena(): VenueDefinition {
  const seats: Seat[] = [];
  let idx = 0;

  const addSeat = (params: {
    id: string;
    tierId: string;
    sectionId: string;
    sectionLabel: string;
    row: string;
    number: number;
    label: string;
    x: number;
    y: number;
    z: number;
    dist: number;
    hAngle: number;
    vAngle: number;
    underOverhang: boolean;
    quality: Seat['sightline']['quality'];
    priceCategory: Seat['priceCategory'];
  }): void => {
    seats.push({
      id: params.id,
      instanceIndex: idx++,
      tierId: params.tierId,
      sectionId: params.sectionId,
      sectionLabel: params.sectionLabel,
      row: params.row,
      number: params.number,
      label: params.label,
      position: { x: params.x, y: params.y, z: params.z },
      eyePosition: { x: params.x, y: params.y + 1.18, z: params.z },
      facingYawRad: Math.PI,
      facingPitchRad: (params.vAngle * Math.PI) / 180,
      map2D: { x: 0.5, y: 0.5 },
      sightline: {
        distanceToStageM: params.dist,
        horizontalAngleDeg: params.hAngle,
        verticalAngleDeg: params.vAngle,
        underOverhang: params.underOverhang,
        overhangClearanceM: params.underOverhang ? 3.2 : null,
        quality: params.quality,
        note: 'Synthetic test seat.',
      },
      priceCategory: params.priceCategory,
      acousticZone: params.tierId,
    });
  };

  // Lower Bowl Row A (Seats 1..4) and Row B (Seats 1..10)
  for (let n = 1; n <= 4; n++) {
    const x = (n - 2.5) * 1.0;
    addSeat({
      id: `LB-A-0${n}`,
      tierId: 'lower-bowl',
      sectionId: 'LB-C',
      sectionLabel: 'Lower Bowl Center',
      row: 'A',
      number: n,
      label: `Lower Bowl Row A Seat ${n}`,
      x,
      y: 2.0,
      z: 18.0,
      dist: 20 + Math.abs(x) * 0.2,
      hAngle: Math.abs(x) * 3,
      vAngle: -2,
      underOverhang: false,
      quality: 'unobstructed',
      priceCategory: 'CAT1',
    });
  }

  for (let n = 1; n <= 10; n++) {
    const x = (n - 5.5) * 1.0;
    addSeat({
      id: `LB-B-${n < 10 ? `0${n}` : `${n}`}`,
      tierId: 'lower-bowl',
      sectionId: 'LB-C',
      sectionLabel: 'Lower Bowl Center',
      row: 'B',
      number: n,
      label: `Lower Bowl Row B Seat ${n}`,
      x,
      y: 3.0,
      z: 22.0,
      dist: 24 + Math.abs(x) * 0.2,
      hAngle: Math.abs(x) * 2.5,
      vAngle: -3,
      underOverhang: false,
      quality: 'unobstructed',
      priceCategory: 'CAT2',
    });
  }

  // Upper Tier Row E (Seats 11..12)
  addSeat({
    id: 'UT-E-11',
    tierId: 'upper-tier',
    sectionId: 'UT-C',
    sectionLabel: 'Upper Tier Center',
    row: 'E',
    number: 11,
    label: 'Upper Tier Row E Seat 11',
    x: -0.5,
    y: 16.0,
    z: 44.0,
    dist: 48,
    hAngle: 1.5,
    vAngle: -18,
    underOverhang: false,
    quality: 'elevated',
    priceCategory: 'CAT4',
  });

  addSeat({
    id: 'UT-E-12',
    tierId: 'upper-tier',
    sectionId: 'UT-C',
    sectionLabel: 'Upper Tier Center',
    row: 'E',
    number: 12,
    label: 'Upper Tier Row E Seat 12',
    x: 0.5,
    y: 16.0,
    z: 44.0,
    dist: 48,
    hAngle: 1.5,
    vAngle: -18,
    underOverhang: false,
    quality: 'elevated',
    priceCategory: 'CAT5',
  });

  return {
    id: 'auriga-retractable-arena',
    name: 'Auriga Retractable Arena',
    city: 'Metropolis',
    country: 'Testland',
    enclosureType: 'retractable-roof',
    architectureStyle: 'Retractable-Roof Stadium',
    acousticsDesigner: 'Synthetic Acoustic Lab',
    architecture: {
      wallTreatment: 'concrete-bowl',
      stageShape: 'end-stage',
      rearStageFeature: 'led-wall',
      palette: {
        shellHex: '#181c24',
        woodPrimaryHex: '#4f5664',
        woodAccentHex: '#313640',
        seatFabricHex: '#1e4b8f',
        metalRailHex: '#b0b8c5',
        stageFloorHex: '#22262e',
      },
    },
    surfaceMaterials: {
      stage: { absorption: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1], scattering: 0.2 },
      walls: { absorption: [0.1, 0.1, 0.1, 0.12, 0.14, 0.16], scattering: 0.35 },
      ceiling: { absorption: [0.2, 0.2, 0.25, 0.25, 0.3, 0.3], scattering: 0.3 },
      floor: { absorption: [0.45, 0.55, 0.65, 0.72, 0.74, 0.76], scattering: 0.6 },
      balcony: { absorption: [0.1, 0.1, 0.1, 0.1, 0.12, 0.14], scattering: 0.3 },
      canopy: { absorption: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1], scattering: 0.1 },
      reverbChamber: { absorption: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1], scattering: 0.5 },
      banner: { absorption: [0.3, 0.5, 0.75, 0.85, 0.88, 0.88], scattering: 0.7 },
    },
    capacity: {
      standard: seats.length,
      choir: 0,
      total: seats.length,
    },
    dimensions: {
      widthM: 80,
      minZM: -20,
      maxZM: 70,
      ceilingHeightM: 42,
      hallVolumeM3: 180000,
      reverbChamberVolumeM3: 0,
    },
    stage: {
      widthM: 36,
      depthM: 14,
      heightM: 1.8,
      frontEdgeZ: 0,
      focusPoint: { x: 0, y: 2.5, z: -4 },
      orchestraSources: [
        {
          id: 'src-orch',
          label: 'Center Stage',
          position: { x: 0, y: 2.5, z: -4 },
          direction: { x: 0, y: 0, z: 1 },
          directivityExponent: 0.7,
          weight: 1,
          pan: 0,
        },
      ],
      soloSources: [
        {
          id: 'src-solo',
          label: 'Solo Mic',
          position: { x: 0, y: 2.2, z: -2 },
          direction: { x: 0, y: 0, z: 1 },
          directivityExponent: 0.5,
          weight: 1,
          pan: 0,
        },
      ],
      paSources: [
        {
          id: 'src-pa',
          label: 'Stadium Line Array',
          position: { x: 0, y: 14, z: 0 },
          direction: { x: 0, y: -0.2, z: 0.98 },
          directivityExponent: 2.0,
          weight: 1,
          pan: 0,
        },
      ],
    },
    canopy: null,
    balconies: [],
    tiers: [
      {
        id: 'lower-bowl',
        name: 'Lower Bowl',
        shortCode: 'LB',
        levelIndex: 0,
        description: 'Main raked lower bowl.',
        seatCount: 14,
      },
      {
        id: 'upper-tier',
        name: 'Upper Tier',
        shortCode: 'UT',
        levelIndex: 1,
        description: 'Elevated stadium upper deck.',
        seatCount: 2,
      },
    ],
    acousticPresets: [
      {
        id: 'roof-closed',
        name: 'Roof Closed',
        description: 'Retractable dome sealed for enclosed concert acoustics.',
        canopyHeightM: null,
        chamberDoorOpenness: 0,
        bannerAbsorption: 0.5,
        roofOpenRatio: 0,
        soundSourceMode: 'pa-line-array',
        targetRt60Sec: 2.4,
      },
      {
        id: 'roof-open',
        name: 'Roof Open',
        description: 'Open-sky dome minimizing ceiling reflections.',
        canopyHeightM: null,
        chamberDoorOpenness: 0,
        bannerAbsorption: 0.15,
        roofOpenRatio: 1,
        soundSourceMode: 'pa-line-array',
        targetRt60Sec: 1.1,
      },
      {
        id: 'stadium-concert',
        name: 'Stadium Concert (PA)',
        description: 'High-output concert line array tuning with draped banners.',
        canopyHeightM: null,
        chamberDoorOpenness: 0,
        bannerAbsorption: 0.85,
        roofOpenRatio: 0,
        soundSourceMode: 'pa-line-array',
        targetRt60Sec: 1.6,
      },
    ],
    defaultSeatId: 'LB-A-01',
    seats,
  };
}

function makeHeatmap(
  venueId: string,
  entries: ReadonlyArray<SeatHeatmapScore>,
): VenueAcousticHeatmap {
  const seats: Record<string, SeatHeatmapScore> = {};
  let minScore = Number.POSITIVE_INFINITY;
  let maxScore = Number.NEGATIVE_INFINITY;
  for (const e of entries) {
    seats[e.seatId] = e;
    if (e.overallScore < minScore) minScore = e.overallScore;
    if (e.overallScore > maxScore) maxScore = e.overallScore;
  }
  return {
    venueId,
    seats,
    minScore: Number.isFinite(minScore) ? minScore : 0,
    maxScore: Number.isFinite(maxScore) ? maxScore : 100,
  };
}

function makeEventMap(
  venueId: string,
  seatStates: Readonly<Record<string, SeatTicketingState>>,
): LiveEventSeatMap {
  return {
    eventId: `${venueId}-test-event`,
    venueId,
    title: 'Test Gala Performance',
    subtitle: 'Deterministic Test Fixture',
    dateIso: '2027-01-16T19:30:00+08:00',
    currency: 'SGD',
    acousticPresetId: 'symphonic',
    updatedAtIso: '2026-12-30T12:00:00.000Z',
    seatStates,
  };
}

describe('Natural-language seat & hall query parser (Esplanade + venue-agnostic)', () => {
  const esplanade = createEsplanadeConcertHall();
  const syntheticArena = buildSyntheticRetractableArena();

  const esplanadeCtx: QueryContext = {
    venue: esplanade,
    availableVenues: SAMPLE_VENUES,
    availableTracks: SAMPLE_TRACKS,
  };

  const syntheticCtx: QueryContext = {
    venue: syntheticArena,
    availableVenues: SAMPLE_VENUES,
    availableTracks: SAMPLE_TRACKS,
  };

  describe('1. select-seat (exact ID, shorthand, fuzzy, and refusal)', () => {
    it('resolves exact seat IDs and canonical variants on Esplanade and synthetic venues', () => {
      const exactEsplanade = parseNaturalLanguageQuery('ST-H-19', esplanadeCtx);
      expect(exactEsplanade.type).toBe('select-seat');
      if (exactEsplanade.type === 'select-seat') {
        expect(exactEsplanade.seat.id).toBe('ST-H-19');
        expect(exactEsplanade.matchKind).toBe('exact-id');
      }

      const lowerZeroStripped = parseNaturalLanguageQuery(
        'go to st-h-09',
        esplanadeCtx,
      );
      expect(lowerZeroStripped.type).toBe('select-seat');
      if (lowerZeroStripped.type === 'select-seat') {
        expect(lowerZeroStripped.seat.id).toBe('ST-H-09');
        expect(lowerZeroStripped.matchKind).toBe('exact-id');
      }

      const circle2Id = parseNaturalLanguageQuery('C2-C-B-12', esplanadeCtx);
      expect(circle2Id.type).toBe('select-seat');
      if (circle2Id.type === 'select-seat') {
        expect(circle2Id.seat.id).toBe('C2-C-B-12');
        expect(circle2Id.matchKind).toBe('exact-id');
      }

      const syntheticId = parseNaturalLanguageQuery('LB-A-01', syntheticCtx);
      expect(syntheticId.type).toBe('select-seat');
      if (syntheticId.type === 'select-seat') {
        expect(syntheticId.seat.id).toBe('LB-A-01');
        expect(syntheticId.matchKind).toBe('exact-id');
      }

      const syntheticNoPad = parseNaturalLanguageQuery('lb a 1', syntheticCtx);
      expect(syntheticNoPad.type).toBe('select-seat');
      if (syntheticNoPad.type === 'select-seat') {
        expect(syntheticNoPad.seat.id).toBe('LB-A-01');
      }
    });

    it('resolves shorthand and fuzzy tier/section expressions across both venues', () => {
      const cases: ReadonlyArray<{
        query: string;
        ctx: QueryContext;
        expectedId: string;
      }> = [
        { query: 'Stalls D14', ctx: esplanadeCtx, expectedId: 'ST-D-14' },
        {
          query: 'Circle 2 Row B Seat 12',
          ctx: esplanadeCtx,
          expectedId: 'C2-C-B-12',
        },
        {
          query: 'Circle 2 Left Row B Seat 12',
          ctx: esplanadeCtx,
          expectedId: 'C2-L-B-12',
        },
        {
          query: 'Foyer Stalls Q 10',
          ctx: esplanadeCtx,
          expectedId: 'FS-Q-10',
        },
        { query: 'Choir C20', ctx: esplanadeCtx, expectedId: 'CH-C-20' },
        { query: 'Foyer Q10', ctx: esplanadeCtx, expectedId: 'FS-Q-10' },
        { query: 'Stals D14', ctx: esplanadeCtx, expectedId: 'ST-D-14' },
        {
          query: 'Upper Tier Row E Seat 12',
          ctx: syntheticCtx,
          expectedId: 'UT-E-12',
        },
        { query: 'Lower Bowl B 8', ctx: syntheticCtx, expectedId: 'LB-B-08' },
        { query: 'LB A1', ctx: syntheticCtx, expectedId: 'LB-A-01' },
      ];

      for (const tc of cases) {
        const res = parseNaturalLanguageQuery(tc.query, tc.ctx);
        expect(res.type, `Query "${tc.query}"`).toBe('select-seat');
        if (res.type === 'select-seat') {
          expect(res.seat.id, `Query "${tc.query}"`).toBe(tc.expectedId);
        }
      }
    });

    it('refuses out-of-range seat numbers, nonexistent rows, and unknown seat IDs with suggestions', () => {
      const outOfRange = parseNaturalLanguageQuery(
        'Stalls Row D Seat 99',
        esplanadeCtx,
      );
      expect(outOfRange.type).toBe('not-found');
      if (outOfRange.type === 'not-found') {
        expect(outOfRange.reason).toMatch(/out of range/i);
        expect(outOfRange.reason).toMatch(/1–34/);
        expect(outOfRange.closestSeat?.id).toBe('ST-D-34');
        expect(outOfRange.suggestions.length).toBeGreaterThan(0);
      }

      const zeroSeat = parseNaturalLanguageQuery('ST-H-00', esplanadeCtx);
      expect(zeroSeat.type).toBe('not-found');
      if (zeroSeat.type === 'not-found') {
        expect(zeroSeat.closestSeat?.id).toBe('ST-H-01');
      }

      const badRow = parseNaturalLanguageQuery(
        'Stalls Row Z Seat 5',
        esplanadeCtx,
      );
      expect(badRow.type).toBe('not-found');
      if (badRow.type === 'not-found') {
        expect(badRow.reason).toMatch(/Row Z does not exist/i);
      }

      const unknownId = parseNaturalLanguageQuery('XX-Z-99', esplanadeCtx);
      expect(unknownId.type).toBe('not-found');
      if (unknownId.type === 'not-found') {
        expect(unknownId.closestSeat).toBeNull();
        expect(unknownId.suggestions.length).toBeGreaterThan(0);
      }

      const syntheticOutOfRange = parseNaturalLanguageQuery(
        'Lower Bowl B 99',
        syntheticCtx,
      );
      expect(syntheticOutOfRange.type).toBe('not-found');
      if (syntheticOutOfRange.type === 'not-found') {
        expect(syntheticOutOfRange.closestSeat?.id).toBe('LB-B-10');
        expect(syntheticOutOfRange.reason).toMatch(/1–10/);
      }
    });
  });

  describe('2. compare-seats', () => {
    it('resolves both seats across shorthand and ID formats on Esplanade and synthetic venues', () => {
      const cmp1 = parseNaturalLanguageQuery(
        'compare Stalls D14 and Circle 1 A10',
        esplanadeCtx,
      );
      expect(cmp1.type).toBe('compare-seats');
      if (cmp1.type === 'compare-seats') {
        expect(cmp1.seatA.id).toBe('ST-D-14');
        expect(cmp1.seatB.id).toBe('C1-C-A-10');
      }

      const cmp2 = parseNaturalLanguageQuery('ST-H-19 vs FS-W-18', esplanadeCtx);
      expect(cmp2.type).toBe('compare-seats');
      if (cmp2.type === 'compare-seats') {
        expect(cmp2.seatA.id).toBe('ST-H-19');
        expect(cmp2.seatB.id).toBe('FS-W-18');
      }

      const cmpSynth = parseNaturalLanguageQuery(
        'compare Lower Bowl B 8 and Upper Tier Row E Seat 12',
        syntheticCtx,
      );
      expect(cmpSynth.type).toBe('compare-seats');
      if (cmpSynth.type === 'compare-seats') {
        expect(cmpSynth.seatA.id).toBe('LB-B-08');
        expect(cmpSynth.seatB.id).toBe('UT-E-12');
      }
    });

    it('returns not-found when either seat in a comparison is invalid', () => {
      const badCmp = parseNaturalLanguageQuery(
        'compare ST-H-19 and FAKE-Z-99',
        esplanadeCtx,
      );
      expect(badCmp.type).toBe('not-found');
      if (badCmp.type === 'not-found') {
        expect(badCmp.reason).toMatch(/FAKE/i);
      }
    });
  });

  describe('3. recommend-seat (all criteria, heatmap, eventMap, tie-breaking)', () => {
    it('supports all structural & geometric recommendation queries on Esplanade', () => {
      const bestCenter = parseNaturalLanguageQuery(
        'best center view',
        esplanadeCtx,
      );
      expect(bestCenter.type).toBe('recommend-seat');
      if (bestCenter.type === 'recommend-seat') {
        expect(bestCenter.criterion).toBe('best-center-view');
        expect(bestCenter.seat.sightline.quality).toBe('unobstructed');
        expect(bestCenter.seat.sightline.horizontalAngleDeg).toBeLessThan(5);
      }

      const behind = parseNaturalLanguageQuery(
        'behind the orchestra',
        esplanadeCtx,
      );
      expect(behind.type).toBe('recommend-seat');
      if (behind.type === 'recommend-seat') {
        expect(behind.criterion).toBe('behind-orchestra');
        expect(behind.seat.sightline.quality).toBe('rear-stage');
        expect(behind.seat.tierId).toBe('choir');
      }

      const underBalc = parseNaturalLanguageQuery(
        'under balcony',
        esplanadeCtx,
      );
      expect(underBalc.type).toBe('recommend-seat');
      if (underBalc.type === 'recommend-seat') {
        expect(underBalc.criterion).toBe('under-balcony');
        expect(underBalc.seat.sightline.underOverhang).toBe(true);
      }

      const frontRow = parseNaturalLanguageQuery('front row', esplanadeCtx);
      expect(frontRow.type).toBe('recommend-seat');
      if (frontRow.type === 'recommend-seat') {
        expect(frontRow.criterion).toBe('front-row');
        expect(frontRow.seat.tierId).toBe('stalls');
        expect(frontRow.seat.row).toBe('A');
      }

      const elevated = parseNaturalLanguageQuery('elevated view', esplanadeCtx);
      expect(elevated.type).toBe('recommend-seat');
      if (elevated.type === 'recommend-seat') {
        expect(elevated.criterion).toBe('elevated-view');
        expect(elevated.seat.sightline.quality).toBe('elevated');
      }

      // Synthetic venue without rear-stage or under-balcony seats refuses cleanly
      const noRear = parseNaturalLanguageQuery(
        'behind the orchestra',
        syntheticCtx,
      );
      expect(noRear.type).toBe('not-found');

      const noOverhang = parseNaturalLanguageQuery(
        'under balcony',
        syntheticCtx,
      );
      expect(noOverhang.type).toBe('not-found');

      // Elevated view and front row work dynamically on synthetic venue
      const synthElevated = parseNaturalLanguageQuery(
        'elevated view',
        syntheticCtx,
      );
      expect(synthElevated.type).toBe('recommend-seat');
      if (synthElevated.type === 'recommend-seat') {
        expect(synthElevated.seat.tierId).toBe('upper-tier');
      }

      const synthFront = parseNaturalLanguageQuery('front row', syntheticCtx);
      expect(synthFront.type).toBe('recommend-seat');
      if (synthFront.type === 'recommend-seat') {
        expect(synthFront.seat.tierId).toBe('lower-bowl');
        expect(synthFront.seat.row).toBe('A');
      }
    });

    it('uses VenueAcousticHeatmap metrics for best acoustics, clearest sound, and most direct', () => {
      const heatmap = makeHeatmap(syntheticArena.id, [
        {
          seatId: 'LB-A-01',
          overallScore: 78,
          c80Db: 1.2,
          drrDb: 3.9,
          rt60MidSec: 1.6,
          warmth: 1.05,
        },
        {
          seatId: 'LB-B-05',
          overallScore: 95,
          c80Db: 2.0,
          drrDb: 0.4,
          rt60MidSec: 1.8,
          warmth: 1.1,
        },
        {
          seatId: 'UT-E-12',
          overallScore: 70,
          c80Db: 5.4,
          drrDb: -2.1,
          rt60MidSec: 1.5,
          warmth: 0.95,
        },
      ]);

      const ctxWithHeat: QueryContext = {
        ...syntheticCtx,
        heatmap,
      };

      const bestAc = parseNaturalLanguageQuery('best acoustics', ctxWithHeat);
      expect(bestAc.type).toBe('recommend-seat');
      if (bestAc.type === 'recommend-seat') {
        expect(bestAc.usedHeatmap).toBe(true);
        expect(bestAc.seat.id).toBe('LB-B-05');
      }

      const clearest = parseNaturalLanguageQuery('clearest sound', ctxWithHeat);
      expect(clearest.type).toBe('recommend-seat');
      if (clearest.type === 'recommend-seat') {
        expect(clearest.usedHeatmap).toBe(true);
        expect(clearest.seat.id).toBe('UT-E-12');
      }

      const direct = parseNaturalLanguageQuery('most direct', ctxWithHeat);
      expect(direct.type).toBe('recommend-seat');
      if (direct.type === 'recommend-seat') {
        expect(direct.usedHeatmap).toBe(true);
        expect(direct.seat.id).toBe('LB-A-01');
      }

      // Ignores stale heatmap from a different venueId
      const staleCtx: QueryContext = {
        ...esplanadeCtx,
        heatmap,
      };
      const staleRes = parseNaturalLanguageQuery('best acoustics', staleCtx);
      expect(staleRes.type).toBe('recommend-seat');
      if (staleRes.type === 'recommend-seat') {
        expect(staleRes.usedHeatmap).toBe(false);
      }
    });

    it('filters to available seats and prices when LiveEventSeatMap is supplied', async () => {
      const adapter = new MockLiveSeatMapAdapter();
      const snapshots = await adapter.fetchEventSnapshots(esplanade.id, {
        seed: 42,
        nowIso: '2026-12-30T12:00:00.000Z',
      });
      const eventMap = snapshots[0]!;
      const ctxWithLive: QueryContext = {
        ...esplanadeCtx,
        eventMap,
      };

      const bestAvail = parseNaturalLanguageQuery(
        'best available seat',
        ctxWithLive,
      );
      expect(bestAvail.type).toBe('recommend-seat');
      if (bestAvail.type === 'recommend-seat') {
        expect(bestAvail.usedEventMap).toBe(true);
        expect(bestAvail.availableOnly).toBe(true);
        expect(eventMap.seatStates[bestAvail.seat.id]?.status).toBe('available');
      }

      const cheapest = parseNaturalLanguageQuery(
        'cheapest available',
        ctxWithLive,
      );
      expect(cheapest.type).toBe('recommend-seat');
      if (cheapest.type === 'recommend-seat') {
        expect(cheapest.usedEventMap).toBe(true);
        const pickedState = eventMap.seatStates[cheapest.seat.id]!;
        expect(pickedState.status).toBe('available');
        const minAvailablePrice = Math.min(
          ...esplanade.seats
            .map((s) => eventMap.seatStates[s.id])
            .filter(
              (st): st is SeatTicketingState =>
                st !== undefined && st.status === 'available',
            )
            .map((st) => st.price),
        );
        expect(pickedState.price).toBe(minAvailablePrice);
      }

      // Sold-out highest-scoring seat is skipped in favor of next available seat
      const syntheticStates: Record<string, SeatTicketingState> = {};
      for (const s of syntheticArena.seats) {
        syntheticStates[s.id] = {
          status: 'sold',
          price: 120,
          category: s.priceCategory,
        };
      }
      syntheticStates['LB-B-03'] = {
        status: 'available',
        price: 95,
        category: 'CAT2',
      };
      syntheticStates['UT-E-11'] = {
        status: 'available',
        price: 45,
        category: 'CAT4',
      };
      syntheticStates['UT-E-12'] = {
        status: 'held',
        price: 30,
        category: 'CAT5',
      };

      const syntheticEventMap = makeEventMap(syntheticArena.id, syntheticStates);
      const syntheticHeatmap = makeHeatmap(syntheticArena.id, [
        {
          seatId: 'LB-A-01',
          overallScore: 99, // sold!
          c80Db: 4,
          drrDb: 2,
          rt60MidSec: 1.5,
          warmth: 1,
        },
        {
          seatId: 'LB-B-03',
          overallScore: 88, // available!
          c80Db: 3,
          drrDb: 1,
          rt60MidSec: 1.6,
          warmth: 1,
        },
        {
          seatId: 'UT-E-11',
          overallScore: 72, // available & cheapest!
          c80Db: 2,
          drrDb: -1,
          rt60MidSec: 1.6,
          warmth: 1,
        },
      ]);

      const synthLiveCtx: QueryContext = {
        ...syntheticCtx,
        eventMap: syntheticEventMap,
        heatmap: syntheticHeatmap,
      };

      const synthBestAvail = parseNaturalLanguageQuery(
        'best available seat',
        synthLiveCtx,
      );
      expect(synthBestAvail.type).toBe('recommend-seat');
      if (synthBestAvail.type === 'recommend-seat') {
        expect(synthBestAvail.seat.id).toBe('LB-B-03');
      }

      const synthCheapest = parseNaturalLanguageQuery(
        'cheapest available',
        synthLiveCtx,
      );
      expect(synthCheapest.type).toBe('recommend-seat');
      if (synthCheapest.type === 'recommend-seat') {
        // Must skip held UT-E-12 ($30) and pick available UT-E-11 ($45)
        expect(synthCheapest.seat.id).toBe('UT-E-11');
      }

      // Completely sold-out event returns not-found rather than a sold seat
      const soldOutStates: Record<string, SeatTicketingState> = {};
      for (const s of syntheticArena.seats) {
        soldOutStates[s.id] = {
          status: 'sold',
          price: 80,
          category: s.priceCategory,
        };
      }
      const soldOutRes = parseNaturalLanguageQuery('best available seat', {
        ...syntheticCtx,
        eventMap: makeEventMap(syntheticArena.id, soldOutStates),
      });
      expect(soldOutRes.type).toBe('not-found');
    });

    it('breaks all scoring ties strictly and deterministically by seat.instanceIndex', () => {
      // Give later-indexed and earlier-indexed seats identical heatmap scores
      const tiedHeatmap = makeHeatmap(syntheticArena.id, [
        {
          seatId: 'UT-E-12', // higher instanceIndex
          overallScore: 91,
          c80Db: 4.5,
          drrDb: 2.5,
          rt60MidSec: 1.5,
          warmth: 1,
        },
        {
          seatId: 'LB-B-04', // lower instanceIndex
          overallScore: 91,
          c80Db: 4.5,
          drrDb: 2.5,
          rt60MidSec: 1.5,
          warmth: 1,
        },
        {
          seatId: 'LB-A-02', // lowest instanceIndex among tied seats
          overallScore: 91,
          c80Db: 4.5,
          drrDb: 2.5,
          rt60MidSec: 1.5,
          warmth: 1,
        },
      ]);

      const tiedCtx: QueryContext = {
        ...syntheticCtx,
        heatmap: tiedHeatmap,
      };

      for (const q of ['best acoustics', 'clearest sound', 'most direct']) {
        const first = parseNaturalLanguageQuery(q, tiedCtx);
        const second = parseNaturalLanguageQuery(q, tiedCtx);
        expect(first).toEqual(second);
        expect(first.type).toBe('recommend-seat');
        if (first.type === 'recommend-seat') {
          expect(first.seat.id).toBe('LB-A-02');
          expect(first.candidates.slice(0, 3).map((s) => s.id)).toEqual([
            'LB-A-02',
            'LB-B-04',
            'UT-E-12',
          ]);
        }
      }

      // Tied ticket prices also tie-break strictly by instanceIndex
      const tiedPrices: Record<string, SeatTicketingState> = {};
      for (const s of syntheticArena.seats) {
        tiedPrices[s.id] = {
          status:
            s.id === 'LB-B-02' || s.id === 'UT-E-11' ? 'available' : 'sold',
          price: 50,
          category: s.priceCategory,
        };
      }
      const priceTie = parseNaturalLanguageQuery('cheapest available', {
        ...syntheticCtx,
        eventMap: makeEventMap(syntheticArena.id, tiedPrices),
      });
      expect(priceTie.type).toBe('recommend-seat');
      if (priceTie.type === 'recommend-seat') {
        expect(priceTie.seat.id).toBe('LB-B-02');
      }
    });
  });

  describe('4. switch-venue', () => {
    it('matches venues dynamically from availableVenues and reports unknown venues cleanly', () => {
      const toNational = parseNaturalLanguageQuery(
        'switch to National Stadium',
        esplanadeCtx,
      );
      expect(toNational.type).toBe('switch-venue');
      if (toNational.type === 'switch-venue') {
        expect(toNational.venue.id).toBe('national-stadium-sg');
        expect(toNational.alreadyActive).toBe(false);
      }

      const toIndoor = parseNaturalLanguageQuery(
        'open Indoor Stadium',
        esplanadeCtx,
      );
      expect(toIndoor.type).toBe('switch-venue');
      if (toIndoor.type === 'switch-venue') {
        expect(toIndoor.venue.id).toBe('singapore-indoor-stadium');
        expect(toIndoor.alreadyActive).toBe(false);
      }

      const toEsplanade = parseNaturalLanguageQuery(
        'go to Esplanade',
        esplanadeCtx,
      );
      expect(toEsplanade.type).toBe('switch-venue');
      if (toEsplanade.type === 'switch-venue') {
        expect(toEsplanade.venue.id).toBe('esplanade-concert-hall');
        expect(toEsplanade.alreadyActive).toBe(true);
      }

      const missingVenue = parseNaturalLanguageQuery(
        'switch to Royal Albert Hall',
        esplanadeCtx,
      );
      expect(missingVenue.type).toBe('not-found');
    });
  });

  describe('5. set-acoustic-preset', () => {
    it('matches presets dynamically on Esplanade and synthetic retractable-roof venues', () => {
      const chamber = parseNaturalLanguageQuery('chamber mode', esplanadeCtx);
      expect(chamber.type).toBe('set-acoustic-preset');
      if (chamber.type === 'set-acoustic-preset') {
        expect(chamber.preset.id).toBe('chamber');
      }

      const symphonic = parseNaturalLanguageQuery('symphonic', esplanadeCtx);
      expect(symphonic.type).toBe('set-acoustic-preset');
      if (symphonic.type === 'set-acoustic-preset') {
        expect(symphonic.preset.id).toBe('symphonic');
      }

      const amplified = parseNaturalLanguageQuery('amplified', esplanadeCtx);
      expect(amplified.type).toBe('set-acoustic-preset');
      if (amplified.type === 'set-acoustic-preset') {
        expect(amplified.preset.id).toBe('amplified');
      }

      const roofOpenPreset = parseNaturalLanguageQuery(
        'roof open',
        syntheticCtx,
      );
      expect(roofOpenPreset.type).toBe('set-acoustic-preset');
      if (roofOpenPreset.type === 'set-acoustic-preset') {
        expect(roofOpenPreset.preset.id).toBe('roof-open');
      }

      const roofClosedPreset = parseNaturalLanguageQuery(
        'roof closed',
        syntheticCtx,
      );
      expect(roofClosedPreset.type).toBe('set-acoustic-preset');
      if (roofClosedPreset.type === 'set-acoustic-preset') {
        expect(roofClosedPreset.preset.id).toBe('roof-closed');
      }
    });
  });

  describe('6. adjust-acoustics (roof, canopy clamping, chambers, banners, graceful unavailability)', () => {
    it('adjusts canopy with min/max clamping, chambers, and banners on Esplanade', () => {
      const lower = parseNaturalLanguageQuery('lower canopy', esplanadeCtx);
      expect(lower.type).toBe('adjust-acoustics');
      if (lower.type === 'adjust-acoustics') {
        expect(lower.supported).toBe(true);
        expect(lower.patch.canopyHeightM).toBe(esplanade.canopy!.minHeightM);
      }

      const raise = parseNaturalLanguageQuery('raise canopy', esplanadeCtx);
      expect(raise.type).toBe('adjust-acoustics');
      if (raise.type === 'adjust-acoustics') {
        expect(raise.supported).toBe(true);
        expect(raise.patch.canopyHeightM).toBe(esplanade.canopy!.maxHeightM);
      }

      const exactCanopy = parseNaturalLanguageQuery('canopy 12m', esplanadeCtx);
      expect(exactCanopy.type).toBe('adjust-acoustics');
      if (exactCanopy.type === 'adjust-acoustics') {
        expect(exactCanopy.supported).toBe(true);
        expect(exactCanopy.clamped).toBe(false);
        expect(exactCanopy.patch.canopyHeightM).toBe(12);
      }

      const clampedHigh = parseNaturalLanguageQuery('canopy 30m', esplanadeCtx);
      expect(clampedHigh.type).toBe('adjust-acoustics');
      if (clampedHigh.type === 'adjust-acoustics') {
        expect(clampedHigh.supported).toBe(true);
        expect(clampedHigh.clamped).toBe(true);
        expect(clampedHigh.patch.canopyHeightM).toBe(
          esplanade.canopy!.maxHeightM,
        );
        expect(clampedHigh.notice).toMatch(/clamped/i);
      }

      const openChambers = parseNaturalLanguageQuery(
        'open chambers',
        esplanadeCtx,
      );
      expect(openChambers.type).toBe('adjust-acoustics');
      if (openChambers.type === 'adjust-acoustics') {
        expect(openChambers.supported).toBe(true);
        expect(openChambers.patch.chamberDoorOpenness).toBe(1);
      }

      const closeChambers = parseNaturalLanguageQuery(
        'close chambers',
        esplanadeCtx,
      );
      expect(closeChambers.type).toBe('adjust-acoustics');
      if (closeChambers.type === 'adjust-acoustics') {
        expect(closeChambers.supported).toBe(true);
        expect(closeChambers.patch.chamberDoorOpenness).toBe(0);
      }

      const deployBanners = parseNaturalLanguageQuery(
        'deploy banners',
        esplanadeCtx,
      );
      expect(deployBanners.type).toBe('adjust-acoustics');
      if (deployBanners.type === 'adjust-acoustics') {
        expect(deployBanners.supported).toBe(true);
        expect(deployBanners.patch.bannerAbsorption).toBe(1);
      }

      const retractBanners = parseNaturalLanguageQuery(
        'retract banners',
        esplanadeCtx,
      );
      expect(retractBanners.type).toBe('adjust-acoustics');
      if (retractBanners.type === 'adjust-acoustics') {
        expect(retractBanners.supported).toBe(true);
        expect(retractBanners.patch.bannerAbsorption).toBe(0);
      }
    });

    it('controls retractable roof and gives explicit graceful notices for unsupported features', () => {
      const openRoof = parseNaturalLanguageQuery('open roof', syntheticCtx);
      expect(openRoof.type).toBe('adjust-acoustics');
      if (openRoof.type === 'adjust-acoustics') {
        expect(openRoof.supported).toBe(true);
        expect(openRoof.patch.roofOpenRatio).toBe(1);
      }

      const closeRoof = parseNaturalLanguageQuery('close roof', syntheticCtx);
      expect(closeRoof.type).toBe('adjust-acoustics');
      if (closeRoof.type === 'adjust-acoustics') {
        expect(closeRoof.supported).toBe(true);
        expect(closeRoof.patch.roofOpenRatio).toBe(0);
      }

      // Canopy unavailable on synthetic arena (canopy === null)
      const noCanopy = parseNaturalLanguageQuery('canopy 12m', syntheticCtx);
      expect(noCanopy.type).toBe('adjust-acoustics');
      if (noCanopy.type === 'adjust-acoustics') {
        expect(noCanopy.supported).toBe(false);
        expect(noCanopy.patch).toEqual({});
        expect(noCanopy.notice).toMatch(/does not have an adjustable acoustic canopy/i);
      }

      const lowerNoCanopy = parseNaturalLanguageQuery(
        'lower canopy',
        syntheticCtx,
      );
      expect(lowerNoCanopy.type).toBe('adjust-acoustics');
      if (lowerNoCanopy.type === 'adjust-acoustics') {
        expect(lowerNoCanopy.supported).toBe(false);
        expect(lowerNoCanopy.patch).toEqual({});
      }

      // Coupled reverb chambers unavailable when reverbChamberVolumeM3 === 0
      const noChambers = parseNaturalLanguageQuery(
        'open chambers',
        syntheticCtx,
      );
      expect(noChambers.type).toBe('adjust-acoustics');
      if (noChambers.type === 'adjust-acoustics') {
        expect(noChambers.supported).toBe(false);
        expect(noChambers.patch).toEqual({});
        expect(noChambers.notice).toMatch(/reverberation chambers/i);
      }

      // Roof unavailable on enclosed concert hall
      const noRoofOnEsplanade = parseNaturalLanguageQuery(
        'open roof',
        esplanadeCtx,
      );
      expect(noRoofOnEsplanade.type).toBe('adjust-acoustics');
      if (noRoofOnEsplanade.type === 'adjust-acoustics') {
        expect(noRoofOnEsplanade.supported).toBe(false);
        expect(noRoofOnEsplanade.patch).toEqual({});
        expect(noRoofOnEsplanade.notice).toMatch(/without a retractable roof/i);
      }
    });
  });

  describe('7. toggle-overlay', () => {
    it('handles sound rays, heatmap, and overview camera controls', () => {
      const showRays = parseNaturalLanguageQuery(
        'show sound rays',
        esplanadeCtx,
      );
      expect(showRays.type).toBe('toggle-overlay');
      if (showRays.type === 'toggle-overlay') {
        expect(showRays.target).toBe('sound-rays');
        expect(showRays.action).toBe('show');
        expect(showRays.enabled).toBe(true);
      }

      const hideRays = parseNaturalLanguageQuery(
        'hide sound rays',
        esplanadeCtx,
      );
      expect(hideRays.type).toBe('toggle-overlay');
      if (hideRays.type === 'toggle-overlay') {
        expect(hideRays.target).toBe('sound-rays');
        expect(hideRays.action).toBe('hide');
        expect(hideRays.enabled).toBe(false);
      }

      const showHeat = parseNaturalLanguageQuery('show heatmap', syntheticCtx);
      expect(showHeat.type).toBe('toggle-overlay');
      if (showHeat.type === 'toggle-overlay') {
        expect(showHeat.target).toBe('heatmap');
        expect(showHeat.action).toBe('show');
        expect(showHeat.enabled).toBe(true);
      }

      const hideHeat = parseNaturalLanguageQuery('hide heatmap', syntheticCtx);
      expect(hideHeat.type).toBe('toggle-overlay');
      if (hideHeat.type === 'toggle-overlay') {
        expect(hideHeat.target).toBe('heatmap');
        expect(hideHeat.action).toBe('hide');
        expect(hideHeat.enabled).toBe(false);
      }

      for (const q of ['reset overview', 'overview camera']) {
        const res = parseNaturalLanguageQuery(q, esplanadeCtx);
        expect(res.type).toBe('toggle-overlay');
        if (res.type === 'toggle-overlay') {
          expect(res.target).toBe('overview-camera');
          expect(res.action).toBe('reset');
        }
      }
    });
  });

  describe('8. audio-control', () => {
    it('handles playback, dry/wet bypass, and dynamic track matching', () => {
      const play = parseNaturalLanguageQuery('play', esplanadeCtx);
      expect(play.type).toBe('audio-control');
      if (play.type === 'audio-control') {
        expect(play.command).toBe('play');
        expect(play.track).toBeNull();
      }

      const pause = parseNaturalLanguageQuery('pause', esplanadeCtx);
      expect(pause.type).toBe('audio-control');
      if (pause.type === 'audio-control') {
        expect(pause.command).toBe('pause');
      }

      for (const q of ['dry audio', 'bypass hall']) {
        const dry = parseNaturalLanguageQuery(q, esplanadeCtx);
        expect(dry.type).toBe('audio-control');
        if (dry.type === 'audio-control') {
          expect(dry.command).toBe('set-dry');
        }
      }

      for (const q of ['wet audio', 'hall acoustics']) {
        const wet = parseNaturalLanguageQuery(q, esplanadeCtx);
        expect(wet.type).toBe('audio-control');
        if (wet.type === 'audio-control') {
          expect(wet.command).toBe('set-wet');
        }
      }

      const trackCases: ReadonlyArray<{ query: string; expectedId: string }> = [
        { query: 'play Pachelbel', expectedId: 'pachelbel-canon' },
        { query: 'play Beethoven', expectedId: 'beethoven-sym5' },
        { query: 'play Bach', expectedId: 'bach-cello-suite1' },
        { query: 'play Satie', expectedId: 'satie-gymnopedie1' },
      ];
      for (const tc of trackCases) {
        const res = parseNaturalLanguageQuery(tc.query, syntheticCtx);
        expect(res.type).toBe('audio-control');
        if (res.type === 'audio-control') {
          expect(res.command).toBe('select-track');
          expect(res.track?.id).toBe(tc.expectedId);
        }
      }

      const missingTrack = parseNaturalLanguageQuery(
        'play Vivaldi Four Seasons',
        esplanadeCtx,
      );
      expect(missingTrack.type).toBe('not-found');
    });
  });

  describe('9. help / unknown and buildSuggestedQueries', () => {
    it('returns venue-derived help and unknown guidance with dynamic examples', () => {
      for (const q of ['', '   ', 'help', '?']) {
        const res = parseNaturalLanguageQuery(q, syntheticCtx);
        expect(res.type).toBe('help');
        if (res.type === 'help') {
          expect(res.guidance).toContain(syntheticArena.name);
          expect(res.guidance).toContain('sightlines');
          expect(res.guidance).not.toContain('cheapest available');
          expect(res.examples.length).toBeGreaterThanOrEqual(5);
        }
      }

      const unk = parseNaturalLanguageQuery(
        'order pineapple pizza',
        esplanadeCtx,
      );
      expect(unk.type).toBe('unknown');
      if (unk.type === 'unknown') {
        expect(unk.guidance).toContain(esplanade.name);
        expect(unk.examples.length).toBeGreaterThanOrEqual(5);
      }
    });

    it('builds 5-6 tailored, capability-accurate suggestions that all round-trip cleanly', () => {
      const esplanadeSuggestions = buildSuggestedQueries(esplanadeCtx);
      expect(esplanadeSuggestions.length).toBeGreaterThanOrEqual(5);
      expect(esplanadeSuggestions.length).toBeLessThanOrEqual(6);
      expect(esplanadeSuggestions.some((s) => /canopy/i.test(s))).toBe(true);
      expect(esplanadeSuggestions.some((s) => /roof/i.test(s))).toBe(false);

      for (const suggestion of esplanadeSuggestions) {
        const parsed = parseNaturalLanguageQuery(suggestion, esplanadeCtx);
        expect(
          parsed.type,
          `Esplanade suggestion "${suggestion}" must parse cleanly`,
        ).not.toBe('unknown');
        expect(
          parsed.type,
          `Esplanade suggestion "${suggestion}" must not be not-found`,
        ).not.toBe('not-found');
        if (parsed.type === 'adjust-acoustics') {
          expect(parsed.supported).toBe(true);
        }
      }

      const syntheticOnlyCtx: QueryContext = {
        ...syntheticCtx,
        availableVenues: [
          SAMPLE_VENUES[3]!,
          {
            id: 'metropolis-dome',
            name: 'Metropolis Dome',
            city: 'Metropolis',
            country: 'Testland',
            totalSeats: 24000,
            architectureStyle: 'Domed Arena',
          },
        ],
      };

      const syntheticSuggestions = buildSuggestedQueries(syntheticOnlyCtx);
      expect(syntheticSuggestions.length).toBeGreaterThanOrEqual(5);
      expect(syntheticSuggestions.length).toBeLessThanOrEqual(6);
      expect(syntheticSuggestions.some((s) => /roof/i.test(s))).toBe(true);
      expect(syntheticSuggestions.some((s) => /canopy/i.test(s))).toBe(false);
      expect(syntheticSuggestions.some((s) => /chambers/i.test(s))).toBe(false);
      expect(
        syntheticSuggestions.some((s) => /stalls|esplanade|circle|choir/i.test(s)),
      ).toBe(false);

      for (const suggestion of syntheticSuggestions) {
        const parsed = parseNaturalLanguageQuery(suggestion, syntheticOnlyCtx);
        expect(
          parsed.type,
          `Synthetic suggestion "${suggestion}" must parse cleanly`,
        ).not.toBe('unknown');
        expect(
          parsed.type,
          `Synthetic suggestion "${suggestion}" must not be not-found`,
        ).not.toBe('not-found');
        if (parsed.type === 'adjust-acoustics') {
          expect(parsed.supported).toBe(true);
        }
      }
    });

    it('supports tier-scoped recommendations, lower-bound canopy clamping, and ratio percentages', () => {
      const scopedFront = parseNaturalLanguageQuery(
        'front row in Circle 1',
        esplanadeCtx,
      );
      expect(scopedFront.type).toBe('recommend-seat');
      if (scopedFront.type === 'recommend-seat') {
        expect(scopedFront.tierFilterId).toBe('circle-1');
        expect(scopedFront.seat.tierId).toBe('circle-1');
      }

      const lowClamp = parseNaturalLanguageQuery('canopy 4m', esplanadeCtx);
      expect(lowClamp.type).toBe('adjust-acoustics');
      if (lowClamp.type === 'adjust-acoustics') {
        expect(lowClamp.supported).toBe(true);
        expect(lowClamp.clamped).toBe(true);
        expect(lowClamp.patch.canopyHeightM).toBe(esplanade.canopy!.minHeightM);
      }

      const halfRoof = parseNaturalLanguageQuery('roof 50%', syntheticCtx);
      expect(halfRoof.type).toBe('adjust-acoustics');
      if (halfRoof.type === 'adjust-acoustics') {
        expect(halfRoof.supported).toBe(true);
        expect(halfRoof.patch.roofOpenRatio).toBe(0.5);
      }

      const bannersPct = parseNaturalLanguageQuery('banners 60%', esplanadeCtx);
      expect(bannersPct.type).toBe('adjust-acoustics');
      if (bannersPct.type === 'adjust-acoustics') {
        expect(bannersPct.supported).toBe(true);
        expect(bannersPct.patch.bannerAbsorption).toBe(0.6);
      }

      const rowOnly = parseNaturalLanguageQuery('Stalls Row H', esplanadeCtx);
      expect(rowOnly.type).toBe('select-seat');
      if (rowOnly.type === 'select-seat') {
        expect(rowOnly.seat.tierId).toBe('stalls');
        expect(rowOnly.seat.row).toBe('H');
      }
    });

    it('handles negative ratio clamping, trailing punctuation, comma compares, scope errors, and collision guards across real Singapore venues', () => {
      const indoor = createSingaporeIndoorStadium();
      const national = createSingaporeNationalStadium();
      const realVenues = listVenues();
      const realTracks = [
        { id: 'pachelbel-canon', title: 'Canon in D Major', composer: 'Johann Pachelbel (c. 1680)' },
        { id: 'beethoven-ode-to-joy', title: 'Symphony No. 9 — Ode to Joy', composer: 'Ludwig van Beethoven (1824)' },
        { id: 'satie-gymnopedie', title: 'Gymnopédie No. 1 (Piano & Flute)', composer: 'Erik Satie (1888)' },
      ];
      const realEsplanadeCtx: QueryContext = {
        venue: esplanade,
        availableVenues: realVenues,
        availableTracks: realTracks,
      };
      const nationalCtx: QueryContext = {
        venue: national,
        availableVenues: realVenues,
        availableTracks: realTracks,
      };
      const indoorCtx: QueryContext = {
        venue: indoor,
        availableVenues: realVenues,
        availableTracks: realTracks,
      };

      // Negative percentages and out-of-range decimals clamp cleanly to [0, 1]
      const negRoof = parseNaturalLanguageQuery('roof -10%', nationalCtx);
      expect(negRoof.type).toBe('adjust-acoustics');
      if (negRoof.type === 'adjust-acoustics') {
        expect(negRoof.patch.roofOpenRatio).toBe(0);
        expect(negRoof.clamped).toBe(true);
      }
      const highRoof = parseNaturalLanguageQuery('roof 1.5', nationalCtx);
      expect(highRoof.type).toBe('adjust-acoustics');
      if (highRoof.type === 'adjust-acoustics') {
        expect(highRoof.patch.roofOpenRatio).toBe(1);
        expect(highRoof.clamped).toBe(true);
      }

      // Trailing punctuation & comma-separated comparisons work cleanly
      const punctSeat = parseNaturalLanguageQuery('ST-H-19?', realEsplanadeCtx);
      expect(punctSeat.type).toBe('select-seat');
      const punctIndoor = parseNaturalLanguageQuery('LB-C-C-13!', indoorCtx);
      expect(punctIndoor.type).toBe('select-seat');
      const commaCmp = parseNaturalLanguageQuery('compare ST-H-19, FS-W-18?', realEsplanadeCtx);
      expect(commaCmp.type).toBe('compare-seats');

      // Short/common tokens must NOT hijack bare track/venue/preset matching
      for (const token of ['no', '1', '-1', '5', 'd', 'c']) {
        expect(parseNaturalLanguageQuery(token, realEsplanadeCtx).type).toBe('unknown');
      }
      expect(parseNaturalLanguageQuery('open', nationalCtx).type).toBe('unknown');
      expect(parseNaturalLanguageQuery('stadium', realEsplanadeCtx).type).toBe('unknown');
      expect(parseNaturalLanguageQuery('concert', nationalCtx).type).toBe('unknown');

      // Ambiguous "switch to Stadium" across 2 stadiums refuses visibly
      const ambigVenue = parseNaturalLanguageQuery('switch to Stadium', realEsplanadeCtx);
      expect(ambigVenue.type).toBe('not-found');

      // Unrecognized explicit "in <area>" fails visibly; section scope filters accurately
      const badScope = parseNaturalLanguageQuery('front row in Circle 1', nationalCtx);
      expect(badScope.type).toBe('not-found');
      const leftSection = parseNaturalLanguageQuery('best seat in Circle 2 Left', realEsplanadeCtx);
      expect(leftSection.type).toBe('recommend-seat');
      if (leftSection.type === 'recommend-seat') {
        expect(leftSection.seat.sectionId).toBe('C2-L');
      }

      // Huge out-of-range seat numbers clamp to max seat (not float precision collapse)
      const hugeSeat = parseNaturalLanguageQuery('ST-H-999999999999999999999', realEsplanadeCtx);
      expect(hugeSeat.type).toBe('not-found');
      if (hugeSeat.type === 'not-found') {
        expect(hugeSeat.closestSeat?.id).toBe('ST-H-38');
      }

      // Bare row+seat shorthand without tier prefix (e.g. "p27", "P-27", "row P-27", "row P27", "row H 19")
      const bareP27 = parseNaturalLanguageQuery('p27', realEsplanadeCtx);
      expect(bareP27.type).toBe('select-seat');
      if (bareP27.type === 'select-seat') {
        expect(bareP27.seat.row).toBe('P');
        expect(bareP27.seat.number).toBe(27);
        expect(bareP27.seat.id).toBe('ST-P-27');
        expect(bareP27.matchedSeats.map((s) => s.id)).toEqual(['ST-P-27']);
      }

      for (const variant of ['P-27', 'row P-27', 'row P27', 'row P 27']) {
        const res = parseNaturalLanguageQuery(variant, realEsplanadeCtx);
        expect(res.type).toBe('select-seat');
        if (res.type === 'select-seat') {
          expect(res.seat.id).toBe('ST-P-27');
        }
      }

      const bareRowWords = parseNaturalLanguageQuery('row H 19', realEsplanadeCtx);
      expect(bareRowWords.type).toBe('select-seat');
      if (bareRowWords.type === 'select-seat') {
        expect(bareRowWords.seat.id).toBe('ST-H-19');
      }

      // Multi-tier bare shorthand ("b10") returns ALL matching seats across tiers (primary tier first)
      const multiB10 = parseNaturalLanguageQuery('b10', realEsplanadeCtx);
      expect(multiB10.type).toBe('select-seat');
      if (multiB10.type === 'select-seat') {
        expect(multiB10.seat.id).toBe('ST-B-10');
        expect(multiB10.matchedSeats.length).toBeGreaterThanOrEqual(4);
        const ids = new Set(multiB10.matchedSeats.map((s) => s.id));
        expect(ids.has('ST-B-10')).toBe(true);
        expect(ids.has('C1-C-B-10')).toBe(true);
        expect(ids.has('C2-C-B-10')).toBe(true);
        expect(ids.has('CH-B-10')).toBe(true);
        expect(multiB10.summary).toContain('Highlighted');
      }

      // Live helper findSeatMatches returns all multi-tier matches and partial ID prefixes
      const liveB10 = findSeatMatches('b10', realEsplanadeCtx.venue);
      expect(liveB10.length).toBeGreaterThanOrEqual(4);
      expect(liveB10[0]?.id).toBe('ST-B-10');
      const livePrefix = findSeatMatches('ST-P-2', realEsplanadeCtx.venue);
      expect(livePrefix.some((s) => s.id === 'ST-P-27')).toBe(true);

      // Bare out-of-range row+seat gives helpful not-found + closestSeat
      const bareOut = parseNaturalLanguageQuery('p99', realEsplanadeCtx);
      expect(bareOut.type).toBe('not-found');
      if (bareOut.type === 'not-found') {
        expect(bareOut.closestSeat?.row).toBe('P');
      }

      // Bare compare with shorthands works seamlessly
      const bareCmp = parseNaturalLanguageQuery('compare p27 and d14', realEsplanadeCtx);
      expect(bareCmp.type).toBe('compare-seats');
      if (bareCmp.type === 'compare-seats') {
        expect(bareCmp.seatA.id).toBe('ST-P-27');
        expect(bareCmp.seatB.id).toBe('ST-D-14');
      }

      // Tier short codes like "C1" and "go to C1" must not be hijacked as Row C Seat 1
      expect(parseNaturalLanguageQuery('C1', realEsplanadeCtx).type).toBe('unknown');
      expect(parseNaturalLanguageQuery('go to C1', realEsplanadeCtx).type).toBe('unknown');
      // Explicit "seat C1" or "row C 1" still resolves Row C Seat 1 intentionally
      const explicitSeatC1 = parseNaturalLanguageQuery('seat C1', realEsplanadeCtx);
      expect(explicitSeatC1.type).toBe('select-seat');
      if (explicitSeatC1.type === 'select-seat') {
        expect(explicitSeatC1.seat.row).toBe('C');
        expect(explicitSeatC1.seat.number).toBe(1);
      }

      // ISO acoustic metrics & non-seat compact tokens never misparse as seats
      for (const nonSeat of ['c80', 'd50', 'rt60', 'lf80', 'no9', 'in 3', 'in3']) {
        expect(parseNaturalLanguageQuery(nonSeat, realEsplanadeCtx).type).toBe('unknown');
      }

      // Dynamic venue-agnostic tier short-code protection works on synthetic venues too (e.g. T1)
      const synthVenue = createSingaporeIndoorStadium();
      const synthCtx: QueryContext = {
        venue: synthVenue,
        availableVenues: SAMPLE_VENUES,
      };
      const indoorTierCode = synthVenue.tiers[0]!.shortCode;
      expect(parseNaturalLanguageQuery(indoorTierCode, synthCtx).type).not.toBe('select-seat');
    });

    it('switches unambiguously across all 9 Singapore theatres/venues and disambiguates Esplanade & Victoria twin venues', () => {
      const realVenues = listVenues();
      const ctx: QueryContext = {
        venue: esplanade,
        availableVenues: realVenues,
      };

      const unambiguousCases: Array<[string, string]> = [
        ['switch to Victoria Concert Hall', 'victoria-concert-hall'],
        ['switch to Victoria Theatre', 'victoria-theatre'],
        ['switch to Esplanade Theatre', 'esplanade-theatre'],
        ['switch to Esplanade Concert Hall', 'esplanade-concert-hall'],
        ['switch to The Star Theatre', 'the-star-theatre'],
        ['open Star Theater', 'the-star-theatre'],
        ['go to Sands Theatre', 'sands-theatre-mbs'],
        ['switch to Marina Bay Sands', 'sands-theatre-mbs'],
        ['switch to Capitol Theatre', 'capitol-theatre'],
      ];

      for (const [query, expectedVenueId] of unambiguousCases) {
        const res = parseNaturalLanguageQuery(query, ctx);
        expect(res.type, `Query "${query}" should switch venue`).toBe('switch-venue');
        if (res.type === 'switch-venue') {
          expect(res.venue.id).toBe(expectedVenueId);
        }
      }

      // Twin venues refuse silent tie-breaking (explicit, bare, and prefix/typo) and suggest exact matches
      for (const query of ['switch to Victoria', 'Victoria', 'switch to Vict']) {
        const res = parseNaturalLanguageQuery(query, ctx);
        expect(res.type, `Ambiguous "${query}" should return not-found`).toBe('not-found');
        if (res.type === 'not-found') {
          expect(res.suggestions).toContain('switch to Victoria Concert Hall');
          expect(res.suggestions).toContain('switch to Victoria Theatre');
        }
      }

      for (const query of ['switch to Esplanade', 'Esplanade', 'switch to Esplanad']) {
        const res = parseNaturalLanguageQuery(query, ctx);
        expect(res.type, `Ambiguous "${query}" should return not-found`).toBe('not-found');
        if (res.type === 'not-found') {
          expect(res.suggestions).toContain('switch to Esplanade Concert Hall');
          expect(res.suggestions).toContain('switch to Esplanade Theatre');
        }
      }

      // Bare generic nouns ("theatre", "theater") do not hijack venue or preset switching
      expect(parseNaturalLanguageQuery('theatre', ctx).type).toBe('unknown');
      expect(parseNaturalLanguageQuery('theater', ctx).type).toBe('unknown');

      // Authentic theatre-specific seats, pit rows, and named balcony tiers resolve cleanly
      const vt = getVenueById('victoria-theatre')!;
      const vtPitRes = parseNaturalLanguageQuery('PA11', {
        venue: vt,
        availableVenues: realVenues,
      });
      expect(vtPitRes.type).toBe('select-seat');
      if (vtPitRes.type === 'select-seat') {
        expect(vtPitRes.seat.id).toBe('ST-PA-11');
      }

      const star = getVenueById('the-star-theatre')!;
      const starAa = parseNaturalLanguageQuery('ST-AA-20', {
        venue: star,
        availableVenues: realVenues,
      });
      expect(starAa.type).toBe('select-seat');
      if (starAa.type === 'select-seat') {
        expect(starAa.seat.id).toBe('ST-AA-20');
      }
      const starBox = findSeatMatches('BX-A', star);
      expect(starBox.length).toBe(12);

      const cap = getVenueById('capitol-theatre')!;
      const capDc = parseNaturalLanguageQuery('Dress Circle Row B Seat 10', {
        venue: cap,
        availableVenues: realVenues,
      });
      expect(capDc.type).toBe('select-seat');
      if (capDc.type === 'select-seat') {
        expect(capDc.seat.tierId).toBe('dress-circle');
      }

      const et = getVenueById('esplanade-theatre')!;
      const etFoyer = parseNaturalLanguageQuery('Foyer Stalls Row O Seat 10', {
        venue: et,
        availableVenues: realVenues,
      });
      expect(etFoyer.type).toBe('select-seat');
      if (etFoyer.type === 'select-seat') {
        expect(etFoyer.seat.tierId).toBe('foyer-stalls');
      }
    });
  });
});
