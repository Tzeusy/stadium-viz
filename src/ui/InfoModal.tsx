import { useEffect, useMemo, useRef } from 'react';
import {
  BookOpen,
  ExternalLink,
  GitBranch,
  Info,
  X,
} from 'lucide-react';
import type { VenueSummary } from '../venues/types';
import {
  buildProjectLinks,
  formatDisplayHost,
  HOW_IT_WAS_BUILT_ITEMS,
  MODEL_DISCLAIMER,
  PROJECT_INFO,
  RESOURCE_CREDITS,
  sanitizeExternalUrl,
  WHAT_THIS_IS_PARAGRAPHS,
} from './aboutInfo';

export interface InfoModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly venues: readonly VenueSummary[];
  readonly activeVenueId: string;
  readonly blogPostUrl?: string | null;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

export function InfoModal({
  isOpen,
  onClose,
  venues,
  activeVenueId,
  blogPostUrl = PROJECT_INFO.blogPostUrl,
}: InfoModalProps) {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const projectLinks = useMemo(
    () => buildProjectLinks(blogPostUrl),
    [blogPostUrl],
  );

  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const frameId = window.requestAnimationFrame(() => {
      closeButtonRef.current?.focus();
    });

    return () => {
      window.cancelAnimationFrame(frameId);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [isOpen]);

  const handleModalKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }

    if (event.key !== 'Tab' || !modalRef.current) return;
    const focusables = Array.from(
      modalRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
    );
    if (focusables.length === 0) return;

    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;
    if (event.shiftKey) {
      if (
        document.activeElement === first ||
        !modalRef.current.contains(document.activeElement)
      ) {
        event.preventDefault();
        last.focus();
      }
    } else if (
      document.activeElement === last ||
      !modalRef.current.contains(document.activeElement)
    ) {
      event.preventDefault();
      first.focus();
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="info-backdrop hud-interactive"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={modalRef}
        className="info-modal hud-surface"
        role="dialog"
        aria-modal="true"
        aria-labelledby="info-modal-title"
        onKeyDown={handleModalKeyDown}
      >
        <div className="info-modal-header">
          <div className="info-modal-title-wrap">
            <Info
              size={15}
              strokeWidth={1.85}
              style={{ color: 'var(--accent-brass)', flexShrink: 0 }}
              aria-hidden="true"
            />
            <h2 id="info-modal-title" className="info-modal-title">
              About {PROJECT_INFO.name}
            </h2>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="hud-btn hud-btn--icon"
            onClick={onClose}
            aria-label="Close about dialog"
          >
            <X size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <div
          className="info-modal-body"
          tabIndex={0}
          aria-label="About Stadium Viz details"
        >
          {/* 1. What this is */}
          <section className="info-section" aria-labelledby="info-sec-what">
            <h3 id="info-sec-what" className="section-heading info-sec-heading">
              What this is
            </h3>
            <div className="info-prose">
              {WHAT_THIS_IS_PARAGRAPHS.map((paragraph, idx) => (
                <p key={idx}>{paragraph}</p>
              ))}
              <p className="info-disclaimer">{MODEL_DISCLAIMER}</p>
            </div>
          </section>

          {/* 2. How it was built + Blog post (TBD) & Repository links */}
          <section className="info-section" aria-labelledby="info-sec-built">
            <h3
              id="info-sec-built"
              className="section-heading info-sec-heading"
            >
              How it was built
            </h3>
            <dl className="info-build-list">
              {HOW_IT_WAS_BUILT_ITEMS.map((item) => (
                <div key={item.id} className="info-build-row">
                  <dt className="info-build-term">{item.label}</dt>
                  <dd className="info-build-desc">{item.detail}</dd>
                </div>
              ))}
            </dl>

            <ul className="info-links-list" aria-label="Project links">
              {projectLinks.map((link) => {
                const IconComponent =
                  link.id === 'repository' ? GitBranch : BookOpen;
                return (
                  <li key={link.id} className="info-link-item">
                    {link.url ? (
                      <a
                        className="info-link-row info-link-row--interactive"
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <IconComponent
                          size={14}
                          strokeWidth={1.75}
                          className="info-link-icon"
                          aria-hidden="true"
                        />
                        <span className="info-link-copy">
                          <span className="info-link-label">{link.label}</span>
                          <span className="info-link-desc">
                            {link.description}
                          </span>
                        </span>
                        <span className="info-link-action">
                          <span>{formatDisplayHost(link.url)}</span>
                          <ExternalLink
                            size={12}
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                        </span>
                      </a>
                    ) : (
                      <div className="info-link-row info-link-row--pending">
                        <IconComponent
                          size={14}
                          strokeWidth={1.75}
                          className="info-link-icon"
                          aria-hidden="true"
                        />
                        <span className="info-link-copy">
                          <span className="info-link-label">{link.label}</span>
                          <span className="info-link-desc">
                            {link.description}
                          </span>
                        </span>
                        <span className="info-pending-tag mono">
                          {link.pendingLabel ?? 'Link TBD'}
                        </span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          {/* 3. Venue details (strictly driven by registered VenueSummary data) */}
          <section className="info-section" aria-labelledby="info-sec-venues">
            <h3
              id="info-sec-venues"
              className="section-heading info-sec-heading"
            >
              Venue details
            </h3>
            <ul className="info-venue-list">
              {venues.map((venueItem) => {
                const safeOfficialUrl = sanitizeExternalUrl(
                  venueItem.officialUrl,
                );
                const isActive = venueItem.id === activeVenueId;
                return (
                  <li
                    key={venueItem.id}
                    className={`info-venue-row ${isActive ? 'is-current' : ''}`}
                  >
                    <div className="info-venue-meta">
                      <div className="info-venue-name-row">
                        <span className="info-venue-name">
                          {venueItem.name}
                        </span>
                        {isActive && (
                          <span className="info-current-tag">Current</span>
                        )}
                      </div>
                      <p className="info-venue-sub">
                        <span>{venueItem.architectureStyle}</span>
                        {venueItem.acousticsDesigner && (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span>{venueItem.acousticsDesigner}</span>
                          </>
                        )}
                        <span aria-hidden="true"> · </span>
                        <span className="tabular">
                          {venueItem.totalSeats.toLocaleString()} modeled seats
                        </span>
                      </p>
                    </div>

                    {safeOfficialUrl && (
                      <a
                        className="info-external-link"
                        href={safeOfficialUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`${venueItem.name} official venue details (opens in new tab)`}
                      >
                        <span>{formatDisplayHost(safeOfficialUrl)}</span>
                        <ExternalLink
                          size={12}
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      </a>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          {/* 4. Credits & resources */}
          <section className="info-section" aria-labelledby="info-sec-credits">
            <h3
              id="info-sec-credits"
              className="section-heading info-sec-heading"
            >
              Credits &amp; resources
            </h3>
            <ul className="info-credits-list">
              {RESOURCE_CREDITS.map((credit) => {
                const safeUrl = sanitizeExternalUrl(credit.url);
                return (
                  <li key={credit.id} className="info-credit-row">
                    <div className="info-credit-head">
                      {safeUrl ? (
                        <a
                          className="info-credit-link"
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <span>{credit.name}</span>
                          <ExternalLink
                            size={11}
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                        </a>
                      ) : (
                        <span className="info-credit-name">{credit.name}</span>
                      )}
                      {credit.license && (
                        <span className="info-credit-license mono">
                          {credit.license}
                        </span>
                      )}
                    </div>
                    <p className="info-credit-role">{credit.role}</p>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
