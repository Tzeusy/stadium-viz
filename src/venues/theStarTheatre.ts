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
  widthM: 58.0,
  minZM: -18.0,
  maxZM: 52.0,
  ceilingHeightM: 29.5,
  hallVolumeM3: 96000,
  reverbChamberVolumeM3: 0,
});

const STAGE_FOCUS: Vec3 = deepFreeze({ x: 0, y: 2.8, z: -7.5 });

const STAGE: StageSpec = deepFreeze({
  widthM: 26.0,
  depthM: 14.0,
  heightM: 1.4,
  frontEdgeZ: -2.0,
  focusPoint: STAGE_FOCUS,
  orchestraSources: [
    {
      id: 'star-orch-l',
      label: 'Symphonic Strings Left',
      position: { x: -5.5, y: 2.35, z: -6.2 },
      direction: normalizeVec3({ x: 0.22, y: 0.16, z: 0.96 }),
      directivityExponent: 0.6,
      weight: 0.33,
      pan: -0.62,
    },
    {
      id: 'star-orch-c',
      label: 'Center Stage Ensemble',
      position: { x: 0.0, y: 2.5, z: -8.2 },
      direction: normalizeVec3({ x: 0.0, y: 0.16, z: 0.987 }),
      directivityExponent: 0.7,
      weight: 0.34,
      pan: 0.0,
    },
    {
      id: 'star-orch-r',
      label: 'Cellos & Brass Right',
      position: { x: 5.5, y: 2.35, z: -6.2 },
      direction: normalizeVec3({ x: -0.22, y: 0.16, z: 0.96 }),
      directivityExponent: 0.6,
      weight: 0.33,
      pan: 0.62,
    },
  ],
  soloSources: [
    {
      id: 'star-solo-c',
      label: 'Center Stage Vocalist / Soloist',
      position: { x: 0.0, y: 2.5, z: -5.5 },
      direction: normalizeVec3({ x: 0.0, y: 0.18, z: 0.983 }),
      directivityExponent: 0.55,
      weight: 1.0,
      pan: 0.0,
    },
  ],
  paSources: [
    {
      id: 'star-pa-main-l',
      label: 'L-Acoustics K2 Main Hang Left',
      position: { x: -11.4, y: 10.8, z: -1.6 },
      direction: normalizeVec3({ x: 0.12, y: -0.22, z: 0.968 }),
      directivityExponent: 1.85,
      weight: 0.38,
      pan: -0.85,
    },
    {
      id: 'star-pa-main-r',
      label: 'L-Acoustics K2 Main Hang Right',
      position: { x: 11.4, y: 10.8, z: -1.6 },
      direction: normalizeVec3({ x: -0.12, y: -0.22, z: 0.968 }),
      directivityExponent: 1.85,
      weight: 0.38,
      pan: 0.85,
    },
    {
      id: 'star-pa-out-l',
      label: 'L-Acoustics Outfill Array Left',
      position: { x: -15.4, y: 10.2, z: -1.2 },
      direction: normalizeVec3({ x: -0.42, y: -0.22, z: 0.88 }),
      directivityExponent: 1.5,
      weight: 0.12,
      pan: -0.95,
    },
    {
      id: 'star-pa-out-r',
      label: 'L-Acoustics Outfill Array Right',
      position: { x: 15.4, y: 10.2, z: -1.2 },
      direction: normalizeVec3({ x: 0.42, y: -0.22, z: 0.88 }),
      directivityExponent: 1.5,
      weight: 0.12,
      pan: 0.95,
    },
  ],
});

/** Sweeping two-level rear cantilevered horseshoe balconies (Circle 1 & Circle 2). */
const BALCONIES: readonly BalconySpec[] = deepFreeze([
  {
    tierId: 'circle-1',
    frontZ: 20.5,
    rearZ: 44.5,
    frontY: 6.4,
    rearY: 14.8,
    soffitFrontY: 5.95,
    soffitRearY: 11.95,
    hasSideGalleries: false,
    sideInnerX: 28.4,
    sideOuterX: 28.4,
    sideStartZ: 20.5,
    sideEndZ: 20.5,
    sideFrontY: 6.4,
    sideRearY: 6.4,
    sideSoffitY: 5.95,
  },
  {
    tierId: 'circle-2',
    frontZ: 30.0,
    rearZ: 50.8,
    frontY: 16.4,
    rearY: 24.4,
    soffitFrontY: 15.9,
    soffitRearY: 21.5,
    hasSideGalleries: false,
    sideInnerX: 28.4,
    sideOuterX: 28.4,
    sideStartZ: 30.0,
    sideEndZ: 30.0,
    sideFrontY: 16.4,
    sideRearY: 16.4,
    sideSoffitY: 15.9,
  },
]);

const ARCHITECTURE_PROFILE: VenueArchitectureProfile = deepFreeze({
  wallTreatment: 'acoustic-baffles',
  stageShape: 'proscenium',
  rearStageFeature: 'led-wall',
  palette: {
    shellHex: '#141318',
    woodPrimaryHex: '#7a5438',
    woodAccentHex: '#3d2c24',
    seatFabricHex: '#7d1d2d',
    metalRailHex: '#c9a870',
    stageFloorHex: '#28242a',
  },
});

/** 6-band octave absorption [125, 250, 500, 1k, 2k, 4k Hz] for Artec-tuned concert & performing arts theatre. */
const SURFACE_MATERIALS: VenueSurfaceMaterials = deepFreeze({
  stage: {
    absorption: [0.14, 0.12, 0.1, 0.1, 0.11, 0.12],
    scattering: 0.22,
  },
  walls: {
    absorption: [0.13, 0.14, 0.15, 0.16, 0.17, 0.18],
    scattering: 0.48,
  },
  ceiling: {
    absorption: [0.1, 0.11, 0.12, 0.13, 0.14, 0.15],
    scattering: 0.36,
  },
  floor: {
    absorption: [0.42, 0.52, 0.62, 0.66, 0.68, 0.66],
    scattering: 0.66,
  },
  balcony: {
    absorption: [0.12, 0.12, 0.13, 0.14, 0.15, 0.16],
    scattering: 0.32,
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
    absorption: [0.34, 0.62, 0.86, 0.92, 0.92, 0.9],
    scattering: 0.72,
  },
});

const ACOUSTIC_PRESETS: readonly AcousticPreset[] = deepFreeze([
  {
    id: 'star-concert-pa',
    name: 'Concert Tour (L-Acoustics PA)',
    description:
      'Flown L-Acoustics K2 stereo main & outfill line arrays with controlled theatre absorption for crisp touring concerts.',
    canopyHeightM: null,
    chamberDoorOpenness: 0,
    bannerAbsorption: 0.45,
    roofOpenRatio: 0,
    soundSourceMode: 'pa-line-array',
    targetRt60Sec: 1.45,
  },
  {
    id: 'star-musical-theatre',
    name: 'Musical & Theatrical Production',
    description:
      'Heavy acoustic wall drapery deployed for ultra-intelligible dialogue and amplified theatrical vocals across all 5,142 seats.',
    canopyHeightM: null,
    chamberDoorOpenness: 0,
    bannerAbsorption: 0.7,
    roofOpenRatio: 0,
    soundSourceMode: 'pa-line-array',
    targetRt60Sec: 1.22,
  },
  {
    id: 'star-symphonic-pops',
    name: 'Symphonic Pops / Acoustic Gala',
    description:
      'Retracted perimeter absorption with open orchestral staging for lush pops concerts and choral galas.',
    canopyHeightM: null,
    chamberDoorOpenness: 0,
    bannerAbsorption: 0.12,
    roofOpenRatio: 0,
    soundSourceMode: 'orchestra',
    targetRt60Sec: 1.72,
  },
]);

type FiveBlock = 'FL' | 'L' | 'C' | 'R' | 'FR';

function blockLabel(prefix: string, block: FiveBlock): string {
  switch (block) {
    case 'FL':
      return `${prefix} Far Left`;
    case 'L':
      return `${prefix} Left`;
    case 'C':
      return `${prefix} Center`;
    case 'R':
      return `${prefix} Right`;
    case 'FR':
      return `${prefix} Far Right`;
  }
}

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

  const upperBalconies =
    tierId === 'stalls'
      ? BALCONIES
      : tierId === 'circle-1'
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

  if (underOverhang) {
    quality = 'under-balcony';
    note = `Under cantilevered upper balcony (${clearanceM?.toFixed(2)} m above eye height); focused line-array presence with shaded upper hall volume.`;
  } else if (horizontalAngleDeg > 34) {
    quality = 'side-angle';
    note =
      'Outer horseshoe wing perspective angled cleanly toward proscenium stage and IMAG screens.';
  } else if (tierId === 'circle-1' || tierId === 'circle-2') {
    quality = 'elevated';
    note =
      'Elevated sweeping horseshoe balcony with unobstructed view of full stage production (<= 58 m max throw).';
  } else {
    quality = 'unobstructed';
    note =
      'Direct unobstructed main-floor Stalls sightline to the proscenium stage.';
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
  block: FiveBlock,
  underOverhang: boolean,
): PriceCategory {
  const isInner = block === 'C' || block === 'L' || block === 'R';
  if (tierId === 'stalls') {
    if (rowIndex <= 11 && isInner) return 'CAT1';
    if (!underOverhang && isInner) return 'CAT2';
    return block === 'C' ? 'CAT2' : 'CAT3';
  }
  if (tierId === 'circle-1') {
    if (rowIndex <= 5 && block === 'C') return 'CAT1';
    if (rowIndex <= 10 && isInner) return 'CAT2';
    if (!underOverhang) return 'CAT3';
    return 'CAT4';
  }
  if (rowIndex <= 4 && isInner) return 'CAT3';
  if (rowIndex <= 11) return 'CAT4';
  return 'CAT5';
}

function classifyAcousticZone(
  tierId: VenueTierId,
  rowIndex: number,
  underOverhang: boolean,
): AcousticZone {
  if (tierId === 'stalls') {
    if (underOverhang) return 'stalls-under-circle1';
    return rowIndex < 10 ? 'stalls-vip-front' : 'stalls-mid';
  }
  if (tierId === 'circle-1') {
    return underOverhang ? 'circle1-under-circle2' : 'circle1-front';
  }
  return 'circle2-upper';
}

/**
 * The Star Theatre at The Star Performing Arts Centre, Singapore
 * (exact 1:1 published capacity: 1,903 Stalls + 1,812 Circle 1 + 1,427 Circle 2 = 5,142 seats).
 */
export function createTheStarTheatre(): VenueDefinition {
  const seats: Seat[] = [];
  let nextIndex = 0;

  const pushSeat = (params: {
    id: string;
    tierId: VenueTierId;
    sectionId: string;
    sectionLabel: string;
    row: string;
    rowIndex: number;
    block: FiveBlock;
    number: number;
    label: string;
    pos: Vec3;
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
        params.block,
        sightline.underOverhang,
      ),
      acousticZone: classifyAcousticZone(
        params.tierId,
        params.rowIndex,
        sightline.underOverhang,
      ),
    });
  };

  // 1. STALLS (28 rows A–Z, AA, BB — exact 1,903 seats)
  const stallsRowLabels = [
    'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N',
    'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', 'AA', 'BB',
  ];
  const stallsCounts: ReadonlyArray<readonly [number, number, number, number, number]> = [
    [8, 12, 16, 12, 8], // A (56)
    [8, 12, 16, 12, 8], // B (56)
    [8, 12, 16, 12, 8], // C (56)
    [10, 13, 18, 13, 10], // D (64)
    [10, 13, 18, 13, 10], // E (64)
    [10, 13, 18, 13, 10], // F (64)
    [11, 14, 20, 14, 11], // G (70)
    [11, 14, 20, 14, 11], // H (70)
    [11, 14, 20, 14, 11], // I (70)
    [11, 14, 20, 14, 11], // J (70)
    [12, 15, 22, 15, 12], // K (76)
    [12, 15, 22, 15, 12], // L (76)
    [12, 15, 22, 15, 12], // M (76)
    [12, 15, 22, 15, 12], // N (76)
    [12, 15, 22, 15, 12], // O (76)
    [12, 15, 22, 15, 12], // P (76)
    [12, 15, 22, 15, 12], // Q (76)
    [12, 15, 22, 15, 12], // R (76)
    [12, 15, 22, 15, 12], // S (76)
    [12, 15, 22, 15, 12], // T (76)
    [11, 14, 20, 14, 11], // U (70)
    [11, 14, 20, 14, 11], // V (70)
    [11, 14, 20, 14, 11], // W (70)
    [11, 14, 20, 14, 11], // X (70)
    [9, 13, 18, 13, 9], // Y (62)
    [9, 13, 18, 13, 9], // Z (62)
    [7, 11, 16, 11, 7], // AA (52)
    [6, 10, 15, 10, 6], // BB (47)
  ];

  stallsCounts.forEach((counts, rowIndex) => {
    const row = stallsRowLabels[rowIndex]!;
    const baseZ = 2.6 + rowIndex * 0.94;
    const floorY = 0.095 * rowIndex + 0.0018 * rowIndex * rowIndex;
    const entries = makeMultiBlockRowPositions<FiveBlock>(
      [
        { block: 'FL', count: counts[0] },
        { block: 'L', count: counts[1] },
        { block: 'C', count: counts[2] },
        { block: 'R', count: counts[3] },
        { block: 'FR', count: counts[4] },
      ],
      0.52,
      0.95,
    );

    for (const e of entries) {
      const curveZ = -0.0022 * e.x * e.x;
      pushSeat({
        id: `ST-${row}-${padSeatNumber(e.seatNum)}`,
        tierId: 'stalls',
        sectionId: `ST-${e.block}`,
        sectionLabel: blockLabel('Stalls', e.block),
        row,
        rowIndex,
        block: e.block,
        number: e.seatNum,
        label: `Stalls Row ${row} Seat ${e.seatNum}`,
        pos: { x: e.x, y: floorY, z: baseZ + curveZ },
      });
    }
  });

  // 2. CIRCLE 1 (24 rows A–X — exact 1,812 seats)
  const c1Balcony = BALCONIES[0]!;
  const c1Counts: ReadonlyArray<readonly [number, number, number, number, number]> = [
    [11, 15, 22, 15, 11], // A (74)
    [11, 15, 22, 15, 11], // B (74)
    [11, 15, 22, 15, 11], // C (74)
    [11, 15, 22, 15, 11], // D (74)
    [11, 15, 22, 15, 11], // E (74)
    [12, 16, 24, 16, 12], // F (80)
    [12, 16, 24, 16, 12], // G (80)
    [12, 16, 24, 16, 12], // H (80)
    [12, 16, 24, 16, 12], // I (80)
    [12, 16, 24, 16, 12], // J (80)
    [12, 16, 24, 16, 12], // K (80)
    [12, 16, 24, 16, 12], // L (80)
    [12, 16, 24, 16, 12], // M (80)
    [12, 16, 24, 16, 12], // N (80)
    [12, 16, 24, 16, 12], // O (80)
    [12, 16, 24, 16, 12], // P (80)
    [11, 15, 22, 15, 11], // Q (74)
    [11, 15, 22, 15, 11], // R (74)
    [11, 15, 22, 15, 11], // S (74)
    [11, 15, 22, 15, 11], // T (74)
    [11, 15, 22, 15, 11], // U (74)
    [10, 14, 20, 14, 10], // V (68)
    [10, 14, 20, 14, 10], // W (68)
    [8, 12, 16, 12, 8], // X (56)
  ];

  c1Counts.forEach((counts, rowIndex) => {
    const row = String.fromCharCode(65 + rowIndex);
    const baseZ = 21.8 + rowIndex * 0.94;
    const entries = makeMultiBlockRowPositions<FiveBlock>(
      [
        { block: 'FL', count: counts[0] },
        { block: 'L', count: counts[1] },
        { block: 'C', count: counts[2] },
        { block: 'R', count: counts[3] },
        { block: 'FR', count: counts[4] },
      ],
      0.52,
      0.95,
    );

    for (const e of entries) {
      const z = baseZ - 0.0018 * e.x * e.x;
      const floorY = computeBalconyDeckY(c1Balcony, z);
      pushSeat({
        id: `C1-${row}-${padSeatNumber(e.seatNum)}`,
        tierId: 'circle-1',
        sectionId: `C1-${e.block}`,
        sectionLabel: blockLabel('Circle 1', e.block),
        row,
        rowIndex,
        block: e.block,
        number: e.seatNum,
        label: `Circle 1 Row ${row} Seat ${e.seatNum}`,
        pos: { x: e.x, y: floorY, z },
      });
    }
  });

  // 3. CIRCLE 2 (20 rows A–T — exact 1,427 seats)
  const c2Balcony = BALCONIES[1]!;
  const c2Counts: ReadonlyArray<readonly [number, number, number, number, number]> = [
    [12, 15, 24, 15, 12], // A (78)
    [12, 15, 24, 15, 12], // B (78)
    [12, 15, 24, 15, 12], // C (78)
    [12, 15, 24, 15, 12], // D (78)
    [12, 15, 24, 15, 12], // E (78)
    [12, 15, 24, 15, 12], // F (78)
    [12, 15, 24, 15, 12], // G (78)
    [12, 15, 24, 15, 12], // H (78)
    [11, 14, 22, 14, 11], // I (72)
    [11, 14, 22, 14, 11], // J (72)
    [11, 14, 22, 14, 11], // K (72)
    [11, 14, 22, 14, 11], // L (72)
    [11, 14, 22, 14, 11], // M (72)
    [11, 14, 22, 14, 11], // N (72)
    [11, 14, 22, 14, 11], // O (72)
    [9, 13, 20, 13, 9], // P (64)
    [9, 13, 20, 13, 9], // Q (64)
    [9, 13, 20, 13, 9], // R (64)
    [8, 12, 18, 12, 8], // S (58)
    [6, 11, 15, 11, 6], // T (49)
  ];

  c2Counts.forEach((counts, rowIndex) => {
    const row = String.fromCharCode(65 + rowIndex);
    const baseZ = 31.4 + rowIndex * 0.96;
    const entries = makeMultiBlockRowPositions<FiveBlock>(
      [
        { block: 'FL', count: counts[0] },
        { block: 'L', count: counts[1] },
        { block: 'C', count: counts[2] },
        { block: 'R', count: counts[3] },
        { block: 'FR', count: counts[4] },
      ],
      0.52,
      0.95,
    );

    for (const e of entries) {
      const z = baseZ - 0.0018 * e.x * e.x;
      const floorY = computeBalconyDeckY(c2Balcony, z);
      pushSeat({
        id: `C2-${row}-${padSeatNumber(e.seatNum)}`,
        tierId: 'circle-2',
        sectionId: `C2-${e.block}`,
        sectionLabel: blockLabel('Circle 2', e.block),
        row,
        rowIndex,
        block: e.block,
        number: e.seatNum,
        label: `Circle 2 Row ${row} Seat ${e.seatNum}`,
        pos: { x: e.x, y: floorY, z },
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
        'Sweeping 5-block main auditorium floor with VIP front concert rows and rear seats beneath Circle 1.',
      seatCount: countByTier('stalls'),
    },
    {
      id: 'circle-1',
      name: 'Circle 1',
      shortCode: 'C1',
      levelIndex: 1,
      description:
        'First cantilevered horseshoe balcony balancing crisp L-Acoustics line-array projection with commanding stage sightlines.',
      seatCount: countByTier('circle-1'),
    },
    {
      id: 'circle-2',
      name: 'Circle 2',
      shortCode: 'C2',
      levelIndex: 2,
      description:
        'Upper grand balcony with steep raking keeping even the back row within 58 m of the proscenium stage.',
      seatCount: countByTier('circle-2'),
    },
  ];

  return {
    id: 'the-star-theatre',
    name: 'The Star Theatre',
    city: 'Singapore',
    country: 'Singapore',
    enclosureType: 'enclosed-hall',
    architectureStyle: '5,142-Seat Horseshoe Performing Arts & Concert Theatre',
    acousticsDesigner: 'Artec Consultants & Aedas (Andrew Bromberg, 2012)',
    officialUrl: 'https://www.thestar.sg/the-star-theatre/',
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
    defaultSeatId: 'ST-K-38',
    seats,
  };
}
