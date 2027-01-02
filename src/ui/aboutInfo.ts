export interface BuildHighlightItem {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
}

export interface ProjectLinkItem {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly url: string | null;
  readonly pendingLabel?: string;
}

export interface ResourceCreditItem {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly url: string | null;
  readonly license?: string;
}

export const PROJECT_INFO = {
  name: 'Stadium Viz',
  repositoryUrl: 'https://github.com/Tzeusy/stadium-viz',
  blogPostUrl: 'https://tze.how/blog/stadium-visualization' as string | null,
} as const;

export const WHAT_THIS_IS_PARAGRAPHS: readonly string[] = [
  'Stadium Viz is an interactive 3D sightline viewer and real-time spatial acoustic simulator for concert halls, arenas, and stadiums that runs directly in the browser.',
  'Pick any seat in the 3D hall or 2D tier map to inspect the seated stage view, compare two seats side by side, trace early and late sound reflections, and audition orchestral recordings or your own audio through simulated room acoustics.',
  'This is a fully static site hosted directly from the source repository, with no backend storing any user data whatsoever — seat queries, simulations, and any audio files you load stay entirely in your browser.',
];

export const MODEL_DISCLAIMER =
  'Seating geometry, sightlines, and ISO 3382-1 metrics are simulated from parametric architectural models for exploration — not official ticketing seating charts or measured venue acoustic reports.';

export const HOW_IT_WAS_BUILT_ITEMS: readonly BuildHighlightItem[] = [
  {
    id: 'renderer',
    label: '3D viewport',
    detail:
      'Three.js WebGPURenderer with TSL post-processing (automatic WebGL2 fallback), procedural PBR textures, GPU-instanced seats and audience silhouettes, and Blender-sculpted .glb stage assets.',
  },
  {
    id: 'acoustics',
    label: 'Acoustic simulation',
    detail:
      'Off-main-thread Web Worker running 6-band octave (125 Hz – 4 kHz) deterministic ray tracing, 1st-order image-source specular reflections, and coupled-chamber Eyring late reverberation against each venue’s 3D proxy mesh.',
  },
  {
    id: 'audio',
    label: 'Spatial audio',
    detail:
      'Web Audio API dual-convolver crossfading for click-free seat switching, head-yaw binaural panning, multi-stem stage placement, and client-side audio file decoding.',
  },
  {
    id: 'architecture',
    label: 'Venue-agnostic core',
    detail:
      'Rendering, acoustics, audio playback, and natural-language seat search consume typed VenueDefinition datasets without venue-specific hardcoding.',
  },
  {
    id: 'hosting',
    label: 'Static hosting',
    detail:
      'Built and deployed directly from the source repository to GitHub Pages as static client-side assets, with no backend server or user data storage.',
  },
];

export const RESOURCE_CREDITS: readonly ResourceCreditItem[] = [
  {
    id: 'musopen',
    name: 'Musopen Symphony',
    role: 'Public-domain orchestral recording of Dvořák’s Symphony No. 9 “From the New World” (IV. Finale).',
    url: 'https://musopen.org/',
    license: 'Public Domain',
  },
  {
    id: 'public-domain-music',
    name: 'Public-domain repertoire',
    role: 'Full orchestral recording of Holst’s The Planets (I. Mars), plus in-browser synthesized dry stems for Pachelbel (Canon in D), Beethoven (Symphony No. 9), Bach (Cello Suite No. 1, BWV 1007), and Satie (Gymnopédie No. 1).',
    url: null,
    license: 'Public Domain',
  },
  {
    id: 'iso-3382-1',
    name: 'ISO 3382-1',
    role: 'Room acoustic parameter definitions (RT60, EDT, C80, D50, ITDG, LF80, Schroeder backward integration) and Eyring reverberation modeling.',
    url: 'https://www.iso.org/standard/40979.html',
  },
  {
    id: 'threejs',
    name: 'Three.js',
    role: 'WebGPU / WebGL2 3D rendering, TSL post-processing nodes, and glTF asset loading.',
    url: 'https://threejs.org/',
    license: 'MIT',
  },
  {
    id: 'blender',
    name: 'Blender',
    role: 'Authoring and glTF export of hero 3D models (concert seat, grand piano, line-array rig).',
    url: 'https://www.blender.org/',
  },
  {
    id: 'react',
    name: 'React',
    role: 'Interactive HUD and synchronized 2D/3D state architecture.',
    url: 'https://react.dev/',
    license: 'MIT',
  },
  {
    id: 'vite',
    name: 'Vite',
    role: 'Development server, Web Worker bundling, and static build tooling.',
    url: 'https://vite.dev/',
    license: 'MIT',
  },
  {
    id: 'lucide',
    name: 'Lucide Icons',
    role: 'Single-weight vector iconography used across the HUD.',
    url: 'https://lucide.dev/',
    license: 'ISC',
  },
];

export function sanitizeExternalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function formatDisplayHost(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function buildProjectLinks(
  blogPostUrl: string | null = PROJECT_INFO.blogPostUrl,
): readonly ProjectLinkItem[] {
  return [
    {
      id: 'blog-post',
      label: 'Build write-up (Blog post)',
      description:
        'Architecture notes, acoustic ray-tracing pipeline, and WebGPU implementation write-up.',
      url: sanitizeExternalUrl(blogPostUrl),
      pendingLabel: 'Link TBD',
    },
    {
      id: 'repository',
      label: 'Source repository',
      description:
        'github.com/Tzeusy/stadium-viz — TypeScript source, parametric venue models, and test suite.',
      url: sanitizeExternalUrl(PROJECT_INFO.repositoryUrl),
    },
  ];
}
