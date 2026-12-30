# Stadium Viz

Browser-based 3D architectural visualizer and real-time spatial acoustic simulator for stadiums and concert halls worldwide — starting with **Esplanade Concert Hall (Singapore)**.

## Vision
- **Seat-perspective sightlines ("What is the view from here?"):** Click any seat in 3D or on the synchronized 2D tier map to smoothly fly down to seated eye height with natural/wide/focused FOV presets and A/B seat comparison.
- **In-browser spatial acoustics ("How does my music sound from here?"):** Upload any audio track (`.mp3`, `.wav`, `.flac`, `.ogg`) or use the built-in dry preview to hear real-time convolution with ray-traced Room Impulse Responses computed from the venue's 3D acoustic geometry (balcony overhangs, movable canopy, coupled reverberation chambers).
- **AAA browser rendering:** Three.js `WebGPURenderer` + TSL `RenderPipeline` with GTAO ambient occlusion, velocity motion blur, bloom, AgX tone mapping, procedural PBR materials, GPU-instanced seating, and automatic WebGL2 fallback.
- **Live seat-map extensibility:** Venue-agnostic schema and pluggable `LiveSeatMapAdapter` interface ready for ticketing feeds (SISTIC, Ticketmaster) and future venues worldwide.

## Quick Start

```bash
npm install
npm run dev
```

## Verification Commands

```bash
npm run typecheck
npm test
npm run build
```
