/// <reference lib="webworker" />
import { buildSeatIndex, getVenueById } from '../venues/registry';
import type { SoundSourceSpec, VenueDefinition } from '../venues/types';
import { buildAcousticProxyMesh } from './proxyGeometry';
import { computeVenueAcousticHeatmap, simulateSeatAcoustics } from './rayTracer';
import {
  synthesizeBinauralRir,
  synthesizeMultiStemRirs,
} from './rirSynthesizer';
import type {
  AcousticProxyMesh,
  AcousticRuntimeConfig,
  SynthesizedRir,
  VenueAcousticHeatmap,
} from './types';

export type AcousticWorkerRequest =
  | {
      readonly type: 'simulate-seat';
      readonly requestId: number;
      readonly venueId: string;
      readonly seatId: string;
      readonly config: AcousticRuntimeConfig;
      readonly sampleRate: number;
      readonly seed: number;
      readonly rayCount: number;
      readonly listenerYawRad?: number;
      readonly tailGainScale?: number;
      readonly customSources?: readonly SoundSourceSpec[];
    }
  | {
      readonly type: 'simulate-stems';
      readonly requestId: number;
      readonly venueId: string;
      readonly seatId: string;
      readonly config: AcousticRuntimeConfig;
      readonly sampleRate: number;
      readonly seed: number;
      readonly rayCount: number;
      readonly listenerYawRad?: number;
      readonly tailGainScale?: number;
      readonly stems: ReadonlyArray<{
        readonly stemId: string;
        readonly source: SoundSourceSpec;
      }>;
    }
  | {
      readonly type: 'compute-heatmap';
      readonly requestId: number;
      readonly venueId: string;
      readonly config: AcousticRuntimeConfig;
    };

export type AcousticWorkerResponse =
  | {
      readonly type: 'seat-result';
      readonly requestId: number;
      readonly rir: SynthesizedRir;
    }
  | {
      readonly type: 'stems-result';
      readonly requestId: number;
      readonly stemRirs: Readonly<Record<string, SynthesizedRir>>;
    }
  | {
      readonly type: 'heatmap-result';
      readonly requestId: number;
      readonly heatmap: VenueAcousticHeatmap;
    }
  | {
      readonly type: 'error';
      readonly requestId: number;
      readonly message: string;
    };

let cachedVenueId: string | null = null;
let cachedVenue: VenueDefinition | null = null;
let cachedSeatIndex: ReadonlyMap<string, VenueDefinition['seats'][number]> | null =
  null;
let cachedMeshKey: string | null = null;
let cachedMesh: AcousticProxyMesh | null = null;

function resolveVenue(venueId: string): {
  venue: VenueDefinition;
  seatIndex: ReadonlyMap<string, VenueDefinition['seats'][number]>;
} {
  if (cachedVenueId === venueId && cachedVenue && cachedSeatIndex) {
    return { venue: cachedVenue, seatIndex: cachedSeatIndex };
  }
  const venue = getVenueById(venueId);
  if (!venue) {
    throw new Error(`Acoustic worker cannot resolve unknown venue "${venueId}".`);
  }
  cachedVenueId = venueId;
  cachedVenue = venue;
  cachedSeatIndex = buildSeatIndex(venue);
  cachedMeshKey = null;
  cachedMesh = null;
  return { venue, seatIndex: cachedSeatIndex };
}

function resolveMesh(
  venue: VenueDefinition,
  config: AcousticRuntimeConfig,
): AcousticProxyMesh {
  const key = `${venue.id}:${String(config.canopyHeightM)}:${config.roofOpenRatio}`;
  if (cachedMeshKey === key && cachedMesh) return cachedMesh;
  cachedMeshKey = key;
  cachedMesh = buildAcousticProxyMesh(venue, config);
  return cachedMesh;
}

self.onmessage = (event: MessageEvent<AcousticWorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'simulate-seat') {
      const { venue, seatIndex } = resolveVenue(msg.venueId);
      const seat = seatIndex.get(msg.seatId);
      if (!seat) {
        throw new Error(
          `Seat "${msg.seatId}" not found in venue "${msg.venueId}".`,
        );
      }
      const proxyMesh = resolveMesh(venue, msg.config);
      const sim = simulateSeatAcoustics(venue, seat, msg.config, {
        seed: msg.seed,
        rayCount: msg.rayCount,
        listenerYawRad: msg.listenerYawRad,
        proxyMesh,
        customSources: msg.customSources,
      });
      const rir = synthesizeBinauralRir(sim, {
        sampleRate: msg.sampleRate,
        seed: msg.seed,
        tailGainScale: msg.tailGainScale,
      });
      const response: AcousticWorkerResponse = {
        type: 'seat-result',
        requestId: msg.requestId,
        rir,
      };
      self.postMessage(response, [rir.left.buffer, rir.right.buffer]);
      return;
    }

    if (msg.type === 'simulate-stems') {
      const { venue, seatIndex } = resolveVenue(msg.venueId);
      const seat = seatIndex.get(msg.seatId);
      if (!seat) {
        throw new Error(
          `Seat "${msg.seatId}" not found in venue "${msg.venueId}".`,
        );
      }
      const proxyMesh = resolveMesh(venue, msg.config);
      const sims = msg.stems.map((stem, idx) => {
        const stemSeed = (msg.seed + idx * 7919) >>> 0;
        const sim = simulateSeatAcoustics(venue, seat, msg.config, {
          seed: stemSeed,
          rayCount: msg.rayCount,
          listenerYawRad: msg.listenerYawRad,
          proxyMesh,
          customSources: [stem.source],
        });
        return { stemId: stem.stemId, stemSeed, sim };
      });

      const stemRirs = synthesizeMultiStemRirs(sims, {
        sampleRate: msg.sampleRate,
        tailGainScale: msg.tailGainScale ?? 1.0,
      });
      const transfers: ArrayBuffer[] = [];
      for (const rir of Object.values(stemRirs)) {
        transfers.push(
          rir.left.buffer as ArrayBuffer,
          rir.right.buffer as ArrayBuffer,
        );
      }
      const response: AcousticWorkerResponse = {
        type: 'stems-result',
        requestId: msg.requestId,
        stemRirs,
      };
      self.postMessage(response, transfers);
      return;
    }

    if (msg.type === 'compute-heatmap') {
      const { venue } = resolveVenue(msg.venueId);
      const heatmap = computeVenueAcousticHeatmap(venue, msg.config);
      const response: AcousticWorkerResponse = {
        type: 'heatmap-result',
        requestId: msg.requestId,
        heatmap,
      };
      self.postMessage(response);
    }
  } catch (err) {
    const response: AcousticWorkerResponse = {
      type: 'error',
      requestId: msg.requestId,
      message: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(response);
  }
};
