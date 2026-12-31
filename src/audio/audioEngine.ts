import type { SynthesizedRir } from '../acoustics/types';
import { generateDryConcertSample } from './drySampleSynth';
import {
  getSpatialTrackById,
  synthesizeSpatialTrackStems,
  type SpatialTrackMeta,
} from './spatialTracks';

export interface LoadedTrackInfo {
  readonly id: string;
  readonly name: string;
  readonly composer?: string;
  readonly durationSec: number;
  readonly isBuiltInDemo: boolean;
  readonly isMultiStem: boolean;
  readonly stemCount: number;
}

export interface AudioPlaybackState {
  readonly isPlaying: boolean;
  readonly currentTimeSec: number;
  readonly durationSec: number;
  readonly track: LoadedTrackInfo | null;
  readonly bypassHall: boolean;
  readonly volume: number;
  readonly wetMix: number;
}

interface DualConvolverChannel {
  readonly stemId: string;
  readonly inputGain: GainNode;
  readonly dryGain: GainNode;
  readonly wetGain: GainNode;
  readonly convolverA: ConvolverNode;
  readonly convolverB: ConvolverNode;
  readonly gainA: GainNode;
  readonly gainB: GainNode;
  activeSlot: 'A' | 'B';
}

interface ActiveStemBuffer {
  readonly stemId: string;
  readonly buffer: AudioBuffer;
}

function positiveModulo(value: number, mod: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(mod) || mod <= 0) return 0;
  return ((value % mod) + mod) % mod;
}

function holdAndClearParam(param: AudioParam, now: number): number {
  const withHold = param as AudioParam & {
    cancelAndHoldAtTime?: (cancelTime: number) => AudioParam;
  };
  if (typeof withHold.cancelAndHoldAtTime === 'function') {
    withHold.cancelAndHoldAtTime(now);
    return param.value;
  }
  // Read live interpolated value BEFORE cancelling scheduled automation
  const current = param.value;
  param.cancelScheduledValues(now);
  param.setValueAtTime(current, now);
  return current;
}

/**
 * Browser Web Audio engine supporting BOTH user-uploaded stereo tracks AND
 * multi-stem public-domain spatial tracks where each positioned instrument stem
 * is convolved through its own ray-traced binaural Room Impulse Response with
 * click-free dual-ConvolverNode crossfading.
 */
export class SpatialAudioEngine {
  private ctx: AudioContext | null = null;
  private disposed = false;
  private loadGeneration = 0;
  private playGeneration = 0;

  private activeSources: AudioBufferSourceNode[] = [];
  private activeSplitters: ChannelSplitterNode[] = [];
  private stemBuffers: ActiveStemBuffer[] = [];
  private channels = new Map<string, DualConvolverChannel>();
  private trackInfo: LoadedTrackInfo | null = null;
  private isTrueStereoMode = false;

  private bypassDryGain: GainNode | null = null;
  private headPanner: StereoPannerNode | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;

  private isPlaying = false;
  private startWhenCtxSec = 0;
  private startOffsetSec = 0;
  private pausedOffsetSec = 0;
  private durationSec = 0;
  private bypassHall = false;
  private volume = 0.85;
  // 100% physical convolved RIR when In-Seat is active (the RIR already contains direct sound;
  // mixing undelayed 0 ms dry signal with a 12 ms RIR direct spike would introduce comb filtering)
  private wetMix = 1.0;

  private pendingSingleRir: SynthesizedRir | null = null;
  private pendingStemRirs: Readonly<Record<string, SynthesizedRir>> | null = null;
  private decodedRecordingCache = new Map<string, AudioBuffer>();
  private inFlightRecordingLoads = new Map<string, Promise<AudioBuffer>>();
  private activeFetchAbort: { readonly id: string; readonly controller: AbortController } | null = null;

  private readonly contextFactory: () => AudioContext;

  constructor(contextFactory?: () => AudioContext) {
    this.contextFactory =
      contextFactory ??
      (() => {
        const AudioCtx =
          globalThis.AudioContext ??
          (globalThis as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!AudioCtx) {
          throw new Error('Web Audio API is not supported in this browser.');
        }
        return new AudioCtx();
      });
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new Error('SpatialAudioEngine has been disposed.');
    }
  }

  private ensureContext(): AudioContext {
    this.assertNotDisposed();
    if (this.ctx) return this.ctx;

    const ctx = this.contextFactory();
    const bypassDryGain = ctx.createGain();
    bypassDryGain.gain.value = 0;
    const headPanner = ctx.createStereoPanner();
    const masterGain = ctx.createGain();
    masterGain.gain.value = this.volume;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.82;

    bypassDryGain.connect(headPanner);
    headPanner.connect(masterGain);
    masterGain.connect(analyser);
    analyser.connect(ctx.destination);

    this.ctx = ctx;
    this.bypassDryGain = bypassDryGain;
    this.headPanner = headPanner;
    this.masterGain = masterGain;
    this.analyser = analyser;

    this.applyMixAndVolume();
    return ctx;
  }

  private ensureChannel(stemId: string): DualConvolverChannel {
    const existing = this.channels.get(stemId);
    if (existing) return existing;

    const ctx = this.ensureContext();
    const inputGain = ctx.createGain();
    const dryGain = ctx.createGain();
    const wetGain = ctx.createGain();
    const convolverA = ctx.createConvolver();
    const convolverB = ctx.createConvolver();
    convolverA.normalize = false;
    convolverB.normalize = false;
    const gainA = ctx.createGain();
    const gainB = ctx.createGain();

    inputGain.connect(dryGain);
    inputGain.connect(convolverA);
    inputGain.connect(convolverB);
    convolverA.connect(gainA);
    convolverB.connect(gainB);
    gainA.connect(wetGain);
    gainB.connect(wetGain);
    dryGain.connect(this.headPanner!);
    wetGain.connect(this.headPanner!);

    gainA.gain.value = 1;
    gainB.gain.value = 0;
    // Initialize dry/wet gains immediately so newly created channels never emit a 90 ms dry-bleed onset
    dryGain.gain.value = this.isTrueStereoMode
      ? 0.0
      : this.bypassHall
        ? 1.0
        : 1.0 - this.wetMix;
    wetGain.gain.value = this.bypassHall ? 0.0 : this.wetMix;

    const channel: DualConvolverChannel = {
      stemId,
      inputGain,
      dryGain,
      wetGain,
      convolverA,
      convolverB,
      gainA,
      gainB,
      activeSlot: 'A',
    };
    this.channels.set(stemId, channel);
    this.applyChannelMix(channel);
    return channel;
  }

  private resetChannels(stemIds: readonly string[]): void {
    const keep = new Set(stemIds);
    for (const [id, ch] of this.channels.entries()) {
      if (!keep.has(id)) {
        try {
          ch.inputGain.disconnect();
          ch.dryGain.disconnect();
          ch.wetGain.disconnect();
          ch.convolverA.disconnect();
          ch.convolverB.disconnect();
          ch.gainA.disconnect();
          ch.gainB.disconnect();
        } catch {
          // ignore disconnect errors
        }
        this.channels.delete(id);
      }
    }
    for (const id of stemIds) {
      this.ensureChannel(id);
    }
  }

  private crossfadeChannelRir(
    ch: DualConvolverChannel,
    rir: SynthesizedRir,
  ): void {
    if (!this.ctx) return;
    const targetRate = this.ctx.sampleRate;
    let leftData: Float32Array<ArrayBuffer>;
    let rightData: Float32Array<ArrayBuffer>;

    if (rir.sampleRate === targetRate) {
      leftData = new Float32Array(rir.left);
      rightData = new Float32Array(rir.right);
    } else {
      // Linearly resample RIR when pre-context sample rate differs from hardware AudioContext rate
      const ratio = rir.sampleRate / targetRate;
      const outLen = Math.max(1, Math.round(rir.lengthSamples / ratio));
      leftData = new Float32Array(outLen);
      rightData = new Float32Array(outLen);
      const maxIdx = Math.max(0, rir.lengthSamples - 1);
      for (let i = 0; i < outLen; i++) {
        const srcPos = i * ratio;
        const idx0 = Math.min(maxIdx, Math.floor(srcPos));
        const idx1 = Math.min(maxIdx, idx0 + 1);
        const frac = srcPos - idx0;
        const l0 = rir.left[idx0] ?? 0;
        const l1 = rir.left[idx1] ?? l0;
        const r0 = rir.right[idx0] ?? 0;
        const r1 = rir.right[idx1] ?? r0;
        leftData[i] = l0 + (l1 - l0) * frac;
        rightData[i] = r0 + (r1 - r0) * frac;
      }
    }

    const irBuffer = this.ctx.createBuffer(2, leftData.length, targetRate);
    irBuffer.copyToChannel(leftData, 0);
    irBuffer.copyToChannel(rightData, 1);

    const now = this.ctx.currentTime;
    const xfadeSec = 0.14;

    if (ch.activeSlot === 'A') {
      ch.convolverB.buffer = irBuffer;
      holdAndClearParam(ch.gainA.gain, now);
      holdAndClearParam(ch.gainB.gain, now);
      ch.gainA.gain.linearRampToValueAtTime(0, now + xfadeSec);
      ch.gainB.gain.linearRampToValueAtTime(1, now + xfadeSec);
      ch.activeSlot = 'B';
    } else {
      ch.convolverA.buffer = irBuffer;
      holdAndClearParam(ch.gainA.gain, now);
      holdAndClearParam(ch.gainB.gain, now);
      ch.gainB.gain.linearRampToValueAtTime(0, now + xfadeSec);
      ch.gainA.gain.linearRampToValueAtTime(1, now + xfadeSec);
      ch.activeSlot = 'A';
    }
  }

  getSampleRate(): number {
    return this.ctx?.sampleRate ?? 44100;
  }

  private abortActiveRecordingFetch(exceptTrackId?: string): void {
    if (
      this.activeFetchAbort &&
      this.activeFetchAbort.id !== exceptTrackId
    ) {
      const { id, controller } = this.activeFetchAbort;
      this.activeFetchAbort = null;
      this.inFlightRecordingLoads.delete(id);
      controller.abort();
    }
  }

  loadPublicDomainTrack(trackId: string): {
    readonly info: LoadedTrackInfo;
    readonly meta: SpatialTrackMeta;
  } {
    const ctx = this.ensureContext();
    this.loadGeneration += 1;
    this.abortActiveRecordingFetch();
    const synth = synthesizeSpatialTrackStems(trackId, ctx.sampleRate);

    const wasPlaying = this.isPlaying;
    this.stopSources();
    this.isTrueStereoMode = false;

    // Scale per-stem gain gently so multi-stem sums stay well below clipping
    const stemGain = 1 / Math.sqrt(Math.max(1, synth.stems.length));
    this.stemBuffers = synth.stems.map((s) => {
      const buf = ctx.createBuffer(1, s.pcm.length, synth.sampleRate);
      const scaled = new Float32Array(s.pcm.length);
      for (let i = 0; i < s.pcm.length; i++) {
        scaled[i] = s.pcm[i]! * stemGain;
      }
      buf.copyToChannel(scaled, 0);
      return { stemId: s.stemId, buffer: buf };
    });

    this.resetChannels(synth.stems.map((s) => s.stemId));
    this.applyMixAndVolume();
    this.durationSec = synth.meta.durationSec;
    this.pausedOffsetSec = 0;
    this.trackInfo = {
      id: synth.meta.id,
      name: synth.meta.title,
      composer: synth.meta.composer,
      durationSec: synth.meta.durationSec,
      isBuiltInDemo: true,
      isMultiStem: synth.stems.length > 1,
      stemCount: synth.stems.length,
    };

    if (this.pendingStemRirs) {
      this.applyStemRirs(this.pendingStemRirs);
    } else if (this.pendingSingleRir) {
      this.applyRir(this.pendingSingleRir);
    }

    if (wasPlaying) {
      this.play().catch(() => {});
    }
    return { info: this.trackInfo, meta: synth.meta };
  }

  /**
   * Unified loader for any built-in spatial track — runs synchronously for
   * multi-stem dry synth tracks and lazy-fetches/decodes full-length public
   * domain orchestral MP3 recordings (cached per session, zero initial load cost).
   */
  async loadSpatialTrack(trackId: string): Promise<LoadedTrackInfo> {
    const meta = getSpatialTrackById(trackId);
    if (!meta) {
      throw new Error(`Unknown public-domain spatial track "${trackId}".`);
    }

    if (meta.sourceKind !== 'public-domain-recording' || !meta.audioUrl) {
      return this.loadPublicDomainTrack(trackId).info;
    }

    const ctx = this.ensureContext();
    const myGen = ++this.loadGeneration;
    let decoded = this.decodedRecordingCache.get(meta.id);

    if (!decoded) {
      let pending = this.inFlightRecordingLoads.get(meta.id);
      if (!pending) {
        this.abortActiveRecordingFetch(meta.id);
        const controller =
          typeof AbortController !== 'undefined' ? new AbortController() : null;
        if (controller) {
          this.activeFetchAbort = { id: meta.id, controller };
        }

        const audioUrl = meta.audioUrl;
        const title = meta.title;
        pending = (async () => {
          const response = await fetch(
            audioUrl,
            controller ? { signal: controller.signal } : undefined,
          );
          if (!response.ok) {
            throw new Error(
              `Failed to load orchestral recording "${title}" (HTTP ${response.status}).`,
            );
          }
          if (this.disposed) {
            throw new Error('Track load cancelled because audio engine was disposed.');
          }
          const arrayBuffer = await response.arrayBuffer();
          if (this.disposed) {
            throw new Error('Track load cancelled because audio engine was disposed.');
          }
          try {
            return await ctx.decodeAudioData(arrayBuffer);
          } catch {
            throw new Error(
              `Unable to decode orchestral recording "${title}". Please try another track.`,
            );
          }
        })().finally(() => {
          if (this.inFlightRecordingLoads.get(meta.id) === pending) {
            this.inFlightRecordingLoads.delete(meta.id);
          }
          if (this.activeFetchAbort?.controller === controller) {
            this.activeFetchAbort = null;
          }
        });
        this.inFlightRecordingLoads.set(meta.id, pending);
      }

      decoded = await pending;
      if (this.disposed || myGen !== this.loadGeneration) {
        throw new Error('Track load superseded by a newer request.');
      }
      // Keep at most 1 decoded full-length symphony in RAM (~180-270 MB max)
      this.decodedRecordingCache.clear();
      this.decodedRecordingCache.set(meta.id, decoded);
    }

    const wasPlaying = this.isPlaying;
    this.stopSources();
    this.configureSingleBufferChannels(ctx, decoded);
    this.durationSec = decoded.duration;
    this.pausedOffsetSec = 0;
    this.trackInfo = {
      id: meta.id,
      name: meta.title,
      composer: meta.composer,
      durationSec: decoded.duration,
      isBuiltInDemo: true,
      isMultiStem: false,
      stemCount: 1,
    };

    if (this.isTrueStereoMode && this.pendingStemRirs) {
      this.applyStemRirs(this.pendingStemRirs);
    } else if (this.pendingSingleRir) {
      this.applyRir(this.pendingSingleRir);
    }

    if (wasPlaying) {
      this.play().catch(() => {});
    }
    return this.trackInfo;
  }

  private configureSingleBufferChannels(
    ctx: AudioContext,
    buffer: AudioBuffer,
  ): void {
    const canTrueStereo =
      buffer.numberOfChannels >= 2 &&
      typeof ctx.createChannelSplitter === 'function';
    this.isTrueStereoMode = canTrueStereo;
    this.stemBuffers = [{ stemId: 'main', buffer }];
    if (canTrueStereo) {
      this.resetChannels(['stereo-l', 'stereo-r']);
      const chL = this.channels.get('stereo-l');
      const chR = this.channels.get('stereo-r');
      // Equal-power -3 dB per stereo branch so L+R true-stereo sum matches unity loudness
      if (chL) chL.inputGain.gain.value = Math.SQRT1_2;
      if (chR) chR.inputGain.gain.value = Math.SQRT1_2;
    } else {
      this.resetChannels(['main']);
      const chMain = this.channels.get('main');
      if (chMain) chMain.inputGain.gain.value = 1.0;
    }
    this.applyMixAndVolume();
  }

  loadBuiltInDemoTrack(): LoadedTrackInfo {
    const ctx = this.ensureContext();
    this.loadGeneration += 1;
    this.abortActiveRecordingFetch();
    const sample = generateDryConcertSample(ctx.sampleRate, 10);
    const buffer = ctx.createBuffer(2, sample.left.length, sample.sampleRate);
    buffer.copyToChannel(new Float32Array(sample.left), 0);
    buffer.copyToChannel(new Float32Array(sample.right), 1);

    const wasPlaying = this.isPlaying;
    this.stopSources();
    this.configureSingleBufferChannels(ctx, buffer);
    this.durationSec = buffer.duration;
    this.pausedOffsetSec = 0;
    this.trackInfo = {
      id: 'anechoic-demo',
      name: 'Anechoic Chamber & Percussion Preview (Dry)',
      durationSec: buffer.duration,
      isBuiltInDemo: true,
      isMultiStem: false,
      stemCount: 1,
    };

    if (this.isTrueStereoMode && this.pendingStemRirs) {
      this.applyStemRirs(this.pendingStemRirs);
    } else if (this.pendingSingleRir) {
      this.applyRir(this.pendingSingleRir);
    }

    if (wasPlaying) {
      this.play().catch(() => {});
    }
    return this.trackInfo;
  }

  async loadUploadedFile(file: File): Promise<LoadedTrackInfo> {
    if (!file || file.size === 0) {
      throw new Error('Selected audio file is empty.');
    }
    const ctx = this.ensureContext();
    const myGen = ++this.loadGeneration;
    this.abortActiveRecordingFetch();
    const arrayBuffer = await file.arrayBuffer();
    if (this.disposed || myGen !== this.loadGeneration) {
      throw new Error('Track load superseded by a newer request.');
    }

    let decoded: AudioBuffer;
    try {
      decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    } catch {
      throw new Error(
        `Could not decode "${file.name}". Please upload a valid MP3, WAV, FLAC, OGG, or M4A audio file.`,
      );
    }

    if (this.disposed || myGen !== this.loadGeneration) {
      throw new Error('Track load superseded by a newer request.');
    }

    const wasPlaying = this.isPlaying;
    this.stopSources();
    this.decodedRecordingCache.clear();
    this.configureSingleBufferChannels(ctx, decoded);
    this.durationSec = decoded.duration;
    this.pausedOffsetSec = 0;
    this.trackInfo = {
      id: `upload:${file.name}`,
      name: file.name,
      durationSec: decoded.duration,
      isBuiltInDemo: false,
      isMultiStem: false,
      stemCount: 1,
    };

    if (this.isTrueStereoMode && this.pendingStemRirs) {
      this.applyStemRirs(this.pendingStemRirs);
    } else if (this.pendingSingleRir) {
      this.applyRir(this.pendingSingleRir);
    }

    if (wasPlaying) {
      this.play().catch(() => {});
    }
    return this.trackInfo;
  }

  /** Applies one venue RIR across all active channels (explicit single-RIR override). */
  applyRir(rir: SynthesizedRir): void {
    if (this.disposed) return;
    this.pendingSingleRir = rir;
    if (!this.ctx || this.channels.size === 0) return;
    for (const ch of this.channels.values()) {
      this.crossfadeChannelRir(ch, rir);
    }
  }

  /**
   * Stores the venue's neutral-yaw seat RIR as a fallback without stomping active
   * True-Stereo 2×2 (`stereo-l`/`stereo-r`) or multi-stem channels owned by `applyStemRirs`.
   * Only crossfades a single mono `'main'` channel when no stem RIR owns it.
   */
  setFallbackRir(rir: SynthesizedRir): void {
    if (this.disposed) return;
    this.pendingSingleRir = rir;
    if (!this.ctx || this.isTrueStereoMode) return;
    const mainCh = this.channels.get('main');
    if (mainCh && !this.pendingStemRirs?.['main']) {
      this.crossfadeChannelRir(mainCh, rir);
    }
  }

  /** Applies distinct per-instrument or True-Stereo 2×2 ray-traced binaural RIRs to active channels. */
  applyStemRirs(stemRirs: Readonly<Record<string, SynthesizedRir>>): void {
    if (this.disposed) return;
    this.pendingStemRirs = stemRirs;
    if (!this.ctx || this.channels.size === 0) return;
    for (const [stemId, ch] of this.channels.entries()) {
      // For mono uploads ('main' channel without a dedicated 'main' stem), prefer a
      // head-yaw-tracked stereo branch RIR over the un-rotated fallback seat RIR.
      const rir =
        stemRirs[stemId] ??
        (stemId === 'main' ? stemRirs['stereo-l'] : undefined) ??
        this.pendingSingleRir;
      if (rir) {
        this.crossfadeChannelRir(ch, rir);
      }
    }
  }

  async play(): Promise<void> {
    const ctx = this.ensureContext();
    const myPlayGen = ++this.playGeneration;

    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (this.disposed || myPlayGen !== this.playGeneration) return;

    if (this.stemBuffers.length === 0) {
      this.loadPublicDomainTrack('pachelbel-canon');
    }
    if (this.stemBuffers.length === 0) return;

    this.stopSources();
    const dur = Math.max(0.01, this.durationSec);
    const offset = positiveModulo(this.pausedOffsetSec, dur);
    const startWhen = ctx.currentTime + 0.015;

    const spawned: AudioBufferSourceNode[] = [];
    const splitters: ChannelSplitterNode[] = [];

    if (this.isTrueStereoMode && this.stemBuffers.length === 1) {
      // Zero-copy True-Stereo 2×2 Matrix routing:
      // Left channel -> Stage-Left / PA-Left binaural RIR [h_LL, h_LR]
      // Right channel -> Stage-Right / PA-Right binaural RIR [h_RL, h_RR]
      // Dedicated bypassDryGain preserves bit-exact stereo when Dry/Bypass is active.
      const item = this.stemBuffers[0]!;
      const chL = this.ensureChannel('stereo-l');
      const chR = this.ensureChannel('stereo-r');
      const src = ctx.createBufferSource();
      src.buffer = item.buffer;
      src.loop = true;

      const splitter = ctx.createChannelSplitter(2);
      src.connect(splitter);
      splitter.connect(chL.inputGain, 0);
      splitter.connect(chR.inputGain, 1);
      if (this.bypassDryGain) {
        src.connect(this.bypassDryGain);
      }

      src.start(startWhen, positiveModulo(offset, Math.max(0.01, item.buffer.duration)));
      spawned.push(src);
      splitters.push(splitter);
    } else {
      for (const item of this.stemBuffers) {
        const ch = this.ensureChannel(item.stemId);
        const src = ctx.createBufferSource();
        src.buffer = item.buffer;
        src.loop = true;
        src.connect(ch.inputGain);
        src.start(startWhen, positiveModulo(offset, Math.max(0.01, item.buffer.duration)));
        spawned.push(src);
      }
    }

    this.activeSources = spawned;
    this.activeSplitters = splitters;
    this.startWhenCtxSec = startWhen;
    this.startOffsetSec = offset;
    this.isPlaying = true;
  }

  pause(): void {
    this.playGeneration += 1;
    if (!this.isPlaying || !this.ctx) return;
    const dur = Math.max(0.01, this.durationSec);
    const elapsed = Math.max(0, this.ctx.currentTime - this.startWhenCtxSec);
    this.pausedOffsetSec = positiveModulo(this.startOffsetSec + elapsed, dur);
    this.stopSources();
    this.isPlaying = false;
  }

  seek(timeSec: number): void {
    if (!Number.isFinite(timeSec) || this.durationSec <= 0) return;
    this.pausedOffsetSec = Math.max(0, Math.min(this.durationSec, timeSec));
    if (this.isPlaying) {
      this.play().catch(() => {});
    }
  }

  setBypassHall(bypass: boolean): void {
    this.bypassHall = Boolean(bypass);
    this.applyMixAndVolume();
  }

  setVolume(vol: number): void {
    if (!Number.isFinite(vol)) return;
    this.volume = Math.max(0, Math.min(1, vol));
    this.applyMixAndVolume();
  }

  setWetMix(mix: number): void {
    if (!Number.isFinite(mix)) return;
    this.wetMix = Math.max(0, Math.min(1, mix));
    this.applyMixAndVolume();
  }

  /**
   * Shifts stereo soundstage as the user turns their head in POV under the
   * right-handed CCW +Y convention: turning head left (+delta) moves a frontal
   * soundstage toward the right ear (+pan).
   */
  setHeadYawOffsetRad(deltaYawRad: number): void {
    if (!Number.isFinite(deltaYawRad) || !this.headPanner || !this.ctx) return;
    const pan = Math.max(-0.85, Math.min(0.85, Math.sin(deltaYawRad) * 0.85));
    this.headPanner.pan.setTargetAtTime(pan, this.ctx.currentTime, 0.04);
  }

  readSpectrumBars(target: Uint8Array<ArrayBuffer>): boolean {
    if (!this.analyser || !this.isPlaying) {
      target.fill(0);
      return false;
    }
    this.analyser.getByteFrequencyData(target);
    return true;
  }

  getState(): AudioPlaybackState {
    let currentTimeSec = this.pausedOffsetSec;
    if (this.isPlaying && this.ctx && this.durationSec > 0) {
      const elapsed = Math.max(0, this.ctx.currentTime - this.startWhenCtxSec);
      currentTimeSec = positiveModulo(
        this.startOffsetSec + elapsed,
        this.durationSec,
      );
    }
    return {
      isPlaying: this.isPlaying,
      currentTimeSec,
      durationSec: this.durationSec,
      track: this.trackInfo,
      bypassHall: this.bypassHall,
      volume: this.volume,
      wetMix: this.wetMix,
    };
  }

  private applyChannelMix(ch: DualConvolverChannel): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    // In True-Stereo mode, dry stereo bypass routes through dedicated bypassDryGain
    // so stereo imaging is never collapsed to mono through split channels.
    const dryTarget = this.isTrueStereoMode
      ? 0.0
      : this.bypassHall
        ? 1.0
        : 1.0 - this.wetMix;
    const wetTarget = this.bypassHall ? 0.0 : this.wetMix;
    ch.dryGain.gain.setTargetAtTime(dryTarget, now, 0.03);
    ch.wetGain.gain.setTargetAtTime(wetTarget, now, 0.03);
  }

  private applyMixAndVolume(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    for (const ch of this.channels.values()) {
      this.applyChannelMix(ch);
    }
    if (this.bypassDryGain) {
      const stereoDryTarget = this.isTrueStereoMode
        ? this.bypassHall
          ? 1.0
          : 1.0 - this.wetMix
        : 0.0;
      this.bypassDryGain.gain.setTargetAtTime(stereoDryTarget, now, 0.03);
    }
    this.masterGain.gain.setTargetAtTime(this.volume, now, 0.03);
  }

  private stopSources(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // ignore if already stopped
      }
    }
    this.activeSources = [];
    for (const splitter of this.activeSplitters) {
      try {
        splitter.disconnect();
      } catch {
        // ignore if already disconnected
      }
    }
    this.activeSplitters = [];
  }

  dispose(): void {
    this.disposed = true;
    this.loadGeneration += 1;
    this.playGeneration += 1;
    this.stopSources();
    this.isPlaying = false;
    this.isTrueStereoMode = false;
    this.stemBuffers = [];
    this.abortActiveRecordingFetch();
    this.inFlightRecordingLoads.clear();
    this.decodedRecordingCache.clear();
    this.channels.clear();
    this.pendingSingleRir = null;
    this.pendingStemRirs = null;
    this.bypassDryGain = null;
    this.headPanner = null;
    this.masterGain = null;
    this.analyser = null;
    if (this.ctx) {
      const toClose = this.ctx;
      this.ctx = null;
      void toClose.close();
    }
  }
}
