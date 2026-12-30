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
  widthM: 29.0,
  minZM: -18.0,
  maxZM: 29.5,
  ceilingHeightM: 24.5,
  hallVolumeM3: 26500,
  reverbChamberVolumeM3: 0,
});

const STAGE_FOCUS: Vec3 = deepFreeze({ x: 0, y: 2.3, z: -5.5 });

const STAGE: StageSpec = deepFreeze({
  widthM: 18.0,
  depthM: 14.5,
  heightM: 1.05,
  frontEdgeZ: -1.0,
  focusPoint: STAGE_FOCUS,
  orchestraSources: [
    {
      id: 'esp-th-pit-l',
      label: 'Orchestra Pit Strings Left',
      position: { x: -4.2, y: 1.75, z: -3.2 },
      direction: normalizeVec3({ x: 0.2, y: 0.25, z: 0.95 }),
      directivityExponent: 0.6,
      weight: 0.32,
      pan: -0.62,
    },
    {
      id: 'esp-th-stage-c',
      label: 'Principal Vocalist / Center Stage',
      position: { x: 0.0, y: 2.35, z: -5.2 },
      direction: normalizeVec3({ x: 0.0, y: 0.16, z: 0.987 }),
      directivityExponent: 0.72,
      weight: 0.36,
      pan: 0.0,
    },
    {
      id: 'esp-th-pit-r',
      label: 'Orchestra Pit Winds & Brass Right',
      position: { x: 4.2, y: 1.75, z: -3.2 },
      direction: normalizeVec3({ x: -0.2, y: 0.25, z: 0.95 }),
      directivityExponent: 0.6,
      weight: 0.32,
      pan: 0.62,
    },
  ],
  soloSources: [
    {
      id: 'esp-th-solo-actor',
      label: 'Downstage Dramatic Actor / Soloist',
      position: { x: 0.0, y: 2.3, z: -3.8 },
      direction: normalizeVec3({ x: 0.0, y: 0.14, z: 0.99 }),
      directivityExponent: 0.55,
      weight: 1.0,
      pan: 0.0,
    },
  ],
  paSources: [
    {
      id: 'esp-th-pa-l',
      label: 'Proscenium Line Array Left',
      position: { x: -8.6, y: 8.4, z: -0.6 },
      direction: normalizeVec3({ x: 0.12, y: -0.22, z: 0.968 }),
      directivityExponent: 1.8,
      weight: 0.5,
      pan: -0.84,
    },
    {
      id: 'esp-th-pa-r',
      label: 'Proscenium Line Array Right',
      position: { x: 8.6, y: 8.4, z: -0.6 },
      direction: normalizeVec3({ x: -0.12, y: -0.22, z: 0.968 }),
      directivityExponent: 1.8,
      weight: 0.5,
      pan: 0.84,
    },
  ],
});

/** 3 elevated European horseshoe Circle galleries with side boxes & wing seating. */
const BALCONIES: readonly BalconySpec[] = deepFreeze([
  {
    tierId: 'circle-1',
    frontZ: 16.5,
    rearZ: 27.6,
    frontY: 5.5,
    rearY: 8.6,
    soffitFrontY: 5.05,
    soffitRearY: 7.2,
    hasSideGalleries: true,
    sideInnerX: 11.4,
    sideOuterX: 14.1,
    sideStartZ: 1.2,
    sideEndZ: 16.5,
    sideFrontY: 5.5,
    sideRearY: 6.1,
    sideSoffitY: 5.05,
  },
  {
    tierId: 'circle-2',
    frontZ: 18.5,
    rearZ: 28.2,
    frontY: 10.1,
    rearY: 14.2,
    soffitFrontY: 9.65,
    soffitRearY: 12.6,
    hasSideGalleries: true,
    sideInnerX: 11.4,
    sideOuterX: 14.1,
    sideStartZ: 1.2,
    sideEndZ: 18.5,
    sideFrontY: 10.1,
    sideRearY: 10.7,
    sideSoffitY: 9.65,
  },
  {
    tierId: 'circle-3',
    frontZ: 20.4,
    rearZ: 28.8,
    frontY: 15.2,
    rearY: 20.2,
    soffitFrontY: 14.75,
    soffitRearY: 18.6,
    hasSideGalleries: true,
    sideInnerX: 11.4,
    sideOuterX: 14.1,
    sideStartZ: 2.2,
    sideEndZ: 20.4,
    sideFrontY: 15.2,
    sideRearY: 15.8,
    sideSoffitY: 14.75,
  },
]);

const ARCHITECTURE_PROFILE: VenueArchitectureProfile = deepFreeze({
  wallTreatment: 'timber-louvres',
  stageShape: 'proscenium',
  rearStageFeature: 'proscenium-curtain',
  palette: {
    shellHex: '#171112',
    woodPrimaryHex: '#945634',
    woodAccentHex: '#5e331e',
    seatFabricHex: '#8c1a28',
    metalRailHex: '#d4aa5e',
    stageFloorHex: '#3b2b22',
  },
});

/** 6-band octave absorption [125, 250, 500, 1k, 2k, 4k Hz] for lyric opera & musical horseshoe theatre. */
const SURFACE_MATERIALS: VenueSurfaceMaterials = deepFreeze({
  stage: {
    absorption: [0.16, 0.14, 0.12, 0.11, 0.12, 0.14],
    scattering: 0.24,
  },
  walls: {
    absorption: [0.12, 0.11, 0.1, 0.1, 0.11, 0.13],
    scattering: 0.44,
  },
  ceiling: {
    absorption: [0.08, 0.07, 0.07, 0.08, 0.09, 0.1],
    scattering: 0.3,
  },
  floor: {
    absorption: [0.42, 0.52, 0.62, 0.66, 0.68, 0.65],
    scattering: 0.66,
  },
  balcony: {
    absorption: [0.12, 0.11, 0.1, 0.11, 0.12, 0.14],
    scattering: 0.36,
  },
  canopy: {
    absorption: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1],
    scattering: 0.18,
  },
  reverbChamber: {
    absorption: [0.08, 0.08, 0.08, 0.09, 0.1, 0.1],
    scattering: 0.45,
  },
  banner: {
    absorption: [0.28, 0.54, 0.8, 0.88, 0.9, 0.88],
    scattering: 0.72,
  },
});

const ACOUSTIC_PRESETS: readonly AcousticPreset[] = deepFreeze([
  {
    id: 'esplanade-theatre-musical',
    name: 'Broadway Musical (PA)',
    description:
      'd&b proscenium line arrays with balanced side absorption for intelligible vocals and musical punch across all 4 tiers.',
    canopyHeightM: null,
    chamberDoorOpenness: 0,
    bannerAbsorption: 0.52,
    roofOpenRatio: 0,
    soundSourceMode: 'pa-line-array',
    targetRt60Sec: 1.24,
  },
  {
    id: 'esplanade-theatre-opera',
    name: 'Grand Opera & Ballet',
    description:
      'Open acoustic warmth with live orchestra pit and unamplified lyric projection into the European horseshoe galleries.',
    canopyHeightM: null,
    chamberDoorOpenness: 0,
    bannerAbsorption: 0.12,
    roofOpenRatio: 0,
    soundSourceMode: 'orchestra',
    targetRt60Sec: 1.54,
  },
  {
    id: 'esplanade-theatre-drama',
    name: 'Spoken Drama & Play',
    description:
      'Heavy theatrical banners deployed to tighten RT60 near 1.08 s for razor-sharp speech intelligibility.',
    canopyHeightM: null,
    chamberDoorOpenness: 0,
    bannerAbsorption: 0.78,
    roofOpenRatio: 0,
    soundSourceMode: 'solo',
    targetRt60Sec: 1.08,
  },
]);

function buildSightline(
  tierId: VenueTierId,
  isSideGallery: boolean,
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
        ? BALCONIES.slice(1)
        : tierId === 'circle-2'
          ? [BALCONIES[2]!]
          : [];

  const { underOverhang, clearanceM } = checkOverhangAgainstBalconies(
    upperBalconies,
    pos,
    eye.y,
    DIMENSIONS.widthM / 2,
  );

  let quality: SightlineQuality;
  let note: string;

  if (isSideGallery) {
    quality = 'side-angle';
    note = underOverhang
      ? `Horseshoe side gallery box (${clearanceM?.toFixed(2)} m below upper gallery slab) with intimate proscenium proximity.`
      : 'Upper horseshoe side gallery box with intimate angled sightline to stage and orchestra pit.';
  } else if (underOverhang) {
    quality = 'under-balcony';
    note = `Under horseshoe balcony overhang (${clearanceM?.toFixed(2)} m above eye height); focused direct sound with reduced overhead reverberation.`;
  } else if (tierId === 'circle-2' || tierId === 'circle-3') {
    quality = 'elevated';
    note =
      'Elevated European horseshoe panorama looking cleanly over grand scenic design and choreography.';
  } else {
    quality = 'unobstructed';
    note =
      'Unobstructed frontal sightline straight through the proscenium arch.';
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
  isSideGallery: boolean,
  underOverhang: boolean,
): PriceCategory {
  if (tierId === 'stalls') {
    if (underOverhang) return isCenter ? 'CAT3' : 'CAT4';
    if (rowIndex >= 2 && rowIndex <= 13 && isCenter) return 'CAT1';
    return 'CAT2';
  }
  if (tierId === 'circle-1') {
    if (!isSideGallery && rowIndex <= 3 && isCenter) return 'CAT1';
    return 'CAT2';
  }
  if (tierId === 'circle-2') {
    if (!isSideGallery && rowIndex <= 2 && isCenter) return 'CAT2';
    return isSideGallery ? 'CAT4' : 'CAT3';
  }
  return !isSideGallery && rowIndex <= 1 ? 'CAT4' : 'CAT5';
}

function classifyAcousticZone(
  tierId: VenueTierId,
  rowIndex: number,
  isSideGallery: boolean,
  underOverhang: boolean,
): AcousticZone {
  if (tierId === 'stalls') {
    if (underOverhang) return 'stalls-under-balcony';
    return rowIndex < 7 ? 'stalls-front' : 'stalls-mid';
  }
  return isSideGallery ? `${tierId}-side-box` : `${tierId}-center`;
}

/**
 * Esplanade Theatre, Singapore (exact 4-level lyric theatre capacity:
 * 786 Stalls + 424 Circle 1 + 396 Circle 2 + 344 Circle 3 = 1,950 seats).
 */
export function createEsplanadeTheatre(): VenueDefinition {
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
    isSideGallery: boolean;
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
      params.isSideGallery,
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
        params.isSideGallery,
        sightline.underOverhang,
      ),
      acousticZone: classifyAcousticZone(
        params.tierId,
        params.rowIndex,
        params.isSideGallery,
        sightline.underOverhang,
      ),
    });
  };

  // 1. STALLS (Rows A–V, 22 rows, exact 786 seats)
  const stallsLayout: Array<{ row: string; l: number; c: number; r: number }> = [
    { row: 'A', l: 7, c: 16, r: 7 },
    { row: 'B', l: 7, c: 16, r: 7 },
    { row: 'C', l: 8, c: 18, r: 8 },
    { row: 'D', l: 8, c: 18, r: 8 },
    { row: 'E', l: 8, c: 18, r: 8 },
    { row: 'F', l: 10, c: 18, r: 10 },
    { row: 'G', l: 10, c: 18, r: 10 },
    { row: 'H', l: 10, c: 18, r: 10 },
    { row: 'I', l: 10, c: 18, r: 10 },
    { row: 'J', l: 10, c: 18, r: 10 },
    { row: 'K', l: 10, c: 18, r: 10 },
    { row: 'L', l: 10, c: 18, r: 10 },
    { row: 'M', l: 10, c: 18, r: 10 },
    { row: 'N', l: 10, c: 18, r: 10 },
    { row: 'O', l: 10, c: 18, r: 10 },
    { row: 'P', l: 10, c: 18, r: 10 },
    { row: 'Q', l: 10, c: 18, r: 10 },
    { row: 'R', l: 9, c: 18, r: 9 },
    { row: 'S', l: 9, c: 18, r: 9 },
    { row: 'T', l: 9, c: 18, r: 9 },
    { row: 'U', l: 8, c: 16, r: 8 },
    { row: 'V', l: 7, c: 14, r: 7 },
  ];

  stallsLayout.forEach((spec, rowIndex) => {
    const baseZ = 2.4 + rowIndex * 0.94;
    const floorY = 0.08 * rowIndex + 0.0028 * rowIndex * rowIndex;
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
      const curveZ = -0.0025 * e.x * e.x;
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
        isSideGallery: false,
      });
    }
  });

  const buildHorseshoeCircle = (cfg: {
    tierId: 'circle-1' | 'circle-2' | 'circle-3';
    shortCode: 'C1' | 'C2' | 'C3';
    tierLabel: string;
    balcony: BalconySpec;
    rearRows: Array<{ row: string; l: number; c: number; r: number }>;
    seatPitchM: number;
    aisleWidthM: number;
    rowStartOffsetM: number;
    rowStepZM: number;
    sideRowACount: number;
    sideRowBCount: number;
  }): void => {
    cfg.rearRows.forEach((spec, rowIndex) => {
      const baseZ =
        cfg.balcony.frontZ + cfg.rowStartOffsetM + rowIndex * cfg.rowStepZM;
      const entries = makeMultiBlockRowPositions(
        [
          { block: 'L' as const, count: spec.l },
          { block: 'C' as const, count: spec.c },
          { block: 'R' as const, count: spec.r },
        ],
        cfg.seatPitchM,
        cfg.aisleWidthM,
      );

      for (const e of entries) {
        const z = baseZ - 0.0018 * e.x * e.x;
        const floorY = computeBalconyDeckY(cfg.balcony, z);
        pushSeat({
          id: `${cfg.shortCode}-C-${spec.row}-${padSeatNumber(e.seatNum)}`,
          tierId: cfg.tierId,
          sectionId: `${cfg.shortCode}-C`,
          sectionLabel: `${cfg.tierLabel} Center`,
          row: spec.row,
          rowIndex,
          number: e.seatNum,
          label: `${cfg.tierLabel} Row ${spec.row} Seat ${e.seatNum}`,
          pos: { x: e.x, y: floorY, z },
          isCenter: e.block === 'C',
          isSideGallery: false,
        });
      }
    });

    const sideConfigs: Array<{ side: 'L' | 'R'; sign: -1 | 1; label: string }> = [
      { side: 'L', sign: -1, label: `${cfg.tierLabel} Left Boxes` },
      { side: 'R', sign: 1, label: `${cfg.tierLabel} Right Boxes` },
    ];

    const zStartA = cfg.balcony.sideStartZ + 0.55;
    const zEndA = cfg.balcony.sideEndZ - 1.25;
    const zStartB = zStartA + 0.5;
    const zEndB = zEndA - 0.45;

    for (const sc of sideConfigs) {
      const rows = [
        {
          row: 'A',
          rowIndex: 0,
          count: cfg.sideRowACount,
          x: sc.sign * 11.95,
          y: cfg.balcony.sideFrontY,
          z0: zStartA,
          z1: zEndA,
        },
        {
          row: 'B',
          rowIndex: 1,
          count: cfg.sideRowBCount,
          x: sc.sign * 12.95,
          y: cfg.balcony.sideRearY,
          z0: zStartB,
          z1: zEndB,
        },
      ];

      for (const r of rows) {
        const span = r.z1 - r.z0;
        const stepZ = r.count > 1 ? span / (r.count - 1) : 0;
        for (let i = 0; i < r.count; i += 1) {
          const seatNum = i + 1;
          const z = r.z0 + i * stepZ;
          pushSeat({
            id: `${cfg.shortCode}-${sc.side}-${r.row}-${padSeatNumber(seatNum)}`,
            tierId: cfg.tierId,
            sectionId: `${cfg.shortCode}-${sc.side}`,
            sectionLabel: sc.label,
            row: r.row,
            rowIndex: r.rowIndex,
            number: seatNum,
            label: `${sc.label} Row ${r.row} Seat ${seatNum}`,
            pos: { x: r.x, y: r.y, z },
            isCenter: false,
            isSideGallery: true,
          });
        }
      }
    }
  };

  // 2. CIRCLE 1 (340 rear + 84 side = 424 seats)
  buildHorseshoeCircle({
    tierId: 'circle-1',
    shortCode: 'C1',
    tierLabel: 'Circle 1',
    balcony: BALCONIES[0]!,
    rearRows: [
      { row: 'A', l: 10, c: 18, r: 10 },
      { row: 'B', l: 10, c: 18, r: 10 },
      { row: 'C', l: 10, c: 18, r: 10 },
      { row: 'D', l: 10, c: 18, r: 10 },
      { row: 'E', l: 10, c: 18, r: 10 },
      { row: 'F', l: 10, c: 18, r: 10 },
      { row: 'G', l: 10, c: 18, r: 10 },
      { row: 'H', l: 10, c: 18, r: 10 },
      { row: 'I', l: 9, c: 18, r: 9 },
    ],
    seatPitchM: 0.54,
    aisleWidthM: 1.0,
    rowStartOffsetM: 0.85,
    rowStepZM: 1.07,
    sideRowACount: 22,
    sideRowBCount: 20,
  });

  // 3. CIRCLE 2 (308 rear + 88 side = 396 seats; authentic double-letter rows AA–HH)
  buildHorseshoeCircle({
    tierId: 'circle-2',
    shortCode: 'C2',
    tierLabel: 'Circle 2',
    balcony: BALCONIES[1]!,
    rearRows: [
      { row: 'AA', l: 10, c: 19, r: 10 },
      { row: 'BB', l: 10, c: 19, r: 10 },
      { row: 'CC', l: 10, c: 19, r: 10 },
      { row: 'DD', l: 10, c: 19, r: 10 },
      { row: 'EE', l: 10, c: 19, r: 10 },
      { row: 'FF', l: 10, c: 19, r: 10 },
      { row: 'GG', l: 10, c: 19, r: 10 },
      { row: 'HH', l: 9, c: 17, r: 9 },
    ],
    seatPitchM: 0.53,
    aisleWidthM: 0.95,
    rowStartOffsetM: 0.85,
    rowStepZM: 1.07,
    sideRowACount: 23,
    sideRowBCount: 21,
  });

  // 4. CIRCLE 3 (264 rear + 80 side = 344 seats)
  buildHorseshoeCircle({
    tierId: 'circle-3',
    shortCode: 'C3',
    tierLabel: 'Circle 3',
    balcony: BALCONIES[2]!,
    rearRows: [
      { row: 'A', l: 10, c: 18, r: 10 },
      { row: 'B', l: 10, c: 18, r: 10 },
      { row: 'C', l: 10, c: 18, r: 10 },
      { row: 'D', l: 10, c: 18, r: 10 },
      { row: 'E', l: 10, c: 18, r: 10 },
      { row: 'F', l: 10, c: 18, r: 10 },
      { row: 'G', l: 9, c: 18, r: 9 },
    ],
    seatPitchM: 0.54,
    aisleWidthM: 1.0,
    rowStartOffsetM: 0.85,
    rowStepZM: 1.05,
    sideRowACount: 21,
    sideRowBCount: 19,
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
        'Main raked opera-house floor facing Singapore’s largest proscenium stage and orchestra pit.',
      seatCount: countByTier('stalls'),
    },
    {
      id: 'circle-1',
      name: 'Circle 1',
      shortCode: 'C1',
      levelIndex: 1,
      description:
        'First European horseshoe balcony and Premier side boxes with ideal proscenium framing.',
      seatCount: countByTier('circle-1'),
    },
    {
      id: 'circle-2',
      name: 'Circle 2',
      shortCode: 'C2',
      levelIndex: 2,
      description:
        'Second elevated horseshoe gallery (rows AA–HH) with panoramic staging sightlines.',
      seatCount: countByTier('circle-2'),
    },
    {
      id: 'circle-3',
      name: 'Circle 3',
      shortCode: 'C3',
      levelIndex: 3,
      description:
        'Top grand horseshoe balcony offering elevated bird’s-eye views of opera, ballet, and musicals.',
      seatCount: countByTier('circle-3'),
    },
  ];

  return {
    id: 'esplanade-theatre',
    name: 'Esplanade Theatre',
    city: 'Singapore',
    country: 'Singapore',
    enclosureType: 'enclosed-hall',
    architectureStyle: '4-Level European Horseshoe Opera & Lyric Theatre',
    acousticsDesigner: 'Artec Consultants & DP Architects (2002)',
    officialUrl: 'https://www.esplanade.com/venues-and-spaces/theatre',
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
    defaultSeatId: 'ST-J-19',
    seats,
  };
}
