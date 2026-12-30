import { memo, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, Map as MapIcon, Radio } from 'lucide-react';
import type { SeatHeatmapScore, VenueAcousticHeatmap } from '../acoustics';
import type {
  LiveEventSeatMap,
  SeatAvailabilityStatus,
} from '../adapters/ticketing';
import type { AcousticHeatmapMetric, SeatColorMode } from '../engine';
import type { Seat, VenueDefinition } from '../venues/types';

export interface SeatMap2DProps {
  readonly venue: VenueDefinition;
  readonly selectedSeatId: string | null;
  readonly hoveredSeatId: string | null;
  readonly compareSeatAId: string | null;
  readonly compareSeatBId: string | null;
  readonly highlightedSeatIds?: readonly string[];
  readonly seatColorMode: SeatColorMode;
  readonly heatmapMetric: AcousticHeatmapMetric;
  readonly ticketingMap: LiveEventSeatMap | null;
  readonly heatmap: VenueAcousticHeatmap | null;
  readonly liveFeedActive: boolean;
  readonly onToggleLiveFeed: () => void;
  readonly onSelectSeat: (seatId: string) => void;
  readonly onHoverSeat: (seatId: string | null) => void;
  readonly collapsed: boolean;
  readonly onToggleCollapse: () => void;
}

const AVAILABILITY_HEX: Readonly<Record<SeatAvailabilityStatus, string>> = {
  available: '#10b981',
  sold: '#334155',
  held: '#f59e0b',
  wheelchair: '#06b6d4',
};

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

function formatPrice(price: number, currency: 'SGD' | 'USD'): string {
  return currency === 'SGD' ? `S$${price}` : `$${price}`;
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

export const SeatMap2D = memo(function SeatMap2D({
  venue,
  selectedSeatId,
  hoveredSeatId,
  compareSeatAId,
  compareSeatBId,
  highlightedSeatIds = [],
  seatColorMode,
  heatmapMetric,
  ticketingMap,
  heatmap,
  liveFeedActive,
  onToggleLiveFeed,
  onSelectSeat,
  onHoverSeat,
  collapsed,
  onToggleCollapse,
}: SeatMap2DProps) {
  const [activeTierId, setActiveTierId] = useState<string>('all');

  const seatById = useMemo(() => {
    const map = new Map<string, Seat>();
    for (const s of venue.seats) {
      map.set(s.id, s);
    }
    return map;
  }, [venue]);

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

  // Auto-show All tiers when multi-tier search highlights span more than 1 tier
  useEffect(() => {
    if (highlightedSeats.length <= 1) return;
    const distinctTiers = new Set(highlightedSeats.map((s) => s.tierId));
    if (distinctTiers.size > 1) {
      setActiveTierId('all');
    } else if (distinctTiers.size === 1) {
      const onlyTier = highlightedSeats[0]!.tierId;
      setActiveTierId((prev) => (prev === 'all' ? 'all' : onlyTier));
    }
  }, [highlightedSeats]);

  // Reset tier selection on venue change to the default seat's tier
  useEffect(() => {
    const defSeat = seatById.get(venue.defaultSeatId);
    setActiveTierId(defSeat?.tierId ?? venue.tiers[0]?.id ?? 'all');
  }, [venue.id, venue.defaultSeatId, venue.tiers, seatById]);

  // Follow external seat selection if user is viewing a single tier
  useEffect(() => {
    if (!selectedSeatId) return;
    const seat = seatById.get(selectedSeatId);
    if (!seat) return;
    setActiveTierId((prev) => (prev === 'all' ? 'all' : seat.tierId));
  }, [selectedSeatId, seatById]);

  const visibleSeats = useMemo(() => {
    if (activeTierId === 'all') return venue.seats;
    return venue.seats.filter((s) => s.tierId === activeTierId);
  }, [venue.seats, activeTierId]);

  const activeTierMeta = useMemo(
    () => venue.tiers.find((t) => t.id === activeTierId) ?? null,
    [venue.tiers, activeTierId],
  );

  // Compute tight normalized bounds including seats & stage so any venue fills SVG cleanly
  const mapGeometry = useMemo(() => {
    const depthSpan = Math.max(1, venue.dimensions.maxZM - venue.dimensions.minZM);
    const stageFrontY =
      (venue.stage.frontEdgeZ - venue.dimensions.minZM) / depthSpan;
    const stageBackY =
      (venue.stage.frontEdgeZ - venue.stage.depthM - venue.dimensions.minZM) /
      depthSpan;
    const stageHalfW = Math.min(
      0.46,
      (venue.stage.widthM / Math.max(1, venue.dimensions.widthM)) * 0.5,
    );

    let minX = 0.5 - stageHalfW;
    let maxX = 0.5 + stageHalfW;
    let minY = Math.min(stageBackY, stageFrontY);
    let maxY = Math.max(stageBackY, stageFrontY);

    for (const s of venue.seats) {
      if (s.map2D.x < minX) minX = s.map2D.x;
      if (s.map2D.x > maxX) maxX = s.map2D.x;
      if (s.map2D.y < minY) minY = s.map2D.y;
      if (s.map2D.y > maxY) maxY = s.map2D.y;
    }

    const svgW = 320;
    const svgH = 330;
    const padX = 16;
    const padY = 16;
    const spanX = Math.max(0.15, maxX - minX);
    const spanY = Math.max(0.15, maxY - minY);
    const scale = Math.min(
      (svgW - padX * 2) / spanX,
      (svgH - padY * 2) / spanY,
    );
    const offsetX = (svgW - spanX * scale) * 0.5;
    const offsetY = (svgH - spanY * scale) * 0.5;

    const toSvg = (nx: number, ny: number) => ({
      cx: offsetX + (nx - minX) * scale,
      cy: offsetY + (ny - minY) * scale,
    });

    const stageTopLeft = toSvg(0.5 - stageHalfW, Math.min(stageBackY, stageFrontY));
    const stageBotRight = toSvg(0.5 + stageHalfW, Math.max(stageBackY, stageFrontY));

    return {
      svgW,
      svgH,
      toSvg,
      stageRect: {
        x: stageTopLeft.cx,
        y: stageTopLeft.cy,
        width: Math.max(36, stageBotRight.cx - stageTopLeft.cx),
        height: Math.max(18, stageBotRight.cy - stageTopLeft.cy),
      },
    };
  }, [venue]);

  const fabricFill = useMemo(
    () => brightenHex(venue.architecture.palette.seatFabricHex, 1.55),
    [venue.architecture.palette.seatFabricHex],
  );

  const dotRadius =
    visibleSeats.length > 1000 ? 2.1 : visibleSeats.length > 420 ? 2.7 : 3.4;

  const getSeatFill = (seat: Seat): string => {
    if (seatColorMode === 'availability' && ticketingMap) {
      const state = ticketingMap.seatStates[seat.id];
      return AVAILABILITY_HEX[state?.status ?? 'available'];
    }
    if (seatColorMode === 'acoustic-heatmap' && heatmap) {
      const score = heatmap.seats[seat.id];
      if (!score) return '#334155';
      return sampleHeatmapHex(
        normalizeHeatmapMetric(score, heatmap, heatmapMetric),
      );
    }
    return fabricFill;
  };

  const inspectSeat =
    (hoveredSeatId ? seatById.get(hoveredSeatId) : null) ??
    (selectedSeatId ? seatById.get(selectedSeatId) : null) ??
    null;

  const inspectTicket = inspectSeat
    ? ticketingMap?.seatStates[inspectSeat.id] ?? null
    : null;
  const inspectHeat = inspectSeat
    ? heatmap?.seats[inspectSeat.id] ?? null
    : null;

  const selectedSeatObj = selectedSeatId ? seatById.get(selectedSeatId) : null;
  const hoveredSeatObj = hoveredSeatId ? seatById.get(hoveredSeatId) : null;
  const compareAObj = compareSeatAId ? seatById.get(compareSeatAId) : null;
  const compareBObj = compareSeatBId ? seatById.get(compareSeatBId) : null;

  const stageRx =
    venue.architecture.stageShape === 'semi-circular' ||
    venue.architecture.stageShape === 'in-the-round'
      ? Math.min(mapGeometry.stageRect.width * 0.35, 22)
      : 5;

  return (
    <>
      {collapsed && (
        <button
          type="button"
          className="panel-reopen-tab panel-reopen-tab--left hud-surface hud-interactive"
          onClick={onToggleCollapse}
          aria-label="Open 2D seat map"
        >
          <MapIcon size={14} strokeWidth={1.75} style={{ color: 'var(--accent-brass)' }} />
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
            <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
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

        <div className="tier-tabs" role="tablist" aria-label="Venue tiers">
          <button
            type="button"
            role="tab"
            aria-selected={activeTierId === 'all'}
            className={`tier-tab ${activeTierId === 'all' ? 'is-active' : ''}`}
            onClick={() => setActiveTierId('all')}
            tabIndex={collapsed ? -1 : 0}
          >
            All
          </button>
          {venue.tiers.map((tier) => {
            const matchCount = highlightedCountByTier.get(tier.id) ?? 0;
            return (
              <button
                key={tier.id}
                type="button"
                role="tab"
                aria-selected={activeTierId === tier.id}
                className={`tier-tab ${activeTierId === tier.id ? 'is-active' : ''} ${
                  matchCount > 0 ? 'tier-tab--has-match' : ''
                }`}
                onClick={() => setActiveTierId(tier.id)}
                title={
                  matchCount > 0
                    ? `${tier.name} (${tier.seatCount} seats · ${matchCount} search ${matchCount === 1 ? 'match' : 'matches'})`
                    : `${tier.name} (${tier.seatCount})`
                }
                tabIndex={collapsed ? -1 : 0}
              >
                {tier.shortCode}
                {matchCount > 0 && (
                  <span className="tier-tab-match-badge">{matchCount}</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="tier-meta-strip">
          <span
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {activeTierMeta ? activeTierMeta.name : venue.name}
          </span>
          <span className="mono" style={{ color: 'var(--text-muted)', flexShrink: 0 }}>
            {activeTierMeta
              ? `${activeTierMeta.seatCount} seats`
              : `${venue.capacity.total.toLocaleString()} total`}
          </span>
        </div>

        <div className="seatmap-canvas-wrap">
          <svg
            className="seatmap-svg"
            viewBox={`0 0 ${mapGeometry.svgW} ${mapGeometry.svgH}`}
            role="img"
            aria-label={`${venue.name} ${activeTierMeta?.name ?? 'All tiers'} seat map`}
            onPointerLeave={() => onHoverSeat(null)}
          >
            {/* Architectural Stage Indicator */}
            <g>
              <rect
                x={mapGeometry.stageRect.x}
                y={mapGeometry.stageRect.y}
                width={mapGeometry.stageRect.width}
                height={mapGeometry.stageRect.height}
                rx={stageRx}
                fill="rgba(217, 165, 84, 0.14)"
                stroke="rgba(217, 165, 84, 0.45)"
                strokeWidth={1}
              />
              <text
                x={mapGeometry.stageRect.x + mapGeometry.stageRect.width * 0.5}
                y={mapGeometry.stageRect.y + mapGeometry.stageRect.height * 0.5 + 3}
                textAnchor="middle"
                fill="rgba(240, 194, 118, 0.85)"
                fontSize={8.5}
                fontWeight={600}
                letterSpacing="0.14em"
              >
                STAGE
              </text>
            </g>

            {/* Seat Dots (delegated pointer/click handlers to avoid per-seat closures) */}
            <g
              onPointerMove={(e) => {
                const target = e.target as SVGElement | null;
                const seatId = target?.dataset?.seatId ?? null;
                if (seatId && seatId !== hoveredSeatId) {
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
              {visibleSeats.map((seat) => {
                const { cx, cy } = mapGeometry.toSvg(
                  seat.map2D.x,
                  seat.map2D.y,
                );
                return (
                  <circle
                    key={seat.id}
                    data-seat-id={seat.id}
                    cx={cx}
                    cy={cy}
                    r={dotRadius}
                    fill={getSeatFill(seat)}
                    opacity={
                      seat.id === selectedSeatId ||
                      seat.id === hoveredSeatId ||
                      highlightedSeatSet.has(seat.id)
                        ? 1
                        : highlightedSeatSet.size > 0
                          ? 0.42
                          : 0.86
                    }
                    className="seatmap-dot"
                  />
                );
              })}
            </g>

            {/* Priority Ring Overlays: Search Matches, Compare A, Compare B, Selected, Hovered */}
            <g pointerEvents="none">
              {highlightedSeats.map((matchSeat) => {
                if (
                  matchSeat.id === selectedSeatId ||
                  (activeTierId !== 'all' && matchSeat.tierId !== activeTierId)
                ) {
                  return null;
                }
                const pt = mapGeometry.toSvg(
                  matchSeat.map2D.x,
                  matchSeat.map2D.y,
                );
                return (
                  <g key={`match-${matchSeat.id}`}>
                    <circle
                      cx={pt.cx}
                      cy={pt.cy}
                      r={dotRadius + 4.4}
                      fill="rgba(45, 212, 191, 0.22)"
                      stroke="#2dd4bf"
                      strokeWidth={1.75}
                    />
                    <circle
                      cx={pt.cx}
                      cy={pt.cy}
                      r={Math.max(2.1, dotRadius * 0.92)}
                      fill="#2dd4bf"
                    />
                  </g>
                );
              })}

              {compareAObj &&
                (activeTierId === 'all' ||
                  compareAObj.tierId === activeTierId) && (() => {
                  const pt = mapGeometry.toSvg(
                    compareAObj.map2D.x,
                    compareAObj.map2D.y,
                  );
                  return (
                    <g>
                      <circle
                        cx={pt.cx}
                        cy={pt.cy}
                        r={dotRadius + 3.2}
                        fill="none"
                        stroke="#45c4e8"
                        strokeWidth={1.8}
                      />
                      <text
                        x={pt.cx}
                        y={pt.cy - dotRadius - 5}
                        textAnchor="middle"
                        fill="#45c4e8"
                        fontSize={9}
                        fontWeight={700}
                      >
                        A
                      </text>
                    </g>
                  );
                })()}

              {compareBObj &&
                (activeTierId === 'all' ||
                  compareBObj.tierId === activeTierId) && (() => {
                  const pt = mapGeometry.toSvg(
                    compareBObj.map2D.x,
                    compareBObj.map2D.y,
                  );
                  return (
                    <g>
                      <circle
                        cx={pt.cx}
                        cy={pt.cy}
                        r={dotRadius + 3.2}
                        fill="none"
                        stroke="#f472b6"
                        strokeWidth={1.8}
                      />
                      <text
                        x={pt.cx}
                        y={pt.cy - dotRadius - 5}
                        textAnchor="middle"
                        fill="#f472b6"
                        fontSize={9}
                        fontWeight={700}
                      >
                        B
                      </text>
                    </g>
                  );
                })()}

              {selectedSeatObj &&
                (activeTierId === 'all' ||
                  selectedSeatObj.tierId === activeTierId) && (() => {
                  const pt = mapGeometry.toSvg(
                    selectedSeatObj.map2D.x,
                    selectedSeatObj.map2D.y,
                  );
                  return (
                    <g>
                      <circle
                        cx={pt.cx}
                        cy={pt.cy}
                        r={dotRadius + 4.4}
                        fill="rgba(253, 224, 71, 0.16)"
                        stroke="#fde047"
                        strokeWidth={1.7}
                      />
                      <circle
                        cx={pt.cx}
                        cy={pt.cy}
                        r={Math.max(2, dotRadius * 0.9)}
                        fill="#fde047"
                      />
                    </g>
                  );
                })()}

              {hoveredSeatObj &&
                hoveredSeatObj.id !== selectedSeatId &&
                (activeTierId === 'all' ||
                  hoveredSeatObj.tierId === activeTierId) && (() => {
                  const pt = mapGeometry.toSvg(
                    hoveredSeatObj.map2D.x,
                    hoveredSeatObj.map2D.y,
                  );
                  return (
                    <circle
                      cx={pt.cx}
                      cy={pt.cy}
                      r={dotRadius + 3.2}
                      fill="none"
                      stroke="#fff7d6"
                      strokeWidth={1.4}
                    />
                  );
                })()}
            </g>
          </svg>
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
                <span className="mono" style={{ color: 'var(--accent-brass)', flexShrink: 0 }}>
                  {inspectSeat.id}
                </span>
              </div>
              <div className="seatmap-hover-sub">
                <span>
                  {inspectSeat.sectionLabel} ·{' '}
                  <span className="mono">
                    {inspectSeat.sightline.distanceToStageM.toFixed(1)} m
                  </span>
                </span>
                <span className="mono">
                  {seatColorMode === 'acoustic-heatmap' && inspectHeat
                    ? `Score ${Math.round(inspectHeat.overallScore)}`
                    : inspectTicket && ticketingMap
                      ? `${formatPrice(inspectTicket.price, ticketingMap.currency)} · ${inspectTicket.status}`
                      : inspectSeat.priceCategory}
                </span>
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
          {seatColorMode === 'availability' && (
            <div className="legend-row">
              <div className="legend-items">
                <span className="legend-item">
                  <span
                    className="legend-swatch"
                    style={{ background: AVAILABILITY_HEX.available }}
                  />
                  Avail
                </span>
                <span className="legend-item">
                  <span
                    className="legend-swatch"
                    style={{ background: AVAILABILITY_HEX.held }}
                  />
                  Held
                </span>
                <span className="legend-item">
                  <span
                    className="legend-swatch"
                    style={{ background: AVAILABILITY_HEX.sold }}
                  />
                  Sold
                </span>
                <span className="legend-item">
                  <span
                    className="legend-swatch"
                    style={{ background: AVAILABILITY_HEX.wheelchair }}
                  />
                  Access
                </span>
              </div>
              <button
                type="button"
                className={`live-pulse-btn ${liveFeedActive ? 'is-live' : ''}`}
                onClick={onToggleLiveFeed}
                aria-pressed={liveFeedActive}
                title="Toggle simulated live seat availability updates"
                tabIndex={collapsed ? -1 : 0}
              >
                {liveFeedActive ? (
                  <span className="pulse-dot" />
                ) : (
                  <Radio size={10} strokeWidth={2} />
                )}
                <span>{liveFeedActive ? 'Feed On' : 'Feed Off'}</span>
              </button>
            </div>
          )}

          {seatColorMode === 'acoustic-heatmap' && (
            <div className="heatmap-bar-wrap">
              <span>Low</span>
              <div className="heatmap-bar" aria-hidden="true" />
              <span>{formatMetricLabel(heatmapMetric)}</span>
            </div>
          )}

          {seatColorMode === 'architectural' && (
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
