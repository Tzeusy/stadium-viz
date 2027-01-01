# Stadium Viz — Project Context

## Project Purpose
Interactive 100% client-side browser-based 3D architectural visualizer and real-time spatial acoustic simulator for stadiums, arenas, and concert halls worldwide, built for static GitHub Pages deployment. Users inspect seat-level stage sightlines, explore synchronized 2D/3D seat maps, query seats and hall controls in natural language, and audition multi-stem public-domain or uploaded music tracks with position-accurate room acoustics.

**Pre-Configured Singapore Venues (9 total):**
1. **Esplanade Concert Hall (`esplanade-concert-hall`, 1,825 seats):** Modified shoebox-with-galleries (`Stalls`, `Foyer Stalls`, `Circle 1–3`, `Choir Stalls`), semi-circular Tasmanian Oak stage, Klais pipe organ, adjustable overhead acoustic canopy, coupled reverberation chambers (`RT60 ~1.6 s – 2.2 s`).
2. **Esplanade Theatre (`esplanade-theatre`, 1,948 seats):** 4-level curved European horseshoe opera & lyric theatre (`Stalls`, `Foyer Stalls`, `Circle 1–3` + Premier/Esplanade boxes) with 14 m proscenium arch, recessed orchestra pit & pleated cyclorama (`RT60 ~0.95 s – 1.5 s`).
3. **Victoria Concert Hall (`victoria-concert-hall`, 673 seats):** Neo-classical shoebox concert hall (`Stalls` A–W, rear `Circle` A–E) with fluted plaster pilasters, coffered ceiling, 2,012-pipe Klais pipe organ, and adjustable translucent overhead reflectors (`RT60 ~1.2 s – 1.95 s`).
4. **Victoria Theatre (`victoria-theatre`, 614 seats):** Intimate heritage neo-classical proscenium theatre (`Stalls` incl. raised pit-lift rows `PA–PD`, curved horseshoe `Circle` + side wings) with 10 m × 15 m stage tuned for spoken drama and dance (`RT60 ~0.95 s – 1.35 s`).
5. **The Star Theatre (`the-star-theatre`, 5,142 seats):** Exact 1:1 capacity 3-tier sculpted curved horseshoe performing arts & concert theatre (`Stalls` A–F, `Circle 1` G–N + Wing Boxes `A–D`, `Circle 2` P–V, <58 m max throw) with proscenium arch, concert LED wall, and L-Acoustics line arrays (`RT60 ~1.25 s – 1.75 s`).
6. **Sands Theatre at Marina Bay Sands (`sands-theatre-mbs`, 2,155 seats):** Broadway / West End 3-tier curved proscenium theatre (`Stalls` + VIP Boxes 1–6, `Dress Circle` + VIP Boxes 7–8, rear `Grand Circle`, recessed orchestra pit, `RT60 ~1.05 s – 1.45 s`).
7. **Capitol Theatre (`capitol-theatre`, 977 seats):** 1930s Art Deco proscenium & domed heritage theatre (`Stalls`, curved rear `Dress Circle`) with fluted gilded piers and sunburst ceiling dome medallion (`RT60 ~1.0 s – 1.4 s`).
8. **Singapore Indoor Stadium (`singapore-indoor-stadium`, 1,890 modeled seats; 12,000 real ~6:1 aggregated):** Diamond-roof multi-purpose arena (`Arena Floor`, `Lower Bowl`, `Upper Bowl`), cantilevered overhangs, concert LED stage wall, flown line-array PA rigs, plus exact-to-aggregated Sports Hub ticket lookup (`Section 201–236` / `301–336`, `PB1–PB6` / `Pen A–F`).
9. **Singapore National Stadium (`singapore-national-stadium`, 2,100 modeled seats; 55,000 real ~26:1 aggregated):** 310 m free-span retractable dome roof (`Pitch Floor`, `Lower Tier`, `Mid Tier`, `Upper Tier`) with animated roof opening/closing that physically shifts acoustics from enclosed dome (`~2.4 s`) to open sky (`~1.1 s`), plus exact-to-aggregated Sports Hub ticket lookup (`Section 101–150` / `401–450` / `601–650`, `PB1–PB6` / `Pen A–F`).

All core engines (`acoustics`, `audio`, `engine`, `query`, `ui`, `adapters`) are strictly venue-agnostic and accept any `VenueDefinition`.

## Architecture Overview
- **Venue Schema & Data (`src/venues/`):** Pure TypeScript multi-venue parametric models generating deterministic seat coordinates, eye heights, sightline clearance, 6-band physical surface materials, architectural profiles, and optional `externalModelUrl` `.glb` override hooks.
- **Live Ticketing Boundary (`src/adapters/ticketing/`):** Pluggable `LiveSeatMapAdapter` contract isolating future live seat availability/pricing feeds (`MockLiveSeatMapAdapter` across all registered venues + fail-closed `SisticAdapterStub`; disconnected from the active UI so no placeholder prices, categories, or sold statuses are displayed).
- **Acoustic Simulation (`src/acoustics/`):** Off-main-thread Web Worker running 6-band octave (`125 Hz – 4 kHz`) deterministic ray tracing with spherical-integral directivity `Q`, 1st-order image-source specular reflections, complementary NEE-to-tail crossfade + coupled-chamber Eyring late tail (with Eyring surface-area de-duplication for overlapped balcony/proscenium planes) against each venue's 3D proxy mesh (including curved horseshoe/fan balconies) to synthesize 6-band energy-preserving binaural stereo RIRs (Woodworth-Schlosberg ITD, per-octave spherical-head ILD, front-back/overhead pinna cues, low-frequency diffuse IACC, seat Strength `G`, and shared inter-stem time-of-flight), ISO 3382-1 metrics (`RT60`, `EDT`, `C80`, `D50`, `DRR`, `ITDG`, `LF80`, Bass Ratio, frequency response, Schroeder EDC, slap-back risk, overall score), 3D ray paths, and venue-wide acoustic heatmaps.
- **Web Audio Engine (`src/audio/`):** Zero-copy True-Stereo 2×2 matrix convolution (`ChannelSplitterNode`) for 2 lazy-loaded full-length Public Domain symphony orchestra recordings (`public/audio/dvorak-new-world-iv.mp3` 11:42, `holst-mars.mp3` 7:57, with late-tail compensation for live hall recordings) and client-side audio uploads (`.mp3`, `.wav`, `.flac`, `.ogg`, `.m4a`) + 4 bone-dry multi-stem spatial tracks (`Pachelbel Canon in D`, `Beethoven Symphony No. 9`, `Bach Cello Suite No. 1`, `Satie Gymnopédie No. 1`) with per-stem normalized stage placement, dual-`ConvolverNode` click-free crossfading with sample-rate mismatch resampling, 100% wet in-seat / stereo dry bypass, and head-tracked binaural RIR yaw rotation.
- **AAA 3D Engine (`src/engine/`):** Imperative Three.js `WebGPURenderer` + TSL `RenderPipeline` (`Bloom` + `AgX` tone mapping + PMREM IBL default on `High`, plus optional `Ultra` `GTAO + Denoise` and camera-velocity `MotionBlur`, automatic WebGL2 fallback, and shader-error direct-render degradation), CPU-synthesized `DataTexture` PBR materials, GPU-instanced Blender-sculpted `.glb` hero assets (`public/models/`), procedural vector 3D orchestral instrument sprites (`OrchestraStageSprites.ts`) arranged in authentic 11-section symphonic seating or synced to active multi-stem origins, packed GPU-instanced seated audience silhouettes (`Crowd` / `Empty` in the UI, with optional `tickets` mode retained in engine for future live maps, and auto-hidden POV seat), multi-seat 3D search highlight halos, interior-clamped overview & fly-to-seat POV `CameraRig`, and POV-aware volumetric animated 3D acoustic wavefront rays.
- **Query & UI (`src/query/`, `src/ui/`):** Deterministic offline natural-language seat/venue/acoustic parser (`Ctrl+K`) with live seat matching, venue-agnostic exact-to-aggregated stadium ticket resolution (`aggregatedSeatLookup.ts` driven by `VenueDefinition.seatLookupAggregation`), and simultaneous 2D/3D multi-match highlighting across tiers/sections, plus flex-column floating dark architectural HUD with synchronized multi-level 2D seat map (`SeatMap2D`, `seatMapLevels`, `seatMapZoom` with spacing-aware dot sizing & 1×–6× pan/zoom), ISO 3382-1 Acoustic Inspector, A/B compare, Multi-Stem Audio Deck + Venue Acoustics Drawer, shareable seat URLs, and Graphics quality/telemetry popover.

## Key Technologies
- TypeScript 5, Vite 6 (`base: './'`), React 19
- Three.js `0.183.2` (`three/webgpu`, `three/tsl`, TSL display nodes) + Blender-sculpted `.glb` assets
- Web Audio API + Web Workers
- Vitest (unit, acoustic invariance, parser, and 3D geometry tests)

## Key File / Directory Map
- `src/venues/` — Venue schemas, shared builder helpers, registry, and 9 Singapore venue models (Esplanade Concert Hall & Theatre, Victoria Concert Hall & Theatre, The Star Theatre, Sands Theatre MBS, Capitol Theatre, Indoor Stadium, National Stadium)
- `src/adapters/ticketing/` — `LiveSeatMapAdapter` interface, multi-venue mock live feed, and SISTIC stub
- `src/acoustics/` — 3D acoustic proxy mesh, 6-band ray tracer, binaural RIR synthesizer, Web Worker, client
- `src/audio/` — Public-domain multi-stem synth tracks, Web Audio playback, file upload decoding, dual-convolver crossfade
- `src/engine/` — Three.js WebGPU/TSL renderer, procedural PBR library, 3D orchestral stage sprites, venue-agnostic 3D scene builder, camera rig, ray overlay
- `src/query/` — Deterministic natural-language seat/venue/acoustics query parser
- `src/ui/` — React HUD (`App`, `SeatMap2D`, `seatMapLevels`, `seatMapZoom`, `AcousticInspector`, `AudioDeck`, `QueryBar`, `GraphicsPopover`, `InfoModal`, `aboutInfo`, `styles.css`)
- `public/models/` — Blender-sculpted `.glb` hero assets (`concert-seat.glb`, `grand-piano.glb`, `line-array.glb`)
- `public/audio/` — Lazy-loaded full-length Public Domain symphony orchestra recordings (`dvorak-new-world-iv.mp3`, `holst-mars.mp3`)
- `tools/` — Agentic-CI manifest (`host-tools.json`), AST static graph/guards (`guards.mjs`), native test contract CLI (`test-cli.mjs`), and committed-tree hermetic gate (`gate.mjs`)
- `tests/` — Vitest unit, acoustic, query, engine, and agentic-CI test suites
- `.github/workflows/deploy-pages.yml` — Static GitHub Pages build & deployment workflow

## Agentic-CI Operating Contract
- **Production-sensitivity verdict:** Non-production local browser repository (`main` only, no deployment/customer data). Direct local commits on `main` are verified with `npm run gate:cold` (or `npm run gate`).
- **Four required testing properties:** Deterministic (injected seeds/clocks/schedulers), Parallel-isolated (frozen constants, per-run temp dirs), Performant (counted bounds in tests; advisory budgets in `tools/host-tools.json`), Targeted (static import-graph affected selection with conservative widening).
- **Mechanical guards (`npm run guard`):** Enforces zero skipped/retry/unrecognized/symlinked tests, strict acyclic module layering across `src/`, and documentation integrity (`README.md`, `GEMINI.md`).
- **Independent fresh-context review:** Required for medium complexity and above, and always for public contracts, state/identity invariants, and gate/runner/tooling changes.

## Local Setup & Run Instructions
- Install: `npm install`
- Dev server: `npm run dev`
- Typecheck: `npm run typecheck`
- Unit tests: `npm test`
- Native test contract: `npm run test:discover`, `npm run test:plan`, `npm run test:affected`, `npm run test:profile`
- Structural guards: `npm run guard`
- Committed-tree offline gate: `npm run gate` / `npm run gate:cold`
- Production build: `npm run build`

## Deviations from Global Directives
None. Follows PRAR, state-gated execution, TDD for core logic, and verification after every atomic step.
