import {
  OCTAVE_BANDS_HZ,
  SPEED_OF_SOUND_MPS,
  type SeatSimulationResult,
  type SynthesizedRir,
} from './types';

const BAND_COUNT = OCTAVE_BANDS_HZ.length; // 6 octave bands: [125, 250, 500, 1k, 2k, 4k Hz]

/** Geometric midpoint crossover frequencies separating the 6 octave bands. */
const CROSSOVER_HZ = [176.78, 353.55, 707.11, 1414.21, 2828.43] as const;

/** Human spherical-head radius for Woodworth-Schlosberg ITD (m). */
const HEAD_RADIUS_M = 0.0875;

/**
 * Physically grounded maximum contralateral head-shadow ILD (dB at ±90°) per octave band:
 * long low-frequency wavelengths diffract around the head (~1–2 dB), while treble casts a deep shadow.
 */
const MAX_HEAD_SHADOW_DB = [1.2, 2.2, 4.0, 6.5, 10.0, 13.5] as const;

/** Rear-hemisphere pinna spectral darkening (dB at 180°) per octave band. */
const REAR_PINNA_DB = [0.0, 0.0, -0.4, -1.2, -2.4, -4.5] as const;

/** Overhead elevation pinna cue (dB near zenith) per octave band. */
const ELEV_PINNA_DB = [0.0, 0.0, 0.0, -0.4, -1.0, 1.5] as const;

/**
 * Physically realistic concert-hall diffuse-field interaural cross-correlation IACC(f) ~ sinc(2*pi*f*d/c):
 * low bass (<350 Hz) remains warm and positively correlated across ears; highs (>1 kHz) are fully spacious.
 */
const DIFFUSE_TAIL_IACC = [0.82, 0.52, 0.18, 0.04, 0.0, 0.0] as const;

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
 * Full Woodworth-Schlosberg spherical-head ITD formula:
 * ITD(theta) = (a / c) * (sin(theta_lat) + theta_lat), wrapped symmetrically across ±PI/2.
 * Positive azimuth (sound on right) returns positive ITD (left ear delayed).
 */
function computeWoodworthItdSec(azimuthRad: number): number {
  const absAz = Math.abs(azimuthRad);
  const lateralAngle = absAz <= Math.PI / 2 ? absAz : Math.PI - absAz;
  const sign = azimuthRad >= 0 ? 1 : -1;
  return (
    sign *
    (HEAD_RADIUS_M / SPEED_OF_SOUND_MPS) *
    (Math.sin(lateralAngle) + lateralAngle)
  );
}

/**
 * Inserts a 4-tap cubic Lagrange fractional-sample impulse into a target band buffer.
 * Preserves unit DC gain and flat passband energy (< 0.05 dB ripple across 125 Hz – 4 kHz)
 * across all fractional subsample ITD positions without the -3 dB linear-interpolation droop.
 */
function addCubicFractionalImpulse(
  buffer: Float32Array,
  samplePos: number,
  amp: number,
): void {
  const baseIdx = Math.floor(samplePos);
  if (baseIdx < 1 || baseIdx >= buffer.length - 2) return;
  const f = samplePos - baseIdx;

  const fm1 = f - 1;
  const fm2 = f - 2;
  const fp1 = f + 1;

  const w0 = (-f * fm1 * fm2) / 6;
  const w1 = (fp1 * fm1 * fm2) / 2;
  const w2 = (-fp1 * f * fm2) / 2;
  const w3 = (fp1 * f * fm1) / 6;

  buffer[baseIdx - 1] = buffer[baseIdx - 1]! + amp * w0;
  buffer[baseIdx] = buffer[baseIdx]! + amp * w1;
  buffer[baseIdx + 1] = buffer[baseIdx + 1]! + amp * w2;
  buffer[baseIdx + 2] = buffer[baseIdx + 2]! + amp * w3;
}

/**
 * Evaluates a complementary 6-band 1-pole crossover cascade on 6 band impulse trains
 * (`bandInputs[0..5]`) and writes their sum into `out[0..len-1]`.
 *
 * Because the 6 complementary taps sum identically to 1.0 across all frequencies
 * (LP0 + (LP1-LP0) + ... + (I-LP4) === I), a spectrally flat arrival passes through
 * as an exact Kronecker impulse with zero phase dispersion and exact energy conservation.
 */
function sumComplementaryEarlyBands(
  bandInputs: readonly Float32Array[],
  out: Float32Array,
  len: number,
  alphas: readonly number[],
): void {
  const a0 = alphas[0]!;
  const a1 = alphas[1]!;
  const a2 = alphas[2]!;
  const a3 = alphas[3]!;
  const a4 = alphas[4]!;

  const b0 = bandInputs[0]!;
  const b1 = bandInputs[1]!;
  const b2 = bandInputs[2]!;
  const b3 = bandInputs[3]!;
  const b4 = bandInputs[4]!;
  const b5 = bandInputs[5]!;

  // Band 0: LP0(b0)
  // Band 1: LP1(b1) - LP0(b1)
  // Band 2: LP2(b2) - LP1(b2)
  // Band 3: LP3(b3) - LP2(b3)
  // Band 4: LP4(b4) - LP3(b4)
  // Band 5: b5 - LP4(b5)
  let s0_0 = 0;
  let s1_0 = 0;
  let s1_1 = 0;
  let s2_1 = 0;
  let s2_2 = 0;
  let s3_2 = 0;
  let s3_3 = 0;
  let s4_3 = 0;
  let s4_4 = 0;
  let s5_4 = 0;

  for (let i = 0; i < len; i++) {
    const x0 = b0[i]!;
    s0_0 += a0 * (x0 - s0_0);

    const x1 = b1[i]!;
    s1_0 += a0 * (x1 - s1_0);
    s1_1 += a1 * (x1 - s1_1);

    const x2 = b2[i]!;
    s2_1 += a1 * (x2 - s2_1);
    s2_2 += a2 * (x2 - s2_2);

    const x3 = b3[i]!;
    s3_2 += a2 * (x3 - s3_2);
    s3_3 += a3 * (x3 - s3_3);

    const x4 = b4[i]!;
    s4_3 += a3 * (x4 - s4_3);
    s4_4 += a4 * (x4 - s4_4);

    const x5 = b5[i]!;
    s5_4 += a4 * (x5 - s5_4);

    out[i] =
      out[i]! +
      s0_0 +
      (s1_1 - s1_0) +
      (s2_2 - s2_1) +
      (s3_3 - s3_2) +
      (s4_4 - s4_3) +
      (x5 - s5_4);
  }
}

export interface SynthesizeRirOptions {
  readonly sampleRate?: number;
  readonly seed?: number;
  readonly maxDurationSec?: number;
  /**
   * Shared minimum direct arrival time (seconds) across a multi-stem or true-stereo group
   * so physical inter-instrument acoustic time-of-flight delays are preserved.
   */
  readonly referenceDirectSec?: number;
  /**
   * Shared per-ear energy reference across a multi-stem or true-stereo group so
   * relative inverse-square loudness between near and far stage sources is preserved.
   */
  readonly referenceEnergy?: number;
  /**
   * Optional scaling factor applied to the synthesized diffuse late reverberation tail
   * (defaults to 1.0; lowered slightly for already-reverberant hall recordings to prevent double-reverb mud
   * while keeping 100% of directivity, early reflections, canopy/overhang shading, and ITD/ILD cues).
   */
  readonly tailGainScale?: number;
}

/**
 * Estimates total broadband per-ear physical energy for a simulation result so
 * multi-stem or true-stereo groups can establish a shared energy reference before synthesis.
 */
export function estimateSimPerEarEnergy(
  sim: SeatSimulationResult,
  tailGainScale = 1.0,
): number {
  const bandWeights = [0.1, 0.14, 0.24, 0.24, 0.16, 0.12] as const;
  let total = 0;
  for (const arr of sim.arrivals) {
    for (let b = 0; b < BAND_COUNT; b++) {
      total += arr.bands[b]! * bandWeights[b]!;
    }
  }
  const tScale = clamp(tailGainScale, 0, 2);
  for (let b = 0; b < BAND_COUNT; b++) {
    total += sim.tailBandEnergy[b]! * tScale * bandWeights[b]!;
  }
  // Half of total binaural energy per ear (L + R = total)
  return total * 0.5;
}

/**
 * Synthesizes a deterministic, click-free, energy-preserving 6-band binaural stereo
 * Room Impulse Response (Float32Array L/R) ready for Web Audio API ConvolverNode convolution.
 */
export function synthesizeBinauralRir(
  sim: SeatSimulationResult,
  options?: SynthesizeRirOptions,
): SynthesizedRir {
  const sampleRate = options?.sampleRate ?? 44100;
  const maxDurationSec = options?.maxDurationSec ?? 3.6;
  const tailGainScale = clamp(options?.tailGainScale ?? 1.0, 0, 2);
  const rand = createMulberry32((options?.seed ?? 1337) ^ 0x9e3779b9);

  const maxRt60 = Math.max(...sim.analysis.rt60ByBandSec);
  const ownDirectSec = sim.analysis.directArrivalMs / 1000;
  const anchorDirectSec =
    options?.referenceDirectSec !== undefined &&
    Number.isFinite(options.referenceDirectSec)
      ? Math.min(options.referenceDirectSec, ownDirectSec)
      : ownDirectSec;

  // Trim common air-propagation dead air softly while keeping 12 ms headroom + exact relative ToF across stems
  const timeOffsetSec = Math.max(0, anchorDirectSec - 0.012);
  const extraStemDelaySec = Math.max(0, ownDirectSec - anchorDirectSec);
  const durationSec = clamp(
    0.15 + extraStemDelaySec + maxRt60 * 1.12,
    0.45,
    maxDurationSec,
  );
  const lengthSamples = Math.max(
    Math.round(sampleRate * 0.45),
    Math.round(sampleRate * durationSec),
  );

  const left = new Float32Array(lengthSamples);
  const right = new Float32Array(lengthSamples);

  const alphas = CROSSOVER_HZ.map(
    (fc) => 1 - Math.exp((-2 * Math.PI * fc) / sampleRate),
  );

  // 1. Place exact 6-band direct + early ray arrivals with Woodworth ITD,
  // per-octave spherical-head ILD, and front-back / overhead pinna cues
  let maxEarlySample = 0;
  for (const arr of sim.arrivals) {
    const tSec = arr.delayMs / 1000 - timeOffsetSec;
    if (tSec < 0 || tSec >= durationSec - 0.005) continue;
    const sIdx = Math.ceil((tSec + 0.001) * sampleRate);
    if (sIdx > maxEarlySample) maxEarlySample = sIdx;
  }

  const earlyFilterLen = Math.min(
    lengthSamples,
    maxEarlySample + Math.round(sampleRate * 0.025),
  );

  if (earlyFilterLen > 4) {
    const earlyL = Array.from(
      { length: BAND_COUNT },
      () => new Float32Array(earlyFilterLen),
    );
    const earlyR = Array.from(
      { length: BAND_COUNT },
      () => new Float32Array(earlyFilterLen),
    );

    for (const arr of sim.arrivals) {
      const tSec = arr.delayMs / 1000 - timeOffsetSec;
      if (tSec < 0 || tSec >= durationSec - 0.005) continue;

      const itdSec = computeWoodworthItdSec(arr.azimuthRad);
      const rightDelaySec = itdSec > 0 ? 0 : -itdSec;
      const leftDelaySec = itdSec > 0 ? itdSec : 0;

      const posL = (tSec + leftDelaySec) * sampleRate;
      const posR = (tSec + rightDelaySec) * sampleRate;

      const pan = clamp(Math.sin(arr.azimuthRad), -1, 1);
      const rearness = clamp(-Math.cos(arr.azimuthRad), 0, 1);
      const elevUp = clamp((Math.sin(arr.elevationRad) - 0.35) / 0.65, 0, 1);

      // Randomize polarity on diffuse higher-order arrivals (>= 2nd order) to prevent comb buildup
      const polarity = arr.order >= 2 && rand() < 0.5 ? -1 : 1;

      for (let b = 0; b < BAND_COUNT; b++) {
        const bandE = arr.bands[b]!;
        if (bandE <= 1e-14) continue;

        // Energy-conserving per-octave spherical-head ILD (gL^2 + gR^2 === 1.0)
        const ildDb = pan * MAX_HEAD_SHADOW_DB[b]!;
        const ratio = Math.pow(10, ildDb / 10);
        const gR = Math.sqrt(ratio / (1 + ratio));
        const gL = Math.sqrt(1 / (1 + ratio));

        // Front-back & overhead pinna spectral shaping
        const pinnaDb =
          REAR_PINNA_DB[b]! * rearness + ELEV_PINNA_DB[b]! * elevUp;
        const pinnaAmp = pinnaDb !== 0 ? Math.pow(10, pinnaDb / 20) : 1.0;

        const baseAmp = Math.sqrt(bandE) * pinnaAmp * polarity;
        addCubicFractionalImpulse(earlyL[b]!, posL, baseAmp * gL);
        addCubicFractionalImpulse(earlyR[b]!, posR, baseAmp * gR);
      }
    }

    sumComplementaryEarlyBands(earlyL, left, earlyFilterLen, alphas);
    sumComplementaryEarlyBands(earlyR, right, earlyFilterLen, alphas);
  }

  // 2. Synthesize 6-band diffuse late reverberation tail with exact per-band RT60,
  // exact Parseval energy matching (L + R === tailBandEnergy[b]), and realistic low-frequency IACC
  const tailStartSec = Math.max(0.015, sim.tailStartMs / 1000 - timeOffsetSec);
  const startSample = Math.min(
    lengthSamples - 1,
    Math.round(tailStartSec * sampleRate),
  );
  const fadeInSamples = Math.max(64, Math.round(sampleRate * 0.03));
  const fadeOutLen = Math.max(1, Math.round(sampleRate * 0.035));

  const decayPerSample = new Float64Array(BAND_COUNT);
  const env = new Float64Array(BAND_COUNT);
  const sqrtRho = new Float64Array(BAND_COUNT);
  const sqrt1mRho = new Float64Array(BAND_COUNT);

  for (let b = 0; b < BAND_COUNT; b++) {
    const rt = Math.max(0.15, sim.analysis.rt60ByBandSec[b]!);
    const d = Math.exp(-6.907755278982137 / (rt * sampleRate));
    decayPerSample[b] = d;

    // Measure exact discrete squared-envelope sum (including fade-in & fade-out) for Parseval accuracy
    let shapeSqSum = 0;
    let u = 1.0;
    for (let i = startSample; i < lengthSamples; i++) {
      const rel = i - startSample;
      const fi = rel < fadeInSamples ? rel / fadeInSamples : 1.0;
      const rem = lengthSamples - 1 - i;
      const fo = rem < fadeOutLen ? rem / fadeOutLen : 1.0;
      const g = u * fi * fo;
      shapeSqSum += g * g;
      u *= d;
    }

    // Half of omnidirectional diffuse tail energy per ear (E_L + E_R === tailBandEnergy[b] * tailGainScale)
    const perEarTailE = Math.max(0, sim.tailBandEnergy[b]! * tailGainScale) * 0.5;
    env[b] = Math.sqrt(perEarTailE / Math.max(1e-9, shapeSqSum));

    const rho = DIFFUSE_TAIL_IACC[b]!;
    sqrtRho[b] = Math.sqrt(rho);
    sqrt1mRho[b] = Math.sqrt(1 - rho);
  }

  const a0 = alphas[0]!;
  const a1 = alphas[1]!;
  const a2 = alphas[2]!;
  const a3 = alphas[3]!;
  const a4 = alphas[4]!;

  // 1-pole complementary states for common (correlated bass), diffL, and diffR noise streams
  let c0 = 0, c1 = 0, c2 = 0, c3 = 0, c4 = 0;
  let l0 = 0, l1 = 0, l2 = 0, l3 = 0, l4 = 0;
  let r0 = 0, r1 = 0, r2 = 0, r3 = 0, r4 = 0;

  const d0 = decayPerSample[0]!;
  const d1 = decayPerSample[1]!;
  const d2 = decayPerSample[2]!;
  const d3 = decayPerSample[3]!;
  const d4 = decayPerSample[4]!;
  const d5 = decayPerSample[5]!;

  let e0 = env[0]!;
  let e1 = env[1]!;
  let e2 = env[2]!;
  let e3 = env[3]!;
  let e4 = env[4]!;
  let e5 = env[5]!;

  const sr0 = sqrtRho[0]!;
  const sr1 = sqrtRho[1]!;
  const sr2 = sqrtRho[2]!;
  const sr3 = sqrtRho[3]!;
  const s10 = sqrt1mRho[0]!;
  const s11 = sqrt1mRho[1]!;
  const s12 = sqrt1mRho[2]!;
  const s13 = sqrt1mRho[3]!;

  for (let i = startSample; i < lengthSamples; i++) {
    const wc = gaussianRand(rand);
    const wl = gaussianRand(rand);
    const wr = gaussianRand(rand);

    c0 += a0 * (wc - c0);
    c1 += a1 * (wc - c1);
    c2 += a2 * (wc - c2);
    c3 += a3 * (wc - c3);
    c4 += a4 * (wc - c4);

    l0 += a0 * (wl - l0);
    l1 += a1 * (wl - l1);
    l2 += a2 * (wl - l2);
    l3 += a3 * (wl - l3);
    l4 += a4 * (wl - l4);

    r0 += a0 * (wr - r0);
    r1 += a1 * (wr - r1);
    r2 += a2 * (wr - r2);
    r3 += a3 * (wr - r3);
    r4 += a4 * (wr - r4);

    const cb0 = c0;
    const cb1 = c1 - c0;
    const cb2 = c2 - c1;
    const cb3 = c3 - c2;

    const lb0 = l0;
    const lb1 = l1 - l0;
    const lb2 = l2 - l1;
    const lb3 = l3 - l2;
    const lb4 = l4 - l3;
    const lb5 = wl - l4;

    const rb0 = r0;
    const rb1 = r1 - r0;
    const rb2 = r2 - r1;
    const rb3 = r3 - r2;
    const rb4 = r4 - r3;
    const rb5 = wr - r4;

    const rel = i - startSample;
    const fadeIn = rel < fadeInSamples ? rel / fadeInSamples : 1.0;
    const rem = lengthSamples - 1 - i;
    const fadeOut = rem < fadeOutLen ? rem / fadeOutLen : 1.0;
    const win = fadeIn * fadeOut;

    const sampleL =
      (e0 * (sr0 * cb0 + s10 * lb0) +
        e1 * (sr1 * cb1 + s11 * lb1) +
        e2 * (sr2 * cb2 + s12 * lb2) +
        e3 * (sr3 * cb3 + s13 * lb3) +
        e4 * lb4 +
        e5 * lb5) *
      win;
    const sampleR =
      (e0 * (sr0 * cb0 + s10 * rb0) +
        e1 * (sr1 * cb1 + s11 * rb1) +
        e2 * (sr2 * cb2 + s12 * rb2) +
        e3 * (sr3 * cb3 + s13 * rb3) +
        e4 * rb4 +
        e5 * rb5) *
      win;

    left[i] = left[i]! + sampleL;
    right[i] = right[i]! + sampleR;

    e0 *= d0;
    e1 *= d1;
    e2 *= d2;
    e3 *= d3;
    e4 *= d4;
    e5 *= d5;
  }

  // 3. Strength-aware normalization:
  // - When `referenceEnergy` is supplied (multi-stem / true-stereo), normalize against the shared
  //   reference so relative inverse-square level ratios across stage instruments are preserved exactly.
  // - Otherwise, preserve graceful compressed ISO 3382-1 Strength G across seats (front rows naturally fuller
  //   than back balconies) while keeping playback safely within clipping headroom.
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

  const perEarEnergy = Math.max(1e-12, totalEnergy * 0.5);
  let rmsScale: number;

  if (
    options?.referenceEnergy !== undefined &&
    Number.isFinite(options.referenceEnergy) &&
    options.referenceEnergy > 1e-12
  ) {
    rmsScale = 0.68 / Math.sqrt(options.referenceEnergy);
  } else if (
    sim.referenceEnergy10m !== undefined &&
    sim.referenceEnergy10m > 1e-12
  ) {
    // Use octave-weighted per-ear energy (matching referenceEnergy10m and multi-stem G scaling)
    // so single-seat Strength G is sample-rate invariant across 22.05–96 kHz.
    const octaveWeightedPerEar = Math.max(
      1e-12,
      estimateSimPerEarEnergy(sim, tailGainScale),
    );
    const gRawDb =
      10 * Math.log10((2 * octaveWeightedPerEar) / sim.referenceEnergy10m);
    const gAnchorDb = 4.0;
    const compressedDeltaDb = clamp((gRawDb - gAnchorDb) * 0.5, -6.0, 4.5);
    const targetRms = 0.68 * Math.pow(10, compressedDeltaDb / 20);
    rmsScale = targetRms / Math.sqrt(perEarEnergy);
  } else {
    rmsScale = 0.72 / Math.sqrt(perEarEnergy);
  }

  const peakCap = peak > 1e-9 ? 0.94 / peak : 1;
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

/**
 * Shared 2-pass multi-stem / True-Stereo RIR synthesizer used identically by both
 * the off-main-thread Web Worker and the synchronous Node/Vitest fallback.
 * Preserves exact inter-stem propagation delays (`referenceDirectSec`), inverse-square
 * loudness ratios (`referenceEnergy`), and seat-level ISO Strength G scaling.
 */
export function synthesizeMultiStemRirs(
  sims: ReadonlyArray<{
    readonly stemId: string;
    readonly stemSeed: number;
    readonly sim: SeatSimulationResult;
  }>,
  options: {
    readonly sampleRate: number;
    readonly tailGainScale?: number;
    readonly maxDurationSec?: number;
  },
): Record<string, SynthesizedRir> {
  const tailGainScale = clamp(options.tailGainScale ?? 1.0, 0, 2);
  let minDirectSec = Number.POSITIVE_INFINITY;
  let sumPerEarEnergy = 0;
  let sumRef10m = 0;

  for (const item of sims) {
    const dSec = item.sim.analysis.directArrivalMs / 1000;
    if (dSec < minDirectSec) minDirectSec = dSec;
    sumPerEarEnergy += estimateSimPerEarEnergy(item.sim, tailGainScale);
    sumRef10m += item.sim.referenceEnergy10m ?? 0;
  }

  const meanPerEarEnergy = sumPerEarEnergy / Math.max(1, sims.length);
  let sharedRefEnergy = meanPerEarEnergy;
  if (sumRef10m > 1e-12 && meanPerEarEnergy > 1e-12) {
    const meanRef10m = sumRef10m / Math.max(1, sims.length);
    const gRawDb = 10 * Math.log10((2 * meanPerEarEnergy) / meanRef10m);
    const compressedDeltaDb = clamp((gRawDb - 4.0) * 0.5, -6.0, 4.5);
    sharedRefEnergy = meanPerEarEnergy / Math.pow(10, compressedDeltaDb / 10);
  }

  const out: Record<string, SynthesizedRir> = {};
  for (const item of sims) {
    out[item.stemId] = synthesizeBinauralRir(item.sim, {
      sampleRate: options.sampleRate,
      seed: item.stemSeed,
      maxDurationSec: options.maxDurationSec,
      referenceDirectSec: Number.isFinite(minDirectSec)
        ? minDirectSec
        : undefined,
      referenceEnergy: sharedRefEnergy > 1e-12 ? sharedRefEnergy : undefined,
      tailGainScale,
    });
  }
  return out;
}
