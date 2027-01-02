import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  buildProjectLinks,
  formatDisplayHost,
  PROJECT_INFO,
  RESOURCE_CREDITS,
  sanitizeExternalUrl,
} from '../../src/ui/aboutInfo';
import { InfoModal } from '../../src/ui/InfoModal';
import { listVenues } from '../../src/venues/registry';
import type { VenueSummary } from '../../src/venues/types';

describe('About / Info section data and modal', () => {
  it('sanitizes external URLs to allow only http/https protocols', () => {
    expect(sanitizeExternalUrl('https://github.com/Tzeusy/stadium-viz')).toBe(
      'https://github.com/Tzeusy/stadium-viz',
    );
    expect(sanitizeExternalUrl('  https://musopen.org/  ')).toBe(
      'https://musopen.org/',
    );
    expect(sanitizeExternalUrl('http://example.com/post')).toBe(
      'http://example.com/post',
    );
    expect(sanitizeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeExternalUrl('data:text/html,hello')).toBeNull();
    expect(sanitizeExternalUrl('not-a-url')).toBeNull();
    expect(sanitizeExternalUrl('')).toBeNull();
    expect(sanitizeExternalUrl(null)).toBeNull();
    expect(sanitizeExternalUrl(undefined)).toBeNull();
  });

  it('formats display hostnames without www prefix', () => {
    expect(
      formatDisplayHost(
        'https://www.esplanade.com/venues-and-spaces/concert-hall',
      ),
    ).toBe('esplanade.com');
    expect(formatDisplayHost('https://github.com/Tzeusy/stadium-viz')).toBe(
      'github.com',
    );
  });

  it('exposes repository and blog post links by default, and handles null/unsafe overrides', () => {
    const defaultLinks = buildProjectLinks();
    const blogDefault = defaultLinks.find((l) => l.id === 'blog-post');
    const repoDefault = defaultLinks.find((l) => l.id === 'repository');

    expect(blogDefault).toBeDefined();
    expect(blogDefault?.url).toBe(PROJECT_INFO.blogPostUrl);
    expect(blogDefault?.url).toBe('https://tze.how/blog/stadium-visualization');
    expect(blogDefault?.pendingLabel).toBe('Link TBD');

    expect(repoDefault).toBeDefined();
    expect(repoDefault?.url).toBe(PROJECT_INFO.repositoryUrl);
    expect(repoDefault?.url).toBe('https://github.com/Tzeusy/stadium-viz');

    const withPendingBlog = buildProjectLinks(null);
    expect(withPendingBlog.find((l) => l.id === 'blog-post')?.url).toBeNull();

    const withBlog = buildProjectLinks('https://example.com/how-stadium-viz-was-built');
    expect(withBlog.find((l) => l.id === 'blog-post')?.url).toBe(
      'https://example.com/how-stadium-viz-was-built',
    );

    const withUnsafeBlog = buildProjectLinks('javascript:void(0)');
    expect(withUnsafeBlog.find((l) => l.id === 'blog-post')?.url).toBeNull();
  });

  it('keeps all resource credit URLs valid https links when present', () => {
    expect(RESOURCE_CREDITS.length).toBeGreaterThanOrEqual(6);
    for (const credit of RESOURCE_CREDITS) {
      if (credit.url !== null) {
        expect(sanitizeExternalUrl(credit.url)).toBe(credit.url);
        expect(credit.url.startsWith('https://')).toBe(true);
      }
    }
  });

  it('renders nothing when closed', () => {
    const venues = listVenues();
    const markup = renderToStaticMarkup(
      createElement(InfoModal, {
        isOpen: false,
        onClose: () => {},
        venues,
        activeVenueId: venues[0]!.id,
      }),
    );
    expect(markup).toBe('');
  });

  it('renders accessible dialog with all four sections, registered venues, blog & repository links, and credits', () => {
    const venues = listVenues();
    const activeVenue = venues[0]!;
    const markup = renderToStaticMarkup(
      createElement(InfoModal, {
        isOpen: true,
        onClose: () => {},
        venues,
        activeVenueId: activeVenue.id,
      }),
    );

    // Accessible modal attributes
    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('aria-modal="true"');
    expect(markup).toContain('aria-labelledby="info-modal-title"');
    expect(markup).toContain('About Stadium Viz');

    // Four required sections
    expect(markup).toContain('What this is');
    expect(markup).toContain('How it was built');
    expect(markup).toContain('Venue details');
    expect(markup).toContain('Credits &amp; resources');

    // Static hosting & zero-backend privacy details
    expect(markup).toContain('fully static site hosted directly from the source repository');
    expect(markup).toContain('no backend storing any user data whatsoever');
    expect(markup).toContain('Static hosting');

    // Default blog post & repository links open safely in a new tab
    expect(markup).toContain(
      'href="https://tze.how/blog/stadium-visualization"',
    );
    expect(markup).toContain('tze.how');
    expect(markup).not.toContain('Link TBD');
    expect(markup).not.toContain('href="#"');

    expect(markup).toContain('href="https://github.com/Tzeusy/stadium-viz"');
    expect(markup).toContain('rel="noopener noreferrer"');
    expect(markup).toContain('target="_blank"');

    // Venue-agnostic listing of all registered venues
    for (const v of venues) {
      expect(markup).toContain(v.name);
      if (v.officialUrl) {
        expect(markup).toContain(`href="${v.officialUrl}"`);
      }
    }

    // Current venue indicator
    expect(markup).toContain('Current');

    // Credits present
    expect(markup).toContain('Musopen Symphony');
    expect(markup).toContain('ISO 3382-1');
    expect(markup).toContain('Three.js');
    expect(markup).toContain('Blender');
    expect(markup).toContain('Lucide Icons');
  });

  it('renders a live clickable blog link when blogPostUrl is provided and handles custom arbitrary venues', () => {
    const customVenues: readonly VenueSummary[] = [
      {
        id: 'royal-albert-hall',
        name: 'Royal Albert Hall',
        city: 'London',
        country: 'United Kingdom',
        totalSeats: 5272,
        architectureStyle: 'Victorian Elliptical Rotunda',
        acousticsDesigner: 'Captain Francis Fowke / Peutz',
        officialUrl: 'https://www.royalalberthall.com/',
      },
      {
        id: 'unlinked-hall',
        name: 'Community Recital Hall',
        city: 'Singapore',
        country: 'Singapore',
        totalSeats: 320,
        architectureStyle: 'Intimate Timber Shoebox',
      },
    ];

    const markup = renderToStaticMarkup(
      createElement(InfoModal, {
        isOpen: true,
        onClose: () => {},
        venues: customVenues,
        activeVenueId: 'royal-albert-hall',
        blogPostUrl: 'https://blog.example.com/building-stadium-viz',
      }),
    );

    expect(markup).toContain(
      'href="https://blog.example.com/building-stadium-viz"',
    );
    expect(markup).not.toContain('Link TBD');
    expect(markup).toContain('Royal Albert Hall');
    expect(markup).toContain('href="https://www.royalalberthall.com/"');
    expect(markup).toContain('Community Recital Hall');

    // Passing null explicitly still renders the pending fallback cleanly
    const pendingMarkup = renderToStaticMarkup(
      createElement(InfoModal, {
        isOpen: true,
        onClose: () => {},
        venues: customVenues,
        activeVenueId: 'royal-albert-hall',
        blogPostUrl: null,
      }),
    );
    expect(pendingMarkup).toContain('Link TBD');
    expect(pendingMarkup).not.toContain('href="#"');
  });
});
