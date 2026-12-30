import { memo } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  ChevronRight,
  Loader2,
  Pin,
  X,
} from 'lucide-react';
import {
  OCTAVE_BANDS_HZ,
  type SeatAcousticAnalysis,
  type SlapBackRisk,
} from '../acoustics';
import type {
  SeatAvailabilityStatus,
  SeatTicketingState,
} from '../adapters/ticketing';
import type { Seat, SightlineQuality } from '../venues/types';

export interface AcousticInspectorProps {
  readonly seat: Seat | null;
  readonly analysis: SeatAcousticAnalysis | null;
  readonly isSimulating: boolean;
  readonly simulationError: string | null;
  readonly ticketingState: SeatTicketingState | null;
  readonly currency: 'SGD' | 'USD';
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

function formatCurrency(price: number, currency: 'SGD' | 'USD'): string {
  return currency === 'SGD' ? `S$${price}` : `$${price}`;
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

function statusBadge(status: SeatAvailabilityStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'available':
      return { label: 'Available', className: 'badge--emerald' };
    case 'held':
      return { label: 'Held', className: 'badge--amber' };
    case 'sold':
      return { label: 'Sold', className: 'badge--muted' };
    case 'wheelchair':
      return { label: 'Accessible', className: 'badge--cyan' };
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
  ticketingState,
  currency,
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
  const isCurrentA = Boolean(seat && compareSeatA && seat.id === compareSeatA.id);
  const isCurrentB = Boolean(seat && compareSeatB && seat.id === compareSeatB.id);
  const bothPinned = Boolean(compareSeatA && compareSeatB);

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
              {/* Seat Sightline & Ticket Metadata */}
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

                {ticketingState && (
                  <div className="ticket-row">
                    <div>
                      <span className="ticket-price">
                        {formatCurrency(ticketingState.price, currency)}
                      </span>
                      <span className="ticket-cat">{ticketingState.category}</span>
                    </div>
                    {(() => {
                      const sb = statusBadge(ticketingState.status);
                      return (
                        <span className={`badge ${sb.className}`}>{sb.label}</span>
                      );
                    })()}
                  </div>
                )}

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
                  <span>ISO 3382-1 Acoustics</span>
                  {isSimulating && (
                    <span className="sim-status-row" style={{ fontSize: 10.5 }}>
                      <Loader2 size={11} className="spin-icon" />
                      <span>Updating</span>
                    </span>
                  )}
                </div>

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
                      <div className="metric-cell">
                        <span className="metric-code">RT60</span>
                        <span className="metric-val">
                          {analysis.rt60MidSec.toFixed(2)} s
                        </span>
                        <span className="metric-sub">Reverb</span>
                      </div>
                      <div className="metric-cell">
                        <span className="metric-code">EDT</span>
                        <span className="metric-val">
                          {analysis.edtSec.toFixed(2)} s
                        </span>
                        <span className="metric-sub">Early decay</span>
                      </div>
                      <div className="metric-cell">
                        <span className="metric-code">C80</span>
                        <span className="metric-val">
                          {formatSigned(analysis.c80Db, 1)} dB
                        </span>
                        <span className="metric-sub">Clarity</span>
                      </div>
                      <div className="metric-cell">
                        <span className="metric-code">D50</span>
                        <span className="metric-val">
                          {Math.round(analysis.d50Pct)}%
                        </span>
                        <span className="metric-sub">Definition</span>
                      </div>
                      <div className="metric-cell">
                        <span className="metric-code">DRR</span>
                        <span className="metric-val">
                          {formatSigned(analysis.drrDb, 1)} dB
                        </span>
                        <span className="metric-sub">Direct/Rev</span>
                      </div>
                      <div className="metric-cell">
                        <span className="metric-code">ITDG</span>
                        <span className="metric-val">
                          {analysis.itdgMs.toFixed(1)} ms
                        </span>
                        <span className="metric-sub">Intimacy</span>
                      </div>
                      <div className="metric-cell">
                        <span className="metric-code">LF80</span>
                        <span className="metric-val">
                          {Math.round(analysis.lf80 * 100)}%
                        </span>
                        <span className="metric-sub">Lateral</span>
                      </div>
                      <div className="metric-cell">
                        <span className="metric-code">Bass Ratio</span>
                        <span className="metric-val">
                          {analysis.bassRatio.toFixed(2)}
                        </span>
                        <span className="metric-sub">Warmth</span>
                      </div>
                      <div className="metric-cell">
                        <span className="metric-code">Slap-Back</span>
                        {(() => {
                          const tone = slapBackTone(analysis.slapBackRisk);
                          return (
                            <span
                              className="metric-val"
                              style={{ color: tone.color }}
                            >
                              {tone.label}
                            </span>
                          );
                        })()}
                        <span className="metric-sub">Echo risk</span>
                      </div>
                    </div>
                  </>
                )}
              </section>

              {/* 6-Band Frequency Response Chart */}
              {analysis && (
                <section className="panel-section">
                  <div className="section-heading">
                    <span>Octave Frequency Response</span>
                    <span className="mono" style={{ fontSize: 10 }}>
                      dB
                    </span>
                  </div>
                  <OctaveResponseChart values={analysis.frequencyResponseDb} />
                </section>
              )}

              {/* Schroeder Energy Decay Curve */}
              {analysis && (
                <section className="panel-section">
                  <div className="section-heading">
                    <span>Schroeder Decay (EDC)</span>
                    <span className="mono" style={{ fontSize: 10 }}>
                      0 to −60 dB
                    </span>
                  </div>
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
