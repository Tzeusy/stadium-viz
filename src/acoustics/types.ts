import type {
  BandValues,
  SoundSourceMode,
  Vec3,
} from '../venues/types';

export const OCTAVE_BANDS_HZ = [125, 250, 500, 1000, 2000, 4000] as const;
export const SPEED_OF_SOUND_MPS = 343.0;

export type AcousticSurfaceRole =
  | 'stage'
  | 'walls'
  | 'ceiling'
  | 'floor'
  | 'balcony'
  | 'canopy'
  | 'reverbChamber'
  | 'banner';

export interface AcousticTriangle {
  readonly v0: Vec3;
  readonly v1: Vec3;
  readonly v2: Vec3;
  readonly normal: Vec3;
  readonly centroid: Vec3;
  readonly areaM2: number;
  readonly role: AcousticSurfaceRole;
  readonly planeKey: string;
  /** Optional Eyring surface-area weight (defaults to 1.0; 0 for enclosed under-stage floor). */
  readonly eyringWeight?: number;
}

export interface AcousticProxyMesh {
  readonly venueId: string;
  readonly triangles: readonly AcousticTriangle[];
  readonly totalSurfaceAreaM2: number;
  /** Physically de-duplicated surface area used for Eyring-Sabine reverberation calculations. */
  readonly eyringSurfaceAreaM2?: number;
  readonly roleSurfaceAreasM2: Readonly<Record<AcousticSurfaceRole, number>>;
}

export interface AcousticRuntimeConfig {
  readonly canopyHeightM: number | null;
  readonly chamberDoorOpenness: number; // 0..1
  readonly bannerAbsorption: number; // 0..1
  readonly roofOpenRatio: number; // 0 (closed) .. 1 (open sky)
  readonly soundSourceMode: SoundSourceMode;
}

export interface AcousticArrival {
  readonly delayMs: number;
  readonly bands: BandValues; // linear energy per octave band
  readonly azimuthRad: number; // 0 = front, +PI/2 = right ear, -PI/2 = left ear
  readonly elevationRad: number;
  readonly order: number;
  readonly isDirect: boolean;
  readonly isSpecularImage?: boolean;
  readonly sourceId: string;
  readonly surfaceRoles: readonly AcousticSurfaceRole[];
  readonly points: readonly Vec3[];
}

export interface AcousticRayPath {
  readonly points: readonly Vec3[];
  readonly delayMs: number;
  readonly energy: number;
  readonly order: number;
  readonly surfaceRoles: readonly AcousticSurfaceRole[];
  readonly sourceId: string;
  readonly azimuthRad: number;
  readonly elevationRad: number;
  readonly isDirect: boolean;
}

export interface EnergyDecayPoint {
  readonly timeMs: number;
  readonly db: number;
}

export type SlapBackRisk = 'low' | 'moderate' | 'high';

export interface SeatAcousticAnalysis {
  readonly seatId: string;
  readonly venueId: string;
  readonly directArrivalMs: number;
  readonly directGain: number;
  readonly directSoundOccluded: boolean;
  readonly overheadVisibility: number; // 0..1 fraction of open sky/ceiling visible
  readonly rt60ByBandSec: BandValues;
  readonly rt60MidSec: number;
  readonly edtSec: number;
  readonly c80Db: number;
  readonly d50Pct: number;
  readonly drrDb: number;
  readonly itdgMs: number;
  readonly lf80: number;
  readonly bassRatio: number;
  readonly frequencyResponseDb: BandValues;
  readonly energyDecayCurveDb: readonly EnergyDecayPoint[];
  readonly slapBackRisk: SlapBackRisk;
  readonly overallScore: number;
  readonly characterSummary: string;
  readonly visualRays: readonly AcousticRayPath[];
  readonly stats: {
    readonly tracedRays: number;
    readonly proxyTriangles: number;
    readonly arrivalCount: number;
  };
}

export interface SeatSimulationResult {
  readonly seatId: string;
  readonly venueId: string;
  readonly config: AcousticRuntimeConfig;
  readonly arrivals: readonly AcousticArrival[];
  readonly analysis: SeatAcousticAnalysis;
  readonly tailStartMs: number;
  readonly tailBandEnergy: BandValues;
  /** ISO 3382-1 10 m free-field reference energy (totalSourceWeight / (4*PI*100)) for physical G-strength scaling. */
  readonly referenceEnergy10m?: number;
}

export interface SynthesizedRir {
  readonly seatId: string;
  readonly venueId: string;
  readonly sampleRate: number;
  readonly lengthSamples: number;
  readonly left: Float32Array;
  readonly right: Float32Array;
  readonly analysis: SeatAcousticAnalysis;
}

export interface SeatHeatmapScore {
  readonly seatId: string;
  readonly c80Db: number;
  readonly drrDb: number;
  readonly rt60MidSec: number;
  readonly warmth: number;
  readonly overallScore: number;
}

export interface VenueAcousticHeatmap {
  readonly venueId: string;
  readonly seats: Readonly<Record<string, SeatHeatmapScore>>;
  readonly minScore: number;
  readonly maxScore: number;
}
