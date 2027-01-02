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
  AUDIENCE_BASE_CROWN_HEIGHT_M,
  AUDITORIUM_SEAT_PAN_HEIGHT_M,
  CROWD_CROWN_JITTER_HALF_SPAN_M,
  DEFAULT_CROWD_HEIGHT_CM,
  DEFAULT_SEATED_CROWN_HEIGHT_M,
  DEFAULT_SEATED_EYE_HEIGHT_M,
  DEFAULT_SIGHTLINE_HEIGHTS,
  DEFAULT_VIEWER_HEIGHT_CM,
  MAX_PERSON_HEIGHT_CM,
  MIN_PERSON_HEIGHT_CM,
  SEATED_CROWN_STATURE_RATIO,
  SEATED_EYE_STATURE_RATIO,
  clampPersonHeightCm,
  computeAudienceMemberDimensions,
  computeSeatedCrownHeightM,
  computeSeatedEyeHeightM,
  computeViewerEyeOffsetDeltaM,
  parseHeightQueryParam,
  type AudienceMemberDimensions,
  type SightlineHeightSettings,
} from './sightlineHeights';
export {
  computeAudienceLayout,
  computeFloorRiserLayout,
  VenueSceneBuilder,
  type AisleLedPlacement,
  type AudienceMemberPlacement,
  type FloorRiserSegment,
} from './VenueSceneBuilder';
export {
  HEATMAP_COLOR_STOPS,
  HEATMAP_CSS_GRADIENT,
  normalizeHeatmapMetric,
  sampleHeatmapCss,
  sampleHeatmapRgb,
  type HeatmapColorStop,
} from './heatmapColors';
export { VenueViewportEngine } from './VenueViewportEngine';
export {
  DEFAULT_GRAPHICS_SETTINGS,
  DEFAULT_SEAT_COLOR_MODE,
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
