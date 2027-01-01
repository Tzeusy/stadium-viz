# Stadium Viz

Interactive 100% client-side browser-based **3D architectural sightline visualizer** and **real-time spatial acoustic simulator** for concert halls, theatres, arenas, and stadiums worldwide — pre-configured with nine contrasting Singaporean venues and built to deploy as a static GitHub Pages app.

## Featured Singaporean Venues

| Venue | Capacity | Architecture & Acoustic Highlights |
| --- | --- | --- |
| **Esplanade Concert Hall** | 1,825 seats | Modified shoebox-with-galleries (`Stalls`, `Foyer Stalls`, `Circle 1–3`, `Choir Stalls`), semi-circular Tasmanian Oak stage, Klais pipe organ, adjustable overhead acoustic canopy, coupled reverberation chambers (`RT60 ~1.6 s – 2.2 s`) |
| **Esplanade Theatre** | 1,948 seats | 4-level curved European horseshoe opera & lyric theatre (`Stalls`, `Foyer Stalls`, `Circle 1–3` + Premier/Esplanade boxes), 14 m proscenium arch, recessed orchestra pit & pleated cyclorama (`RT60 ~0.95 s – 1.5 s`) |
| **Victoria Concert Hall** | 673 seats | Neo-classical shoebox concert hall (`Stalls` A–W, rear `Circle` A–E), 2,012-pipe Johannes Klais organ, adjustable translucent overhead acoustic reflectors, fluted plaster pilasters & coffered ceiling (`RT60 ~1.2 s – 1.95 s`) |
| **Victoria Theatre** | 614 seats | Intimate heritage neo-classical proscenium theatre (`Stalls` incl. raised pit-lift rows `PA–PD`, curved horseshoe `Circle` + side wings), 10 m × 15 m stage, speech-intelligibility drama & dance acoustics (`RT60 ~0.95 s – 1.35 s`) |
| **The Star Theatre** | 5,142 seats | Exact 1:1 capacity 3-tier sculpted curved horseshoe performing arts & concert theatre (`Stalls` A–F, `Circle 1` G–N + Wing Boxes `A–D`, `Circle 2` P–V), <58 m max throw, proscenium arch, concert LED wall, L-Acoustics line arrays (`RT60 ~1.25 s – 1.75 s`) |
| **Sands Theatre at Marina Bay Sands** | 2,155 seats | Broadway / West End 3-tier curved proscenium theatre (`Stalls` + VIP Boxes 1–6, `Dress Circle` + VIP Boxes 7–8, rear `Grand Circle`), recessed orchestra pit, touring musical & live orchestra presets (`RT60 ~1.05 s – 1.45 s`) |
| **Capitol Theatre** | 977 seats | 1930s Art Deco proscenium & domed heritage theatre (`Stalls`, curved rear `Dress Circle`), widened auditorium with fluted gilded pilasters & sunburst ceiling dome medallion (`RT60 ~1.0 s – 1.4 s`) |
| **Singapore Indoor Stadium** | 1,890 seats (12,000 real, ~6:1 aggregated) | Diamond-roof multi-purpose arena (`Arena Floor`, `Lower Bowl`, `Upper Bowl`), cantilevered overhangs, flown line-array PA rigs, concert LED stage wall; exact real-world Sports Hub ticket lookup (`Section 201–236` / `301–336`, `PB1–PB6` / `Pen A–F`) mapped onto aggregated seats |
| **Singapore National Stadium** | 2,100 seats (55,000 real, ~26:1 aggregated) | 310 m free-span **retractable dome roof** (`Pitch Floor`, `Lower Tier`, `Mid Tier`, `Upper Tier`) — slide the dome open/closed in real time to hear & measure acoustics shift from enclosed dome (`~2.4 s`) to open sky (`~1.1 s`); exact real-world Sports Hub ticket lookup (`Section 101–150` / `401–450` / `601–650`, `PB1–PB6` / `Pen A–F`) mapped onto aggregated seats |

All core subsystems (`src/acoustics/`, `src/audio/`, `src/engine/`, `src/query/`, `src/ui/`, `src/adapters/`) are strictly venue-agnostic and driven solely by `VenueDefinition` data (`src/venues/`).

## Key Capabilities

- **Seat-Perspective Sightlines ("What is the view from here?"):** Click any seat (or seated concertgoer) in 3D or on the synchronized 2D multi-level tier map (with spacing-aware dot sizing and smooth 1×–6× pan/zoom for dense 5,142-seat theatres) to smoothly fly down to seated eye height with 35° / 50° / 70° FOV presets, mouse head-look (`±75°` yaw / `±45°` pitch), **GPU-instanced seated audience silhouettes** (`Crowd` / `Empty`) for true sightline obstruction inspection, A/B seat comparison, and shareable seat URLs (`?venue=...&seat=...&preset=...`).
- **Deep Seat-Level Spatial Acoustics ("How does my music sound from here?"):**
  - Off-main-thread Web Worker (`src/acoustics/`) running 6-band octave (`125 Hz – 4 kHz`) deterministic ray tracing with spherical-integral directivity `Q`, 1st-order image-source specular reflections, complementary NEE-to-tail crossfade + coupled-chamber Eyring late reverberation, and **6-band energy-preserving binaural RIR synthesis** (Woodworth-Schlosberg ITD, per-octave spherical-head ILD, front-back/overhead pinna cues, low-frequency diffuse IACC, seat Strength `G`, and shared inter-stem time-of-flight).
  - Full ISO 3382-1 metrics per seat (`RT60`, `EDT`, `C80`, `D50`, `DRR`, `ITDG`, `LF80`, Bass Ratio, 6-band frequency response, Schroeder EDC, slap-back echo risk, overall score), **volumetric animated 3D sound-ray wavefronts** (Emerald Direct, Gold Early `< 45 ms`, Cyan Late Reverb + surface bounce rings), and venue-wide acoustic heatmaps.
  - **True-Stereo 2×2 Matrix Convolution** (zero-copy `ChannelSplitterNode` routing Stage-Left/PA-Left and Stage-Right/PA-Right to both ears with late-tail compensation for live recordings), **head-tracked binaural RIR rotation** in Seat POV, **2 full-length Public Domain symphony orchestra recordings** (*Dvořák Symphony No. 9 "From the New World" IV. Finale* — `11:42`, *Holst The Planets: I. Mars* — `7:57`, lazy-loaded from `public/audio/` with zero cutoff) + **4 dry multi-stem spatial tracks** (*Pachelbel Canon in D*, *Beethoven Symphony No. 9 "Ode to Joy"*, *Bach Cello Suite No. 1*, *Satie Gymnopédie No. 1*) dynamically placed across any venue's stage — plus drag-and-drop user audio uploads (`.mp3`, `.wav`, `.flac`, `.ogg`, `.m4a`) of any length and click-free Dry / In-Seat bypass.
- **AAA Browser 3D Engine (`src/engine/`):** Three.js `WebGPURenderer` + TSL `RenderPipeline` (**AgX tone mapping**, **Bloom**, optional Ultra **GTAO + Denoise** and **camera-velocity Motion Blur**, procedural PBR materials, volumetric stage spotlights, **3D orchestral instrument sprites** arranged in authentic symphonic seating or synced 1:1 to multi-stem acoustic origins, automatic WebGL2 fallback, and graceful direct-render degradation) paired with Blender-sculpted `.glb` hero assets (`public/models/concert-seat.glb`, `grand-piano.glb`, `line-array.glb`) and an optional `externalModelUrl` venue override seam.
- **Natural-Language Command Bar (`Ctrl+K` / `/`):** Deterministic offline parser (`src/query/`) supporting live seat search with bare row+seat shorthands (`p27`, `b10`, `D14`, `H19`), **exact real-world stadium ticket-to-aggregated-seat mapping** (`Section 424 Row M Seat 15`, `222 Row 15 Seat 12`, `PB1 Row C Seat 5` on downsampled stadiums via declarative `VenueSeatAggregationSpec`), **simultaneous multi-match highlighting across the 2D Seat Map and 3D Hall** when a shorthand matches multiple tiers/sections, A/B seat comparisons, best-seat recommendations, venue switching, retractable roof / canopy / chamber adjustments, overlay toggles, and audio controls.
- **Pluggable Live Ticketing Seam (`src/adapters/ticketing/`):** `LiveSeatMapAdapter` boundary with deterministic multi-venue mock adapters and a fail-closed SISTIC adapter stub kept ready for future live seating map integration (disconnected from the UI so no placeholder prices or sold/available badges appear).

## Quick Start

```bash
npm install
npm run dev
```

## Verification & Agentic-CI Commands

```bash
npm run typecheck      # Strict TypeScript check
npm run guard          # AST layer DAG, zero-skip/retry suite integrity, doc integrity
npm test               # Full Vitest unit & physics/geometry invariant suite
npm run test:affected  # Static import-graph affected test runner
npm run test:profile   # Per-file timing profile & advisory budgets
npm run build          # Production static bundle (dist/)
npm run gate:cold      # Hermetic committed-tree offline CI gate
```

## Static GitHub Pages Deployment

The repository includes a GitHub Actions workflow at [.github/workflows/deploy-pages.yml](.github/workflows/deploy-pages.yml) configured with Vite relative asset paths (`base: './'`) so every push to `main` builds and publishes the static bundle directly to GitHub Pages (enable **Settings → Pages → Source: GitHub Actions** once on the GitHub repository).
