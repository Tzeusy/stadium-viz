import * as THREE from 'three/webgpu';
import type { VenueAcousticHeatmap } from '../acoustics/types';
import type { LiveEventSeatMap } from '../adapters/ticketing/types';
import type { VenueDefinition } from '../venues/types';
import { AcousticRayOverlay } from './AcousticRayOverlay';
import { CameraRig } from './CameraRig';
import { ProceduralMaterialLibrary } from './ProceduralMaterials';
import { RendererPipeline } from './RendererPipeline';
import {
  DEFAULT_SIGHTLINE_HEIGHTS,
  clampPersonHeightCm,
  computeViewerEyeOffsetDeltaM,
  type SightlineHeightSettings,
} from './sightlineHeights';
import {
  DEFAULT_GRAPHICS_SETTINGS,
  type AcousticHeatmapMetric,
  type AcousticVisualState,
  type CameraMode,
  type CrowdMode,
  type GraphicsSettings,
  type RendererTelemetry,
  type SeatColorMode,
  type ViewportCallbacks,
  type ViewportEngineContract,
} from './types';
import { VenueSceneBuilder } from './VenueSceneBuilder';

const TELEMETRY_INTERVAL_SEC = 0.5;
const HOVER_RAYCAST_THROTTLE_MS = 28;

/**
 * Single clean imperative lifecycle controller mounted into an HTMLDivElement
 * by the UI layer. Coordinates WebGPU/TSL rendering, venue scene building,
 * cinematic fly-to-seat camera rig, instanced seat picking/coloring, and
 * 3D acoustic ray visualization with zero GPU memory leaks.
 */
export class VenueViewportEngine implements ViewportEngineContract {
  private readonly scene = new THREE.Scene();
  private readonly materialLib = new ProceduralMaterialLibrary(8);
  private readonly sceneBuilder = new VenueSceneBuilder(this.materialLib);
  private readonly rayOverlay = new AcousticRayOverlay();
  private readonly cameraRig = new CameraRig(16 / 9);
  private readonly pipeline: RendererPipeline;

  private graphicsSettings: GraphicsSettings = { ...DEFAULT_GRAPHICS_SETTINGS };
  private sightlineHeights: SightlineHeightSettings = {
    ...DEFAULT_SIGHTLINE_HEIGHTS,
  };
  private callbacks: ViewportCallbacks = {};
  private venue: VenueDefinition | null = null;
  private selectedSeatId: string | null = null;
  private resizeObserver: ResizeObserver | null = null;

  private rafId: number | null = null;
  private lastFrameMs = 0;
  private elapsedSec = 0;
  private fpsSmoothed = 60;
  private telemetryTimerSec = 0;
  private lastHoverRaycastMs = 0;
  private lastHoveredSeatId: string | null = null;
  private mounting = false;
  private mounted = false;
  private disposed = false;

  constructor(initialSettings?: Partial<GraphicsSettings>) {
    if (initialSettings) {
      this.graphicsSettings = {
        ...DEFAULT_GRAPHICS_SETTINGS,
        ...initialSettings,
      };
    }
    this.pipeline = new RendererPipeline(this.graphicsSettings);
    this.scene.add(this.sceneBuilder.root);
    this.scene.add(this.rayOverlay.group);
    this.cameraRig.setReducedMotion(this.graphicsSettings.reducedMotion);
    this.sceneBuilder.setVolumetricsEnabled(
      this.graphicsSettings.enableVolumetrics,
    );
  }

  async mount(
    container: HTMLElement,
    initialVenue: VenueDefinition,
    callbacks: ViewportCallbacks = {},
  ): Promise<void> {
    if (this.disposed) {
      throw new Error('Cannot mount a disposed VenueViewportEngine.');
    }
    if (this.mounted || this.mounting) {
      return;
    }
    this.mounting = true;
    this.callbacks = callbacks;

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    this.cameraRig.camera.aspect = width / height;
    this.cameraRig.camera.updateProjectionMatrix();

    // Build initial scene synchronously before awaiting GPU init so pre-init
    // selectSeat / setVenue / setAcousticVisuals calls are never clobbered
    if (!this.venue) {
      this.setVenue(initialVenue);
    }

    try {
      await this.pipeline.init(container, this.scene, this.cameraRig.camera);
    } catch (err) {
      this.mounting = false;
      throw err;
    }
    if (this.disposed) {
      this.mounting = false;
      return;
    }

    const domEl = this.pipeline.domElement;
    if (domEl) {
      this.cameraRig.attach(domEl, {
        onPointerClick: (ndcX, ndcY) => this.handleCanvasClick(ndcX, ndcY),
        onPointerHover: (ndcX, ndcY) => this.handleCanvasHover(ndcX, ndcY),
        onPointerLeave: () => this.clearHover(),
        onHeadYawOffsetChange: (deltaYawRad) => {
          this.callbacks.onHeadYawOffsetChange?.(deltaYawRad);
        },
        onModeChange: (mode) => {
          this.sceneBuilder.setPovOccupiedSeat(
            mode === 'seat-pov' ? this.selectedSeatId : null,
          );
          this.rayOverlay.setCameraMode(mode);
          this.callbacks.onCameraModeChange?.(mode);
        },
      });
    }

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const { width: w, height: h } = entry.contentRect;
        if (w > 0 && h > 0) {
          this.pipeline.resize(w, h);
        }
      });
      this.resizeObserver.observe(container);
    }

    this.mounting = false;
    this.mounted = true;
    this.lastFrameMs = performance.now();
    this.callbacks.onCameraModeChange?.(this.cameraRig.activeMode);
    this.callbacks.onTelemetryUpdate?.(this.getTelemetry());
    this.scheduleNextFrame();
  }

  setVenue(venue: VenueDefinition): void {
    if (this.disposed) return;

    this.venue = venue;
    this.lastHoveredSeatId = null;
    this.sceneBuilder.setHoveredSeat(null);
    this.sceneBuilder.setSelectedSeat(null);
    this.sceneBuilder.setCompareSeats(null, null);
    this.sceneBuilder.setHighlightedSeats([]);
    this.rayOverlay.setCameraMode('overview');
    this.rayOverlay.setRays([]);

    this.sceneBuilder.buildVenue(venue, this.scene);
    this.cameraRig.configureForVenue(venue);

    // Highlight venue default seat immediately without forcing POV jump
    this.selectedSeatId = venue.defaultSeatId || null;
    if (this.selectedSeatId) {
      this.sceneBuilder.setSelectedSeat(this.selectedSeatId);
    }
    this.sceneBuilder.setPovOccupiedSeat(null);

    this.callbacks.onTelemetryUpdate?.(this.getTelemetry());
  }

  selectSeat(seatId: string | null, flyToPov = false): void {
    if (this.disposed) return;
    this.selectedSeatId = seatId;
    this.sceneBuilder.setSelectedSeat(seatId);
    if (!seatId) {
      if (this.cameraRig.activeMode === 'seat-pov') {
        this.cameraRig.setMode('overview', null);
      }
      return;
    }

    const seat = this.sceneBuilder.getSeatById(seatId);
    if (seat) {
      if (flyToPov || this.cameraRig.activeMode === 'seat-pov') {
        this.sceneBuilder.setPovOccupiedSeat(seatId);
        this.rayOverlay.setCameraMode('seat-pov');
        this.cameraRig.flyToSeat(seat, true);
      } else {
        this.sceneBuilder.setPovOccupiedSeat(null);
        this.rayOverlay.setCameraMode('overview');
        this.cameraRig.flyToSeat(seat, false);
      }
    }
  }

  setCompareSeats(seatAId: string | null, seatBId: string | null): void {
    if (this.disposed) return;
    this.sceneBuilder.setCompareSeats(seatAId, seatBId);
  }

  setHighlightedSeats(seatIds: readonly string[]): void {
    if (this.disposed) return;
    this.sceneBuilder.setHighlightedSeats(seatIds);
  }

  setCameraMode(mode: CameraMode): void {
    if (this.disposed) return;
    if (mode === 'seat-pov' && this.venue) {
      const targetId = this.selectedSeatId ?? this.venue.defaultSeatId;
      const targetSeat =
        (targetId ? this.sceneBuilder.getSeatById(targetId) : null) ??
        this.venue.seats[0] ??
        null;
      this.selectedSeatId = targetSeat?.id ?? null;
      this.sceneBuilder.setSelectedSeat(this.selectedSeatId);
      this.sceneBuilder.setPovOccupiedSeat(this.selectedSeatId);
      this.rayOverlay.setCameraMode(mode);
      this.cameraRig.setMode(mode, targetSeat);
      return;
    }
    this.sceneBuilder.setPovOccupiedSeat(null);
    this.rayOverlay.setCameraMode(mode);
    this.cameraRig.setMode(mode);
  }

  setFov(fovDeg: number): void {
    if (this.disposed) return;
    this.cameraRig.setFov(fovDeg);
  }

  setSeatColorMode(mode: SeatColorMode): void {
    if (this.disposed) return;
    this.sceneBuilder.setSeatColorMode(mode);
  }

  setCrowdMode(mode: CrowdMode): void {
    if (this.disposed) return;
    this.sceneBuilder.setCrowdMode(mode);
  }

  setSightlineHeights(partial: Partial<SightlineHeightSettings>): void {
    if (this.disposed) return;
    const next: SightlineHeightSettings = {
      viewerHeightCm:
        partial.viewerHeightCm !== undefined
          ? clampPersonHeightCm(
              partial.viewerHeightCm,
              this.sightlineHeights.viewerHeightCm,
            )
          : this.sightlineHeights.viewerHeightCm,
      crowdHeightCm:
        partial.crowdHeightCm !== undefined
          ? clampPersonHeightCm(
              partial.crowdHeightCm,
              this.sightlineHeights.crowdHeightCm,
            )
          : this.sightlineHeights.crowdHeightCm,
    };
    this.sightlineHeights = next;
    this.cameraRig.setViewerEyeOffsetDeltaM(
      computeViewerEyeOffsetDeltaM(next.viewerHeightCm),
    );
    this.sceneBuilder.setCrowdHeightCm(next.crowdHeightCm);
  }

  setTicketingMap(eventMap: LiveEventSeatMap | null): void {
    if (this.disposed) return;
    this.sceneBuilder.setTicketingMap(eventMap);
  }

  setAcousticHeatmap(
    heatmap: VenueAcousticHeatmap | null,
    metric: AcousticHeatmapMetric = 'overallScore',
  ): void {
    if (this.disposed) return;
    this.sceneBuilder.setAcousticHeatmap(heatmap, metric);
  }

  setAcousticVisuals(state: AcousticVisualState): void {
    if (this.disposed) return;

    if (state.canopyHeightM !== undefined) {
      this.sceneBuilder.setCanopyHeight(state.canopyHeightM);
    }
    if (state.roofOpenRatio !== undefined) {
      this.sceneBuilder.setRoofOpenRatio(state.roofOpenRatio);
    }
    if (state.soundSourceMode !== undefined) {
      this.sceneBuilder.setSoundSourceMode(state.soundSourceMode);
    }
    if (state.visualRays !== undefined) {
      this.rayOverlay.setRays(state.visualRays);
    }
    if (state.showRays !== undefined) {
      this.rayOverlay.setVisible(state.showRays);
    }
    if (state.stageSources !== undefined) {
      this.sceneBuilder.setStageSoundSources(state.stageSources);
    }
  }

  setAudioEnergy(level01: number): void {
    if (this.disposed) return;
    this.sceneBuilder.setAudioEnergy(level01);
  }

  setGraphicsSettings(partial: Partial<GraphicsSettings>): void {
    if (this.disposed) return;
    const next: GraphicsSettings = {
      ...this.graphicsSettings,
      ...partial,
    };
    this.graphicsSettings = next;
    this.pipeline.updateSettings(next);
    this.cameraRig.setReducedMotion(next.reducedMotion);
    this.sceneBuilder.setVolumetricsEnabled(next.enableVolumetrics);
  }

  getTelemetry(): RendererTelemetry {
    return {
      backend: this.pipeline.activeBackend,
      fps: Math.round(this.fpsSmoothed),
      drawCalls: this.pipeline.drawCalls,
      seatCount: this.venue?.seats.length ?? 0,
      activeCameraMode: this.cameraRig.activeMode,
      degradedPipeline: this.pipeline.isDegraded,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.mounted = false;

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    this.cameraRig.dispose();
    this.rayOverlay.dispose();
    this.sceneBuilder.dispose();
    this.materialLib.dispose();
    this.pipeline.dispose();

    this.selectedSeatId = null;
    this.venue = null;
    this.callbacks = {};
  }

  // ---------------------------------------------------------------------------
  // Private Frame Loop & Picking Handlers
  // ---------------------------------------------------------------------------

  private scheduleNextFrame(): void {
    if (this.disposed || !this.mounted) return;
    this.rafId = requestAnimationFrame(this.tick);
  }

  private readonly tick = (nowMs: number): void => {
    if (this.disposed || !this.mounted) return;

    const rawDt = Math.max(0.001, (nowMs - this.lastFrameMs) / 1000);
    const dt = Math.min(0.05, rawDt);
    this.lastFrameMs = nowMs;
    this.elapsedSec += dt;

    const instFps = 1 / Math.max(0.004, rawDt);
    this.fpsSmoothed = this.fpsSmoothed * 0.9 + instFps * 0.1;

    this.cameraRig.update(dt);
    this.pipeline.setCameraMotionIntensity(
      this.cameraRig.currentMotionIntensity01,
    );
    this.sceneBuilder.update(dt, this.elapsedSec);
    this.rayOverlay.update(this.elapsedSec);

    this.pipeline.render();

    this.telemetryTimerSec += dt;
    if (this.telemetryTimerSec >= TELEMETRY_INTERVAL_SEC) {
      this.telemetryTimerSec = 0;
      this.callbacks.onTelemetryUpdate?.(this.getTelemetry());
    }

    this.scheduleNextFrame();
  };

  private handleCanvasClick(ndcX: number, ndcY: number): void {
    const seatId = this.sceneBuilder.pickSeatAtNdc(
      ndcX,
      ndcY,
      this.cameraRig.camera,
    );
    if (!seatId) {
      return;
    }
    this.selectSeat(seatId, true);
    this.callbacks.onSeatSelect?.(seatId);
  }

  private handleCanvasHover(ndcX: number, ndcY: number): void {
    const now = performance.now();
    if (now - this.lastHoverRaycastMs < HOVER_RAYCAST_THROTTLE_MS) {
      return;
    }
    this.lastHoverRaycastMs = now;

    const seatId = this.sceneBuilder.pickSeatAtNdc(
      ndcX,
      ndcY,
      this.cameraRig.camera,
    );

    if (seatId !== this.lastHoveredSeatId) {
      this.lastHoveredSeatId = seatId;
      this.sceneBuilder.setHoveredSeat(seatId);
      if (this.pipeline.domElement) {
        this.pipeline.domElement.style.cursor = seatId ? 'pointer' : 'grab';
      }
      this.callbacks.onSeatHover?.(seatId);
    }
  }

  private clearHover(): void {
    if (this.lastHoveredSeatId !== null) {
      this.lastHoveredSeatId = null;
      this.sceneBuilder.setHoveredSeat(null);
      if (this.pipeline.domElement) {
        this.pipeline.domElement.style.cursor = 'grab';
      }
      this.callbacks.onSeatHover?.(null);
    }
  }
}
