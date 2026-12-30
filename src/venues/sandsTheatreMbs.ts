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
  widthM: 36.0,
  minZM: -18.0,
  maxZM: 36.5,
  ceilingHeightM: 23.0,
  hallVolumeM3: 35500,
  reverbChamberVolumeM3: 0,
});

const STAGE_FOCUS: Vec3 = deepFreeze({ x: 0, y: 2.4, z: -6.0 });

const STAGE: StageSpec = deepFreeze({
  widthM: 20.0,
  depthM: 14.5,
  heightM: 1.1,
  frontEdgeZ: -1.5,
  focusPoint: STAGE_FOCUS,
  orchestraSources: [
    {
      id: 'sands-pit-l',
      label: 'Broadway Pit Strings Left',
      position: { x: -4.6, y: 1.75, z: -3.8 },
      direction: normalizeVec3({ x: 0.2, y: 0.24, z: 0.95 }),
      directivityExponent: 0.62,
      weight: 0.32,
      pan: -0.62,
    },
    {
      id: 'sands-stage-c',
      label: 'Center Stage Lead Performer',
      position: { x: 0.0, y: 2.4, z: -5.8 },
      direction: normalizeVec3({ x: 0.0, y: 0.16, z: 0.987 }),
      directivityExponent: 0.72,
      weight: 0.36,
      pan: 0.0,
    },
    {
      id: 'sands-pit-r',
      label: 'Broadway Pit Brass & Percussion Right',
      position: { x: 4.6, y: 1.75, z: -3.8 },
      direction: normalizeVec3({ x: -0.2, y: 0.24, z: 0.95 }),
      directivityExponent: 0.62,
      weight: 0.32,
      pan: 0.62,
    },
  ],
  soloSources: [
    {
      id: 'sands-solo-c',
      label: 'Downstage Vocalist / Soloist',
      position: { x: 0.0, y: 2.35, z: -4.4 },
      direction: normalizeVec3({ x: 0.0, y: 0.15, z: 0.989 }),
      directivityExponent: 0.55,
      weight: 1.0,
      pan: 0.0,
    },
  ],
  paSources: [
    {
      id: 'sands-pa-l',
      label: 'Touring Broadway Proscenium Array Left',
      position: { x: -9.8, y: 8.8, z: -1.1 },
      direction: normalizeVec3({ x: 0.12, y: -0.22, z: 0.968 }),
      directivityExponent: 1.85,
      weight: 0.5,
      pan: -0.85,
    },
    {
      id: 'sands-pa-r',
      label: 'Touring Broadway Proscenium Array Right',
      position: { x: 9.8, y: 8.8, z: -1.1 },
      direction: normalizeVec3({ x: -0.12, y: -0.22, z: 0.968 }),
      directivityExponent: 1.85,
      weight: 0.5,
      pan: 0.85,
    },
  ],
});

/** Dress Circle (with MBS flanking VIP Boxes) and rear-only upper Grand Circle. */
const BALCONIES: readonly BalconySpec[] = deepFreeze([
  {
    tierId: 'dress-circle',
    frontZ: 18.0,
    rearZ: 31.8,
    frontY: 5.8,
    rearY: 10.8,
    soffitFrontY: 5.35,
    soffitRearY: 8.8,
    hasSideGalleries: true,
    sideInnerX: 14.8,
    sideOuterX: 17.6,
    sideStartZ: 3.5,
    sideEndZ: 18.0,
    sideFrontY: 5.8,
    sideRearY: 6.4,
    sideSoffitY: 5.35,
  },
  {
    tierId: 'grand-circle',
    frontZ: 22.8,
    rearZ: 35.6,
    frontY: 12.8,
    rearY: 17.9,
    soffitFrontY: 12.3,
    soffitRearY: 15.9,
    hasSideGalleries: false,
    sideInnerX: 17.6,
    sideOuterX: 17.6,
    sideStartZ: 22.8,
    sideEndZ: 22.8,
    sideFrontY: 12.8,
    sideRearY: 12.8,
    sideSoffitY: 12.3,
  },
]);

const ARCHITECTURE_PROFILE: VenueArchitectureProfile = deepFreeze({
  wallTreatment: 'timber-louvres',
  stageShape: 'proscenium',
  rearStageFeature: 'proscenium-curtain',
  palette: {
    shellHex: '#111218',
    woodPrimaryHex: '#6d4c38',
    woodAccentHex: '#3c2a22',
    seatFabricHex: '#6c1934',
    metalRailHex: '#d6b26f',
    stageFloorHex: '#292226',
  },
});

/** 6-band octave absorption [125, 250, 500, 1k, 2k, 4k Hz] for Broadway touring musical theatre. */
const SURFACE_MATERIALS: VenueSurfaceMaterials = deepFreeze({
  stage: {
    absorption: [0.16, 0.14, 0.12, 0.12, 0.13, 0.15],
    scattering: 0.24,
  },
  walls: {
    absorption: [0.13, 0.14, 0.14, 0.15, 0.16, 0.17],
    scattering: 0.45,
  },
  ceiling: {
    absorption: [0.09, 0.1, 0.1, 0.11, 0.12, 0.14],
    scattering: 0.34,
  },
  floor: {
    absorption: [0.42, 0.52, 0.62, 0.66, 0.68, 0.66],
    scattering: 0.66,
  },
  balcony: {
    absorption: [0.12, 0.12, 0.13, 0.14, 0.15, 0.16],
    scattering: 0.34,
  },
  canopy: {
    absorption: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1],
    scattering: 0.18,
  },
  reverbChamber: {
    absorption: [0.08, 0.09, 0.1, 0.11, 0.12, 0.12],
    scattering: 0.45,
  },
  banner: {
    absorption: [0.3, 0.56, 0.82, 0.89, 0.9, 0.88],
    scattering: 0.72,
  },
});

const ACOUSTIC_PRESETS: readonly AcousticPreset[] = deepFreeze([
  {
    id: 'sands-broadway-musical',
    name: 'Broadway Touring Musical (PA)',
    description:
      'Touring Broadway proscenium line arrays with controlled wall damping (~1.2 s RT60) for crisp theatrical lyrics and orchestra pit punch.',
    canopyHeightM: null,
    chamberDoorOpenness: 0,
    bannerAbsorption: 0.58,
    roofOpenRatio: 0,
    soundSourceMode: 'pa-line-array',
    targetRt60Sec: 1.22,
  },
  {
    id: 'sands-orchestral-live',
    name: 'Live Orchestra & Film in Concert',
    description:
      'Retracted banners for warmer hall bloom across Stalls, Dress Circle VIP Boxes, and Grand Circle.',
    canopyHeightM: null,
    chamberDoorOpenness: 0,
    bannerAbsorption: 0.2,
    roofOpenRatio: 0,
    soundSourceMode: 'orchestra',
    targetRt60Sec: 1.48,
  },
  {
    id: 'sands-intimate-showcase',
    name: 'Solo Showcase & Cabaret',
    description:
      'Heavily damped Broadway room profile focused on immediate vocal clarity and close presence.',
    canopyHeightM: null,
    chamberDoorOpenness: 0,
    bannerAbsorption: 0.74,
    roofOpenRatio: 0,
    soundSourceMode: 'solo',
    targetRt60Sec: 1.1,
  },
]);

function buildSightline(
  tierId: VenueTierId,
  isSideBox: boolean,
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

  const upperBalconies =
    tierId === 'stalls'
      ? BALCONIES
      : tierId === 'dress-circle'
        ? [BALCONIES[1]!]
        : [];

  const { underOverhang, clearanceM } = checkOverhangAgainstBalconies(
    upperBalconies,
    pos,
    eye.y,
    DIMENSIONS.widthM / 2,
  );

  let quality: SightlineQuality;
  let note: string;

  if (isSideBox) {
    quality = 'side-angle';
    note =
      'Private Dress Circle VIP Box flanking the auditorium with unobstructed angled view of stage and orchestra pit.';
  } else if (underOverhang) {
    quality = 'under-balcony';
    note = `Under balcony overhang (${clearanceM?.toFixed(2)} m above eye height); crisp amplified presence with reduced upper-ceiling bloom.`;
  } else if (tierId === 'grand-circle') {
    quality = 'elevated';
    note =
      'Elevated Grand Circle bird’s-eye perspective framing full-stage Broadway choreography and scenic design.';
  } else if (tierId === 'dress-circle') {
    quality = 'elevated';
    note =
      'Prime elevated Dress Circle sightline looking cleanly across the entire proscenium stage.';
  } else {
    quality = 'unobstructed';
    note =
      'Direct unobstructed Broadway Stalls sightline to performers and orchestra pit.';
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
  isSideBox: boolean,
  underOverhang: boolean,
): PriceCategory {
  if (tierId === 'stalls') {
    if (rowIndex >= 2 && rowIndex <= 13 && isCenter) return 'CAT1';
    if (!underOverhang) return 'CAT2';
    return isCenter ? 'CAT3' : 'CAT4';
  }
  if (tierId === 'dress-circle') {
    if (isSideBox) return 'CAT1';
    if (rowIndex <= 4 && isCenter) return 'CAT1';
    if (!underOverhang) return 'CAT2';
    return 'CAT3';
  }
  if (rowIndex <= 4 && isCenter) return 'CAT3';
  if (rowIndex <= 8) return 'CAT4';
  return 'CAT5';
}

function classifyAcousticZone(
  tierId: VenueTierId,
  rowIndex: number,
  isSideBox: boolean,
  underOverhang: boolean,
): AcousticZone {
  if (tierId === 'stalls') {
    if (underOverhang) return 'stalls-under-dress-circle';
    return rowIndex < 8 ? 'stalls-vip' : 'stalls-mid';
  }
  if (tierId === 'dress-circle') {
    if (isSideBox) return 'dress-circle-vip-box';
    return underOverhang ? 'dress-circle-under-grand' : 'dress-circle-front';
  }
  return 'grand-circle-upper';
}

/**
 * Sands Theatre at Marina Bay Sands, Singapore (exact Broadway touring capacity:
 * 983 Stalls + 562 Dress Circle + 610 Grand Circle = 2,155 seats).
 */
export function createSandsTheatreMbs(): VenueDefinition {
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
    isSideBox: boolean;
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
      params.isSideBox,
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
        params.isSideBox,
        sightline.underOverhang,
      ),
      acousticZone: classifyAcousticZone(
        params.tierId,
        params.rowIndex,
        params.isSideBox,
        sightline.underOverhang,
      ),
    });
  };

  // 1. STALLS (Rows A–Y, 25 rows, exact 983 seats)
  const stallsLayout: Array<{ row: string; l: number; c: number; r: number }> = [
    { row: 'A', l: 8, c: 16, r: 8 },
    { row: 'B', l: 8, c: 16, r: 8 },
    { row: 'C', l: 10, c: 18, r: 10 },
    { row: 'D', l: 10, c: 18, r: 10 },
    { row: 'E', l: 10, c: 18, r: 10 },
    { row: 'F', l: 11, c: 20, r: 11 },
    { row: 'G', l: 11, c: 20, r: 11 },
    { row: 'H', l: 11, c: 20, r: 11 },
    { row: 'I', l: 11, c: 20, r: 11 },
    { row: 'J', l: 11, c: 20, r: 11 },
    { row: 'K', l: 11, c: 20, r: 11 },
    { row: 'L', l: 11, c: 20, r: 11 },
    { row: 'M', l: 11, c: 20, r: 11 },
    { row: 'N', l: 11, c: 20, r: 11 },
    { row: 'O', l: 11, c: 20, r: 11 },
    { row: 'P', l: 11, c: 20, r: 11 },
    { row: 'Q', l: 11, c: 20, r: 11 },
    { row: 'R', l: 11, c: 20, r: 11 },
    { row: 'S', l: 11, c: 20, r: 11 },
    { row: 'T', l: 10, c: 18, r: 10 },
    { row: 'U', l: 10, c: 18, r: 10 },
    { row: 'V', l: 10, c: 18, r: 10 },
    { row: 'W', l: 10, c: 18, r: 10 },
    { row: 'X', l: 9, c: 16, r: 9 },
    { row: 'Y', l: 8, c: 15, r: 8 },
  ];

  stallsLayout.forEach((spec, rowIndex) => {
    const baseZ = 2.6 + rowIndex * 0.96;
    const floorY = 0.09 * rowIndex + 0.0024 * rowIndex * rowIndex;
    const entries = makeMultiBlockRowPositions(
      [
        { block: 'L' as const, count: spec.l },
        { block: 'C' as const, count: spec.c },
        { block: 'R' as const, count: spec.r },
      ],
      0.54,
      1.1,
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
        isSideBox: false,
      });
    }
  });

  // 2. DRESS CIRCLE (502 rear + 60 side VIP Boxes = exact 562 seats)
  const dcBalcony = BALCONIES[0]!;
  const dcLayout: Array<{ row: string; l: number; c: number; r: number }> = [
    { row: 'A', l: 11, c: 22, r: 11 },
    { row: 'B', l: 11, c: 22, r: 11 },
    { row: 'C', l: 11, c: 22, r: 11 },
    { row: 'D', l: 11, c: 22, r: 11 },
    { row: 'E', l: 11, c: 22, r: 11 },
    { row: 'F', l: 11, c: 22, r: 11 },
    { row: 'G', l: 11, c: 22, r: 11 },
    { row: 'H', l: 11, c: 22, r: 11 },
    { row: 'I', l: 11, c: 22, r: 11 },
    { row: 'J', l: 9, c: 18, r: 9 },
    { row: 'K', l: 9, c: 18, r: 9 },
    { row: 'L', l: 8, c: 18, r: 8 },
  ];

  dcLayout.forEach((spec, rowIndex) => {
    const baseZ = 19.0 + rowIndex * 1.05;
    const entries = makeMultiBlockRowPositions(
      [
        { block: 'L' as const, count: spec.l },
        { block: 'C' as const, count: spec.c },
        { block: 'R' as const, count: spec.r },
      ],
      0.54,
      1.05,
    );

    for (const e of entries) {
      const z = baseZ - 0.0018 * e.x * e.x;
      const floorY = computeBalconyDeckY(dcBalcony, z);
      pushSeat({
        id: `DC-C-${spec.row}-${padSeatNumber(e.seatNum)}`,
        tierId: 'dress-circle',
        sectionId: 'DC-C',
        sectionLabel: 'Dress Circle Center',
        row: spec.row,
        rowIndex,
        number: e.seatNum,
        label: `Dress Circle Row ${spec.row} Seat ${e.seatNum}`,
        pos: { x: e.x, y: floorY, z },
        isCenter: e.block === 'C',
        isSideBox: false,
      });
    }
  });

  // Dress Circle Left & Right VIP Boxes (30 each side = 60 seats)
  for (const sc of [
    { side: 'L' as const, sign: -1 as const, label: 'Dress Circle Left Boxes' },
    { side: 'R' as const, sign: 1 as const, label: 'Dress Circle Right Boxes' },
  ]) {
    const boxRows = [
      { row: 'A', rowIndex: 0, count: 16, x: sc.sign * 15.4, y: dcBalcony.sideFrontY, z0: 4.4, z1: 16.8 },
      { row: 'B', rowIndex: 1, count: 14, x: sc.sign * 16.5, y: dcBalcony.sideRearY, z0: 5.0, z1: 16.2 },
    ];
    for (const r of boxRows) {
      const stepZ = (r.z1 - r.z0) / (r.count - 1);
      for (let i = 0; i < r.count; i += 1) {
        const seatNum = i + 1;
        pushSeat({
          id: `DC-${sc.side}-${r.row}-${padSeatNumber(seatNum)}`,
          tierId: 'dress-circle',
          sectionId: `DC-${sc.side}`,
          sectionLabel: sc.label,
          row: r.row,
          rowIndex: r.rowIndex,
          number: seatNum,
          label: `${sc.label} Row ${r.row} Seat ${seatNum}`,
          pos: { x: r.x, y: r.y, z: r.z0 + i * stepZ },
          isCenter: false,
          isSideBox: true,
        });
      }
    }
  }

  // 3. GRAND CIRCLE (Rows A–M, 13 rear rows, exact 610 seats)
  const gcBalcony = BALCONIES[1]!;
  const gcLayout: Array<{ row: string; l: number; c: number; r: number }> = [
    { row: 'A', l: 13, c: 24, r: 13 },
    { row: 'B', l: 13, c: 24, r: 13 },
    { row: 'C', l: 13, c: 24, r: 13 },
    { row: 'D', l: 13, c: 24, r: 13 },
    { row: 'E', l: 13, c: 24, r: 13 },
    { row: 'F', l: 13, c: 24, r: 13 },
    { row: 'G', l: 13, c: 24, r: 13 },
    { row: 'H', l: 12, c: 22, r: 12 },
    { row: 'I', l: 12, c: 22, r: 12 },
    { row: 'J', l: 12, c: 22, r: 12 },
    { row: 'K', l: 11, c: 20, r: 11 },
    { row: 'L', l: 11, c: 20, r: 11 },
    { row: 'M', l: 10, c: 18, r: 10 },
  ];

  gcLayout.forEach((spec, rowIndex) => {
    const baseZ = 23.7 + rowIndex * 0.92;
    const entries = makeMultiBlockRowPositions(
      [
        { block: 'L' as const, count: spec.l },
        { block: 'C' as const, count: spec.c },
        { block: 'R' as const, count: spec.r },
      ],
      0.54,
      1.1,
    );

    for (const e of entries) {
      const z = baseZ - 0.0018 * e.x * e.x;
      const floorY = computeBalconyDeckY(gcBalcony, z);
      const sectionLabel =
        e.block === 'L'
          ? 'Grand Circle Left'
          : e.block === 'C'
            ? 'Grand Circle Center'
            : 'Grand Circle Right';
      pushSeat({
        id: `GC-${spec.row}-${padSeatNumber(e.seatNum)}`,
        tierId: 'grand-circle',
        sectionId: `GC-${e.block}`,
        sectionLabel,
        row: spec.row,
        rowIndex,
        number: e.seatNum,
        label: `Grand Circle Row ${spec.row} Seat ${e.seatNum}`,
        pos: { x: e.x, y: floorY, z },
        isCenter: e.block === 'C',
        isSideBox: false,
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
        'Main Broadway ground-floor stalls extending from the orchestra pit back beneath the Dress Circle.',
      seatCount: countByTier('stalls'),
    },
    {
      id: 'dress-circle',
      name: 'Dress Circle',
      shortCode: 'DC',
      levelIndex: 1,
      description:
        'Prime first elevated Broadway tier with flanking private VIP Boxes and commanding stage framing.',
      seatCount: countByTier('dress-circle'),
    },
    {
      id: 'grand-circle',
      name: 'Grand Circle',
      shortCode: 'GC',
      levelIndex: 2,
      description:
        'Upper sweeping balcony tier delivering panoramic views over touring Broadway sets and choreography.',
      seatCount: countByTier('grand-circle'),
    },
  ];

  return {
    id: 'sands-theatre-mbs',
    name: 'Sands Theatre at Marina Bay Sands',
    city: 'Singapore',
    country: 'Singapore',
    enclosureType: 'enclosed-hall',
    architectureStyle: 'Broadway / West End 3-Tier Proscenium Theatre',
    acousticsDesigner: 'Moshe Safdie & Arup Acoustics (2010)',
    officialUrl: 'https://www.marinabaysands.com/entertainment/sands-theatre.html',
    architecture: ARCHITECTURE_PROFILE,
    surfaceMaterials: SURFACE_MATERIALS,
    capacity: {
      standard: seats.length,
      choir: 0,
      total: seats.length,
    },
    dimensions: DIMENSIONS,
    stage: STAGE,
    canopy: null,
    balconies: BALCONIES,
    tiers,
    acousticPresets: ACOUSTIC_PRESETS,
    defaultSeatId: 'ST-K-21',
    seats,
  };
}
