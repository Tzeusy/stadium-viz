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
  widthM: 29.0,
  minZM: -18.0,
  maxZM: 29.5,
  ceilingHeightM: 27.0,
  hallVolumeM3: 16500,
  reverbChamberVolumeM3: 0,
});

const HALF_W = DIMENSIONS.widthM / 2;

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

/** 3 elevated curved European horseshoe Circle galleries with stepped side boxes. */
const BALCONIES: readonly BalconySpec[] = deepFreeze([
  {
    tierId: 'circle-1',
    frontZ: 17.4,
    rearZ: 27.6,
    frontY: 5.7,
    rearY: 10.2,
    soffitFrontY: 5.25,
    soffitRearY: 8.9,
    frontCurveDepthM: 2.2,
    parapetHeightM: 0.66,
    sideParapetHeightM: 0.76,
    railHeightM: 1.15,
    sideRailHeightM: 1.30,
    hasSideGalleries: true,
    sideInnerX: 11.4,
    sideOuterX: 14.1,
    sideStartZ: 1.4,
    sideEndZ: 16.0,
    sideFrontY: 5.7,
    sideRearY: 7.9,
    sideSoffitY: 5.25,
  },
  {
    tierId: 'circle-2',
    frontZ: 19.2,
    rearZ: 28.4,
    frontY: 10.8,
    rearY: 16.9,
    soffitFrontY: 10.35,
    soffitRearY: 15.3,
    frontCurveDepthM: 2.2,
    parapetHeightM: 0.66,
    sideParapetHeightM: 0.74,
    railHeightM: 1.10,
    sideRailHeightM: 1.40,
    hasSideGalleries: true,
    sideInnerX: 11.4,
    sideOuterX: 14.1,
    sideStartZ: 1.4,
    sideEndZ: 17.8,
    sideFrontY: 10.8,
    sideRearY: 13.3,
    sideSoffitY: 10.35,
  },
  {
    tierId: 'circle-3',
    frontZ: 21.0,
    rearZ: 28.8,
    frontY: 16.4,
    rearY: 24.0,
    soffitFrontY: 15.95,
    soffitRearY: 22.2,
    frontCurveDepthM: 2.2,
    parapetHeightM: 0.70,
    sideParapetHeightM: 0.66,
    railHeightM: 1.12,
    sideRailHeightM: 1.56,
    hasSideGalleries: true,
    sideInnerX: 11.4,
    sideOuterX: 14.1,
    sideStartZ: 2.4,
    sideEndZ: 19.6,
    sideFrontY: 16.4,
    sideRearY: 19.8,
    sideSoffitY: 15.95,
  },
]);

const ARCHITECTURE_PROFILE: VenueArchitectureProfile = deepFreeze({
  wallTreatment: 'timber-louvres',
  stageShape: 'proscenium',
  rearStageFeature: 'proscenium-curtain',
  prosceniumHeightM: 14.0,
  orchestraPit: {
    depthM: 2.3,
    recessedY: -1.6,
    widthM: 14.0,
  },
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
    absorption: [0.09, 0.08, 0.07, 0.07, 0.08, 0.1],
    scattering: 0.44,
  },
  ceiling: {
    absorption: [0.06, 0.05, 0.05, 0.06, 0.07, 0.08],
    scattering: 0.3,
  },
  floor: {
    absorption: [0.34, 0.42, 0.5, 0.54, 0.56, 0.54],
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
    tierId === 'stalls' || tierId === 'foyer-stalls'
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
    HALF_W,
  );

  let quality: SightlineQuality;
  let note: string;

  if (isSideGallery) {
    quality = 'side-angle';
    note = underOverhang
      ? `Horseshoe side box (${clearanceM?.toFixed(2)} m below upper gallery slab) with intimate angled sightline to stage and orchestra pit.`
      : 'Upper horseshoe side box with elevated angled sightline to proscenium stage and orchestra pit.';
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
): PriceCategory {
  if (tierId === 'stalls') {
    if (rowIndex >= 2 && rowIndex <= 13 && isCenter) return 'CAT1';
    return 'CAT2';
  }
  if (tierId === 'foyer-stalls') {
    return isCenter && rowIndex <= 2 ? 'CAT3' : 'CAT4';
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
): AcousticZone {
  if (tierId === 'stalls') {
    return rowIndex < 7 ? 'stalls-front' : 'stalls-mid';
  }
  if (tierId === 'foyer-stalls') {
    return 'foyer-stalls-under-balcony';
  }
  return isSideGallery ? `${tierId}-side-box` : `${tierId}-center`;
}

/**
 * Esplanade Theatre, Singapore (exact official 4-level lyric theatre capacity:
 * 578 Stalls + 208 Foyer Stalls + 424 Circle 1 + 394 Circle 2 + 344 Circle 3 = 1,948 seats).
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
      ),
      acousticZone: classifyAcousticZone(
        params.tierId,
        params.rowIndex,
        params.isSideGallery,
      ),
    });
  };

  const c1Balcony = BALCONIES[0]!;
  const stallsCurveOffsetZ = (x: number): number =>
    balconyFrontZAtX(c1Balcony, x, HALF_W) - c1Balcony.frontZ;

  // 1. STALLS (Rows AA, BB, A–N, 16 open rows in front of Circle 1 overhang = exact 578 seats)
  const stallsLayout: Array<{ row: string; l: number; c: number; r: number }> = [
    { row: 'AA', l: 7, c: 16, r: 7 },
    { row: 'BB', l: 7, c: 16, r: 7 },
    { row: 'A', l: 8, c: 18, r: 8 },
    { row: 'B', l: 8, c: 18, r: 8 },
    { row: 'C', l: 8, c: 18, r: 8 },
    { row: 'D', l: 10, c: 18, r: 10 },
    { row: 'E', l: 10, c: 18, r: 10 },
    { row: 'F', l: 10, c: 18, r: 10 },
    { row: 'G', l: 10, c: 18, r: 10 },
    { row: 'H', l: 10, c: 18, r: 10 },
    { row: 'I', l: 10, c: 18, r: 10 },
    { row: 'J', l: 10, c: 18, r: 10 },
    { row: 'K', l: 10, c: 18, r: 10 },
    { row: 'L', l: 10, c: 18, r: 10 },
    { row: 'M', l: 10, c: 18, r: 10 },
    { row: 'N', l: 9, c: 18, r: 9 },
  ];

  stallsLayout.forEach((spec, rowIndex) => {
    const baseZ = 2.6 + rowIndex * 0.9;
    const floorY = 0.1 * rowIndex + 0.002 * rowIndex * rowIndex;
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
      const z = baseZ + stallsCurveOffsetZ(e.x);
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
        pos: { x: e.x, y: floorY, z },
        isCenter: e.block === 'C',
        isSideGallery: false,
      });
    }
  });

  // 2. FOYER STALLS (Rows O–T, 6 rear ground rows strictly beneath Circle 1 overhang = exact 208 seats)
  const foyerLayout: Array<{ row: string; l: number; c: number; r: number }> = [
    { row: 'O', l: 10, c: 18, r: 10 },
    { row: 'P', l: 10, c: 18, r: 10 },
    { row: 'Q', l: 10, c: 18, r: 10 },
    { row: 'R', l: 9, c: 18, r: 9 },
    { row: 'S', l: 8, c: 16, r: 8 },
    { row: 'T', l: 6, c: 14, r: 6 },
  ];

  foyerLayout.forEach((spec, rowIndex) => {
    const baseZ = 17.85 + rowIndex * 0.92;
    const floorY = 2.15 + rowIndex * 0.17;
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
      const z = baseZ + stallsCurveOffsetZ(e.x);
      const sectionLabel =
        e.block === 'L'
          ? 'Foyer Stalls Left'
          : e.block === 'C'
            ? 'Foyer Stalls Center'
            : 'Foyer Stalls Right';
      pushSeat({
        id: `FS-${spec.row}-${padSeatNumber(e.seatNum)}`,
        tierId: 'foyer-stalls',
        sectionId: `FS-${e.block}`,
        sectionLabel,
        row: spec.row,
        rowIndex,
        number: e.seatNum,
        label: `Foyer Stalls Row ${spec.row} Seat ${e.seatNum}`,
        pos: { x: e.x, y: floorY, z },
        isCenter: e.block === 'C',
        isSideGallery: false,
      });
    }
  });

  const buildHorseshoeCircle = (cfg: {
    tierId: 'circle-1' | 'circle-2' | 'circle-3';
    shortCode: 'C1' | 'C2' | 'C3';
    tierLabel: string;
    boxLabelPrefix: string;
    balcony: BalconySpec;
    rearRows: Array<{ row: string; l: number; c: number; r: number }>;
    seatPitchM: number;
    aisleWidthM: number;
    rowStartOffsetM: number;
    rowStepZM: number;
    sideRowALabel: string;
    sideRowBLabel: string;
    sideRowACount: number;
    sideRowBCount: number;
    sideInsetAM: number;
    sideInsetBM: number;
  }): void => {
    cfg.rearRows.forEach((spec, rowIndex) => {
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
        const localFrontZ = balconyFrontZAtX(cfg.balcony, e.x, HALF_W);
        const z = localFrontZ + cfg.rowStartOffsetM + rowIndex * cfg.rowStepZM;
        const floorY = computeBalconyDeckY(cfg.balcony, z, e.x, HALF_W);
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
      { side: 'L', sign: -1, label: `${cfg.boxLabelPrefix} Left` },
      { side: 'R', sign: 1, label: `${cfg.boxLabelPrefix} Right` },
    ];

    const zStartA = cfg.balcony.sideStartZ + 0.5;
    const zEndA = cfg.balcony.sideEndZ - 0.8;
    const zStartB = zStartA + 0.45;
    const zEndB = zEndA - 0.45;

    for (const sc of sideConfigs) {
      const absXA = cfg.balcony.sideInnerX + cfg.sideInsetAM;
      const absXB = cfg.balcony.sideInnerX + cfg.sideInsetBM;
      const rows = [
        {
          row: cfg.sideRowALabel,
          rowIndex: 0,
          count: cfg.sideRowACount,
          x: sc.sign * absXA,
          y: computeSideGalleryDeckY(cfg.balcony, absXA),
          z0: zStartA,
          z1: zEndA,
        },
        {
          row: cfg.sideRowBLabel,
          rowIndex: 1,
          count: cfg.sideRowBCount,
          x: sc.sign * absXB,
          y: computeSideGalleryDeckY(cfg.balcony, absXB),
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

  // 3. CIRCLE 1 (340 rear [AA, BB, A–G] + 84 Premier Boxes = exact 424 seats)
  buildHorseshoeCircle({
    tierId: 'circle-1',
    shortCode: 'C1',
    tierLabel: 'Circle 1',
    boxLabelPrefix: 'Premier Boxes',
    balcony: BALCONIES[0]!,
    rearRows: [
      { row: 'AA', l: 10, c: 18, r: 10 },
      { row: 'BB', l: 10, c: 18, r: 10 },
      { row: 'A', l: 10, c: 18, r: 10 },
      { row: 'B', l: 10, c: 18, r: 10 },
      { row: 'C', l: 10, c: 18, r: 10 },
      { row: 'D', l: 10, c: 18, r: 10 },
      { row: 'E', l: 10, c: 18, r: 10 },
      { row: 'F', l: 10, c: 18, r: 10 },
      { row: 'G', l: 9, c: 18, r: 9 },
    ],
    seatPitchM: 0.53,
    aisleWidthM: 0.95,
    rowStartOffsetM: 0.78,
    rowStepZM: 0.96,
    sideRowALabel: 'A',
    sideRowBLabel: 'B',
    sideRowACount: 22,
    sideRowBCount: 20,
    sideInsetAM: 0.72,
    sideInsetBM: 1.62,
  });

  // 4. CIRCLE 2 (306 rear [AA–HH] + 88 Esplanade Boxes [AA–BB] = exact 394 seats; unified double-letter rows)
  buildHorseshoeCircle({
    tierId: 'circle-2',
    shortCode: 'C2',
    tierLabel: 'Circle 2',
    boxLabelPrefix: 'Esplanade Boxes',
    balcony: BALCONIES[1]!,
    rearRows: [
      { row: 'AA', l: 10, c: 19, r: 10 },
      { row: 'BB', l: 10, c: 19, r: 10 },
      { row: 'CC', l: 10, c: 19, r: 10 },
      { row: 'DD', l: 10, c: 19, r: 10 },
      { row: 'EE', l: 10, c: 19, r: 10 },
      { row: 'FF', l: 10, c: 19, r: 10 },
      { row: 'GG', l: 10, c: 17, r: 10 },
      { row: 'HH', l: 9, c: 17, r: 9 },
    ],
    seatPitchM: 0.52,
    aisleWidthM: 0.92,
    rowStartOffsetM: 0.78,
    rowStepZM: 0.96,
    sideRowALabel: 'AA',
    sideRowBLabel: 'BB',
    sideRowACount: 23,
    sideRowBCount: 21,
    sideInsetAM: 0.72,
    sideInsetBM: 1.6,
  });

  // 5. CIRCLE 3 (264 rear [AA–GG] + 80 Circle 3 Boxes [AA–BB] = exact 344 seats)
  buildHorseshoeCircle({
    tierId: 'circle-3',
    shortCode: 'C3',
    tierLabel: 'Circle 3',
    boxLabelPrefix: 'Circle 3 Boxes',
    balcony: BALCONIES[2]!,
    rearRows: [
      { row: 'AA', l: 10, c: 18, r: 10 },
      { row: 'BB', l: 10, c: 18, r: 10 },
      { row: 'CC', l: 10, c: 18, r: 10 },
      { row: 'DD', l: 10, c: 18, r: 10 },
      { row: 'EE', l: 10, c: 18, r: 10 },
      { row: 'FF', l: 10, c: 18, r: 10 },
      { row: 'GG', l: 9, c: 18, r: 9 },
    ],
    seatPitchM: 0.53,
    aisleWidthM: 0.95,
    rowStartOffsetM: 0.78,
    rowStepZM: 0.96,
    sideRowALabel: 'AA',
    sideRowBLabel: 'BB',
    sideRowACount: 21,
    sideRowBCount: 19,
    sideInsetAM: 0.72,
    sideInsetBM: 1.56,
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
        'Open main raked opera-house floor (rows AA–N) facing Singapore’s largest proscenium stage and orchestra pit.',
      seatCount: countByTier('stalls'),
    },
    {
      id: 'foyer-stalls',
      name: 'Foyer Stalls',
      shortCode: 'FS',
      levelIndex: 0,
      description:
        'Rear ground-level stalls (rows O–T) sheltered beneath the curved Circle 1 horseshoe overhang with step-free foyer access.',
      seatCount: countByTier('foyer-stalls'),
    },
    {
      id: 'circle-1',
      name: 'Circle 1',
      shortCode: 'C1',
      levelIndex: 1,
      description:
        'First curved European horseshoe balcony (rows AA–G) and Premier Boxes with ideal proscenium framing.',
      seatCount: countByTier('circle-1'),
    },
    {
      id: 'circle-2',
      name: 'Circle 2',
      shortCode: 'C2',
      levelIndex: 2,
      description:
        'Second elevated horseshoe gallery and Esplanade Boxes (unified double-letter rows AA–HH).',
      seatCount: countByTier('circle-2'),
    },
    {
      id: 'circle-3',
      name: 'Circle 3',
      shortCode: 'C3',
      levelIndex: 3,
      description:
        'Top grand horseshoe balcony and Circle 3 Boxes (rows AA–GG) with steeply raked sightlines across the entire stage.',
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
    defaultSeatId: 'ST-H-19',
    seats,
  };
}
