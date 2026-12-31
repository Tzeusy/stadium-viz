import { useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Headphones,
  Loader2,
  Pause,
  Play,
  Sliders,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { AcousticRuntimeConfig } from '../acoustics';
import {
  PUBLIC_DOMAIN_SPATIAL_TRACKS,
  type AudioPlaybackState,
} from '../audio';
import type {
  AcousticPreset,
  SoundSourceMode,
  VenueDefinition,
} from '../venues/types';

export interface AudioDeckProps {
  readonly venue: VenueDefinition;
  readonly playbackState: AudioPlaybackState;
  readonly activePublicTrackId: string | null;
  readonly activePresetId: string | null;
  readonly acousticConfig: AcousticRuntimeConfig;
  readonly uploadError: string | null;
  readonly isDecodingUpload: boolean;
  readonly spectrumCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  readonly onSelectPublicTrack: (trackId: string) => void;
  readonly onUploadFile: (file: File) => void;
  readonly onDismissUploadError: () => void;
  readonly onTogglePlay: () => void;
  readonly onSeek: (timeSec: number) => void;
  readonly onToggleBypass: () => void;
  readonly onVolumeChange: (vol: number) => void;
  readonly onApplyPreset: (preset: AcousticPreset) => void;
  readonly onUpdateAcousticConfig: (
    patch: Partial<AcousticRuntimeConfig>,
  ) => void;
}

const ACCEPTED_AUDIO_EXTENSIONS = '.mp3,.wav,.flac,.ogg,.m4a,audio/*';

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

export function AudioDeck({
  venue,
  playbackState,
  activePublicTrackId,
  activePresetId,
  acousticConfig,
  uploadError,
  isDecodingUpload,
  spectrumCanvasRef,
  onSelectPublicTrack,
  onUploadFile,
  onDismissUploadError,
  onTogglePlay,
  onSeek,
  onToggleBypass,
  onVolumeChange,
  onApplyPreset,
  onUpdateAcousticConfig,
}: AudioDeckProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [lastNonZeroVolume, setLastNonZeroVolume] = useState(0.85);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const selectedPublicTrack = activePublicTrackId
    ? PUBLIC_DOMAIN_SPATIAL_TRACKS.find((t) => t.id === activePublicTrackId) ??
      null
    : null;

  const activePreset = activePresetId
    ? venue.acousticPresets.find((p) => p.id === activePresetId) ?? null
    : null;

  const recordingTracks = PUBLIC_DOMAIN_SPATIAL_TRACKS.filter(
    (t) => t.sourceKind === 'public-domain-recording',
  );
  const multiStemTracks = PUBLIC_DOMAIN_SPATIAL_TRACKS.filter(
    (t) => t.sourceKind !== 'public-domain-recording',
  );

  const stemBadgeLabel = selectedPublicTrack
    ? selectedPublicTrack.sourceKind === 'public-domain-recording'
      ? '2×2 Orch'
      : `${selectedPublicTrack.stems.length} ${
          selectedPublicTrack.stems.length === 1 ? 'stem' : 'stems'
        }`
    : '2×2 Stereo';

  const stemBadgeTitle = selectedPublicTrack
    ? selectedPublicTrack.sourceKind === 'public-domain-recording'
      ? 'True-Stereo 2×2 binaural stage matrix (late-tail compensated for live concert hall recording)'
      : 'Bone-dry multi-stem tracks individually ray-traced from each instrument’s exact 3D stage position'
    : 'True-Stereo 2×2 binaural stage matrix for uploaded audio';

  const isPendingTrackSwitch =
    Boolean(activePublicTrackId) &&
    playbackState.track?.id !== activePublicTrackId;

  const durationSec = isPendingTrackSwitch
    ? selectedPublicTrack?.durationSec ?? playbackState.durationSec
    : playbackState.durationSec > 0
      ? playbackState.durationSec
      : selectedPublicTrack?.durationSec ?? 0;

  const displayCurrentTimeSec = isPendingTrackSwitch
    ? 0
    : playbackState.currentTimeSec;

  const selectValue = activePublicTrackId ?? '__uploaded__';

  const handleTrackChange = (value: string) => {
    if (value === '__uploaded__') return;
    onSelectPublicTrack(value);
  };

  const handleFilePick = (file: File | undefined) => {
    if (!file) return;
    onUploadFile(file);
  };

  const handleToggleMute = () => {
    if (playbackState.volume > 0.001) {
      setLastNonZeroVolume(playbackState.volume);
      onVolumeChange(0);
    } else {
      onVolumeChange(lastNonZeroVolume > 0.05 ? lastNonZeroVolume : 0.85);
    }
  };

  const hasCanopy = venue.canopy !== null;
  const hasReverbChambers = venue.dimensions.reverbChamberVolumeM3 > 0;
  const hasRetractableRoof = venue.enclosureType === 'retractable-roof';

  return (
    <div className="audio-dock-wrap hud-interactive">
      {uploadError && (
        <div className="upload-error-strip" role="alert">
          <span>{uploadError}</span>
          <button
            type="button"
            className="hud-btn hud-btn--icon"
            style={{ width: 22, height: 22 }}
            onClick={onDismissUploadError}
            aria-label="Dismiss upload error"
          >
            <X size={12} strokeWidth={1.75} />
          </button>
        </div>
      )}

      {/* Expandable Venue Acoustics Drawer */}
      {drawerOpen && (
        <section
          className="acoustics-drawer hud-surface"
          aria-label="Venue acoustics controls"
        >
          <div className="drawer-top-row">
            <div className="preset-pills" role="group" aria-label="Venue acoustic presets">
              {venue.acousticPresets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`preset-pill ${
                    activePresetId === preset.id ? 'is-active' : ''
                  }`}
                  onClick={() => onApplyPreset(preset)}
                  title={preset.description}
                  aria-pressed={activePresetId === preset.id}
                >
                  {preset.name}
                </button>
              ))}
            </div>

            <div className="segmented" role="group" aria-label="Sound source mode">
              {(
                [
                  { id: 'orchestra', label: 'Orchestra' },
                  { id: 'solo', label: 'Solo' },
                  { id: 'pa-line-array', label: 'PA Array' },
                ] as ReadonlyArray<{ id: SoundSourceMode; label: string }>
              ).map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  className={`seg-btn ${
                    acousticConfig.soundSourceMode === mode.id ? 'is-active' : ''
                  }`}
                  onClick={() =>
                    onUpdateAcousticConfig({ soundSourceMode: mode.id })
                  }
                  aria-pressed={acousticConfig.soundSourceMode === mode.id}
                >
                  {mode.label}
                </button>
              ))}
            </div>
          </div>

          <div className="drawer-sliders-grid">
            {hasCanopy && venue.canopy && (
              <div className="slider-field">
                <div className="slider-field-head">
                  <label htmlFor="slider-canopy" className="slider-label">
                    Acoustic Canopy
                  </label>
                  <span className="slider-value">
                    {(
                      acousticConfig.canopyHeightM ?? venue.canopy.defaultHeightM
                    ).toFixed(1)}{' '}
                    m
                  </span>
                </div>
                <input
                  id="slider-canopy"
                  type="range"
                  className="hud-range"
                  min={venue.canopy.minHeightM}
                  max={venue.canopy.maxHeightM}
                  step={0.2}
                  value={
                    acousticConfig.canopyHeightM ?? venue.canopy.defaultHeightM
                  }
                  onChange={(e) =>
                    onUpdateAcousticConfig({
                      canopyHeightM: Number.parseFloat(e.target.value),
                    })
                  }
                />
              </div>
            )}

            {hasReverbChambers && (
              <div className="slider-field">
                <div className="slider-field-head">
                  <label htmlFor="slider-chambers" className="slider-label">
                    Reverb Chambers
                  </label>
                  <span className="slider-value">
                    {Math.round(acousticConfig.chamberDoorOpenness * 100)}%
                  </span>
                </div>
                <input
                  id="slider-chambers"
                  type="range"
                  className="hud-range"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.round(acousticConfig.chamberDoorOpenness * 100)}
                  onChange={(e) =>
                    onUpdateAcousticConfig({
                      chamberDoorOpenness: Number.parseInt(e.target.value, 10) / 100,
                    })
                  }
                />
              </div>
            )}

            <div className="slider-field">
              <div className="slider-field-head">
                <label htmlFor="slider-banners" className="slider-label">
                  Acoustic Banners
                </label>
                <span className="slider-value">
                  {Math.round(acousticConfig.bannerAbsorption * 100)}%
                </span>
              </div>
              <input
                id="slider-banners"
                type="range"
                className="hud-range"
                min={0}
                max={100}
                step={1}
                value={Math.round(acousticConfig.bannerAbsorption * 100)}
                onChange={(e) =>
                  onUpdateAcousticConfig({
                    bannerAbsorption: Number.parseInt(e.target.value, 10) / 100,
                  })
                }
              />
            </div>

            {hasRetractableRoof && (
              <div className="slider-field">
                <div className="slider-field-head">
                  <label htmlFor="slider-roof" className="slider-label">
                    Retractable Roof
                  </label>
                  <span className="slider-value">
                    {Math.round(acousticConfig.roofOpenRatio * 100)}%
                  </span>
                </div>
                <input
                  id="slider-roof"
                  type="range"
                  className="hud-range"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.round(acousticConfig.roofOpenRatio * 100)}
                  onChange={(e) =>
                    onUpdateAcousticConfig({
                      roofOpenRatio: Number.parseInt(e.target.value, 10) / 100,
                    })
                  }
                />
                <div className="roof-quick-actions">
                  <button
                    type="button"
                    className={`roof-quick-btn ${
                      acousticConfig.roofOpenRatio >= 0.95 ? 'is-active' : ''
                    }`}
                    onClick={() => onUpdateAcousticConfig({ roofOpenRatio: 1 })}
                  >
                    Open Sky
                  </button>
                  <button
                    type="button"
                    className={`roof-quick-btn ${
                      acousticConfig.roofOpenRatio <= 0.05 ? 'is-active' : ''
                    }`}
                    onClick={() => onUpdateAcousticConfig({ roofOpenRatio: 0 })}
                  >
                    Close Dome
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Main Audio Transport Dock */}
      <div
        className={`audio-dock hud-surface ${isDragOver ? 'is-drag-over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragOver(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setIsDragOver(false);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragOver(false);
          const dropped = e.dataTransfer.files[0];
          if (dropped) {
            onUploadFile(dropped);
          }
        }}
      >
        <button
          type="button"
          className="play-btn"
          onClick={onTogglePlay}
          disabled={isDecodingUpload}
          aria-label={playbackState.isPlaying ? 'Pause audio' : 'Play audio'}
        >
          {isDecodingUpload ? (
            <Loader2 size={15} className="spin-icon" />
          ) : playbackState.isPlaying ? (
            <Pause size={15} strokeWidth={2.2} />
          ) : (
            <Play size={15} strokeWidth={2.2} style={{ marginLeft: 2 }} />
          )}
        </button>

        {/* Track Selector + Stem Count Badge + Upload */}
        <div className="track-control-group">
          <div className="hud-select-wrap">
            <select
              className="hud-select track-select"
              value={selectValue}
              onChange={(e) => handleTrackChange(e.target.value)}
              aria-label="Audio track"
            >
              {recordingTracks.length > 0 && (
                <optgroup label="Full Orchestra Recordings (Public Domain)">
                  {recordingTracks.map((track) => (
                    <option key={track.id} value={track.id}>
                      {track.title} ({formatTime(track.durationSec)})
                    </option>
                  ))}
                </optgroup>
              )}
              {multiStemTracks.length > 0 && (
                <optgroup label="Multi-Stem Spatial Works (Dry Stage)">
                  {multiStemTracks.map((track) => (
                    <option key={track.id} value={track.id}>
                      {track.title}
                    </option>
                  ))}
                </optgroup>
              )}
              {!activePublicTrackId && playbackState.track && (
                <option value="__uploaded__">{playbackState.track.name}</option>
              )}
            </select>
            <ChevronDown
              size={13}
              strokeWidth={1.75}
              className="hud-select-chevron"
            />
          </div>

          <span className="stem-count-pill" title={stemBadgeTitle}>
            {stemBadgeLabel}
          </span>

          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPTED_AUDIO_EXTENSIONS}
            style={{ display: 'none' }}
            onChange={(e) => {
              handleFilePick(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="hud-btn"
            onClick={() => fileInputRef.current?.click()}
            disabled={isDecodingUpload}
            title="Upload audio file (.mp3, .wav, .flac, .ogg, .m4a)"
            aria-label="Upload audio track"
          >
            <Upload size={13} strokeWidth={1.75} />
            <span className="btn-label-hide-md">Upload</span>
          </button>
        </div>

        {/* Seek Slider & Time */}
        <div className="seek-group">
          <input
            type="range"
            className="hud-range"
            min={0}
            max={Math.max(0.1, durationSec)}
            step={0.1}
            value={Math.min(durationSec, displayCurrentTimeSec)}
            disabled={isDecodingUpload}
            onChange={(e) => onSeek(Number.parseFloat(e.target.value))}
            aria-label="Playback position"
          />
          <div className="seek-time-row">
            <span>{formatTime(displayCurrentTimeSec)}</span>
            <span>{formatTime(durationSec)}</span>
          </div>
        </div>

        {/* Mini FFT Spectrum */}
        <canvas
          ref={spectrumCanvasRef}
          width={78}
          height={28}
          className="spectrum-canvas"
          aria-hidden="true"
        />

        {/* Dry / Wet Bypass Toggle */}
        <button
          type="button"
          className={`hud-btn ${!playbackState.bypassHall ? 'is-active' : ''}`}
          onClick={onToggleBypass}
          aria-pressed={!playbackState.bypassHall}
          title={
            playbackState.bypassHall
              ? 'Dry bypass active — click for in-seat acoustics'
              : 'In-seat spatial acoustics active — click for dry bypass'
          }
        >
          <Headphones size={13} strokeWidth={1.75} />
          <span>{playbackState.bypassHall ? 'Dry' : 'In-Seat'}</span>
        </button>

        {/* Volume */}
        <div className="volume-group">
          <button
            type="button"
            className="hud-btn hud-btn--icon"
            style={{ width: 24, height: 24, border: 'none', background: 'none' }}
            onClick={handleToggleMute}
            aria-label={playbackState.volume <= 0.001 ? 'Unmute' : 'Mute'}
          >
            {playbackState.volume <= 0.001 ? (
              <VolumeX size={14} strokeWidth={1.75} />
            ) : (
              <Volume2 size={14} strokeWidth={1.75} />
            )}
          </button>
          <input
            type="range"
            className="hud-range"
            min={0}
            max={1}
            step={0.01}
            value={playbackState.volume}
            onChange={(e) => onVolumeChange(Number.parseFloat(e.target.value))}
            aria-label="Master volume"
          />
        </div>

        {/* Venue Acoustics Drawer Trigger */}
        <button
          type="button"
          className={`hud-btn acoustics-drawer-trigger ${drawerOpen ? 'is-active' : ''}`}
          onClick={() => setDrawerOpen((prev) => !prev)}
          aria-expanded={drawerOpen}
          aria-label="Toggle venue acoustics controls"
        >
          <Sliders size={13} strokeWidth={1.75} style={{ flexShrink: 0 }} />
          <span className="btn-label-hide-md acoustics-drawer-trigger-label">
            {activePreset ? activePreset.name : 'Custom'}
          </span>
          {drawerOpen ? (
            <ChevronDown size={13} strokeWidth={1.75} style={{ flexShrink: 0 }} />
          ) : (
            <ChevronUp size={13} strokeWidth={1.75} style={{ flexShrink: 0 }} />
          )}
        </button>
      </div>
    </div>
  );
}
