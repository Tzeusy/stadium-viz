import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SIGHTLINE_HEIGHTS } from '../../src/engine';
import { SightlineHeightsPopover } from '../../src/ui/SightlineHeightsPopover';

describe('SightlineHeightsPopover UI', () => {
  it('renders nothing when closed', () => {
    const markup = renderToStaticMarkup(
      createElement(SightlineHeightsPopover, {
        isOpen: false,
        onClose: () => {},
        heights: DEFAULT_SIGHTLINE_HEIGHTS,
        cameraMode: 'overview',
        crowdMode: 'full',
        onChangeHeights: () => {},
        onResetHeights: () => {},
        onShowCrowd: () => {},
        onEnterSeatPov: () => {},
      }),
    );
    expect(markup).toBe('');
  });

  it('renders accessible dialog with 170 cm default inputs, seated readouts, disabled reset, and Seat POV shortcut', () => {
    const markup = renderToStaticMarkup(
      createElement(SightlineHeightsPopover, {
        isOpen: true,
        onClose: () => {},
        heights: DEFAULT_SIGHTLINE_HEIGHTS,
        cameraMode: 'overview',
        crowdMode: 'full',
        onChangeHeights: () => {},
        onResetHeights: () => {},
        onShowCrowd: () => {},
        onEnterSeatPov: () => {},
      }),
    );

    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('aria-label="Viewer and crowd heights"');
    expect(markup).toContain('Your Height');
    expect(markup).toContain('Dummy Height (Avg)');
    expect(markup).toContain('value="170"');
    expect(markup).toContain('Seated eye 118 cm');
    expect(markup).toContain('Seated head ~129 cm');
    expect(markup).toContain('170 default');
    expect(markup).toContain('-11 cm');
    // Reset button is disabled at defaults
    expect(markup).toMatch(/class="heights-reset-btn"[^>]*disabled/);
    // Overview mode exposes quick Seat POV action, while full crowd hides Show Crowd
    expect(markup).toContain('Seat POV');
    expect(markup).not.toContain('Show Crowd');
  });

  it('enables Reset when customized, reflects updated seated eye/head readouts, and offers Show Crowd when crowd is empty', () => {
    const markup = renderToStaticMarkup(
      createElement(SightlineHeightsPopover, {
        isOpen: true,
        onClose: () => {},
        heights: { viewerHeightCm: 195, crowdHeightCm: 155 },
        cameraMode: 'seat-pov',
        crowdMode: 'empty',
        onChangeHeights: () => {},
        onResetHeights: () => {},
        onShowCrowd: () => {},
        onEnterSeatPov: () => {},
      }),
    );

    expect(markup).toContain('value="195"');
    expect(markup).toContain('value="155"');
    // 195 cm -> seated eye ~129 cm; 155 cm -> seated crown ~121 cm; delta +8 cm
    expect(markup).toContain('Seated eye 129 cm');
    expect(markup).toContain('Seated head ~121 cm');
    expect(markup).toContain('+8 cm');
    // Reset button is enabled when customized
    expect(markup).not.toMatch(/class="heights-reset-btn"[^>]*disabled/);
    // Empty crowd exposes Show Crowd action, while Seat POV hides Seat POV shortcut
    expect(markup).toContain('Show Crowd');
    expect(markup).not.toContain('>Seat POV<');
  });
});
