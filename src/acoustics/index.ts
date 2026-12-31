export { AcousticSimulationClient } from './acousticClient';
export {
  buildAcousticProxyMesh,
  intersectRayMesh,
  pointInTriangle,
  type RayHit,
} from './proxyGeometry';
export {
  computeSeatedListenerYaw,
  computeVenueAcousticHeatmap,
  simulateSeatAcoustics,
  type SimulateSeatOptions,
} from './rayTracer';
export {
  estimateSimPerEarEnergy,
  synthesizeBinauralRir,
  type SynthesizeRirOptions,
} from './rirSynthesizer';
export {
  OCTAVE_BANDS_HZ,
  SPEED_OF_SOUND_MPS,
  type AcousticArrival,
  type AcousticProxyMesh,
  type AcousticRayPath,
  type AcousticRuntimeConfig,
  type AcousticSurfaceRole,
  type AcousticTriangle,
  type EnergyDecayPoint,
  type SeatAcousticAnalysis,
  type SeatHeatmapScore,
  type SeatSimulationResult,
  type SlapBackRisk,
  type SynthesizedRir,
  type VenueAcousticHeatmap,
} from './types';
