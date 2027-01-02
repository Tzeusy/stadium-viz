import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { VenueAcousticHeatmap } from '../../src/acoustics';
import {
  DEFAULT_SEAT_COLOR_MODE,
  HEATMAP_CSS_GRADIENT,
} from '../../src/engine';
import { App } from '../../src/ui/App';
import { SeatMap2D } from '../../src/ui/SeatMap2D';
import { buildVenueElevationLevels } from '../../src/ui/seatMapLevels';
import {
  DEFAULT_ZOOM_STATE,
  MAX_ZOOM,
  MIN_ZOOM,
  clampZoomState,
  clientPointToSvg,
  computeOptimalDotRadius,
  computeProjectedMinSeatSpacing,
  computeZoomedViewBox,
  panZoomState,
  zoomAroundPoint,
  type SeatToSvgFn,
} from '../../src/ui/seatMapZoom';
import { getVenueById, listVenues } from '../../src/venues/registry';
import type { Seat, VenueDefinition } from '../../src/venues/types';

function makeVenueProjections(venue: VenueDefinition): {
  readonly singleToSvg: SeatToSvgFn;
  readonly miniToSvg: SeatToSvgFn;
} {
  const depthSpan = Math.max(
    1,
    venue.dimensions.maxZM - venue.dimensions.minZM,
  );
  const stageFrontY =
    (venue.stage.frontEdgeZ - venue.dimensions.minZM) / depthSpan;
  const stageBackY =
    (venue.stage.frontEdgeZ - venue.stage.depthM - venue.dimensions.minZM) /
    depthSpan;
  const stageHalfW = Math.min(
    0.46,
    (venue.stage.widthM / Math.max(1, venue.dimensions.widthM)) * 0.5,
  );

  let minX = 0.5 - stageHalfW;
  let maxX = 0.5 + stageHalfW;
  let minY = Math.min(stageBackY, stageFrontY);
  let maxY = Math.max(stageBackY, stageFrontY);

  for (const s of venue.seats) {
    if (s.map2D.x < minX) minX = s.map2D.x;
    if (s.map2D.x > maxX) maxX = s.map2D.x;
    if (s.map2D.y < minY) minY = s.map2D.y;
    if (s.map2D.y > maxY) maxY = s.map2D.y;
  }

  const spanX = Math.max(0.15, maxX - minX);
  const spanY = Math.max(0.15, maxY - minY);

  const buildToSvg = (
    svgW: number,
    svgH: number,
    padX: number,
    padY: number,
  ): SeatToSvgFn => {
    const scale = Math.min((svgW - padX * 2) / spanX, (svgH - padY * 2) / spanY);
    const offsetX = (svgW - spanX * scale) * 0.5;
    const offsetY = (svgH - spanY * scale) * 0.5;
    return (nx, ny) => ({
      cx: offsetX + (nx - minX) * scale,
      cy: offsetY + (ny - minY) * scale,
    });
  };

  const miniW = 228;
  const miniH = Math.max(
    116,
    Math.min(172, Math.round(miniW * (spanY / spanX) + 18)),
  );

  return {
    singleToSvg: buildToSvg(276, 316, 14, 14),
    miniToSvg: buildToSvg(miniW, miniH, 10, 10),
  };
}

function bruteForceMinSpacing(
  seats: readonly Seat[],
  toSvg: SeatToSvgFn,
): number {
  const pts = seats.map((s) => toSvg(s.map2D.x, s.map2D.y));
  let minSq = Number.POSITIVE_INFINITY;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    for (let j = i + 1; j < pts.length; j++) {
      const b = pts[j]!;
      const dx = a.cx - b.cx;
      const dy = a.cy - b.cy;
      const dSq = dx * dx + dy * dy;
      if (dSq > 1e-8 && dSq < minSq) {
        minSq = dSq;
      }
    }
  }
  return Number.isFinite(minSq) ? Math.sqrt(minSq) : Number.POSITIVE_INFINITY;
}

function makeSyntheticSeat(id: string, x: number, y: number): Seat {
  return {
    id,
    instanceIndex: 0,
    tierId: 'stalls',
    sectionId: 'center',
    sectionLabel: 'Center',
    row: 'A',
    number: 1,
    label: id,
    position: { x: 0, y: 0, z: 0 },
    eyePosition: { x: 0, y: 1.2, z: 0 },
    facingYawRad: 0,
    facingPitchRad: 0,
    map2D: { x, y },
    sightline: {
      distanceToStageM: 10,
      horizontalAngleDeg: 0,
      verticalAngleDeg: 0,
      underOverhang: false,
      overhangClearanceM: null,
      quality: 'unobstructed',
      note: '',
    },
    priceCategory: 'CAT1',
    acousticZone: 'stalls',
  };
}

function extractSeatCircles(
  svgMarkup: string,
): Array<{ cx: number; cy: number; r: number }> {
  const circles: Array<{ cx: number; cy: number; r: number }> = [];
  const regex =
    /<circle[^>]*data-seat-id="[^"]+"[^>]*cx="([^"]+)"[^>]*cy="([^"]+)"[^>]*r="([^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(svgMarkup)) !== null) {
    circles.push({
      cx: Number(match[1]),
      cy: Number(match[2]),
      r: Number(match[3]),
    });
  }
  return circles;
}

function countOverlappingCircles(
  circles: ReadonlyArray<{ cx: number; cy: number; r: number }>,
): number {
  let overlaps = 0;
  for (let i = 0; i < circles.length; i++) {
    const a = circles[i]!;
    for (let j = i + 1; j < circles.length; j++) {
      const b = circles[j]!;
      const dx = a.cx - b.cx;
      const dy = a.cy - b.cy;
      const minAllowed = a.r + b.r;
      if (dx * dx + dy * dy < minAllowed * minAllowed - 1e-9) {
        overlaps += 1;
      }
    }
  }
  return overlaps;
}

describe('2D Seat Map spacing-derived dotRadius (zero overlap across all 9 venues)', () => {
  it('guarantees zero seat dot overlap on every elevation level of all 9 registered venues in single and mini views', () => {
    const summaries = listVenues();
    expect(summaries.length).toBe(9);

    for (const summary of summaries) {
      const venue = getVenueById(summary.id);
      expect(venue).toBeDefined();
      const levels = buildVenueElevationLevels(venue!);
      const { singleToSvg, miniToSvg } = makeVenueProjections(venue!);

      for (const level of levels) {
        const singleMinPx = computeProjectedMinSeatSpacing(
          level.seats,
          singleToSvg,
        );
        const singleRadius = computeOptimalDotRadius(
          level.seats,
          singleToSvg,
          false,
        );

        expect(Number.isFinite(singleMinPx)).toBe(true);
        expect(singleMinPx).toBeGreaterThan(0);
        expect(singleRadius).toBeGreaterThan(0);
        expect(singleRadius).toBeLessThanOrEqual(3.2);
        expect(singleRadius * 2).toBeLessThan(singleMinPx);
        expect(singleRadius * 2).toBeLessThanOrEqual(singleMinPx * 0.85 + 1e-9);

        const miniMinPx = computeProjectedMinSeatSpacing(
          level.seats,
          miniToSvg,
        );
        const miniRadius = computeOptimalDotRadius(
          level.seats,
          miniToSvg,
          true,
        );

        expect(Number.isFinite(miniMinPx)).toBe(true);
        expect(miniMinPx).toBeGreaterThan(0);
        expect(miniRadius).toBeGreaterThan(0);
        expect(miniRadius).toBeLessThanOrEqual(2.5);
        expect(miniRadius * 2).toBeLessThan(miniMinPx);
        expect(miniRadius * 2).toBeLessThanOrEqual(miniMinPx * 0.85 + 1e-9);
      }
    }
  });

  it('matches brute-force nearest-neighbor spacing exactly on dense and sparse real venue levels', () => {
    // Dense 5,142-seat venue (L1 = 1,903 seats, tight spacing < 8 px)
    const star = getVenueById('the-star-theatre')!;
    const starLevels = buildVenueElevationLevels(star);
    const starProj = makeVenueProjections(star);
    const starFast = computeProjectedMinSeatSpacing(
      starLevels[0]!.seats,
      starProj.singleToSvg,
    );
    const starExact = bruteForceMinSpacing(
      starLevels[0]!.seats,
      starProj.singleToSvg,
    );
    expect(starFast).toBeCloseTo(starExact, 9);

    // Sparse upper balcony (Victoria Concert Hall L2: min spacing > 8 px, triggers grid doubling)
    const vch = getVenueById('victoria-concert-hall')!;
    const vchLevels = buildVenueElevationLevels(vch);
    const vchProj = makeVenueProjections(vch);
    const vchFast = computeProjectedMinSeatSpacing(
      vchLevels[1]!.seats,
      vchProj.singleToSvg,
    );
    const vchExact = bruteForceMinSpacing(
      vchLevels[1]!.seats,
      vchProj.singleToSvg,
    );
    expect(vchFast).toBeGreaterThan(8);
    expect(vchFast).toBeCloseTo(vchExact, 9);
  });

  it('handles edge cases: empty, single-seat, coincident duplicates, wide sparse grids, and tight spacing', () => {
    const identity: SeatToSvgFn = (nx, ny) => ({ cx: nx, cy: ny });

    expect(computeProjectedMinSeatSpacing([], identity)).toBe(
      Number.POSITIVE_INFINITY,
    );
    expect(computeOptimalDotRadius([], identity, false)).toBe(3.2);
    expect(computeOptimalDotRadius([], identity, true)).toBe(2.5);

    const oneSeat = [makeSyntheticSeat('S1', 50, 50)];
    expect(computeProjectedMinSeatSpacing(oneSeat, identity)).toBe(
      Number.POSITIVE_INFINITY,
    );
    expect(computeOptimalDotRadius(oneSeat, identity, false)).toBe(3.2);

    // Coincident duplicates are ignored when finding minimum non-zero spacing
    const withDup = [
      makeSyntheticSeat('S1', 10, 10),
      makeSyntheticSeat('S2', 10, 10),
      makeSyntheticSeat('S3', 14, 10),
    ];
    expect(computeProjectedMinSeatSpacing(withDup, identity)).toBeCloseTo(4, 9);

    // Sparse > 64 seats spaced 25 px apart (triggers multiple cell doublings)
    const sparseSeats: Seat[] = [];
    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 10; c++) {
        sparseSeats.push(makeSyntheticSeat(`G-${r}-${c}`, c * 25, r * 25));
      }
    }
    expect(computeProjectedMinSeatSpacing(sparseSeats, identity)).toBeCloseTo(
      25,
      9,
    );
    expect(computeOptimalDotRadius(sparseSeats, identity, false)).toBe(3.2);
    expect(computeOptimalDotRadius(sparseSeats, identity, true)).toBe(2.5);

    // Extreme coordinate span (> 65536 cells at 8 px -> Map fallback)
    const hugeSpanSeats: Seat[] = [];
    for (let i = 0; i < 80; i++) {
      hugeSpanSeats.push(makeSyntheticSeat(`H-${i}`, i * 100, i * 100));
    }
    hugeSpanSeats.push(makeSyntheticSeat('H-near', 103, 100));
    expect(
      computeProjectedMinSeatSpacing(hugeSpanSeats, identity),
    ).toBeCloseTo(3, 9);

    // Tight spacing (1.2 px) strictly respects dotRadius * 2 <= minPx * 0.85
    const tightSeats = [
      makeSyntheticSeat('T1', 0, 0),
      makeSyntheticSeat('T2', 1.2, 0),
    ];
    const tightRadius = computeOptimalDotRadius(tightSeats, identity, true);
    expect(tightRadius * 2).toBeLessThanOrEqual(1.2 * 0.85 + 1e-9);
    expect(tightRadius * 2).toBeLessThan(1.2);
  });
});

describe('2D Seat Map pan & zoom viewBox math', () => {
  const SVG_W = 276;
  const SVG_H = 316;

  it('clamps zoom scale to [MIN_ZOOM, MAX_ZOOM] and keeps viewBox strictly within [0..svgW, 0..svgH]', () => {
    // Scale <= 1 always resets pan cleanly to 0, 0
    expect(clampZoomState({ scale: 0.25, panX: 40, panY: 50 }, SVG_W, SVG_H)).toEqual(
      DEFAULT_ZOOM_STATE,
    );
    expect(clampZoomState({ scale: 1, panX: 99, panY: -20 }, SVG_W, SVG_H)).toEqual(
      DEFAULT_ZOOM_STATE,
    );
    expect(
      clampZoomState({ scale: Number.NaN, panX: 10, panY: 10 }, SVG_W, SVG_H),
    ).toEqual(DEFAULT_ZOOM_STATE);

    // Scale above MAX_ZOOM clamps to MAX_ZOOM
    const overMax = clampZoomState({ scale: 20, panX: 9999, panY: 9999 }, SVG_W, SVG_H);
    expect(overMax.scale).toBe(MAX_ZOOM);
    const overVb = computeZoomedViewBox(overMax, SVG_W, SVG_H);
    expect(overVb.x).toBeGreaterThanOrEqual(0);
    expect(overVb.y).toBeGreaterThanOrEqual(0);
    expect(overVb.x + overVb.width).toBeCloseTo(SVG_W, 9);
    expect(overVb.y + overVb.height).toBeCloseTo(SVG_H, 9);

    // Negative pans clamp to 0
    const negPan = clampZoomState({ scale: 2.5, panX: -120, panY: -80 }, SVG_W, SVG_H);
    expect(negPan.panX).toBe(0);
    expect(negPan.panY).toBe(0);
  });

  it('keeps the anchored SVG coordinate stationary in screen coordinates during zoomAroundPoint', () => {
    const start = clampZoomState({ scale: 1.5, panX: 30, panY: 40 }, SVG_W, SVG_H);
    const vbBefore = computeZoomedViewBox(start, SVG_W, SVG_H);

    // Interior point inside the current viewBox
    const anchorX = vbBefore.x + vbBefore.width * 0.37;
    const anchorY = vbBefore.y + vbBefore.height * 0.62;
    const fracXBefore = (anchorX - vbBefore.x) / vbBefore.width;
    const fracYBefore = (anchorY - vbBefore.y) / vbBefore.height;

    const zoomedIn = zoomAroundPoint(start, 3.5, anchorX, anchorY, SVG_W, SVG_H);
    const vbAfter = computeZoomedViewBox(zoomedIn, SVG_W, SVG_H);
    const fracXAfter = (anchorX - vbAfter.x) / vbAfter.width;
    const fracYAfter = (anchorY - vbAfter.y) / vbAfter.height;

    expect(zoomedIn.scale).toBe(3.5);
    expect(fracXAfter).toBeCloseTo(fracXBefore, 9);
    expect(fracYAfter).toBeCloseTo(fracYBefore, 9);
    expect(vbAfter.x).toBeGreaterThanOrEqual(0);
    expect(vbAfter.y).toBeGreaterThanOrEqual(0);
    expect(vbAfter.x + vbAfter.width).toBeLessThanOrEqual(SVG_W + 1e-9);
    expect(vbAfter.y + vbAfter.height).toBeLessThanOrEqual(SVG_H + 1e-9);

    // Zooming back to MIN_ZOOM cleanly resets to default 1x viewBox
    const reset = zoomAroundPoint(zoomedIn, MIN_ZOOM, anchorX, anchorY, SVG_W, SVG_H);
    expect(reset).toEqual(DEFAULT_ZOOM_STATE);
    const vbReset = computeZoomedViewBox(reset, SVG_W, SVG_H);
    expect(vbReset.viewBox).toBe('0 0 276 316');
  });

  it('pans cleanly when zoomed and stays locked at 1x', () => {
    expect(panZoomState(DEFAULT_ZOOM_STATE, 50, -30, SVG_W, SVG_H)).toEqual(
      DEFAULT_ZOOM_STATE,
    );

    const zoomed = zoomAroundPoint(
      DEFAULT_ZOOM_STATE,
      2,
      SVG_W * 0.5,
      SVG_H * 0.5,
      SVG_W,
      SVG_H,
    );
    const panned = panZoomState(zoomed, 20, -15, SVG_W, SVG_H);
    expect(panned.panX).toBeCloseTo(zoomed.panX + 20, 9);
    expect(panned.panY).toBeCloseTo(zoomed.panY - 15, 9);

    // Extreme pan clamps strictly within bounds
    const clampedRight = panZoomState(zoomed, 5000, 5000, SVG_W, SVG_H);
    const vb = computeZoomedViewBox(clampedRight, SVG_W, SVG_H);
    expect(vb.x + vb.width).toBeCloseTo(SVG_W, 9);
    expect(vb.y + vb.height).toBeCloseTo(SVG_H, 9);
  });

  it('maps client pointer coordinates to SVG space accurately with meet letterboxing', () => {
    const vb = computeZoomedViewBox(DEFAULT_ZOOM_STATE, SVG_W, SVG_H);
    // Tall container (276 x 516 -> 100 px vertical letterbox top & bottom)
    const tallRect = { left: 10, top: 20, width: 276, height: 516 };
    const topLeft = clientPointToSvg(10, 120, tallRect, vb);
    expect(topLeft.pxPerUnit).toBeCloseTo(1, 9);
    expect(topLeft.svgX).toBeCloseTo(0, 9);
    expect(topLeft.svgY).toBeCloseTo(0, 9);

    const center = clientPointToSvg(10 + 138, 20 + 258, tallRect, vb);
    expect(center.svgX).toBeCloseTo(138, 9);
    expect(center.svgY).toBeCloseTo(158, 9);
  });
});

describe('SeatMap2D rendered SVG integration (zoom toolbar & zero dot overlap)', () => {
  it('renders zero overlapping seat circles in SSR output for The Star Theatre, Sands Theatre, and Esplanade Theatre', () => {
    const denseVenueIds = [
      'the-star-theatre',
      'sands-theatre-mbs',
      'esplanade-theatre',
    ];

    for (const id of denseVenueIds) {
      const venue = getVenueById(id)!;

      // Single-level view
      const singleMarkup = renderToStaticMarkup(
        createElement(SeatMap2D, {
          venue,
          selectedSeatId: venue.defaultSeatId,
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

      expect(singleMarkup).toContain('viewBox="0 0 276 316"');
      expect(singleMarkup).toContain('aria-label="Seat map zoom controls"');
      expect(singleMarkup).toContain('aria-label="Zoom in seat map"');
      expect(singleMarkup).toContain('aria-label="Zoom out seat map"');
      // 1x reset pill & zoom readout are hidden at default 1x zoom
      expect(singleMarkup).not.toContain('aria-label="Reset seat map zoom to 1x"');

      const singleCircles = extractSeatCircles(singleMarkup);
      expect(singleCircles.length).toBeGreaterThan(300);
      expect(countOverlappingCircles(singleCircles)).toBe(0);

      // Multi-level All view: split by mini-level SVG so each floor plan is verified independently
      const allMarkup = renderToStaticMarkup(
        createElement(SeatMap2D, {
          venue,
          selectedSeatId: venue.defaultSeatId,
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

      // Zoom toolbar is single-level mode only
      expect(allMarkup).not.toContain('aria-label="Seat map zoom controls"');

      const miniSvgs = allMarkup.split('class="seatmap-svg seatmap-svg--mini"').slice(1);
      expect(miniSvgs.length).toBeGreaterThanOrEqual(3);
      for (const miniChunk of miniSvgs) {
        const endIdx = miniChunk.indexOf('</svg>');
        const miniCircles = extractSeatCircles(miniChunk.slice(0, endIdx));
        expect(miniCircles.length).toBeGreaterThan(0);
        expect(countOverlappingCircles(miniCircles)).toBe(0);
      }
    }
  });

  it('defaults App to acoustic heatmap mode and renders Red -> Blue -> Green worst-average-best colors in SeatMap2D', () => {
    // 1. App starts in acoustic heatmap mode with metric picker and Worst/Average/Best legend
    const appMarkup = renderToStaticMarkup(createElement(App));
    expect(appMarkup).toMatch(
      /class="seg-btn is-active"[^>]*aria-pressed="true"[^>]*>Acoustics<\/button>/,
    );
    expect(appMarkup).toMatch(
      /class="seg-btn "[^>]*aria-pressed="false"[^>]*>Hall<\/button>/,
    );
    expect(appMarkup).toContain('aria-label="Acoustic heatmap metric"');
    expect(appMarkup).toContain('class="heatmap-bar"');
    expect(appMarkup).toContain('>Worst<');
    expect(appMarkup).toContain('>Average<');
    expect(appMarkup).toContain('>Best<');
    expect(appMarkup).toContain('#ef4444 0%');
    expect(appMarkup).toContain('#3b82f6 50%');
    expect(appMarkup).toContain('#22c55e 100%');

    // 2. SeatMap2D paints worst/average/best seats red/blue/green and matches the CSS gradient bar
    const venue = getVenueById('esplanade-concert-hall')!;
    const levels = buildVenueElevationLevels(venue);
    const groundSeats = levels[0]!.seats;
    const worstSeat = groundSeats[0]!;
    const avgSeat = groundSeats[1]!;
    const bestSeat = groundSeats[2]!;

    const heatmap: VenueAcousticHeatmap = {
      venueId: venue.id,
      minScore: 50,
      maxScore: 90,
      seats: Object.fromEntries(
        venue.seats.map((s) => ({
          id: s.id,
          score:
            s.id === worstSeat.id
              ? 50
              : s.id === avgSeat.id
                ? 70
                : s.id === bestSeat.id
                  ? 90
                  : 70,
        })).map(({ id, score }) => [
          id,
          {
            seatId: id,
            c80Db: 1,
            drrDb: 0,
            rt60MidSec: 1.8,
            warmth: 1.05,
            overallScore: score,
          },
        ]),
      ),
    };

    const heatmapMarkup = renderToStaticMarkup(
      createElement(SeatMap2D, {
        venue,
        selectedSeatId: avgSeat.id,
        hoveredSeatId: null,
        compareSeatAId: null,
        compareSeatBId: null,
        seatColorMode: DEFAULT_SEAT_COLOR_MODE,
        heatmapMetric: 'overallScore',
        heatmap,
        onSelectSeat: () => {},
        onHoverSeat: () => {},
        collapsed: false,
        onToggleCollapse: () => {},
      }),
    );

    const fillForSeat = (markup: string, seatId: string): string | null => {
      const escaped = seatId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const match = new RegExp(
        `<circle[^>]*data-seat-id="${escaped}"[^>]*fill="([^"]+)"`,
      ).exec(markup);
      return match?.[1] ?? null;
    };

    expect(fillForSeat(heatmapMarkup, worstSeat.id)).toBe('rgb(239, 68, 68)');
    expect(fillForSeat(heatmapMarkup, avgSeat.id)).toBe('rgb(59, 130, 246)');
    expect(fillForSeat(heatmapMarkup, bestSeat.id)).toBe('rgb(34, 197, 94)');
    expect(heatmapMarkup).toContain(HEATMAP_CSS_GRADIENT);

    // 3. Stale-venue heatmap never paints wrong venue scores onto dots
    const staleMarkup = renderToStaticMarkup(
      createElement(SeatMap2D, {
        venue,
        selectedSeatId: avgSeat.id,
        hoveredSeatId: null,
        compareSeatAId: null,
        compareSeatBId: null,
        seatColorMode: DEFAULT_SEAT_COLOR_MODE,
        heatmapMetric: 'overallScore',
        heatmap: { ...heatmap, venueId: 'different-venue' },
        onSelectSeat: () => {},
        onHoverSeat: () => {},
        collapsed: false,
        onToggleCollapse: () => {},
      }),
    );
    expect(fillForSeat(staleMarkup, worstSeat.id)).not.toBe('rgb(239, 68, 68)');
    expect(fillForSeat(staleMarkup, bestSeat.id)).not.toBe('rgb(34, 197, 94)');
  });
});
