import { describe, expect, it, vi } from 'vitest';
import { createEsplanadeConcertHall } from '../../src/venues/esplanadeConcertHall';
import { buildSeatIndex } from '../../src/venues/registry';
import type { VenueDefinition } from '../../src/venues/types';
import {
  AcousticSimulationClient,
  buildAcousticProxyMesh,
  computeSeatedListenerYaw,
  computeVenueAcousticHeatmap,
  OCTAVE_BANDS_HZ,
  simulateSeatAcoustics,
  synthesizeBinauralRir,
  type AcousticRuntimeConfig,
} from '../../src/acoustics';
import {
  generateDryConcertSample,
  PUBLIC_DOMAIN_SPATIAL_TRACKS,
  resolveStemSoundSource,
  resolveStereoStageSources,
  SpatialAudioEngine,
  synthesizeSpatialTrackStems,
} from '../../src/audio';

function float32Equal(a: Float32Array, b: Float32Array): boolean {
  if (a.length !== b.length) return false;
  return (
    Buffer.compare(
      Buffer.from(a.buffer, a.byteOffset, a.byteLength),
      Buffer.from(b.buffer, b.byteOffset, b.byteLength),
    ) === 0
  );
}

function buildSyntheticOpenAirStadium(): VenueDefinition {
  const seatFront = {
    id: 'BOWL-A-01',
    instanceIndex: 0,
    tierId: 'lower-bowl',
    sectionId: 'LB-C',
    sectionLabel: 'Lower Bowl Center',
    row: 'A',
    number: 1,
    label: 'Lower Bowl Row A Seat 1',
    position: { x: 0, y: 2.0, z: 24.0 },
    eyePosition: { x: 0, y: 3.18, z: 24.0 },
    facingYawRad: Math.PI,
    facingPitchRad: -0.04,
    map2D: { x: 0.5, y: 0.55 },
    sightline: {
      distanceToStageM: 28,
      horizontalAngleDeg: 0,
      verticalAngleDeg: -2.3,
      underOverhang: false,
      overhangClearanceM: null,
      quality: 'unobstructed' as const,
      note: 'Open lower bowl view.',
    },
    priceCategory: 'CAT1' as const,
    acousticZone: 'open-bowl',
  };

  const seatUpperFar = {
    ...seatFront,
    id: 'UPPER-Z-50',
    instanceIndex: 1,
    tierId: 'upper-bowl',
    sectionId: 'UB-R',
    sectionLabel: 'Upper Bowl Right',
    row: 'Z',
    number: 50,
    label: 'Upper Bowl Row Z Seat 50',
    position: { x: 26, y: 24.0, z: 72.0 },
    eyePosition: { x: 26, y: 25.18, z: 72.0 },
    facingYawRad: Math.atan2(-26, -76),
    facingPitchRad: -0.28,
    map2D: { x: 0.82, y: 0.9 },
    sightline: {
      ...seatFront.sightline,
      distanceToStageM: 83,
      horizontalAngleDeg: 18.9,
      verticalAngleDeg: -16.0,
      quality: 'elevated' as const,
    },
    priceCategory: 'CAT5' as const,
    acousticZone: 'upper-open-bowl',
  };

  return {
    id: 'synthetic-open-stadium',
    name: 'Synthetic Open-Air Stadium',
    city: 'Testville',
    country: 'Testland',
    enclosureType: 'open-air-stadium',
    architectureStyle: 'Open-Air Bowl',
    acousticsDesigner: 'Synthetic Test',
    architecture: {
      wallTreatment: 'concrete-bowl',
      stageShape: 'end-stage',
      rearStageFeature: 'led-wall',
      palette: {
        shellHex: '#1c2028',
        woodPrimaryHex: '#555b66',
        woodAccentHex: '#3c414a',
        seatFabricHex: '#b83232',
        metalRailHex: '#9ba3b0',
        stageFloorHex: '#252930',
      },
    },
    surfaceMaterials: {
      stage: { absorption: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1], scattering: 0.2 },
      walls: { absorption: [0.08, 0.08, 0.09, 0.1, 0.12, 0.14], scattering: 0.35 },
      ceiling: { absorption: [1.0, 1.0, 1.0, 1.0, 1.0, 1.0], scattering: 0.0 },
      floor: { absorption: [0.45, 0.55, 0.65, 0.72, 0.76, 0.78], scattering: 0.6 },
      balcony: { absorption: [0.08, 0.08, 0.09, 0.1, 0.11, 0.12], scattering: 0.3 },
      canopy: { absorption: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1], scattering: 0.1 },
      reverbChamber: { absorption: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1], scattering: 0.5 },
      banner: { absorption: [0.5, 0.6, 0.7, 0.8, 0.85, 0.85], scattering: 0.7 },
    },
    capacity: { standard: 2, choir: 0, total: 2 },
    dimensions: {
      widthM: 84,
      minZM: -20,
      maxZM: 90,
      ceilingHeightM: 48,
      hallVolumeM3: 320000,
      reverbChamberVolumeM3: 0,
    },
    stage: {
      widthM: 36,
      depthM: 14,
      heightM: 2.0,
      frontEdgeZ: 0,
      focusPoint: { x: 0, y: 3.5, z: -5 },
      orchestraSources: [
        {
          id: 'stage-c',
          label: 'Stage Center',
          position: { x: 0, y: 3.0, z: -4 },
          direction: { x: 0, y: 0, z: 1 },
          directivityExponent: 0.6,
          weight: 1.0,
          pan: 0,
        },
      ],
      soloSources: [
        {
          id: 'stage-c',
          label: 'Stage Center',
          position: { x: 0, y: 3.0, z: -4 },
          direction: { x: 0, y: 0, z: 1 },
          directivityExponent: 0.6,
          weight: 1.0,
          pan: 0,
        },
      ],
      paSources: [
        {
          id: 'pa-l',
          label: 'PA Left',
          position: { x: -14, y: 14, z: 0 },
          direction: { x: 0, y: -0.196116, z: 0.980581 },
          directivityExponent: 1.6,
          weight: 0.5,
          pan: -0.8,
        },
        {
          id: 'pa-r',
          label: 'PA Right',
          position: { x: 14, y: 14, z: 0 },
          direction: { x: 0, y: -0.196116, z: 0.980581 },
          directivityExponent: 1.6,
          weight: 0.5,
          pan: 0.8,
        },
      ],
    },
    canopy: null,
    balconies: [],
    tiers: [
      {
        id: 'lower-bowl',
        name: 'Lower Bowl',
        shortCode: 'LB',
        levelIndex: 0,
        description: 'Open lower bowl.',
        seatCount: 1,
      },
      {
        id: 'upper-bowl',
        name: 'Upper Bowl',
        shortCode: 'UB',
        levelIndex: 1,
        description: 'High open upper bowl.',
        seatCount: 1,
      },
    ],
    acousticPresets: [
      {
        id: 'stadium-pa',
        name: 'Open Stadium PA',
        description: 'Open sky with flown stadium PA arrays.',
        canopyHeightM: null,
        chamberDoorOpenness: 0,
        bannerAbsorption: 0,
        roofOpenRatio: 1,
        soundSourceMode: 'pa-line-array',
        targetRt60Sec: 0.9,
      },
    ],
    defaultSeatId: 'BOWL-A-01',
    seats: [seatFront, seatUpperFar],
  };
}

function createFakeAudioContext() {
  const createParam = (initial = 0) => {
    const ops: Array<{ op: string; v?: number; t?: number }> = [];
    return {
      value: initial,
      ops,
      setValueAtTime(v: number, t: number) {
        this.value = v;
        ops.push({ op: 'set', v, t });
      },
      linearRampToValueAtTime(v: number, t: number) {
        this.value = v;
        ops.push({ op: 'ramp', v, t });
      },
      setTargetAtTime(v: number, t: number) {
        this.value = v;
        ops.push({ op: 'target', v, t });
      },
      cancelScheduledValues(t: number) {
        ops.push({ op: 'cancel', t });
      },
    };
  };

  let closed = false;
  let resumed = 0;
  const panners: Array<{ pan: ReturnType<typeof createParam> }> = [];
  const convolvers: Array<{ normalize: boolean; buffer: unknown }> = [];
  const splitters: Array<{ channels: number; connections: number; disconnected: boolean }> = [];
  const startedSources: Array<{ startWhen: number; offset: number; stopped: boolean }> = [];

  const ctx = {
    sampleRate: 44100,
    currentTime: 1.0,
    state: 'suspended' as 'suspended' | 'running',
    destination: { connect() {} },
    async resume() {
      resumed += 1;
      this.state = 'running';
    },
    async close() {
      closed = true;
    },
    createGain() {
      return { gain: createParam(1), connect() {}, disconnect() {} };
    },
    createStereoPanner() {
      const p = { pan: createParam(0), connect() {}, disconnect() {} };
      panners.push(p);
      return p;
    },
    createConvolver() {
      const c = { normalize: true, buffer: null as unknown, connect() {}, disconnect() {} };
      convolvers.push(c);
      return c;
    },
    createChannelSplitter(channels = 2) {
      const s = {
        channels,
        connections: 0,
        disconnected: false,
        connect() {
          this.connections += 1;
        },
        disconnect() {
          this.disconnected = true;
        },
      };
      splitters.push(s);
      return s;
    },
    createAnalyser() {
      return {
        fftSize: 256,
        smoothingTimeConstant: 0.8,
        connect() {},
        disconnect() {},
        getByteFrequencyData(arr: Uint8Array) {
          arr.fill(42);
        },
      };
    },
    createBuffer(channels: number, length: number, sampleRate: number) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        copyToChannel(src: Float32Array, ch: number) {
          data[ch]!.set(src);
        },
      };
    },
    createBufferSource() {
      const rec = { startWhen: 0, offset: 0, stopped: false };
      return {
        buffer: null as unknown,
        loop: false,
        connect() {},
        disconnect() {},
        start(when = 0, offset = 0) {
          rec.startWhen = when;
          rec.offset = offset;
          startedSources.push(rec);
        },
        stop() {
          rec.stopped = true;
        },
      };
    },
    async decodeAudioData() {
      return this.createBuffer(2, 44100 * 2, 44100);
    },
  };

  return {
    ctx: ctx as unknown as AudioContext,
    panners,
    convolvers,
    splitters,
    startedSources,
    getClosed: () => closed,
    getResumed: () => resumed,
  };
}

describe('Venue-agnostic acoustic ray tracer, ISO 3382-1 analysis, and spatial audio', () => {
  const venue = createEsplanadeConcertHall();
  const seatIndex = buildSeatIndex(venue);

  const symphonicConfig: AcousticRuntimeConfig = {
    canopyHeightM: 14.5,
    chamberDoorOpenness: 0.85,
    bannerAbsorption: 0.1,
    roofOpenRatio: 0,
    soundSourceMode: 'orchestra',
  };

  it('builds a mirror-symmetric acoustic proxy mesh with correct downstage canopy tilt', () => {
    const mesh = buildAcousticProxyMesh(venue, symphonicConfig);
    expect(mesh.triangles.length).toBeGreaterThan(20);
    expect(mesh.triangles.length).toBeLessThan(300);
    expect(mesh.totalSurfaceAreaM2).toBeGreaterThan(2000);

    // Canopy underside normal must tilt toward +Z (audience downstage)
    const canopyTri = mesh.triangles.find((t) => t.role === 'canopy')!;
    expect(canopyTri).toBeDefined();
    const downNormalZ =
      canopyTri.normal.y > 0 ? -canopyTri.normal.z : canopyTri.normal.z;
    expect(downNormalZ).toBeGreaterThan(0);

    // Left and right side seating slabs must have mirror-symmetric upward X normals
    const leftSeatTri = mesh.triangles.find(
      (t) => t.planeKey === 'balcony-circle-1-side-seating-left',
    )!;
    const rightSeatTri = mesh.triangles.find(
      (t) => t.planeKey === 'balcony-circle-1-side-seating-right',
    )!;
    const leftUpX =
      leftSeatTri.normal.y >= 0 ? leftSeatTri.normal.x : -leftSeatTri.normal.x;
    const rightUpX =
      rightSeatTri.normal.y >= 0 ? rightSeatTri.normal.x : -rightSeatTri.normal.x;
    expect(leftUpX).toBeCloseTo(-rightUpX, 5);
    expect(leftUpX).toBeGreaterThan(0); // left slab tilts inward (+X)
  });

  it('is strictly deterministic for identical seat, config, and seed', () => {
    const seat = seatIndex.get('ST-H-19')!;
    const a = simulateSeatAcoustics(venue, seat, symphonicConfig, {
      seed: 1234,
      rayCount: 220,
    });
    const b = simulateSeatAcoustics(venue, seat, symphonicConfig, {
      seed: 1234,
      rayCount: 220,
    });

    expect(a.analysis).toEqual(b.analysis);
    const rirA = synthesizeBinauralRir(a, { sampleRate: 44100, seed: 1234 });
    const rirB = synthesizeBinauralRir(b, { sampleRate: 44100, seed: 1234 });
    expect(float32Equal(rirA.left, rirB.left)).toBe(true);
    expect(float32Equal(rirA.right, rirB.right)).toBe(true);
  });

  it('produces calibrated ISO 3382-1 metrics, open vs under-balcony visibility, and L/R mirror symmetry', () => {
    const frontStalls = seatIndex.get('ST-C-17')!;
    const midStalls = seatIndex.get('ST-H-19')!;
    const foyerUnder = seatIndex.get('FS-W-18')!;
    const circle3Rear = seatIndex.get('C3-C-E-14')!;
    const choirRear = seatIndex.get('CH-C-20')!;
    const c1Left = seatIndex.get('C1-L-A-10')!;
    const c1Right = seatIndex.get('C1-R-A-10')!;

    const rFront = simulateSeatAcoustics(venue, frontStalls, symphonicConfig, {
      seed: 42,
      rayCount: 260,
    });
    const rMid = simulateSeatAcoustics(venue, midStalls, symphonicConfig, {
      seed: 42,
      rayCount: 260,
    });
    const rFoyer = simulateSeatAcoustics(venue, foyerUnder, symphonicConfig, {
      seed: 42,
      rayCount: 260,
    });
    const rC3 = simulateSeatAcoustics(venue, circle3Rear, symphonicConfig, {
      seed: 42,
      rayCount: 260,
    });
    const rChoir = simulateSeatAcoustics(venue, choirRear, symphonicConfig, {
      seed: 42,
      rayCount: 260,
    });
    const centerProbeSource = [
      {
        id: 'sym-center',
        label: 'Symmetric Center Probe',
        position: { x: 0, y: 2.1, z: -4.5 },
        direction: { x: 0, y: 0, z: 1 },
        directivityExponent: 0.6,
        weight: 1.0,
        pan: 0,
      },
    ];
    const rC1L = simulateSeatAcoustics(venue, c1Left, symphonicConfig, {
      seed: 42,
      rayCount: 200,
      customSources: centerProbeSource,
    });
    const rC1R = simulateSeatAcoustics(venue, c1Right, symphonicConfig, {
      seed: 42,
      rayCount: 200,
      customSources: centerProbeSource,
    });

    // Open stalls must NOT be flagged as under-balcony; Foyer Stalls MUST be shadowed
    expect(rMid.analysis.overheadVisibility).toBeGreaterThan(0.8);
    expect(rMid.analysis.characterSummary).not.toContain('under-balcony');
    expect(rFoyer.analysis.overheadVisibility).toBeLessThan(0.25);
    expect(rFoyer.analysis.characterSummary).toContain('under-balcony');

    // Calibrated 1/(4*PI) scaling: prime mid-stalls sits in true concert-hall C80 & EDT band and outscores top-rear C3
    expect(rMid.analysis.c80Db).toBeGreaterThan(-3.5);
    expect(rMid.analysis.c80Db).toBeLessThan(4.5);
    expect(rMid.analysis.edtSec).toBeGreaterThan(1.0);
    expect(rMid.analysis.overallScore).toBeGreaterThan(rC3.analysis.overallScore);

    // Front stalls is more direct & clearer than distant Circle 3
    expect(rFront.analysis.drrDb).toBeGreaterThan(rC3.analysis.drrDb + 3.0);
    expect(rFront.analysis.c80Db).toBeGreaterThan(rC3.analysis.c80Db);
    expect(rFront.analysis.directArrivalMs).toBeLessThan(
      rC3.analysis.directArrivalMs,
    );

    // Under-balcony foyer loses upper-frequency energy vs open mid-stalls
    expect(rFoyer.analysis.frequencyResponseDb[5]).toBeLessThan(
      rMid.analysis.frequencyResponseDb[5],
    );
    // Behind-stage choir experiences source directivity rolloff
    expect(rChoir.analysis.directGain).toBeLessThan(rFront.analysis.directGain);

    // L/R side gallery mirror symmetry for overhead visibility & direct arrival
    expect(rC1L.analysis.overheadVisibility).toBeCloseTo(
      rC1R.analysis.overheadVisibility,
      5,
    );
    expect(rC1L.analysis.directArrivalMs).toBeCloseTo(
      rC1R.analysis.directArrivalMs,
      1,
    );

    // ISO 3382-1 metrics stay finite and bounded
    for (const r of [rFront, rMid, rFoyer, rC3, rChoir]) {
      const m = r.analysis;
      expect(m.rt60ByBandSec.length).toBe(OCTAVE_BANDS_HZ.length);
      expect(m.rt60MidSec).toBeGreaterThan(1.4);
      expect(m.rt60MidSec).toBeLessThan(2.5);
      expect(m.d50Pct).toBeGreaterThanOrEqual(0);
      expect(m.d50Pct).toBeLessThanOrEqual(100);
      expect(m.lf80).toBeGreaterThanOrEqual(0);
      expect(m.lf80).toBeLessThanOrEqual(1);
      expect(m.bassRatio).toBeGreaterThan(0.6);
      expect(m.bassRatio).toBeLessThan(2.0);
      expect(m.energyDecayCurveDb.length).toBeGreaterThan(10);
      expect(m.visualRays.length).toBeGreaterThan(4);
    }
  });

  it('responds monotonically to each acoustic control in isolation (canopy, chambers, banners, roof) with stable ITDG', () => {
    const seat = seatIndex.get('ST-H-19')!;
    const base: AcousticRuntimeConfig = {
      canopyHeightM: 15.0,
      chamberDoorOpenness: 0.5,
      bannerAbsorption: 0.2,
      roofOpenRatio: 0,
      soundSourceMode: 'orchestra',
    };

    const rBase = simulateSeatAcoustics(venue, seat, base, { seed: 77, rayCount: 200 });
    const rBaseOtherSeed = simulateSeatAcoustics(venue, seat, base, {
      seed: 9001,
      rayCount: 200,
    });
    // Specular image-source ITDG is rock-stable across stochastic seeds
    expect(rBase.analysis.itdgMs).toBeCloseTo(rBaseOtherSeed.analysis.itdgMs, 1);

    // 1. Lowering canopy ONLY shortens ITDG
    const rLowCanopy = simulateSeatAcoustics(
      venue,
      seat,
      { ...base, canopyHeightM: 11.0 },
      { seed: 77, rayCount: 200 },
    );
    expect(rLowCanopy.analysis.itdgMs).toBeLessThan(rBase.analysis.itdgMs - 3.0);

    // 2. Opening reverb chambers ONLY increases RT60
    const rOpenChambers = simulateSeatAcoustics(
      venue,
      seat,
      { ...base, chamberDoorOpenness: 1.0 },
      { seed: 77, rayCount: 200 },
    );
    expect(rOpenChambers.analysis.rt60MidSec).toBeGreaterThan(
      rBase.analysis.rt60MidSec + 0.1,
    );

    // 3. Deploying banners ONLY lowers RT60 and raises C80 clarity
    const rBanners = simulateSeatAcoustics(
      venue,
      seat,
      { ...base, bannerAbsorption: 0.9 },
      { seed: 77, rayCount: 200 },
    );
    expect(rBanners.analysis.rt60MidSec).toBeLessThan(
      rBase.analysis.rt60MidSec - 0.15,
    );
    expect(rBanners.analysis.c80Db).toBeGreaterThan(rBase.analysis.c80Db);

    // 4. Opening roof ONLY sharply cuts RT60
    const rOpenRoof = simulateSeatAcoustics(
      venue,
      seat,
      { ...base, roofOpenRatio: 1.0 },
      { seed: 77, rayCount: 200 },
    );
    expect(rOpenRoof.analysis.rt60MidSec).toBeLessThan(1.1);
  });

  it('keeps seated listener yaw continuous across z = stage.focusPoint.z and runs cleanly on open-air stadiums', () => {
    const stadium = buildSyntheticOpenAirStadium();
    const baseSeat = stadium.seats[0]!;
    const sideA = {
      ...baseSeat,
      eyePosition: { x: -12, y: 4, z: stadium.stage.focusPoint.z - 0.002 },
      facingYawRad: Math.atan2(12, 0.002),
    };
    const sideB = {
      ...baseSeat,
      eyePosition: { x: -12, y: 4, z: stadium.stage.focusPoint.z + 0.002 },
      facingYawRad: Math.atan2(12, -0.002),
    };
    const yawA = computeSeatedListenerYaw(sideA, stadium);
    const yawB = computeSeatedListenerYaw(sideB, stadium);
    expect(Math.abs(yawA - yawB)).toBeLessThan(0.02);

    const stadiumConfig: AcousticRuntimeConfig = {
      canopyHeightM: null,
      chamberDoorOpenness: 0,
      bannerAbsorption: 0,
      roofOpenRatio: 1,
      soundSourceMode: 'pa-line-array',
    };
    const mesh = buildAcousticProxyMesh(stadium, stadiumConfig);
    expect(mesh.triangles.some((t) => t.role === 'canopy')).toBe(false);

    const nearRes = simulateSeatAcoustics(stadium, stadium.seats[0]!, stadiumConfig, {
      seed: 9,
      rayCount: 200,
    });
    const farRes = simulateSeatAcoustics(stadium, stadium.seats[1]!, stadiumConfig, {
      seed: 9,
      rayCount: 200,
    });
    expect(nearRes.analysis.rt60MidSec).toBeLessThan(1.3);
    expect(farRes.analysis.frequencyResponseDb[5]).toBeLessThan(
      nearRes.analysis.frequencyResponseDb[5],
    );
    expect(farRes.analysis.directArrivalMs).toBeGreaterThan(
      nearRes.analysis.directArrivalMs + 100,
    );
  });

  it('synthesizes bounded binaural stereo RIR with correct L/R spatial cues and public-domain multi-stem tracks', () => {
    const leftSeat = seatIndex.get('ST-H-02')!;
    const rightSeat = seatIndex.get('ST-H-36')!;
    const centerSeat = seatIndex.get('ST-H-19')!;
    const choirSeat = seatIndex.get('CH-C-20')!;
    const soloCfg: AcousticRuntimeConfig = {
      ...symphonicConfig,
      soundSourceMode: 'solo',
    };

    const simL = simulateSeatAcoustics(venue, leftSeat, soloCfg, {
      seed: 11,
      rayCount: 180,
    });
    const simR = simulateSeatAcoustics(venue, rightSeat, soloCfg, {
      seed: 11,
      rayCount: 180,
    });

    const rirL = synthesizeBinauralRir(simL, { sampleRate: 44100, seed: 11 });
    const rirR = synthesizeBinauralRir(simR, { sampleRate: 44100, seed: 11 });

    let maxPeak = 0;
    for (let i = 0; i < rirL.left.length; i++) {
      maxPeak = Math.max(maxPeak, Math.abs(rirL.left[i]!), Math.abs(rirL.right[i]!));
    }
    expect(maxPeak).toBeGreaterThan(0.05);
    expect(maxPeak).toBeLessThanOrEqual(1.0);

    const directWindow = Math.min(rirL.left.length, Math.round(44100 * 0.025));
    const energy = (buf: Float32Array) => {
      let s = 0;
      for (let i = 0; i < directWindow; i++) s += buf[i]! * buf[i]!;
      return s;
    };
    // Direct soloist arrives stronger in RIGHT ear from House-Left seat, and LEFT ear from House-Right seat
    expect(energy(rirL.right)).toBeGreaterThan(energy(rirL.left));
    expect(energy(rirR.left)).toBeGreaterThan(energy(rirR.right));

    // Positioned stems flip L/R when moving from center stalls to Choir Stalls behind the orchestra!
    const canon = PUBLIC_DOMAIN_SPATIAL_TRACKS.find(
      (t) => t.id === 'pachelbel-canon',
    )!;
    expect(canon).toBeDefined();

    // Full-length public-domain orchestral recordings are registered with > 7 min duration
    const recordings = PUBLIC_DOMAIN_SPATIAL_TRACKS.filter(
      (t) => t.sourceKind === 'public-domain-recording',
    );
    expect(recordings.length).toBeGreaterThanOrEqual(2);
    for (const rec of recordings) {
      expect(rec.durationSec).toBeGreaterThan(400);
      expect(rec.audioUrl?.startsWith('./audio/')).toBe(true);
    }
    const violinSrc = resolveStemSoundSource(canon.stems[0]!, venue.stage, 4); // stage-left (-x)
    const celloSrc = resolveStemSoundSource(canon.stems[3]!, venue.stage, 4); // stage-right (+x)
    const violinFront = synthesizeBinauralRir(
      simulateSeatAcoustics(venue, centerSeat, symphonicConfig, {
        seed: 11,
        rayCount: 96,
        customSources: [violinSrc],
      }),
      { sampleRate: 44100, seed: 11 },
    );
    const celloFront = synthesizeBinauralRir(
      simulateSeatAcoustics(venue, centerSeat, symphonicConfig, {
        seed: 11,
        rayCount: 96,
        customSources: [celloSrc],
      }),
      { sampleRate: 44100, seed: 11 },
    );
    const violinChoir = synthesizeBinauralRir(
      simulateSeatAcoustics(venue, choirSeat, symphonicConfig, {
        seed: 11,
        rayCount: 96,
        customSources: [violinSrc],
      }),
      { sampleRate: 44100, seed: 11 },
    );
    expect(energy(violinFront.left)).toBeGreaterThan(energy(violinFront.right));
    expect(energy(celloFront.right)).toBeGreaterThan(energy(celloFront.left));
    // Behind the stage (facing +Z), stage-left Violin I is now on the listener's RIGHT ear!
    expect(energy(violinChoir.right)).toBeGreaterThan(energy(violinChoir.left));

    // Per-stem DRR & C80 must be invariant to source weight scaling (weight=0.2 vs 1.0)
    const stemWeightLow = simulateSeatAcoustics(venue, centerSeat, symphonicConfig, {
      seed: 11,
      rayCount: 96,
      customSources: [{ ...violinSrc, weight: 0.2 }],
    });
    const stemWeightUnit = simulateSeatAcoustics(venue, centerSeat, symphonicConfig, {
      seed: 11,
      rayCount: 96,
      customSources: [{ ...violinSrc, weight: 1.0 }],
    });
    expect(stemWeightLow.analysis.drrDb).toBeCloseTo(stemWeightUnit.analysis.drrDb, 2);
    expect(stemWeightLow.analysis.c80Db).toBeCloseTo(stemWeightUnit.analysis.c80Db, 2);

    // Dry sample honors actual returned durationSec even for short requests
    const shortDry = generateDryConcertSample(44100, 0.5);
    expect(shortDry.durationSec).toBeCloseTo(shortDry.left.length / 44100, 5);

    // Public-domain tracks: multi-stem works synthesize cleanly; full orchestral recordings expose valid URLs
    expect(PUBLIC_DOMAIN_SPATIAL_TRACKS.length).toBeGreaterThanOrEqual(6);
    for (const track of PUBLIC_DOMAIN_SPATIAL_TRACKS) {
      for (const stemSpec of track.stems) {
        const src = resolveStemSoundSource(stemSpec, venue.stage, track.stems.length);
        const dirLen = Math.hypot(src.direction.x, src.direction.y, src.direction.z);
        expect(dirLen).toBeCloseTo(1.0, 5);
      }
      if (track.sourceKind === 'public-domain-recording') {
        expect(track.audioUrl).toBeTruthy();
        expect(() => synthesizeSpatialTrackStems(track.id, 22050)).toThrow();
        continue;
      }
      const synth = synthesizeSpatialTrackStems(track.id, 22050);
      expect(synth.stems.length).toBe(track.stems.length);
      for (const stemPcm of synth.stems) {
        let p = 0;
        for (let i = 0; i < stemPcm.pcm.length; i++) {
          const a = Math.abs(stemPcm.pcm[i]!);
          if (a > p) p = a;
        }
        expect(p).toBeGreaterThan(0.2);
        expect(p).toBeLessThanOrEqual(1.0);
      }
    }
  });

  it('AcousticSimulationClient handles sync fallback, multi-stem RIRs, unknown IDs, and disposal cleanly', async () => {
    const client = new AcousticSimulationClient(false);
    const canon = PUBLIC_DOMAIN_SPATIAL_TRACKS.find(
      (t) => t.id === 'pachelbel-canon',
    )!;
    const stems = canon.stems.map((s) => ({
      stemId: s.id,
      source: resolveStemSoundSource(s, venue.stage, canon.stems.length),
    }));

    const stemRirs = await client.simulateStems({
      venueId: venue.id,
      seatId: 'ST-H-19',
      config: symphonicConfig,
      stems,
      sampleRate: 22050,
      seed: 5,
      rayCount: 96,
    });
    expect(Object.keys(stemRirs).length).toBe(canon.stems.length);
    for (const stem of canon.stems) {
      expect(stemRirs[stem.id]!.left.length).toBeGreaterThan(2000);
    }

    await expect(
      client.simulateSeat({
        venueId: 'no-such-venue',
        seatId: 'ST-H-19',
        config: symphonicConfig,
      }),
    ).rejects.toThrow(/Unknown venue/);

    client.dispose();
    await expect(
      client.computeHeatmap({ venueId: venue.id, config: symphonicConfig }),
    ).rejects.toThrow(/disposed/);
  });

  it('SpatialAudioEngine supports multi-stem playback, correct head-yaw pan sign, finite guards, and clean disposal', async () => {
    const fake = createFakeAudioContext();
    const engine = new SpatialAudioEngine(() => fake.ctx);

    const { info, meta } = engine.loadPublicDomainTrack('pachelbel-canon');
    expect(info.isMultiStem).toBe(true);
    expect(info.stemCount).toBe(meta.stems.length);
    expect(fake.convolvers.length).toBe(meta.stems.length * 2);

    // Turning head LEFT (+0.5 rad) must pan frontal stage to RIGHT ear (+pan > 0)
    engine.setHeadYawOffsetRad(0.5);
    expect(fake.panners[0]!.pan.value).toBeGreaterThan(0.3);
    // NaN inputs must be safely ignored without corrupting AudioParams
    const prevPan = fake.panners[0]!.pan.value;
    engine.setHeadYawOffsetRad(Number.NaN);
    expect(fake.panners[0]!.pan.value).toBe(prevPan);

    await engine.play();
    expect(fake.getResumed()).toBe(1);
    expect(engine.getState().isPlaying).toBe(true);
    // Immediate read during 15ms start lookahead must stay at 0 (never wrap to durationSec - 0.015)
    expect(engine.getState().currentTimeSec).toBe(0);
    expect(fake.startedSources.length).toBe(meta.stems.length);

    engine.pause();
    expect(engine.getState().isPlaying).toBe(false);
    expect(engine.getState().currentTimeSec).toBe(0);
    expect(fake.startedSources.every((s) => s.stopped)).toBe(true);

    engine.dispose();
    expect(fake.getClosed()).toBe(true);
    expect(() => engine.loadBuiltInDemoTrack()).toThrow(/disposed/);
  });

  it('SpatialAudioEngine.loadSpatialTrack deduplicates in-flight fetches, caps PCM cache to 1 recording, and handles errors/disposal', async () => {
    const fake = createFakeAudioContext();
    const engine = new SpatialAudioEngine(() => fake.ctx);
    const fetchCalls: string[] = [];
    const deferred = { release: () => {} };
    let mode: 'ok' | 'deferred' | '404' = 'ok';

    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      fetchCalls.push(url);
      if (mode === '404') {
        return {
          ok: false,
          status: 404,
          async arrayBuffer() {
            return new ArrayBuffer(0);
          },
        } as unknown as Response;
      }
      if (mode === 'deferred') {
        await new Promise<void>((resolve) => {
          deferred.release = resolve;
        });
      }
      return {
        ok: true,
        status: 200,
        async arrayBuffer() {
          return new ArrayBuffer(16);
        },
      } as unknown as Response;
    });

    vi.stubGlobal('fetch', mockFetch);
    try {
      // 1. Multi-stem dry synth delegates synchronously with zero fetch calls
      const canonInfo = await engine.loadSpatialTrack('pachelbel-canon');
      expect(canonInfo.id).toBe('pachelbel-canon');
      expect(canonInfo.isMultiStem).toBe(true);
      expect(fetchCalls.length).toBe(0);

      // 2. Full-length recording lazy-fetches once and caches on repeat load
      const dvorak1 = await engine.loadSpatialTrack('dvorak-new-world-iv');
      expect(dvorak1.id).toBe('dvorak-new-world-iv');
      expect(fetchCalls.length).toBe(1);
      const dvorak2 = await engine.loadSpatialTrack('dvorak-new-world-iv');
      expect(dvorak2.id).toBe('dvorak-new-world-iv');
      expect(fetchCalls.length).toBe(1);

      // 3. Parallel loads of same recording deduplicate to 1 fetch; older request superseded
      mode = 'deferred';
      const p1 = engine.loadSpatialTrack('holst-mars');
      const p2 = engine.loadSpatialTrack('holst-mars');
      expect(fetchCalls.length).toBe(2);
      deferred.release();
      await expect(p1).rejects.toThrow(/superseded/i);
      const holstInfo = await p2;
      expect(holstInfo.id).toBe('holst-mars');

      // 4. Cache capped at 1 recording: switching back to Dvorak re-fetches cleanly
      mode = 'ok';
      await engine.loadSpatialTrack('dvorak-new-world-iv');
      expect(fetchCalls.length).toBe(3);

      // 4b. Rapid A -> synth -> A aborts prior A fetch synchronously & starts fresh A load
      mode = 'deferred';
      const staleA = engine.loadSpatialTrack('holst-mars');
      expect(fetchCalls.length).toBe(4);
      engine.loadPublicDomainTrack('pachelbel-canon');
      mode = 'ok';
      const freshA = await engine.loadSpatialTrack('holst-mars');
      expect(freshA.id).toBe('holst-mars');
      expect(fetchCalls.length).toBe(5);
      deferred.release();
      await expect(staleA).rejects.toThrow(/superseded/i);

      // 5. HTTP error surfaces informative message (requesting uncached track)
      mode = '404';
      await expect(
        engine.loadSpatialTrack('dvorak-new-world-iv'),
      ).rejects.toThrow(/HTTP 404/);

      // 6. Unknown track ID fails cleanly
      await expect(engine.loadSpatialTrack('no-such-track')).rejects.toThrow(
        /Unknown public-domain/,
      );

      // 7. Mid-load dispose aborts cleanly
      mode = 'deferred';
      const midDispose = engine.loadSpatialTrack('dvorak-new-world-iv');
      engine.dispose();
      deferred.release();
      await expect(midDispose).rejects.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('computes a venue-wide acoustic heatmap where prime mid-stalls outscores rear upper corner', () => {
    const heatmap = computeVenueAcousticHeatmap(venue, symphonicConfig);
    expect(Object.keys(heatmap.seats).length).toBe(venue.seats.length);
    expect(heatmap.seats['ST-H-19']!.overallScore).toBeGreaterThan(
      heatmap.seats['C3-C-E-14']!.overallScore,
    );
  });

  it('preserves multi-stem relative ToF, inverse-square loudness, seat Strength G, low-frequency diffuse IACC, RIR C80 parity, head-yaw rotation, and True-Stereo 2x2 routing', async () => {
    const sr = 44100;
    const frontSeat = seatIndex.get('ST-A-18')!;
    const sweetSeat = seatIndex.get('ST-K-18')!;
    const underSeat = seatIndex.get('FS-T-18')!;

    // 1. RIR C80 matches simulated C80 closely (no -3 to -5 dB impulse energy loss)
    // and seat-to-seat Strength G preserves fuller loudness in front rows vs under-balcony
    const simFront = simulateSeatAcoustics(venue, frontSeat, symphonicConfig, {
      seed: 1337,
      rayCount: 220,
    });
    const simSweet = simulateSeatAcoustics(venue, sweetSeat, symphonicConfig, {
      seed: 1337,
      rayCount: 220,
    });
    const simUnder = simulateSeatAcoustics(venue, underSeat, symphonicConfig, {
      seed: 1337,
      rayCount: 220,
    });
    const rirFront = synthesizeBinauralRir(simFront, { sampleRate: sr, seed: 1337 });
    const rirSweet = synthesizeBinauralRir(simSweet, { sampleRate: sr, seed: 1337 });
    const rirUnder = synthesizeBinauralRir(simUnder, { sampleRate: sr, seed: 1337 });

    const totalRirEnergy = (rir: ReturnType<typeof synthesizeBinauralRir>) => {
      let sum = 0;
      for (let i = 0; i < rir.left.length; i++) {
        sum += 0.5 * (rir.left[i]! * rir.left[i]! + rir.right[i]! * rir.right[i]!);
      }
      return sum;
    };
    const eFront = totalRirEnergy(rirFront);
    const eUnder = totalRirEnergy(rirUnder);
    expect(eFront).toBeGreaterThan(eUnder * 1.4);

    // Measure actual synthesized RIR C80 on sweet spot vs simulated C80
    let firstIdx = 0;
    for (let i = 0; i < rirSweet.left.length; i++) {
      if (Math.abs(rirSweet.left[i]!) > 1e-3 || Math.abs(rirSweet.right[i]!) > 1e-3) {
        firstIdx = i;
        break;
      }
    }
    const split80 = Math.min(rirSweet.left.length, firstIdx + Math.round(0.08 * sr));
    let eEarly = 0;
    let eLate = 0;
    for (let i = 0; i < rirSweet.left.length; i++) {
      const e =
        0.5 *
        (rirSweet.left[i]! * rirSweet.left[i]! +
          rirSweet.right[i]! * rirSweet.right[i]!);
      if (i < split80) eEarly += e;
      else eLate += e;
    }
    const rirC80Db = 10 * Math.log10(Math.max(1e-12, eEarly) / Math.max(1e-12, eLate));
    expect(Math.abs(rirC80Db - simSweet.analysis.c80Db)).toBeLessThan(1.5);

    // 2. Physically realistic diffuse-tail IACC: warm correlated bass (<250 Hz), decorrelated highs (>1.5 kHz)
    const tailIdx = Math.round(0.15 * sr);
    const aLp = 1 - Math.exp((-2 * Math.PI * 250) / sr);
    const aHp = 1 - Math.exp((-2 * Math.PI * 1500) / sr);
    let lpL = 0, lpR = 0, eLowL = 0, eLowR = 0, cLow = 0;
    let hpL = 0, hpR = 0, eHiL = 0, eHiR = 0, cHi = 0;
    for (let i = tailIdx; i < rirSweet.left.length; i++) {
      const l = rirSweet.left[i]!;
      const r = rirSweet.right[i]!;
      lpL += aLp * (l - lpL);
      lpR += aLp * (r - lpR);
      eLowL += lpL * lpL;
      eLowR += lpR * lpR;
      cLow += lpL * lpR;
      hpL += aHp * (l - hpL);
      hpR += aHp * (r - hpR);
      const hL = l - hpL;
      const hR = r - hpR;
      eHiL += hL * hL;
      eHiR += hR * hR;
      cHi += hL * hR;
    }
    const iaccLow = cLow / Math.sqrt(Math.max(1e-12, eLowL * eLowR));
    const iaccHi = cHi / Math.sqrt(Math.max(1e-12, eHiL * eHiR));
    expect(iaccLow).toBeGreaterThan(0.35);
    expect(Math.abs(iaccHi)).toBeLessThan(0.18);

    // 3. Multi-stem shared ToF & inverse-square relative loudness from front-left seat ST-B-03
    const client = new AcousticSimulationClient(false);
    const ode = PUBLIC_DOMAIN_SPATIAL_TRACKS.find(
      (t) => t.id === 'beethoven-ode-to-joy',
    )!;
    const stems = ode.stems.map((st) => ({
      stemId: st.id,
      source: resolveStemSoundSource(st, venue.stage, ode.stems.length),
    }));
    const stemRirs = await client.simulateStems({
      venueId: venue.id,
      seatId: 'ST-B-03',
      config: symphonicConfig,
      stems,
      sampleRate: 22050,
      seed: 1337,
      rayCount: 120,
    });
    const peakMs = (rir: ReturnType<typeof synthesizeBinauralRir>) => {
      let bestI = 0;
      let bestV = 0;
      for (let i = 0; i < rir.left.length; i++) {
        const m = Math.max(Math.abs(rir.left[i]!), Math.abs(rir.right[i]!));
        if (m > bestV) {
          bestV = m;
          bestI = i;
        }
      }
      return (bestI / rir.sampleRate) * 1000;
    };
    const violinRir = stemRirs['ode-strings-l']!;
    const celloRir = stemRirs['ode-cellos-r']!;
    // Stage-left violins are ~11 m closer than stage-right cellos -> arrive > 25 ms earlier & > 2x louder
    expect(peakMs(celloRir) - peakMs(violinRir)).toBeGreaterThan(25);
    expect(totalRirEnergy(violinRir)).toBeGreaterThan(totalRirEnergy(celloRir) * 2.0);

    // 4. Tail-gain compensation reduces late tail energy cleanly for already-reverberant live hall recordings
    const rirFullTail = synthesizeBinauralRir(simSweet, {
      sampleRate: 22050,
      seed: 7,
      tailGainScale: 1.0,
    });
    const rirCompTail = synthesizeBinauralRir(simSweet, {
      sampleRate: 22050,
      seed: 7,
      tailGainScale: 0.42,
    });
    const tailRatio = (rir: ReturnType<typeof synthesizeBinauralRir>) => {
      const s = Math.round(0.08 * rir.sampleRate);
      let e0 = 0;
      let e1 = 0;
      for (let i = 0; i < rir.left.length; i++) {
        const e = rir.left[i]! * rir.left[i]! + rir.right[i]! * rir.right[i]!;
        if (i < s) e0 += e;
        else e1 += e;
      }
      return e0 / Math.max(1e-12, e1);
    };
    expect(tailRatio(rirCompTail)).toBeGreaterThan(tailRatio(rirFullTail) * 1.4);

    // 5. True head-yaw binaural rotation shifts frontal soloist toward right ear on left turn (+yaw)
    const soloCfg: AcousticRuntimeConfig = {
      ...symphonicConfig,
      soundSourceMode: 'solo',
    };
    const baseYaw = computeSeatedListenerYaw(sweetSeat, venue);
    const turnedLeftRir = await client.simulateSeat({
      venueId: venue.id,
      seatId: sweetSeat.id,
      config: soloCfg,
      sampleRate: 22050,
      seed: 9,
      rayCount: 120,
      listenerYawRad: baseYaw + 0.65,
    });
    const win = Math.round(0.025 * 22050);
    let eDirL = 0;
    let eDirR = 0;
    for (let i = 0; i < win; i++) {
      eDirL += turnedLeftRir.left[i]! * turnedLeftRir.left[i]!;
      eDirR += turnedLeftRir.right[i]! * turnedLeftRir.right[i]!;
    }
    expect(eDirR).toBeGreaterThan(eDirL * 1.6);
    client.dispose();

    // 6. True-Stereo 2×2 stage routing & zero-copy ChannelSplitterNode in SpatialAudioEngine
    const stereoOrch = resolveStereoStageSources(venue.stage, 'orchestra');
    expect(stereoOrch.map((s) => s.stemId)).toEqual(['stereo-l', 'stereo-r']);
    expect(stereoOrch[0]!.source.position.x).toBeLessThan(0);
    expect(stereoOrch[1]!.source.position.x).toBeGreaterThan(0);

    const stereoPa = resolveStereoStageSources(venue.stage, 'pa-line-array');
    expect(stereoPa[0]!.source.pan).toBeLessThan(0);
    expect(stereoPa[1]!.source.pan).toBeGreaterThan(0);

    const fake = createFakeAudioContext();
    const audioEngine = new SpatialAudioEngine(() => fake.ctx);
    expect(audioEngine.getState().wetMix).toBe(1.0);
    audioEngine.loadBuiltInDemoTrack();
    // 2 true-stereo channels ('stereo-l', 'stereo-r') × 2 dual-convolvers = 4 convolver nodes
    expect(fake.convolvers.length).toBe(4);
    audioEngine.applyStemRirs({ 'stereo-l': rirFront, 'stereo-r': rirSweet });
    const buffersBeforeFallback = fake.convolvers.map((c) => c.buffer);
    // setFallbackRir must NEVER stomp active True-Stereo 2×2 channels
    audioEngine.setFallbackRir(rirUnder);
    expect(fake.convolvers.map((c) => c.buffer)).toEqual(buffersBeforeFallback);
    await audioEngine.play();
    expect(fake.splitters.length).toBe(1);
    expect(fake.splitters[0]!.connections).toBe(2);
    audioEngine.pause();
    expect(fake.splitters[0]!.disconnected).toBe(true);
    audioEngine.dispose();
  });
});
