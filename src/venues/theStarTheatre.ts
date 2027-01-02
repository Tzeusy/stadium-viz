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
  widthM: 58.0,
  minZM: -16.0,
  maxZM: 45.0,
  ceilingHeightM: 32.5,
  hallVolumeM3: 56000,
  reverbChamberVolumeM3: 0,
});

const HALF_W = DIMENSIONS.widthM / 2;

const STAGE_FOCUS: Vec3 = deepFreeze({ x: 0, y: 2.8, z: -6.5 });

const STAGE: StageSpec = deepFreeze({
  widthM: 26.0,
  depthM: 12.5,
  heightM: 1.4,
  frontEdgeZ: -2.0,
  focusPoint: STAGE_FOCUS,
  orchestraSources: [
    {
      id: 'star-orch-l',
      label: 'Symphonic Strings Left',
      position: { x: -5.5, y: 2.35, z: -6.0 },
      direction: normalizeVec3({ x: 0.22, y: 0.16, z: 0.96 }),
      directivityExponent: 0.6,
      weight: 0.33,
      pan: -0.62,
    },
    {
      id: 'star-orch-c',
      label: 'Center Stage Ensemble',
      position: { x: 0.0, y: 2.5, z: -7.8 },
      direction: normalizeVec3({ x: 0.0, y: 0.16, z: 0.987 }),
      directivityExponent: 0.7,
      weight: 0.34,
      pan: 0.0,
    },
    {
      id: 'star-orch-r',
      label: 'Cellos & Brass Right',
      position: { x: 5.5, y: 2.35, z: -6.0 },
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
      position: { x: 0.0, y: 2.5, z: -5.2 },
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

/**
 * Sweeping curved two-level cantilevered horseshoe balconies:
 * - Circle 1 includes flanking Stage Wing Boxes (Box A–D) on side gallery wings
 *   plus 7 curved horseshoe sections (G, H, J, K, L, M, N).
 * - Circle 2 is a steep curved upper horseshoe (sections P–V) keeping the back
 *   row within 56.5 m of stage focus with positive ISO C-values throughout.
 */
const BALCONIES: readonly BalconySpec[] = deepFreeze([
  {
    tierId: 'circle-1',
    frontZ: 17.5,
    rearZ: 36.5,
    frontY: 6.2,
    rearY: 15.6,
    soffitFrontY: 5.75,
    soffitRearY: 12.6,
    frontCurveDepthM: 4.0,
    parapetHeightM: 0.66,
    sideParapetHeightM: 0.80,
    railHeightM: 1.14,
    sideRailHeightM: 1.40,
    hasSideGalleries: true,
    sideInnerX: 23.2,
    sideOuterX: 28.2,
    sideStartZ: 2.0,
    sideEndZ: 15.0,
    sideFrontY: 6.2,
    sideRearY: 10.2,
    sideSoffitY: 5.75,
  },
  {
    tierId: 'circle-2',
    frontZ: 27.2,
    rearZ: 43.2,
    frontY: 16.4,
    rearY: 28.6,
    soffitFrontY: 15.9,
    soffitRearY: 25.0,
    frontCurveDepthM: 4.2,
    parapetHeightM: 0.68,
    sideParapetHeightM: 0.68,
    railHeightM: 1.12,
    hasSideGalleries: false,
    sideInnerX: 28.2,
    sideOuterX: 28.2,
    sideStartZ: 27.2,
    sideEndZ: 27.2,
    sideFrontY: 16.4,
    sideRearY: 16.4,
    sideSoffitY: 15.9,
  },
]);

const ARCHITECTURE_PROFILE: VenueArchitectureProfile = deepFreeze({
  wallTreatment: 'sculpted-theatre',
  stageShape: 'proscenium',
  rearStageFeature: 'led-wall',
  prosceniumHeightM: 12.5,
  palette: {
    shellHex: '#151216',
    woodPrimaryHex: '#8a5b3a',
    woodAccentHex: '#462d20',
    seatFabricHex: '#821c2d',
    metalRailHex: '#d4ae6a',
    stageFloorHex: '#282226',
  },
});

/** 6-band octave absorption [125, 250, 500, 1k, 2k, 4k Hz] for Artec-tuned concert & performing arts theatre. */
const SURFACE_MATERIALS: VenueSurfaceMaterials = deepFreeze({
  stage: {
    absorption: [0.14, 0.12, 0.1, 0.1, 0.11, 0.12],
    scattering: 0.22,
  },
  walls: {
    absorption: [0.1, 0.11, 0.12, 0.12, 0.13, 0.15],
    scattering: 0.48,
  },
  ceiling: {
    absorption: [0.08, 0.09, 0.09, 0.1, 0.11, 0.12],
    scattering: 0.36,
  },
  floor: {
    absorption: [0.36, 0.44, 0.52, 0.56, 0.58, 0.56],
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

type StallsSectionCode = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
type C1SectionCode = 'G' | 'H' | 'J' | 'K' | 'L' | 'M' | 'N';
type C2SectionCode = 'P' | 'Q' | 'R' | 'S' | 'T' | 'U' | 'V';
type StarSectionCode = StallsSectionCode | C1SectionCode | C2SectionCode | 'BX';

const STALLS_SECTION_LABELS: Readonly<Record<StallsSectionCode, string>> = {
  A: 'Stalls Section A (Front Left)',
  B: 'Stalls Section B (Front Center)',
  C: 'Stalls Section C (Front Right)',
  D: 'Stalls Section D (Rear Left)',
  E: 'Stalls Section E (Rear Center)',
  F: 'Stalls Section F (Rear Right)',
};

const C1_SECTION_LABELS: Readonly<Record<C1SectionCode, string>> = {
  G: 'Circle 1 Section G (Far Left)',
  H: 'Circle 1 Section H (Left)',
  J: 'Circle 1 Section J (Inner Left)',
  K: 'Circle 1 Section K (Center)',
  L: 'Circle 1 Section L (Inner Right)',
  M: 'Circle 1 Section M (Right)',
  N: 'Circle 1 Section N (Far Right)',
};

const C2_SECTION_LABELS: Readonly<Record<C2SectionCode, string>> = {
  P: 'Circle 2 Section P (Far Left)',
  Q: 'Circle 2 Section Q (Left)',
  R: 'Circle 2 Section R (Inner Left)',
  S: 'Circle 2 Section S (Center)',
  T: 'Circle 2 Section T (Inner Right)',
  U: 'Circle 2 Section U (Right)',
  V: 'Circle 2 Section V (Far Right)',
};

function buildSightline(
  tierId: VenueTierId,
  isWingBox: boolean,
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
    HALF_W,
  );

  let quality: SightlineQuality;
  let note: string;

  if (isWingBox) {
    quality = 'side-angle';
    note =
      'Private Stage Wing Box flanking the proscenium on Circle 1 with close angled concert sightlines and direct outfill coverage.';
  } else if (underOverhang) {
    quality = 'under-balcony';
    note = `Under cantilevered curved balcony (${clearanceM?.toFixed(2)} m above eye height); focused line-array presence with shaded upper hall volume.`;
  } else if (horizontalAngleDeg > 36) {
    quality = 'side-angle';
    note =
      'Outer horseshoe wing perspective angled cleanly toward the proscenium stage and IMAG LED screens.';
  } else if (tierId === 'circle-1' || tierId === 'circle-2') {
    quality = 'elevated';
    note =
      'Elevated sweeping curved horseshoe balcony with unobstructed view of full stage production (<= 56.5 m max throw).';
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
  sectionCode: StarSectionCode,
  underOverhang: boolean,
): PriceCategory {
  if (sectionCode === 'BX') return 'CAT1';
  if (tierId === 'stalls') {
    const isCenter = sectionCode === 'B' || sectionCode === 'E';
    if (sectionCode === 'B' && rowIndex <= 13) return 'CAT1';
    if ((sectionCode === 'A' || sectionCode === 'C') && rowIndex <= 10) {
      return 'CAT1';
    }
    if (!underOverhang && isCenter) return 'CAT2';
    return isCenter ? 'CAT2' : 'CAT3';
  }
  if (tierId === 'circle-1') {
    const isInner =
      sectionCode === 'J' || sectionCode === 'K' || sectionCode === 'L';
    if (rowIndex <= 5 && sectionCode === 'K') return 'CAT1';
    if (rowIndex <= 10 && isInner) return 'CAT2';
    if (!underOverhang) return 'CAT3';
    return 'CAT4';
  }
  const isInnerC2 =
    sectionCode === 'R' || sectionCode === 'S' || sectionCode === 'T';
  if (rowIndex <= 4 && isInnerC2) return 'CAT3';
  if (rowIndex <= 11) return 'CAT4';
  return 'CAT5';
}

function classifyAcousticZone(
  tierId: VenueTierId,
  rowIndex: number,
  isWingBox: boolean,
  underOverhang: boolean,
): AcousticZone {
  if (isWingBox) return 'circle1-wing-box';
  if (tierId === 'stalls') {
    if (underOverhang) return 'stalls-under-circle1';
    return rowIndex < 14 ? 'stalls-vip-front' : 'stalls-mid';
  }
  if (tierId === 'circle-1') {
    return underOverhang ? 'circle1-under-circle2' : 'circle1-front';
  }
  return 'circle2-upper';
}

/**
 * The Star Theatre at The Star Performing Arts Centre, Singapore
 * (exact 1:1 published capacity: 1,903 Stalls [Sections A–F] + 1,812 Circle 1
 * [Box A–D & Sections G–N] + 1,427 Circle 2 [Sections P–V] = 5,142 seats).
 */
export function createTheStarTheatre(): VenueDefinition {
  const seats: Seat[] = [];
  let nextIndex = 0;

  const pushSeat = (params: {
    id: string;
    tierId: VenueTierId;
    sectionId: string;
    sectionLabel: string;
    sectionCode: StarSectionCode;
    row: string;
    rowIndex: number;
    number: number;
    label: string;
    pos: Vec3;
    isWingBox: boolean;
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
      params.isWingBox,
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
        params.sectionCode,
        sightline.underOverhang,
      ),
      acousticZone: classifyAcousticZone(
        params.tierId,
        params.rowIndex,
        params.isWingBox,
        sightline.underOverhang,
      ),
    });
  };

  // 1. STALLS (27 rows: Front AA, BB, A–L [Sections A/B/C] + Rear M–Y [Sections D/E/F] = exact 1,903 seats)
  const stallsRowLabels = [
    'AA', 'BB', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L',
    'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y',
  ];
  const stallsCounts: ReadonlyArray<readonly [number, number, number]> = [
    [18, 22, 18], // AA (58)
    [18, 22, 18], // BB (58)
    [20, 26, 20], // A (66)
    [20, 26, 20], // B (66)
    [20, 26, 20], // C (66)
    [20, 26, 20], // D (66)
    [22, 30, 22], // E (74)
    [22, 30, 22], // F (74)
    [22, 30, 22], // G (74)
    [22, 30, 22], // H (74)
    [22, 30, 22], // I (74)
    [22, 30, 22], // J (74)
    [22, 30, 22], // K (74)
    [22, 30, 22], // L (74) -- front stalls subtotal = 972
    [22, 30, 22], // M (74) -- rear stalls begin after cross-aisle
    [22, 30, 22], // N (74)
    [22, 30, 22], // O (74)
    [22, 30, 22], // P (74)
    [22, 30, 22], // Q (74)
    [22, 30, 22], // R (74)
    [22, 30, 22], // S (74)
    [22, 30, 22], // T (74)
    [22, 30, 22], // U (74)
    [22, 30, 22], // V (74)
    [20, 28, 20], // W (68)
    [19, 26, 19], // X (64)
    [17, 25, 17], // Y (59) -- rear stalls subtotal = 931; total = 1,903
  ];

  stallsCounts.forEach((counts, rowIndex) => {
    const row = stallsRowLabels[rowIndex]!;
    const isRearBlock = rowIndex >= 14;
    const crossAisleOffset = isRearBlock ? 0.8 : 0;
    const crossAisleLiftY = isRearBlock ? 0.16 : 0;
    const baseZ = 2.0 + rowIndex * 0.88 + crossAisleOffset;
    const floorY =
      0.105 * rowIndex + 0.0014 * rowIndex * rowIndex + crossAisleLiftY;

    const blocks: readonly { block: StallsSectionCode; count: number }[] =
      isRearBlock
        ? [
            { block: 'D', count: counts[0] },
            { block: 'E', count: counts[1] },
            { block: 'F', count: counts[2] },
          ]
        : [
            { block: 'A', count: counts[0] },
            { block: 'B', count: counts[1] },
            { block: 'C', count: counts[2] },
          ];

    const entries = makeMultiBlockRowPositions<StallsSectionCode>(
      blocks,
      0.52,
      1.05,
    );

    for (const e of entries) {
      const curveZ = -0.0032 * e.x * e.x;
      pushSeat({
        id: `ST-${row}-${padSeatNumber(e.seatNum)}`,
        tierId: 'stalls',
        sectionId: `ST-${e.block}`,
        sectionLabel: STALLS_SECTION_LABELS[e.block],
        sectionCode: e.block,
        row,
        rowIndex,
        number: e.seatNum,
        label: `Stalls Section ${e.block} Row ${row} Seat ${e.seatNum}`,
        pos: { x: e.x, y: floorY, z: baseZ + curveZ },
        isWingBox: false,
      });
    }
  });

  // 2. CIRCLE 1 (48 Stage Wing Box seats [Box A–D] + 1,764 curved horseshoe seats [Sections G–N] = exact 1,812 seats)
  const c1Balcony = BALCONIES[0]!;

  // 2a. Stage Wing Boxes A–D on Circle 1 side galleries (12 seats x 4 boxes = 48 seats)
  const wingBoxes: ReadonlyArray<{
    readonly sectionId: string;
    readonly label: string;
    readonly sign: -1 | 1;
    readonly zStart: number;
    readonly zEnd: number;
  }> = [
    {
      sectionId: 'BX-A',
      label: 'Box A (Left Front)',
      sign: -1,
      zStart: 2.8,
      zEnd: 7.4,
    },
    {
      sectionId: 'BX-B',
      label: 'Box B (Right Front)',
      sign: 1,
      zStart: 2.8,
      zEnd: 7.4,
    },
    {
      sectionId: 'BX-C',
      label: 'Box C (Left Rear)',
      sign: -1,
      zStart: 9.0,
      zEnd: 13.6,
    },
    {
      sectionId: 'BX-D',
      label: 'Box D (Right Rear)',
      sign: 1,
      zStart: 9.0,
      zEnd: 13.6,
    },
  ];

  const wingAbsXA = c1Balcony.sideInnerX + 0.72;
  const wingAbsXB = c1Balcony.sideInnerX + 1.72;
  const wingDeckA = computeSideGalleryDeckY(c1Balcony, wingAbsXA);
  const wingDeckB = computeSideGalleryDeckY(c1Balcony, wingAbsXB);

  for (const wb of wingBoxes) {
    const boxRows = [
      {
        row: 'A',
        rowIndex: 0,
        x: wb.sign * wingAbsXA,
        y: wingDeckA,
        count: 6,
      },
      {
        row: 'B',
        rowIndex: 1,
        x: wb.sign * wingAbsXB,
        y: wingDeckB,
        count: 6,
      },
    ];

    for (const r of boxRows) {
      const stepZ = (wb.zEnd - wb.zStart) / (r.count - 1);
      for (let i = 0; i < r.count; i += 1) {
        const seatNum = i + 1;
        const z = wb.zStart + i * stepZ;
        pushSeat({
          id: `${wb.sectionId}-${r.row}-${padSeatNumber(seatNum)}`,
          tierId: 'circle-1',
          sectionId: wb.sectionId,
          sectionLabel: wb.label,
          sectionCode: 'BX',
          row: r.row,
          rowIndex: r.rowIndex,
          number: seatNum,
          label: `${wb.label} Row ${r.row} Seat ${seatNum}`,
          pos: { x: r.x, y: r.y, z },
          isWingBox: true,
        });
      }
    }
  }

  // 2b. Circle 1 Curved Horseshoe (21 rows A–U, 7 sections G, H, J, K, L, M, N = exact 1,764 seats)
  const c1SectionOrder: readonly C1SectionCode[] = [
    'G', 'H', 'J', 'K', 'L', 'M', 'N',
  ];
  const c1Counts: ReadonlyArray<
    readonly [number, number, number, number, number, number, number]
  > = [
    [9, 11, 13, 18, 13, 11, 9], // A (84)
    [9, 11, 13, 18, 13, 11, 9], // B (84)
    [9, 11, 13, 18, 13, 11, 9], // C (84)
    [9, 11, 13, 18, 13, 11, 9], // D (84)
    [10, 11, 13, 18, 13, 11, 10], // E (86)
    [10, 11, 13, 18, 13, 11, 10], // F (86)
    [10, 11, 13, 18, 13, 11, 10], // G (86)
    [10, 11, 13, 18, 13, 11, 10], // H (86)
    [10, 11, 13, 18, 13, 11, 10], // I (86)
    [10, 11, 13, 18, 13, 11, 10], // J (86)
    [10, 11, 13, 18, 13, 11, 10], // K (86)
    [10, 11, 13, 18, 13, 11, 10], // L (86)
    [10, 11, 13, 18, 13, 11, 10], // M (86)
    [10, 11, 13, 18, 13, 11, 10], // N (86)
    [10, 11, 13, 18, 13, 11, 10], // O (86)
    [10, 11, 13, 18, 13, 11, 10], // P (86)
    [9, 11, 13, 18, 13, 11, 9], // Q (84)
    [9, 11, 13, 18, 13, 11, 9], // R (84)
    [9, 11, 13, 18, 13, 11, 9], // S (84)
    [8, 10, 12, 16, 12, 10, 8], // T (76)
    [7, 9, 10, 16, 10, 9, 7], // U (68) -- total = 1,764
  ];

  c1Counts.forEach((counts, rowIndex) => {
    const row = String.fromCharCode(65 + rowIndex);
    const entries = makeMultiBlockRowPositions<C1SectionCode>(
      c1SectionOrder.map((code, i) => ({ block: code, count: counts[i]! })),
      0.52,
      0.78,
    );

    for (const e of entries) {
      const localFrontZ = balconyFrontZAtX(c1Balcony, e.x, HALF_W);
      const z = localFrontZ + 0.78 + rowIndex * 0.86;
      const floorY = computeBalconyDeckY(c1Balcony, z, e.x, HALF_W);
      pushSeat({
        id: `C1-${row}-${padSeatNumber(e.seatNum)}`,
        tierId: 'circle-1',
        sectionId: `C1-${e.block}`,
        sectionLabel: C1_SECTION_LABELS[e.block],
        sectionCode: e.block,
        row,
        rowIndex,
        number: e.seatNum,
        label: `Circle 1 Section ${e.block} Row ${row} Seat ${e.seatNum}`,
        pos: { x: e.x, y: floorY, z },
        isWingBox: false,
      });
    }
  });

  // 3. CIRCLE 2 (18 rows A–R, 7 sections P, Q, R, S, T, U, V = exact 1,427 seats)
  const c2Balcony = BALCONIES[1]!;
  const c2SectionOrder: readonly C2SectionCode[] = [
    'P', 'Q', 'R', 'S', 'T', 'U', 'V',
  ];
  const c2Counts: ReadonlyArray<
    readonly [number, number, number, number, number, number, number]
  > = [
    [10, 11, 13, 16, 13, 11, 10], // A (84)
    [10, 11, 13, 16, 13, 11, 10], // B (84)
    [10, 11, 13, 16, 13, 11, 10], // C (84)
    [10, 11, 13, 16, 13, 11, 10], // D (84)
    [10, 11, 13, 16, 13, 11, 10], // E (84)
    [10, 11, 13, 16, 13, 11, 10], // F (84)
    [10, 11, 13, 16, 13, 11, 10], // G (84)
    [10, 11, 13, 16, 13, 11, 10], // H (84)
    [9, 11, 12, 16, 12, 11, 9], // I (80)
    [9, 11, 12, 16, 12, 11, 9], // J (80)
    [9, 11, 12, 16, 12, 11, 9], // K (80)
    [9, 11, 12, 16, 12, 11, 9], // L (80)
    [9, 11, 12, 16, 12, 11, 9], // M (80)
    [9, 11, 12, 16, 12, 11, 9], // N (80)
    [8, 10, 11, 16, 11, 10, 8], // O (74)
    [8, 10, 11, 16, 11, 10, 8], // P (74)
    [7, 9, 10, 14, 10, 9, 7], // Q (66)
    [6, 8, 10, 13, 10, 8, 6], // R (61) -- total = 1,427
  ];

  c2Counts.forEach((counts, rowIndex) => {
    const row = String.fromCharCode(65 + rowIndex);
    const entries = makeMultiBlockRowPositions<C2SectionCode>(
      c2SectionOrder.map((code, i) => ({ block: code, count: counts[i]! })),
      0.52,
      0.78,
    );

    for (const e of entries) {
      const localFrontZ = balconyFrontZAtX(c2Balcony, e.x, HALF_W);
      const z = localFrontZ + 0.78 + rowIndex * 0.86;
      const floorY = computeBalconyDeckY(c2Balcony, z, e.x, HALF_W);
      pushSeat({
        id: `C2-${row}-${padSeatNumber(e.seatNum)}`,
        tierId: 'circle-2',
        sectionId: `C2-${e.block}`,
        sectionLabel: C2_SECTION_LABELS[e.block],
        sectionCode: e.block,
        row,
        rowIndex,
        number: e.seatNum,
        label: `Circle 2 Section ${e.block} Row ${row} Seat ${e.seatNum}`,
        pos: { x: e.x, y: floorY, z },
        isWingBox: false,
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
        'Sweeping main auditorium floor organized into front Sections A–C (rows AA–L) and rear Sections D–F (rows M–Y).',
      seatCount: countByTier('stalls'),
    },
    {
      id: 'circle-1',
      name: 'Circle 1',
      shortCode: 'C1',
      levelIndex: 1,
      description:
        'First curved horseshoe balcony (Sections G–N) flanked by four private Stage Wing Boxes (Box A–D).',
      seatCount: countByTier('circle-1'),
    },
    {
      id: 'circle-2',
      name: 'Circle 2',
      shortCode: 'C2',
      levelIndex: 2,
      description:
        'Steeply raked upper horseshoe balcony (Sections P–V) keeping even the back row within 56.5 m of the proscenium stage.',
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
    defaultSeatId: 'ST-K-37',
    seats,
  };
}
