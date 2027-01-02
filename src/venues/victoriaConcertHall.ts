import type {
  AcousticPreset,
  AcousticZone,
  BalconySpec,
  PriceCategory,
  Seat,
  SeatSightline,
  SightlineQuality,
  StageSpec,
  Vec3,
  VenueArchitectureProfile,
  VenueDefinition,
  VenueDimensions,
  VenueSurfaceMaterials,
  VenueTierId,
  VenueTierMeta,
} from './types';
import {
  balconyFrontZAtX,
  checkOverhangAgainstBalconies,
  computeBalconyDeckY,
  deepFreeze,
  makeMultiBlockRowPositions,
  normalizeVec3,
  padSeatNumber,
  round3,
  SEATED_EYE_OFFSET_M,
  toNormalizedMap2D,
} from './venueBuilderUtils';

const DIMENSIONS: VenueDimensions = deepFreeze({
  widthM: 21.0,
  minZM: -11.5,
  maxZM: 26.5,
  ceilingHeightM: 15.8,
  hallVolumeM3: 9600,
  reverbChamberVolumeM3: 0,
});

const HALF_W = DIMENSIONS.widthM / 2;

const STAGE_FOCUS: Vec3 = deepFreeze({ x: 0, y: 2.0, z: -3.6 });

const STAGE: StageSpec = deepFreeze({
  widthM: 14.8,
  depthM: 8.8,
  heightM: 1.0,
  frontEdgeZ: -0.2,
  focusPoint: STAGE_FOCUS,
  orchestraSources: [
    {
      id: 'vch-strings-l',
      label: 'First Violins (Stage Left)',
      position: { x: -3.6, y: 1.85, z: -2.8 },
      direction: normalizeVec3({ x: 0.22, y: 0.18, z: 0.96 }),
      directivityExponent: 0.6,
      weight: 0.32,
      pan: -0.62,
    },
    {
      id: 'vch-winds-c',
      label: 'Woodwinds & Conductor Center',
      position: { x: 0.0, y: 2.05, z: -4.8 },
      direction: normalizeVec3({ x: 0.0, y: 0.18, z: 0.98 }),
      directivityExponent: 0.68,
      weight: 0.34,
      pan: 0.0,
    },
    {
      id: 'vch-cellos-r',
      label: 'Cellos & Continuo (Stage Right)',
      position: { x: 3.6, y: 1.85, z: -2.9 },
      direction: normalizeVec3({ x: -0.22, y: 0.18, z: 0.96 }),
      directivityExponent: 0.6,
      weight: 0.24,
      pan: 0.62,
    },
    {
      id: 'vch-klais-organ',
      label: 'Johannes Klais Pipe Organ (Upstage)',
      position: { x: 0.0, y: 4.8, z: -8.2 },
      direction: normalizeVec3({ x: 0.0, y: 0.08, z: 0.996 }),
      directivityExponent: 0.5,
      weight: 0.1,
      pan: 0.0,
    },
  ],
  soloSources: [
    {
      id: 'vch-solo-piano',
      label: 'Concert Grand Piano / Soloist',
      position: { x: -0.6, y: 1.8, z: -2.6 },
      direction: normalizeVec3({ x: 0.08, y: 0.22, z: 0.97 }),
      directivityExponent: 0.45,
      weight: 1.0,
      pan: 0.0,
    },
  ],
  paSources: [
    {
      id: 'vch-pa-l',
      label: 'Compact Concert Line Array Left',
      position: { x: -6.2, y: 6.8, z: -0.1 },
      direction: normalizeVec3({ x: 0.1, y: -0.22, z: 0.97 }),
      directivityExponent: 1.7,
      weight: 0.5,
      pan: -0.82,
    },
    {
      id: 'vch-pa-r',
      label: 'Compact Concert Line Array Right',
      position: { x: 6.2, y: 6.8, z: -0.1 },
      direction: normalizeVec3({ x: -0.1, y: -0.22, z: 0.97 }),
      directivityExponent: 1.7,
      weight: 0.5,
      pan: 0.82,
    },
  ],
});

/** Compact elevated rear Circle balcony from the 2014 acoustic renovation (5 rows at 0.96 m pitch). */
const BALCONIES: readonly BalconySpec[] = deepFreeze([
  {
    tierId: 'circle',
    frontZ: 18.8,
    rearZ: 24.8,
    frontY: 5.75,
    rearY: 8.6,
    soffitFrontY: 5.35,
    soffitRearY: 7.3,
    parapetHeightM: 0.68,
    sideParapetHeightM: 0.68,
    railHeightM: 1.16,
    hasSideGalleries: false,
    sideInnerX: 10.2,
    sideOuterX: 10.2,
    sideStartZ: 18.8,
    sideEndZ: 18.8,
    sideFrontY: 5.75,
    sideRearY: 5.75,
    sideSoffitY: 5.35,
  },
]);

const ARCHITECTURE_PROFILE: VenueArchitectureProfile = deepFreeze({
  wallTreatment: 'neoclassical-plaster',
  stageShape: 'rectangular',
  rearStageFeature: 'pipe-organ',
  canopyStyle: 'translucent-reflectors',
  palette: {
    shellHex: '#241f1b',
    woodPrimaryHex: '#d4c4a8',
    woodAccentHex: '#8c5d33',
    seatFabricHex: '#7a1c24',
    metalRailHex: '#d4af64',
    stageFloorHex: '#c69153',
  },
});

/** 6-band octave absorption [125, 250, 500, 1k, 2k, 4k Hz] for classical lime plaster & oak shoebox. */
const SURFACE_MATERIALS: VenueSurfaceMaterials = deepFreeze({
  stage: {
    absorption: [0.13, 0.1, 0.08, 0.07, 0.06, 0.07],
    scattering: 0.16,
  },
  walls: {
    absorption: [0.08, 0.07, 0.06, 0.06, 0.07, 0.08],
    scattering: 0.4,
  },
  ceiling: {
    absorption: [0.07, 0.06, 0.05, 0.05, 0.06, 0.07],
    scattering: 0.32,
  },
  floor: {
    absorption: [0.36, 0.46, 0.56, 0.62, 0.64, 0.62],
    scattering: 0.62,
  },
  balcony: {
    absorption: [0.1, 0.08, 0.07, 0.07, 0.08, 0.09],
    scattering: 0.34,
  },
  canopy: {
    absorption: [0.07, 0.06, 0.05, 0.05, 0.06, 0.07],
    scattering: 0.14,
  },
  reverbChamber: {
    absorption: [0.06, 0.06, 0.06, 0.06, 0.07, 0.08],
    scattering: 0.45,
  },
  banner: {
    absorption: [0.24, 0.5, 0.78, 0.86, 0.88, 0.86],
    scattering: 0.7,
  },
});

const ACOUSTIC_PRESETS: readonly AcousticPreset[] = deepFreeze([
  {
    id: 'vch-chamber-orchestra',
    name: 'Chamber Orchestra',
    description:
      'SSO Baroque & Classical tuning: translucent overhead reflectors at 10.6 m, light wall banners, crisp 1.7 s hall reverberation.',
    canopyHeightM: 10.6,
    chamberDoorOpenness: 0,
    bannerAbsorption: 0.12,
    roofOpenRatio: 0,
    soundSourceMode: 'orchestra',
    targetRt60Sec: 1.7,
  },
  {
    id: 'vch-organ-recital',
    name: 'Klais Organ & Recital',
    description:
      'Reflectors elevated to 11.8 m with retracted banners to let the 2,012-pipe Klais organ and solo recitals bloom naturally.',
    canopyHeightM: 11.8,
    chamberDoorOpenness: 0,
    bannerAbsorption: 0.05,
    roofOpenRatio: 0,
    soundSourceMode: 'solo',
    targetRt60Sec: 1.82,
  },
  {
    id: 'vch-amplified',
    name: 'Amplified Concert (PA)',
    description:
      'Acoustic banners deployed across pilasters with compact stereo line arrays active for speech clarity and amplified music.',
    canopyHeightM: 9.4,
    chamberDoorOpenness: 0,
    bannerAbsorption: 0.65,
    roofOpenRatio: 0,
    soundSourceMode: 'pa-line-array',
    targetRt60Sec: 1.25,
  },
]);

function buildSightline(
  tierId: VenueTierId,
  pos: Vec3,
  eye: Vec3,
): { sightline: SeatSightline; yawRad: number; pitchRad: number } {
  const dx = STAGE_FOCUS.x - eye.x;
  const dy = STAGE_FOCUS.y - eye.y;
  const dz = STAGE_FOCUS.z - eye.z;
  const horizDist = Math.hypot(dx, dz);
  const dist = Math.hypot(dx, dy, dz);

  const yawRad = Math.atan2(dx, dz);
  const pitchRad = Math.atan2(dy, horizDist);
  const horizontalAngleDeg = round3(
    (Math.atan2(Math.abs(dx), Math.abs(dz)) * 180) / Math.PI,
  );
  const verticalAngleDeg = round3((pitchRad * 180) / Math.PI);

  const { underOverhang, clearanceM } =
    tierId === 'stalls'
      ? checkOverhangAgainstBalconies(BALCONIES, pos, eye.y, HALF_W)
      : { underOverhang: false, clearanceM: null };

  let quality: SightlineQuality;
  let note: string;

  if (underOverhang) {
    quality = 'under-balcony';
    note = `Under raised Circle balcony (${clearanceM?.toFixed(2)} m above eye height); retains direct frontal sightline with slightly softer overhead shimmer.`;
  } else if (tierId === 'circle') {
    quality = 'elevated';
    note =
      'Elevated neo-classical Circle vantage with rich coffered-ceiling reflections and unobstructed orchestral perspective.';
  } else {
    quality = 'unobstructed';
    note =
      'Intimate unobstructed shoebox Stalls sightline to stage platform and 2,012-pipe Klais organ.';
  }

  return {
    yawRad: round3(yawRad),
    pitchRad: round3(pitchRad),
    sightline: {
      distanceToStageM: round3(dist),
      horizontalAngleDeg,
      verticalAngleDeg,
      underOverhang,
      overhangClearanceM: clearanceM,
      quality,
      note,
    },
  };
}

function classifyPriceCategory(
  tierId: VenueTierId,
  rowIndex: number,
  isCenter: boolean,
  underOverhang: boolean,
): PriceCategory {
  if (tierId === 'stalls') {
    if (underOverhang) return isCenter ? 'CAT3' : 'CAT4';
    if (rowIndex >= 3 && rowIndex <= 14 && isCenter) return 'CAT1';
    if (rowIndex <= 16) return 'CAT2';
    return 'CAT3';
  }
  if (rowIndex <= 1 && isCenter) return 'CAT1';
  if (rowIndex <= 2) return 'CAT2';
  return isCenter ? 'CAT3' : 'CAT4';
}

function classifyAcousticZone(
  tierId: VenueTierId,
  rowIndex: number,
  underOverhang: boolean,
): AcousticZone {
  if (tierId === 'stalls') {
    if (underOverhang) return 'stalls-under-circle';
    return rowIndex < 7 ? 'stalls-front' : 'stalls-mid';
  }
  return 'circle-balcony';
}

/**
 * Victoria Concert Hall, Singapore (exact 2014 post-renovation capacity:
 * 538 Stalls [23 rows A–W] + 135 Circle [5 rows A–E] = 673 seats).
 */
export function createVictoriaConcertHall(): VenueDefinition {
  const seats: Seat[] = [];
  let nextIndex = 0;

  const pushSeat = (params: {
    id: string;
    tierId: VenueTierId;
    sectionId: string;
    sectionLabel: string;
    row: string;
    rowIndex: number;
    number: number;
    label: string;
    pos: Vec3;
    isCenter: boolean;
  }): void => {
    const pos: Vec3 = {
      x: round3(params.pos.x),
      y: round3(params.pos.y),
      z: round3(params.pos.z),
    };
    const eye: Vec3 = {
      x: pos.x,
      y: round3(pos.y + SEATED_EYE_OFFSET_M),
      z: pos.z,
    };
    const { sightline, yawRad, pitchRad } = buildSightline(
      params.tierId,
      pos,
      eye,
    );

    seats.push({
      id: params.id,
      instanceIndex: nextIndex++,
      tierId: params.tierId,
      sectionId: params.sectionId,
      sectionLabel: params.sectionLabel,
      row: params.row,
      number: params.number,
      label: params.label,
      position: pos,
      eyePosition: eye,
      facingYawRad: yawRad,
      facingPitchRad: pitchRad,
      map2D: toNormalizedMap2D(DIMENSIONS, pos.x, pos.z),
      sightline,
      priceCategory: classifyPriceCategory(
        params.tierId,
        params.rowIndex,
        params.isCenter,
        sightline.underOverhang,
      ),
      acousticZone: classifyAcousticZone(
        params.tierId,
        params.rowIndex,
        sightline.underOverhang,
      ),
    });
  };

  // 1. STALLS (Authentic 23 rows A–W, narrower shoebox blocks across 2 aisles = exact 538 seats)
  const stallsLayout: Array<{ row: string; l: number; c: number; r: number }> = [
    { row: 'A', l: 5, c: 10, r: 5 }, // 20
    { row: 'B', l: 5, c: 10, r: 5 }, // 20
    { row: 'C', l: 6, c: 10, r: 6 }, // 22
    { row: 'D', l: 6, c: 10, r: 6 }, // 22
    { row: 'E', l: 6, c: 12, r: 6 }, // 24
    { row: 'F', l: 6, c: 12, r: 6 }, // 24
    { row: 'G', l: 6, c: 12, r: 6 }, // 24
    { row: 'H', l: 6, c: 12, r: 6 }, // 24
    { row: 'I', l: 6, c: 12, r: 6 }, // 24
    { row: 'J', l: 6, c: 12, r: 6 }, // 24
    { row: 'K', l: 6, c: 12, r: 6 }, // 24
    { row: 'L', l: 6, c: 12, r: 6 }, // 24
    { row: 'M', l: 6, c: 12, r: 6 }, // 24
    { row: 'N', l: 6, c: 12, r: 6 }, // 24
    { row: 'O', l: 6, c: 12, r: 6 }, // 24
    { row: 'P', l: 6, c: 12, r: 6 }, // 24
    { row: 'Q', l: 6, c: 12, r: 6 }, // 24
    { row: 'R', l: 6, c: 12, r: 6 }, // 24
    { row: 'S', l: 6, c: 12, r: 6 }, // 24
    { row: 'T', l: 6, c: 12, r: 6 }, // 24 -- rear stalls under raised Circle
    { row: 'U', l: 6, c: 12, r: 6 }, // 24
    { row: 'V', l: 6, c: 12, r: 6 }, // 24
    { row: 'W', l: 6, c: 10, r: 6 }, // 22 -- total = 538
  ];

  stallsLayout.forEach((spec, rowIndex) => {
    const baseZ = 2.3 + rowIndex * 0.88;
    const floorY = 0.095 * rowIndex + 0.0014 * rowIndex * rowIndex;
    const entries = makeMultiBlockRowPositions(
      [
        { block: 'L' as const, count: spec.l },
        { block: 'C' as const, count: spec.c },
        { block: 'R' as const, count: spec.r },
      ],
      0.54,
      1.0,
    );

    for (const e of entries) {
      const curveZ = -0.002 * e.x * e.x;
      const sectionLabel =
        e.block === 'L'
          ? 'Stalls Left'
          : e.block === 'C'
            ? 'Stalls Center'
            : 'Stalls Right';
      pushSeat({
        id: `ST-${spec.row}-${padSeatNumber(e.seatNum)}`,
        tierId: 'stalls',
        sectionId: `ST-${e.block}`,
        sectionLabel,
        row: spec.row,
        rowIndex,
        number: e.seatNum,
        label: `Stalls Row ${spec.row} Seat ${e.seatNum}`,
        pos: { x: e.x, y: floorY, z: baseZ + curveZ },
        isCenter: e.block === 'C',
      });
    }
  });

  // 2. CIRCLE (Rows A–E, 5 compact rear rows at authentic 0.96 m pitch = exact 135 seats)
  const circleBalcony = BALCONIES[0]!;
  const circleLayout: Array<{ row: string; l: number; c: number; r: number }> = [
    { row: 'A', l: 7, c: 15, r: 7 }, // 29
    { row: 'B', l: 7, c: 15, r: 7 }, // 29
    { row: 'C', l: 7, c: 14, r: 7 }, // 28
    { row: 'D', l: 6, c: 14, r: 6 }, // 26
    { row: 'E', l: 5, c: 13, r: 5 }, // 23 -- total = 135
  ];

  circleLayout.forEach((spec, rowIndex) => {
    const entries = makeMultiBlockRowPositions(
      [
        { block: 'L' as const, count: spec.l },
        { block: 'C' as const, count: spec.c },
        { block: 'R' as const, count: spec.r },
      ],
      0.54,
      0.95,
    );

    for (const e of entries) {
      const localFrontZ = balconyFrontZAtX(circleBalcony, e.x, HALF_W);
      const z = localFrontZ + 0.85 + rowIndex * 0.96 - 0.0014 * e.x * e.x;
      const floorY = computeBalconyDeckY(circleBalcony, z, e.x, HALF_W);
      const sectionLabel =
        e.block === 'L'
          ? 'Circle Left'
          : e.block === 'C'
            ? 'Circle Center'
            : 'Circle Right';
      pushSeat({
        id: `CR-${spec.row}-${padSeatNumber(e.seatNum)}`,
        tierId: 'circle',
        sectionId: `CR-${e.block}`,
        sectionLabel,
        row: spec.row,
        rowIndex,
        number: e.seatNum,
        label: `Circle Row ${spec.row} Seat ${e.seatNum}`,
        pos: { x: e.x, y: floorY, z },
        isCenter: e.block === 'C',
      });
    }
  });

  const countByTier = (tierId: VenueTierId): number =>
    seats.filter((s) => s.tierId === tierId).length;

  const tiers: readonly VenueTierMeta[] = [
    {
      id: 'stalls',
      name: 'Stalls',
      shortCode: 'ST',
      levelIndex: 0,
      description:
        'Intimate 23-row neo-classical shoebox floor (A–W) facing the oak concert stage and 2,012-pipe Klais organ.',
      seatCount: countByTier('stalls'),
    },
    {
      id: 'circle',
      name: 'Circle',
      shortCode: 'CR',
      levelIndex: 1,
      description:
        'Compact 5-row elevated rear heritage balcony (A–E) redesigned in 2014 for optimal acoustic volume and coffered-ceiling clarity.',
      seatCount: countByTier('circle'),
    },
  ];

  return {
    id: 'victoria-concert-hall',
    name: 'Victoria Concert Hall',
    city: 'Singapore',
    country: 'Singapore',
    enclosureType: 'enclosed-hall',
    architectureStyle: 'Neo-Classical Shoebox Concert Hall (1905 / 2014)',
    acousticsDesigner: 'Arup Acoustics & Kahle Acoustics (W Architects, 2014)',
    officialUrl:
      'https://artshousegroup.sg/victoria-theatre-and-victoria-concert-hall',
    architecture: ARCHITECTURE_PROFILE,
    surfaceMaterials: SURFACE_MATERIALS,
    capacity: {
      standard: seats.length,
      choir: 0,
      total: seats.length,
    },
    dimensions: DIMENSIONS,
    stage: STAGE,
    canopy: {
      defaultHeightM: 10.6,
      minHeightM: 8.5,
      maxHeightM: 12.2,
      panelCount: 18,
      widthM: 15.2,
      zMinM: -8.2,
      zMaxM: 1.8,
    },
    balconies: BALCONIES,
    tiers,
    acousticPresets: ACOUSTIC_PRESETS,
    defaultSeatId: 'ST-H-12',
    seats,
  };
}
