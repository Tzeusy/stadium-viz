import type { SoundSourceSpec, StageSpec, Vec3 } from '../venues/types';

export type InstrumentTimbre =
  | 'violin'
  | 'viola'
  | 'cello'
  | 'flute'
  | 'piano'
  | 'brass'
  | 'timpani';

export interface SpatialTrackStemSpec {
  readonly id: string;
  readonly label: string;
  readonly instrument: InstrumentTimbre;
  /** Venue-agnostic normalized stage coordinates: xNorm in [-0.45, 0.45], zNorm in [0.12, 0.85]. */
  readonly stagePosNorm: {
    readonly xNorm: number;
    readonly zNorm: number;
    readonly yOffsetM: number;
  };
  readonly directivityExponent: number;
  readonly colorHex: string;
}

export type SpatialTrackSourceKind =
  | 'multi-stem-synth'
  | 'public-domain-recording';

export interface SpatialTrackMeta {
  readonly id: string;
  readonly title: string;
  readonly composer: string;
  readonly license: 'Public Domain';
  readonly description: string;
  readonly recommendedPresetKind: 'chamber' | 'symphonic' | 'amplified';
  readonly durationSec: number;
  readonly sourceKind: SpatialTrackSourceKind;
  /** Optional relative URL to a lazy-loaded full-length public-domain recording. */
  readonly audioUrl?: string;
  readonly stems: readonly SpatialTrackStemSpec[];
}

export interface SynthesizedStemPcm {
  readonly stemId: string;
  readonly label: string;
  readonly instrument: InstrumentTimbre;
  readonly pcm: Float32Array;
}

export interface SynthesizedSpatialTrack {
  readonly meta: SpatialTrackMeta;
  readonly sampleRate: number;
  readonly lengthSamples: number;
  readonly stems: readonly SynthesizedStemPcm[];
}

interface NoteEvent {
  readonly beat: number;
  readonly durBeats: number;
  readonly midi: number;
  readonly vel: number;
}

export const PUBLIC_DOMAIN_SPATIAL_TRACKS: readonly SpatialTrackMeta[] = [
  {
    id: 'dvorak-new-world-iv',
    title: 'Symphony No. 9 "New World" — IV. Finale',
    composer: 'Antonín Dvořák · Musopen Symphony (1893)',
    license: 'Public Domain',
    description:
      'Complete 11:42 real symphony orchestra recording (Public Domain, Musopen Symphony) convolved live through the selected seat acoustics with zero cutoff.',
    recommendedPresetKind: 'symphonic',
    durationSec: 702.9,
    sourceKind: 'public-domain-recording',
    audioUrl: './audio/dvorak-new-world-iv.mp3',
    stems: [
      {
        id: 'dvorak-orchestra-stage',
        label: 'Full Symphony Orchestra (Center Stage)',
        instrument: 'brass',
        stagePosNorm: { xNorm: 0.0, zNorm: 0.44, yOffsetM: 1.15 },
        directivityExponent: 0.65,
        colorHex: '#f5b041',
      },
    ],
  },
  {
    id: 'holst-mars',
    title: 'The Planets — I. Mars, Bringer of War',
    composer: 'Gustav Holst · Full Orchestra (1914)',
    license: 'Public Domain',
    description:
      'Complete 7:57 real orchestral performance (Public Domain) showcasing colossal brass crescendos, low-frequency timpani bloom, and dynamic hall impact.',
    recommendedPresetKind: 'symphonic',
    durationSec: 477.5,
    sourceKind: 'public-domain-recording',
    audioUrl: './audio/holst-mars.mp3',
    stems: [
      {
        id: 'holst-orchestra-stage',
        label: 'Full Symphony Orchestra (Center Stage)',
        instrument: 'brass',
        stagePosNorm: { xNorm: 0.0, zNorm: 0.48, yOffsetM: 1.2 },
        directivityExponent: 0.7,
        colorHex: '#ec7063',
      },
    ],
  },
  {
    id: 'pachelbel-canon',
    title: 'Canon in D Major',
    composer: 'Johann Pachelbel (c. 1680)',
    license: 'Public Domain',
    description:
      '4 spatially separated Baroque string stems across the stage — hear Violin I on stage-left and Basso Continuo Cello on stage-right shift as you move seats.',
    recommendedPresetKind: 'chamber',
    durationSec: 12.8,
    sourceKind: 'multi-stem-synth',
    stems: [
      {
        id: 'canon-violin-1',
        label: 'Violin I (Stage Left)',
        instrument: 'violin',
        stagePosNorm: { xNorm: -0.34, zNorm: 0.24, yOffsetM: 0.9 },
        directivityExponent: 0.65,
        colorHex: '#f5b041',
      },
      {
        id: 'canon-violin-2',
        label: 'Violin II (Inner Left)',
        instrument: 'violin',
        stagePosNorm: { xNorm: -0.14, zNorm: 0.34, yOffsetM: 0.9 },
        directivityExponent: 0.65,
        colorHex: '#f7dc6f',
      },
      {
        id: 'canon-viola',
        label: 'Viola (Inner Right)',
        instrument: 'viola',
        stagePosNorm: { xNorm: 0.14, zNorm: 0.36, yOffsetM: 0.9 },
        directivityExponent: 0.55,
        colorHex: '#5dade2',
      },
      {
        id: 'canon-cello',
        label: 'Basso Continuo Cello (Stage Right)',
        instrument: 'cello',
        stagePosNorm: { xNorm: 0.34, zNorm: 0.26, yOffsetM: 0.78 },
        directivityExponent: 0.5,
        colorHex: '#ec7063',
      },
    ],
  },
  {
    id: 'beethoven-ode-to-joy',
    title: 'Symphony No. 9 — Ode to Joy',
    composer: 'Ludwig van Beethoven (1824)',
    license: 'Public Domain',
    description:
      '5 full-orchestra stems placed across depth & width (Violins, Woodwinds, Cellos, Brass, Upstage Timpani) to audition orchestral blend and hall RT60.',
    recommendedPresetKind: 'symphonic',
    durationSec: 12.8,
    sourceKind: 'multi-stem-synth',
    stems: [
      {
        id: 'ode-strings-l',
        label: 'First Violins (Stage Left)',
        instrument: 'violin',
        stagePosNorm: { xNorm: -0.36, zNorm: 0.24, yOffsetM: 0.9 },
        directivityExponent: 0.65,
        colorHex: '#f5b041',
      },
      {
        id: 'ode-woodwinds-c',
        label: 'Flutes & Woodwinds (Center Mid)',
        instrument: 'flute',
        stagePosNorm: { xNorm: -0.04, zNorm: 0.52, yOffsetM: 1.05 },
        directivityExponent: 0.75,
        colorHex: '#58d68d',
      },
      {
        id: 'ode-cellos-r',
        label: 'Cellos & Basses (Stage Right)',
        instrument: 'cello',
        stagePosNorm: { xNorm: 0.35, zNorm: 0.28, yOffsetM: 0.8 },
        directivityExponent: 0.5,
        colorHex: '#ec7063',
      },
      {
        id: 'ode-brass-rr',
        label: 'French Horns & Brass (Upstage Right)',
        instrument: 'brass',
        stagePosNorm: { xNorm: 0.26, zNorm: 0.72, yOffsetM: 1.35 },
        directivityExponent: 1.15,
        colorHex: '#eb984e',
      },
      {
        id: 'ode-timpani-rear',
        label: 'Orchestral Timpani (Upstage Center)',
        instrument: 'timpani',
        stagePosNorm: { xNorm: 0.0, zNorm: 0.82, yOffsetM: 1.45 },
        directivityExponent: 0.4,
        colorHex: '#af7ac5',
      },
    ],
  },
  {
    id: 'bach-cello-prelude',
    title: 'Cello Suite No. 1 — Prelude (BWV 1007)',
    composer: 'Johann Sebastian Bach (c. 1720)',
    license: 'Public Domain',
    description:
      'Solo cello positioned downstage-center for crisp evaluation of canopy early reflections, intimacy (ITDG), and tonal warmth.',
    recommendedPresetKind: 'chamber',
    durationSec: 12.0,
    sourceKind: 'multi-stem-synth',
    stems: [
      {
        id: 'bach-solo-cello',
        label: 'Solo Cello (Downstage Center)',
        instrument: 'cello',
        stagePosNorm: { xNorm: 0.0, zNorm: 0.22, yOffsetM: 0.82 },
        directivityExponent: 0.55,
        colorHex: '#e67e22',
      },
    ],
  },
  {
    id: 'satie-gymnopedie',
    title: 'Gymnopédie No. 1 (Piano & Flute)',
    composer: 'Erik Satie (1888)',
    license: 'Public Domain',
    description:
      'Spacious sustained grand piano chords (stage-left) paired with solo flute (stage-right) — exposes RT60 bloom and under-balcony treble shading.',
    recommendedPresetKind: 'chamber',
    durationSec: 14.4,
    sourceKind: 'multi-stem-synth',
    stems: [
      {
        id: 'satie-piano',
        label: 'Concert Grand Piano (Stage Left)',
        instrument: 'piano',
        stagePosNorm: { xNorm: -0.2, zNorm: 0.3, yOffsetM: 0.95 },
        directivityExponent: 0.55,
        colorHex: '#f8c471',
      },
      {
        id: 'satie-flute',
        label: 'Solo Flute (Stage Right)',
        instrument: 'flute',
        stagePosNorm: { xNorm: 0.22, zNorm: 0.26, yOffsetM: 1.32 },
        directivityExponent: 0.7,
        colorHex: '#76d7c4',
      },
    ],
  },
];

/**
 * Maps a venue-agnostic normalized stem position onto any VenueDefinition stage.
 */
export function resolveStemSoundSource(
  stem: SpatialTrackStemSpec,
  stage: StageSpec,
  totalStems = 1,
): SoundSourceSpec {
  const usableWidth = Math.min(stage.widthM * 0.82, 24.0);
  const usableDepth = Math.min(stage.depthM * 0.9, 14.0);
  const x = stem.stagePosNorm.xNorm * usableWidth;
  const z = stage.frontEdgeZ - stem.stagePosNorm.zNorm * usableDepth;
  const y = stage.heightM + stem.stagePosNorm.yOffsetM;

  // Aim slightly inward and gently upward toward audience
  const rawDir: Vec3 = {
    x: -stem.stagePosNorm.xNorm * 0.45,
    y: 0.16,
    z: 0.98,
  };
  const len = Math.hypot(rawDir.x, rawDir.y, rawDir.z) || 1;

  return {
    id: stem.id,
    label: stem.label,
    position: {
      x: Math.round(x * 1000) / 1000,
      y: Math.round(y * 1000) / 1000,
      z: Math.round(z * 1000) / 1000,
    },
    direction: {
      x: rawDir.x / len,
      y: rawDir.y / len,
      z: rawDir.z / len,
    },
    directivityExponent: stem.directivityExponent,
    weight: 1 / Math.max(1, totalStems),
    pan: Math.max(-1, Math.min(1, stem.stagePosNorm.xNorm * 2.2)),
  };
}

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function renderInstrumentNote(
  buf: Float32Array,
  sampleRate: number,
  startSec: number,
  durSec: number,
  midi: number,
  vel: number,
  instrument: InstrumentTimbre,
): void {
  const startIdx = Math.max(0, Math.floor(startSec * sampleRate));
  const endIdx = Math.min(
    buf.length,
    Math.floor((startSec + durSec) * sampleRate),
  );
  if (endIdx <= startIdx) return;

  const f0 = midiToHz(midi);
  const twoPi = 2 * Math.PI;

  for (let i = startIdx; i < endIdx; i++) {
    const t = (i - startIdx) / sampleRate;
    const u = t / Math.max(1e-4, durSec);
    let sample = 0;

    if (instrument === 'violin' || instrument === 'viola' || instrument === 'cello') {
      const atk = Math.min(1, t / (instrument === 'cello' ? 0.065 : 0.045));
      const rel = u > 0.8 ? Math.max(0, (1 - u) / 0.2) : 1;
      const vibDepth = instrument === 'cello' ? 0.004 : 0.0055;
      const vibRate = instrument === 'cello' ? 5.1 : 5.8;
      const phase =
        twoPi * f0 * t +
        (vibDepth * f0 * Math.sin(twoPi * vibRate * t)) / vibRate;
      const bright = instrument === 'violin' ? 1.0 : instrument === 'viola' ? 0.78 : 0.62;
      sample =
        (Math.sin(phase) +
          0.56 * bright * Math.sin(2 * phase) +
          0.32 * bright * Math.sin(3 * phase) +
          0.18 * bright * Math.sin(4 * phase) +
          0.09 * bright * Math.sin(5 * phase)) *
        0.5 *
        atk *
        rel;
    } else if (instrument === 'flute') {
      const atk = Math.min(1, t / 0.05);
      const rel = u > 0.82 ? Math.max(0, (1 - u) / 0.18) : 1;
      const vibRate = 5.2;
      const phase =
        twoPi * f0 * t + (0.004 * f0 * Math.sin(twoPi * vibRate * t)) / vibRate;
      sample =
        (Math.sin(phase) +
          0.28 * Math.sin(2 * phase) +
          0.08 * Math.sin(3 * phase)) *
        0.68 *
        atk *
        rel;
    } else if (instrument === 'piano') {
      const atk = Math.min(1, t / 0.007);
      const decay = Math.exp(-t * 2.1);
      const hiDecay = Math.exp(-t * 6.8);
      const rel = u > 0.9 ? Math.max(0, (1 - u) / 0.1) : 1;
      sample =
        (Math.sin(twoPi * f0 * t) +
          0.48 * hiDecay * Math.sin(twoPi * f0 * 2.001 * t) +
          0.24 * hiDecay * Math.sin(twoPi * f0 * 3.004 * t) +
          0.11 * hiDecay * Math.sin(twoPi * f0 * 4.009 * t)) *
        0.58 *
        atk *
        decay *
        rel;
    } else if (instrument === 'brass') {
      const atk = Math.min(1, t / 0.055);
      const rel = u > 0.82 ? Math.max(0, (1 - u) / 0.18) : 1;
      const swell = 0.72 + 0.28 * Math.min(1, t / 0.18);
      sample =
        (Math.sin(twoPi * f0 * t) +
          0.66 * swell * Math.sin(twoPi * f0 * 2 * t) +
          0.44 * swell * Math.sin(twoPi * f0 * 3 * t) +
          0.25 * swell * Math.sin(twoPi * f0 * 4 * t) +
          0.12 * swell * Math.sin(twoPi * f0 * 5 * t)) *
        0.42 *
        atk *
        rel;
    } else {
      // Timpani: pitched membrane resonance + crisp mallet strike transient
      const pitchEnv = 1 + 0.08 * Math.exp(-t * 28);
      const env = Math.exp(-t * 4.6);
      const strike = Math.exp(-t * 75) * Math.sin(twoPi * f0 * 3.1 * t) * 0.45;
      sample =
        ((Math.sin(twoPi * f0 * pitchEnv * t) +
          0.42 * Math.sin(twoPi * f0 * 1.5 * t) +
          0.22 * Math.sin(twoPi * f0 * 2.0 * t)) *
          env +
          strike) *
        0.7;
    }

    buf[i] = buf[i]! + sample * vel;
  }
}

function buildTrackScore(trackId: string): {
  beatSec: number;
  notesByStem: Record<string, readonly NoteEvent[]>;
} {
  if (trackId === 'pachelbel-canon') {
    const beatSec = 0.8; // 75 BPM, 16 beats = 12.8 s
    // Classic 8-bass ground repeated twice: D A Bm F#m G D G A
    const bassMidis = [50, 45, 47, 42, 43, 38, 43, 45, 50, 45, 47, 42, 43, 38, 43, 45];
    const cello: NoteEvent[] = bassMidis.map((midi, i) => ({
      beat: i,
      durBeats: 0.96,
      midi,
      vel: 0.72,
    }));

    const canonMelody: NoteEvent[] = [
      // Phrase 1 (whole/quarter notes): F#5 E5 D5 C#5 B4 A4 B4 C#5
      { beat: 0, durBeats: 0.95, midi: 78, vel: 0.65 },
      { beat: 1, durBeats: 0.95, midi: 76, vel: 0.64 },
      { beat: 2, durBeats: 0.95, midi: 74, vel: 0.64 },
      { beat: 3, durBeats: 0.95, midi: 73, vel: 0.62 },
      { beat: 4, durBeats: 0.95, midi: 71, vel: 0.64 },
      { beat: 5, durBeats: 0.95, midi: 69, vel: 0.62 },
      { beat: 6, durBeats: 0.95, midi: 71, vel: 0.64 },
      { beat: 7, durBeats: 0.95, midi: 73, vel: 0.65 },
      // Phrase 2 (eighth-note canon figure)
      { beat: 8.0, durBeats: 0.48, midi: 74, vel: 0.68 },
      { beat: 8.5, durBeats: 0.48, midi: 78, vel: 0.65 },
      { beat: 9.0, durBeats: 0.48, midi: 76, vel: 0.66 },
      { beat: 9.5, durBeats: 0.48, midi: 73, vel: 0.63 },
      { beat: 10.0, durBeats: 0.48, midi: 74, vel: 0.66 },
      { beat: 10.5, durBeats: 0.48, midi: 71, vel: 0.63 },
      { beat: 11.0, durBeats: 0.48, midi: 69, vel: 0.64 },
      { beat: 11.5, durBeats: 0.48, midi: 66, vel: 0.62 },
      { beat: 12.0, durBeats: 0.48, midi: 67, vel: 0.66 },
      { beat: 12.5, durBeats: 0.48, midi: 71, vel: 0.65 },
      { beat: 13.0, durBeats: 0.48, midi: 74, vel: 0.68 },
      { beat: 13.5, durBeats: 0.48, midi: 78, vel: 0.68 },
      { beat: 14.0, durBeats: 0.48, midi: 79, vel: 0.7 },
      { beat: 14.5, durBeats: 0.48, midi: 76, vel: 0.66 },
      { beat: 15.0, durBeats: 0.9, midi: 73, vel: 0.64 },
    ];

    const v2: NoteEvent[] = canonMelody
      .filter((n) => n.beat + 2 < 15.8)
      .map((n) => ({ ...n, beat: n.beat + 2, vel: n.vel * 0.92 }));
    const viola: NoteEvent[] = [
      { beat: 0, durBeats: 1.9, midi: 62, vel: 0.45 },
      { beat: 2, durBeats: 1.9, midi: 59, vel: 0.45 },
      ...canonMelody
        .filter((n) => n.beat + 4 < 15.8)
        .map((n) => ({
          ...n,
          beat: n.beat + 4,
          midi: n.midi - 12,
          vel: n.vel * 0.85,
        })),
    ];

    return {
      beatSec,
      notesByStem: {
        'canon-violin-1': canonMelody,
        'canon-violin-2': v2,
        'canon-viola': viola,
        'canon-cello': cello,
      },
    };
  }

  if (trackId === 'beethoven-ode-to-joy') {
    const beatSec = 0.52; // ~115 BPM
    // Classic Ode to Joy in D major (F# F# G A | A G F# E | D D E F# | F#. E E)
    const melody: NoteEvent[] = [
      { beat: 0, durBeats: 0.92, midi: 78, vel: 0.72 },
      { beat: 1, durBeats: 0.92, midi: 78, vel: 0.72 },
      { beat: 2, durBeats: 0.92, midi: 79, vel: 0.74 },
      { beat: 3, durBeats: 0.92, midi: 81, vel: 0.78 },
      { beat: 4, durBeats: 0.92, midi: 81, vel: 0.76 },
      { beat: 5, durBeats: 0.92, midi: 79, vel: 0.74 },
      { beat: 6, durBeats: 0.92, midi: 78, vel: 0.72 },
      { beat: 7, durBeats: 0.92, midi: 76, vel: 0.7 },
      { beat: 8, durBeats: 0.92, midi: 74, vel: 0.72 },
      { beat: 9, durBeats: 0.92, midi: 74, vel: 0.72 },
      { beat: 10, durBeats: 0.92, midi: 76, vel: 0.74 },
      { beat: 11, durBeats: 0.92, midi: 78, vel: 0.76 },
      { beat: 12, durBeats: 1.42, midi: 78, vel: 0.78 },
      { beat: 13.5, durBeats: 0.45, midi: 76, vel: 0.7 },
      { beat: 14, durBeats: 1.85, midi: 76, vel: 0.74 },
      // Second phrase resolution on D
      { beat: 16, durBeats: 0.92, midi: 78, vel: 0.76 },
      { beat: 17, durBeats: 0.92, midi: 78, vel: 0.76 },
      { beat: 18, durBeats: 0.92, midi: 79, vel: 0.78 },
      { beat: 19, durBeats: 0.92, midi: 81, vel: 0.82 },
      { beat: 20, durBeats: 0.92, midi: 81, vel: 0.8 },
      { beat: 21, durBeats: 0.92, midi: 79, vel: 0.76 },
      { beat: 22, durBeats: 0.92, midi: 78, vel: 0.74 },
      { beat: 23, durBeats: 0.92, midi: 76, vel: 0.72 },
    ];

    const woodwinds: NoteEvent[] = melody.map((n) => ({
      ...n,
      midi: n.midi - 4, // Warm 3rd harmony below melody
      vel: n.vel * 0.62,
    }));

    const cellos: NoteEvent[] = [
      { beat: 0, durBeats: 3.8, midi: 50, vel: 0.75 },
      { beat: 4, durBeats: 3.8, midi: 45, vel: 0.72 },
      { beat: 8, durBeats: 3.8, midi: 50, vel: 0.75 },
      { beat: 12, durBeats: 3.8, midi: 45, vel: 0.74 },
      { beat: 16, durBeats: 3.8, midi: 50, vel: 0.78 },
      { beat: 20, durBeats: 3.6, midi: 45, vel: 0.75 },
    ];

    const brass: NoteEvent[] = [
      { beat: 0, durBeats: 1.9, midi: 62, vel: 0.56 },
      { beat: 4, durBeats: 1.9, midi: 61, vel: 0.55 },
      { beat: 8, durBeats: 1.9, midi: 62, vel: 0.58 },
      { beat: 12, durBeats: 1.9, midi: 64, vel: 0.6 },
      { beat: 16, durBeats: 3.8, midi: 62, vel: 0.64 },
      { beat: 20, durBeats: 3.4, midi: 61, vel: 0.62 },
    ];

    const timpani: NoteEvent[] = [
      { beat: 0, durBeats: 0.8, midi: 50, vel: 0.82 },
      { beat: 4, durBeats: 0.8, midi: 45, vel: 0.76 },
      { beat: 8, durBeats: 0.8, midi: 50, vel: 0.82 },
      { beat: 12, durBeats: 0.8, midi: 45, vel: 0.8 },
      { beat: 14, durBeats: 0.6, midi: 45, vel: 0.72 },
      { beat: 16, durBeats: 0.8, midi: 50, vel: 0.88 },
      { beat: 20, durBeats: 0.8, midi: 45, vel: 0.82 },
    ];

    return {
      beatSec,
      notesByStem: {
        'ode-strings-l': melody,
        'ode-woodwinds-c': woodwinds,
        'ode-cellos-r': cellos,
        'ode-brass-rr': brass,
        'ode-timpani-rear': timpani,
      },
    };
  }

  if (trackId === 'bach-cello-prelude') {
    const beatSec = 0.36;
    // Opening bars of BWV 1007 in G major (G2 D3 B3 A3 B3 D3 B3 D3 | G2 E3 C4 B3 C4 E3 C4 E3 | G2 F#3 C4 B3 C4 F#3 C4 F#3)
    const seq = [
      43, 50, 59, 57, 59, 50, 59, 50,
      43, 50, 59, 57, 59, 50, 59, 50,
      43, 52, 60, 59, 60, 52, 60, 52,
      43, 54, 60, 59, 60, 54, 60, 54,
    ];
    const cello: NoteEvent[] = seq.map((midi, i) => ({
      beat: i,
      durBeats: i === seq.length - 1 ? 1.4 : 0.94,
      midi,
      vel: i % 8 === 0 ? 0.84 : 0.68,
    }));
    return {
      beatSec,
      notesByStem: { 'bach-solo-cello': cello },
    };
  }

  // Default: satie-gymnopedie (3/4 waltz, lush pauses)
  const beatSec = 0.72;
  const piano: NoteEvent[] = [
    // Bar 1: Gmaj7
    { beat: 0, durBeats: 2.8, midi: 43, vel: 0.62 },
    { beat: 1, durBeats: 1.9, midi: 59, vel: 0.45 },
    { beat: 1, durBeats: 1.9, midi: 62, vel: 0.45 },
    { beat: 1, durBeats: 1.9, midi: 66, vel: 0.45 },
    // Bar 2: Dmaj7
    { beat: 3, durBeats: 2.8, midi: 38, vel: 0.62 },
    { beat: 4, durBeats: 1.9, midi: 57, vel: 0.45 },
    { beat: 4, durBeats: 1.9, midi: 61, vel: 0.45 },
    { beat: 4, durBeats: 1.9, midi: 66, vel: 0.45 },
    // Bar 3: Gmaj7
    { beat: 6, durBeats: 2.8, midi: 43, vel: 0.62 },
    { beat: 7, durBeats: 1.9, midi: 59, vel: 0.45 },
    { beat: 7, durBeats: 1.9, midi: 62, vel: 0.45 },
    { beat: 7, durBeats: 1.9, midi: 66, vel: 0.45 },
    // Bar 4: Dmaj7
    { beat: 9, durBeats: 2.8, midi: 38, vel: 0.62 },
    { beat: 10, durBeats: 1.9, midi: 57, vel: 0.45 },
    { beat: 10, durBeats: 1.9, midi: 61, vel: 0.45 },
    { beat: 10, durBeats: 1.9, midi: 66, vel: 0.45 },
    // Bar 5-6: Gmaj7 -> Dmaj7
    { beat: 12, durBeats: 2.8, midi: 43, vel: 0.6 },
    { beat: 13, durBeats: 1.9, midi: 59, vel: 0.44 },
    { beat: 13, durBeats: 1.9, midi: 66, vel: 0.44 },
    { beat: 15, durBeats: 2.8, midi: 38, vel: 0.6 },
    { beat: 16, durBeats: 2.2, midi: 57, vel: 0.44 },
    { beat: 16, durBeats: 2.2, midi: 61, vel: 0.44 },
  ];

  const flute: NoteEvent[] = [
    // Iconic Gymnopédie No. 1 melody enters bar 3: F#5 A5 G5 F#5 C#5 B4 C#5 D5 A4
    { beat: 7, durBeats: 1.0, midi: 78, vel: 0.68 },
    { beat: 8, durBeats: 1.0, midi: 81, vel: 0.72 },
    { beat: 9, durBeats: 1.0, midi: 79, vel: 0.68 },
    { beat: 10, durBeats: 1.0, midi: 78, vel: 0.66 },
    { beat: 11, durBeats: 1.0, midi: 73, vel: 0.64 },
    { beat: 12, durBeats: 1.0, midi: 71, vel: 0.62 },
    { beat: 13, durBeats: 1.0, midi: 73, vel: 0.65 },
    { beat: 14, durBeats: 1.0, midi: 74, vel: 0.68 },
    { beat: 15, durBeats: 2.7, midi: 69, vel: 0.66 },
  ];

  return {
    beatSec,
    notesByStem: {
      'satie-piano': piano,
      'satie-flute': flute,
    },
  };
}

export function getSpatialTrackById(trackId: string): SpatialTrackMeta | undefined {
  return PUBLIC_DOMAIN_SPATIAL_TRACKS.find((t) => t.id === trackId);
}

/**
 * Deterministically synthesizes bone-dry (anechoic) PCM stem buffers for a
 * public-domain track so each instrument can be individually convolved from its
 * real 3D stage position.
 */
export function synthesizeSpatialTrackStems(
  trackId: string,
  sampleRate = 44100,
): SynthesizedSpatialTrack {
  const meta = getSpatialTrackById(trackId);
  if (!meta) {
    throw new Error(`Unknown public-domain spatial track "${trackId}".`);
  }
  if (meta.sourceKind === 'public-domain-recording') {
    throw new Error(
      `Track "${trackId}" is a full-length audio recording; load via SpatialAudioEngine.loadSpatialTrack().`,
    );
  }

  const lengthSamples = Math.max(
    sampleRate,
    Math.round(meta.durationSec * sampleRate),
  );
  const { beatSec, notesByStem } = buildTrackScore(trackId);

  const stems: SynthesizedStemPcm[] = meta.stems.map((stemSpec) => {
    const pcm = new Float32Array(lengthSamples);
    const notes = notesByStem[stemSpec.id] ?? [];
    for (const n of notes) {
      renderInstrumentNote(
        pcm,
        sampleRate,
        n.beat * beatSec,
        n.durBeats * beatSec,
        n.midi,
        n.vel,
        stemSpec.instrument,
      );
    }

    let peak = 0;
    for (let i = 0; i < pcm.length; i++) {
      const a = Math.abs(pcm[i]!);
      if (a > peak) peak = a;
    }
    const scale = peak > 1e-5 ? 0.78 / peak : 1;
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = clamp(pcm[i]! * scale, -1, 1);
    }

    return {
      stemId: stemSpec.id,
      label: stemSpec.label,
      instrument: stemSpec.instrument,
      pcm,
    };
  });

  return {
    meta,
    sampleRate,
    lengthSamples,
    stems,
  };
}
