import type {
  AcousticRayPath,
  SeatHeatmapScore,
  VenueAcousticHeatmap,
} from '../acoustics/types';
import type { LiveEventSeatMap } from '../adapters/ticketing/types';
import type {
  SoundSourceMode,
  Vec3,
  VenueDefinition,
} from '../venues/types';
import type { SightlineHeightSettings } from './sightlineHeights';

export type GraphicsQuality = 'low' | 'medium' | 'high' | 'ultra';

export type CameraMode = 'overview' | 'seat-pov';

export type SeatColorMode =
  | 'architectural'
  | 'availability'
  | 'acoustic-heatmap';

export const DEFAULT_SEAT_COLOR_MODE: SeatColorMode = 'acoustic-heatmap';

export type CrowdMode = 'full' | 'tickets' | 'empty';

export type AcousticHeatmapMetric = keyof Omit<SeatHeatmapScore, 'seatId'>;

export type RendererBackendKind = 'webgpu' | 'webgl2';

export interface GraphicsSettings {
  readonly quality: GraphicsQuality;
  readonly enableAO: boolean;
  readonly enableMotionBlur: boolean;
  readonly enableBloom: boolean;
  readonly enableVolumetrics: boolean;
  readonly reducedMotion: boolean;
}

export const DEFAULT_GRAPHICS_SETTINGS: GraphicsSettings = Object.freeze({
  quality: 'high',
  enableAO: false,
  enableMotionBlur: false,
  enableBloom: true,
  enableVolumetrics: true,
  reducedMotion: false,
});

export type StageInstrumentKind =
  | 'conductor'
  | 'violin'
  | 'viola'
  | 'cello'
  | 'double-bass'
  | 'harp'
  | 'flute'
  | 'woodwinds'
  | 'horn'
  | 'brass'
  | 'timpani'
  | 'piano'
  | 'speaker';

export interface StageSoundSourceBeacon {
  readonly id: string;
  readonly label: string;
  readonly shortLabel?: string;
  readonly position: Vec3;
  readonly colorHex?: string;
  readonly weight?: number;
  readonly instrument?: StageInstrumentKind;
  readonly spriteScale?: number;
}

export interface AcousticVisualState {
  readonly canopyHeightM?: number | null;
  readonly roofOpenRatio?: number;
  readonly soundSourceMode?: SoundSourceMode;
  readonly visualRays?: readonly AcousticRayPath[];
  readonly showRays?: boolean;
  readonly stageSources?: readonly StageSoundSourceBeacon[];
}

export interface RendererTelemetry {
  readonly backend: RendererBackendKind;
  readonly fps: number;
  readonly drawCalls: number;
  readonly seatCount: number;
  readonly activeCameraMode: CameraMode;
  readonly degradedPipeline: boolean;
}

export interface ViewportCallbacks {
  readonly onSeatHover?: (seatId: string | null) => void;
  readonly onSeatSelect?: (seatId: string) => void;
  readonly onHeadYawOffsetChange?: (deltaYawRad: number) => void;
  readonly onCameraModeChange?: (mode: CameraMode) => void;
  readonly onTelemetryUpdate?: (telemetry: RendererTelemetry) => void;
}

export interface ViewportEngineContract {
  mount(
    container: HTMLElement,
    initialVenue: VenueDefinition,
    callbacks?: ViewportCallbacks,
  ): Promise<void>;
  setVenue(venue: VenueDefinition): void;
  selectSeat(seatId: string | null, flyToPov?: boolean): void;
  setCompareSeats(seatAId: string | null, seatBId: string | null): void;
  setHighlightedSeats(seatIds: readonly string[]): void;
  setCameraMode(mode: CameraMode): void;
  setFov(fovDeg: number): void;
  setSeatColorMode(mode: SeatColorMode): void;
  setCrowdMode(mode: CrowdMode): void;
  setSightlineHeights(settings: Partial<SightlineHeightSettings>): void;
  setTicketingMap(eventMap: LiveEventSeatMap | null): void;
  setAcousticHeatmap(
    heatmap: VenueAcousticHeatmap | null,
    metric?: AcousticHeatmapMetric,
  ): void;
  setAcousticVisuals(state: AcousticVisualState): void;
  setAudioEnergy(level01: number): void;
  setGraphicsSettings(settings: Partial<GraphicsSettings>): void;
  getTelemetry(): RendererTelemetry;
  dispose(): void;
}
