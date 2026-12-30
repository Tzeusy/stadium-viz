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
  widthM: 25.0,
  minZM: -14.0,
  maxZM: 29.0,
  ceilingHeightM: 17.5,
  hallVolumeM3: 15800,
  reverbChamberVolumeM3: 0,
});

const STAGE_FOCUS: Vec3 = deepFreeze({ x: 0, y: 2.2, z: -5.0 });

const STAGE: StageSpec = deepFreeze({
  widthM: 15.6,
  depthM: 11.5,
  heightM: 1.05,
  frontEdgeZ: -1.0,
  focusPoint: STAGE_FOCUS,
  orchestraSources: [
    {
      id: 'cap-ens-l',
      label: 'Acoustic Band / Jazz Ensemble Left',
      position: { x: -3.8, y: 1.9, z: -3.8 },
      direction: normalizeVec3({ x: 0.2, y: 0.18, z: 0.96 }),
      directivityExponent: 0.62,
      weight: 0.33,
      pan: -0.6,
    },
    {
      id: 'cap-ens-c',
      label: 'Center Stage Lead Performer',
      position: { x: 0.0, y: 2.2, z: -5.0 },
      direction: normalizeVec3({ x: 0.0, y: 0.16, z: 0.987 }),
      directivityExponent: 0.7,
      weight: 0.34,
      pan: 0.0,
    },
    {
      id: 'cap-ens-r',
      label: 'Acoustic Band / Brass Right',
      position: { x: 3.8, y: 1.9, z: -3.8 },
      direction: normalizeVec3({ x: -0.2, y: 0.18, z: 0.96 }),
      directivityExponent: 0.62,
      weight: 0.33,
      pan: 0.6,
    },
  ],
  soloSources: [
    {
      id: 'cap-solo-c',
      label: 'Center Stage Vocalist / Pianist',
      position: { x: 0.0, y: 2.1, z: -3.8 },
      direction: normalizeVec3({ x: 0.0, y: 0.15, z: 0.989 }),
      directivityExponent: 0.55,
      weight: 1.0,
      pan: 0.0,
    },
  ],
  paSources: [
    {
      id: 'cap-pa-l',
      label: 'Art Deco Proscenium Line Array Left',
      position: { x: -7.6, y: 7.4, z: -0.6 },
      direction: normalizeVec3({ x: 0.1, y: -0.22, z: 0.97 }),
      directivityExponent: 1.8,
      weight: 0.5,
      pan: -0.84,
    },
    {
      id: 'cap-pa-r',
      label: 'Art Deco Proscenium Line Array Right',
      position: { x: 7.6, y: 7.4, z: -0.6 },
      direction: normalizeVec3({ x: -0.1, y: -0.22, z: 0.97 }),
      directivityExponent: 1.8,
      weight: 0.5,
      pan: 0.84,
    },
  ],
});

/** Single grand rear Art Deco Dress Circle balcony hovering over rear rotational stalls. */
const BALCONIES: readonly BalconySpec[] = deepFreeze([
  {
    tierId: 'circle',
    frontZ: 16.0,
    rearZ: 27.6,
    frontY: 5.5,
    rearY: 9.8,
    soffitFrontY: 5.05,
    soffitRearY: 7.9,
    hasSideGalleries: false,
    sideInnerX: 12.1,
    sideOuterX: 12.1,
    sideStartZ: 16.0,
    sideEndZ: 16.0,
    sideFrontY: 5.5,
    sideRearY: 5.5,
    sideSoffitY: 5.05,
  },
]);

const ARCHITECTURE_PROFILE: VenueArchitectureProfile = deepFreeze({
  wallTreatment: 'art-deco-fluted',
  stageShape: 'proscenium',
  rearStageFeature: 'proscenium-curtain',
  palette: {
    shellHex: '#171316',
    woodPrimaryHex: '#c8a66e',
    woodAccentHex: '#5c3322',
    seatFabricHex: '#821c2a',
    metalRailHex: '#e0b862',
    stageFloorHex: '#322620',
  },
});

/** 6-band octave absorption [125, 250, 500, 1k, 2k, 4k Hz] for hybrid cinema-palace & live theatre. */
const SURFACE_MATERIALS: VenueSurfaceMaterials = deepFreeze({
  stage: {
    absorption: [0.18, 0.16, 0.15, 0.15, 0.16, 0.18],
    scattering: 0.24,
  },
  walls: {
    absorption: [0.12, 0.13, 0.13, 0.14, 0.15, 0.16],
    scattering: 0.46,
  },
  ceiling: {
    absorption: [0.09, 0.1, 0.1, 0.11, 0.12, 0.14],
    scattering: 0.38,
  },
  floor: {
    absorption: [0.4, 0.5, 0.58, 0.62, 0.64, 0.62],
    scattering: 0.66,
  },
  balcony: {
    absorption: [0.13, 0.13, 0.14, 0.15, 0.16, 0.18],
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
    absorption: [0.3, 0.58, 0.84, 0.9, 0.9, 0.88],
    scattering: 0.72,
  },
});

const ACOUSTIC_PRESETS: readonly AcousticPreset[] = deepFreeze([
  {
    id: 'capitol-live-pa',
    name: 'Live Concert & Showcase (PA)',
    description:
      'Balanced proscenium line-array reinforcement with Art Deco dome diffusion (~1.15 s RT60) for live gigs and musicals.',
    canopyHeightM: null,
    chamberDoorOpenness: 0,
    bannerAbsorption: 0.48,
    roofOpenRatio: 0,
    soundSourceMode: 'pa-line-array',
    targetRt60Sec: 1.15,
  },
  {
    id: 'capitol-cinema-gala',
    name: 'Heritage Film & Theatrical Gala',
    description:
      'Tight cinema-palace damping (~1.0 s RT60) for crystal-clear dialogue, gala screenings, and spoken presentations.',
    canopyHeightM: null,
    chamberDoorOpenness: 0,
    bannerAbsorption: 0.72,
    roofOpenRatio: 0,
    soundSourceMode: 'pa-line-array',
    targetRt60Sec: 1.02,
  },
  {
    id: 'capitol-acoustic-jazz',
    name: 'Acoustic Jazz & Chamber',
    description:
      'Retracted drapery letting the restored 1930s Art Deco dome lend gentle warmth to acoustic jazz and chamber sets.',
    canopyHeightM: null,
    chamberDoorOpenness: 0,
    bannerAbsorption: 0.16,
    roofOpenRatio: 0,
    soundSourceMode: 'orchestra',
    targetRt60Sec: 1.35,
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
      ? checkOverhangAgainstBalconies(
          BALCONIES,
          pos,
          eye.y,
          DIMENSIONS.widthM / 2,
        )
      : { underOverhang: false, clearanceM: null };

  let quality: SightlineQuality;
  let note: string;

  if (underOverhang) {
    quality = 'under-balcony';
    note = `Under Art Deco Circle overhang (${clearanceM?.toFixed(2)} m above eye height); shallow overhang preserves tight direct sound and proscenium framing.`;
  } else if (tierId === 'circle') {
    quality = 'elevated';
    note =
      'Elevated 1930s Art Deco Dress Circle beneath the gilded dome medallion with panoramic proscenium sightline.';
  } else {
    quality = 'unobstructed';
    note =
      'Direct unobstructed rotational-floor Stalls sightline framing the heritage Art Deco proscenium arch.';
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
    if (rowIndex >= 2 && rowIndex <= 12 && isCenter) return 'CAT1';
    return 'CAT2';
  }
  if (rowIndex <= 2 && isCenter) return 'CAT1';
  if (rowIndex <= 5) return 'CAT2';
  if (rowIndex <= 8) return 'CAT3';
  return 'CAT4';
}

function classifyAcousticZone(
  tierId: VenueTierId,
  rowIndex: number,
  underOverhang: boolean,
): AcousticZone {
  if (tierId === 'stalls') {
    if (underOverhang) return 'stalls-under-circle';
    return rowIndex < 6 ? 'stalls-front' : 'stalls-mid';
  }
  return 'circle-dress-balcony';
}

/**
 * Capitol Theatre, Singapore (exact published full-theatre configuration:
 * 625 Stalls + 352 Circle = 977 seats).
 */
export function createCapitolTheatre(): VenueDefinition {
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

  // 1. STALLS (Rows A–T, 20 rows, exact 625 seats)
  const stallsLayout: Array<{ row: string; l: number; c: number; r: number }> = [
    { row: 'A', l: 7, c: 14, r: 7 },
    { row: 'B', l: 7, c: 14, r: 7 },
    { row: 'C', l: 8, c: 16, r: 8 },
    { row: 'D', l: 8, c: 16, r: 8 },
    { row: 'E', l: 8, c: 16, r: 8 },
    { row: 'F', l: 8, c: 16, r: 8 },
    { row: 'G', l: 8, c: 16, r: 8 },
    { row: 'H', l: 8, c: 16, r: 8 },
    { row: 'I', l: 8, c: 16, r: 8 },
    { row: 'J', l: 8, c: 16, r: 8 },
    { row: 'K', l: 8, c: 16, r: 8 },
    { row: 'L', l: 8, c: 16, r: 8 },
    { row: 'M', l: 8, c: 16, r: 8 },
    { row: 'N', l: 8, c: 16, r: 8 },
    { row: 'O', l: 8, c: 16, r: 8 },
    { row: 'P', l: 8, c: 16, r: 8 },
    { row: 'Q', l: 8, c: 16, r: 8 },
    { row: 'R', l: 8, c: 16, r: 8 },
    { row: 'S', l: 7, c: 15, r: 7 },
    { row: 'T', l: 7, c: 14, r: 7 },
  ];

  stallsLayout.forEach((spec, rowIndex) => {
    const baseZ = 2.4 + rowIndex * 0.94;
    const floorY = 0.065 * rowIndex + 0.0025 * rowIndex * rowIndex;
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

  // 2. CIRCLE (Rows A–K, 11 rear rows, exact 352 seats)
  const circleBalcony = BALCONIES[0]!;
  const circleLayout: Array<{ row: string; l: number; c: number; r: number }> = [
    { row: 'A', l: 9, c: 16, r: 9 },
    { row: 'B', l: 9, c: 16, r: 9 },
    { row: 'C', l: 9, c: 16, r: 9 },
    { row: 'D', l: 9, c: 16, r: 9 },
    { row: 'E', l: 9, c: 16, r: 9 },
    { row: 'F', l: 8, c: 16, r: 8 },
    { row: 'G', l: 8, c: 16, r: 8 },
    { row: 'H', l: 8, c: 16, r: 8 },
    { row: 'I', l: 8, c: 16, r: 8 },
    { row: 'J', l: 7, c: 14, r: 7 },
    { row: 'K', l: 6, c: 14, r: 6 },
  ];

  circleLayout.forEach((spec, rowIndex) => {
    const baseZ = 16.9 + rowIndex * 0.96;
    const entries = makeMultiBlockRowPositions(
      [
        { block: 'L' as const, count: spec.l },
        { block: 'C' as const, count: spec.c },
        { block: 'R' as const, count: spec.r },
      ],
      0.55,
      1.05,
    );

    for (const e of entries) {
      const z = baseZ - 0.0016 * e.x * e.x;
      const floorY = computeBalconyDeckY(circleBalcony, z);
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
        'Main rotational-floor auditorium stalls facing the restored 1930s Art Deco proscenium.',
      seatCount: countByTier('stalls'),
    },
    {
      id: 'circle',
      name: 'Circle',
      shortCode: 'CR',
      levelIndex: 1,
      description:
        'Single grand Art Deco Dress Circle balcony positioned beneath the gilded ceiling dome.',
      seatCount: countByTier('circle'),
    },
  ];

  return {
    id: 'capitol-theatre',
    name: 'Capitol Theatre',
    city: 'Singapore',
    country: 'Singapore',
    enclosureType: 'enclosed-hall',
    architectureStyle: '1930s Art Deco Proscenium & Domed Heritage Theatre',
    acousticsDesigner: 'Keys & Dowdeswell (1930) / Shimizu & Arup Restoration (2015)',
    officialUrl: 'https://capitolsingapore.com/capitol-theatre/',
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
    defaultSeatId: 'ST-I-16',
    seats,
  };
}
