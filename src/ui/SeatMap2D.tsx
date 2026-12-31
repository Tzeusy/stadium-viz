import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Layers,
  Map as MapIcon,
  Maximize2,
  Minus,
  Plus,
} from 'lucide-react';
import type { SeatHeatmapScore, VenueAcousticHeatmap } from '../acoustics';
import type { AcousticHeatmapMetric, SeatColorMode } from '../engine';
import type { Seat, SightlineQuality, VenueDefinition } from '../venues/types';
import {
  buildVenueElevationLevels,
  computeGhostReferenceSeats,
  resolveLevelForSeat,
  stepElevationLevel,
  type SeatMapLevelGroup,
} from './seatMapLevels';
import {
  DEFAULT_ZOOM_STATE,
  MAX_ZOOM,
  MIN_ZOOM,
  clientPointToSvg,
  computeOptimalDotRadius,
  computeZoomedViewBox,
  panZoomState,
  zoomAroundPoint,
  type SeatMapZoomState,
} from './seatMapZoom';

const ZOOM_BUTTON_STEP = 1.4;
const DOUBLE_CLICK_ZOOM = 2.5;
const DRAG_THRESHOLD_PX = 4;

export type SeatMapViewMode = 'level' | 'all';

export interface SeatMap2DProps {
  readonly venue: VenueDefinition;
  readonly selectedSeatId: string | null;
  readonly hoveredSeatId: string | null;
  readonly compareSeatAId: string | null;
  readonly compareSeatBId: string | null;
  readonly highlightedSeatIds?: readonly string[];
  readonly seatColorMode: SeatColorMode;
  readonly heatmapMetric: AcousticHeatmapMetric;
  readonly heatmap: VenueAcousticHeatmap | null;
  readonly onSelectSeat: (seatId: string) => void;
  readonly onHoverSeat: (seatId: string | null) => void;
  readonly collapsed: boolean;
  readonly onToggleCollapse: () => void;
  /** Optional initial display mode (defaults to 'level' so multi-floor maps never stack). */
  readonly initialViewMode?: SeatMapViewMode;
}

interface SvgProjection {
  readonly svgW: number;
  readonly svgH: number;
  readonly toSvg: (nx: number, ny: number) => { readonly cx: number; readonly cy: number };
  readonly stageRect: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly stageRx: number;
}

const HEATMAP_STOPS: ReadonlyArray<readonly [number, number, number]> = [
  [30, 27, 75], // #1e1b4b
  [15, 118, 110], // #0f766e
  [16, 185, 129], // #10b981
  [234, 179, 8], // #eab308
  [254, 240, 138], // #fef08a
];

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function sampleHeatmapHex(t01: number): string {
  const t = clamp01(t01);
  const segCount = HEATMAP_STOPS.length - 1;
  const scaled = t * segCount;
  const idx = Math.min(segCount - 1, Math.floor(scaled));
  const localT = scaled - idx;
  const c0 = HEATMAP_STOPS[idx]!;
  const c1 = HEATMAP_STOPS[idx + 1]!;
  const r = Math.round(c0[0] + (c1[0] - c0[0]) * localT);
  const g = Math.round(c0[1] + (c1[1] - c0[1]) * localT);
  const b = Math.round(c0[2] + (c1[2] - c0[2]) * localT);
  return `rgb(${r}, ${g}, ${b})`;
}

function normalizeHeatmapMetric(
  score: SeatHeatmapScore,
  heatmap: VenueAcousticHeatmap,
  metric: AcousticHeatmapMetric,
): number {
  switch (metric) {
    case 'overallScore':
      return clamp01(
        (score.overallScore - heatmap.minScore) /
          Math.max(1, heatmap.maxScore - heatmap.minScore),
      );
    case 'c80Db':
      return clamp01((score.c80Db + 4) / 12);
    case 'drrDb':
      return clamp01((score.drrDb + 10) / 16);
    case 'rt60MidSec':
      return clamp01((score.rt60MidSec - 0.8) / 1.7);
    case 'warmth':
      return clamp01((score.warmth - 0.7) / 0.7);
  }
}

function brightenHex(hex: string, factor = 1.45): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return '#9c4c57';
  const r = Math.min(255, Math.round(parseInt(clean.slice(0, 2), 16) * factor));
  const g = Math.min(255, Math.round(parseInt(clean.slice(2, 4), 16) * factor));
  const b = Math.min(255, Math.round(parseInt(clean.slice(4, 6), 16) * factor));
  return `rgb(${r}, ${g}, ${b})`;
}

function formatSightlineLabel(quality: SightlineQuality): string {
  switch (quality) {
    case 'unobstructed':
      return 'Unobstructed';
    case 'elevated':
      return 'Elevated';
    case 'side-angle':
      return 'Side Angle';
    case 'rear-stage':
      return 'Rear Stage';
    case 'under-balcony':
      return 'Under Balcony';
  }
}

function formatMetricLabel(metric: AcousticHeatmapMetric): string {
  switch (metric) {
    case 'overallScore':
      return 'Score';
    case 'c80Db':
      return 'Clarity C80';
    case 'drrDb':
      return 'DRR';
    case 'rt60MidSec':
      return 'RT60';
    case 'warmth':
      return 'Warmth';
  }
}

function buildSvgProjection(
  venue: VenueDefinition,
  bounds: {
    readonly minX: number;
    readonly maxX: number;
    readonly minY: number;
    readonly maxY: number;
    readonly stageHalfW: number;
    readonly stageMinY: number;
    readonly stageMaxY: number;
  },
  svgW: number,
  svgH: number,
  padX: number,
  padY: number,
): SvgProjection {
  const spanX = Math.max(0.15, bounds.maxX - bounds.minX);
  const spanY = Math.max(0.15, bounds.maxY - bounds.minY);
  const scale = Math.min((svgW - padX * 2) / spanX, (svgH - padY * 2) / spanY);
  const offsetX = (svgW - spanX * scale) * 0.5;
  const offsetY = (svgH - spanY * scale) * 0.5;

  const toSvg = (nx: number, ny: number) => ({
    cx: offsetX + (nx - bounds.minX) * scale,
    cy: offsetY + (ny - bounds.minY) * scale,
  });

  const stageTopLeft = toSvg(0.5 - bounds.stageHalfW, bounds.stageMinY);
  const stageBotRight = toSvg(0.5 + bounds.stageHalfW, bounds.stageMaxY);
  const stageWidth = Math.max(32, stageBotRight.cx - stageTopLeft.cx);
  const stageHeight = Math.max(14, stageBotRight.cy - stageTopLeft.cy);
  const stageRx =
    venue.architecture.stageShape === 'semi-circular' ||
    venue.architecture.stageShape === 'in-the-round'
      ? Math.min(stageWidth * 0.35, 20)
      : 4.5;

  return {
    svgW,
    svgH,
    toSvg,
    stageRect: {
      x: stageTopLeft.cx,
      y: stageTopLeft.cy,
      width: stageWidth,
      height: stageHeight,
    },
    stageRx,
  };
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

const StageGraphic = memo(function StageGraphic({
  projection,
  isProscenium,
  compact = false,
  zoomScale = 1,
}: {
  readonly projection: SvgProjection;
  readonly isProscenium: boolean;
  readonly compact?: boolean;
  readonly zoomScale?: number;
}) {
  const { stageRect, stageRx } = projection;
  const wingLen = compact ? 7 : 10;
  const invScale = 1 / Math.sqrt(Math.max(1, zoomScale));
  return (
    <g>
      <rect
        x={stageRect.x}
        y={stageRect.y}
        width={stageRect.width}
        height={stageRect.height}
        rx={stageRx}
        fill="rgba(217, 165, 84, 0.14)"
        stroke="rgba(217, 165, 84, 0.45)"
        strokeWidth={1 * invScale}
      />
      {isProscenium && (
        <>
          <line
            x1={stageRect.x - wingLen}
            y1={stageRect.y + stageRect.height - 2.5}
            x2={stageRect.x + 2}
            y2={stageRect.y + stageRect.height - 2.5}
            stroke="rgba(240, 194, 118, 0.85)"
            strokeWidth={(compact ? 2 : 2.5) * invScale}
            strokeLinecap="round"
          />
          <line
            x1={stageRect.x + stageRect.width - 2}
            y1={stageRect.y + stageRect.height - 2.5}
            x2={stageRect.x + stageRect.width + wingLen}
            y2={stageRect.y + stageRect.height - 2.5}
            stroke="rgba(240, 194, 118, 0.85)"
            strokeWidth={(compact ? 2 : 2.5) * invScale}
            strokeLinecap="round"
          />
        </>
      )}
      <text
        x={stageRect.x + stageRect.width * 0.5}
        y={stageRect.y + stageRect.height * 0.5 + (compact ? 2.5 : 3)}
        textAnchor="middle"
        fill="rgba(240, 194, 118, 0.82)"
        fontSize={compact ? 7 : 8.5}
        fontWeight={600}
        letterSpacing="0.14em"
        pointerEvents="none"
      >
        STAGE
      </text>
    </g>
  );
});

const SeatDotsLayer = memo(function SeatDotsLayer({
  seats,
  projection,
  dotRadius,
  seatColorMode,
  heatmap,
  heatmapMetric,
  fabricFill,
  highlightedSeatSet,
}: {
  readonly seats: readonly Seat[];
  readonly projection: SvgProjection;
  readonly dotRadius: number;
  readonly seatColorMode: SeatColorMode;
  readonly heatmap: VenueAcousticHeatmap | null;
  readonly heatmapMetric: AcousticHeatmapMetric;
  readonly fabricFill: string;
  readonly highlightedSeatSet: ReadonlySet<string>;
}) {
  const hasHighlights = highlightedSeatSet.size > 0;
  return (
    <>
      {seats.map((seat) => {
        const { cx, cy } = projection.toSvg(seat.map2D.x, seat.map2D.y);
        let fill = fabricFill;
        if (seatColorMode === 'acoustic-heatmap' && heatmap) {
          const score = heatmap.seats[seat.id];
          fill = score
            ? sampleHeatmapHex(
                normalizeHeatmapMetric(score, heatmap, heatmapMetric),
              )
            : '#334155';
        }
        const isHighlighted = highlightedSeatSet.has(seat.id);
        return (
          <circle
            key={seat.id}
            data-seat-id={seat.id}
            cx={cx}
            cy={cy}
            r={dotRadius}
            fill={fill}
            opacity={isHighlighted ? 1 : hasHighlights ? 0.42 : 0.88}
            className="seatmap-dot"
          />
        );
      })}
    </>
  );
});

const GhostReferenceLayer = memo(function GhostReferenceLayer({
  seats,
  projection,
  dotRadius,
}: {
  readonly seats: readonly Seat[];
  readonly projection: SvgProjection;
  readonly dotRadius: number;
}) {
  if (seats.length === 0) return null;
  const ghostRadius = Math.min(
    dotRadius * 0.85,
    Math.max(0.55, Number((dotRadius * 0.65).toFixed(2))),
  );
  return (
    <g
      className="seatmap-ghost-layer"
      pointerEvents="none"
      aria-hidden="true"
    >
      {seats.map((seat) => {
        const { cx, cy } = projection.toSvg(seat.map2D.x, seat.map2D.y);
        return (
          <circle
            key={`ghost-${seat.id}`}
            cx={cx}
            cy={cy}
            r={ghostRadius}
            fill="rgba(217, 165, 84, 0.16)"
          />
        );
      })}
    </g>
  );
});

function PriorityRingsOverlay({
  projection,
  dotRadius,
  visibleTierIds,
  highlightedSeats,
  selectedSeatObj,
  hoveredSeatObj,
  compareAObj,
  compareBObj,
  compact = false,
  zoomScale = 1,
}: {
  readonly projection: SvgProjection;
  readonly dotRadius: number;
  readonly visibleTierIds: ReadonlySet<string>;
  readonly highlightedSeats: readonly Seat[];
  readonly selectedSeatObj: Seat | null;
  readonly hoveredSeatObj: Seat | null;
  readonly compareAObj: Seat | null;
  readonly compareBObj: Seat | null;
  readonly compact?: boolean;
  readonly zoomScale?: number;
}) {
  const invScale = 1 / Math.sqrt(Math.max(1, zoomScale));
  const ringPad = (compact ? 2.6 : 3.2) * invScale;
  const selectedPad = (compact ? 3.5 : 4.4) * invScale;
  const matchStroke = (compact ? 1.4 : 1.75) * invScale;
  const compareStroke = (compact ? 1.5 : 1.8) * invScale;
  const selectedStroke = (compact ? 1.45 : 1.7) * invScale;
  const hoverStroke = (compact ? 1.25 : 1.4) * invScale;
  const labelFontSize = (compact ? 8 : 9) * invScale;
  const labelOffset = (compact ? 3.5 : 5) * invScale;
  const matchCoreRadius = Math.max(1.8 * invScale, dotRadius * 0.92);
  const selectedCoreRadius = Math.max(1.8 * invScale, dotRadius * 0.9);

  return (
    <g pointerEvents="none">
      {highlightedSeats.map((matchSeat) => {
        if (
          matchSeat.id === selectedSeatObj?.id ||
          !visibleTierIds.has(matchSeat.tierId)
        ) {
          return null;
        }
        const pt = projection.toSvg(matchSeat.map2D.x, matchSeat.map2D.y);
        return (
          <g key={`match-${matchSeat.id}`}>
            <circle
              cx={pt.cx}
              cy={pt.cy}
              r={dotRadius + selectedPad}
              fill="rgba(45, 212, 191, 0.22)"
              stroke="#2dd4bf"
              strokeWidth={matchStroke}
            />
            <circle
              cx={pt.cx}
              cy={pt.cy}
              r={matchCoreRadius}
              fill="#2dd4bf"
            />
          </g>
        );
      })}

      {compareAObj &&
        visibleTierIds.has(compareAObj.tierId) && (() => {
          const pt = projection.toSvg(compareAObj.map2D.x, compareAObj.map2D.y);
          return (
            <g>
              <circle
                cx={pt.cx}
                cy={pt.cy}
                r={dotRadius + ringPad}
                fill="none"
                stroke="#45c4e8"
                strokeWidth={compareStroke}
              />
              <text
                x={pt.cx}
                y={pt.cy - dotRadius - labelOffset}
                textAnchor="middle"
                fill="#45c4e8"
                fontSize={labelFontSize}
                fontWeight={700}
              >
                A
              </text>
            </g>
          );
        })()}

      {compareBObj &&
        visibleTierIds.has(compareBObj.tierId) && (() => {
          const pt = projection.toSvg(compareBObj.map2D.x, compareBObj.map2D.y);
          return (
            <g>
              <circle
                cx={pt.cx}
                cy={pt.cy}
                r={dotRadius + ringPad}
                fill="none"
                stroke="#f472b6"
                strokeWidth={compareStroke}
              />
              <text
                x={pt.cx}
                y={pt.cy - dotRadius - labelOffset}
                textAnchor="middle"
                fill="#f472b6"
                fontSize={labelFontSize}
                fontWeight={700}
              >
                B
              </text>
            </g>
          );
        })()}

      {selectedSeatObj &&
        visibleTierIds.has(selectedSeatObj.tierId) && (() => {
          const pt = projection.toSvg(
            selectedSeatObj.map2D.x,
            selectedSeatObj.map2D.y,
          );
          return (
            <g>
              <circle
                cx={pt.cx}
                cy={pt.cy}
                r={dotRadius + selectedPad}
                fill="rgba(253, 224, 71, 0.16)"
                stroke="#fde047"
                strokeWidth={selectedStroke}
              />
              <circle
                cx={pt.cx}
                cy={pt.cy}
                r={selectedCoreRadius}
                fill="#fde047"
              />
            </g>
          );
        })()}

      {hoveredSeatObj &&
        hoveredSeatObj.id !== selectedSeatObj?.id &&
        visibleTierIds.has(hoveredSeatObj.tierId) && (() => {
          const pt = projection.toSvg(
            hoveredSeatObj.map2D.x,
            hoveredSeatObj.map2D.y,
          );
          return (
            <circle
              cx={pt.cx}
              cy={pt.cy}
              r={dotRadius + ringPad}
              fill="none"
              stroke="#fff7d6"
              strokeWidth={hoverStroke}
            />
          );
        })()}
    </g>
  );
}

const MiniLevelPlanCard = memo(function MiniLevelPlanCard({
  venueName,
  isProscenium,
  level,
  projection,
  seatColorMode,
  heatmap,
  heatmapMetric,
  fabricFill,
  highlightedSeats,
  highlightedSeatSet,
  selectedSeatObj,
  hoveredSeatObj,
  compareAObj,
  compareBObj,
  matchCount,
  hasSelected,
  collapsed,
  onFocusLevel,
  onSelectSeat,
  onHoverSeat,
}: {
  readonly venueName: string;
  readonly isProscenium: boolean;
  readonly level: SeatMapLevelGroup;
  readonly projection: SvgProjection;
  readonly seatColorMode: SeatColorMode;
  readonly heatmap: VenueAcousticHeatmap | null;
  readonly heatmapMetric: AcousticHeatmapMetric;
  readonly fabricFill: string;
  readonly highlightedSeats: readonly Seat[];
  readonly highlightedSeatSet: ReadonlySet<string>;
  readonly selectedSeatObj: Seat | null;
  readonly hoveredSeatObj: Seat | null;
  readonly compareAObj: Seat | null;
  readonly compareBObj: Seat | null;
  readonly matchCount: number;
  readonly hasSelected: boolean;
  readonly collapsed: boolean;
  readonly onFocusLevel: (levelIndex: number) => void;
  readonly onSelectSeat: (seatId: string) => void;
  readonly onHoverSeat: (seatId: string | null) => void;
}) {
  const dotRadius = useMemo(
    () => computeOptimalDotRadius(level.seats, projection.toSvg, true),
    [level.seats, projection],
  );
  const tierIdSet = useMemo(() => new Set(level.tierIds), [level.tierIds]);

  return (
    <section
      className={`mini-level-card ${hasSelected ? 'is-selected-level' : ''} ${
        matchCount > 0 ? 'has-matches' : ''
      }`}
      data-level-index={level.levelIndex}
      aria-label={`${level.badge} ${level.name} (${level.elevationRangeLabel})`}
    >
      <button
        type="button"
        className="mini-level-header"
        onClick={() => onFocusLevel(level.levelIndex)}
        title={`Focus ${level.badge} · ${level.name} (${level.elevationRangeLabel})`}
        tabIndex={collapsed ? -1 : 0}
      >
        <span className="mini-level-title-wrap">
          <span className="level-badge-pill">{level.badge}</span>
          <span className="mini-level-name">{level.name}</span>
        </span>
        <span className="mini-level-meta">
          {matchCount > 0 && (
            <span className="tier-tab-match-badge">{matchCount}</span>
          )}
          <span className="mono mini-level-elev">
            {level.elevationShortLabel}
          </span>
          <Maximize2 size={10} strokeWidth={1.9} className="mini-level-focus-icon" />
        </span>
      </button>

      <div className="mini-level-svg-wrap">
        <svg
          className="seatmap-svg seatmap-svg--mini"
          viewBox={`0 0 ${projection.svgW} ${projection.svgH}`}
          role="img"
          aria-label={`${venueName} ${level.badge} ${level.name} floor plan`}
          onPointerLeave={() => onHoverSeat(null)}
        >
          <StageGraphic
            projection={projection}
            isProscenium={isProscenium}
            compact
          />
          <g
            onPointerMove={(e) => {
              const target = e.target as SVGElement | null;
              const seatId = target?.dataset?.seatId ?? null;
              if (seatId && seatId !== hoveredSeatObj?.id) {
                onHoverSeat(seatId);
              }
            }}
            onClick={(e) => {
              const target = e.target as SVGElement | null;
              const seatId = target?.dataset?.seatId ?? null;
              if (seatId) {
                onSelectSeat(seatId);
              }
            }}
          >
            <SeatDotsLayer
              seats={level.seats}
              projection={projection}
              dotRadius={dotRadius}
              seatColorMode={seatColorMode}
              heatmap={heatmap}
              heatmapMetric={heatmapMetric}
              fabricFill={fabricFill}
              highlightedSeatSet={highlightedSeatSet}
            />
          </g>
          <PriorityRingsOverlay
            projection={projection}
            dotRadius={dotRadius}
            visibleTierIds={tierIdSet}
            highlightedSeats={highlightedSeats}
            selectedSeatObj={selectedSeatObj}
            hoveredSeatObj={hoveredSeatObj}
            compareAObj={compareAObj}
            compareBObj={compareBObj}
            compact
          />
        </svg>
      </div>
    </section>
  );
});

export const SeatMap2D = memo(function SeatMap2D({
  venue,
  selectedSeatId,
  hoveredSeatId,
  compareSeatAId,
  compareSeatBId,
  highlightedSeatIds = [],
  seatColorMode,
  heatmapMetric,
  heatmap,
  onSelectSeat,
  onHoverSeat,
  collapsed,
  onToggleCollapse,
  initialViewMode = 'level',
}: SeatMap2DProps) {
  const levels = useMemo(() => buildVenueElevationLevels(venue), [venue]);
  const levelsTopDown = useMemo(() => [...levels].reverse(), [levels]);
  const isMultiLevel = levels.length > 1;

  const seatById = useMemo(() => {
    const map = new Map<string, Seat>();
    for (const s of venue.seats) {
      map.set(s.id, s);
    }
    return map;
  }, [venue]);

  const defaultLevelIndex = useMemo(() => {
    const defSeat = seatById.get(venue.defaultSeatId);
    const resolved = resolveLevelForSeat(levels, defSeat);
    return resolved?.levelIndex ?? levels[0]?.levelIndex ?? 0;
  }, [venue.defaultSeatId, seatById, levels]);

  const [viewMode, setViewMode] = useState<SeatMapViewMode>(
    isMultiLevel ? initialViewMode : 'level',
  );
  const [activeLevelIndex, setActiveLevelIndex] = useState<number>(() => {
    const initialSeat =
      (selectedSeatId ? seatById.get(selectedSeatId) : undefined) ??
      seatById.get(venue.defaultSeatId);
    const resolved = resolveLevelForSeat(levels, initialSeat);
    return resolved?.levelIndex ?? levels[0]?.levelIndex ?? 0;
  });
  const [activeSubTierId, setActiveSubTierId] = useState<string | null>(null);
  const [zoom, setZoom] = useState<SeatMapZoomState>(DEFAULT_ZOOM_STATE);
  const [isDragging, setIsDragging] = useState(false);
  const prevVenueIdRef = useRef<string>(venue.id);
  const prevSelectedSeatIdRef = useRef<string | null>(selectedSeatId);
  const viewModeRef = useRef<SeatMapViewMode>(viewMode);
  viewModeRef.current = viewMode;
  const singleSvgRef = useRef<SVGSVGElement | null>(null);
  const dragSessionRef = useRef<{
    readonly pointerId: number;
    readonly startClientX: number;
    readonly startClientY: number;
    readonly startZoom: SeatMapZoomState;
    readonly pxPerUnit: number;
    didDrag: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const highlightedSeats = useMemo(() => {
    const list: Seat[] = [];
    for (const id of highlightedSeatIds) {
      const s = seatById.get(id);
      if (s) list.push(s);
    }
    return list;
  }, [highlightedSeatIds, seatById]);

  const highlightedSeatSet = useMemo(
    () => new Set(highlightedSeats.map((s) => s.id)),
    [highlightedSeats],
  );

  const highlightedCountByTier = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of highlightedSeats) {
      counts.set(s.tierId, (counts.get(s.tierId) ?? 0) + 1);
    }
    return counts;
  }, [highlightedSeats]);

  const highlightedCountByLevel = useMemo(() => {
    const counts = new Map<number, number>();
    for (const s of highlightedSeats) {
      const lvl = resolveLevelForSeat(levels, s);
      if (lvl) {
        counts.set(lvl.levelIndex, (counts.get(lvl.levelIndex) ?? 0) + 1);
      }
    }
    return counts;
  }, [highlightedSeats, levels]);

  // Reset elevation selection on venue change to the default seat's level
  useEffect(() => {
    if (prevVenueIdRef.current === venue.id) return;
    prevVenueIdRef.current = venue.id;
    setViewMode(levels.length > 1 ? initialViewMode : 'level');
    setActiveLevelIndex(defaultLevelIndex);
    setActiveSubTierId(null);
  }, [venue.id, defaultLevelIndex, levels.length, initialViewMode]);

  // Auto-show unstacked All Levels when search highlights span >1 elevation
  useEffect(() => {
    if (highlightedSeats.length <= 1 || !isMultiLevel) return;
    const distinctLevels = new Set<number>();
    for (const s of highlightedSeats) {
      const lvl = resolveLevelForSeat(levels, s);
      if (lvl) distinctLevels.add(lvl.levelIndex);
    }
    if (distinctLevels.size > 1) {
      setViewMode('all');
      setActiveSubTierId(null);
    } else if (distinctLevels.size === 1) {
      const onlyLevel = Array.from(distinctLevels)[0]!;
      setActiveLevelIndex(onlyLevel);
      setActiveSubTierId(null);
    }
  }, [highlightedSeats, levels, isMultiLevel]);

  // Follow external seat selection only when selectedSeatId actually changes in single-level mode
  useEffect(() => {
    if (prevSelectedSeatIdRef.current === selectedSeatId) return;
    prevSelectedSeatIdRef.current = selectedSeatId;
    if (!selectedSeatId || viewModeRef.current !== 'level') return;
    const seat = seatById.get(selectedSeatId);
    if (!seat) return;
    const seatLevel = resolveLevelForSeat(levels, seat);
    if (!seatLevel) return;
    setActiveLevelIndex(seatLevel.levelIndex);
    setActiveSubTierId((prev) =>
      prev !== null && prev !== seat.tierId ? null : prev,
    );
  }, [selectedSeatId, seatById, levels]);

  const activeLevel = useMemo(
    () =>
      levels.find((l) => l.levelIndex === activeLevelIndex) ??
      levels[0] ??
      null,
    [levels, activeLevelIndex],
  );

  const handleSelectLevel = useCallback((levelIndex: number) => {
    setViewMode('level');
    setActiveLevelIndex(levelIndex);
    setActiveSubTierId(null);
  }, []);

  const handleStepLevel = useCallback(
    (direction: 'up' | 'down') => {
      const current = viewMode === 'all' ? null : activeLevelIndex;
      const next = stepElevationLevel(levels, current, direction);
      if (next !== null) {
        setViewMode('level');
        setActiveLevelIndex(next);
        setActiveSubTierId(null);
      }
    },
    [levels, viewMode, activeLevelIndex],
  );

  // Keyboard shortcuts: '[' (lower level) and ']' (higher level) when Seat Map is open
  useEffect(() => {
    if (collapsed || !isMultiLevel) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        isEditableTarget(event.target)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
      if (event.key === ']') {
        event.preventDefault();
        handleStepLevel('up');
      } else if (event.key === '[') {
        event.preventDefault();
        handleStepLevel('down');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [collapsed, isMultiLevel, handleStepLevel]);

  const activeSubTierMeta = useMemo(() => {
    if (!activeLevel || !activeSubTierId) return null;
    return activeLevel.tiers.find((t) => t.id === activeSubTierId) ?? null;
  }, [activeLevel, activeSubTierId]);

  const visibleSeats = useMemo(() => {
    if (viewMode === 'all') return venue.seats;
    if (!activeLevel) return venue.seats;
    if (activeSubTierMeta) {
      return activeLevel.seats.filter((s) => s.tierId === activeSubTierMeta.id);
    }
    return activeLevel.seats;
  }, [viewMode, venue.seats, activeLevel, activeSubTierMeta]);

  const visibleTierIdSet = useMemo(() => {
    if (activeSubTierMeta) {
      return new Set<string>([activeSubTierMeta.id]);
    }
    if (activeLevel) {
      return new Set<string>(activeLevel.tierIds);
    }
    return new Set<string>(venue.tiers.map((t) => t.id));
  }, [activeSubTierMeta, activeLevel, venue.tiers]);

  const ghostSeats = useMemo(() => {
    if (!isMultiLevel || viewMode !== 'level' || !activeLevel) return [];
    const baseGhost = computeGhostReferenceSeats(levels, activeLevel.levelIndex);
    if (activeSubTierMeta) {
      // Also softly show sibling tiers on the same floor when focused on a single sub-tier
      const sameFloorOthers = activeLevel.seats.filter(
        (s) => s.tierId !== activeSubTierMeta.id,
      );
      return sameFloorOthers.length > 0
        ? [...baseGhost, ...sameFloorOthers]
        : baseGhost;
    }
    return baseGhost;
  }, [isMultiLevel, viewMode, levels, activeLevel, activeSubTierMeta]);

  // Shared normalized venue bounds so every floor & mini-plan aligns pixel-for-pixel
  const { singleProjection, miniProjection } = useMemo(() => {
    const depthSpan = Math.max(
      1,
      venue.dimensions.maxZM - venue.dimensions.minZM,
    );
    const stageFrontY =
      (venue.stage.frontEdgeZ - venue.dimensions.minZM) / depthSpan;
    const stageBackY =
      (venue.stage.frontEdgeZ - venue.stage.depthM - venue.dimensions.minZM) /
      depthSpan;
    const stageHalfW = Math.min(
      0.46,
      (venue.stage.widthM / Math.max(1, venue.dimensions.widthM)) * 0.5,
    );

    const stageMinY = Math.min(stageBackY, stageFrontY);
    const stageMaxY = Math.max(stageBackY, stageFrontY);
    let minX = 0.5 - stageHalfW;
    let maxX = 0.5 + stageHalfW;
    let minY = stageMinY;
    let maxY = stageMaxY;

    for (const s of venue.seats) {
      if (s.map2D.x < minX) minX = s.map2D.x;
      if (s.map2D.x > maxX) maxX = s.map2D.x;
      if (s.map2D.y < minY) minY = s.map2D.y;
      if (s.map2D.y > maxY) maxY = s.map2D.y;
    }

    const bounds = {
      minX,
      maxX,
      minY,
      maxY,
      stageHalfW,
      stageMinY,
      stageMaxY,
    };

    const spanX = Math.max(0.15, maxX - minX);
    const spanY = Math.max(0.15, maxY - minY);
    const miniW = 228;
    const miniH = Math.max(
      116,
      Math.min(172, Math.round(miniW * (spanY / spanX) + 18)),
    );

    return {
      singleProjection: buildSvgProjection(venue, bounds, 276, 316, 14, 14),
      miniProjection: buildSvgProjection(venue, bounds, miniW, miniH, 10, 10),
    };
  }, [venue]);

  const fabricFill = useMemo(
    () => brightenHex(venue.architecture.palette.seatFabricHex, 1.55),
    [venue.architecture.palette.seatFabricHex],
  );

  const isSingleLevelView = !(viewMode === 'all' && isMultiLevel);
  const isZoomed = zoom.scale > MIN_ZOOM + 0.005;
  const canZoomIn = zoom.scale < MAX_ZOOM - 0.01;
  const canZoomOut = isZoomed;

  const singleDotRadius = useMemo(
    () =>
      isSingleLevelView
        ? computeOptimalDotRadius(visibleSeats, singleProjection.toSvg, false)
        : 2.2,
    [isSingleLevelView, visibleSeats, singleProjection],
  );

  const singleViewBox = useMemo(
    () =>
      computeZoomedViewBox(zoom, singleProjection.svgW, singleProjection.svgH),
    [zoom, singleProjection],
  );

  // Reset single-level zoom & pan cleanly on venue, elevation, sub-tier, or view-mode switch
  useEffect(() => {
    setZoom(DEFAULT_ZOOM_STATE);
    setIsDragging(false);
    dragSessionRef.current = null;
    suppressClickRef.current = false;
  }, [venue.id, activeLevelIndex, activeSubTierId, viewMode]);

  // Cursor-anchored wheel zoom with non-passive listener to prevent scroll hijacking
  useEffect(() => {
    if (!isSingleLevelView) return;
    const svg = singleSvgRef.current;
    if (!svg) return;

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const modeScale =
        event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 120 : 1;
      const deltaY = Math.max(-180, Math.min(180, event.deltaY * modeScale));
      if (deltaY === 0) return;

      const factor = Math.exp(-deltaY * 0.0022);
      const { clientX, clientY } = event;

      setZoom((prev) => {
        const vb = computeZoomedViewBox(
          prev,
          singleProjection.svgW,
          singleProjection.svgH,
        );
        const { svgX, svgY } = clientPointToSvg(clientX, clientY, rect, vb);
        const anchorX = Math.max(0, Math.min(singleProjection.svgW, svgX));
        const anchorY = Math.max(0, Math.min(singleProjection.svgH, svgY));
        const rawNext = prev.scale * factor;
        const nextScale =
          factor < 1 && rawNext < MIN_ZOOM + 0.04 ? MIN_ZOOM : rawNext;
        return zoomAroundPoint(
          prev,
          nextScale,
          anchorX,
          anchorY,
          singleProjection.svgW,
          singleProjection.svgH,
        );
      });
    };

    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [isSingleLevelView, singleProjection]);

  const handleZoomStep = useCallback(
    (direction: 'in' | 'out') => {
      setZoom((prev) => {
        const vb = computeZoomedViewBox(
          prev,
          singleProjection.svgW,
          singleProjection.svgH,
        );
        const centerX = vb.x + vb.width * 0.5;
        const centerY = vb.y + vb.height * 0.5;
        const rawNext =
          direction === 'in'
            ? prev.scale * ZOOM_BUTTON_STEP
            : prev.scale / ZOOM_BUTTON_STEP;
        const nextScale =
          direction === 'out' && rawNext < MIN_ZOOM + 0.06 ? MIN_ZOOM : rawNext;
        return zoomAroundPoint(
          prev,
          nextScale,
          centerX,
          centerY,
          singleProjection.svgW,
          singleProjection.svgH,
        );
      });
    },
    [singleProjection],
  );

  const handleResetZoom = useCallback(() => {
    setZoom(DEFAULT_ZOOM_STATE);
    setIsDragging(false);
    dragSessionRef.current = null;
  }, []);

  const handleSvgPointerDown = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      suppressClickRef.current = false;
      if (e.button !== 0 || zoom.scale <= MIN_ZOOM + 0.005) return;
      const svg = singleSvgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const { pxPerUnit } = clientPointToSvg(
        e.clientX,
        e.clientY,
        rect,
        singleViewBox,
      );
      dragSessionRef.current = {
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startZoom: zoom,
        pxPerUnit,
        didDrag: false,
      };
    },
    [zoom, singleViewBox],
  );

  const handleSvgPointerMove = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== e.pointerId) return;
      const dx = e.clientX - session.startClientX;
      const dy = e.clientY - session.startClientY;
      if (!session.didDrag) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
        session.didDrag = true;
        setIsDragging(true);
        onHoverSeat(null);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic pointer events without an active browser pointer
        }
      }
      setZoom(
        panZoomState(
          session.startZoom,
          -dx / session.pxPerUnit,
          -dy / session.pxPerUnit,
          singleProjection.svgW,
          singleProjection.svgH,
        ),
      );
    },
    [singleProjection, onHoverSeat],
  );

  const finishDragSession = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== e.pointerId) return;
      if (session.didDrag) {
        suppressClickRef.current = true;
        try {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Ignore pointer capture release errors
        }
        setIsDragging(false);
      }
      dragSessionRef.current = null;
    },
    [],
  );

  const handleSvgDoubleClick = useCallback(
    (e: ReactMouseEvent<SVGSVGElement>) => {
      const target = e.target as SVGElement | null;
      if (target?.dataset?.seatId) return;

      if (zoom.scale > MIN_ZOOM + 0.01) {
        setZoom(DEFAULT_ZOOM_STATE);
        return;
      }

      const svg = singleSvgRef.current;
      const rect = svg?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) {
        setZoom(
          zoomAroundPoint(
            DEFAULT_ZOOM_STATE,
            DOUBLE_CLICK_ZOOM,
            singleProjection.svgW * 0.5,
            singleProjection.svgH * 0.5,
            singleProjection.svgW,
            singleProjection.svgH,
          ),
        );
        return;
      }

      const { svgX, svgY } = clientPointToSvg(
        e.clientX,
        e.clientY,
        rect,
        singleViewBox,
      );
      const anchorX = Math.max(0, Math.min(singleProjection.svgW, svgX));
      const anchorY = Math.max(0, Math.min(singleProjection.svgH, svgY));
      setZoom(
        zoomAroundPoint(
          DEFAULT_ZOOM_STATE,
          DOUBLE_CLICK_ZOOM,
          anchorX,
          anchorY,
          singleProjection.svgW,
          singleProjection.svgH,
        ),
      );
    },
    [zoom.scale, singleProjection, singleViewBox],
  );

  const isProscenium = venue.architecture.stageShape === 'proscenium';

  const selectedSeatObj = selectedSeatId ? seatById.get(selectedSeatId) ?? null : null;
  const hoveredSeatObj = hoveredSeatId ? seatById.get(hoveredSeatId) ?? null : null;
  const compareAObj = compareSeatAId ? seatById.get(compareSeatAId) ?? null : null;
  const compareBObj = compareSeatBId ? seatById.get(compareSeatBId) ?? null : null;

  const selectedLevelIndex = resolveLevelForSeat(levels, selectedSeatObj)?.levelIndex ?? null;
  const compareALevelIndex = resolveLevelForSeat(levels, compareAObj)?.levelIndex ?? null;
  const compareBLevelIndex = resolveLevelForSeat(levels, compareBObj)?.levelIndex ?? null;

  const inspectSeat = hoveredSeatObj ?? selectedSeatObj;
  const inspectHeat = inspectSeat
    ? heatmap?.seats[inspectSeat.id] ?? null
    : null;
  const inspectLevel = resolveLevelForSeat(levels, inspectSeat);

  const activeLevelPos = activeLevel
    ? levels.findIndex((l) => l.levelIndex === activeLevel.levelIndex)
    : 0;
  const canStepUp =
    viewMode === 'all' || (isMultiLevel && activeLevelPos < levels.length - 1);
  const canStepDown =
    viewMode === 'all' || (isMultiLevel && activeLevelPos > 0);

  return (
    <>
      {collapsed && (
        <button
          type="button"
          className="panel-reopen-tab panel-reopen-tab--left hud-surface hud-interactive"
          onClick={onToggleCollapse}
          aria-label="Open 2D seat map"
        >
          <MapIcon
            size={14}
            strokeWidth={1.75}
            style={{ color: 'var(--accent-brass)' }}
          />
          <span>Seat Map</span>
        </button>
      )}

      <aside
        className={`side-panel side-panel--left hud-surface hud-interactive ${
          collapsed ? 'is-collapsed-left' : ''
        }`}
        aria-label="2D Seat Map"
        aria-hidden={collapsed}
      >
        <div className="panel-header">
          <div className="panel-title-wrap">
            <MapIcon
              size={14}
              strokeWidth={1.75}
              style={{ color: 'var(--accent-brass)', flexShrink: 0 }}
            />
            <span className="panel-title">Seat Map</span>
            <span
              className="mono"
              style={{ fontSize: 11, color: 'var(--text-muted)' }}
            >
              {visibleSeats.length.toLocaleString()}
            </span>
          </div>
          <button
            type="button"
            className="hud-btn hud-btn--icon"
            onClick={onToggleCollapse}
            aria-label="Collapse seat map"
            tabIndex={collapsed ? -1 : 0}
          >
            <ChevronLeft size={15} strokeWidth={1.75} />
          </button>
        </div>

        {/* Active Elevation / Level Summary Strip */}
        <div className="tier-meta-strip">
          <span className="level-meta-title">
            {viewMode === 'all' && isMultiLevel ? (
              <span>All {levels.length} Elevations</span>
            ) : activeLevel ? (
              <>
                {isMultiLevel && (
                  <span className="level-badge-pill">{activeLevel.badge}</span>
                )}
                <span className="level-meta-name">
                  {activeSubTierMeta ? activeSubTierMeta.name : activeLevel.name}
                </span>
              </>
            ) : (
              <span className="level-meta-name">{venue.name}</span>
            )}
          </span>
          <span
            className="mono"
            style={{ color: 'var(--text-muted)', flexShrink: 0, fontSize: 10.5 }}
          >
            {viewMode === 'all' && isMultiLevel
              ? `${venue.capacity.total.toLocaleString()} seats`
              : activeLevel
                ? activeLevel.elevationRangeLabel
                : `${venue.capacity.total.toLocaleString()} total`}
          </span>
        </div>

        {/* Sub-tier Filter Strip ONLY when the active elevation contains >1 distinct tier */}
        {viewMode === 'level' && activeLevel && activeLevel.tiers.length > 1 && (
          <div
            className="subtier-tabs"
            role="tablist"
            aria-label={`${activeLevel.badge} sections`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTierId === null}
              className={`tier-tab ${activeSubTierId === null ? 'is-active' : ''}`}
              onClick={() => setActiveSubTierId(null)}
              tabIndex={collapsed ? -1 : 0}
            >
              All {activeLevel.badge}
            </button>
            {activeLevel.tiers.map((tier) => {
              const matchCount = highlightedCountByTier.get(tier.id) ?? 0;
              return (
                <button
                  key={tier.id}
                  type="button"
                  role="tab"
                  aria-selected={activeSubTierId === tier.id}
                  className={`tier-tab ${
                    activeSubTierId === tier.id ? 'is-active' : ''
                  } ${matchCount > 0 ? 'tier-tab--has-match' : ''}`}
                  onClick={() => setActiveSubTierId(tier.id)}
                  title={`${tier.name} (${tier.seatCount} seats)`}
                  tabIndex={collapsed ? -1 : 0}
                >
                  <span>{tier.name}</span>
                  {matchCount > 0 && (
                    <span className="tier-tab-match-badge">{matchCount}</span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Main Workspace: Architectural Elevation Rail + Floor Plan(s) */}
        <div className="seatmap-body">
          {isMultiLevel && (
            <div className="level-rail" aria-label="Floor elevation switcher">
              <div className="level-rail-stepper">
                <button
                  type="button"
                  className="level-step-btn"
                  onClick={() => handleStepLevel('up')}
                  disabled={!canStepUp}
                  aria-label="Higher elevation level"
                  title="Higher level (])"
                  tabIndex={collapsed ? -1 : 0}
                >
                  <ChevronUp size={13} strokeWidth={2} />
                </button>

                <div
                  className="level-rail-stack"
                  role="tablist"
                  aria-orientation="vertical"
                  aria-label="Venue floor elevations"
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      handleStepLevel('up');
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      handleStepLevel('down');
                    }
                  }}
                >
                  {levelsTopDown.map((lvl) => {
                    const isActive =
                      viewMode === 'level' &&
                      activeLevel?.levelIndex === lvl.levelIndex;
                    const matchCount =
                      highlightedCountByLevel.get(lvl.levelIndex) ?? 0;
                    const hasSelected = selectedLevelIndex === lvl.levelIndex;
                    const hasCompareA = compareALevelIndex === lvl.levelIndex;
                    const hasCompareB = compareBLevelIndex === lvl.levelIndex;

                    return (
                      <button
                        key={lvl.levelIndex}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        className={`level-rail-btn ${isActive ? 'is-active' : ''} ${
                          matchCount > 0 ? 'has-match' : ''
                        }`}
                        onClick={() => handleSelectLevel(lvl.levelIndex)}
                        title={`${lvl.badge} · ${lvl.name} (${lvl.elevationRangeLabel} · ${lvl.seatCount} seats)`}
                        tabIndex={collapsed ? -1 : 0}
                      >
                        <span className="level-rail-code">{lvl.badge}</span>
                        <span className="level-rail-elev mono">
                          {lvl.elevationShortLabel}
                        </span>
                        {(hasSelected || hasCompareA || hasCompareB) && (
                          <span
                            className="level-rail-pips"
                            aria-hidden="true"
                          >
                            {hasSelected && (
                              <span
                                className="level-pip"
                                style={{ background: '#fde047' }}
                              />
                            )}
                            {hasCompareA && (
                              <span
                                className="level-pip"
                                style={{ background: '#45c4e8' }}
                              />
                            )}
                            {hasCompareB && (
                              <span
                                className="level-pip"
                                style={{ background: '#f472b6' }}
                              />
                            )}
                          </span>
                        )}
                        {matchCount > 0 && (
                          <span className="level-rail-match-badge">
                            {matchCount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  className="level-step-btn"
                  onClick={() => handleStepLevel('down')}
                  disabled={!canStepDown}
                  aria-label="Lower elevation level"
                  title="Lower level ([)"
                  tabIndex={collapsed ? -1 : 0}
                >
                  <ChevronDown size={13} strokeWidth={2} />
                </button>
              </div>

              <div className="level-rail-footer">
                <div className="level-rail-divider" aria-hidden="true" />
                <button
                  type="button"
                  className={`level-all-btn ${viewMode === 'all' ? 'is-active' : ''}`}
                  onClick={() =>
                    setViewMode((prev) => (prev === 'all' ? 'level' : 'all'))
                  }
                  aria-pressed={viewMode === 'all'}
                  aria-label="Show all elevation levels unstacked"
                  title={
                    viewMode === 'all'
                      ? 'Return to single-level view'
                      : 'View all elevation levels unstacked'
                  }
                  tabIndex={collapsed ? -1 : 0}
                >
                  <Layers size={12} strokeWidth={1.85} />
                  <span>All</span>
                </button>
              </div>
            </div>
          )}

          {viewMode === 'all' && isMultiLevel ? (
            <div
              className="seatmap-all-levels-scroll"
              role="region"
              aria-label="All venue elevations unstacked"
            >
              {levels.map((lvl) => (
                <MiniLevelPlanCard
                  key={lvl.levelIndex}
                  venueName={venue.name}
                  isProscenium={isProscenium}
                  level={lvl}
                  projection={miniProjection}
                  seatColorMode={seatColorMode}
                  heatmap={heatmap}
                  heatmapMetric={heatmapMetric}
                  fabricFill={fabricFill}
                  highlightedSeats={highlightedSeats}
                  highlightedSeatSet={highlightedSeatSet}
                  selectedSeatObj={selectedSeatObj}
                  hoveredSeatObj={hoveredSeatObj}
                  compareAObj={compareAObj}
                  compareBObj={compareBObj}
                  matchCount={
                    highlightedCountByLevel.get(lvl.levelIndex) ?? 0
                  }
                  hasSelected={selectedLevelIndex === lvl.levelIndex}
                  collapsed={collapsed}
                  onFocusLevel={handleSelectLevel}
                  onSelectSeat={onSelectSeat}
                  onHoverSeat={onHoverSeat}
                />
              ))}
            </div>
          ) : (
            <div className="seatmap-canvas-wrap">
              <svg
                ref={singleSvgRef}
                className={`seatmap-svg ${
                  isZoomed ? (isDragging ? 'is-dragging' : 'is-pannable') : ''
                }`}
                viewBox={singleViewBox.viewBox}
                role="img"
                aria-label={`${venue.name} ${
                  activeLevel
                    ? `${activeLevel.badge} ${activeLevel.name}`
                    : 'All seats'
                } seat map`}
                onPointerDown={handleSvgPointerDown}
                onPointerMove={handleSvgPointerMove}
                onPointerUp={finishDragSession}
                onPointerCancel={finishDragSession}
                onLostPointerCapture={finishDragSession}
                onClick={() => {
                  if (suppressClickRef.current) {
                    suppressClickRef.current = false;
                  }
                }}
                onDoubleClick={handleSvgDoubleClick}
                onPointerLeave={() => {
                  if (!dragSessionRef.current?.didDrag) {
                    onHoverSeat(null);
                  }
                }}
              >
                <StageGraphic
                  projection={singleProjection}
                  isProscenium={isProscenium}
                  zoomScale={zoom.scale}
                />

                {/* Non-interactive ghosted reference footprint of ground/adjacent elevation */}
                <GhostReferenceLayer
                  seats={ghostSeats}
                  projection={singleProjection}
                  dotRadius={singleDotRadius}
                />

                {/* Active level seat dots (memoized independent of hover/select) */}
                <g
                  onPointerMove={(e) => {
                    if (dragSessionRef.current?.didDrag) return;
                    const target = e.target as SVGElement | null;
                    const seatId = target?.dataset?.seatId ?? null;
                    if (seatId && seatId !== hoveredSeatId) {
                      onHoverSeat(seatId);
                    }
                  }}
                  onClick={(e) => {
                    if (suppressClickRef.current) {
                      suppressClickRef.current = false;
                      return;
                    }
                    const target = e.target as SVGElement | null;
                    const seatId = target?.dataset?.seatId ?? null;
                    if (seatId) {
                      onSelectSeat(seatId);
                    }
                  }}
                >
                  <SeatDotsLayer
                    seats={visibleSeats}
                    projection={singleProjection}
                    dotRadius={singleDotRadius}
                    seatColorMode={seatColorMode}
                    heatmap={heatmap}
                    heatmapMetric={heatmapMetric}
                    fabricFill={fabricFill}
                    highlightedSeatSet={highlightedSeatSet}
                  />
                </g>

                <PriorityRingsOverlay
                  projection={singleProjection}
                  dotRadius={singleDotRadius}
                  visibleTierIds={visibleTierIdSet}
                  highlightedSeats={highlightedSeats}
                  selectedSeatObj={selectedSeatObj}
                  hoveredSeatObj={hoveredSeatObj}
                  compareAObj={compareAObj}
                  compareBObj={compareBObj}
                  zoomScale={zoom.scale}
                />
              </svg>

              {isMultiLevel && activeLevel && (
                <div className="seatmap-level-watermark" aria-hidden="true">
                  <span>{activeLevel.badge}</span>
                  <span className="mono">{activeLevel.elevationShortLabel}</span>
                </div>
              )}

              <div
                className="seatmap-zoom-toolbar"
                role="group"
                aria-label="Seat map zoom controls"
              >
                {isZoomed && (
                  <>
                    <span
                      className="seatmap-zoom-level mono"
                      aria-label={`Zoom level ${zoom.scale.toFixed(1)}x`}
                    >
                      {zoom.scale.toFixed(1)}×
                    </span>
                    <button
                      type="button"
                      className="seatmap-zoom-reset mono"
                      onClick={handleResetZoom}
                      aria-label="Reset seat map zoom to 1x"
                      title="Reset zoom (1×)"
                      tabIndex={collapsed ? -1 : 0}
                    >
                      1×
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="seatmap-zoom-btn"
                  onClick={() => handleZoomStep('out')}
                  disabled={!canZoomOut}
                  aria-label="Zoom out seat map"
                  title="Zoom out"
                  tabIndex={collapsed ? -1 : 0}
                >
                  <Minus size={11} strokeWidth={2.2} />
                </button>
                <button
                  type="button"
                  className="seatmap-zoom-btn"
                  onClick={() => handleZoomStep('in')}
                  disabled={!canZoomIn}
                  aria-label="Zoom in seat map"
                  title="Zoom in"
                  tabIndex={collapsed ? -1 : 0}
                >
                  <Plus size={11} strokeWidth={2.2} />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Hovered or Selected Seat Readout */}
        <div className="seatmap-hover-readout">
          {inspectSeat ? (
            <>
              <div className="seatmap-hover-top">
                <span
                  style={{
                    fontWeight: 500,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {inspectSeat.label}
                </span>
                <span
                  className="mono"
                  style={{ color: 'var(--accent-brass)', flexShrink: 0 }}
                >
                  {inspectSeat.id}
                </span>
              </div>
              <div className="seatmap-hover-sub">
                <span
                  style={{
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {isMultiLevel && inspectLevel ? `${inspectLevel.badge} · ` : ''}
                  {inspectSeat.sectionLabel} ·{' '}
                  <span className="mono">
                    {inspectSeat.sightline.distanceToStageM.toFixed(1)} m
                  </span>
                </span>
                {seatColorMode === 'acoustic-heatmap' && inspectHeat ? (
                  <span className="mono" style={{ flexShrink: 0 }}>
                    Score {Math.round(inspectHeat.overallScore)}
                  </span>
                ) : (
                  <span style={{ flexShrink: 0 }}>
                    {formatSightlineLabel(inspectSeat.sightline.quality)}
                  </span>
                )}
              </div>
            </>
          ) : (
            <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              No seat selected
            </span>
          )}
        </div>

        {/* Mode-Specific Legend */}
        <div className="seatmap-legend">
          {seatColorMode === 'acoustic-heatmap' ? (
            <div className="heatmap-bar-wrap">
              <span>Low</span>
              <div className="heatmap-bar" aria-hidden="true" />
              <span>{formatMetricLabel(heatmapMetric)}</span>
            </div>
          ) : (
            <div className="legend-row">
              <div className="legend-items">
                <span className="legend-item">
                  <span
                    className="legend-swatch"
                    style={{ background: '#fde047' }}
                  />
                  Selected
                </span>
                <span className="legend-item">
                  <span
                    className="legend-swatch"
                    style={{ background: '#45c4e8' }}
                  />
                  Seat A
                </span>
                <span className="legend-item">
                  <span
                    className="legend-swatch"
                    style={{ background: '#f472b6' }}
                  />
                  Seat B
                </span>
                {highlightedSeatSet.size > 0 && (
                  <span className="legend-item">
                    <span
                      className="legend-swatch"
                      style={{ background: '#2dd4bf' }}
                    />
                    Matches ({highlightedSeatSet.size})
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </aside>
    </>
  );
});
