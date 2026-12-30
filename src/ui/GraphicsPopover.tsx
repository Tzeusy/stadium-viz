import { useEffect, useRef } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import type { GraphicsSettings, RendererTelemetry } from '../engine';

export interface GraphicsPopoverProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly settings: GraphicsSettings;
  readonly telemetry: RendererTelemetry;
  readonly onChangeSettings: (patch: Partial<GraphicsSettings>) => void;
}

type PresetId = 'ultra' | 'high' | 'performance';

const PRESET_MAP: Readonly<Record<PresetId, Partial<GraphicsSettings>>> = {
  ultra: {
    quality: 'ultra',
    enableAO: true,
    enableMotionBlur: true,
    enableBloom: true,
    enableVolumetrics: true,
  },
  high: {
    quality: 'high',
    enableAO: false,
    enableMotionBlur: false,
    enableBloom: true,
    enableVolumetrics: true,
  },
  performance: {
    quality: 'low',
    enableAO: false,
    enableMotionBlur: false,
    enableBloom: false,
    enableVolumetrics: false,
  },
};

function resolveActivePreset(settings: GraphicsSettings): PresetId | null {
  if (
    settings.quality === 'ultra' &&
    settings.enableAO &&
    settings.enableMotionBlur &&
    settings.enableBloom &&
    settings.enableVolumetrics
  ) {
    return 'ultra';
  }
  if (
    settings.quality === 'high' &&
    !settings.enableAO &&
    !settings.enableMotionBlur &&
    settings.enableBloom &&
    settings.enableVolumetrics
  ) {
    return 'high';
  }
  if (
    (settings.quality === 'low' || settings.quality === 'medium') &&
    !settings.enableAO &&
    !settings.enableMotionBlur &&
    !settings.enableBloom &&
    !settings.enableVolumetrics
  ) {
    return 'performance';
  }
  return null;
}

export function GraphicsPopover({
  isOpen,
  onClose,
  settings,
  telemetry,
  onChangeSettings,
}: GraphicsPopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if ((target as HTMLElement).closest?.('[data-graphics-trigger="true"]')) {
        return;
      }
      onClose();
    };
    window.addEventListener('pointerdown', handlePointerDown);
    return () => window.removeEventListener('pointerdown', handlePointerDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const activePreset = resolveActivePreset(settings);

  const toggles: ReadonlyArray<{
    readonly key:
      | 'enableAO'
      | 'enableMotionBlur'
      | 'enableBloom'
      | 'enableVolumetrics'
      | 'reducedMotion';
    readonly label: string;
    readonly checked: boolean;
  }> = [
    {
      key: 'enableAO',
      label: 'GTAO Ambient Occlusion',
      checked: settings.enableAO,
    },
    {
      key: 'enableMotionBlur',
      label: 'Velocity Motion Blur',
      checked: settings.enableMotionBlur,
    },
    {
      key: 'enableBloom',
      label: 'Bloom',
      checked: settings.enableBloom,
    },
    {
      key: 'enableVolumetrics',
      label: 'Volumetric Spotlights',
      checked: settings.enableVolumetrics,
    },
    {
      key: 'reducedMotion',
      label: 'Reduced Motion',
      checked: settings.reducedMotion,
    },
  ];

  return (
    <div
      ref={popoverRef}
      className="graphics-popover hud-surface hud-interactive"
      role="dialog"
      aria-label="Graphics settings"
    >
      <div className="popover-header">
        <span className="popover-title">Graphics</span>
        <button
          type="button"
          className="hud-btn hud-btn--icon"
          onClick={onClose}
          aria-label="Close graphics settings"
        >
          <X size={14} strokeWidth={1.75} />
        </button>
      </div>

      <div
        className="segmented"
        role="group"
        aria-label="Graphics quality preset"
        style={{ width: '100%' }}
      >
        {(
          [
            { id: 'ultra', label: 'Ultra' },
            { id: 'high', label: 'High' },
            { id: 'performance', label: 'Performance' },
          ] as const
        ).map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={`seg-btn ${activePreset === preset.id ? 'is-active' : ''}`}
            style={{ flex: 1, justifyContent: 'center' }}
            onClick={() => onChangeSettings(PRESET_MAP[preset.id])}
            aria-pressed={activePreset === preset.id}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="toggle-list">
        {toggles.map((item) => (
          <div key={item.key} className="toggle-row">
            <span id={`gfx-lbl-${item.key}`}>{item.label}</span>
            <button
              type="button"
              role="switch"
              aria-checked={item.checked}
              aria-labelledby={`gfx-lbl-${item.key}`}
              className="switch-btn"
              onClick={() => onChangeSettings({ [item.key]: !item.checked })}
            />
          </div>
        ))}
      </div>

      <div className="telemetry-footer">
        <div className="telemetry-grid">
          <div className="telemetry-cell">
            <span className="telemetry-label">Backend</span>
            <span className="telemetry-val">
              {telemetry.backend === 'webgpu' ? 'WebGPU' : 'WebGL2'}
            </span>
          </div>
          <div className="telemetry-cell">
            <span className="telemetry-label">FPS</span>
            <span className="telemetry-val">{telemetry.fps}</span>
          </div>
          <div className="telemetry-cell">
            <span className="telemetry-label">Draws</span>
            <span className="telemetry-val">{telemetry.drawCalls}</span>
          </div>
          <div className="telemetry-cell">
            <span className="telemetry-label">Seats</span>
            <span className="telemetry-val">
              {telemetry.seatCount.toLocaleString()}
            </span>
          </div>
        </div>

        {telemetry.degradedPipeline && (
          <div className="degraded-notice" role="status">
            <AlertTriangle
              size={14}
              strokeWidth={1.75}
              style={{ flexShrink: 0, marginTop: 1 }}
            />
            <span>
              Post-processing bypassed due to GPU pipeline constraints.
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
