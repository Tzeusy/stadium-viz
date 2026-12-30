export interface StereoPcmBuffer {
  readonly sampleRate: number;
  readonly durationSec: number;
  readonly left: Float32Array;
  readonly right: Float32Array;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Generates a bone-dry (anechoic) stereo concert test phrase containing:
 * - Warm bowed cello/bass drone (low-frequency warmth & bass ratio probe)
 * - Plucked chamber strings / piano arpeggio (clarity C80 & early reflection probe)
 * - Crisp staccato woodblock/timpani transients (ITDG & slap-back echo probe)
 *
 * 100% deterministic pure math (no Web Audio / DOM required).
 */
export function generateDryConcertSample(
  sampleRate = 44100,
  durationSec = 10,
): StereoPcmBuffer {
  const length = Math.max(sampleRate, Math.round(sampleRate * durationSec));
  const left = new Float32Array(length);
  const right = new Float32Array(length);

  // D major / B minor orchestral progression notes (MIDI)
  const melodyEvents: Array<{
    startSec: number;
    durSec: number;
    midi: number;
    pan: number;
    amp: number;
    kind: 'pluck' | 'brass' | 'click';
  }> = [
    // Bar 1: D major arpeggio + crisp timpani/woodblock impulse
    { startSec: 0.15, durSec: 0.9, midi: 50, pan: 0.35, amp: 0.36, kind: 'brass' },
    { startSec: 0.15, durSec: 0.04, midi: 86, pan: 0.0, amp: 0.42, kind: 'click' },
    { startSec: 0.45, durSec: 0.42, midi: 62, pan: -0.45, amp: 0.35, kind: 'pluck' },
    { startSec: 0.85, durSec: 0.42, midi: 66, pan: -0.25, amp: 0.35, kind: 'pluck' },
    { startSec: 1.25, durSec: 0.52, midi: 69, pan: 0.05, amp: 0.38, kind: 'pluck' },
    { startSec: 1.75, durSec: 0.65, midi: 74, pan: -0.35, amp: 0.42, kind: 'pluck' },
    // Clean silence gap around 2.5s so hall RT60 decay tail is unmistakably audible!
    { startSec: 2.35, durSec: 0.035, midi: 88, pan: 0.0, amp: 0.48, kind: 'click' },

    // Bar 2: Warm B minor swell + plucked violin melody
    { startSec: 3.3, durSec: 1.3, midi: 47, pan: 0.4, amp: 0.38, kind: 'brass' },
    { startSec: 3.3, durSec: 1.3, midi: 59, pan: 0.2, amp: 0.28, kind: 'brass' },
    { startSec: 3.55, durSec: 0.45, midi: 71, pan: -0.5, amp: 0.38, kind: 'pluck' },
    { startSec: 4.0, durSec: 0.45, midi: 74, pan: -0.3, amp: 0.36, kind: 'pluck' },
    { startSec: 4.45, durSec: 0.65, midi: 78, pan: -0.15, amp: 0.4, kind: 'pluck' },
    { startSec: 5.15, durSec: 0.035, midi: 84, pan: 0.1, amp: 0.45, kind: 'click' },

    // Bar 3: G major -> A7 -> D major cadence
    { startSec: 6.1, durSec: 1.0, midi: 43, pan: 0.45, amp: 0.4, kind: 'brass' },
    { startSec: 6.1, durSec: 0.5, midi: 67, pan: -0.4, amp: 0.34, kind: 'pluck' },
    { startSec: 6.6, durSec: 0.5, midi: 71, pan: -0.1, amp: 0.34, kind: 'pluck' },
    { startSec: 7.15, durSec: 0.85, midi: 45, pan: 0.3, amp: 0.38, kind: 'brass' },
    { startSec: 7.15, durSec: 0.45, midi: 69, pan: -0.3, amp: 0.36, kind: 'pluck' },
    { startSec: 7.6, durSec: 0.45, midi: 73, pan: -0.15, amp: 0.36, kind: 'pluck' },
    // Final staccato chord leaving >1.5s dry silence at end for tail auditioning
    { startSec: 8.15, durSec: 0.55, midi: 50, pan: 0.25, amp: 0.42, kind: 'brass' },
    { startSec: 8.15, durSec: 0.45, midi: 62, pan: -0.35, amp: 0.35, kind: 'pluck' },
    { startSec: 8.15, durSec: 0.45, midi: 74, pan: -0.2, amp: 0.38, kind: 'pluck' },
    { startSec: 8.15, durSec: 0.035, midi: 86, pan: 0.0, amp: 0.42, kind: 'click' },
  ];

  for (const ev of melodyEvents) {
    if (ev.startSec >= durationSec) continue;
    const startIdx = Math.floor(ev.startSec * sampleRate);
    const endIdx = Math.min(
      length,
      Math.floor((ev.startSec + ev.durSec) * sampleRate),
    );
    const freq = midiToHz(ev.midi);
    const gainL = Math.sqrt(0.5 * (1 - ev.pan));
    const gainR = Math.sqrt(0.5 * (1 + ev.pan));

    for (let i = startIdx; i < endIdx; i++) {
      const t = (i - startIdx) / sampleRate;
      const frac = t / Math.max(1e-4, ev.durSec);
      let sample = 0;

      if (ev.kind === 'pluck') {
        const attack = Math.min(1, t / 0.006);
        const decay = Math.exp(-t * 5.8);
        const bright = Math.exp(-t * 14.0);
        sample =
          (Math.sin(2 * Math.PI * freq * t) +
            0.52 * bright * Math.sin(4 * Math.PI * freq * t) +
            0.26 * bright * Math.sin(6 * Math.PI * freq * t) +
            0.14 * bright * Math.sin(8 * Math.PI * freq * t)) *
          attack *
          decay;
      } else if (ev.kind === 'brass') {
        const attack = Math.min(1, t / 0.045);
        const release = frac > 0.78 ? Math.max(0, (1 - frac) / 0.22) : 1;
        const env = attack * release;
        sample =
          (Math.sin(2 * Math.PI * freq * t) +
            0.58 * Math.sin(4 * Math.PI * freq * t) +
            0.3 * Math.sin(6 * Math.PI * freq * t) +
            0.12 * Math.sin(8 * Math.PI * freq * t)) *
          0.62 *
          env;
      } else {
        // Short woodblock/percussive impulse rich in 1-4 kHz transients
        const env = Math.exp(-t * 110);
        sample =
          (Math.sin(2 * Math.PI * freq * t) +
            0.7 * Math.sin(2 * Math.PI * freq * 1.49 * t) +
            0.45 * Math.sin(2 * Math.PI * freq * 2.71 * t)) *
          0.55 *
          env;
      }

      left[i] = left[i]! + sample * ev.amp * gainL;
      right[i] = right[i]! + sample * ev.amp * gainR;
    }
  }

  // Peak normalize safely to 0.88
  let peak = 0;
  for (let i = 0; i < length; i++) {
    peak = Math.max(peak, Math.abs(left[i]!), Math.abs(right[i]!));
  }
  const scale = peak > 1e-6 ? 0.88 / peak : 1;
  for (let i = 0; i < length; i++) {
    left[i] = clamp(left[i]! * scale, -1, 1);
    right[i] = clamp(right[i]! * scale, -1, 1);
  }

  return { sampleRate, durationSec: length / sampleRate, left, right };
}
