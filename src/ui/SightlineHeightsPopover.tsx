import { useEffect, useRef, useState } from 'react';
import { Eye, RotateCcw, Users, X } from 'lucide-react';
import {
  DEFAULT_CROWD_HEIGHT_CM,
  DEFAULT_VIEWER_HEIGHT_CM,
  MAX_PERSON_HEIGHT_CM,
  MIN_PERSON_HEIGHT_CM,
  clampPersonHeightCm,
  computeSeatedCrownHeightM,
  computeSeatedEyeHeightM,
  type CameraMode,
  type CrowdMode,
  type SightlineHeightSettings,
} from '../engine';

export interface SightlineHeightsPopoverProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly heights: SightlineHeightSettings;
  readonly cameraMode: CameraMode;
  readonly crowdMode: CrowdMode;
  readonly onChangeHeights: (patch: Partial<SightlineHeightSettings>) => void;
  readonly onResetHeights: () => void;
  readonly onShowCrowd: () => void;
  readonly onEnterSeatPov: () => void;
}

export function SightlineHeightsPopover({
  isOpen,
  onClose,
  heights,
  cameraMode,
  crowdMode,
  onChangeHeights,
  onResetHeights,
  onShowCrowd,
  onEnterSeatPov,
}: SightlineHeightsPopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [viewerDraft, setViewerDraft] = useState(
    String(heights.viewerHeightCm),
  );
  const [crowdDraft, setCrowdDraft] = useState(String(heights.crowdHeightCm));

  useEffect(() => {
    setViewerDraft(String(heights.viewerHeightCm));
  }, [heights.viewerHeightCm]);

  useEffect(() => {
    setCrowdDraft(String(heights.crowdHeightCm));
  }, [heights.crowdHeightCm]);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if ((target as HTMLElement).closest?.('[data-heights-trigger="true"]')) {
        return;
      }
      onClose();
    };
    window.addEventListener('pointerdown', handlePointerDown);
    return () => window.removeEventListener('pointerdown', handlePointerDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isCustomized =
    heights.viewerHeightCm !== DEFAULT_VIEWER_HEIGHT_CM ||
    heights.crowdHeightCm !== DEFAULT_CROWD_HEIGHT_CM;

  const seatedEyeCm = Math.round(
    computeSeatedEyeHeightM(heights.viewerHeightCm) * 100,
  );
  const seatedCrownCm = Math.round(
    computeSeatedCrownHeightM(heights.crowdHeightCm) * 100,
  );
  const clearanceDeltaCm = seatedEyeCm - seatedCrownCm;

  const commitDraft = (
    field: 'viewerHeightCm' | 'crowdHeightCm',
    raw: string,
    currentVal: number,
    setDraft: (val: string) => void,
  ) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setDraft(String(currentVal));
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(String(currentVal));
      return;
    }
    const clamped = clampPersonHeightCm(parsed, currentVal);
    setDraft(String(clamped));
    if (clamped !== currentVal) {
      onChangeHeights({ [field]: clamped });
    }
  };

  const handleDraftChange = (
    field: 'viewerHeightCm' | 'crowdHeightCm',
    raw: string,
    setDraft: (val: string) => void,
  ) => {
    setDraft(raw);
    const trimmed = raw.trim();
    if (!trimmed) return;
    const parsed = Number(trimmed);
    if (
      Number.isFinite(parsed) &&
      parsed >= MIN_PERSON_HEIGHT_CM &&
      parsed <= MAX_PERSON_HEIGHT_CM
    ) {
      onChangeHeights({ [field]: Math.round(parsed) });
    }
  };

  return (
    <div
      ref={popoverRef}
      className="heights-popover hud-surface hud-interactive"
      role="dialog"
      aria-label="Viewer and crowd heights"
    >
      <div className="popover-header">
        <span className="popover-title">Viewer &amp; Crowd Heights</span>
        <div className="heights-header-actions">
          <button
            type="button"
            className="heights-reset-btn"
            onClick={onResetHeights}
            disabled={!isCustomized}
            title={`Reset both heights to ${DEFAULT_VIEWER_HEIGHT_CM} cm`}
          >
            <RotateCcw size={11} strokeWidth={2} />
            <span>Reset</span>
          </button>
          <button
            type="button"
            className="hud-btn hud-btn--icon"
            onClick={onClose}
            aria-label="Close height settings"
          >
            <X size={14} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* Viewer Height (Seat POV Eye Level) */}
      <div className="height-field">
        <div className="height-field-head">
          <div className="height-field-labels">
            <label htmlFor="viewer-height-cm" className="height-field-label">
              Your Height
            </label>
            <span className="height-field-sub mono">
              Seated eye {seatedEyeCm} cm
            </span>
          </div>
          <div className="cm-input-wrap">
            <input
              id="viewer-height-cm"
              type="number"
              inputMode="numeric"
              className="cm-input mono"
              min={MIN_PERSON_HEIGHT_CM}
              max={MAX_PERSON_HEIGHT_CM}
              step={1}
              value={viewerDraft}
              onChange={(e) =>
                handleDraftChange(
                  'viewerHeightCm',
                  e.target.value,
                  setViewerDraft,
                )
              }
              onBlur={() =>
                commitDraft(
                  'viewerHeightCm',
                  viewerDraft,
                  heights.viewerHeightCm,
                  setViewerDraft,
                )
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  commitDraft(
                    'viewerHeightCm',
                    viewerDraft,
                    heights.viewerHeightCm,
                    setViewerDraft,
                  );
                }
              }}
              aria-label="Your standing height in centimeters"
            />
            <span className="cm-unit" aria-hidden="true">
              cm
            </span>
          </div>
        </div>
        <input
          type="range"
          className="hud-range"
          min={MIN_PERSON_HEIGHT_CM}
          max={MAX_PERSON_HEIGHT_CM}
          step={1}
          value={heights.viewerHeightCm}
          onChange={(e) =>
            onChangeHeights({
              viewerHeightCm: Number.parseInt(e.target.value, 10),
            })
          }
          aria-label="Adjust your height"
        />
        <div className="height-scale-ticks mono" aria-hidden="true">
          <span>100</span>
          <span>170 default</span>
          <span>220</span>
        </div>
      </div>

      {/* Crowd / Placeholder Dummy Height */}
      <div className="height-field">
        <div className="height-field-head">
          <div className="height-field-labels">
            <label htmlFor="crowd-height-cm" className="height-field-label">
              Dummy Height (Avg)
            </label>
            <span className="height-field-sub mono">
              Seated head ~{seatedCrownCm} cm
            </span>
          </div>
          <div className="cm-input-wrap">
            <input
              id="crowd-height-cm"
              type="number"
              inputMode="numeric"
              className="cm-input mono"
              min={MIN_PERSON_HEIGHT_CM}
              max={MAX_PERSON_HEIGHT_CM}
              step={1}
              value={crowdDraft}
              onChange={(e) =>
                handleDraftChange(
                  'crowdHeightCm',
                  e.target.value,
                  setCrowdDraft,
                )
              }
              onBlur={() =>
                commitDraft(
                  'crowdHeightCm',
                  crowdDraft,
                  heights.crowdHeightCm,
                  setCrowdDraft,
                )
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  commitDraft(
                    'crowdHeightCm',
                    crowdDraft,
                    heights.crowdHeightCm,
                    setCrowdDraft,
                  );
                }
              }}
              aria-label="Average crowd dummy standing height in centimeters"
            />
            <span className="cm-unit" aria-hidden="true">
              cm
            </span>
          </div>
        </div>
        <input
          type="range"
          className="hud-range"
          min={MIN_PERSON_HEIGHT_CM}
          max={MAX_PERSON_HEIGHT_CM}
          step={1}
          value={heights.crowdHeightCm}
          onChange={(e) =>
            onChangeHeights({
              crowdHeightCm: Number.parseInt(e.target.value, 10),
            })
          }
          aria-label="Adjust average crowd dummy height"
        />
        <div className="height-scale-ticks mono" aria-hidden="true">
          <span>100</span>
          <span>170 default</span>
          <span>220</span>
        </div>
      </div>

      {/* Sightline Summary & Contextual Shortcuts */}
      <div className="heights-footer">
        <div className="heights-delta-row">
          <span>Eye vs crowd head (flat floor)</span>
          <span
            className="mono"
            style={{
              color:
                clearanceDeltaCm >= 0
                  ? 'var(--accent-emerald)'
                  : 'var(--accent-brass-bright)',
              fontWeight: 600,
            }}
          >
            {clearanceDeltaCm > 0 ? `+${clearanceDeltaCm}` : clearanceDeltaCm}{' '}
            cm
          </span>
        </div>

        {(crowdMode === 'empty' || cameraMode === 'overview') && (
          <div className="heights-quick-actions">
            {crowdMode === 'empty' && (
              <button
                type="button"
                className="hud-btn"
                onClick={onShowCrowd}
              >
                <Users size={12} strokeWidth={1.75} />
                <span>Show Crowd</span>
              </button>
            )}
            {cameraMode === 'overview' && (
              <button
                type="button"
                className="hud-btn is-active"
                onClick={onEnterSeatPov}
              >
                <Eye size={12} strokeWidth={1.75} />
                <span>Seat POV</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
