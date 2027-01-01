import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CornerDownLeft, MapPin, Search, X } from 'lucide-react';
import {
  buildSuggestedQueries,
  findSeatMatchPreview,
  parseNaturalLanguageQuery,
  type ParsedQueryIntent,
  type QueryContext,
} from '../query';

export interface QueryOutcomeBanner {
  readonly kind: 'success' | 'warning' | 'info';
  readonly summary: string;
}

export interface QueryBarProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly queryContext: QueryContext;
  readonly onExecuteIntent: (intent: ParsedQueryIntent) => void;
  readonly onSelectSeatById: (seatId: string) => void;
}

interface ModalFeedback {
  readonly kind: 'warning' | 'info';
  readonly message: string;
  readonly closestSeatId: string | null;
  readonly closestSeatLabel: string | null;
  readonly suggestions: readonly string[];
}

export function QueryBar({
  isOpen,
  onClose,
  queryContext,
  onExecuteIntent,
  onSelectSeatById,
}: QueryBarProps) {
  const [inputValue, setInputValue] = useState('');
  const [feedback, setFeedback] = useState<ModalFeedback | null>(null);
  const [activeMatchIndex, setActiveMatchIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const suggestedQueries = useMemo(
    () => buildSuggestedQueries(queryContext),
    [queryContext],
  );

  const livePreview = useMemo(
    () => findSeatMatchPreview(inputValue, queryContext.venue),
    [inputValue, queryContext.venue],
  );
  const liveMatches = livePreview.seats;
  const liveAggregatedMapping = livePreview.aggregatedMapping;

  const placeholderText = queryContext.venue.seatLookupAggregation?.sampleQuery
    ? `Find a ticket (e.g. ${queryContext.venue.seatLookupAggregation.sampleQuery}), compare seats, or adjust acoustics...`
    : 'Find a seat (e.g. P27, B10), compare two seats, switch venue, or adjust acoustics...';

  useEffect(() => {
    setActiveMatchIndex(-1);
  }, [inputValue, queryContext.venue.id]);

  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setFeedback(null);
    setActiveMatchIndex(-1);
    const id = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => {
      window.cancelAnimationFrame(id);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [isOpen]);

  const handleModalKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (liveMatches.length > 0 && event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveMatchIndex((prev) => (prev + 1) % liveMatches.length);
      return;
    }
    if (liveMatches.length > 0 && event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveMatchIndex((prev) =>
        prev <= 0 ? liveMatches.length - 1 : prev - 1,
      );
      return;
    }
    if (event.key !== 'Tab' || !modalRef.current) return;
    const focusables = Array.from(
      modalRef.current.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ),
    );
    if (focusables.length === 0) return;
    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;
    if (event.shiftKey) {
      if (document.activeElement === first || !modalRef.current.contains(document.activeElement)) {
        event.preventDefault();
        last.focus();
      }
    } else if (document.activeElement === last || !modalRef.current.contains(document.activeElement)) {
      event.preventDefault();
      first.focus();
    }
  };

  if (!isOpen) return null;

  const runQuery = (raw: string) => {
    const intent = parseNaturalLanguageQuery(raw, queryContext);

    if (intent.type === 'not-found') {
      setFeedback({
        kind: 'warning',
        message: intent.reason,
        closestSeatId: intent.closestSeat?.id ?? null,
        closestSeatLabel: intent.closestSeat?.label ?? null,
        suggestions: intent.suggestions,
      });
      return;
    }

    if (intent.type === 'help') {
      setFeedback({
        kind: 'info',
        message: intent.guidance,
        closestSeatId: null,
        closestSeatLabel: null,
        suggestions: intent.examples,
      });
      return;
    }

    if (intent.type === 'unknown') {
      setFeedback({
        kind: 'warning',
        message: intent.summary,
        closestSeatId: null,
        closestSeatLabel: null,
        suggestions: intent.examples,
      });
      return;
    }

    setFeedback(null);
    setInputValue('');
    setActiveMatchIndex(-1);
    onExecuteIntent(intent);
    onClose();
  };

  const highlightLiveMatches = () => {
    const first = liveMatches[0];
    if (!first) return;
    const trimmed = inputValue.trim();
    setFeedback(null);
    setInputValue('');
    setActiveMatchIndex(-1);
    onExecuteIntent({
      type: 'select-seat',
      rawQuery: trimmed,
      seat: first,
      matchedSeats: liveMatches,
      matchKind: 'fuzzy',
      summary: `Highlighted ${liveMatches.length} seats matching "${trimmed}" — showing ${first.label} (${first.id}).`,
    });
    onClose();
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (activeMatchIndex >= 0 && liveMatches[activeMatchIndex]) {
      if (liveAggregatedMapping && liveMatches.length === 1) {
        runQuery(inputValue);
        return;
      }
      const chosen = liveMatches[activeMatchIndex]!;
      setFeedback(null);
      setInputValue('');
      setActiveMatchIndex(-1);
      onSelectSeatById(chosen.id);
      onClose();
      return;
    }
    if (liveMatches.length > 1) {
      highlightLiveMatches();
      return;
    }
    runQuery(inputValue);
  };

  const chipsToShow =
    feedback && feedback.suggestions.length > 0
      ? feedback.suggestions
      : suggestedQueries;

  return (
    <div
      className="query-backdrop hud-interactive"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={modalRef}
        className="query-modal hud-surface"
        role="dialog"
        aria-modal="true"
        aria-label="Seat and venue command bar"
        onKeyDown={handleModalKeyDown}
      >
        <form className="query-form" onSubmit={handleSubmit}>
          <Search
            size={16}
            strokeWidth={1.75}
            style={{ color: 'var(--accent-brass)', flexShrink: 0 }}
          />
          <input
            ref={inputRef}
            type="text"
            className="query-input"
            value={inputValue}
            onChange={(e) => {
              setInputValue(e.target.value);
              setFeedback(null);
            }}
            placeholder={placeholderText}
            aria-label="Command input"
            autoComplete="off"
            spellCheck={false}
          />
          <button
            type="submit"
            className="hud-btn is-active"
            aria-label="Run command"
          >
            <span>
              {activeMatchIndex >= 0
                ? 'Jump'
                : liveMatches.length > 1
                  ? `Highlight ${liveMatches.length}`
                  : 'Run'}
            </span>
            <CornerDownLeft size={12} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            className="hud-btn hud-btn--icon"
            onClick={onClose}
            aria-label="Close command bar"
          >
            <X size={14} strokeWidth={1.75} />
          </button>
        </form>

        {liveMatches.length > 0 && (
          <div className="query-matches" role="region" aria-label="Matching seats">
            <div className="query-matches-head">
              <span className="query-matches-title">
                <MapPin size={12} strokeWidth={1.85} style={{ color: '#2dd4bf' }} />
                <span>
                  {liveAggregatedMapping
                    ? `Mapped ${liveAggregatedMapping.queriedLabel} (~${liveAggregatedMapping.downscaleRatio}:1 aggregated seat)`
                    : `${liveMatches.length} matching ${liveMatches.length === 1 ? 'seat' : 'seats'} in ${queryContext.venue.name}`}
                </span>
              </span>
              {liveMatches.length > 1 ? (
                <button
                  type="button"
                  className="query-highlight-all-btn"
                  onClick={highlightLiveMatches}
                >
                  Highlight all {liveMatches.length} on map &amp; 3D
                </button>
              ) : (
                <span className="query-matches-hint">Enter to jump</span>
              )}
            </div>
            <div className="query-match-list" role="listbox" aria-label="Seat search matches">
              {liveMatches.map((seat, idx) => {
                const isSelectedRow = idx === activeMatchIndex;
                return (
                  <button
                    key={seat.id}
                    type="button"
                    role="option"
                    aria-selected={isSelectedRow}
                    className={`query-match-row ${isSelectedRow ? 'is-focused' : ''}`}
                    onMouseEnter={() => setActiveMatchIndex(idx)}
                    onClick={() => {
                      if (liveAggregatedMapping && liveMatches.length === 1) {
                        runQuery(inputValue);
                        return;
                      }
                      setFeedback(null);
                      setInputValue('');
                      setActiveMatchIndex(-1);
                      onSelectSeatById(seat.id);
                      onClose();
                    }}
                  >
                    <span className="query-match-id mono">{seat.id}</span>
                    <span className="query-match-label">{seat.label}</span>
                    <span className="query-match-meta mono">
                      {seat.sightline.distanceToStageM.toFixed(1)} m
                    </span>
                  </button>
                );
              })}
            </div>
            {liveAggregatedMapping?.note && (
              <div className="query-matches-hint">
                Note: {liveAggregatedMapping.note.trim().replace(/\.+$/, '')}.
              </div>
            )}
          </div>
        )}

        {feedback && (
          <div
            className={`query-feedback ${
              feedback.kind === 'info' ? 'query-feedback--info' : ''
            }`}
            role="status"
          >
            <div className="query-feedback-head">
              <span>{feedback.message}</span>
            </div>
            {feedback.closestSeatId && feedback.closestSeatLabel && (
              <div>
                <button
                  type="button"
                  className="hud-btn is-active"
                  style={{ height: 26, fontSize: 11.5 }}
                  onClick={() => {
                    onSelectSeatById(feedback.closestSeatId!);
                    setInputValue('');
                    setFeedback(null);
                    onClose();
                  }}
                >
                  <span>
                    Jump to {feedback.closestSeatLabel} ({feedback.closestSeatId})
                  </span>
                  <ArrowRight size={12} strokeWidth={1.75} />
                </button>
              </div>
            )}
          </div>
        )}

        <div className="query-suggestions">
          <div className="section-heading" style={{ marginBottom: 0 }}>
            <span>{feedback ? 'Try instead' : 'Examples'}</span>
            <span className="kbd-cap">Esc</span>
          </div>
          <div className="suggestion-chips">
            {chipsToShow.map((example) => (
              <button
                key={example}
                type="button"
                className="suggestion-chip"
                onClick={() => {
                  setInputValue(example);
                  runQuery(example);
                }}
              >
                <span>{example}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
