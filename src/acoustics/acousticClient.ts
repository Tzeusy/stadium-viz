import { buildSeatIndex, getVenueById } from '../venues/registry';
import type { SoundSourceSpec } from '../venues/types';
import { buildAcousticProxyMesh } from './proxyGeometry';
import { computeVenueAcousticHeatmap, simulateSeatAcoustics } from './rayTracer';
import {
  synthesizeBinauralRir,
  synthesizeMultiStemRirs,
} from './rirSynthesizer';
import type {
  AcousticWorkerRequest,
  AcousticWorkerResponse,
} from './acoustics.worker';
import type {
  AcousticRuntimeConfig,
  SynthesizedRir,
  VenueAcousticHeatmap,
} from './types';

interface PendingTask {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

export interface WorkerFactory {
  (): Worker;
}

/**
 * Off-main-thread client for acoustic simulation. Runs inside a dedicated module
 * Web Worker in browsers and falls back cleanly to synchronous execution when
 * Web Workers are unavailable (e.g., Node/Vitest environments).
 */
export class AcousticSimulationClient {
  private worker: Worker | null = null;
  private disposed = false;
  private nextRequestId = 1;
  private readonly pending = new Map<number, PendingTask>();

  constructor(
    enableWorker = typeof Worker !== 'undefined',
    workerFactory?: WorkerFactory,
  ) {
    if (enableWorker) {
      try {
        this.worker = workerFactory
          ? workerFactory()
          : new Worker(new URL('./acoustics.worker.ts', import.meta.url), {
              type: 'module',
            });
        this.worker.onmessage = (e: MessageEvent<AcousticWorkerResponse>) => {
          this.handleMessage(e.data);
        };
        this.worker.onerror = (e: ErrorEvent) => {
          this.failAndDetachWorker(
            new Error(e.message || 'Acoustic Web Worker failed.'),
          );
        };
        this.worker.onmessageerror = () => {
          this.failAndDetachWorker(
            new Error('Acoustic Web Worker message deserialization failed.'),
          );
        };
      } catch {
        this.worker = null;
      }
    }
  }

  private failAndDetachWorker(err: Error): void {
    const dead = this.worker;
    this.worker = null;
    if (dead) {
      try {
        dead.terminate();
      } catch {
        // ignore termination error on dead worker
      }
    }
    for (const task of this.pending.values()) {
      task.reject(err);
    }
    this.pending.clear();
  }

  private handleMessage(msg: AcousticWorkerResponse): void {
    const task = this.pending.get(msg.requestId);
    if (!task) return;
    this.pending.delete(msg.requestId);

    if (msg.type === 'error') {
      task.reject(new Error(msg.message));
    } else if (msg.type === 'seat-result') {
      task.resolve(msg.rir);
    } else if (msg.type === 'stems-result') {
      task.resolve(msg.stemRirs);
    } else if (msg.type === 'heatmap-result') {
      task.resolve(msg.heatmap);
    }
  }

  private assertActive(): void {
    if (this.disposed) {
      throw new Error('AcousticSimulationClient has been disposed.');
    }
  }

  private postWorkerRequest<T>(
    buildReq: (requestId: number) => AcousticWorkerRequest,
  ): Promise<T> {
    const requestId = this.nextRequestId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(requestId, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      try {
        this.worker!.postMessage(buildReq(requestId));
      } catch (err) {
        this.pending.delete(requestId);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async simulateSeat(params: {
    venueId: string;
    seatId: string;
    config: AcousticRuntimeConfig;
    sampleRate?: number;
    seed?: number;
    rayCount?: number;
    listenerYawRad?: number;
    tailGainScale?: number;
    customSources?: readonly SoundSourceSpec[];
  }): Promise<SynthesizedRir> {
    this.assertActive();
    const sampleRate = params.sampleRate ?? 44100;
    const seed = params.seed ?? 1337;
    const rayCount = params.rayCount ?? 360;

    if (!this.worker) {
      const venue = getVenueById(params.venueId);
      if (!venue) {
        throw new Error(`Unknown venue "${params.venueId}".`);
      }
      const seat = buildSeatIndex(venue).get(params.seatId);
      if (!seat) {
        throw new Error(`Unknown seat "${params.seatId}".`);
      }
      const sim = simulateSeatAcoustics(venue, seat, params.config, {
        seed,
        rayCount,
        listenerYawRad: params.listenerYawRad,
        customSources: params.customSources,
      });
      return synthesizeBinauralRir(sim, {
        sampleRate,
        seed,
        tailGainScale: params.tailGainScale,
      });
    }

    return this.postWorkerRequest<SynthesizedRir>((requestId) => ({
      type: 'simulate-seat',
      requestId,
      venueId: params.venueId,
      seatId: params.seatId,
      config: params.config,
      sampleRate,
      seed,
      rayCount,
      listenerYawRad: params.listenerYawRad,
      tailGainScale: params.tailGainScale,
      customSources: params.customSources,
    }));
  }

  async simulateStems(params: {
    venueId: string;
    seatId: string;
    config: AcousticRuntimeConfig;
    stems: ReadonlyArray<{
      readonly stemId: string;
      readonly source: SoundSourceSpec;
    }>;
    sampleRate?: number;
    seed?: number;
    rayCount?: number;
    listenerYawRad?: number;
    tailGainScale?: number;
  }): Promise<Readonly<Record<string, SynthesizedRir>>> {
    this.assertActive();
    const sampleRate = params.sampleRate ?? 44100;
    const seed = params.seed ?? 1337;
    const rayCount = params.rayCount ?? 160;
    const tailGainScale = params.tailGainScale ?? 1.0;

    if (!this.worker) {
      const venue = getVenueById(params.venueId);
      if (!venue) {
        throw new Error(`Unknown venue "${params.venueId}".`);
      }
      const seat = buildSeatIndex(venue).get(params.seatId);
      if (!seat) {
        throw new Error(`Unknown seat "${params.seatId}".`);
      }
      const proxyMesh = buildAcousticProxyMesh(venue, params.config);
      const sims = params.stems.map((stem, idx) => {
        const stemSeed = (seed + idx * 7919) >>> 0;
        const sim = simulateSeatAcoustics(venue, seat, params.config, {
          seed: stemSeed,
          rayCount,
          listenerYawRad: params.listenerYawRad,
          proxyMesh,
          customSources: [stem.source],
        });
        return { stemId: stem.stemId, stemSeed, sim };
      });

      return synthesizeMultiStemRirs(sims, {
        sampleRate,
        tailGainScale,
      });
    }

    return this.postWorkerRequest<Readonly<Record<string, SynthesizedRir>>>(
      (requestId) => ({
        type: 'simulate-stems',
        requestId,
        venueId: params.venueId,
        seatId: params.seatId,
        config: params.config,
        sampleRate,
        seed,
        rayCount,
        listenerYawRad: params.listenerYawRad,
        tailGainScale,
        stems: params.stems,
      }),
    );
  }

  async computeHeatmap(params: {
    venueId: string;
    config: AcousticRuntimeConfig;
  }): Promise<VenueAcousticHeatmap> {
    this.assertActive();
    if (!this.worker) {
      const venue = getVenueById(params.venueId);
      if (!venue) {
        throw new Error(`Unknown venue "${params.venueId}".`);
      }
      return computeVenueAcousticHeatmap(venue, params.config);
    }

    return this.postWorkerRequest<VenueAcousticHeatmap>((requestId) => ({
      type: 'compute-heatmap',
      requestId,
      venueId: params.venueId,
      config: params.config,
    }));
  }

  dispose(): void {
    this.disposed = true;
    this.failAndDetachWorker(new Error('AcousticSimulationClient disposed.'));
  }
}
