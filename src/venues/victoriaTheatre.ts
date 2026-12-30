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
  widthM: 20.0,
  minZM: -12.5,
  maxZM: 23.0,
  ceilingHeightM: 14.5,
  hallVolumeM3: 9000,
  reverbChamberVolumeM3: 0,
});

const STAGE_FOCUS: Vec3 = deepFreeze({ x: 0, y: 2.1, z: -4.2 });

const STAGE: StageSpec = deepFreeze({
  widthM: 12.6,
  depthM: 10.5,
  heightM: 0.95,
  frontEdgeZ: -0.5,
  focusPoint: STAGE_FOCUS,
  orchestraSources: [
    {
      id: 'vt-ens-l',
      label: 'Chamber Pit Ensemble Left',
      position: { x: -3.2, y: 1.7, z: -3.0 },
      direction: normalizeVec3({ x: 0.2, y: 0.2, z: 0.96 }),
      directivityExponent: 0.6,
      weight: 0.32,
      pan: -0.6,
    },
    {
      id: 'vt-stage-c',
      label: 'Center Stage Drama / Vocalist',
      position: { x: 0.0, y: 2.15, z: -4.2 },
      direction: normalizeVec3({ x: 0.0, y: 0.14, z: 0.99 }),
      directivityExponent: 0.68,
      weight: 0.36,
      pan: 0.0,
    },
    {
      id: 'vt-ens-r',
      label: 'Chamber Pit Ensemble Right',
      position: { x: 3.2, y: 1.7, z: -3.0 },
      direction: normalizeVec3({ x: -0.2, y: 0.2, z: 0.96 }),
      directivityExponent: 0.6,
      weight: 0.32,
      pan: 0.6,
    },
  ],
  soloSources: [
    {
      id: 'vt-actor-c',
      label: 'Downstage Dramatic Actor',
      position: { x: 0.0, y: 2.1, z: -3.0 },
      direction: normalizeVec3({ x: 0.0, y: 0.12, z: 0.993 }),
      directivityExponent: 0.55,
      weight: 1.0,
      pan: 0.0,
    },
  ],
  paSources: [
    {
      id: 'vt-pa-l',
      label: 'Proscenium Point-Source Array Left',
      position: { x: -6.2, y: 6.4, z: -0.2 },
      direction: normalizeVec3({ x: 0.1, y: -0.22, z: 0.97 }),
      directivityExponent: 1.7,
      weight: 0.5,
      pan: -0.82,
    },
    {
      id: 'vt-pa-r',
      label: 'Proscenium Point-Source Array Right',
      position: { x: 6.2, y: 6.4, z: -0.2 },
      direction: normalizeVec3({ x: -0.1, y: -0.22, z: 0.97 }),
      directivityExponent: 1.7,
      weight: 0.5,
      pan: 0.82,
    },
  ],
});

/** Intimate horseshoe Circle hugging the compact heritage Stalls. */
const BALCONIES: readonly BalconySpec[] = deepFreeze([
  {
    tierId: 'circle',
    frontZ: 12.8,
    rearZ: 21.8,
    frontY: 4.8,
    rearY: 8.0,
    soffitFrontY: 4.35,
    soffitRearY: 6.5,
    hasSideGalleries: true,
    sideInnerX: 7.4,
    sideOuterX: 9.6,
    sideStartZ: 3.2,
    sideEndZ: 12.8,
    sideFrontY: 4.8,
    sideRearY: 5.35,
    sideSoffitY: 4.35,
  },
]);

const ARCHITECTURE_PROFILE: VenueArchitectureProfile = deepFreeze({
  wallTreatment: 'neoclassical-plaster',
  stageShape: 'proscenium',
  rearStageFeature: 'proscenium-curtain',
  palette: {
    shellHex: '#1e1917',
    woodPrimaryHex: '#cbb99d',
    woodAccentHex: '#6b4428',
    seatFabricHex: '#78242e',
    metalRailHex: '#cba25a',
    stageFloorHex: '#3d2e24',
  },
});

/** 6-band octave absorption [125, 250, 500, 1k, 2k, 4k Hz] for intimate speech-tuned heritage drama theatre. */
const SURFACE_MATERIALS: VenueSurfaceMaterials = deepFreeze({
  stage: {
    absorption: [0.18, 0.16, 0.15, 0.14, 0.15, 0.17],
    scattering: 0.25,
  },
  walls: {
    absorption: [0.11, 0.11, 0.11, 0.12, 0.13, 0.14],
    scattering: 0.48,
  },
  ceiling: {
    absorption: [0.08, 0.08, 0.09, 0.1, 0.11, 0.12],
    scattering: 0.35,
  },
  floor: {
    absorption: [0.38, 0.48, 0.56, 0.6, 0.62, 0.6],
    scattering: 0.66,
  },
  balcony: {
    absorption: [0.13, 0.13, 0.14, 0.15, 0.16, 0.18],
    scattering: 0.36,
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
    absorption: [0.3, 0.56, 0.82, 0.9, 0.9, 0.88],
    scattering: 0.72,
  },
});

const ACOUSTIC_PRESETS: readonly AcousticPreset[] = deepFreeze([
  {
    id: 'vt-spoken-drama',
    name: 'Spoken Drama & Play',
    description:
      'Tight, intimate speech-intelligibility tuning (~1.0 s RT60) for unamplified dramatic theatre and monologues.',
    canopyHeightM: null,
    chamberDoorOpenness: 0,
    bannerAbsorption: 0.62,
    roofOpenRatio: 0,
    soundSourceMode: 'solo',
    targetRt60Sec: 1.02,
  },
  {
    id: 'vt-dance-musical',
    name: 'Chamber Musical & Dance (PA)',
    description:
      'Proscenium point-source reinforcement balanced with heritage timber/cast-iron wall diffusion.',
    canopyHeightM: null,
    chamberDoorOpenness: 0,
    bannerAbsorption: 0.42,
    roofOpenRatio: 0,
    soundSourceMode: 'pa-line-array',
    targetRt60Sec: 1.18,
  },
  {
    id: 'vt-chamber-ensemble',
    name: 'Intimate Acoustic Ensemble',
    description:
      'Retracted banners allowing warm natural room support for small-scale opera and chamber theatre.',
    canopyHeightM: null,
    chamberDoorOpenness: 0,
    bannerAbsorption: 0.15,
    roofOpenRatio: 0,
    soundSourceMode: 'orchestra',
    targetRt60Sec: 1.34,
  },
]);

function buildSightline(
  tierId: VenueTierId,
  isSideWing: boolean,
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

  if (isSideWing) {
    quality = 'side-angle';
    note =
      'Intimate horseshoe Circle side wing hugging close to the historic proscenium stage.';
  } else if (underOverhang) {
    quality = 'under-balcony';
    note = `Under heritage Circle balcony (${clearanceM?.toFixed(2)} m above eye height); crisp spoken-word clarity with close stage sightline.`;
  } else if (tierId === 'circle') {
    quality = 'elevated';
    note =
      'Elevated neo-classical horseshoe Circle vantage with commanding view over stage blocking and dance.';
  } else {
    quality = 'unobstructed';
    note =
      'Close-up unobstructed Stalls sightline inside Singapore’s oldest heritage theatre.';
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
  isSideWing: boolean,
  underOverhang: boolean,
): PriceCategory {
  if (tierId === 'stalls') {
    if (underOverhang) return isCenter ? 'CAT3' : 'CAT4';
    if (rowIndex >= 2 && rowIndex <= 9 && isCenter) return 'CAT1';
    return 'CAT2';
  }
  if (!isSideWing && rowIndex <= 2 && isCenter) return 'CAT1';
  if (!isSideWing && rowIndex <= 4) return 'CAT2';
  return isSideWing ? 'CAT3' : 'CAT4';
}

function classifyAcousticZone(
  tierId: VenueTierId,
  rowIndex: number,
  isSideWing: boolean,
  underOverhang: boolean,
): AcousticZone {
  if (tierId === 'stalls') {
    if (underOverhang) return 'stalls-under-circle';
    return rowIndex < 5 ? 'stalls-front' : 'stalls-mid';
  }
  return isSideWing ? 'circle-horseshoe-wing' : 'circle-center';
}

/**
 * Victoria Theatre, Singapore (exact published standard capacity:
 * 380 Stalls + 234 Circle = 614 seats).
 */
export function createVictoriaTheatre(): VenueDefinition {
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
    isSideWing: boolean;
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
      params.isSideWing,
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
        params.isSideWing,
        sightline.underOverhang,
      ),
      acousticZone: classifyAcousticZone(
        params.tierId,
        params.rowIndex,
        params.isSideWing,
        sightline.underOverhang,
      ),
    });
  };

  // 1. STALLS (Rows A–P, 16 rows, exact 380 seats)
  const stallsLayout: Array<{ row: string; l: number; c: number; r: number }> = [
    { row: 'A', l: 5, c: 12, r: 5 },
    { row: 'B', l: 5, c: 12, r: 5 },
    { row: 'C', l: 6, c: 12, r: 6 },
    { row: 'D', l: 6, c: 12, r: 6 },
    { row: 'E', l: 6, c: 12, r: 6 },
    { row: 'F', l: 6, c: 12, r: 6 },
    { row: 'G', l: 6, c: 12, r: 6 },
    { row: 'H', l: 6, c: 12, r: 6 },
    { row: 'I', l: 6, c: 12, r: 6 },
    { row: 'J', l: 6, c: 12, r: 6 },
    { row: 'K', l: 6, c: 12, r: 6 },
    { row: 'L', l: 6, c: 12, r: 6 },
    { row: 'M', l: 6, c: 12, r: 6 },
    { row: 'N', l: 6, c: 12, r: 6 },
    { row: 'O', l: 6, c: 12, r: 6 },
    { row: 'P', l: 6, c: 12, r: 6 },
  ];

  stallsLayout.forEach((spec, rowIndex) => {
    const baseZ = 2.0 + rowIndex * 0.92;
    const floorY = 0.07 * rowIndex + 0.003 * rowIndex * rowIndex;
    const entries = makeMultiBlockRowPositions(
      [
        { block: 'L' as const, count: spec.l },
        { block: 'C' as const, count: spec.c },
        { block: 'R' as const, count: spec.r },
      ],
      0.53,
      0.95,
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
        isSideWing: false,
      });
    }
  });

  // 2. CIRCLE (194 rear + 40 side horseshoe wings = exact 234 seats)
  const circleBalcony = BALCONIES[0]!;
  const circleRearLayout: Array<{ row: string; l: number; c: number; r: number }> = [
    { row: 'A', l: 6, c: 13, r: 6 },
    { row: 'B', l: 6, c: 13, r: 6 },
    { row: 'C', l: 6, c: 13, r: 6 },
    { row: 'D', l: 6, c: 13, r: 6 },
    { row: 'E', l: 6, c: 13, r: 6 },
    { row: 'F', l: 6, c: 13, r: 6 },
    { row: 'G', l: 6, c: 11, r: 6 },
    { row: 'H', l: 5, c: 11, r: 5 },
  ];

  circleRearLayout.forEach((spec, rowIndex) => {
    const baseZ = 13.6 + rowIndex * 1.04;
    const entries = makeMultiBlockRowPositions(
      [
        { block: 'L' as const, count: spec.l },
        { block: 'C' as const, count: spec.c },
        { block: 'R' as const, count: spec.r },
      ],
      0.52,
      0.9,
    );

    for (const e of entries) {
      const z = baseZ - 0.0018 * e.x * e.x;
      const floorY = computeBalconyDeckY(circleBalcony, z);
      pushSeat({
        id: `CR-C-${spec.row}-${padSeatNumber(e.seatNum)}`,
        tierId: 'circle',
        sectionId: 'CR-C',
        sectionLabel: 'Circle Center',
        row: spec.row,
        rowIndex,
        number: e.seatNum,
        label: `Circle Row ${spec.row} Seat ${e.seatNum}`,
        pos: { x: e.x, y: floorY, z },
        isCenter: e.block === 'C',
        isSideWing: false,
      });
    }
  });

  // Horseshoe Circle Left & Right Side Wings (20 each side = 40 seats)
  for (const sc of [
    { side: 'L' as const, sign: -1 as const, label: 'Circle Left Wing' },
    { side: 'R' as const, sign: 1 as const, label: 'Circle Right Wing' },
  ]) {
    const wingRows = [
      { row: 'A', rowIndex: 0, count: 11, x: sc.sign * 7.95, y: circleBalcony.sideFrontY, z0: 4.0, z1: 11.6 },
      { row: 'B', rowIndex: 1, count: 9, x: sc.sign * 8.85, y: circleBalcony.sideRearY, z0: 4.5, z1: 11.1 },
    ];
    for (const r of wingRows) {
      const stepZ = (r.z1 - r.z0) / (r.count - 1);
      for (let i = 0; i < r.count; i += 1) {
        const seatNum = i + 1;
        pushSeat({
          id: `CR-${sc.side}-${r.row}-${padSeatNumber(seatNum)}`,
          tierId: 'circle',
          sectionId: `CR-${sc.side}`,
          sectionLabel: sc.label,
          row: r.row,
          rowIndex: r.rowIndex,
          number: seatNum,
          label: `${sc.label} Row ${r.row} Seat ${seatNum}`,
          pos: { x: r.x, y: r.y, z: r.z0 + i * stepZ },
          isCenter: false,
          isSideWing: true,
        });
      }
    }
  }

  const countByTier = (tierId: VenueTierId): number =>
    seats.filter((s) => s.tierId === tierId).length;

  const tiers: readonly VenueTierMeta[] = [
    {
      id: 'stalls',
      name: 'Stalls',
      shortCode: 'ST',
      levelIndex: 0,
      description:
        'Intimate raked heritage stalls directly facing the proscenium stage and deployable orchestra pit.',
      seatCount: countByTier('stalls'),
    },
    {
      id: 'circle',
      name: 'Circle',
      shortCode: 'CR',
      levelIndex: 1,
      description:
        'Curved neo-classical horseshoe balcony and side wings embracing the stage for drama and dance.',
      seatCount: countByTier('circle'),
    },
  ];

  return {
    id: 'victoria-theatre',
    name: 'Victoria Theatre',
    city: 'Singapore',
    country: 'Singapore',
    enclosureType: 'enclosed-hall',
    architectureStyle: 'Heritage Neo-Classical Proscenium Theatre (1862 / 2014)',
    acousticsDesigner: 'Arup Acoustics & W Architects (2014)',
    officialUrl: 'https://artshousegroup.sg/victoria-theatre-and-victoria-concert-hall',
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
    defaultSeatId: 'ST-G-12',
    seats,
  };
}
