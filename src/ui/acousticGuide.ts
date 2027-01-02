import type { SeatAcousticAnalysis } from '../acoustics';

export type AcousticGuideId =
  | 'overall'
  | 'rt60'
  | 'edt'
  | 'c80'
  | 'd50'
  | 'drr'
  | 'itdg'
  | 'lf80'
  | 'bassRatio'
  | 'slapBack'
  | 'frequencyResponse'
  | 'schroederEdc';

export type AcousticVerdictTone = 'good' | 'balanced' | 'caution' | 'poor';

export interface AcousticGuideRange {
  readonly label: string;
  readonly range: string;
  readonly feel: string;
}

export interface AcousticGuideEntry {
  readonly id: AcousticGuideId;
  readonly code: string;
  readonly title: string;
  readonly whatItIs: string;
  readonly soundEffect: string;
  readonly ranges: readonly AcousticGuideRange[];
}

export interface LiveMetricInterpretation {
  readonly reading: string;
  readonly verdict: string;
  readonly tone: AcousticVerdictTone;
  readonly detail: string;
}

export const METRIC_GRID_GUIDE_IDS: readonly AcousticGuideId[] = [
  'rt60',
  'edt',
  'c80',
  'd50',
  'drr',
  'itdg',
  'lf80',
  'bassRatio',
  'slapBack',
];

export const ACOUSTIC_GUIDE_ENTRIES: Readonly<
  Record<AcousticGuideId, AcousticGuideEntry>
> = {
  overall: {
    id: 'overall',
    code: 'ISO 3382-1',
    title: 'Acoustic Score & Standard',
    whatItIs:
      'ISO 3382-1 is the international standard for measuring performance-hall acoustics. The 0–100 score weights Clarity C80 (34%), Intimacy ITDG (24%), Lateral Envelopment LF80 (22%), and Tonal Balance + direct line-of-sight (20%).',
    soundEffect:
      'Higher scores mark seats where direct sound arrives cleanly with balanced warmth, sharp articulation, and enveloping side reflections rather than sounding distant, muffled, or echo-prone.',
    ranges: [
      { label: 'Prime', range: '82–100', feel: 'Balanced clarity, warmth & wrap' },
      { label: 'Good', range: '66–81', feel: 'Solid sound with minor trade-offs' },
      { label: 'Mixed', range: '50–65', feel: 'Noticeably dry, washy, or shaded' },
      { label: 'Challenging', range: '< 50', feel: 'Blocked direct path, dull, or boomy' },
    ],
  },
  rt60: {
    id: 'rt60',
    code: 'RT60',
    title: 'Reverberation Time',
    whatItIs:
      'Time (in seconds) for mid-frequency sound (500 Hz–1 kHz) to decay by 60 dB — effectively to silence — after the source stops.',
    soundEffect:
      'Shorter times keep speech, drums, and fast passages crisp and tight. Longer times fuse notes into lush orchestral bloom, while excessive reverb smears articulation and muddies vocals.',
    ranges: [
      { label: 'Speech / Dry', range: '< 1.15 s', feel: 'Crisp voice, punchy PA' },
      { label: 'Theatre / Opera', range: '1.15–1.65 s', feel: 'Clear lyrics + light bloom' },
      { label: 'Symphony Hall', range: '1.66–2.25 s', feel: 'Rich orchestral blend' },
      { label: 'Arena / Washy', range: '> 2.25 s', feel: 'Long tail; blurs fast detail' },
    ],
  },
  edt: {
    id: 'edt',
    code: 'EDT',
    title: 'Early Decay Time',
    whatItIs:
      'Time for the first 10 dB of sound decay, scaled ×6 to seconds. Human hearing notices this initial drop most, so EDT tracks perceived reverberance more closely than RT60.',
    soundEffect:
      'When EDT is noticeably shorter than RT60, music feels closer and clearer than the hall’s full tail suggests. When EDT exceeds RT60, attacks feel softer and further back.',
    ranges: [
      { label: 'Tighter onset', range: '< 0.85× RT60', feel: 'Clearer, more direct feel' },
      { label: 'Uniform', range: '0.85–1.15×', feel: 'Smooth, natural room decay' },
      { label: 'More blended', range: '> 1.15× RT60', feel: 'Softer attack, deeper wash' },
    ],
  },
  c80: {
    id: 'c80',
    code: 'C80',
    title: 'Clarity Index (Music)',
    whatItIs:
      'Decibel ratio of early sound energy (first 80 ms, which fuses with the direct note) to late reverberant energy (after 80 ms).',
    soundEffect:
      'Higher positive values make individual instruments, note attacks, and lyrics stand out sharply. Negative values blend sound into a warm hall wash — lush for Romantic symphony, muddy for speech or pop.',
    ranges: [
      { label: 'Very crisp / PA', range: '> +4 dB', feel: 'Sharp detail, minimal blend' },
      { label: 'Balanced music', range: '−1 to +4 dB', feel: 'Clear detail + warm bloom' },
      { label: 'Lush / Blended', range: '−4 to −1 dB', feel: 'Full orchestral wash' },
      { label: 'Muddy', range: '< −4 dB', feel: 'Late reverb smears attacks' },
    ],
  },
  d50: {
    id: 'd50',
    code: 'D50',
    title: 'Speech Definition',
    whatItIs:
      'Percentage of total sound energy arriving within the first 50 ms — the window our brain integrates for spoken consonants and vocal intelligibility.',
    soundEffect:
      'Higher percentages make dialogue, lyrics, and plucked attacks sharp and effortless to follow. Lower percentages soften consonants and blend unamplified voices into the room.',
    ranges: [
      { label: 'Sharp speech', range: '≥ 60%', feel: 'Effortless dialogue & lyrics' },
      { label: 'Clear & musical', range: '45–59%', feel: 'Clear vocals + light warmth' },
      { label: 'Concert blend', range: '30–44%', feel: 'Warm music; softer speech' },
      { label: 'Reverberant', range: '< 30%', feel: 'Unamplified dialogue blurs' },
    ],
  },
  drr: {
    id: 'drr',
    code: 'DRR',
    title: 'Direct-to-Reverberant Ratio',
    whatItIs:
      'Ratio in dB between sound traveling straight from the stage versus all reflected room sound combined. At 0 dB (critical distance), both are equal.',
    soundEffect:
      'Positive values sound close, focused, and pinpointed on stage. Negative values sound farther back and more surrounded by the room — natural in mid/rear concert seats, distant if very negative.',
    ranges: [
      { label: 'Close / Direct', range: '> +2 dB', feel: 'Immediate, pinpoint focus' },
      { label: 'Natural blend', range: '−4 to +2 dB', feel: 'Balanced stage & room' },
      { label: 'Hall-dominated', range: '−9 to −4 dB', feel: 'Broader, further-back feel' },
      { label: 'Very distant', range: '< −9 dB', feel: 'Diffuse wash dominates direct' },
    ],
  },
  itdg: {
    id: 'itdg',
    code: 'ITDG',
    title: 'Initial Time Delay Gap',
    whatItIs:
      'Millisecond gap between direct sound and the very first strong architectural reflection off the canopy, side walls, or ceiling. Acousticians link it directly to perceived intimacy.',
    soundEffect:
      'A short gap (≤ 22 ms) makes even a grand hall feel close and engaging. Longer gaps make the space feel wide and detached; gaps past 50 ms can start separating as a distinct echo.',
    ranges: [
      { label: 'Intimate', range: '≤ 22 ms', feel: 'Close, vivid hall presence' },
      { label: 'Spacious', range: '22–35 ms', feel: 'Open feel, slightly less close' },
      { label: 'Detached', range: '35–50 ms', feel: 'Wide, distant acoustic feel' },
      { label: 'Echo-prone', range: '> 50 ms', feel: 'First bounce feels separate' },
    ],
  },
  lf80: {
    id: 'lf80',
    code: 'LF80',
    title: 'Early Lateral Energy Fraction',
    whatItIs:
      'Share of early sound (within 80 ms) arriving from the left and right walls rather than straight ahead from the stage.',
    soundEffect:
      'Healthy side reflections widen the stereo soundstage and wrap you inside the music (envelopment). Very low values feel narrow and flat; very high values diffuse center-stage focus.',
    ranges: [
      { label: 'Enveloping', range: '18–32%', feel: 'Wide, 3D surrounding stage' },
      { label: 'Moderate width', range: '12–17%', feel: 'Focused front, lighter wrap' },
      { label: 'Narrow / Frontal', range: '< 12%', feel: 'Direct-heavy, flat width' },
      { label: 'Very wide', range: '> 32%', feel: 'Diffuse image, soft center' },
    ],
  },
  bassRatio: {
    id: 'bassRatio',
    code: 'Bass Ratio',
    title: 'Low-Frequency Warmth',
    whatItIs:
      'Ratio of bass reverberation time (125–250 Hz) to mid-frequency reverberation time (500 Hz–1 kHz). Values above 1.00 mean bass lingers longer than mids.',
    soundEffect:
      'Moderate warmth (1.00–1.30) gives cellos, double basses, and organ rich body. Below 1.00 sounds lean or clinical; above 1.45 makes bass feel heavy or boomy.',
    ranges: [
      { label: 'Lean / Cool', range: '< 1.00', feel: 'Tight low end; thinner strings' },
      { label: 'Warm sweet spot', range: '1.00–1.30', feel: 'Full body without boom' },
      { label: 'Deep / Rich', range: '1.31–1.45', feel: 'Lush bass; heavier rhythm' },
      { label: 'Boomy', range: '> 1.45', feel: 'Lingering bass masks mids' },
    ],
  },
  slapBack: {
    id: 'slapBack',
    code: 'Slap-Back',
    title: 'Late Echo Risk',
    whatItIs:
      'Checks whether an isolated strong reflection arrives more than 65 ms after the direct sound — typically bouncing off a flat rear wall, tall facade, or dome.',
    soundEffect:
      'Unlike smooth reverb that blends naturally, a slap-back is heard as a distracting double-hit on claps, snare drums, brass stabs, or sharp spoken consonants.',
    ranges: [
      { label: 'Low', range: 'Clean tail', feel: 'Smooth decay, no stray echo' },
      { label: 'Moderate', range: 'Mild bounce', feel: 'Faint flutter on sharp hits' },
      { label: 'High', range: 'Strong spike', feel: 'Audible double-hit echo' },
    ],
  },
  frequencyResponse: {
    id: 'frequencyResponse',
    code: 'Octave Response',
    title: 'Octave Frequency Response',
    whatItIs:
      'Tonal tilt at this seat across 6 octave bands from deep bass (125 Hz) to upper treble (4 kHz), measured in dB relative to 1 kHz (0.0 dB). Amber bars boost above 1 kHz; cyan bars roll off.',
    soundEffect:
      'A nearly flat curve (±2 dB) preserves natural instrument timbre. Boosted 125–250 Hz adds warmth or boom; dropped 2k–4k Hz (from distance, air absorption, or balcony overhangs) softens cymbals, air, and vocal crispness.',
    ranges: [
      { label: 'Neutral / True', range: 'Within ±2 dB', feel: 'Natural timbre across bands' },
      { label: 'Warm / Boomy', range: '≥ +3 dB low', feel: 'Heavier bass (125–250 Hz)' },
      { label: 'Soft / Muffled', range: '≤ −3 dB high', feel: 'Dulled air & crispness (2k–4k)' },
    ],
  },
  schroederEdc: {
    id: 'schroederEdc',
    code: 'EDC',
    title: 'Schroeder Energy Decay Curve',
    whatItIs:
      'A smoothed curve showing remaining room sound energy fading from full loudness (0 dB) down to inaudible (−60 dB). The dashed green line marks RT60.',
    soundEffect:
      'A steady straight slope sounds smooth and natural. A steep drop at the start followed by a gentler tail (two-slope bend) means clear initial attacks paired with a lingering reverberant bloom.',
    ranges: [
      { label: 'Steep drop', range: 'Fast slope', feel: 'Dry room; clears quickly' },
      { label: 'Steady slope', range: 'Linear line', feel: 'Even, natural hall tail' },
      { label: 'Two-slope bend', range: '< 0.85× RT60', feel: 'Crisp attack + lush tail' },
    ],
  },
};

function roundTo(val: number, digits: number): number {
  const rounded = Number(val.toFixed(digits));
  return Object.is(rounded, -0) ? 0 : rounded;
}

function formatSignedDb(val: number, digits = 1): string {
  const rounded = roundTo(val, digits);
  const prefix = rounded > 0 ? '+' : '';
  return `${prefix}${rounded.toFixed(digits)} dB`;
}

function unavailableInterpretation(): LiveMetricInterpretation {
  return {
    reading: '—',
    verdict: 'Unavailable',
    tone: 'balanced',
    detail: 'Measurement is unavailable for this seat.',
  };
}

export function interpretAcousticMetric(
  id: AcousticGuideId,
  analysis: SeatAcousticAnalysis,
): LiveMetricInterpretation {
  switch (id) {
    case 'overall': {
      if (!Number.isFinite(analysis.overallScore)) {
        return unavailableInterpretation();
      }
      const score = Math.round(analysis.overallScore);
      const reading = `${score}/100`;
      if (score >= 82) {
        return {
          reading,
          verdict: 'Prime acoustics',
          tone: 'good',
          detail: analysis.directSoundOccluded
            ? 'Strong overall balance, though partial direct-path shading softens top-end immediacy.'
            : 'Strong balance across clarity, intimacy, side envelopment, and tonal neutrality.',
        };
      }
      if (score >= 66) {
        return {
          reading,
          verdict: 'Balanced seat',
          tone: 'balanced',
          detail:
            'Dependable sound overall with moderate trade-offs in clarity, reflection timing, or tonal tilt.',
        };
      }
      if (score >= 50) {
        return {
          reading,
          verdict: 'Mixed trade-offs',
          tone: 'caution',
          detail: analysis.directSoundOccluded
            ? 'Direct sound is partially blocked, reducing upper-frequency crispness and focus.'
            : 'Noticeable acoustic compromises — check ITDG, C80, or high-frequency roll-off below.',
        };
      }
      return {
        reading,
        verdict: 'Challenging seat',
        tone: 'poor',
        detail: analysis.directSoundOccluded
          ? 'Occluded direct path plus weak balance heavily dulls immediacy and detail here.'
          : 'Strong penalties from distance, overhang shading, or imbalance noticeably color the sound.',
      };
    }

    case 'rt60': {
      if (!Number.isFinite(analysis.rt60MidSec)) {
        return unavailableInterpretation();
      }
      const rt = roundTo(analysis.rt60MidSec, 2);
      const reading = `${rt.toFixed(2)} s`;
      if (rt < 1.15) {
        return {
          reading,
          verdict: 'Dry & articulate',
          tone: 'balanced',
          detail:
            'Great for crisp speech and amplified concerts; acoustic orchestras will feel tighter and less blended.',
        };
      }
      if (rt <= 1.65) {
        return {
          reading,
          verdict: 'Theatre & opera range',
          tone: 'good',
          detail:
            'Keeps vocals and fast passages articulate while adding a light, supportive room bloom.',
        };
      }
      if (rt <= 2.25) {
        return {
          reading,
          verdict: 'Symphonic sweet spot',
          tone: 'good',
          detail:
            'Lush, blended orchestral resonance; rapid spoken dialogue will feel noticeably reverberant.',
        };
      }
      if (rt <= 2.75) {
        return {
          reading,
          verdict: 'Very reverberant',
          tone: 'caution',
          detail:
            'Grand arena or cathedral wash that swells slow chords but softens rhythms and vocals.',
        };
      }
      return {
        reading,
        verdict: 'Excessive wash',
        tone: 'poor',
        detail:
          'Long lingering decay heavily blurs note separation and spoken intelligibility.',
      };
    }

    case 'edt': {
      if (
        !Number.isFinite(analysis.edtSec) ||
        !Number.isFinite(analysis.rt60MidSec)
      ) {
        return unavailableInterpretation();
      }
      const edt = roundTo(analysis.edtSec, 2);
      const rt = roundTo(analysis.rt60MidSec, 2);
      const ratio = edt / Math.max(0.1, rt);
      const reading = `${edt.toFixed(2)} s`;
      if (ratio < 0.85) {
        return {
          reading,
          verdict: 'Crisper than RT60',
          tone: 'good',
          detail: `Drops faster early than RT60 (${rt.toFixed(2)} s), so this seat feels clearer and closer than the full hall tail suggests.`,
        };
      }
      if (ratio <= 1.15) {
        return {
          reading,
          verdict: 'Matches RT60 smoothly',
          tone: 'good',
          detail: `Closely tracks RT60 (${rt.toFixed(2)} s) for an even, natural transition from direct notes into the room tail.`,
        };
      }
      return {
        reading,
        verdict: 'More reverberant feel',
        tone: 'caution',
        detail: `Exceeds RT60 (${rt.toFixed(2)} s), making note attacks feel softer and slightly further back.`,
      };
    }

    case 'c80': {
      if (!Number.isFinite(analysis.c80Db)) {
        return unavailableInterpretation();
      }
      const c80 = roundTo(analysis.c80Db, 1);
      const reading = formatSignedDb(c80, 1);
      if (c80 > 4.0) {
        return {
          reading,
          verdict: 'Very crisp / dry',
          tone: 'balanced',
          detail:
            'Razor-sharp detail ideal for speech or PA concerts; acoustic strings may feel slightly dry.',
        };
      }
      if (c80 >= -1.0) {
        return {
          reading,
          verdict: 'Clear & balanced',
          tone: 'good',
          detail:
            'Strong note separation and crisp attacks while retaining cohesive hall resonance.',
        };
      }
      if (c80 >= -4.0) {
        return {
          reading,
          verdict: 'Lush & blended',
          tone: 'balanced',
          detail:
            'Warm symphonic fullness where notes bloom together; fast solo lines and speech lose some edge.',
        };
      }
      return {
        reading,
        verdict: 'Low clarity (muddy)',
        tone: 'poor',
        detail:
          'Late reverberant energy outweighs early sound, smearing rhythmic precision and lyrics.',
      };
    }

    case 'd50': {
      if (!Number.isFinite(analysis.d50Pct)) {
        return unavailableInterpretation();
      }
      const d50 = Math.round(analysis.d50Pct);
      const reading = `${d50}%`;
      if (d50 >= 60) {
        return {
          reading,
          verdict: 'Sharp speech clarity',
          tone: 'good',
          detail:
            'Most energy arrives inside 50 ms, keeping dialogue, consonants, and lyrics effortless to understand.',
        };
      }
      if (d50 >= 45) {
        return {
          reading,
          verdict: 'Balanced definition',
          tone: 'good',
          detail:
            'Clear enough for theatre and vocals while keeping pleasant acoustic warmth.',
        };
      }
      if (d50 >= 30) {
        return {
          reading,
          verdict: 'Musical blend',
          tone: 'balanced',
          detail:
            'Well-suited to orchestral music, though unamplified spoken dialogue sounds softer.',
        };
      }
      return {
        reading,
        verdict: 'Soft speech definition',
        tone: 'caution',
        detail:
          'Late room sound dominates after 50 ms, making rapid unamplified speech harder to follow.',
      };
    }

    case 'drr': {
      if (!Number.isFinite(analysis.drrDb)) {
        return unavailableInterpretation();
      }
      const drr = roundTo(analysis.drrDb, 1);
      const reading = formatSignedDb(drr, 1);
      if (drr > 2.0) {
        return {
          reading,
          verdict: 'Close & direct',
          tone: 'good',
          detail:
            'Direct stage sound leads the mix, giving immediate presence and pinpoint instrument placement.',
        };
      }
      if (drr >= -4.0) {
        return {
          reading,
          verdict: 'Balanced stage & room',
          tone: 'good',
          detail:
            'Natural blend of stage focus and surrounding hall acoustics — classic mid-hall listening feel.',
        };
      }
      if (drr >= -9.0) {
        return {
          reading,
          verdict: 'Hall-dominated',
          tone: 'balanced',
          detail:
            'Reflected room sound outweighs direct sound, creating a broader, further-back concert perspective.',
        };
      }
      return {
        reading,
        verdict: 'Very distant / diffuse',
        tone: 'caution',
        detail:
          'Direct sound is faint compared with the room wash, softening focus and stereo imaging.',
      };
    }

    case 'itdg': {
      if (!Number.isFinite(analysis.itdgMs)) {
        return unavailableInterpretation();
      }
      const itdg = roundTo(analysis.itdgMs, 1);
      const reading = `${itdg.toFixed(1)} ms`;
      if (itdg <= 22.0) {
        return {
          reading,
          verdict: 'Intimate & immediate',
          tone: 'good',
          detail:
            'Early architectural reflection locks right onto the direct sound for a close, vivid presence.',
        };
      }
      if (itdg <= 35.0) {
        return {
          reading,
          verdict: 'Moderately spacious',
          tone: 'balanced',
          detail:
            'Open architectural feel — comfortable, though less close-up than canopy-backed or side-wall seats.',
        };
      }
      if (itdg <= 50.0) {
        return {
          reading,
          verdict: 'Wide / detached gap',
          tone: 'caution',
          detail:
            'Late first reflection makes the room feel large and reduces acoustic intimacy.',
        };
      }
      return {
        reading,
        verdict: 'Very long reflection gap',
        tone: 'poor',
        detail:
          'First strong bounce arrives late enough to feel detached from the initial note attack.',
      };
    }

    case 'lf80': {
      if (!Number.isFinite(analysis.lf80)) {
        return unavailableInterpretation();
      }
      const pct = Math.round(analysis.lf80 * 100);
      const reading = `${pct}%`;
      if (pct >= 18 && pct <= 32) {
        return {
          reading,
          verdict: 'Rich spatial width',
          tone: 'good',
          detail:
            'Strong early side reflections widen the orchestra and wrap the sound around you.',
        };
      }
      if (pct > 32) {
        return {
          reading,
          verdict: 'Very wide / diffuse',
          tone: 'balanced',
          detail:
            'Expansive, enveloping side reflections, though pinpoint center-stage focus is softer.',
        };
      }
      if (pct >= 12) {
        return {
          reading,
          verdict: 'Moderate width',
          tone: 'balanced',
          detail:
            'Clean frontal stage image with modest side-wall spaciousness.',
        };
      }
      return {
        reading,
        verdict: 'Narrow frontal image',
        tone: 'caution',
        detail:
          'Minimal early side-wall bounce makes the sound feel narrower and more straight-ahead.',
      };
    }

    case 'bassRatio': {
      if (!Number.isFinite(analysis.bassRatio)) {
        return unavailableInterpretation();
      }
      const br = roundTo(analysis.bassRatio, 2);
      const reading = br.toFixed(2);
      if (br < 1.0) {
        return {
          reading,
          verdict: 'Lean / cool low end',
          tone: 'caution',
          detail:
            'Bass decays faster than mids, keeping punch tight but making orchestral strings sound lighter.',
        };
      }
      if (br <= 1.3) {
        return {
          reading,
          verdict: 'Warm sweet spot',
          tone: 'good',
          detail:
            'Rich cello and bass foundation while keeping the midrange clean and articulate.',
        };
      }
      if (br <= 1.45) {
        return {
          reading,
          verdict: 'Deep & full-bodied',
          tone: 'balanced',
          detail:
            'Pronounced low-end warmth — lush for symphonic music, slightly heavy on fast basslines.',
        };
      }
      return {
        reading,
        verdict: 'Boomy low end',
        tone: 'caution',
        detail:
          'Prolonged bass decay can thicken the low end and mask mid-frequency vocal detail.',
      };
    }

    case 'slapBack': {
      switch (analysis.slapBackRisk) {
        case 'low':
          return {
            reading: 'Low',
            verdict: 'No slap-back detected',
            tone: 'good',
            detail:
              'Reflections blend smoothly into the hall decay with no distracting late echo.',
          };
        case 'moderate':
          return {
            reading: 'Moderate',
            verdict: 'Mild late reflection',
            tone: 'caution',
            detail:
              'Sharp percussion, claps, or loud brass stabs may produce a faint secondary bounce.',
          };
        case 'high':
          return {
            reading: 'High',
            verdict: 'Audible echo risk',
            tone: 'poor',
            detail:
              'A strong late bounce (>65 ms) stands out above the room tail and can sound like a double-hit.',
          };
      }
    }

    case 'frequencyResponse': {
      const bands = analysis.frequencyResponseDb;
      if (!bands.every((v) => Number.isFinite(v))) {
        return unavailableInterpretation();
      }
      const bassAvg = roundTo(((bands[0] ?? 0) + (bands[1] ?? 0)) * 0.5, 1);
      const treble = roundTo(bands[5] ?? 0, 1);
      const maxAbs = Math.max(...bands.map((v) => Math.abs(roundTo(v, 1))));
      const reading = `Bass ${formatSignedDb(bassAvg, 1)} · 4k ${formatSignedDb(treble, 1)}`;

      if (maxAbs <= 2.0) {
        return {
          reading,
          verdict: 'Even tonal balance',
          tone: 'good',
          detail:
            'All six octave bands sit within ±2 dB of 1 kHz, preserving natural instrument tone from bass to treble.',
        };
      }
      if (treble <= -3.0 && bassAvg >= 3.0) {
        return {
          reading,
          verdict: 'Warm & rolled-off',
          tone: 'caution',
          detail:
            'Heavy low-end boost paired with strong 4 kHz roll-off makes sound thick and noticeably darker.',
        };
      }
      if (treble <= -3.0) {
        return {
          reading,
          verdict: 'Rolled-off treble',
          tone: 'caution',
          detail:
            'Upper frequencies (4 kHz) drop noticeably from distance, air absorption, or overhang shading, dulling sparkle and crispness.',
        };
      }
      if (bassAvg >= 3.0) {
        return {
          reading,
          verdict: 'Bass-heavy tilt',
          tone: 'caution',
          detail:
            'Strong 125–250 Hz emphasis adds fullness but can make bass notes feel heavy or boomy.',
        };
      }
      if (bassAvg > 2.0 && treble > 2.0) {
        return {
          reading,
          verdict: 'Lively bass & treble',
          tone: 'balanced',
          detail:
            'Both low bass and upper treble sit above 1 kHz, adding extra fullness and bright edge.',
        };
      }
      if (bassAvg < -2.0 && treble < -2.0) {
        return {
          reading,
          verdict: 'Mid-focused tilt',
          tone: 'balanced',
          detail:
            'Both deep bass and upper treble taper softly, centering the sound in the midrange.',
        };
      }
      if (bassAvg > 2.0) {
        return {
          reading,
          verdict: 'Gentle warm tilt',
          tone: 'balanced',
          detail:
            'Slight 125–250 Hz warmth rounds out strings and bass without overwhelming mids.',
        };
      }
      if (treble < -2.0) {
        return {
          reading,
          verdict: 'Softened treble',
          tone: 'balanced',
          detail:
            'Upper treble tapers mildly above 2 kHz, smoothing harshness for a relaxed presentation.',
        };
      }
      if (treble > 2.0) {
        return {
          reading,
          verdict: 'Bright upper tilt',
          tone: 'balanced',
          detail:
            'Extra upper-frequency presence accentuates attack, brass bite, and vocal edge.',
        };
      }
      return {
        reading,
        verdict: 'Mild tonal tilt',
        tone: 'balanced',
        detail:
          'Moderate room coloration across octave bands subtly reshapes instrument timbre.',
      };
    }

    case 'schroederEdc': {
      if (
        !Number.isFinite(analysis.edtSec) ||
        !Number.isFinite(analysis.rt60MidSec)
      ) {
        return unavailableInterpretation();
      }
      const edt = roundTo(analysis.edtSec, 2);
      const rt = roundTo(analysis.rt60MidSec, 2);
      const ratio = edt / Math.max(0.1, rt);
      const reading = `EDT ${edt.toFixed(2)}s → RT60 ${rt.toFixed(2)}s`;

      if (ratio < 0.85) {
        return {
          reading,
          verdict: 'Two-slope (clear + bloom)',
          tone: 'good',
          detail:
            'Curve drops quickly at first then levels into a gentler tail, giving crisp note attacks over lingering hall warmth.',
        };
      }
      if (ratio <= 1.15) {
        return {
          reading,
          verdict: 'Smooth linear decay',
          tone: 'good',
          detail:
            'Energy fades at a steady rate from 0 to −60 dB for an even, natural reverberation tail.',
        };
      }
      return {
        reading,
        verdict: 'Slow initial onset',
        tone: 'balanced',
        detail:
          'Curve stays higher in the first 10 dB before tapering, producing a softer, more reverberant impression.',
      };
    }
  }
}
