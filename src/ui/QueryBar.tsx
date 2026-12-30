import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CornerDownLeft, Search, X } from 'lucide-react';
import {
  buildSuggestedQueries,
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
  const inputRef = useRef<HTMLInputElement | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const suggestedQueries = useMemo(
    () => buildSuggestedQueries(queryContext),
    [queryContext],
  );

  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setFeedback(null);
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
    onExecuteIntent(intent);
    onClose();
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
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
            onChange={(e) => setInputValue(e.target.value)}
            placeholder="Find a seat, compare two seats, switch venue, or adjust acoustics..."
            aria-label="Command input"
            autoComplete="off"
            spellCheck={false}
          />
          <button
            type="submit"
            className="hud-btn is-active"
            aria-label="Run command"
          >
            <span>Run</span>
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
