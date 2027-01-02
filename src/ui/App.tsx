import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  ChevronDown,
  Compass,
  Eye,
  Info,
  Link2,
  Ruler,
  Search,
  SlidersHorizontal,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import {
  AcousticSimulationClient,
  computeSeatedListenerYaw,
  type AcousticRuntimeConfig,
  type SeatAcousticAnalysis,
  type VenueAcousticHeatmap,
} from '../acoustics';
import {
  getSpatialTrackById,
  PUBLIC_DOMAIN_SPATIAL_TRACKS,
  resolveStemSoundSource,
  resolveStereoStageSources,
  SpatialAudioEngine,
  type AudioPlaybackState,
} from '../audio';
import {
  buildSymphonicOrchestraBeacons,
  DEFAULT_CROWD_HEIGHT_CM,
  DEFAULT_GRAPHICS_SETTINGS,
  DEFAULT_SEAT_COLOR_MODE,
  DEFAULT_SIGHTLINE_HEIGHTS,
  DEFAULT_VIEWER_HEIGHT_CM,
  parseHeightQueryParam,
  VenueViewportEngine,
  type AcousticHeatmapMetric,
  type CameraMode,
  type CrowdMode,
  type GraphicsSettings,
  type RendererTelemetry,
  type SeatColorMode,
  type SightlineHeightSettings,
  type StageSoundSourceBeacon,
} from '../engine';
import type { ParsedQueryIntent, QueryContext } from '../query';
import { buildSeatIndex, getVenueById, listVenues } from '../venues/registry';
import type {
  AcousticPreset,
  Seat,
  VenueDefinition,
  VenueSummary,
} from '../venues/types';
import { AcousticInspector } from './AcousticInspector';
import { AudioDeck } from './AudioDeck';
import { GraphicsPopover } from './GraphicsPopover';
import { InfoModal } from './InfoModal';
import { QueryBar, type QueryOutcomeBanner } from './QueryBar';
import { SeatMap2D } from './SeatMap2D';
import { SightlineHeightsPopover } from './SightlineHeightsPopover';

const FOV_OPTIONS = [35, 50, 70] as const;

const DEFAULT_TELEMETRY: RendererTelemetry = {
  backend: 'webgl2',
  fps: 0,
  drawCalls: 0,
  seatCount: 0,
  activeCameraMode: 'overview',
  degradedPipeline: false,
};

const INITIAL_AUDIO_STATE: AudioPlaybackState = {
  isPlaying: false,
  currentTimeSec: 0,
  durationSec: PUBLIC_DOMAIN_SPATIAL_TRACKS[0]?.durationSec ?? 0,
  track: null,
  bypassHall: false,
  volume: 0.85,
  wetMix: 1.0,
};

const DEFAULT_STAGE_BEACON_COLORS = [
  '#f5b041',
  '#38bdf8',
  '#a78bfa',
  '#34d399',
  '#fb7185',
] as const;

function buildConfigFromPreset(
  venue: VenueDefinition,
  preset: AcousticPreset | undefined,
): AcousticRuntimeConfig {
  const canopyHeightM = venue.canopy
    ? (preset?.canopyHeightM ?? venue.canopy.defaultHeightM)
    : null;
  const chamberDoorOpenness =
    venue.dimensions.reverbChamberVolumeM3 > 0
      ? (preset?.chamberDoorOpenness ?? 0.5)
      : 0;
  const roofOpenRatio =
    venue.enclosureType === 'retractable-roof'
      ? (preset?.roofOpenRatio ?? 0)
      : 0;

  return {
    canopyHeightM,
    chamberDoorOpenness,
    bannerAbsorption: preset?.bannerAbsorption ?? 0.15,
    roofOpenRatio,
    soundSourceMode: preset?.soundSourceMode ?? 'orchestra',
  };
}

function resolveInitialState(venues: readonly VenueSummary[]): {
  venue: VenueDefinition;
  seatId: string;
  presetId: string | null;
  acousticConfig: AcousticRuntimeConfig;
  sightlineHeights: SightlineHeightSettings;
} {
  const params =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search)
      : new URLSearchParams();

  const requestedVenueId = params.get('venue');
  const requestedSeatId = params.get('seat');
  const requestedPresetId = params.get('preset');
  const viewerHeightCm = parseHeightQueryParam(
    params.get('viewerCm'),
    DEFAULT_VIEWER_HEIGHT_CM,
  );
  const crowdHeightCm = parseHeightQueryParam(
    params.get('crowdCm'),
    DEFAULT_CROWD_HEIGHT_CM,
  );

  const fallbackId = venues[0]?.id ?? '';
  const venue =
    (requestedVenueId ? getVenueById(requestedVenueId) : undefined) ??
    getVenueById(fallbackId);

  if (!venue) {
    throw new Error('Venue registry is empty; cannot initialize application.');
  }

  const seatMap = buildSeatIndex(venue);
  const seatId =
    requestedSeatId && seatMap.has(requestedSeatId)
      ? requestedSeatId
      : venue.defaultSeatId;

  const preset =
    (requestedPresetId
      ? venue.acousticPresets.find((p) => p.id === requestedPresetId)
      : undefined) ?? venue.acousticPresets[0];

  return {
    venue,
    seatId,
    presetId: preset?.id ?? null,
    acousticConfig: buildConfigFromPreset(venue, preset),
    sightlineHeights: {
      viewerHeightCm,
      crowdHeightCm,
    },
  };
}

function detectReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

function isInteractiveControl(target: EventTarget | null): boolean {
  if (isEditableElement(target)) return true;
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest(
      'button, a[href], summary, [role="button"], [role="switch"], [role="tab"]',
    ),
  );
}

function buildVenueStageBeacons(
  venue: VenueDefinition,
  config: AcousticRuntimeConfig,
  publicTrackId: string | null,
): readonly StageSoundSourceBeacon[] {
  if (config.soundSourceMode === 'pa-line-array') {
    return venue.stage.paSources.map((src, idx) => ({
      id: src.id,
      label: src.label,
      shortLabel: src.pan < 0 ? 'PA Left' : src.pan > 0 ? 'PA Right' : 'PA Array',
      position: src.position,
      colorHex:
        DEFAULT_STAGE_BEACON_COLORS[idx % DEFAULT_STAGE_BEACON_COLORS.length],
      weight: src.weight,
      instrument: 'speaker',
      spriteScale: 0.92,
    }));
  }

  const publicTrack = publicTrackId
    ? getSpatialTrackById(publicTrackId)
    : undefined;

  // Multi-stem dry tracks render exact instrument sprites at every stem's 3D ray-trace origin
  if (publicTrack && publicTrack.sourceKind === 'multi-stem-synth') {
    return publicTrack.stems.map((stem) => {
      const resolved = resolveStemSoundSource(
        stem,
        venue.stage,
        publicTrack.stems.length,
      );
      const shortLabel =
        stem.label.split('(')[0]?.trim().slice(0, 14) ?? stem.instrument;
      return {
        id: stem.id,
        label: stem.label,
        shortLabel,
        position: resolved.position,
        colorHex: stem.colorHex,
        weight: resolved.weight,
        instrument: stem.instrument,
      };
    });
  }

  // Solo mode displays the soloist/piano marker downstage center
  if (config.soundSourceMode === 'solo') {
    return venue.stage.soloSources.map((src, idx) => ({
      id: src.id,
      label: src.label,
      shortLabel: 'Soloist',
      position: src.position,
      colorHex:
        DEFAULT_STAGE_BEACON_COLORS[idx % DEFAULT_STAGE_BEACON_COLORS.length],
      weight: src.weight,
      instrument: 'piano',
    }));
  }

  // Full Symphony Orchestra recordings (Dvořák, Holst) and default Orchestra mode render the
  // authentic 11-section symphonic orchestra layout across the stage
  return buildSymphonicOrchestraBeacons(venue.stage);
}

export function App() {
  const availableVenues = useMemo(() => listVenues(), []);
  const initial = useMemo(
    () => resolveInitialState(availableVenues),
    [availableVenues],
  );

  // Core Venue & Seat State
  const [venue, setVenue] = useState<VenueDefinition>(initial.venue);
  const [selectedSeatId, setSelectedSeatId] = useState<string>(initial.seatId);
  const [hoveredSeatId, setHoveredSeatId] = useState<string | null>(null);
  const [compareSeatAId, setCompareSeatAId] = useState<string | null>(null);
  const [compareSeatBId, setCompareSeatBId] = useState<string | null>(null);

  // Viewport & Graphics State
  const [cameraMode, setCameraMode] = useState<CameraMode>('overview');
  const [fovDeg, setFovDeg] = useState<number>(50);
  const [seatColorMode, setSeatColorMode] = useState<SeatColorMode>(
    DEFAULT_SEAT_COLOR_MODE,
  );
  const [crowdMode, setCrowdMode] = useState<CrowdMode>('full');
  const [sightlineHeights, setSightlineHeights] =
    useState<SightlineHeightSettings>(initial.sightlineHeights);
  const [heatmapMetric, setHeatmapMetric] =
    useState<AcousticHeatmapMetric>('overallScore');
  const [showRays, setShowRays] = useState<boolean>(false);
  const [graphicsSettings, setGraphicsSettings] = useState<GraphicsSettings>(
    () => ({
      ...DEFAULT_GRAPHICS_SETTINGS,
      reducedMotion: detectReducedMotion(),
    }),
  );
  const [telemetry, setTelemetry] =
    useState<RendererTelemetry>(DEFAULT_TELEMETRY);
  const [viewportError, setViewportError] = useState<string | null>(null);
  const [engineReadyTick, setEngineReadyTick] = useState(0);

  // Acoustics & Heatmap State
  const [activePresetId, setActivePresetId] = useState<string | null>(
    initial.presetId,
  );
  const [acousticConfig, setAcousticConfig] = useState<AcousticRuntimeConfig>(
    initial.acousticConfig,
  );
  const [debouncedSeatConfig, setDebouncedSeatConfig] =
    useState<AcousticRuntimeConfig>(initial.acousticConfig);
  const [debouncedHeatmapConfig, setDebouncedHeatmapConfig] =
    useState<AcousticRuntimeConfig>(initial.acousticConfig);
  const [seatAnalysis, setSeatAnalysis] =
    useState<SeatAcousticAnalysis | null>(null);
  const [compareAnalysisA, setCompareAnalysisA] =
    useState<SeatAcousticAnalysis | null>(null);
  const [compareAnalysisB, setCompareAnalysisB] =
    useState<SeatAcousticAnalysis | null>(null);
  const [isSimulatingSeat, setIsSimulatingSeat] = useState<boolean>(true);
  const [simulationError, setSimulationError] = useState<string | null>(null);
  const [heatmap, setHeatmap] = useState<VenueAcousticHeatmap | null>(null);

  // Audio State
  const [activePublicTrackId, setActivePublicTrackId] = useState<string | null>(
    PUBLIC_DOMAIN_SPATIAL_TRACKS[0]?.id ?? null,
  );
  const [playbackState, setPlaybackState] =
    useState<AudioPlaybackState>(INITIAL_AUDIO_STATE);
  const [audioSampleRate, setAudioSampleRate] = useState<number>(44100);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDecodingUpload, setIsDecodingUpload] = useState<boolean>(false);
  const [bakedHeadYawRad, setBakedHeadYawRad] = useState<number>(0);

  // HUD Surface State
  const [leftCollapsed, setLeftCollapsed] = useState<boolean>(false);
  const [rightCollapsed, setRightCollapsed] = useState<boolean>(false);
  const [queryOpen, setQueryOpen] = useState<boolean>(false);
  const [heightsOpen, setHeightsOpen] = useState<boolean>(false);
  const [graphicsOpen, setGraphicsOpen] = useState<boolean>(false);
  const [infoOpen, setInfoOpen] = useState<boolean>(false);
  const [linkCopied, setLinkCopied] = useState<boolean>(false);
  const [outcomeBanner, setOutcomeBanner] = useState<QueryOutcomeBanner | null>(
    null,
  );
  const [searchMatches, setSearchMatches] = useState<{
    readonly query: string;
    readonly seats: readonly Seat[];
  } | null>(null);

  // Imperative Refs
  const viewportContainerRef = useRef<HTMLDivElement | null>(null);
  const spectrumCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<VenueViewportEngine | null>(null);
  const acousticClientRef = useRef<AcousticSimulationClient | null>(null);
  const audioEngineRef = useRef<SpatialAudioEngine | null>(null);
  const outcomeTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const uploadSeqRef = useRef<number>(0);
  const liveHeadYawRef = useRef<number>(0);
  const bakedHeadYawRef = useRef<number>(0);
  const headYawTimerRef = useRef<number | null>(null);
  const heatmapPendingCancelRef = useRef<(() => void) | null>(null);
  const heatmapDispatchFnRef = useRef<(() => void) | null>(null);

  // Latest-state refs for imperative callbacks
  const venueRef = useRef(venue);
  venueRef.current = venue;
  const selectedSeatIdRef = useRef(selectedSeatId);
  selectedSeatIdRef.current = selectedSeatId;
  const initialGraphicsRef = useRef(graphicsSettings);
  const seatColorModeRef = useRef(seatColorMode);
  seatColorModeRef.current = seatColorMode;
  const isDecodingUploadRef = useRef(isDecodingUpload);
  isDecodingUploadRef.current = isDecodingUpload;
  const searchMatchesRef = useRef(searchMatches);
  searchMatchesRef.current = searchMatches;
  const bypassHallRef = useRef(playbackState.bypassHall);
  bypassHallRef.current = playbackState.bypassHall;

  const highlightedSeatIds = useMemo(
    () => (searchMatches ? searchMatches.seats.map((s) => s.id) : []),
    [searchMatches],
  );

  const seatIndex = useMemo(() => buildSeatIndex(venue), [venue]);
  const selectedSeat: Seat | null = seatIndex.get(selectedSeatId) ?? null;
  const hoveredSeat: Seat | null = hoveredSeatId
    ? seatIndex.get(hoveredSeatId) ?? null
    : null;
  const compareSeatA: Seat | null = compareSeatAId
    ? seatIndex.get(compareSeatAId) ?? null
    : null;
  const compareSeatB: Seat | null = compareSeatBId
    ? seatIndex.get(compareSeatBId) ?? null
    : null;

  // Only expose seatAnalysis when it belongs to the active venue & seat with no error
  const validSeatAnalysis = useMemo(() => {
    if (simulationError || !seatAnalysis) return null;
    if (
      seatAnalysis.venueId !== venue.id ||
      seatAnalysis.seatId !== selectedSeatId
    ) {
      return null;
    }
    return seatAnalysis;
  }, [seatAnalysis, simulationError, venue.id, selectedSeatId]);

  // Debounce acoustic slider adjustments so Worker FIFO never backs up
  const lastConfigVenueIdRef = useRef<string>(venue.id);
  useEffect(() => {
    if (lastConfigVenueIdRef.current !== venue.id) {
      lastConfigVenueIdRef.current = venue.id;
      setDebouncedSeatConfig(acousticConfig);
      setDebouncedHeatmapConfig(acousticConfig);
      return;
    }
    const seatTimer = window.setTimeout(() => {
      setDebouncedSeatConfig(acousticConfig);
    }, 110);
    const heatTimer = window.setTimeout(() => {
      setDebouncedHeatmapConfig(acousticConfig);
    }, 240);
    return () => {
      window.clearTimeout(seatTimer);
      window.clearTimeout(heatTimer);
    };
  }, [acousticConfig, venue.id]);

  const showOutcome = useCallback(
    (summary: string, kind: QueryOutcomeBanner['kind'] = 'success') => {
      setOutcomeBanner({ kind, summary });
      if (outcomeTimerRef.current !== null) {
        window.clearTimeout(outcomeTimerRef.current);
      }
      outcomeTimerRef.current = window.setTimeout(() => {
        setOutcomeBanner(null);
        outcomeTimerRef.current = null;
      }, 4200);
    },
    [],
  );

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (outcomeTimerRef.current !== null) {
        window.clearTimeout(outcomeTimerRef.current);
      }
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      if (headYawTimerRef.current !== null) {
        window.clearTimeout(headYawTimerRef.current);
      }
    };
  }, []);

  // Keep OS prefers-reduced-motion synchronized
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event: MediaQueryListEvent) => {
      setGraphicsSettings((prev) => ({
        ...prev,
        reducedMotion: event.matches,
      }));
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Sync URL query parameters and document title cleanly
  useEffect(() => {
    if (typeof window === 'undefined') return;
    document.title = `${venue.name} — Stadium Viz`;
    const url = new URL(window.location.href);
    url.searchParams.set('venue', venue.id);
    if (selectedSeatId) {
      url.searchParams.set('seat', selectedSeatId);
    } else {
      url.searchParams.delete('seat');
    }
    if (activePresetId) {
      url.searchParams.set('preset', activePresetId);
    } else {
      url.searchParams.delete('preset');
    }
    if (sightlineHeights.viewerHeightCm !== DEFAULT_VIEWER_HEIGHT_CM) {
      url.searchParams.set('viewerCm', String(sightlineHeights.viewerHeightCm));
    } else {
      url.searchParams.delete('viewerCm');
    }
    if (sightlineHeights.crowdHeightCm !== DEFAULT_CROWD_HEIGHT_CM) {
      url.searchParams.set('crowdCm', String(sightlineHeights.crowdHeightCm));
    } else {
      url.searchParams.delete('crowdCm');
    }
    window.history.replaceState(null, '', url.toString());
  }, [
    venue.id,
    venue.name,
    selectedSeatId,
    activePresetId,
    sightlineHeights.viewerHeightCm,
    sightlineHeights.crowdHeightCm,
  ]);

  // Mount off-main-thread AcousticSimulationClient & SpatialAudioEngine
  useEffect(() => {
    const client = new AcousticSimulationClient();
    const audio = new SpatialAudioEngine();

    acousticClientRef.current = client;
    audioEngineRef.current = audio;

    return () => {
      client.dispose();
      audio.dispose();
      acousticClientRef.current = null;
      audioEngineRef.current = null;
    };
  }, []);

  // Mount imperative WebGPU/TSL VenueViewportEngine onto full-bleed canvas
  useEffect(() => {
    const container = viewportContainerRef.current;
    if (!container) return;

    let cancelled = false;
    const mountedVenue = venueRef.current;
    const engine = new VenueViewportEngine(initialGraphicsRef.current);
    engineRef.current = engine;
    setViewportError(null);

    engine
      .mount(container, mountedVenue, {
        onSeatHover: (seatId) => {
          if (!cancelled) setHoveredSeatId(seatId);
        },
        onSeatSelect: (seatId) => {
          if (!cancelled) {
            setSelectedSeatId(seatId);
            const activeMatches = searchMatchesRef.current;
            if (
              activeMatches &&
              !activeMatches.seats.some((s) => s.id === seatId)
            ) {
              setSearchMatches(null);
            }
          }
        },
        onHeadYawOffsetChange: (deltaYawRad) => {
          if (cancelled) return;
          liveHeadYawRef.current = deltaYawRad;
          // In Dry bypass mode the rotated convolver is bypassed, so pan directly by full live yaw;
          // in In-Seat mode pan only by residual delta beyond the currently baked binaural RIR yaw.
          const effectivePanDelta = bypassHallRef.current
            ? deltaYawRad
            : deltaYawRad - bakedHeadYawRef.current;
          audioEngineRef.current?.setHeadYawOffsetRad(effectivePanDelta);
          if (headYawTimerRef.current !== null) {
            window.clearTimeout(headYawTimerRef.current);
          }
          // Debounced true binaural RIR re-synthesis once head rotation settles > ~7°
          headYawTimerRef.current = window.setTimeout(() => {
            headYawTimerRef.current = null;
            if (Math.abs(liveHeadYawRef.current - bakedHeadYawRef.current) > 0.12) {
              setBakedHeadYawRad(liveHeadYawRef.current);
            }
          }, 150);
        },
        onCameraModeChange: (mode) => {
          if (!cancelled) {
            setCameraMode(mode);
            if (mode === 'overview') {
              if (headYawTimerRef.current !== null) {
                window.clearTimeout(headYawTimerRef.current);
                headYawTimerRef.current = null;
              }
              liveHeadYawRef.current = 0;
              bakedHeadYawRef.current = 0;
              setBakedHeadYawRad(0);
              audioEngineRef.current?.setHeadYawOffsetRad(0);
            }
          }
        },
        onTelemetryUpdate: (next) => {
          if (!cancelled) setTelemetry(next);
        },
      })
      .then(() => {
        if (cancelled) return;
        if (venueRef.current.id !== mountedVenue.id) {
          engine.setVenue(venueRef.current);
        }
        engine.selectSeat(selectedSeatIdRef.current, false);
        setEngineReadyTick((n) => n + 1);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setViewportError(
          err instanceof Error
            ? err.message
            : '3D viewport failed to initialize.',
        );
      });

    return () => {
      cancelled = true;
      engine.dispose();
      if (engineRef.current === engine) {
        engineRef.current = null;
      }
    };
  }, []);

  // Push graphics settings to 3D engine
  useEffect(() => {
    engineRef.current?.setGraphicsSettings(graphicsSettings);
  }, [graphicsSettings, engineReadyTick]);

  // Push seat color mode, crowd occupancy, FOV, compare seats, and search highlights to 3D engine
  useEffect(() => {
    engineRef.current?.setSeatColorMode(seatColorMode);
  }, [seatColorMode, engineReadyTick]);

  useEffect(() => {
    engineRef.current?.setCrowdMode(crowdMode);
  }, [crowdMode, engineReadyTick]);

  useEffect(() => {
    engineRef.current?.setSightlineHeights(sightlineHeights);
  }, [sightlineHeights, engineReadyTick]);

  useEffect(() => {
    engineRef.current?.setFov(fovDeg);
  }, [fovDeg, engineReadyTick]);

  useEffect(() => {
    engineRef.current?.setCompareSeats(compareSeatAId, compareSeatBId);
  }, [compareSeatAId, compareSeatBId, engineReadyTick]);

  useEffect(() => {
    engineRef.current?.setHighlightedSeats(highlightedSeatIds);
  }, [highlightedSeatIds, engineReadyTick]);

  useEffect(() => {
    engineRef.current?.setAcousticHeatmap(heatmap, heatmapMetric);
  }, [heatmap, heatmapMetric, engineReadyTick]);

  // Push physical acoustic geometry & stage beacons to 3D engine (no rebuild on seat clicks)
  useEffect(() => {
    const beacons = buildVenueStageBeacons(
      venue,
      acousticConfig,
      activePublicTrackId,
    );
    engineRef.current?.setAcousticVisuals({
      canopyHeightM: acousticConfig.canopyHeightM,
      roofOpenRatio: acousticConfig.roofOpenRatio,
      soundSourceMode: acousticConfig.soundSourceMode,
      stageSources: beacons,
    });
  }, [venue, acousticConfig, activePublicTrackId, engineReadyTick]);

  // Push 3D acoustic ray paths & visibility separately so seat clicks never churn stage beacons
  useEffect(() => {
    engineRef.current?.setAcousticVisuals({
      showRays,
      visualRays: validSeatAnalysis?.visualRays ?? [],
    });
  }, [showRays, validSeatAnalysis, engineReadyTick]);

  // Reset baked head-yaw offset cleanly whenever seat or venue changes
  useEffect(() => {
    if (headYawTimerRef.current !== null) {
      window.clearTimeout(headYawTimerRef.current);
      headYawTimerRef.current = null;
    }
    liveHeadYawRef.current = 0;
    bakedHeadYawRef.current = 0;
    setBakedHeadYawRad(0);
    audioEngineRef.current?.setHeadYawOffsetRad(0);
  }, [venue.id, selectedSeatId]);

  // Keep headPanner aligned when toggling between In-Seat (rotated RIR) and Dry bypass
  useEffect(() => {
    const panDelta = playbackState.bypassHall
      ? liveHeadYawRef.current
      : liveHeadYawRef.current - bakedHeadYawRef.current;
    audioEngineRef.current?.setHeadYawOffsetRad(panDelta);
  }, [playbackState.bypassHall]);

  // Auto-run seat ISO 3382-1 analysis at neutral seated yaw (stable across POV head-look)
  useEffect(() => {
    const client = acousticClientRef.current;
    if (!client || !selectedSeatId) return;

    let cancelled = false;
    setIsSimulatingSeat(true);
    setSimulationError(null);

    client
      .simulateSeat({
        venueId: venue.id,
        seatId: selectedSeatId,
        config: debouncedSeatConfig,
        sampleRate: audioSampleRate,
        rayCount: 360,
      })
      .then((seatRir) => {
        if (cancelled) return;
        setSeatAnalysis(seatRir.analysis);
        setIsSimulatingSeat(false);
        // Store as fallback only so active True-Stereo 2×2 / multi-stem playback RIRs are never stomped
        audioEngineRef.current?.setFallbackRir(seatRir);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setIsSimulatingSeat(false);
        setSimulationError(
          err instanceof Error ? err.message : 'Acoustic simulation failed.',
        );
      });

    return () => {
      cancelled = true;
    };
  }, [venue, selectedSeatId, debouncedSeatConfig, audioSampleRate]);

  // Auto-run True-Stereo 2×2 / multi-stem binaural playback RIRs at live head-tracked yaw
  useEffect(() => {
    const client = acousticClientRef.current;
    if (!client || !selectedSeatId) return;

    let cancelled = false;
    const activeSeat = seatIndex.get(selectedSeatId);
    const effectiveListenerYawRad = activeSeat
      ? computeSeatedListenerYaw(activeSeat, venue) + bakedHeadYawRad
      : undefined;

    const publicTrack = activePublicTrackId
      ? getSpatialTrackById(activePublicTrackId)
      : undefined;

    // Multi-stem tracks (including 1-stem Solo Bach Cello) synthesize exact per-instrument RIRs.
    // Full-length stereo orchestral recordings & uploaded stereo files synthesize a True-Stereo
    // 2×2 Left/Right stage matrix (eliminating 4-source comb filtering and restoring cross-ear ILD/ITD).
    const isMultiStemTrack =
      Boolean(publicTrack) &&
      publicTrack!.sourceKind === 'multi-stem-synth' &&
      publicTrack!.stems.length >= 1;

    const isLiveHallRecording =
      publicTrack?.sourceKind === 'public-domain-recording';

    const playbackStems = isMultiStemTrack
      ? publicTrack!.stems.map((stem) => ({
          stemId: stem.id,
          source: resolveStemSoundSource(
            stem,
            venue.stage,
            publicTrack!.stems.length,
          ),
        }))
      : resolveStereoStageSources(
          venue.stage,
          debouncedSeatConfig.soundSourceMode,
        );

    // Compensate diffuse late tail gently for already-reverberant concert hall recordings
    // while keeping 100% of directivity, early reflections, canopy/overhang shading, and ITD/ILD.
    const playbackTailGainScale = isLiveHallRecording ? 0.42 : 1.0;

    client
      .simulateStems({
        venueId: venue.id,
        seatId: selectedSeatId,
        config: debouncedSeatConfig,
        sampleRate: audioSampleRate,
        stems: playbackStems,
        tailGainScale: playbackTailGainScale,
        listenerYawRad: effectiveListenerYawRad,
      })
      .then((stemRirs) => {
        if (cancelled) return;
        bakedHeadYawRef.current = bakedHeadYawRad;
        audioEngineRef.current?.applyStemRirs(stemRirs);
        // In In-Seat mode, smoothly zero out temporary drag pan as the rotated binaural RIR crossfades in;
        // in Dry bypass mode keep live pan intact so dry audio doesn't snap back to center.
        if (!bypassHallRef.current) {
          audioEngineRef.current?.setHeadYawOffsetRad(
            liveHeadYawRef.current - bakedHeadYawRad,
          );
        }
      })
      .catch(() => {
        // Primary seatRir fallback remains active if stem RIR update fails
      });

    return () => {
      cancelled = true;
    };
  }, [
    venue,
    seatIndex,
    selectedSeatId,
    debouncedSeatConfig,
    activePublicTrackId,
    audioSampleRate,
    bakedHeadYawRad,
  ]);

  // Keep pinned Seat A & Seat B analyses updated using identical rayCount & config
  useEffect(() => {
    const client = acousticClientRef.current;
    if (!compareSeatAId || !client) {
      setCompareAnalysisA(null);
      return;
    }
    let cancelled = false;
    client
      .simulateSeat({
        venueId: venue.id,
        seatId: compareSeatAId,
        config: debouncedSeatConfig,
        rayCount: 360,
      })
      .then((res) => {
        if (!cancelled) setCompareAnalysisA(res.analysis);
      })
      .catch(() => {
        if (!cancelled) setCompareAnalysisA(null);
      });
    return () => {
      cancelled = true;
    };
  }, [compareSeatAId, venue.id, debouncedSeatConfig]);

  useEffect(() => {
    const client = acousticClientRef.current;
    if (!compareSeatBId || !client) {
      setCompareAnalysisB(null);
      return;
    }
    let cancelled = false;
    client
      .simulateSeat({
        venueId: venue.id,
        seatId: compareSeatBId,
        config: debouncedSeatConfig,
        rayCount: 360,
      })
      .then((res) => {
        if (!cancelled) setCompareAnalysisB(res.analysis);
      })
      .catch(() => {
        if (!cancelled) setCompareAnalysisB(null);
      });
    return () => {
      cancelled = true;
    };
  }, [compareSeatBId, venue.id, debouncedSeatConfig]);

  // Compute venue-wide acoustic heatmap (deferred slightly when not actively viewing
  // the heatmap so initial active-seat metrics resolve immediately on startup, and
  // never re-dispatched when toggling Hall / Acoustics tabs)
  useEffect(() => {
    const client = acousticClientRef.current;
    if (!client) return;
    let cancelled = false;
    let dispatched = false;

    const dispatchNow = () => {
      if (cancelled || dispatched) return;
      dispatched = true;
      heatmapPendingCancelRef.current = null;
      heatmapDispatchFnRef.current = null;
      client
        .computeHeatmap({ venueId: venue.id, config: debouncedHeatmapConfig })
        .then((nextMap) => {
          if (!cancelled) setHeatmap(nextMap);
        })
        .catch(() => {
          if (!cancelled) setHeatmap(null);
        });
    };

    if (seatColorModeRef.current === 'acoustic-heatmap') {
      dispatchNow();
    } else {
      const timerId = window.setTimeout(dispatchNow, 420);
      heatmapPendingCancelRef.current = () => window.clearTimeout(timerId);
      heatmapDispatchFnRef.current = dispatchNow;
    }

    return () => {
      cancelled = true;
      heatmapPendingCancelRef.current?.();
      heatmapPendingCancelRef.current = null;
      heatmapDispatchFnRef.current = null;
    };
  }, [venue.id, debouncedHeatmapConfig]);

  // If user switches to Acoustics heatmap during initial deferral, flush immediately
  useEffect(() => {
    if (seatColorMode === 'acoustic-heatmap' && heatmapDispatchFnRef.current) {
      heatmapPendingCancelRef.current?.();
      heatmapDispatchFnRef.current();
    }
  }, [seatColorMode]);

  // Live FFT spectrum & 3D audio energy rAF loop while playing
  useEffect(() => {
    if (!playbackState.isPlaying) {
      engineRef.current?.setAudioEnergy(0);
      const canvas = spectrumCanvasRef.current;
      const ctx2d = canvas?.getContext('2d');
      if (canvas && ctx2d) {
        ctx2d.clearRect(0, 0, canvas.width, canvas.height);
      }
      return;
    }

    let rafId = 0;
    let lastStateSyncMs = 0;
    const bins = new Uint8Array(128);

    const drawFrame = (nowMs: number) => {
      const audio = audioEngineRef.current;
      if (!audio) return;

      const active = audio.readSpectrumBars(bins);
      let energySum = 0;
      const energyBins = 36;
      for (let i = 0; i < energyBins; i++) {
        energySum += bins[i] ?? 0;
      }
      const energy01 = active ? Math.min(1, energySum / (energyBins * 195)) : 0;
      engineRef.current?.setAudioEnergy(energy01);

      const canvas = spectrumCanvasRef.current;
      const ctx2d = canvas?.getContext('2d');
      if (canvas && ctx2d) {
        const w = canvas.width;
        const h = canvas.height;
        ctx2d.clearRect(0, 0, w, h);
        const barCount = 16;
        const gap = 2;
        const barW = (w - gap * (barCount - 1) - 4) / barCount;
        for (let i = 0; i < barCount; i++) {
          const binIdx = Math.min(bins.length - 1, Math.floor(i * 2.4) + 1);
          const norm = (bins[binIdx] ?? 0) / 255;
          const barH = Math.max(2, norm * (h - 4));
          const x = 2 + i * (barW + gap);
          const y = h - 2 - barH;
          ctx2d.fillStyle = norm > 0.65 ? '#f0c276' : '#d9a554';
          ctx2d.fillRect(x, y, barW, barH);
        }
      }

      if (nowMs - lastStateSyncMs > 110) {
        lastStateSyncMs = nowMs;
        setPlaybackState(audio.getState());
      }

      rafId = window.requestAnimationFrame(drawFrame);
    };

    rafId = window.requestAnimationFrame(drawFrame);
    return () => {
      window.cancelAnimationFrame(rafId);
      engineRef.current?.setAudioEnergy(0);
    };
  }, [playbackState.isPlaying]);

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------

  const handleSelectSeatAndFly = useCallback(
    (seatId: string, flyToPov = true) => {
      setSelectedSeatId(seatId);
      engineRef.current?.selectSeat(seatId, flyToPov);
      if (flyToPov) {
        setCameraMode('seat-pov');
      }
    },
    [],
  );

  const handleSwitchVenue = useCallback((venueId: string) => {
    const nextVenue = getVenueById(venueId);
    if (!nextVenue || nextVenue.id === venueRef.current.id) return;

    const defaultPreset = nextVenue.acousticPresets[0];
    const nextConfig = buildConfigFromPreset(nextVenue, defaultPreset);

    setVenue(nextVenue);
    setSelectedSeatId(nextVenue.defaultSeatId);
    setHoveredSeatId(null);
    setCompareSeatAId(null);
    setCompareSeatBId(null);
    setCompareAnalysisA(null);
    setCompareAnalysisB(null);
    setSearchMatches(null);
    setSeatAnalysis(null);
    setHeatmap(null);
    setActivePresetId(defaultPreset?.id ?? null);
    setAcousticConfig(nextConfig);
    setDebouncedSeatConfig(nextConfig);
    setDebouncedHeatmapConfig(nextConfig);
    setCameraMode('overview');

    engineRef.current?.setVenue(nextVenue);
    engineRef.current?.selectSeat(nextVenue.defaultSeatId, false);
  }, []);

  const handleApplyPreset = useCallback(
    (preset: AcousticPreset) => {
      setActivePresetId(preset.id);
      setAcousticConfig(buildConfigFromPreset(venue, preset));
    },
    [venue],
  );

  const handleUpdateAcousticConfig = useCallback(
    (patch: Partial<AcousticRuntimeConfig>) => {
      setActivePresetId(null);
      setAcousticConfig((prev) => ({ ...prev, ...patch }));
    },
    [],
  );

  const handleCameraModeChange = useCallback((mode: CameraMode) => {
    setCameraMode(mode);
    engineRef.current?.setCameraMode(mode);
  }, []);

  const handleCopyLink = useCallback(() => {
    const url = window.location.href;
    const markCopied = () => {
      setLinkCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setLinkCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    };

    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(url)
        .then(markCopied)
        .catch(() => {
          showOutcome(
            'Clipboard unavailable — copy the URL from the address bar.',
            'warning',
          );
        });
    } else {
      showOutcome(
        'Clipboard unavailable — copy the URL from the address bar.',
        'warning',
      );
    }
  }, [showOutcome]);

  // Audio Handlers
  const syncAudioState = useCallback(() => {
    const audio = audioEngineRef.current;
    if (!audio) return;
    setPlaybackState(audio.getState());
    const sr = audio.getSampleRate();
    setAudioSampleRate((prev) => (prev === sr ? prev : sr));
  }, []);

  const handleSelectPublicTrack = useCallback(
    (trackId: string) => {
      const mySeq = ++uploadSeqRef.current;
      const meta = getSpatialTrackById(trackId);
      const isRecording = meta?.sourceKind === 'public-domain-recording';
      setUploadError(null);
      setActivePublicTrackId(trackId);
      const audio = audioEngineRef.current;
      if (!audio) return;

      if (!isRecording) {
        setIsDecodingUpload(false);
        try {
          audio.loadPublicDomainTrack(trackId);
        } catch (err: unknown) {
          setUploadError(
            err instanceof Error
              ? err.message
              : 'Unable to load selected track.',
          );
        } finally {
          syncAudioState();
        }
        return;
      }

      setIsDecodingUpload(true);
      audio
        .loadSpatialTrack(trackId)
        .then(() => {
          if (mySeq !== uploadSeqRef.current) return;
          if (meta) {
            showOutcome(`Loaded full orchestral recording: ${meta.title}.`);
          }
        })
        .catch((err: unknown) => {
          if (mySeq !== uploadSeqRef.current) return;
          setUploadError(
            err instanceof Error
              ? err.message
              : 'Unable to load orchestral recording.',
          );
        })
        .finally(() => {
          if (mySeq === uploadSeqRef.current) {
            setIsDecodingUpload(false);
            syncAudioState();
          }
        });
    },
    [showOutcome, syncAudioState],
  );

  const handleUploadFile = useCallback(
    async (file: File) => {
      const audio = audioEngineRef.current;
      if (!audio) return;
      const mySeq = ++uploadSeqRef.current;
      setUploadError(null);
      setIsDecodingUpload(true);
      try {
        await audio.loadUploadedFile(file);
        if (mySeq !== uploadSeqRef.current) return;
        setActivePublicTrackId(null);
        showOutcome(`Loaded "${file.name}" for in-seat playback.`);
      } catch (err: unknown) {
        if (mySeq !== uploadSeqRef.current) return;
        setUploadError(
          err instanceof Error
            ? err.message
            : 'Unsupported or unreadable audio file.',
        );
      } finally {
        if (mySeq === uploadSeqRef.current) {
          setIsDecodingUpload(false);
          syncAudioState();
        }
      }
    },
    [showOutcome, syncAudioState],
  );

  const handleTogglePlay = useCallback(async () => {
    const audio = audioEngineRef.current;
    if (!audio || isDecodingUploadRef.current) return;
    setUploadError(null);

    const current = audio.getState();
    if (current.isPlaying) {
      audio.pause();
      syncAudioState();
      return;
    }

    const mySeq = ++uploadSeqRef.current;
    const needsLoad =
      Boolean(activePublicTrackId) && current.track?.id !== activePublicTrackId;
    const meta = activePublicTrackId
      ? getSpatialTrackById(activePublicTrackId)
      : undefined;
    const isRecording =
      needsLoad && meta?.sourceKind === 'public-domain-recording';

    if (isRecording) {
      setIsDecodingUpload(true);
    }

    try {
      if (needsLoad && activePublicTrackId) {
        await audio.loadSpatialTrack(activePublicTrackId);
      }
      if (mySeq !== uploadSeqRef.current) return;
      await audio.play();
    } catch (err: unknown) {
      if (mySeq !== uploadSeqRef.current) return;
      setUploadError(
        err instanceof Error ? err.message : 'Audio playback failed.',
      );
    } finally {
      if (mySeq === uploadSeqRef.current) {
        setIsDecodingUpload(false);
        syncAudioState();
      }
    }
  }, [activePublicTrackId, syncAudioState]);

  const handleSeek = useCallback(
    (timeSec: number) => {
      const audio = audioEngineRef.current;
      if (!audio || isDecodingUploadRef.current) return;
      const current = audio.getState();
      if (activePublicTrackId && current.track?.id !== activePublicTrackId) {
        const mySeq = ++uploadSeqRef.current;
        const meta = getSpatialTrackById(activePublicTrackId);
        const isRecording = meta?.sourceKind === 'public-domain-recording';
        if (isRecording) setIsDecodingUpload(true);
        audio
          .loadSpatialTrack(activePublicTrackId)
          .then(() => {
            if (mySeq !== uploadSeqRef.current) return;
            audio.seek(timeSec);
          })
          .catch((err: unknown) => {
            if (mySeq !== uploadSeqRef.current) return;
            setUploadError(
              err instanceof Error
                ? err.message
                : 'Unable to seek audio track.',
            );
          })
          .finally(() => {
            if (mySeq === uploadSeqRef.current) {
              setIsDecodingUpload(false);
              syncAudioState();
            }
          });
        return;
      }
      try {
        audio.seek(timeSec);
      } catch (err: unknown) {
        setUploadError(
          err instanceof Error ? err.message : 'Unable to seek audio track.',
        );
      } finally {
        syncAudioState();
      }
    },
    [activePublicTrackId, syncAudioState],
  );

  const handleToggleBypass = useCallback(() => {
    const audio = audioEngineRef.current;
    if (!audio) return;
    const next = !audio.getState().bypassHall;
    audio.setBypassHall(next);
    syncAudioState();
  }, [syncAudioState]);

  const handleVolumeChange = useCallback(
    (vol: number) => {
      const audio = audioEngineRef.current;
      if (!audio) return;
      audio.setVolume(vol);
      syncAudioState();
    },
    [syncAudioState],
  );

  // Compare & Panel Handlers (memoized so SeatMap2D & AcousticInspector skip playback re-renders)
  const handleSelectSeatFromMap = useCallback(
    (seatId: string) => {
      const activeMatches = searchMatchesRef.current;
      if (activeMatches && !activeMatches.seats.some((s) => s.id === seatId)) {
        setSearchMatches(null);
      }
      handleSelectSeatAndFly(seatId, true);
    },
    [handleSelectSeatAndFly],
  );

  const handleToggleLeftCollapse = useCallback(() => {
    setLeftCollapsed((prev) => !prev);
  }, []);

  const handleToggleRightCollapse = useCallback(() => {
    setRightCollapsed((prev) => !prev);
  }, []);

  const handlePinSeatA = useCallback(() => {
    if (!selectedSeatId) return;
    setCompareSeatAId(selectedSeatId);
    if (validSeatAnalysis) setCompareAnalysisA(validSeatAnalysis);
  }, [selectedSeatId, validSeatAnalysis]);

  const handlePinSeatB = useCallback(() => {
    if (!selectedSeatId) return;
    setCompareSeatBId(selectedSeatId);
    if (validSeatAnalysis) setCompareAnalysisB(validSeatAnalysis);
  }, [selectedSeatId, validSeatAnalysis]);

  const handleClearCompare = useCallback(() => {
    setCompareSeatAId(null);
    setCompareSeatBId(null);
    setCompareAnalysisA(null);
    setCompareAnalysisB(null);
  }, []);

  const handleSelectCompareSeat = useCallback(
    (slot: 'A' | 'B') => {
      const targetId = slot === 'A' ? compareSeatAId : compareSeatBId;
      if (targetId) {
        handleSelectSeatAndFly(targetId, true);
      }
    },
    [compareSeatAId, compareSeatBId, handleSelectSeatAndFly],
  );

  const handleSwapCompare = useCallback(() => {
    if (!compareSeatAId || !compareSeatBId) return;
    const targetId =
      selectedSeatId === compareSeatAId ? compareSeatBId : compareSeatAId;
    handleSelectSeatAndFly(targetId, true);
  }, [compareSeatAId, compareSeatBId, selectedSeatId, handleSelectSeatAndFly]);

  // Global Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Ctrl+K / Cmd+K opens QueryBar from anywhere
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setHeightsOpen(false);
        setGraphicsOpen(false);
        setInfoOpen(false);
        setQueryOpen((prev) => !prev);
        return;
      }

      if (event.key === 'Escape') {
        if (queryOpen) {
          event.preventDefault();
          setQueryOpen(false);
          return;
        }
        if (infoOpen) {
          event.preventDefault();
          setInfoOpen(false);
          return;
        }
        if (heightsOpen) {
          event.preventDefault();
          setHeightsOpen(false);
          return;
        }
        if (graphicsOpen) {
          event.preventDefault();
          setGraphicsOpen(false);
          return;
        }
        if (cameraMode === 'seat-pov' && !isEditableElement(event.target)) {
          event.preventDefault();
          handleCameraModeChange('overview');
          return;
        }
        if (searchMatchesRef.current && !isEditableElement(event.target)) {
          event.preventDefault();
          setSearchMatches(null);
        }
        return;
      }

      if (isInteractiveControl(event.target)) return;

      if (
        event.key === '/' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !infoOpen
      ) {
        event.preventDefault();
        setHeightsOpen(false);
        setGraphicsOpen(false);
        setQueryOpen(true);
        return;
      }

      if (
        event.code === 'Space' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !queryOpen &&
        !heightsOpen &&
        !graphicsOpen &&
        !infoOpen
      ) {
        event.preventDefault();
        void handleTogglePlay();
        return;
      }

      if (
        event.key.toLowerCase() === 'b' &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !queryOpen &&
        !heightsOpen &&
        !graphicsOpen &&
        !infoOpen &&
        compareSeatAId &&
        compareSeatBId
      ) {
        event.preventDefault();
        handleSwapCompare();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    queryOpen,
    heightsOpen,
    graphicsOpen,
    infoOpen,
    cameraMode,
    compareSeatAId,
    compareSeatBId,
    handleCameraModeChange,
    handleTogglePlay,
    handleSwapCompare,
  ]);

  // Natural-Language Query Context & Intent Execution
  const queryContext = useMemo<QueryContext>(
    () => ({
      venue,
      availableVenues,
      eventMap: null,
      heatmap,
      availableTracks: PUBLIC_DOMAIN_SPATIAL_TRACKS.map((t) => ({
        id: t.id,
        title: t.title,
        composer: t.composer,
      })),
    }),
    [venue, availableVenues, heatmap],
  );

  const handleExecuteIntent = useCallback(
    (intent: ParsedQueryIntent) => {
      switch (intent.type) {
        case 'select-seat':
          if (intent.matchedSeats.length > 1) {
            setSearchMatches({
              query: intent.rawQuery.trim(),
              seats: intent.matchedSeats,
            });
            setSelectedSeatId(intent.seat.id);
            setLeftCollapsed(false);
            setCameraMode('overview');
            engineRef.current?.selectSeat(intent.seat.id, false);
            engineRef.current?.setCameraMode('overview');
          } else {
            setSearchMatches(null);
            handleSelectSeatAndFly(intent.seat.id, true);
          }
          showOutcome(intent.summary);
          break;

        case 'compare-seats':
          setCompareSeatAId(intent.seatA.id);
          setCompareSeatBId(intent.seatB.id);
          setRightCollapsed(false);
          handleSelectSeatAndFly(intent.seatA.id, true);
          showOutcome(intent.summary);
          break;

        case 'recommend-seat':
          setRightCollapsed(false);
          handleSelectSeatAndFly(intent.seat.id, true);
          showOutcome(intent.summary);
          break;

        case 'switch-venue':
          if (!intent.alreadyActive) {
            handleSwitchVenue(intent.venue.id);
          }
          showOutcome(intent.summary, intent.alreadyActive ? 'info' : 'success');
          break;

        case 'set-acoustic-preset':
          handleApplyPreset(intent.preset);
          showOutcome(intent.summary);
          break;

        case 'adjust-acoustics':
          if (intent.supported) {
            handleUpdateAcousticConfig(intent.patch);
            showOutcome(
              intent.notice ? `${intent.summary} ${intent.notice}` : intent.summary,
              intent.clamped ? 'warning' : 'success',
            );
          } else {
            showOutcome(intent.notice ?? intent.summary, 'warning');
          }
          break;

        case 'toggle-overlay':
          if (intent.target === 'sound-rays') {
            setShowRays((prev) =>
              intent.action === 'show'
                ? true
                : intent.action === 'hide' || intent.action === 'reset'
                  ? false
                  : !prev,
            );
          } else if (intent.target === 'heatmap') {
            setSeatColorMode((prev) =>
              intent.action === 'show'
                ? 'acoustic-heatmap'
                : intent.action === 'hide' || intent.action === 'reset'
                  ? 'architectural'
                  : prev === 'acoustic-heatmap'
                    ? 'architectural'
                    : 'acoustic-heatmap',
            );
          } else if (intent.target === 'overview-camera') {
            handleCameraModeChange('overview');
          }
          showOutcome(intent.summary);
          break;

        case 'audio-control': {
          const audio = audioEngineRef.current;
          if (intent.command === 'play') {
            if (audio && !audio.getState().isPlaying) {
              void handleTogglePlay();
            }
          } else if (intent.command === 'pause') {
            if (audio && audio.getState().isPlaying) {
              audio.pause();
              syncAudioState();
            }
          } else if (intent.command === 'set-dry') {
            if (audio) {
              audio.setBypassHall(true);
              syncAudioState();
            }
          } else if (intent.command === 'set-wet') {
            if (audio) {
              audio.setBypassHall(false);
              syncAudioState();
            }
          } else if (intent.command === 'select-track' && intent.track) {
            const targetTrackId = intent.track.id;
            setUploadError(null);
            setActivePublicTrackId(targetTrackId);
            if (audio) {
              const mySeq = ++uploadSeqRef.current;
              const meta = getSpatialTrackById(targetTrackId);
              const isRecording =
                meta?.sourceKind === 'public-domain-recording';
              if (isRecording) {
                setIsDecodingUpload(true);
                showOutcome(`Loading ${intent.track.title}...`, 'info');
              }
              audio
                .loadSpatialTrack(targetTrackId)
                .then(() => {
                  if (mySeq !== uploadSeqRef.current) return;
                  return audio.play();
                })
                .then(() => {
                  if (mySeq !== uploadSeqRef.current) return;
                  showOutcome(intent.summary);
                })
                .catch((err: unknown) => {
                  if (mySeq !== uploadSeqRef.current) return;
                  setUploadError(
                    err instanceof Error
                      ? err.message
                      : 'Unable to load audio track.',
                  );
                })
                .finally(() => {
                  if (mySeq === uploadSeqRef.current) {
                    setIsDecodingUpload(false);
                    syncAudioState();
                  }
                });
              break;
            }
          }
          showOutcome(intent.summary);
          break;
        }

        case 'not-found':
        case 'help':
        case 'unknown':
          showOutcome(intent.summary, 'warning');
          break;
      }
    },
    [
      handleSelectSeatAndFly,
      handleSwitchVenue,
      handleApplyPreset,
      handleUpdateAcousticConfig,
      handleCameraModeChange,
      handleTogglePlay,
      syncAudioState,
      showOutcome,
    ],
  );

  return (
    <div
      className="app-root"
      data-reduced-motion={graphicsSettings.reducedMotion ? 'true' : undefined}
    >
      {/* Full-Bleed Imperative 3D WebGPU/TSL Viewport */}
      <div
        ref={viewportContainerRef}
        className="viewport-canvas"
        aria-label={`${venue.name} interactive 3D viewport`}
      />

      {viewportError && (
        <div className="viewport-error-banner" role="alert">
          <AlertTriangle size={15} strokeWidth={1.75} />
          <span>{viewportError}</span>
        </div>
      )}

      {/* Floating Architectural HUD */}
      <div className="hud-layer">
        {/* Top Architectural Command Bar */}
        <header className="top-bar hud-surface hud-interactive">
          {/* Left: Venue Selector */}
          <div className="top-bar-group">
            <div className="brand-mark">
              <Building2 size={15} strokeWidth={1.85} />
              <span className="brand-label">Stadium Viz</span>
            </div>

            <div className="hud-select-wrap">
              <select
                className="hud-select"
                value={venue.id}
                onChange={(e) => handleSwitchVenue(e.target.value)}
                aria-label="Select venue"
              >
                {availableVenues.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={13}
                strokeWidth={1.75}
                className="hud-select-chevron"
              />
            </div>
          </div>

          {/* Center: Camera Mode, FOV, Seat Coloring & Metric */}
          <div className="top-bar-group top-bar-group--center">
            <div className="segmented" role="group" aria-label="Camera mode">
              <button
                type="button"
                className={`seg-btn ${cameraMode === 'overview' ? 'is-active' : ''}`}
                onClick={() => handleCameraModeChange('overview')}
                aria-pressed={cameraMode === 'overview'}
              >
                <Compass size={12} strokeWidth={1.75} />
                <span>Overview</span>
              </button>
              <button
                type="button"
                className={`seg-btn ${cameraMode === 'seat-pov' ? 'is-active' : ''}`}
                onClick={() => handleCameraModeChange('seat-pov')}
                aria-pressed={cameraMode === 'seat-pov'}
              >
                <Eye size={12} strokeWidth={1.75} />
                <span>Seat POV</span>
              </button>
            </div>

            <div className="segmented" role="group" aria-label="Field of view">
              {FOV_OPTIONS.map((fov) => (
                <button
                  key={fov}
                  type="button"
                  className={`seg-btn seg-btn--tight ${
                    fovDeg === fov ? 'is-active' : ''
                  }`}
                  onClick={() => setFovDeg(fov)}
                  aria-pressed={fovDeg === fov}
                >
                  {fov}°
                </button>
              ))}
            </div>

            <div className="bar-divider" aria-hidden="true" />

            <div className="segmented" role="group" aria-label="Seat coloring mode">
              {(
                [
                  { id: 'architectural', label: 'Hall' },
                  { id: 'acoustic-heatmap', label: 'Acoustics' },
                ] as ReadonlyArray<{ id: SeatColorMode; label: string }>
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`seg-btn ${
                    seatColorMode === item.id ? 'is-active' : ''
                  }`}
                  onClick={() => setSeatColorMode(item.id)}
                  aria-pressed={seatColorMode === item.id}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {seatColorMode === 'acoustic-heatmap' && (
              <div className="hud-select-wrap">
                <select
                  className="hud-select hud-select--metric"
                  value={heatmapMetric}
                  onChange={(e) =>
                    setHeatmapMetric(e.target.value as AcousticHeatmapMetric)
                  }
                  aria-label="Acoustic heatmap metric"
                >
                  <option value="overallScore">Score</option>
                  <option value="c80Db">C80</option>
                  <option value="drrDb">DRR</option>
                  <option value="rt60MidSec">RT60</option>
                  <option value="warmth">Warmth</option>
                </select>
                <ChevronDown
                  size={12}
                  strokeWidth={1.75}
                  className="hud-select-chevron"
                />
              </div>
            )}
          </div>

          {/* Right: Command Bar Trigger, Sound Rays, Copy Link, Graphics, About */}
          <div className="top-bar-group top-bar-group--right">
            <button
              type="button"
              className="query-trigger-btn"
              onClick={() => {
                setHeightsOpen(false);
                setGraphicsOpen(false);
                setInfoOpen(false);
                setQueryOpen(true);
              }}
              aria-label="Open natural-language command bar"
            >
              <Search size={13} strokeWidth={1.75} />
              <span className="btn-label-hide-md">Search</span>
              <span className="kbd-cap">Ctrl K</span>
            </button>

            <button
              type="button"
              className={`hud-btn ${crowdMode === 'full' ? 'is-active' : ''}`}
              onClick={() =>
                setCrowdMode((prev) => (prev === 'full' ? 'empty' : 'full'))
              }
              aria-pressed={crowdMode === 'full'}
              aria-label={`Seated crowd: ${crowdMode === 'full' ? 'full house' : 'empty hall'}`}
              title={`Seated audience: ${
                crowdMode === 'full' ? 'Full house (~92%)' : 'Empty hall'
              } — click to toggle`}
            >
              <Users size={13} strokeWidth={1.75} />
              <span className="btn-label-hide-md">
                {crowdMode === 'full' ? 'Crowd' : 'Empty'}
              </span>
            </button>

            <button
              type="button"
              data-heights-trigger="true"
              className={`hud-btn ${
                heightsOpen ||
                sightlineHeights.viewerHeightCm !== DEFAULT_VIEWER_HEIGHT_CM ||
                sightlineHeights.crowdHeightCm !== DEFAULT_CROWD_HEIGHT_CM
                  ? 'is-active'
                  : ''
              }`}
              onClick={() => {
                setQueryOpen(false);
                setGraphicsOpen(false);
                setInfoOpen(false);
                setHeightsOpen((prev) => !prev);
              }}
              aria-haspopup="dialog"
              aria-expanded={heightsOpen}
              aria-label={`Viewer and crowd heights (${sightlineHeights.viewerHeightCm} cm / ${sightlineHeights.crowdHeightCm} cm)`}
              title={`Your height: ${sightlineHeights.viewerHeightCm} cm · Dummy avg: ${sightlineHeights.crowdHeightCm} cm`}
            >
              <Ruler size={13} strokeWidth={1.75} />
              <span className="btn-label-hide-md mono">
                {sightlineHeights.viewerHeightCm ===
                sightlineHeights.crowdHeightCm
                  ? `${sightlineHeights.viewerHeightCm} cm`
                  : `${sightlineHeights.viewerHeightCm}/${sightlineHeights.crowdHeightCm}`}
              </span>
            </button>

            <button
              type="button"
              className={`hud-btn ${showRays ? 'is-active' : ''}`}
              onClick={() => setShowRays((prev) => !prev)}
              aria-pressed={showRays}
              aria-label="Sound Rays"
              title="Toggle volumetric 3D acoustic wavefront rays"
            >
              <Sparkles size={13} strokeWidth={1.75} />
              <span className="btn-label-hide-md">Sound Rays</span>
            </button>

            <button
              type="button"
              className={`hud-btn ${linkCopied ? 'hud-btn--emerald is-active' : ''}`}
              onClick={handleCopyLink}
              aria-label="Copy shareable seat link"
            >
              {linkCopied ? (
                <Check size={13} strokeWidth={2} />
              ) : (
                <Link2 size={13} strokeWidth={1.75} />
              )}
              <span className="btn-label-hide-md">
                {linkCopied ? 'Copied' : 'Copy Link'}
              </span>
            </button>

            <button
              type="button"
              data-graphics-trigger="true"
              className={`hud-btn ${graphicsOpen ? 'is-active' : ''}`}
              onClick={() => {
                setQueryOpen(false);
                setHeightsOpen(false);
                setInfoOpen(false);
                setGraphicsOpen((prev) => !prev);
              }}
              aria-expanded={graphicsOpen}
              aria-label="Graphics settings and performance telemetry"
            >
              <SlidersHorizontal size={13} strokeWidth={1.75} />
              <span className="btn-label-hide-md">Graphics</span>
            </button>

            <button
              type="button"
              className={`hud-btn hud-btn--info ${infoOpen ? 'is-active' : ''}`}
              onClick={() => {
                setQueryOpen(false);
                setHeightsOpen(false);
                setGraphicsOpen(false);
                setInfoOpen((prev) => !prev);
              }}
              aria-haspopup="dialog"
              aria-expanded={infoOpen}
              aria-label="About Stadium Viz"
              title="About Stadium Viz"
            >
              <Info size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>

            <SightlineHeightsPopover
              isOpen={heightsOpen}
              onClose={() => setHeightsOpen(false)}
              heights={sightlineHeights}
              cameraMode={cameraMode}
              crowdMode={crowdMode}
              onChangeHeights={(patch) =>
                setSightlineHeights((prev) => ({ ...prev, ...patch }))
              }
              onResetHeights={() =>
                setSightlineHeights({ ...DEFAULT_SIGHTLINE_HEIGHTS })
              }
              onShowCrowd={() => setCrowdMode('full')}
              onEnterSeatPov={() => {
                handleCameraModeChange('seat-pov');
                setHeightsOpen(false);
              }}
            />

            <GraphicsPopover
              isOpen={graphicsOpen}
              onClose={() => setGraphicsOpen(false)}
              settings={graphicsSettings}
              telemetry={telemetry}
              onChangeSettings={(patch) =>
                setGraphicsSettings((prev) => ({ ...prev, ...patch }))
              }
            />
          </div>
        </header>

        {/* Middle Flex Workspace: Center Stack + Left Seat Map + Right Inspector */}
        <div className="hud-workspace">
          {/* Top-center floating notifications, multi-match switcher, and hover chip */}
          <div className="hud-center-stack">
            {outcomeBanner ? (
              <div
                className={`outcome-banner hud-surface hud-interactive ${
                  outcomeBanner.kind === 'warning'
                    ? 'outcome-banner--warning'
                    : ''
                }`}
                role="status"
              >
                <span className="outcome-banner-text">
                  {outcomeBanner.summary}
                </span>
                <button
                  type="button"
                  className="hud-btn hud-btn--icon"
                  style={{ width: 22, height: 22 }}
                  onClick={() => setOutcomeBanner(null)}
                  aria-label="Dismiss notification"
                >
                  <X size={12} strokeWidth={1.75} />
                </button>
              </div>
            ) : (
              hoveredSeat && (
                <div className="hover-seat-pill hud-surface" aria-hidden="true">
                  <span className="hover-seat-id mono">{hoveredSeat.id}</span>
                  <span>{hoveredSeat.label}</span>
                  <span className="hover-seat-meta mono">
                    {hoveredSeat.sightline.distanceToStageM.toFixed(1)} m
                  </span>
                </div>
              )
            )}

            {searchMatches && searchMatches.seats.length > 1 && (
              <div
                className="search-matches-strip hud-surface hud-interactive"
                role="region"
                aria-label="Highlighted seat matches"
              >
                <span className="search-matches-badge">
                  <span
                    className="rays-legend-dot"
                    style={{ background: '#2dd4bf', color: '#2dd4bf' }}
                  />
                  <span>
                    {searchMatches.seats.length} matches for &ldquo;
                    {searchMatches.query}&rdquo;
                  </span>
                </span>
                <div className="search-matches-chips">
                  {searchMatches.seats.map((matchSeat) => (
                    <button
                      key={matchSeat.id}
                      type="button"
                      className={`search-match-chip ${
                        selectedSeatId === matchSeat.id ? 'is-active' : ''
                      }`}
                      onClick={() => handleSelectSeatAndFly(matchSeat.id, true)}
                      title={`View ${matchSeat.label} (${matchSeat.sightline.distanceToStageM.toFixed(1)} m)`}
                    >
                      <span className="mono">{matchSeat.id}</span>
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="hud-btn hud-btn--icon"
                  style={{ width: 22, height: 22 }}
                  onClick={() => setSearchMatches(null)}
                  aria-label="Clear highlighted matches"
                  title="Clear highlighted seat matches"
                >
                  <X size={12} strokeWidth={1.75} />
                </button>
              </div>
            )}
          </div>

          {/* Floating Sound Rays Wavefront Legend when Sound Rays are visible */}
          {showRays && (
            <div className="rays-legend-pill hud-surface" aria-label="Sound rays legend">
              <span className="rays-legend-item">
                <span className="rays-legend-dot" style={{ background: '#34d399', color: '#34d399' }} />
                Direct Path
              </span>
              <span className="rays-legend-item">
                <span className="rays-legend-dot" style={{ background: '#fbbf24', color: '#fbbf24' }} />
                {venue.canopy !== null
                  ? 'Early Canopy / Walls (<45 ms)'
                  : 'Early Reflections (<45 ms)'}
              </span>
              <span className="rays-legend-item">
                <span className="rays-legend-dot" style={{ background: '#38bdf8', color: '#38bdf8' }} />
                Late Reverb
              </span>
            </div>
          )}

          {/* Left Collapsible Panel: Synchronized 2D Seat Map */}
          <SeatMap2D
            venue={venue}
            selectedSeatId={selectedSeatId}
            hoveredSeatId={hoveredSeatId}
            compareSeatAId={compareSeatAId}
            compareSeatBId={compareSeatBId}
            highlightedSeatIds={highlightedSeatIds}
            seatColorMode={seatColorMode}
            heatmapMetric={heatmapMetric}
            heatmap={heatmap}
            onSelectSeat={handleSelectSeatFromMap}
            onHoverSeat={setHoveredSeatId}
            collapsed={leftCollapsed}
            onToggleCollapse={handleToggleLeftCollapse}
          />

          {/* Right Collapsible Panel: Deep ISO 3382-1 Acoustic Inspector */}
          <AcousticInspector
            seat={selectedSeat}
            analysis={validSeatAnalysis}
            isSimulating={isSimulatingSeat}
            simulationError={simulationError}
            compareSeatA={compareSeatA}
            compareSeatB={compareSeatB}
            compareAnalysisA={compareAnalysisA}
            compareAnalysisB={compareAnalysisB}
            onPinSeatA={handlePinSeatA}
            onPinSeatB={handlePinSeatB}
            onClearCompare={handleClearCompare}
            onSelectCompareSeat={handleSelectCompareSeat}
            onSwapCompare={handleSwapCompare}
            collapsed={rightCollapsed}
            onToggleCollapse={handleToggleRightCollapse}
          />
        </div>

        {/* Bottom Architectural Dock: Multi-Stem Audio Deck + Venue Acoustics Drawer */}
        <AudioDeck
          venue={venue}
          playbackState={playbackState}
          activePublicTrackId={activePublicTrackId}
          activePresetId={activePresetId}
          acousticConfig={acousticConfig}
          uploadError={uploadError}
          isDecodingUpload={isDecodingUpload}
          spectrumCanvasRef={spectrumCanvasRef}
          onSelectPublicTrack={handleSelectPublicTrack}
          onUploadFile={(file) => {
            void handleUploadFile(file);
          }}
          onDismissUploadError={() => setUploadError(null)}
          onTogglePlay={() => {
            void handleTogglePlay();
          }}
          onSeek={handleSeek}
          onToggleBypass={handleToggleBypass}
          onVolumeChange={handleVolumeChange}
          onApplyPreset={handleApplyPreset}
          onUpdateAcousticConfig={handleUpdateAcousticConfig}
        />

        {/* Ctrl+K / Natural-Language Command Bar */}
        <QueryBar
          isOpen={queryOpen}
          onClose={() => setQueryOpen(false)}
          queryContext={queryContext}
          onExecuteIntent={handleExecuteIntent}
          onSelectSeatById={(seatId) => {
            setSearchMatches(null);
            handleSelectSeatAndFly(seatId, true);
          }}
        />
      </div>

      {/* About / Info Dialog (root stacking context above HUD & viewport banners) */}
      <InfoModal
        isOpen={infoOpen}
        onClose={() => setInfoOpen(false)}
        venues={availableVenues}
        activeVenueId={venue.id}
      />
    </div>
  );
}
