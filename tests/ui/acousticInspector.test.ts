import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SeatAcousticAnalysis } from '../../src/acoustics';
import {
  ACOUSTIC_GUIDE_ENTRIES,
  METRIC_GRID_GUIDE_IDS,
  interpretAcousticMetric,
  type AcousticGuideId,
} from '../../src/ui/acousticGuide';
import {
  AcousticGuideCard,
  AcousticInspector,
} from '../../src/ui/AcousticInspector';
import type { Seat } from '../../src/venues/types';

const ALL_GUIDE_IDS: readonly AcousticGuideId[] = [
  'overall',
  ...METRIC_GRID_GUIDE_IDS,
  'frequencyResponse',
  'schroederEdc',
];

function makeSampleSeat(): Seat {
  return {
    id: 'STALLS-H-14',
    instanceIndex: 0,
    tierId: 'stalls',
    label: 'Stalls · Row H · Seat 14',
    sectionId: 'stalls-center',
    sectionLabel: 'Stalls Center',
    row: 'H',
    number: 14,
    position: { x: 0.5, y: 2.1, z: 14.2 },
    eyePosition: { x: 0.5, y: 3.2, z: 14.2 },
    facingYawRad: 0,
    facingPitchRad: -0.05,
    map2D: { x: 0.5, y: 14.2 },
    priceCategory: 'CAT1',
    acousticZone: 'stalls-mid',
    sightline: {
      distanceToStageM: 14.5,
      horizontalAngleDeg: 2.0,
      verticalAngleDeg: -3.2,
      underOverhang: false,
      overhangClearanceM: null,
      quality: 'unobstructed',
      note: 'Clear direct view of stage center.',
    },
  };
}

function makeSampleAnalysis(
  overrides: Partial<SeatAcousticAnalysis> = {},
): SeatAcousticAnalysis {
  return {
    seatId: 'STALLS-H-14',
    venueId: 'esplanade-concert-hall',
    directArrivalMs: 42.3,
    directGain: 0.45,
    directSoundOccluded: false,
    overheadVisibility: 0.92,
    rt60ByBandSec: [2.25, 2.15, 1.92, 1.88, 1.72, 1.48],
    rt60MidSec: 1.9,
    edtSec: 1.64,
    c80Db: 1.4,
    d50Pct: 45,
    drrDb: -2.6,
    itdgMs: 35.2,
    lf80: 0.15,
    bassRatio: 1.29,
    frequencyResponseDb: [0.9, 0.6, 0.2, 0.0, -0.2, -0.5],
    energyDecayCurveDb: [
      { timeMs: 0, db: 0 },
      { timeMs: 1300, db: -40 },
      { timeMs: 1900, db: -60 },
      { timeMs: 2600, db: -60 },
    ],
    slapBackRisk: 'low',
    overallScore: 87,
    characterSummary:
      'Well-balanced direct clarity and blended hall resonance.',
    visualRays: [],
    stats: {
      tracedRays: 1200,
      proxyTriangles: 480,
      arrivalCount: 160,
    },
    ...overrides,
  };
}

describe('Acoustic metric guide data and AcousticInspector (i) explainers', () => {
  it('provides complete, non-empty guide entries for all 12 metrics and charts', () => {
    expect(ALL_GUIDE_IDS).toHaveLength(12);
    for (const id of ALL_GUIDE_IDS) {
      const entry = ACOUSTIC_GUIDE_ENTRIES[id];
      expect(entry.id).toBe(id);
      expect(entry.code.length).toBeGreaterThan(0);
      expect(entry.title.length).toBeGreaterThan(0);
      expect(entry.whatItIs.length).toBeGreaterThan(20);
      expect(entry.soundEffect.length).toBeGreaterThan(20);
      expect(entry.ranges.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('interprets live metric readings into accurate verdicts and tones', () => {
    const sample = makeSampleAnalysis();

    // Sample matches screenshot values
    expect(interpretAcousticMetric('overall', sample)).toMatchObject({
      reading: '87/100',
      tone: 'good',
    });
    expect(interpretAcousticMetric('rt60', sample)).toMatchObject({
      reading: '1.90 s',
      verdict: 'Symphonic sweet spot',
      tone: 'good',
    });
    expect(interpretAcousticMetric('edt', sample)).toMatchObject({
      reading: '1.64 s',
      tone: 'good',
    });
    expect(interpretAcousticMetric('c80', sample)).toMatchObject({
      reading: '+1.4 dB',
      tone: 'good',
    });
    expect(interpretAcousticMetric('d50', sample)).toMatchObject({
      reading: '45%',
      tone: 'good',
    });
    expect(interpretAcousticMetric('drr', sample)).toMatchObject({
      reading: '-2.6 dB',
      tone: 'good',
    });
    expect(interpretAcousticMetric('itdg', sample)).toMatchObject({
      reading: '35.2 ms',
      tone: 'caution',
    });
    expect(interpretAcousticMetric('lf80', sample)).toMatchObject({
      reading: '15%',
      tone: 'balanced',
    });
    expect(interpretAcousticMetric('bassRatio', sample)).toMatchObject({
      reading: '1.29',
      verdict: 'Warm sweet spot',
      tone: 'good',
    });
    expect(interpretAcousticMetric('slapBack', sample)).toMatchObject({
      reading: 'Low',
      tone: 'good',
    });
    expect(interpretAcousticMetric('frequencyResponse', sample)).toMatchObject({
      verdict: 'Even tonal balance',
      tone: 'good',
    });
    expect(interpretAcousticMetric('schroederEdc', sample)).toMatchObject({
      tone: 'good',
    });

    // Edge cases: challenging/poor acoustics
    const muddy = makeSampleAnalysis({
      overallScore: 44,
      directSoundOccluded: true,
      rt60MidSec: 3.1,
      edtSec: 3.9,
      c80Db: -5.2,
      d50Pct: 22,
      drrDb: -11.4,
      itdgMs: 56.0,
      lf80: 0.08,
      bassRatio: 1.58,
      slapBackRisk: 'high',
      frequencyResponseDb: [4.2, 3.1, 0.4, 0.0, -3.4, -6.2],
    });

    expect(interpretAcousticMetric('overall', muddy).tone).toBe('poor');
    expect(interpretAcousticMetric('rt60', muddy).tone).toBe('poor');
    expect(interpretAcousticMetric('edt', muddy).tone).toBe('caution');
    expect(interpretAcousticMetric('c80', muddy).tone).toBe('poor');
    expect(interpretAcousticMetric('d50', muddy).tone).toBe('caution');
    expect(interpretAcousticMetric('drr', muddy).tone).toBe('caution');
    expect(interpretAcousticMetric('itdg', muddy).tone).toBe('poor');
    expect(interpretAcousticMetric('lf80', muddy).tone).toBe('caution');
    expect(interpretAcousticMetric('bassRatio', muddy).tone).toBe('caution');
    expect(interpretAcousticMetric('slapBack', muddy).tone).toBe('poor');
    expect(interpretAcousticMetric('frequencyResponse', muddy)).toMatchObject({
      verdict: 'Warm & rolled-off',
      tone: 'caution',
    });

    const trebleRollOff = makeSampleAnalysis({
      frequencyResponseDb: [0.8, 0.5, 0.1, 0.0, -2.4, -4.6],
    });
    expect(
      interpretAcousticMetric('frequencyResponse', trebleRollOff),
    ).toMatchObject({
      verdict: 'Rolled-off treble',
      tone: 'caution',
    });

    // Two-slope EDC (EDT markedly shorter than RT60) aligns with EDT < 0.85x RT60
    const twoSlope = makeSampleAnalysis({ rt60MidSec: 2.0, edtSec: 1.66 });
    expect(interpretAcousticMetric('edt', twoSlope)).toMatchObject({
      verdict: 'Crisper than RT60',
      tone: 'good',
    });
    expect(interpretAcousticMetric('schroederEdc', twoSlope)).toMatchObject({
      verdict: 'Two-slope (clear + bloom)',
      tone: 'good',
    });

    // Frequency response opposite-band combinations & boundary rounding
    const vShaped = makeSampleAnalysis({
      frequencyResponseDb: [2.5, 2.5, 0.2, 0.0, 1.8, 2.6],
    });
    expect(interpretAcousticMetric('frequencyResponse', vShaped)).toMatchObject({
      verdict: 'Lively bass & treble',
      tone: 'balanced',
    });

    const midFocused = makeSampleAnalysis({
      frequencyResponseDb: [-2.5, -2.5, -0.3, 0.0, -1.6, -2.4],
    });
    expect(interpretAcousticMetric('frequencyResponse', midFocused)).toMatchObject({
      verdict: 'Mid-focused tilt',
      tone: 'balanced',
    });

    const warmRolledOff = makeSampleAnalysis({
      frequencyResponseDb: [3.4, 3.0, 0.4, 0.0, -2.0, -3.5],
    });
    expect(
      interpretAcousticMetric('frequencyResponse', warmRolledOff),
    ).toMatchObject({
      verdict: 'Warm & rolled-off',
      tone: 'caution',
    });

    // Display-rounding alignment (c80 = -1.04 displays -1.0 dB -> balanced; 4.04 -> +4.0 dB -> balanced; 4.1 -> crisp)
    expect(
      interpretAcousticMetric('c80', makeSampleAnalysis({ c80Db: -1.04 })),
    ).toMatchObject({ reading: '-1.0 dB', verdict: 'Clear & balanced' });
    expect(
      interpretAcousticMetric('c80', makeSampleAnalysis({ c80Db: 4.1 })),
    ).toMatchObject({ reading: '+4.1 dB', verdict: 'Very crisp / dry' });

    // Non-finite values fall back cleanly without NaN output
    const nonFinite = makeSampleAnalysis({
      overallScore: Number.NaN,
      rt60MidSec: Number.POSITIVE_INFINITY,
      c80Db: Number.NaN,
      frequencyResponseDb: [Number.NaN, 0, 0, 0, 0, 0],
    });
    expect(interpretAcousticMetric('overall', nonFinite).reading).toBe('—');
    expect(interpretAcousticMetric('rt60', nonFinite).reading).toBe('—');
    expect(interpretAcousticMetric('c80', nonFinite).reading).toBe('—');
    expect(interpretAcousticMetric('frequencyResponse', nonFinite).reading).toBe(
      '—',
    );
  });

  it('renders accessible (i) triggers for all section headers and all 9 metric tiles in AcousticInspector', () => {
    const markup = renderToStaticMarkup(
      createElement(AcousticInspector, {
        seat: makeSampleSeat(),
        analysis: makeSampleAnalysis(),
        isSimulating: false,
        simulationError: null,
        compareSeatA: null,
        compareSeatB: null,
        compareAnalysisA: null,
        compareAnalysisB: null,
        onPinSeatA: () => {},
        onPinSeatB: () => {},
        onClearCompare: () => {},
        onSelectCompareSeat: () => {},
        onSwapCompare: () => {},
        collapsed: false,
        onToggleCollapse: () => {},
      }),
    );

    // Three section header (i) buttons
    expect(markup).toContain('aria-label="Explain ISO 3382-1 Acoustics"');
    expect(markup).toContain('aria-label="Explain Octave Frequency Response"');
    expect(markup).toContain('aria-label="Explain Schroeder Decay (EDC)"');

    // All 9 metric tiles rendered as interactive buttons with (i) affordance
    for (const label of [
      'RT60 (Reverb): 1.90 s',
      'EDT (Early decay): 1.64 s',
      'C80 (Clarity): +1.4 dB',
      'D50 (Definition): 45%',
      'DRR (Direct/Rev): -2.6 dB',
      'ITDG (Intimacy): 35.2 ms',
      'LF80 (Lateral): 15%',
      'Bass Ratio (Warmth): 1.29',
      'Slap-Back (Echo risk): Low',
    ]) {
      expect(markup).toContain(label);
    }

    // Closed by default — no guide card rendered until activated
    expect(markup).not.toContain('metric-guide-card');
  });

  it('renders AcousticGuideCard with live interpretation, sound effect, ranges, and null-analysis fallback', () => {
    const analysis = makeSampleAnalysis();

    const escapeHtml = (text: string) =>
      text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    for (const id of ALL_GUIDE_IDS) {
      const markup = renderToStaticMarkup(
        createElement(AcousticGuideCard, {
          guideId: id,
          analysis,
          onClose: () => {},
        }),
      );
      const entry = ACOUSTIC_GUIDE_ENTRIES[id];
      const interp = interpretAcousticMetric(id, analysis);

      expect(markup).toContain('role="region"');
      expect(markup).toContain(`id="acoustic-guide-panel-${id}"`);
      expect(markup).toContain(escapeHtml(entry.code));
      expect(markup).toContain(escapeHtml(entry.title));
      expect(markup).toContain('This seat');
      expect(markup).toContain(escapeHtml(interp.verdict));
      expect(markup).toContain('What it is');
      expect(markup).toContain('What it does to sound');
      expect(markup).toContain('How to read the numbers');
      expect(markup).toContain(`aria-label="Close ${entry.code} explanation"`);
    }

    // Handles null analysis (while simulation is still loading) gracefully
    const loadingMarkup = renderToStaticMarkup(
      createElement(AcousticGuideCard, {
        guideId: 'overall',
        analysis: null,
        onClose: () => {},
      }),
    );
    expect(loadingMarkup).toContain('ISO 3382-1');
    expect(loadingMarkup).not.toContain('This seat');
  });
});
