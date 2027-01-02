import { memo, useEffect, useRef, useState, type Ref } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  ChevronRight,
  Info,
  Loader2,
  Pin,
  X,
} from 'lucide-react';
import {
  OCTAVE_BANDS_HZ,
  type SeatAcousticAnalysis,
  type SlapBackRisk,
} from '../acoustics';
import type { Seat, SightlineQuality } from '../venues/types';
import {
  ACOUSTIC_GUIDE_ENTRIES,
  METRIC_GRID_GUIDE_IDS,
  interpretAcousticMetric,
  type AcousticGuideId,
} from './acousticGuide';

export interface AcousticInspectorProps {
  readonly seat: Seat | null;
  readonly analysis: SeatAcousticAnalysis | null;
  readonly isSimulating: boolean;
  readonly simulationError: string | null;
  readonly compareSeatA: Seat | null;
  readonly compareSeatB: Seat | null;
  readonly compareAnalysisA: SeatAcousticAnalysis | null;
  readonly compareAnalysisB: SeatAcousticAnalysis | null;
  readonly onPinSeatA: () => void;
  readonly onPinSeatB: () => void;
  readonly onClearCompare: () => void;
  readonly onSelectCompareSeat: (slot: 'A' | 'B') => void;
  readonly onSwapCompare: () => void;
  readonly collapsed: boolean;
  readonly onToggleCollapse: () => void;
}

function formatSigned(val: number, digits = 1): string {
  const rounded = Number(val.toFixed(digits));
  const prefix = rounded > 0 ? '+' : '';
  return `${prefix}${rounded.toFixed(digits)}`;
}

function sightlineBadge(quality: SightlineQuality): {
  label: string;
  className: string;
} {
  switch (quality) {
    case 'unobstructed':
      return { label: 'Unobstructed', className: 'badge--emerald' };
    case 'elevated':
      return { label: 'Elevated', className: 'badge--brass' };
    case 'side-angle':
      return { label: 'Side Angle', className: 'badge--cyan' };
    case 'rear-stage':
      return { label: 'Rear Stage', className: 'badge--amber' };
    case 'under-balcony':
      return { label: 'Under Balcony', className: 'badge--amber' };
  }
}

function slapBackTone(risk: SlapBackRisk): {
  label: string;
  color: string;
} {
  switch (risk) {
    case 'low':
      return { label: 'Low', color: 'var(--accent-emerald)' };
    case 'moderate':
      return { label: 'Moderate', color: 'var(--accent-amber)' };
    case 'high':
      return { label: 'High', color: 'var(--accent-danger)' };
  }
}

function scoreColor(score: number): string {
  if (score >= 82) return '#2dd4a0';
  if (score >= 66) return '#d9a554';
  if (score >= 50) return '#f59e0b';
  return '#f87171';
}

function formatBandLabel(hz: number): string {
  return hz >= 1000 ? `${hz / 1000}k` : `${hz}`;
}

function OctaveResponseChart({
  values,
}: {
  readonly values: readonly [number, number, number, number, number, number];
}) {
  const width = 312;
  const height = 118;
  const padLeft = 24;
  const padRight = 8;
  const padTop = 16;
  const padBottom = 26;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;
  const midY = padTop + chartH * 0.5;
  const maxAbsDb = 12;
  const colW = chartW / OCTAVE_BANDS_HZ.length;
  const barW = Math.min(26, colW * 0.54);

  return (
    <svg
      className="chart-svg"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="6-band octave frequency response from 125 Hz to 4 kHz"
    >
      {/* +12 / 0 / -12 reference lines */}
      {([12, 0, -12] as const).map((db) => {
        const y = midY - (db / maxAbsDb) * (chartH * 0.5);
        return (
          <g key={db}>
            <line
              x1={padLeft}
              x2={width - padRight}
              y1={y}
              y2={y}
              stroke={
                db === 0
                  ? 'rgba(255, 240, 214, 0.24)'
                  : 'rgba(255, 240, 214, 0.08)'
              }
              strokeDasharray={db === 0 ? undefined : '2 3'}
              strokeWidth={1}
            />
            <text
              x={padLeft - 4}
              y={y + 3}
              textAnchor="end"
              fill="#78736a"
              fontSize={8.5}
              fontFamily="var(--font-mono)"
            >
              {db > 0 ? `+${db}` : db}
            </text>
          </g>
        );
      })}

      {/* Bars */}
      {OCTAVE_BANDS_HZ.map((hz, i) => {
        const db = values[i] ?? 0;
        const clamped = Math.max(-maxAbsDb, Math.min(maxAbsDb, db));
        const barH = Math.max(2, (Math.abs(clamped) / maxAbsDb) * (chartH * 0.5));
        const cx = padLeft + colW * (i + 0.5);
        const y = clamped >= 0 ? midY - barH : midY;
        const fill = clamped >= 0 ? '#d9a554' : '#45c4e8';
        const valY =
          clamped >= 0
            ? Math.max(10, y - 4)
            : Math.min(height - 15, y + barH + 10);

        return (
          <g key={hz}>
            <rect
              x={cx - barW * 0.5}
              y={y}
              width={barW}
              height={barH}
              rx={2.5}
              fill={fill}
              opacity={0.9}
            />
            <text
              x={cx}
              y={valY}
              textAnchor="middle"
              fill="#d7d2c9"
              fontSize={8.5}
              fontFamily="var(--font-mono)"
            >
              {formatSigned(db, 1)}
            </text>
            <text
              x={cx}
              y={height - 4}
              textAnchor="middle"
              fill="#8f897f"
              fontSize={9}
              fontFamily="var(--font-mono)"
            >
              {formatBandLabel(hz)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function SchroederDecayChart({
  analysis,
}: {
  readonly analysis: SeatAcousticAnalysis;
}) {
  const width = 312;
  const height = 112;
  const padLeft = 28;
  const padRight = 10;
  const padTop = 10;
  const padBottom = 20;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const points = analysis.energyDecayCurveDb;
  const lastPt = points[points.length - 1];
  const maxTimeMs = Math.max(
    400,
    lastPt ? lastPt.timeMs : analysis.rt60MidSec * 1000,
  );

  const toX = (ms: number) =>
    padLeft + Math.max(0, Math.min(1, ms / maxTimeMs)) * chartW;
  const toY = (db: number) => {
    const clampedDb = Math.max(-60, Math.min(0, db));
    return padTop + (-clampedDb / 60) * chartH;
  };

  const polylinePoints = points
    .map((pt) => `${toX(pt.timeMs).toFixed(1)},${toY(pt.db).toFixed(1)}`)
    .join(' ');

  const areaPath =
    points.length > 1
      ? `M ${toX(points[0]!.timeMs).toFixed(1)} ${toY(points[0]!.db).toFixed(1)} ` +
        points
          .slice(1)
          .map((pt) => `L ${toX(pt.timeMs).toFixed(1)} ${toY(pt.db).toFixed(1)}`)
          .join(' ') +
        ` L ${toX(points[points.length - 1]!.timeMs).toFixed(1)} ${(
          padTop + chartH
        ).toFixed(1)} L ${toX(points[0]!.timeMs).toFixed(1)} ${(
          padTop + chartH
        ).toFixed(1)} Z`
      : '';

  const rt60Ms = analysis.rt60MidSec * 1000;
  const rt60InBounds = rt60Ms <= maxTimeMs;

  return (
    <svg
      className="chart-svg"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="Schroeder energy decay curve from 0 dB to -60 dB"
    >
      <defs>
        <linearGradient id="edcFillGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#d9a554" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#d9a554" stopOpacity="0.02" />
        </linearGradient>
      </defs>

      {/* Horizontal dB Gridlines */}
      {([0, -10, -30, -60] as const).map((db) => {
        const y = toY(db);
        return (
          <g key={db}>
            <line
              x1={padLeft}
              x2={width - padRight}
              y1={y}
              y2={y}
              stroke={
                db === -10 || db === -60
                  ? 'rgba(255, 240, 214, 0.16)'
                  : 'rgba(255, 240, 214, 0.08)'
              }
              strokeDasharray={db === 0 ? undefined : '2 3'}
              strokeWidth={1}
            />
            <text
              x={padLeft - 4}
              y={y + 3}
              textAnchor="end"
              fill="#78736a"
              fontSize={8.5}
              fontFamily="var(--font-mono)"
            >
              {db}
            </text>
          </g>
        );
      })}

      {/* RT60 vertical guide */}
      {rt60InBounds && (() => {
        const rtX = toX(rt60Ms);
        const flipRight = rtX < padLeft + 68;
        return (
          <g>
            <line
              x1={rtX}
              x2={rtX}
              y1={padTop}
              y2={padTop + chartH}
              stroke="rgba(45, 212, 160, 0.45)"
              strokeDasharray="3 2"
              strokeWidth={1}
            />
            <text
              x={flipRight ? rtX + 4 : Math.min(width - padRight - 2, rtX - 4)}
              y={padTop + 9}
              textAnchor={flipRight ? 'start' : 'end'}
              fill="#2dd4a0"
              fontSize={8.5}
              fontFamily="var(--font-mono)"
            >
              RT60 {analysis.rt60MidSec.toFixed(2)}s
            </text>
          </g>
        );
      })()}

      {areaPath && <path d={areaPath} fill="url(#edcFillGrad)" />}

      {polylinePoints && (
        <polyline
          points={polylinePoints}
          fill="none"
          stroke="#f0c276"
          strokeWidth={1.8}
          strokeLinejoin="round"
        />
      )}

      {/* Time axis labels */}
      {[0, 0.5, 1].map((frac) => {
        const ms = maxTimeMs * frac;
        const x = toX(ms);
        return (
          <text
            key={frac}
            x={x}
            y={height - 4}
            textAnchor={frac === 0 ? 'start' : frac === 1 ? 'end' : 'middle'}
            fill="#8f897f"
            fontSize={8.5}
            fontFamily="var(--font-mono)"
          >
            {ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`}
          </text>
        );
      })}
    </svg>
  );
}

export const AcousticInspector = memo(function AcousticInspector({
  seat,
  analysis,
  isSimulating,
  simulationError,
  compareSeatA,
  compareSeatB,
  compareAnalysisA,
  compareAnalysisB,
  onPinSeatA,
  onPinSeatB,
  onClearCompare,
  onSelectCompareSeat,
  onSwapCompare,
  collapsed,
  onToggleCollapse,
}: AcousticInspectorProps) {
  const [activeInfoId, setActiveInfoId] = useState<AcousticGuideId | null>(null);
  const asideRef = useRef<HTMLElement | null>(null);
  const guideCardRef = useRef<HTMLDivElement | null>(null);

  const isCurrentA = Boolean(seat && compareSeatA && seat.id === compareSeatA.id);
  const isCurrentB = Boolean(seat && compareSeatB && seat.id === compareSeatB.id);
  const bothPinned = Boolean(compareSeatA && compareSeatB);

  const toggleGuide = (id: AcousticGuideId) => {
    setActiveInfoId((prev) => (prev === id ? null : id));
  };

  const closeGuide = (restoreFocus: boolean) => {
    const closingId = activeInfoId;
    setActiveInfoId(null);
    if (!restoreFocus || !closingId) return;
    window.requestAnimationFrame(() => {
      const trigger = asideRef.current?.querySelector<HTMLButtonElement>(
        `[data-guide-trigger="${closingId}"]`,
      );
      if (trigger && trigger.isConnected) {
        trigger.focus();
      }
    });
  };

  useEffect(() => {
    if (collapsed || !seat) {
      setActiveInfoId(null);
    }
  }, [collapsed, seat]);

  useEffect(() => {
    if (!activeInfoId) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Let active modal dialogs/popovers handle Escape first
      if (document.querySelector('[role="dialog"]')) return;
      event.preventDefault();
      event.stopPropagation();
      const closingId = activeInfoId;
      setActiveInfoId(null);
      window.requestAnimationFrame(() => {
        const trigger = asideRef.current?.querySelector<HTMLButtonElement>(
          `[data-guide-trigger="${closingId}"]`,
        );
        if (trigger && trigger.isConnected) {
          trigger.focus();
        }
      });
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [activeInfoId]);

  useEffect(() => {
    if (!activeInfoId) return;
    const frameId = window.requestAnimationFrame(() => {
      const card = guideCardRef.current;
      if (!card || typeof card.scrollIntoView !== 'function') return;
      const appReducedMotion =
        asideRef.current
          ?.closest('.app-root')
          ?.getAttribute('data-reduced-motion') === 'true';
      const prefersReducedMotion =
        appReducedMotion ||
        Boolean(
          typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-reduced-motion: reduce)')?.matches,
        );
      card.scrollIntoView({
        block: 'nearest',
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
      });
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [activeInfoId]);

  const activeGridGuideId =
    activeInfoId && METRIC_GRID_GUIDE_IDS.includes(activeInfoId)
      ? activeInfoId
      : null;

  const ringRadius = 24;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const score = analysis?.overallScore ?? 0;
  const ringOffset = ringCircumference * (1 - Math.max(0, Math.min(100, score)) / 100);

  return (
    <>
      {collapsed && (
        <button
          type="button"
          className="panel-reopen-tab panel-reopen-tab--right hud-surface hud-interactive"
          onClick={onToggleCollapse}
          aria-label="Open acoustic inspector"
        >
          <Activity
            size={14}
            strokeWidth={1.75}
            style={{ color: 'var(--accent-brass)' }}
          />
          <span>Acoustics</span>
          {analysis && (
            <span className="mono" style={{ color: scoreColor(analysis.overallScore) }}>
              {Math.round(analysis.overallScore)}
            </span>
          )}
        </button>
      )}

      <aside
        ref={asideRef}
        className={`side-panel side-panel--right hud-surface hud-interactive ${
          collapsed ? 'is-collapsed-right' : ''
        }`}
        aria-label="Seat and Acoustic Inspector"
        aria-hidden={collapsed}
      >
        <div className="panel-header">
          <div className="panel-title-wrap">
            <Activity
              size={14}
              strokeWidth={1.75}
              style={{ color: 'var(--accent-brass)', flexShrink: 0 }}
            />
            <span className="panel-title">Acoustic Inspector</span>
          </div>
          <button
            type="button"
            className="hud-btn hud-btn--icon"
            onClick={onToggleCollapse}
            aria-label="Collapse acoustic inspector"
            tabIndex={collapsed ? -1 : 0}
          >
            <ChevronRight size={15} strokeWidth={1.75} />
          </button>
        </div>

        {isSimulating && <div className="sim-progress-bar" aria-hidden="true" />}

        <div className="panel-body">
          {!seat ? (
            <div className="panel-section">
              <span style={{ color: 'var(--text-muted)' }}>
                Select a seat in the viewport or seat map to inspect sightlines
                and room acoustics.
              </span>
            </div>
          ) : (
            <>
              {/* Seat Sightline Metadata */}
              <section className="panel-section">
                <div className="seat-identity">
                  <div className="seat-identity-top">
                    <h2 className="seat-label-title">{seat.label}</h2>
                    <span className="seat-id-chip">{seat.id}</span>
                  </div>
                  <div className="seat-subline">
                    <span>{seat.sectionLabel}</span>
                    {(() => {
                      const b = sightlineBadge(seat.sightline.quality);
                      return <span className={`badge ${b.className}`}>{b.label}</span>;
                    })()}
                  </div>
                </div>

                <div className="sightline-strip">
                  <div className="mini-stat">
                    <span className="mini-stat-label">Distance</span>
                    <span className="mini-stat-val">
                      {seat.sightline.distanceToStageM.toFixed(1)} m
                    </span>
                  </div>
                  <div className="mini-stat">
                    <span className="mini-stat-label">Horiz Angle</span>
                    <span className="mini-stat-val">
                      {seat.sightline.horizontalAngleDeg.toFixed(1)}°
                    </span>
                  </div>
                  <div className="mini-stat">
                    <span className="mini-stat-label">Vert Angle</span>
                    <span className="mini-stat-val">
                      {formatSigned(seat.sightline.verticalAngleDeg, 1)}°
                    </span>
                  </div>
                </div>

                {seat.sightline.underOverhang && (
                  <div className="overhang-warning" role="note">
                    <AlertTriangle
                      size={14}
                      strokeWidth={1.75}
                      style={{ flexShrink: 0, marginTop: 1 }}
                    />
                    <span>
                      Under overhang
                      {seat.sightline.overhangClearanceM !== null
                        ? ` (${seat.sightline.overhangClearanceM.toFixed(1)} m clearance)`
                        : ''}
                      . {seat.sightline.note}
                    </span>
                  </div>
                )}
              </section>

              {/* A/B Seat Compare */}
              <section className="panel-section">
                <div className="section-heading">
                  <span>A / B Compare</span>
                  {bothPinned && <span className="kbd-cap">B</span>}
                </div>

                <div className="compare-controls">
                  <button
                    type="button"
                    className={`hud-btn hud-btn--cyan ${isCurrentA ? 'is-active' : ''}`}
                    onClick={onPinSeatA}
                    tabIndex={collapsed ? -1 : 0}
                  >
                    <Pin size={12} strokeWidth={1.75} />
                    <span>Pin A</span>
                  </button>
                  <button
                    type="button"
                    className={`hud-btn hud-btn--rose ${isCurrentB ? 'is-active' : ''}`}
                    onClick={onPinSeatB}
                    tabIndex={collapsed ? -1 : 0}
                  >
                    <Pin size={12} strokeWidth={1.75} />
                    <span>Pin B</span>
                  </button>
                  {bothPinned && (
                    <button
                      type="button"
                      className="hud-btn is-active"
                      onClick={onSwapCompare}
                      tabIndex={collapsed ? -1 : 0}
                    >
                      <ArrowLeftRight size={12} strokeWidth={1.75} />
                      <span>Swap A/B</span>
                    </button>
                  )}
                  {(compareSeatA || compareSeatB) && (
                    <button
                      type="button"
                      className="hud-btn hud-btn--icon"
                      style={{ width: 26, height: 26 }}
                      onClick={onClearCompare}
                      aria-label="Clear pinned comparison seats"
                      tabIndex={collapsed ? -1 : 0}
                    >
                      <X size={12} strokeWidth={1.75} />
                    </button>
                  )}
                </div>

                {(compareSeatA || compareSeatB) && (
                  <div className="compare-pills">
                    <button
                      type="button"
                      className="compare-slot-pill compare-slot-pill--a"
                      disabled={!compareSeatA}
                      onClick={() => onSelectCompareSeat('A')}
                      tabIndex={collapsed ? -1 : 0}
                    >
                      <span className="compare-slot-tag compare-slot-tag--a">A</span>
                      <span className="compare-slot-id">
                        {compareSeatA ? compareSeatA.id : 'Unpinned'}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="compare-slot-pill compare-slot-pill--b"
                      disabled={!compareSeatB}
                      onClick={() => onSelectCompareSeat('B')}
                      tabIndex={collapsed ? -1 : 0}
                    >
                      <span className="compare-slot-tag compare-slot-tag--b">B</span>
                      <span className="compare-slot-id">
                        {compareSeatB ? compareSeatB.id : 'Unpinned'}
                      </span>
                    </button>
                  </div>
                )}

                {bothPinned && compareSeatA && compareSeatB && (
                  <table className="compare-table" aria-label="Seat A vs Seat B comparison">
                    <thead>
                      <tr>
                        <th>Metric</th>
                        <th style={{ color: 'var(--accent-cyan)' }}>A</th>
                        <th style={{ color: 'var(--accent-rose)' }}>B</th>
                        <th>Δ B−A</th>
                      </tr>
                    </thead>
                    <tbody>
                      <CompareRow
                        label="Score"
                        a={compareAnalysisA?.overallScore ?? null}
                        b={compareAnalysisB?.overallScore ?? null}
                        digits={0}
                        higherIsBetter
                      />
                      <CompareRow
                        label="RT60"
                        a={compareAnalysisA?.rt60MidSec ?? null}
                        b={compareAnalysisB?.rt60MidSec ?? null}
                        unit="s"
                        digits={2}
                      />
                      <CompareRow
                        label="C80"
                        a={compareAnalysisA?.c80Db ?? null}
                        b={compareAnalysisB?.c80Db ?? null}
                        unit="dB"
                        digits={1}
                        signed
                      />
                      <CompareRow
                        label="DRR"
                        a={compareAnalysisA?.drrDb ?? null}
                        b={compareAnalysisB?.drrDb ?? null}
                        unit="dB"
                        digits={1}
                        signed
                      />
                      <CompareRow
                        label="ITDG"
                        a={compareAnalysisA?.itdgMs ?? null}
                        b={compareAnalysisB?.itdgMs ?? null}
                        unit="ms"
                        digits={1}
                      />
                      <CompareRow
                        label="Dist"
                        a={compareSeatA.sightline.distanceToStageM}
                        b={compareSeatB.sightline.distanceToStageM}
                        unit="m"
                        digits={1}
                      />
                    </tbody>
                  </table>
                )}
              </section>

              {/* ISO 3382-1 Acoustic Analysis */}
              <section className="panel-section">
                <div className="section-heading">
                  <div className="section-heading-title">
                    <span>ISO 3382-1 Acoustics</span>
                    <SectionInfoTrigger
                      guideId="overall"
                      label="ISO 3382-1 Acoustics"
                      isOpen={activeInfoId === 'overall'}
                      collapsed={collapsed}
                      onToggle={toggleGuide}
                    />
                  </div>
                  {isSimulating && (
                    <span className="sim-status-row" style={{ fontSize: 10.5 }}>
                      <Loader2 size={11} className="spin-icon" />
                      <span>Updating</span>
                    </span>
                  )}
                </div>

                {activeInfoId === 'overall' && (
                  <AcousticGuideCard
                    ref={guideCardRef}
                    guideId="overall"
                    analysis={analysis}
                    collapsed={collapsed}
                    onClose={() => closeGuide(true)}
                  />
                )}

                {simulationError && (
                  <div className="inline-error" role="alert">
                    <AlertTriangle
                      size={14}
                      strokeWidth={1.75}
                      style={{ flexShrink: 0, marginTop: 1 }}
                    />
                    <span>{simulationError}</span>
                  </div>
                )}

                {!analysis && isSimulating && !simulationError && (
                  <div className="skeleton-stack" aria-busy="true">
                    <div className="sim-status-row">
                      <Loader2 size={14} className="spin-icon" />
                      <span>Calculating room acoustics...</span>
                    </div>
                    <div className="skeleton-line" style={{ width: '88%' }} />
                    <div className="skeleton-line" style={{ width: '65%' }} />
                    <div className="skeleton-line" style={{ height: 76 }} />
                  </div>
                )}

                {analysis && (
                  <>
                    <div className="score-hero">
                      <div className="score-ring-wrap">
                        <svg width={58} height={58} viewBox="0 0 58 58">
                          <circle
                            cx={29}
                            cy={29}
                            r={ringRadius}
                            fill="none"
                            stroke="rgba(255, 240, 214, 0.1)"
                            strokeWidth={4.5}
                          />
                          <circle
                            cx={29}
                            cy={29}
                            r={ringRadius}
                            fill="none"
                            stroke={scoreColor(analysis.overallScore)}
                            strokeWidth={4.5}
                            strokeLinecap="round"
                            strokeDasharray={ringCircumference}
                            strokeDashoffset={ringOffset}
                            transform="rotate(-90 29 29)"
                          />
                        </svg>
                        <div className="score-ring-value">
                          <span className="score-ring-num">
                            {Math.round(analysis.overallScore)}
                          </span>
                          <span className="score-ring-unit">/100</span>
                        </div>
                      </div>
                      <p className="score-summary">{analysis.characterSummary}</p>
                    </div>

                    {analysis.directSoundOccluded && (
                      <div className="overhang-warning" role="note">
                        <AlertTriangle
                          size={13}
                          strokeWidth={1.75}
                          style={{ flexShrink: 0, marginTop: 1 }}
                        />
                        <span>
                          Direct sound path partially occluded; early reflections
                          carry primary energy.
                        </span>
                      </div>
                    )}

                    <div className="metric-grid">
                      <MetricCellButton
                        guideId="rt60"
                        code="RT60"
                        value={`${analysis.rt60MidSec.toFixed(2)} s`}
                        sub="Reverb"
                        isActive={activeInfoId === 'rt60'}
                        collapsed={collapsed}
                        onToggle={toggleGuide}
                      />
                      <MetricCellButton
                        guideId="edt"
                        code="EDT"
                        value={`${analysis.edtSec.toFixed(2)} s`}
                        sub="Early decay"
                        isActive={activeInfoId === 'edt'}
                        collapsed={collapsed}
                        onToggle={toggleGuide}
                      />
                      <MetricCellButton
                        guideId="c80"
                        code="C80"
                        value={`${formatSigned(analysis.c80Db, 1)} dB`}
                        sub="Clarity"
                        isActive={activeInfoId === 'c80'}
                        collapsed={collapsed}
                        onToggle={toggleGuide}
                      />
                      <MetricCellButton
                        guideId="d50"
                        code="D50"
                        value={`${Math.round(analysis.d50Pct)}%`}
                        sub="Definition"
                        isActive={activeInfoId === 'd50'}
                        collapsed={collapsed}
                        onToggle={toggleGuide}
                      />
                      <MetricCellButton
                        guideId="drr"
                        code="DRR"
                        value={`${formatSigned(analysis.drrDb, 1)} dB`}
                        sub="Direct/Rev"
                        isActive={activeInfoId === 'drr'}
                        collapsed={collapsed}
                        onToggle={toggleGuide}
                      />
                      <MetricCellButton
                        guideId="itdg"
                        code="ITDG"
                        value={`${analysis.itdgMs.toFixed(1)} ms`}
                        sub="Intimacy"
                        isActive={activeInfoId === 'itdg'}
                        collapsed={collapsed}
                        onToggle={toggleGuide}
                      />
                      <MetricCellButton
                        guideId="lf80"
                        code="LF80"
                        value={`${Math.round(analysis.lf80 * 100)}%`}
                        sub="Lateral"
                        isActive={activeInfoId === 'lf80'}
                        collapsed={collapsed}
                        onToggle={toggleGuide}
                      />
                      <MetricCellButton
                        guideId="bassRatio"
                        code="Bass Ratio"
                        value={analysis.bassRatio.toFixed(2)}
                        sub="Warmth"
                        isActive={activeInfoId === 'bassRatio'}
                        collapsed={collapsed}
                        onToggle={toggleGuide}
                      />
                      {(() => {
                        const tone = slapBackTone(analysis.slapBackRisk);
                        return (
                          <MetricCellButton
                            guideId="slapBack"
                            code="Slap-Back"
                            value={tone.label}
                            valueColor={tone.color}
                            sub="Echo risk"
                            isActive={activeInfoId === 'slapBack'}
                            collapsed={collapsed}
                            onToggle={toggleGuide}
                          />
                        );
                      })()}
                    </div>

                    {activeGridGuideId && (
                      <AcousticGuideCard
                        ref={guideCardRef}
                        guideId={activeGridGuideId}
                        analysis={analysis}
                        collapsed={collapsed}
                        onClose={() => closeGuide(true)}
                      />
                    )}
                  </>
                )}
              </section>

              {/* 6-Band Frequency Response Chart */}
              {analysis && (
                <section className="panel-section">
                  <div className="section-heading">
                    <div className="section-heading-title">
                      <span>Octave Frequency Response</span>
                      <SectionInfoTrigger
                        guideId="frequencyResponse"
                        label="Octave Frequency Response"
                        isOpen={activeInfoId === 'frequencyResponse'}
                        collapsed={collapsed}
                        onToggle={toggleGuide}
                      />
                    </div>
                    <span className="section-heading-unit mono">dB</span>
                  </div>
                  {activeInfoId === 'frequencyResponse' && (
                    <AcousticGuideCard
                      ref={guideCardRef}
                      guideId="frequencyResponse"
                      analysis={analysis}
                      collapsed={collapsed}
                      onClose={() => closeGuide(true)}
                    />
                  )}
                  <OctaveResponseChart values={analysis.frequencyResponseDb} />
                </section>
              )}

              {/* Schroeder Energy Decay Curve */}
              {analysis && (
                <section className="panel-section">
                  <div className="section-heading">
                    <div className="section-heading-title">
                      <span>Schroeder Decay (EDC)</span>
                      <SectionInfoTrigger
                        guideId="schroederEdc"
                        label="Schroeder Decay (EDC)"
                        isOpen={activeInfoId === 'schroederEdc'}
                        collapsed={collapsed}
                        onToggle={toggleGuide}
                      />
                    </div>
                    <span className="section-heading-unit mono">
                      0 to −60 dB
                    </span>
                  </div>
                  {activeInfoId === 'schroederEdc' && (
                    <AcousticGuideCard
                      ref={guideCardRef}
                      guideId="schroederEdc"
                      analysis={analysis}
                      collapsed={collapsed}
                      onClose={() => closeGuide(true)}
                    />
                  )}
                  <SchroederDecayChart analysis={analysis} />
                </section>
              )}
            </>
          )}
        </div>
      </aside>
    </>
  );
});

function CompareRow({
  label,
  a,
  b,
  unit = '',
  digits = 1,
  signed = false,
  higherIsBetter = false,
}: {
  readonly label: string;
  readonly a: number | null;
  readonly b: number | null;
  readonly unit?: string;
  readonly digits?: number;
  readonly signed?: boolean;
  readonly higherIsBetter?: boolean;
}) {
  const fmtVal = (v: number | null) => {
    if (v === null) return '—';
    const num = signed ? formatSigned(v, digits) : v.toFixed(digits);
    return unit ? `${num}${unit}` : num;
  };

  let deltaStr = '—';
  let deltaClass = 'delta-neutral';
  if (a !== null && b !== null) {
    const diff = b - a;
    if (Math.abs(diff) < Math.pow(10, -digits) * 0.5) {
      deltaStr = '0';
    } else {
      deltaStr = `${formatSigned(diff, digits)}${unit}`;
      if (higherIsBetter) {
        deltaClass = diff > 0 ? 'delta-pos' : 'delta-neg';
      } else {
        deltaClass = 'delta-neutral';
      }
    }
  }

  return (
    <tr>
      <td>{label}</td>
      <td>{fmtVal(a)}</td>
      <td>{fmtVal(b)}</td>
      <td className={deltaClass}>{deltaStr}</td>
    </tr>
  );
}

function guidePanelDomId(guideId: AcousticGuideId): string {
  return `acoustic-guide-panel-${guideId}`;
}

function SectionInfoTrigger({
  guideId,
  label,
  isOpen,
  collapsed,
  onToggle,
}: {
  readonly guideId: AcousticGuideId;
  readonly label: string;
  readonly isOpen: boolean;
  readonly collapsed: boolean;
  readonly onToggle: (id: AcousticGuideId) => void;
}) {
  return (
    <button
      type="button"
      className={`section-info-btn ${isOpen ? 'is-active' : ''}`}
      data-guide-trigger={guideId}
      onClick={() => onToggle(guideId)}
      aria-label={`Explain ${label}`}
      aria-expanded={isOpen}
      aria-controls={isOpen ? guidePanelDomId(guideId) : undefined}
      title={`What ${label} means`}
      tabIndex={collapsed ? -1 : 0}
    >
      <Info size={12} strokeWidth={1.85} aria-hidden="true" />
    </button>
  );
}

function MetricCellButton({
  guideId,
  code,
  value,
  valueColor,
  sub,
  isActive,
  collapsed,
  onToggle,
}: {
  readonly guideId: AcousticGuideId;
  readonly code: string;
  readonly value: string;
  readonly valueColor?: string;
  readonly sub: string;
  readonly isActive: boolean;
  readonly collapsed: boolean;
  readonly onToggle: (id: AcousticGuideId) => void;
}) {
  return (
    <button
      type="button"
      className={`metric-cell metric-cell--interactive ${isActive ? 'is-active' : ''}`}
      data-guide-trigger={guideId}
      onClick={() => onToggle(guideId)}
      aria-expanded={isActive}
      aria-controls={isActive ? guidePanelDomId(guideId) : undefined}
      aria-label={`${code} (${sub}): ${value}`}
      title={`Explain ${code} (${sub})`}
      tabIndex={collapsed ? -1 : 0}
    >
      <span className="metric-cell-head">
        <span className="metric-code">{code}</span>
        <Info
          size={10}
          strokeWidth={1.85}
          className="metric-info-icon"
          aria-hidden="true"
        />
      </span>
      <span
        className="metric-val"
        style={valueColor ? { color: valueColor } : undefined}
      >
        {value}
      </span>
      <span className="metric-sub">{sub}</span>
    </button>
  );
}

export interface AcousticGuideCardProps {
  readonly guideId: AcousticGuideId;
  readonly analysis: SeatAcousticAnalysis | null;
  readonly collapsed?: boolean;
  readonly onClose: () => void;
  readonly ref?: Ref<HTMLDivElement>;
}

export function AcousticGuideCard({
  guideId,
  analysis,
  collapsed = false,
  onClose,
  ref,
}: AcousticGuideCardProps) {
  const entry = ACOUSTIC_GUIDE_ENTRIES[guideId];
  const interpretation = analysis
    ? interpretAcousticMetric(guideId, analysis)
    : null;
  const panelId = guidePanelDomId(guideId);
  const titleId = `${panelId}-title`;

  return (
    <div
      ref={ref}
      id={panelId}
      className="metric-guide-card"
      role="region"
      aria-labelledby={titleId}
    >
      <div className="metric-guide-header">
        <div className="metric-guide-title-wrap">
          <span className="metric-guide-code mono">{entry.code}</span>
          <span id={titleId} className="metric-guide-title">
            {entry.title}
          </span>
        </div>
        <button
          type="button"
          className="metric-guide-close"
          onClick={onClose}
          aria-label={`Close ${entry.code} explanation`}
          tabIndex={collapsed ? -1 : 0}
        >
          <X size={12} strokeWidth={1.9} aria-hidden="true" />
        </button>
      </div>

      {interpretation && (
        <div className="metric-guide-live">
          <div className="metric-guide-live-top">
            <span className="metric-guide-live-label">This seat</span>
            <span className="metric-guide-live-val mono">
              {interpretation.reading}
            </span>
            <span
              className={`guide-verdict guide-verdict--${interpretation.tone}`}
            >
              {interpretation.verdict}
            </span>
          </div>
          <p className="metric-guide-live-detail">{interpretation.detail}</p>
        </div>
      )}

      <div className="metric-guide-body">
        <div className="metric-guide-block">
          <span className="metric-guide-label">What it is</span>
          <p className="metric-guide-text">{entry.whatItIs}</p>
        </div>

        <div className="metric-guide-block">
          <span className="metric-guide-label">What it does to sound</span>
          <p className="metric-guide-text">{entry.soundEffect}</p>
        </div>

        <div className="metric-guide-block">
          <span className="metric-guide-label">How to read the numbers</span>
          <table
            className="guide-range-table"
            aria-label={`${entry.code} reference ranges`}
          >
            <tbody>
              {entry.ranges.map((row) => (
                <tr key={row.label}>
                  <th scope="row" className="guide-range-name">
                    {row.label}
                  </th>
                  <td className="guide-range-val mono">{row.range}</td>
                  <td className="guide-range-feel">{row.feel}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
