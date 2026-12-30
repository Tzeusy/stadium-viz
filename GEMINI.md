# Stadium Viz — Project Context

## Project Purpose
Interactive browser-based 3D visualizer and in-browser spatial acoustic simulator for known stadiums and concert halls worldwide. Users inspect seat-level stage sightlines, explore synchronized 2D/3D seat maps, query seats in natural language, and upload audio tracks to audition position-accurate acoustics.

**Venue #1:** Esplanade Concert Hall (Singapore) — modified shoebox-with-galleries (~1,825 seats across Stalls/Foyer Stalls, Circle 1–3, Choir Stalls), semi-circular Tasmanian Oak stage, Klais pipe organ, adjustable overhead acoustic canopy, and coupled reverberation chambers (RT60 ~1.6 s – 2.2 s).

## Architecture Overview
- **Venue Schema & Data (`src/venues/`):** Pure TypeScript multi-venue parametric model generating deterministic seat coordinates, eye heights, sightline clearance, and architectural dimensions.
- **Live Ticketing Boundary (`src/adapters/ticketing/`):** Pluggable `LiveSeatMapAdapter` contract isolating live seat availability/pricing feeds (mock live adapter in v1; documented seam for SISTIC / Ticketmaster).
- **Acoustic Simulation (`src/acoustics/`):** Off-main-thread Web Worker running deterministic ray tracing + image-source early reflections against a venue acoustic proxy mesh (walls, overhangs, movable canopy, coupled chambers) to synthesize stereo/binaural Room Impulse Responses (RIR) and metrics (`RT60`, `C80`, `DRR`).
- **Web Audio Engine (`src/audio/`):** Client-side track decoding (`.mp3`, `.wav`, `.flac`, `.ogg`), built-in dry musical preview, dual-`ConvolverNode` click-free crossfade on seat changes, dry/wet bypass, and binaural head-orientation updates.
- **AAA 3D Engine (`src/engine/`):** Imperative Three.js `WebGPURenderer` + TSL post-processing (`GTAO`, velocity `MotionBlur`, `Bloom`, `AgX` tone mapping, WebGL2 auto-fallback), procedural PBR textures, GPU-instanced seating, fly-to-seat POV camera rig, and 3D acoustic ray visualization.
- **Query & UI (`src/query/`, `src/ui/`):** Deterministic client-side natural-language seat/hall query parser (`Ctrl+K`) and dark architectural HUD with synchronized 2D seat map, Audio Deck, A/B compare, shareable seat URLs, and graphics quality controls.

## Key Technologies
- TypeScript 5, Vite 6, React 19
- Three.js (`three/webgpu`, `three/tsl`, TSL display nodes)
- Web Audio API + Web Workers
- Vitest (unit & acoustic invariance tests)

## Key File / Directory Map
- `src/venues/` — Venue schemas and Esplanade Concert Hall layout generator
- `src/adapters/ticketing/` — `LiveSeatMapAdapter` interface and providers
- `src/acoustics/` — Acoustic proxy mesh, ray tracer, RIR synthesizer, Web Worker
- `src/audio/` — Web Audio playback, file upload decoding, dual-convolver crossfade
- `src/engine/` — Three.js WebGPU/TSL renderer, procedural PBR materials, Esplanade 3D builder, camera rig
- `src/query/` — Natural-language seat/hall query parser
- `src/ui/` — React HUD, 2D seat map, Audio Deck, query bar
- `tools/` — Agentic-CI manifest (`host-tools.json`), static graph/guards (`guards.mjs`), native test contract CLI (`test-cli.mjs`), and committed-tree hermetic gate (`gate.mjs`)
- `tests/` — Vitest unit test suites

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
