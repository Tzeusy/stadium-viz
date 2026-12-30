import type { SeatSimulationResult, SynthesizedRir } from './types';

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function gaussianRand(rand: () => number): number {
  const u1 = Math.max(1e-7, rand());
  const u2 = rand();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

/**
 * Computes physically grounded stereo binaural ITD (interaural time difference)
 * and ILD (interaural level difference + head shadow) from arrival azimuth.
 * azimuthRad: 0 = front, +PI/2 = right ear, -PI/2 = left ear.
 */
function binauralCue(azimuthRad: number): {
  leftGain: number;
  rightGain: number;
  leftDelaySec: number;
  rightDelaySec: number;
  leftLpCoeff: number;
  rightLpCoeff: number;
} {
  // Woodworth ITD model (head radius ~0.0875 m -> max ITD ~0.66 ms)
  const sinAz = Math.sin(azimuthRad);
  const itdSec = 0.00066 * sinAz;

  // Positive azimuth = sound on RIGHT -> arrives earlier and louder at RIGHT ear
  const rightDelaySec = itdSec > 0 ? 0 : -itdSec;
  const leftDelaySec = itdSec > 0 ? itdSec : 0;

  // Smooth equal-power ILD with acoustic head shadow on contralateral ear
  const pan = clamp(sinAz, -1, 1);
  const rightGain = Math.sqrt(0.5 + 0.42 * pan);
  const leftGain = Math.sqrt(0.5 - 0.42 * pan);

  // Subtle head-shadow low-pass on the far ear
  const leftLpCoeff = pan > 0 ? clamp(0.45 * pan, 0, 0.55) : 0.05;
  const rightLpCoeff = pan < 0 ? clamp(0.45 * -pan, 0, 0.55) : 0.05;

  return {
    leftGain,
    rightGain,
    leftDelaySec,
    rightDelaySec,
    leftLpCoeff,
    rightLpCoeff,
  };
}

/**
 * Inserts a 3-tap spectrally colored fractional-sample impulse representing a
 * ray arrival with tonal tilt (bass/mid/treble) and binaural head shadowing.
 */
function addColoredImpulse(
  buffer: Float32Array,
  samplePos: number,
  amp: number,
  lowWeight: number,
  highWeight: number,
  shadowLp: number,
): void {
  const baseIdx = Math.floor(samplePos);
  if (baseIdx < 1 || baseIdx >= buffer.length - 2) return;
  const frac = samplePos - baseIdx;

  // Linear interpolation for subsample ITD accuracy
  const a0 = amp * (1 - frac);
  const a1 = amp * frac;

  // Simple 3-tap spectral shaping: brighter reflections stay sharper; dark/shadowed spread slightly
  const spread = clamp(0.12 + shadowLp * 0.35 + (lowWeight - highWeight) * 0.14, 0.02, 0.42);
  const center = 1 - 2 * spread;

  buffer[baseIdx - 1] = buffer[baseIdx - 1]! + a0 * spread;
  buffer[baseIdx] = buffer[baseIdx]! + a0 * center + a1 * spread;
  buffer[baseIdx + 1] = buffer[baseIdx + 1]! + a0 * spread + a1 * center;
  buffer[baseIdx + 2] = buffer[baseIdx + 2]! + a1 * spread;
}

export interface SynthesizeRirOptions {
  readonly sampleRate?: number;
  readonly seed?: number;
  readonly maxDurationSec?: number;
}

/**
 * Synthesizes a deterministic, click-free binaural stereo Room Impulse Response
 * (Float32Array L/R) ready for Web Audio API ConvolverNode convolution.
 */
export function synthesizeBinauralRir(
  sim: SeatSimulationResult,
  options?: SynthesizeRirOptions,
): SynthesizedRir {
  const sampleRate = options?.sampleRate ?? 44100;
  const maxDurationSec = options?.maxDurationSec ?? 3.6;
  const rand = createMulberry32((options?.seed ?? 1337) ^ 0x9e3779b9);

  const maxRt60 = Math.max(...sim.analysis.rt60ByBandSec);
  const directSec = sim.analysis.directArrivalMs / 1000;
  // Trim initial air-propagation dead air softly while keeping inter-seat arrival realism (max 20ms pre-delay)
  const timeOffsetSec = Math.max(0, directSec - 0.012);
  const durationSec = clamp(
    0.15 + maxRt60 * 1.12,
    0.45,
    maxDurationSec,
  );
  const lengthSamples = Math.max(
    Math.round(sampleRate * 0.45),
    Math.round(sampleRate * durationSec),
  );

  const left = new Float32Array(lengthSamples);
  const right = new Float32Array(lengthSamples);

  // 1. Place exact direct + early ray arrivals with binaural ITD/ILD and spectral tilt
  for (const arr of sim.arrivals) {
    const tSec = arr.delayMs / 1000 - timeOffsetSec;
    if (tSec < 0 || tSec >= durationSec - 0.005) continue;

    const lowE = (arr.bands[0]! + arr.bands[1]!) * 0.5;
    const midE = (arr.bands[2]! + arr.bands[3]!) * 0.5;
    const highE = (arr.bands[4]! + arr.bands[5]!) * 0.5;
    const totalE = lowE * 0.25 + midE * 0.5 + highE * 0.25;
    if (totalE <= 1e-12) continue;

    const amp = Math.sqrt(totalE);
    const totalNorm = Math.max(1e-12, lowE + midE + highE);
    const lowW = lowE / totalNorm;
    const highW = highE / totalNorm;

    const cue = binauralCue(arr.azimuthRad);
    // Random phase polarity for reflections > 1st order to avoid artificial comb build-up
    const polarity = arr.order >= 2 && rand() < 0.5 ? -1 : 1;

    addColoredImpulse(
      left,
      (tSec + cue.leftDelaySec) * sampleRate,
      amp * cue.leftGain * polarity,
      lowW,
      highW,
      cue.leftLpCoeff,
    );
    addColoredImpulse(
      right,
      (tSec + cue.rightDelaySec) * sampleRate,
      amp * cue.rightGain * polarity,
      lowW,
      highW,
      cue.rightLpCoeff,
    );
  }

  // 2. Synthesize 3-band decorrelated diffuse late reverberation tail (Low / Mid / High)
  // with distinct RT60 decay rates per band for physically realistic acoustic warmth & air absorption
  const rtLow = (sim.analysis.rt60ByBandSec[0]! + sim.analysis.rt60ByBandSec[1]!) * 0.5;
  const rtMid = (sim.analysis.rt60ByBandSec[2]! + sim.analysis.rt60ByBandSec[3]!) * 0.5;
  const rtHigh = (sim.analysis.rt60ByBandSec[4]! + sim.analysis.rt60ByBandSec[5]!) * 0.5;

  const tailStartSec = Math.max(0.015, sim.tailStartMs / 1000 - timeOffsetSec);
  const startSample = Math.min(
    lengthSamples - 1,
    Math.round(tailStartSec * sampleRate),
  );
  const fadeInSamples = Math.max(64, Math.round(sampleRate * 0.028));

  const decayLow = Math.exp(-6.907755278982137 / (rtLow * sampleRate));
  const decayMid = Math.exp(-6.907755278982137 / (rtMid * sampleRate));
  const decayHigh = Math.exp(-6.907755278982137 / (rtHigh * sampleRate));

  const lowTailGain =
    Math.sqrt(
      Math.max(0, (sim.tailBandEnergy[0]! + sim.tailBandEnergy[1]!) * 0.5) /
        Math.max(1, rtLow * sampleRate * 0.14),
    ) * 0.9;
  const midTailGain =
    Math.sqrt(
      Math.max(0, (sim.tailBandEnergy[2]! + sim.tailBandEnergy[3]!) * 0.5) /
        Math.max(1, rtMid * sampleRate * 0.14),
    ) * 0.95;
  const highTailGain =
    Math.sqrt(
      Math.max(0, (sim.tailBandEnergy[4]! + sim.tailBandEnergy[5]!) * 0.5) /
        Math.max(1, rtHigh * sampleRate * 0.14),
    ) * 0.85;

  // One-pole crossover coefficients at ~350 Hz and ~1800 Hz
  const aLow = 1 - Math.exp((-2 * Math.PI * 350) / sampleRate);
  const aHigh = 1 - Math.exp((-2 * Math.PI * 1800) / sampleRate);
  const fadeOutLen = Math.max(1, Math.round(sampleRate * 0.035));

  const synthChannelTail = (out: Float32Array) => {
    let envL = lowTailGain;
    let envM = midTailGain;
    let envH = highTailGain;
    let lpLow = 0;
    let lpHigh = 0;

    for (let i = startSample; i < lengthSamples; i++) {
      const white = gaussianRand(rand);
      lpLow += aLow * (white - lpLow);
      lpHigh += aHigh * (white - lpHigh);
      const bandLow = lpLow;
      const bandMid = lpHigh - lpLow;
      const bandHigh = white - lpHigh;

      const rel = i - startSample;
      const fadeIn = rel < fadeInSamples ? rel / fadeInSamples : 1.0;
      const remaining = lengthSamples - 1 - i;
      const fadeOut = remaining < fadeOutLen ? remaining / fadeOutLen : 1.0;

      out[i] =
        out[i]! +
        (bandLow * envL + bandMid * envM + bandHigh * envH) * fadeIn * fadeOut;

      envL *= decayLow;
      envM *= decayMid;
      envH *= decayHigh;
    }
  };

  synthChannelTail(left);
  synthChannelTail(right);

  // 3. Energy-aware normalization: prevents clipping while preserving genuine seat loudness/DRR feel
  let peak = 0;
  let totalEnergy = 0;
  for (let i = 0; i < lengthSamples; i++) {
    const l = left[i]!;
    const r = right[i]!;
    const a = Math.abs(l);
    const b = Math.abs(r);
    if (a > peak) peak = a;
    if (b > peak) peak = b;
    totalEnergy += l * l + r * r;
  }

  const rmsScale = 0.72 / Math.sqrt(Math.max(1e-9, totalEnergy * 0.5));
  const peakCap = peak > 1e-9 ? 0.92 / peak : 1;
  const scale = Math.min(rmsScale, peakCap);

  if (Number.isFinite(scale) && scale > 0) {
    for (let i = 0; i < lengthSamples; i++) {
      left[i] = clamp(left[i]! * scale, -1, 1);
      right[i] = clamp(right[i]! * scale, -1, 1);
    }
  }

  return {
    seatId: sim.seatId,
    venueId: sim.venueId,
    sampleRate,
    lengthSamples,
    left,
    right,
    analysis: sim.analysis,
  };
}
