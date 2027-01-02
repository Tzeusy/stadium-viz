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
  widthM: 36.0,
  minZM: -18.0,
  maxZM: 36.5,
  ceilingHeightM: 26.5,
  hallVolumeM3: 21500,
  reverbChamberVolumeM3: 0,
});

const HALF_W = DIMENSIONS.widthM / 2;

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

/** Curved Dress Circle (with flanking VIP Boxes 7 & 8) and steeply raked rear-only Grand Circle. */
const BALCONIES: readonly BalconySpec[] = deepFreeze([
  {
    tierId: 'dress-circle',
    frontZ: 18.4,
    rearZ: 31.8,
    frontY: 5.9,
    rearY: 11.8,
    soffitFrontY: 5.45,
    soffitRearY: 9.8,
    frontCurveDepthM: 2.4,
    parapetHeightM: 0.66,
    sideParapetHeightM: 0.80,
    railHeightM: 1.14,
    sideRailHeightM: 1.38,
    hasSideGalleries: true,
    sideInnerX: 14.8,
    sideOuterX: 17.6,
    sideStartZ: 4.5,
    sideEndZ: 16.7,
    sideFrontY: 5.9,
    sideRearY: 8.2,
    sideSoffitY: 5.45,
  },
  {
    tierId: 'grand-circle',
    frontZ: 22.8,
    rearZ: 35.6,
    frontY: 13.0,
    rearY: 22.0,
    soffitFrontY: 12.5,
    soffitRearY: 19.6,
    frontCurveDepthM: 2.6,
    parapetHeightM: 0.68,
    sideParapetHeightM: 0.68,
    railHeightM: 1.12,
    hasSideGalleries: false,
    sideInnerX: 17.6,
    sideOuterX: 17.6,
    sideStartZ: 22.8,
    sideEndZ: 22.8,
    sideFrontY: 13.0,
    sideRearY: 13.0,
    sideSoffitY: 12.5,
  },
]);

const ARCHITECTURE_PROFILE: VenueArchitectureProfile = deepFreeze({
  wallTreatment: 'timber-louvres',
  stageShape: 'proscenium',
  rearStageFeature: 'proscenium-curtain',
  prosceniumHeightM: 12.0,
  orchestraPit: {
    depthM: 3.0,
    recessedY: -1.5,
    widthM: 18.0,
  },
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
    absorption: [0.09, 0.09, 0.09, 0.1, 0.11, 0.12],
    scattering: 0.45,
  },
  ceiling: {
    absorption: [0.06, 0.07, 0.07, 0.08, 0.09, 0.1],
    scattering: 0.34,
  },
  floor: {
    absorption: [0.32, 0.4, 0.46, 0.5, 0.52, 0.5],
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
      'Retracted banners for warmer hall bloom across Stalls, VIP Boxes, Dress Circle, and Grand Circle.',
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
  boxKind: 'none' | 'stalls-vip' | 'dress-circle-vip',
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
    HALF_W,
  );

  let quality: SightlineQuality;
  let note: string;

  if (boxKind === 'dress-circle-vip') {
    quality = 'side-angle';
    note =
      'Private Dress Circle VIP Box (Boxes 7–8) with elevated angled near-wing proscenium framing and direct view of orchestra pit.';
  } else if (boxKind === 'stalls-vip') {
    quality = 'side-angle';
    note = underOverhang
      ? `Private Stalls VIP Box (Boxes 1–6) tucked beneath Dress Circle wing (${clearanceM?.toFixed(2)} m clearance) with angled near-wing proscenium framing.`
      : 'Private raised Stalls VIP Box (Boxes 1–6) with angled near-wing proscenium framing.';
  } else if (underOverhang) {
    quality = 'under-balcony';
    note = `Under curved balcony overhang (${clearanceM?.toFixed(2)} m above eye height); crisp amplified presence with reduced upper-ceiling bloom.`;
  } else if (tierId === 'grand-circle') {
    quality = 'elevated';
    note =
      'Steeply raked Grand Circle bird’s-eye perspective framing full-stage Broadway choreography and scenic design with unobstructed sightlines.';
  } else if (tierId === 'dress-circle') {
    quality = 'elevated';
    note =
      'Prime elevated curved Dress Circle sightline looking cleanly across the entire proscenium stage.';
  } else {
    quality = 'unobstructed';
    note =
      'Direct unobstructed Broadway Stalls sightline to performers and sunken orchestra pit.';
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
  if (isSideBox) return 'CAT1';
  if (tierId === 'stalls') {
    if (rowIndex >= 2 && rowIndex <= 14 && isCenter) return 'CAT1';
    if (!underOverhang) return 'CAT2';
    return isCenter ? 'CAT3' : 'CAT4';
  }
  if (tierId === 'dress-circle') {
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
  boxKind: 'none' | 'stalls-vip' | 'dress-circle-vip',
  underOverhang: boolean,
): AcousticZone {
  if (boxKind === 'stalls-vip') return 'stalls-vip-box';
  if (boxKind === 'dress-circle-vip') return 'dress-circle-vip-box';
  if (tierId === 'stalls') {
    if (underOverhang) return 'stalls-under-dress-circle';
    return rowIndex < 9 ? 'stalls-vip' : 'stalls-mid';
  }
  if (tierId === 'dress-circle') {
    return underOverhang ? 'dress-circle-under-grand' : 'dress-circle-front';
  }
  return 'grand-circle-upper';
}

/**
 * Sands Theatre at Marina Bay Sands, Singapore (exact Broadway touring capacity:
 * 983 Stalls [947 main floor + 36 VIP Boxes 1–6] + 562 Dress Circle [530 rear + 32 VIP Boxes 7–8]
 * + 610 Grand Circle = 2,155 seats).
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
    boxKind: 'none' | 'stalls-vip' | 'dress-circle-vip';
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
      params.boxKind,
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
        params.boxKind !== 'none',
        sightline.underOverhang,
      ),
      acousticZone: classifyAcousticZone(
        params.tierId,
        params.rowIndex,
        params.boxKind,
        sightline.underOverhang,
      ),
    });
  };

  // 1a. STALLS MAIN FLOOR (Front pit rows AA, BB, CC + main rows A–V = exact 947 seats)
  const stallsLayout: Array<{ row: string; l: number; c: number; r: number }> = [
    { row: 'AA', l: 7, c: 16, r: 7 }, // 30
    { row: 'BB', l: 7, c: 16, r: 7 }, // 30
    { row: 'CC', l: 7, c: 16, r: 7 }, // 30
    { row: 'A', l: 8, c: 18, r: 8 }, // 34
    { row: 'B', l: 8, c: 18, r: 8 }, // 34
    { row: 'C', l: 10, c: 20, r: 10 }, // 40
    { row: 'D', l: 10, c: 20, r: 10 }, // 40
    { row: 'E', l: 10, c: 20, r: 10 }, // 40
    { row: 'F', l: 10, c: 20, r: 10 }, // 40
    { row: 'G', l: 10, c: 20, r: 10 }, // 40
    { row: 'H', l: 10, c: 20, r: 10 }, // 40
    { row: 'I', l: 10, c: 20, r: 10 }, // 40
    { row: 'J', l: 10, c: 20, r: 10 }, // 40
    { row: 'K', l: 10, c: 20, r: 10 }, // 40
    { row: 'L', l: 10, c: 20, r: 10 }, // 40
    { row: 'M', l: 10, c: 20, r: 10 }, // 40
    { row: 'N', l: 10, c: 20, r: 10 }, // 40
    { row: 'O', l: 10, c: 20, r: 10 }, // 40
    { row: 'P', l: 10, c: 20, r: 10 }, // 40
    { row: 'Q', l: 10, c: 18, r: 10 }, // 38
    { row: 'R', l: 10, c: 18, r: 10 }, // 38
    { row: 'S', l: 10, c: 18, r: 10 }, // 38
    { row: 'T', l: 10, c: 18, r: 10 }, // 38
    { row: 'U', l: 10, c: 18, r: 10 }, // 38
    { row: 'V', l: 10, c: 19, r: 10 }, // 39 -- total = 947
  ];

  stallsLayout.forEach((spec, rowIndex) => {
    const baseZ = 2.2 + rowIndex * 0.94;
    const floorY = 0.1 * rowIndex + 0.002 * rowIndex * rowIndex;
    const entries = makeMultiBlockRowPositions(
      [
        { block: 'L' as const, count: spec.l },
        { block: 'C' as const, count: spec.c },
        { block: 'R' as const, count: spec.r },
      ],
      0.53,
      1.05,
    );

    for (const e of entries) {
      const curveZ = -0.0022 * e.x * e.x;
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
        boxKind: 'none',
      });
    }
  });

  // 1b. STALLS FLANKING VIP BOXES 1–6 (18 Left Boxes 1/3/5 + 18 Right Boxes 2/4/6 = exact 36 seats -> 983 Stalls)
  for (const sc of [
    {
      sectionId: 'BX-L',
      sign: -1 as const,
      label: 'Stalls VIP Boxes 1, 3 & 5 (Left)',
    },
    {
      sectionId: 'BX-R',
      sign: 1 as const,
      label: 'Stalls VIP Boxes 2, 4 & 6 (Right)',
    },
  ]) {
    const boxRows = [
      { row: 'A', rowIndex: 0, count: 9, x: sc.sign * 15.2, y: 1.4, z0: 5.5, z1: 14.3 },
      { row: 'B', rowIndex: 1, count: 9, x: sc.sign * 16.2, y: 2.0, z0: 5.5, z1: 14.3 },
    ];
    for (const r of boxRows) {
      const stepZ = (r.z1 - r.z0) / (r.count - 1);
      for (let i = 0; i < r.count; i += 1) {
        const seatNum = i + 1;
        pushSeat({
          id: `${sc.sectionId}-${r.row}-${padSeatNumber(seatNum)}`,
          tierId: 'stalls',
          sectionId: sc.sectionId,
          sectionLabel: sc.label,
          row: r.row,
          rowIndex: r.rowIndex,
          number: seatNum,
          label: `${sc.label} Row ${r.row} Seat ${seatNum}`,
          pos: { x: r.x, y: r.y, z: r.z0 + i * stepZ },
          isCenter: false,
          boxKind: 'stalls-vip',
        });
      }
    }
  }

  // 2. DRESS CIRCLE (530 curved rear + 32 VIP Boxes 7 & 8 = exact 562 seats)
  const dcBalcony = BALCONIES[0]!;
  const dcLayout: Array<{ row: string; l: number; c: number; r: number }> = [
    { row: 'A', l: 11, c: 24, r: 11 }, // 46
    { row: 'B', l: 11, c: 24, r: 11 }, // 46
    { row: 'C', l: 11, c: 24, r: 11 }, // 46
    { row: 'D', l: 11, c: 24, r: 11 }, // 46
    { row: 'E', l: 11, c: 24, r: 11 }, // 46
    { row: 'F', l: 11, c: 24, r: 11 }, // 46
    { row: 'G', l: 11, c: 24, r: 11 }, // 46
    { row: 'H', l: 11, c: 24, r: 11 }, // 46
    { row: 'I', l: 11, c: 24, r: 11 }, // 46
    { row: 'J', l: 10, c: 20, r: 10 }, // 40
    { row: 'K', l: 10, c: 20, r: 10 }, // 40
    { row: 'L', l: 9, c: 18, r: 9 }, // 36 -- total = 530
  ];

  dcLayout.forEach((spec, rowIndex) => {
    const entries = makeMultiBlockRowPositions(
      [
        { block: 'L' as const, count: spec.l },
        { block: 'C' as const, count: spec.c },
        { block: 'R' as const, count: spec.r },
      ],
      0.53,
      1.0,
    );

    for (const e of entries) {
      const localFrontZ = balconyFrontZAtX(dcBalcony, e.x, HALF_W);
      const z = localFrontZ + 0.78 + rowIndex * 1.0;
      const floorY = computeBalconyDeckY(dcBalcony, z, e.x, HALF_W);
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
        boxKind: 'none',
      });
    }
  });

  // Dress Circle Flanking VIP Boxes 7 & 8 (16 each side = 32 seats -> 562 Dress Circle)
  for (const sc of [
    { side: 'L' as const, sign: -1 as const, label: 'Dress Circle VIP Box 7 (Left)' },
    { side: 'R' as const, sign: 1 as const, label: 'Dress Circle VIP Box 8 (Right)' },
  ]) {
    const absXA = dcBalcony.sideInnerX + 0.72;
    const absXB = dcBalcony.sideInnerX + 1.72;
    const boxRows = [
      {
        row: 'A',
        rowIndex: 0,
        count: 8,
        x: sc.sign * absXA,
        y: computeSideGalleryDeckY(dcBalcony, absXA),
        z0: 6.0,
        z1: 14.4,
      },
      {
        row: 'B',
        rowIndex: 1,
        count: 8,
        x: sc.sign * absXB,
        y: computeSideGalleryDeckY(dcBalcony, absXB),
        z0: 6.4,
        z1: 14.0,
      },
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
          boxKind: 'dress-circle-vip',
        });
      }
    }
  }

  // 3. GRAND CIRCLE (Rows A–M, 13 steeply raked curved rear rows = exact 610 seats)
  const gcBalcony = BALCONIES[1]!;
  const gcLayout: Array<{ row: string; l: number; c: number; r: number }> = [
    { row: 'A', l: 13, c: 24, r: 13 }, // 50
    { row: 'B', l: 13, c: 24, r: 13 }, // 50
    { row: 'C', l: 13, c: 24, r: 13 }, // 50
    { row: 'D', l: 13, c: 24, r: 13 }, // 50
    { row: 'E', l: 13, c: 24, r: 13 }, // 50
    { row: 'F', l: 13, c: 24, r: 13 }, // 50
    { row: 'G', l: 13, c: 24, r: 13 }, // 50
    { row: 'H', l: 12, c: 22, r: 12 }, // 46
    { row: 'I', l: 12, c: 22, r: 12 }, // 46
    { row: 'J', l: 12, c: 22, r: 12 }, // 46
    { row: 'K', l: 11, c: 20, r: 11 }, // 42
    { row: 'L', l: 11, c: 20, r: 11 }, // 42
    { row: 'M', l: 10, c: 18, r: 10 }, // 38 -- total = 610
  ];

  gcLayout.forEach((spec, rowIndex) => {
    const entries = makeMultiBlockRowPositions(
      [
        { block: 'L' as const, count: spec.l },
        { block: 'C' as const, count: spec.c },
        { block: 'R' as const, count: spec.r },
      ],
      0.53,
      1.05,
    );

    for (const e of entries) {
      const localFrontZ = balconyFrontZAtX(gcBalcony, e.x, HALF_W);
      const z = localFrontZ + 0.8 + rowIndex * 0.92;
      const floorY = computeBalconyDeckY(gcBalcony, z, e.x, HALF_W);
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
        boxKind: 'none',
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
        'Main Broadway stalls (pit rows AA–CC, main rows A–V) flanked by private Stalls VIP Boxes 1–6.',
      seatCount: countByTier('stalls'),
    },
    {
      id: 'dress-circle',
      name: 'Dress Circle',
      shortCode: 'DC',
      levelIndex: 1,
      description:
        'Curved first elevated Broadway tier flanked by private Dress Circle VIP Boxes 7 & 8.',
      seatCount: countByTier('dress-circle'),
    },
    {
      id: 'grand-circle',
      name: 'Grand Circle',
      shortCode: 'GC',
      levelIndex: 2,
      description:
        'Steeply raked curved upper balcony delivering unobstructed panoramic views over touring Broadway sets.',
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
    officialUrl:
      'https://www.marinabaysands.com/entertainment/sands-theatre.html',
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
    defaultSeatId: 'ST-K-20',
    seats,
  };
}
