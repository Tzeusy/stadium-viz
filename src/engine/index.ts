export { AcousticRayOverlay } from './AcousticRayOverlay';
export { CameraRig } from './CameraRig';
export type { CameraRigEvents } from './CameraRig';
export {
  buildSymphonicOrchestraBeacons,
  colorWithAlpha,
  inferStageInstrumentKind,
  OrchestraSpriteAtlas,
} from './OrchestraStageSprites';
export { ProceduralMaterialLibrary } from './ProceduralMaterials';
export type {
  ProceduralTexturePair,
  VenueMaterialSet,
} from './ProceduralMaterials';
export { RendererPipeline } from './RendererPipeline';
export {
  computeAudienceLayout,
  computeFloorRiserLayout,
  VenueSceneBuilder,
  type AisleLedPlacement,
  type AudienceMemberPlacement,
  type FloorRiserSegment,
} from './VenueSceneBuilder';
export { VenueViewportEngine } from './VenueViewportEngine';
export {
  DEFAULT_GRAPHICS_SETTINGS,
  type AcousticHeatmapMetric,
  type AcousticVisualState,
  type CameraMode,
  type CrowdMode,
  type GraphicsQuality,
  type GraphicsSettings,
  type RendererBackendKind,
  type RendererTelemetry,
  type SeatColorMode,
  type StageInstrumentKind,
  type StageSoundSourceBeacon,
  type ViewportCallbacks,
  type ViewportEngineContract,
} from './types';
