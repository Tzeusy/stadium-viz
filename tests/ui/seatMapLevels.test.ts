import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SeatMap2D } from '../../src/ui/SeatMap2D';
import {
  buildVenueElevationLevels,
  computeGhostReferenceSeats,
  formatElevationRange,
  formatElevationShort,
  resolveLevelForSeat,
  stepElevationLevel,
} from '../../src/ui/seatMapLevels';
import { createEsplanadeConcertHall } from '../../src/venues/esplanadeConcertHall';
import { getVenueById, listVenues } from '../../src/venues/registry';
import type { VenueDefinition } from '../../src/venues/types';

describe('2D Seat Map elevation level grouping & navigation', () => {
  it('groups co-level tiers cleanly across all registered Singapore venues without losing or duplicating seats', () => {
    const venues = listVenues();
    expect(venues.length).toBeGreaterThanOrEqual(3);

    for (const summary of venues) {
      const venue = getVenueById(summary.id)!;
      const levels = buildVenueElevationLevels(venue);
      expect(levels.length).toBeGreaterThanOrEqual(2);

      // Strictly ascending levelIndex & complete seat coverage
      let coveredSeats = 0;
      for (let i = 0; i < levels.length; i++) {
        const lvl = levels[i]!;
        expect(lvl.badge).toBe(`L${i + 1}`);
        expect(lvl.seatCount).toBe(lvl.seats.length);
        expect(lvl.seatCount).toBeGreaterThan(0);
        expect(lvl.minElevationM).toBeLessThanOrEqual(lvl.maxElevationM);
        if (i > 0) {
          expect(lvl.levelIndex).toBeGreaterThan(levels[i - 1]!.levelIndex);
        }
        coveredSeats += lvl.seatCount;
      }
      expect(coveredSeats).toBe(venue.seats.length);
    }
  });

  it('groups Esplanade Concert Hall into 4 physical elevations (L1 Stalls+Foyer, L2 Circle 1+Choir, L3 Circle 2, L4 Circle 3)', () => {
    const esplanade = createEsplanadeConcertHall();
    const levels = buildVenueElevationLevels(esplanade);

    expect(levels.map((l) => l.badge)).toEqual(['L1', 'L2', 'L3', 'L4']);
    expect(levels[0]!.tierIds).toEqual(['stalls', 'foyer-stalls']);
    expect(levels[0]!.elevationShortLabel).toBe('0m');
    expect(levels[1]!.tierIds).toEqual(['circle-1', 'choir']);
    expect(levels[1]!.elevationShortLabel).toBe('+6m');
    expect(levels[2]!.tierIds).toEqual(['circle-2']);
    expect(levels[2]!.elevationShortLabel).toBe('+10m');
    expect(levels[3]!.tierIds).toEqual(['circle-3']);
    expect(levels[3]!.elevationShortLabel).toBe('+14m');

    // Every Circle 3 seat resolves to L4
    const c3Seat = esplanade.seats.find((s) => s.tierId === 'circle-3')!;
    expect(resolveLevelForSeat(levels, c3Seat)?.badge).toBe('L4');
  });

  it('steps elevation levels up and down with strict clamping and handles All-mode entry', () => {
    const esplanade = createEsplanadeConcertHall();
    const levels = buildVenueElevationLevels(esplanade);

    expect(stepElevationLevel(levels, 0, 'down')).toBe(0);
    expect(stepElevationLevel(levels, 0, 'up')).toBe(1);
    expect(stepElevationLevel(levels, 1, 'up')).toBe(2);
    expect(stepElevationLevel(levels, 3, 'up')).toBe(3);
    expect(stepElevationLevel(levels, 3, 'down')).toBe(2);
    expect(stepElevationLevel(levels, null, 'up')).toBe(3);
    expect(stepElevationLevel(levels, null, 'down')).toBe(0);
    expect(stepElevationLevel([], 0, 'up')).toBeNull();
  });

  it('computes ghost reference footprints using ground level for upper balconies and adjacent upper level for ground', () => {
    const esplanade = createEsplanadeConcertHall();
    const levels = buildVenueElevationLevels(esplanade);

    const upperGhost = computeGhostReferenceSeats(levels, 3);
    expect(upperGhost.length).toBe(levels[0]!.seatCount);
    expect(upperGhost.every((s) => levels[0]!.tierIds.includes(s.tierId))).toBe(
      true,
    );

    const groundGhost = computeGhostReferenceSeats(levels, 0);
    expect(groundGhost.length).toBe(levels[1]!.seatCount);
  });

  it('formats elevation labels cleanly for zero, positive, and negative elevations', () => {
    expect(formatElevationShort(0.2, true)).toBe('0m');
    expect(formatElevationShort(5.8, false)).toBe('+6m');
    expect(formatElevationShort(-2.4, false)).toBe('-2m');
    expect(formatElevationRange(0, 3.7)).toBe('0.0–3.7 m');
    expect(formatElevationRange(14.1, 16.1)).toBe('+14.1–16.1 m');
    expect(formatElevationRange(6.0, 6.05)).toBe('+6.0 m');
  });

  it('renders the architectural elevation rail, ghosted reference layer, and sub-tier filter on Esplanade Concert Hall', () => {
    const esplanade = createEsplanadeConcertHall();
    const c3Seat = esplanade.seats.find((s) => s.tierId === 'circle-3')!;

    const levelMarkup = renderToStaticMarkup(
      createElement(SeatMap2D, {
        venue: esplanade,
        selectedSeatId: c3Seat.id,
        hoveredSeatId: null,
        compareSeatAId: null,
        compareSeatBId: null,
        seatColorMode: 'architectural',
        heatmapMetric: 'overallScore',
        heatmap: null,
        onSelectSeat: () => {},
        onHoverSeat: () => {},
        collapsed: false,
        onToggleCollapse: () => {},
      }),
    );

    // Elevation rail with top-down L4 -> L1 buttons and elevation labels
    expect(levelMarkup).toContain('aria-label="Floor elevation switcher"');
    expect(levelMarkup).toContain('aria-orientation="vertical"');
    expect(levelMarkup).toContain('>L4<');
    expect(levelMarkup).toContain('>+14m<');
    expect(levelMarkup).toContain('>L1<');
    expect(levelMarkup).toContain('>0m<');
    expect(levelMarkup).toContain('Circle 3');

    // Non-interactive ghost reference layer rendered behind active level
    expect(levelMarkup).toContain('class="seatmap-ghost-layer"');
    expect(levelMarkup).toContain('pointer-events="none"');

    // Only active level's seats (Circle 3 = 234) are clickable data-seat-id dots (not stacked 1,825)
    const clickableDots = levelMarkup.match(/data-seat-id="/g)?.length ?? 0;
    expect(clickableDots).toBe(234);

    // Ground level (L1) renders co-level sub-tier tabs (Stalls & Foyer Stalls)
    const stallsSeat = esplanade.seats.find((s) => s.tierId === 'stalls')!;
    const groundMarkup = renderToStaticMarkup(
      createElement(SeatMap2D, {
        venue: esplanade,
        selectedSeatId: stallsSeat.id,
        hoveredSeatId: null,
        compareSeatAId: null,
        compareSeatBId: null,
        seatColorMode: 'architectural',
        heatmapMetric: 'overallScore',
        heatmap: null,
        onSelectSeat: () => {},
        onHoverSeat: () => {},
        collapsed: false,
        onToggleCollapse: () => {},
      }),
    );
    expect(groundMarkup).toContain('All L1');
    expect(groundMarkup).toContain('Stalls');
    expect(groundMarkup).toContain('Foyer Stalls');
    expect(groundMarkup.match(/data-seat-id="/g)?.length).toBe(
      582 + 312,
    );
  });

  it('renders unstacked per-level mini floor plans in All view with zero overlapping levels', () => {
    const esplanade = createEsplanadeConcertHall();
    const allMarkup = renderToStaticMarkup(
      createElement(SeatMap2D, {
        venue: esplanade,
        selectedSeatId: esplanade.defaultSeatId,
        hoveredSeatId: null,
        compareSeatAId: null,
        compareSeatBId: null,
        seatColorMode: 'architectural',
        heatmapMetric: 'overallScore',
        heatmap: null,
        onSelectSeat: () => {},
        onHoverSeat: () => {},
        collapsed: false,
        onToggleCollapse: () => {},
        initialViewMode: 'all',
      }),
    );

    expect(allMarkup).toContain('All 4 Elevations');
    expect(allMarkup).toContain('aria-label="All venue elevations unstacked"');

    // One separate mini-level card & floor-plan SVG per elevation level (4 total)
    const cardCount = allMarkup.match(/data-level-index="/g)?.length ?? 0;
    expect(cardCount).toBe(4);
    const planSvgCount =
      allMarkup.match(/class="seatmap-svg seatmap-svg--mini"/g)?.length ?? 0;
    expect(planSvgCount).toBe(4);

    // All 1,825 seats remain individually clickable across the 4 unstacked plans
    const clickableDots = allMarkup.match(/data-seat-id="/g)?.length ?? 0;
    expect(clickableDots).toBe(esplanade.seats.length);
  });

  it('omits the multi-floor elevation rail cleanly for single-level venues', () => {
    const esplanade = createEsplanadeConcertHall();
    const groundOnlySeats = esplanade.seats.filter((s) => s.tierId === 'stalls');
    const singleLevelVenue: VenueDefinition = {
      ...esplanade,
      id: 'single-level-recital',
      name: 'Single-Level Recital Hall',
      tiers: [esplanade.tiers[0]!],
      seats: groundOnlySeats,
      defaultSeatId: groundOnlySeats[0]!.id,
      capacity: {
        standard: groundOnlySeats.length,
        choir: 0,
        total: groundOnlySeats.length,
      },
    };

    const markup = renderToStaticMarkup(
      createElement(SeatMap2D, {
        venue: singleLevelVenue,
        selectedSeatId: singleLevelVenue.defaultSeatId,
        hoveredSeatId: null,
        compareSeatAId: null,
        compareSeatBId: null,
        seatColorMode: 'architectural',
        heatmapMetric: 'overallScore',
        heatmap: null,
        onSelectSeat: () => {},
        onHoverSeat: () => {},
        collapsed: false,
        onToggleCollapse: () => {},
      }),
    );

    expect(markup).not.toContain('aria-label="Floor elevation switcher"');
    expect(markup).not.toContain('class="seatmap-ghost-layer"');
    expect(markup.match(/data-seat-id="/g)?.length).toBe(
      groundOnlySeats.length,
    );
  });
});
