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
  computeSideGalleryDeckY,
  deepFreeze,
  makeMultiBlockRowPositions,
  normalizeVec3,
  padSeatNumber,
  round3,
  SEATED_EYE_OFFSET_M,
  toNormalizedMap2D,
} from './venueBuilderUtils';

const DIMENSIONS: VenueDimensions = deepFreeze({
  widthM: 20.4,
  minZM: -16.5,
  maxZM: 23.0,
  ceilingHeightM: 15.2,
  hallVolumeM3: 6400,
  reverbChamberVolumeM3: 0,
});

const HALF_W = DIMENSIONS.widthM / 2;

const STAGE_FOCUS: Vec3 = deepFreeze({ x: 0, y: 2.1, z: -4.2 });

const STAGE: StageSpec = deepFreeze({
  widthM: 10.0,
  depthM: 15.0,
  heightM: 0.95,
  frontEdgeZ: -0.5,
  focusPoint: STAGE_FOCUS,
  orchestraSources: [
    {
      id: 'vt-ens-l',
      label: 'Chamber Pit Ensemble Left',
      position: { x: -3.0, y: 1.7, z: -3.0 },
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
      position: { x: 3.0, y: 1.7, z: -3.0 },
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
      position: { x: -5.3, y: 6.4, z: -0.2 },
      direction: normalizeVec3({ x: 0.1, y: -0.22, z: 0.97 }),
      directivityExponent: 1.7,
      weight: 0.5,
      pan: -0.82,
    },
    {
      id: 'vt-pa-r',
      label: 'Proscenium Point-Source Array Right',
      position: { x: 5.3, y: 6.4, z: -0.2 },
      direction: normalizeVec3({ x: -0.1, y: -0.22, z: 0.97 }),
      directivityExponent: 1.7,
      weight: 0.5,
      pan: 0.82,
    },
  ],
});

/** Intimate curved horseshoe Circle hugging the compact heritage Stalls & pit lift. */
const BALCONIES: readonly BalconySpec[] = deepFreeze([
  {
    tierId: 'circle',
    frontZ: 13.0,
    rearZ: 21.8,
    frontY: 5.25,
    rearY: 9.8,
    soffitFrontY: 4.85,
    soffitRearY: 7.9,
    frontCurveDepthM: 1.5,
    parapetHeightM: 0.66,
    sideParapetHeightM: 0.76,
    railHeightM: 1.12,
    sideRailHeightM: 1.22,
    hasSideGalleries: true,
    sideInnerX: 7.4,
    sideOuterX: 9.8,
    sideStartZ: 3.2,
    sideEndZ: 12.15,
    sideFrontY: 5.25,
    sideRearY: 7.4,
    sideSoffitY: 4.85,
  },
]);

const ARCHITECTURE_PROFILE: VenueArchitectureProfile = deepFreeze({
  wallTreatment: 'neoclassical-plaster',
  stageShape: 'proscenium',
  rearStageFeature: 'proscenium-curtain',
  prosceniumHeightM: 8.2,
  // Full 614-seat layout runs with the hydraulic orchestra pit lift raised flush
  // to carry removable Stalls rows PA–PD (78 seats); no open subfloor pit cutout.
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
    absorption: [0.08, 0.08, 0.08, 0.09, 0.1, 0.11],
    scattering: 0.48,
  },
  ceiling: {
    absorption: [0.06, 0.06, 0.07, 0.07, 0.08, 0.09],
    scattering: 0.35,
  },
  floor: {
    absorption: [0.32, 0.4, 0.46, 0.5, 0.52, 0.5],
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
  isPitLift: boolean,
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

  if (isSideWing) {
    quality = 'side-angle';
    note =
      'Intimate horseshoe Circle side wing hugging close to the historic 10 m proscenium arch with elevated angled sightline.';
  } else if (underOverhang) {
    quality = 'under-balcony';
    note = `Under heritage Circle balcony (${clearanceM?.toFixed(2)} m above eye height); crisp spoken-word clarity with close stage sightline.`;
  } else if (tierId === 'circle') {
    quality = 'elevated';
    note =
      'Elevated neo-classical curved horseshoe Circle vantage with commanding view over stage blocking and dance.';
  } else if (isPitLift) {
    quality = 'unobstructed';
    note =
      'Front-row Orchestra Pit Lift seating immediately before the proscenium apron (removable when pit lowers for live opera/musicals).';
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
  isPitLift: boolean,
  underOverhang: boolean,
): PriceCategory {
  if (tierId === 'stalls') {
    if (isPitLift) return 'CAT1';
    if (underOverhang) return isCenter ? 'CAT3' : 'CAT4';
    if (rowIndex <= 8 && isCenter) return 'CAT1';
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
  isPitLift: boolean,
  underOverhang: boolean,
): AcousticZone {
  if (tierId === 'stalls') {
    if (isPitLift) return 'stalls-orchestra-pit';
    if (underOverhang) return 'stalls-under-circle';
    return rowIndex < 5 ? 'stalls-front' : 'stalls-mid';
  }
  return isSideWing ? 'circle-horseshoe-wing' : 'circle-center';
}

/**
 * Victoria Theatre, Singapore (exact published standard capacity:
 * 380 Stalls [78 Orchestra Pit Lift PA–PD + 302 fixed A–N] + 234 Circle = 614 seats).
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
    isPitLift: boolean;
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
      params.isPitLift,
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
        params.isPitLift,
        sightline.underOverhang,
      ),
      acousticZone: classifyAcousticZone(
        params.tierId,
        params.rowIndex,
        params.isSideWing,
        params.isPitLift,
        sightline.underOverhang,
      ),
    });
  };

  // 1a. STALLS ORCHESTRA PIT LIFT (4 removable front rows PA–PD = exact 78 seats)
  const pitRows: ReadonlyArray<{
    readonly row: string;
    readonly startNum: number;
    readonly endNum: number;
  }> = [
    { row: 'PA', startNum: 11, endNum: 24 }, // 14 seats
    { row: 'PB', startNum: 8, endNum: 26 }, // 19 seats
    { row: 'PC', startNum: 7, endNum: 28 }, // 22 seats
    { row: 'PD', startNum: 6, endNum: 28 }, // 23 seats -- total = 78
  ];

  pitRows.forEach((spec, pitIdx) => {
    const count = spec.endNum - spec.startNum + 1;
    const seatPitch = 0.51;
    const spanX = (count - 1) * seatPitch;
    const baseZ = 0.9 + pitIdx * 0.84;
    const floorY = pitIdx * 0.12;

    for (let i = 0; i < count; i += 1) {
      const seatNum = spec.startNum + i;
      const x = -spanX / 2 + i * seatPitch;
      const curveZ = -0.002 * x * x;
      pushSeat({
        id: `ST-${spec.row}-${padSeatNumber(seatNum)}`,
        tierId: 'stalls',
        sectionId: 'ST-PIT',
        sectionLabel: 'Stalls Orchestra Pit',
        row: spec.row,
        rowIndex: pitIdx,
        number: seatNum,
        label: `Stalls Orchestra Pit Row ${spec.row} Seat ${seatNum}`,
        pos: { x, y: floorY, z: baseZ + curveZ },
        isCenter: true,
        isSideWing: false,
        isPitLift: true,
      });
    }
  });

  // 1b. FIXED STALLS (Rows A–N, 14 rows = exact 302 seats -> 78 + 302 = 380 Stalls total)
  const stallsLayout: Array<{ row: string; l: number; c: number; r: number }> = [
    { row: 'A', l: 5, c: 10, r: 5 }, // 20
    { row: 'B', l: 5, c: 10, r: 5 }, // 20
    { row: 'C', l: 5, c: 12, r: 5 }, // 22
    { row: 'D', l: 5, c: 12, r: 5 }, // 22
    { row: 'E', l: 5, c: 12, r: 5 }, // 22
    { row: 'F', l: 5, c: 12, r: 5 }, // 22
    { row: 'G', l: 5, c: 12, r: 5 }, // 22
    { row: 'H', l: 5, c: 12, r: 5 }, // 22
    { row: 'I', l: 5, c: 12, r: 5 }, // 22
    { row: 'J', l: 5, c: 12, r: 5 }, // 22
    { row: 'K', l: 5, c: 12, r: 5 }, // 22
    { row: 'L', l: 5, c: 12, r: 5 }, // 22
    { row: 'M', l: 5, c: 12, r: 5 }, // 22
    { row: 'N', l: 5, c: 10, r: 5 }, // 20 -- total = 302
  ];

  stallsLayout.forEach((spec, rowIndex) => {
    const baseZ = 4.5 + rowIndex * 0.88;
    const floorY = 0.56 + 0.14 * rowIndex + 0.002 * rowIndex * rowIndex;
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
        isPitLift: false,
      });
    }
  });

  // 2. CIRCLE (194 curved rear + 40 side horseshoe wings = exact 234 seats)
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
      const localFrontZ = balconyFrontZAtX(circleBalcony, e.x, HALF_W);
      const z = localFrontZ + 0.78 + rowIndex * 0.98;
      const floorY = computeBalconyDeckY(circleBalcony, z, e.x, HALF_W);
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
        isPitLift: false,
      });
    }
  });

  // Horseshoe Circle Left & Right Side Wings (20 each side = 40 seats)
  for (const sc of [
    { side: 'L' as const, sign: -1 as const, label: 'Circle Left Wing' },
    { side: 'R' as const, sign: 1 as const, label: 'Circle Right Wing' },
  ]) {
    const absXA = circleBalcony.sideInnerX + 0.68;
    const absXB = circleBalcony.sideInnerX + 1.58;
    const wingRows = [
      {
        row: 'A',
        rowIndex: 0,
        count: 11,
        x: sc.sign * absXA,
        y: computeSideGalleryDeckY(circleBalcony, absXA),
        z0: 3.8,
        z1: 11.2,
      },
      {
        row: 'B',
        rowIndex: 1,
        count: 9,
        x: sc.sign * absXB,
        y: computeSideGalleryDeckY(circleBalcony, absXB),
        z0: 4.25,
        z1: 10.75,
      },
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
          isPitLift: false,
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
        'Intimate raked heritage stalls comprising 4 removable Orchestra Pit Lift rows (PA–PD) and fixed rows A–N.',
      seatCount: countByTier('stalls'),
    },
    {
      id: 'circle',
      name: 'Circle',
      shortCode: 'CR',
      levelIndex: 1,
      description:
        'Curved neo-classical horseshoe balcony and stepped side wings embracing the 10 m × 15 m proscenium stage.',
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
    canopy: null,
    balconies: BALCONIES,
    tiers,
    acousticPresets: ACOUSTIC_PRESETS,
    defaultSeatId: 'ST-G-11',
    seats,
  };
}
