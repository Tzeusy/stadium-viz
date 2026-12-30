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

const SEATED_EYE_OFFSET_M = 1.18;

function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object') {
    Object.freeze(obj);
    for (const value of Object.values(obj as Record<string, unknown>)) {
      deepFreeze(value);
    }
  }
  return obj;
}

function normalizeVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len === 0) {
    throw new RangeError('Cannot normalize zero-length direction vector.');
  }
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

const DIMENSIONS: VenueDimensions = deepFreeze({
  widthM: 28.4,
  minZM: -17.5,
  maxZM: 29.0,
  ceilingHeightM: 24.0,
  hallVolumeM3: 22000,
  reverbChamberVolumeM3: 5000,
});

const STAGE_FOCUS: Vec3 = deepFreeze({ x: 0, y: 2.1, z: -4.5 });

const STAGE: StageSpec = deepFreeze({
  widthM: 27.1,
  depthM: 12.0,
  heightM: 1.05,
  frontEdgeZ: 0.0,
  focusPoint: STAGE_FOCUS,
  orchestraSources: [
    {
      id: 'orch-strings-l',
      label: 'First Violins (Stage Left)',
      position: { x: -5.4, y: 1.9, z: -3.2 },
      direction: normalizeVec3({ x: 0.25, y: 0.2, z: 0.95 }),
      directivityExponent: 0.6,
      weight: 0.3,
      pan: -0.65,
    },
    {
      id: 'orch-woodwinds-c',
      label: 'Woodwinds & Soloist (Center)',
      position: { x: 0.0, y: 2.15, z: -5.6 },
      direction: normalizeVec3({ x: 0, y: 0.18, z: 0.98 }),
      directivityExponent: 0.7,
      weight: 0.32,
      pan: 0.0,
    },
    {
      id: 'orch-cellos-r',
      label: 'Cellos & Brass (Stage Right)',
      position: { x: 5.4, y: 1.95, z: -3.4 },
      direction: normalizeVec3({ x: -0.25, y: 0.2, z: 0.95 }),
      directivityExponent: 0.6,
      weight: 0.28,
      pan: 0.65,
    },
    {
      id: 'orch-percussion-rear',
      label: 'Timpani & Organ Loft (Upstage)',
      position: { x: 0.0, y: 3.1, z: -9.6 },
      direction: normalizeVec3({ x: 0, y: 0.1, z: 0.99 }),
      directivityExponent: 0.5,
      weight: 0.1,
      pan: 0.0,
    },
  ],
  soloSources: [
    {
      id: 'solo-piano-center',
      label: 'Grand Piano / Recital Soloist',
      position: { x: -0.8, y: 1.85, z: -3.2 },
      direction: normalizeVec3({ x: 0.1, y: 0.25, z: 0.96 }),
      directivityExponent: 0.45,
      weight: 1.0,
      pan: 0.0,
    },
  ],
  paSources: [
    {
      id: 'pa-line-array-l',
      label: 'Flown Line Array Left',
      position: { x: -8.8, y: 8.6, z: -0.3 },
      direction: normalizeVec3({ x: 0.12, y: -0.24, z: 0.96 }),
      directivityExponent: 1.8,
      weight: 0.5,
      pan: -0.85,
    },
    {
      id: 'pa-line-array-r',
      label: 'Flown Line Array Right',
      position: { x: 8.8, y: 8.6, z: -0.3 },
      direction: normalizeVec3({ x: -0.12, y: -0.24, z: 0.96 }),
      directivityExponent: 1.8,
      weight: 0.5,
      pan: 0.85,
    },
  ],
});

const BALCONIES: readonly BalconySpec[] = deepFreeze([
  {
    tierId: 'circle-1',
    frontZ: 17.2,
    rearZ: 26.2,
    frontY: 5.8,
    rearY: 7.6,
    soffitFrontY: 5.4,
    soffitRearY: 6.75,
    sideInnerX: 11.35,
    sideOuterX: 13.7,
    sideStartZ: 0.8,
    sideEndZ: 17.4,
    sideFrontY: 5.8,
    sideRearY: 6.35,
    sideSoffitY: 5.4,
  },
  {
    tierId: 'circle-2',
    frontZ: 19.0,
    rearZ: 27.0,
    frontY: 9.9,
    rearY: 11.9,
    soffitFrontY: 9.5,
    soffitRearY: 10.9,
    sideInnerX: 11.35,
    sideOuterX: 13.7,
    sideStartZ: 0.6,
    sideEndZ: 19.2,
    sideFrontY: 9.9,
    sideRearY: 10.45,
    sideSoffitY: 9.5,
  },
  {
    tierId: 'circle-3',
    frontZ: 20.8,
    rearZ: 27.8,
    frontY: 14.1,
    rearY: 16.3,
    soffitFrontY: 13.7,
    soffitRearY: 15.1,
    sideInnerX: 11.35,
    sideOuterX: 13.7,
    sideStartZ: 2.0,
    sideEndZ: 21.0,
    sideFrontY: 14.1,
    sideRearY: 14.65,
    sideSoffitY: 13.7,
  },
]);

const ARCHITECTURE_PROFILE: VenueArchitectureProfile = deepFreeze({
  wallTreatment: 'timber-louvres',
  stageShape: 'semi-circular',
  rearStageFeature: 'pipe-organ',
  palette: {
    shellHex: '#181412',
    woodPrimaryHex: '#b47a43',
    woodAccentHex: '#7d4d25',
    seatFabricHex: '#6c1f28',
    metalRailHex: '#c8a464',
    stageFloorHex: '#c89254',
  },
});

/** Physical 6-band octave absorption [125, 250, 500, 1k, 2k, 4k Hz] for Esplanade materials. */
const SURFACE_MATERIALS: VenueSurfaceMaterials = deepFreeze({
  stage: {
    absorption: [0.14, 0.11, 0.09, 0.07, 0.06, 0.07],
    scattering: 0.15,
  },
  walls: {
    absorption: [0.13, 0.1, 0.08, 0.07, 0.08, 0.09],
    scattering: 0.42,
  },
  ceiling: {
    absorption: [0.06, 0.05, 0.05, 0.06, 0.07, 0.08],
    scattering: 0.25,
  },
  floor: {
    absorption: [0.42, 0.54, 0.66, 0.72, 0.74, 0.7],
    scattering: 0.65,
  },
  balcony: {
    absorption: [0.11, 0.09, 0.08, 0.08, 0.09, 0.1],
    scattering: 0.35,
  },
  canopy: {
    absorption: [0.08, 0.06, 0.05, 0.05, 0.06, 0.08],
    scattering: 0.12,
  },
  reverbChamber: {
    absorption: [0.04, 0.04, 0.05, 0.05, 0.06, 0.07],
    scattering: 0.55,
  },
  banner: {
    absorption: [0.22, 0.48, 0.76, 0.85, 0.86, 0.84],
    scattering: 0.7,
  },
});

const ACOUSTIC_PRESETS: readonly AcousticPreset[] = deepFreeze([
  {
    id: 'symphonic',
    name: 'Symphonic Orchestra',
    description:
      'Canopy raised to 14.5 m, coupled reverberation chambers 85% open, banners retracted (lush Romantic hall bloom).',
    canopyHeightM: 14.5,
    chamberDoorOpenness: 0.85,
    bannerAbsorption: 0.1,
    roofOpenRatio: 0,
    soundSourceMode: 'orchestra',
    targetRt60Sec: 2.05,
  },
  {
    id: 'chamber',
    name: 'Chamber & Recital',
    description:
      'Canopy lowered to 11.5 m for intimate early reflections, chambers 25% open, moderate side banners.',
    canopyHeightM: 11.5,
    chamberDoorOpenness: 0.25,
    bannerAbsorption: 0.35,
    roofOpenRatio: 0,
    soundSourceMode: 'solo',
    targetRt60Sec: 1.65,
  },
  {
    id: 'amplified',
    name: 'Amplified Concert (PA)',
    description:
      'Canopy elevated to 16.0 m, reverberation chambers closed, heavy acoustic banners deployed, flown stereo line arrays active.',
    canopyHeightM: 16.0,
    chamberDoorOpenness: 0.0,
    bannerAbsorption: 0.78,
    roofOpenRatio: 0,
    soundSourceMode: 'pa-line-array',
    targetRt60Sec: 1.25,
  },
]);

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function padSeatNumber(num: number): string {
  return num < 10 ? `0${num}` : `${num}`;
}

function checkBalconyOverhang(
  upper: BalconySpec,
  pos: Vec3,
  eyeY: number,
  allowRearOuterMargin: number,
): { underOverhang: boolean; clearanceM: number | null } {
  const absX = Math.abs(pos.x);

  // Rear center balcony deck overhang
  if (
    pos.z >= upper.frontZ &&
    pos.z <= upper.rearZ &&
    absX <= upper.sideInnerX + allowRearOuterMargin
  ) {
    const t = Math.min(
      1,
      Math.max(0, (pos.z - upper.frontZ) / (upper.rearZ - upper.frontZ)),
    );
    const soffitY =
      upper.soffitFrontY + t * (upper.soffitRearY - upper.soffitFrontY);
    return { underOverhang: true, clearanceM: round3(soffitY - eyeY) };
  }

  // Side gallery slab overhang
  if (
    absX >= upper.sideInnerX &&
    absX <= upper.sideOuterX &&
    pos.z >= upper.sideStartZ &&
    pos.z <= upper.sideEndZ
  ) {
    return {
      underOverhang: true,
      clearanceM: round3(upper.sideSoffitY - eyeY),
    };
  }

  return { underOverhang: false, clearanceM: null };
}

function computeOverhangClearance(
  tierId: VenueTierId,
  pos: Vec3,
): { underOverhang: boolean; clearanceM: number | null } {
  const eyeY = pos.y + SEATED_EYE_OFFSET_M;

  if (tierId === 'foyer-stalls' || tierId === 'stalls') {
    return checkBalconyOverhang(BALCONIES[0]!, pos, eyeY, 0.5);
  }

  if (tierId === 'circle-1') {
    return checkBalconyOverhang(BALCONIES[1]!, pos, eyeY, 0);
  }

  if (tierId === 'circle-2') {
    return checkBalconyOverhang(BALCONIES[2]!, pos, eyeY, 0);
  }

  return { underOverhang: false, clearanceM: null };
}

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

  // Three.js convention: +Z is yaw 0, -Z is +/-PI
  const yawRad = Math.atan2(dx, dz);
  const pitchRad = Math.atan2(dy, horizDist);

  const horizontalAngleDeg = round3(
    (Math.atan2(Math.abs(dx), Math.abs(dz)) * 180) / Math.PI,
  );
  const verticalAngleDeg = round3((pitchRad * 180) / Math.PI);

  const { underOverhang, clearanceM } = computeOverhangClearance(tierId, pos);

  let quality: SightlineQuality;
  let note: string;

  if (tierId === 'choir') {
    quality = 'rear-stage';
    note =
      'Behind the orchestra looking toward conductor and auditorium beneath the Klais pipe organ.';
  } else if (isSideGallery) {
    quality = 'side-angle';
    note = underOverhang
      ? `Angled side gallery perspective (${clearanceM?.toFixed(2)} m below upper gallery slab) with rich lateral reflections and intimate stage proximity.`
      : 'Angled side gallery perspective with rich lateral acoustic reflections and intimate stage proximity.';
  } else if (underOverhang) {
    quality = 'under-balcony';
    note = `Under balcony overhang (${clearanceM?.toFixed(2)} m above eye height); slightly veiled upper-hall sightline and reduced overhead reverb.`;
  } else if (tierId === 'circle-2' || tierId === 'circle-3') {
    quality = 'elevated';
    note =
      'Elevated panoramic view over full orchestral staging with balanced blended hall acoustics.';
  } else {
    quality = 'unobstructed';
    note =
      'Direct unobstructed frontal sightline to stage platform with crisp acoustic presence.';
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
    if (rowIndex >= 2 && rowIndex <= 12 && isCenter) return 'CAT1';
    if (rowIndex <= 13) return 'CAT2';
    return 'CAT3';
  }
  if (tierId === 'foyer-stalls') {
    return rowIndex <= 3 && isCenter ? 'CAT3' : 'CAT4';
  }
  if (tierId === 'circle-1') {
    if (!isSideGallery && rowIndex <= 2 && isCenter) return 'CAT1';
    return 'CAT2';
  }
  if (tierId === 'circle-2') {
    if (!isSideGallery && rowIndex <= 1 && isCenter) return 'CAT2';
    return isSideGallery ? 'CAT4' : 'CAT3';
  }
  if (tierId === 'circle-3') {
    return !isSideGallery && rowIndex <= 1 ? 'CAT4' : 'CAT5';
  }
  return 'CAT4'; // choir stalls
}

function classifyAcousticZone(
  tierId: VenueTierId,
  rowIndex: number,
  isSideGallery: boolean,
): AcousticZone {
  if (tierId === 'stalls') {
    return rowIndex < 6 ? 'stalls-front' : 'stalls-mid';
  }
  if (tierId === 'foyer-stalls') return 'foyer-under-balcony';
  if (tierId === 'choir') return 'choir-behind-stage';
  return isSideGallery ? 'circle-side' : 'circle-center';
}

function makeThreeBlockRowPositions(
  leftCount: number,
  centerCount: number,
  rightCount: number,
  seatPitchM: number,
  aisleWidthM: number,
): Array<{ x: number; block: 'L' | 'C' | 'R'; seatNum: number }> {
  const result: Array<{ x: number; block: 'L' | 'C' | 'R'; seatNum: number }> =
    [];
  const centerHalfWidth = ((centerCount - 1) * seatPitchM) / 2;
  let seatNum = 1;

  // Left block (negative X, outer to inner)
  const leftInnerEdge = -(centerHalfWidth + aisleWidthM);
  for (let i = 0; i < leftCount; i++) {
    const offsetFromInner = (leftCount - 1 - i) * seatPitchM;
    result.push({
      x: leftInnerEdge - offsetFromInner,
      block: 'L',
      seatNum: seatNum++,
    });
  }

  // Center block
  for (let i = 0; i < centerCount; i++) {
    result.push({
      x: -centerHalfWidth + i * seatPitchM,
      block: 'C',
      seatNum: seatNum++,
    });
  }

  // Right block (positive X, inner to outer)
  const rightInnerEdge = centerHalfWidth + aisleWidthM;
  for (let i = 0; i < rightCount; i++) {
    result.push({
      x: rightInnerEdge + i * seatPitchM,
      block: 'R',
      seatNum: seatNum++,
    });
  }

  return result;
}

function toMap2D(x: number, z: number): { x: number; y: number } {
  const nx = (x + DIMENSIONS.widthM / 2) / DIMENSIONS.widthM;
  const ny = (z - DIMENSIONS.minZM) / (DIMENSIONS.maxZM - DIMENSIONS.minZM);
  return { x: round3(nx), y: round3(ny) };
}

export function createEsplanadeConcertHall(): VenueDefinition {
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
      map2D: toMap2D(pos.x, pos.z),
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

  // 1. STALLS (Rows A-P, 16 rows, 582 seats)
  const stallsLayout: Array<{
    row: string;
    l: number;
    c: number;
    r: number;
  }> = [
    { row: 'A', l: 8, c: 14, r: 8 },
    { row: 'B', l: 8, c: 16, r: 8 },
    { row: 'C', l: 9, c: 16, r: 9 },
    { row: 'D', l: 9, c: 16, r: 9 },
    { row: 'E', l: 9, c: 18, r: 9 },
    { row: 'F', l: 9, c: 18, r: 9 },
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
  ];

  stallsLayout.forEach((spec, rowIndex) => {
    const baseZ = 2.6 + rowIndex * 0.92;
    // Gentle parabolic concert-hall floor rake for optimal head clearance
    const floorY = 0.08 * rowIndex + 0.0036 * rowIndex * rowIndex;
    const entries = makeThreeBlockRowPositions(
      spec.l,
      spec.c,
      spec.r,
      0.54,
      1.1,
    );
    for (const e of entries) {
      // Subtle inward arc curving flanks slightly closer to stage
      const curveZ = -0.0045 * e.x * e.x;
      const sectionId = `ST-${e.block}`;
      const sectionLabel =
        e.block === 'L'
          ? 'Stalls Left'
          : e.block === 'C'
            ? 'Stalls Center'
            : 'Stalls Right';
      pushSeat({
        id: `ST-${spec.row}-${padSeatNumber(e.seatNum)}`,
        tierId: 'stalls',
        sectionId,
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

  // 2. FOYER STALLS (Rows Q-Y, 9 rows, 312 seats, under Circle 1 balcony overhang)
  const foyerLayout: Array<{
    row: string;
    l: number;
    c: number;
    r: number;
  }> = [
    { row: 'Q', l: 9, c: 18, r: 9 },
    { row: 'R', l: 9, c: 18, r: 9 },
    { row: 'S', l: 9, c: 18, r: 9 },
    { row: 'T', l: 9, c: 18, r: 9 },
    { row: 'U', l: 9, c: 18, r: 9 },
    { row: 'V', l: 9, c: 18, r: 9 },
    { row: 'W', l: 9, c: 18, r: 9 },
    { row: 'X', l: 8, c: 16, r: 8 },
    { row: 'Y', l: 7, c: 14, r: 7 },
  ];

  foyerLayout.forEach((spec, rowIndex) => {
    const baseZ = 18.0 + rowIndex * 0.92;
    const floorY = 2.28 + rowIndex * 0.18;
    const entries = makeThreeBlockRowPositions(
      spec.l,
      spec.c,
      spec.r,
      0.54,
      1.1,
    );
    for (const e of entries) {
      const curveZ = -0.0035 * e.x * e.x;
      const sectionId = `FS-${e.block}`;
      const sectionLabel =
        e.block === 'L'
          ? 'Foyer Stalls Left'
          : e.block === 'C'
            ? 'Foyer Stalls Center'
            : 'Foyer Stalls Right';
      pushSeat({
        id: `FS-${spec.row}-${padSeatNumber(e.seatNum)}`,
        tierId: 'foyer-stalls',
        sectionId,
        sectionLabel,
        row: spec.row,
        rowIndex,
        number: e.seatNum,
        label: `Foyer Stalls Row ${spec.row} Seat ${e.seatNum}`,
        pos: { x: e.x, y: floorY, z: baseZ + curveZ },
        isCenter: e.block === 'C',
        isSideGallery: false,
      });
    }
  });

  // Helper to generate each elevated Circle (Rear Center + Left & Right Side Galleries)
  const buildCircle = (cfg: {
    tierId: 'circle-1' | 'circle-2' | 'circle-3';
    shortCode: 'C1' | 'C2' | 'C3';
    tierLabel: string;
    balcony: BalconySpec;
    rearRows: Array<{ row: string; l: number; c: number; r: number }>;
    sideRowACount: number;
    sideRowBCount: number;
    rowStepY: number;
  }): void => {
    // Rear Center block
    cfg.rearRows.forEach((spec, rowIndex) => {
      const baseZ = cfg.balcony.frontZ + 0.65 + rowIndex * 0.95;
      const floorY = cfg.balcony.frontY + rowIndex * cfg.rowStepY;
      const entries = makeThreeBlockRowPositions(
        spec.l,
        spec.c,
        spec.r,
        0.55,
        0.95,
      );
      for (const e of entries) {
        const curveZ = -0.004 * e.x * e.x;
        pushSeat({
          id: `${cfg.shortCode}-C-${spec.row}-${padSeatNumber(e.seatNum)}`,
          tierId: cfg.tierId,
          sectionId: `${cfg.shortCode}-C`,
          sectionLabel: `${cfg.tierLabel} Center`,
          row: spec.row,
          rowIndex,
          number: e.seatNum,
          label: `${cfg.tierLabel} Row ${spec.row} Seat ${e.seatNum}`,
          pos: { x: e.x, y: floorY, z: baseZ + curveZ },
          isCenter: e.block === 'C',
          isSideGallery: false,
        });
      }
    });

    // Side Galleries (Left and Right walls)
    const sideConfigs: Array<{ side: 'L' | 'R'; sign: -1 | 1; label: string }> =
      [
        { side: 'L', sign: -1, label: `${cfg.tierLabel} Left Gallery` },
        { side: 'R', sign: 1, label: `${cfg.tierLabel} Right Gallery` },
      ];

    const zStartA = cfg.balcony.sideStartZ + 0.45;
    const zEndA = cfg.balcony.sideEndZ - 1.35;
    const zStartB = zStartA + 0.6;
    const zEndB = zEndA - 0.5;

    for (const sc of sideConfigs) {
      const rows = [
        {
          row: 'A',
          rowIndex: 0,
          count: cfg.sideRowACount,
          x: sc.sign * 11.85,
          y: cfg.balcony.sideFrontY,
          z0: zStartA,
          z1: zEndA,
        },
        {
          row: 'B',
          rowIndex: 1,
          count: cfg.sideRowBCount,
          x: sc.sign * 12.85,
          y: cfg.balcony.sideRearY,
          z0: zStartB,
          z1: zEndB,
        },
      ];

      for (const r of rows) {
        const span = r.z1 - r.z0;
        const stepZ = r.count > 1 ? span / (r.count - 1) : 0;
        for (let i = 0; i < r.count; i++) {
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

  // 3. CIRCLE 1 (164 rear + 84 side = 248 seats)
  buildCircle({
    tierId: 'circle-1',
    shortCode: 'C1',
    tierLabel: 'Circle 1',
    balcony: BALCONIES[0]!,
    rearRows: [
      { row: 'A', l: 8, c: 18, r: 8 },
      { row: 'B', l: 8, c: 18, r: 8 },
      { row: 'C', l: 8, c: 18, r: 8 },
      { row: 'D', l: 8, c: 16, r: 8 },
      { row: 'E', l: 7, c: 16, r: 7 },
    ],
    sideRowACount: 22,
    sideRowBCount: 20,
    rowStepY: 0.4,
  });

  // 4. CIRCLE 2 (164 rear + 88 side = 252 seats)
  buildCircle({
    tierId: 'circle-2',
    shortCode: 'C2',
    tierLabel: 'Circle 2',
    balcony: BALCONIES[1]!,
    rearRows: [
      { row: 'A', l: 8, c: 18, r: 8 },
      { row: 'B', l: 8, c: 18, r: 8 },
      { row: 'C', l: 8, c: 18, r: 8 },
      { row: 'D', l: 8, c: 16, r: 8 },
      { row: 'E', l: 7, c: 16, r: 7 },
    ],
    sideRowACount: 23,
    sideRowBCount: 21,
    rowStepY: 0.45,
  });

  // 5. CIRCLE 3 (154 rear + 80 side = 234 seats)
  buildCircle({
    tierId: 'circle-3',
    shortCode: 'C3',
    tierLabel: 'Circle 3',
    balcony: BALCONIES[2]!,
    rearRows: [
      { row: 'A', l: 8, c: 16, r: 8 },
      { row: 'B', l: 8, c: 16, r: 8 },
      { row: 'C', l: 8, c: 16, r: 8 },
      { row: 'D', l: 7, c: 16, r: 7 },
      { row: 'E', l: 7, c: 14, r: 7 },
    ],
    sideRowACount: 21,
    sideRowBCount: 19,
    rowStepY: 0.5,
  });

  // 6. CHOIR STALLS / GALLERY (5 curved rows behind stage, 197 seats)
  const choirRows: Array<{ row: string; count: number }> = [
    { row: 'A', count: 37 },
    { row: 'B', count: 39 },
    { row: 'C', count: 41 },
    { row: 'D', count: 41 },
    { row: 'E', count: 39 },
  ];

  choirRows.forEach((spec, rowIndex) => {
    const centerZ = -12.6 - rowIndex * 0.85;
    const floorY = 2.6 + rowIndex * 0.6;
    const halfSpanX = 10.2 + rowIndex * 0.28;
    const stepX = (2 * halfSpanX) / (spec.count - 1);

    for (let i = 0; i < spec.count; i++) {
      const seatNum = i + 1;
      const x = -halfSpanX + i * stepX;
      // Gentle amphitheatre embrace toward downstage while remaining strictly < -11.5m
      const normX = x / halfSpanX;
      const curveForward = 0.78 * normX * normX;
      const z = centerZ + curveForward;

      pushSeat({
        id: `CH-${spec.row}-${padSeatNumber(seatNum)}`,
        tierId: 'choir',
        sectionId: 'CH',
        sectionLabel: 'Choir Stalls',
        row: spec.row,
        rowIndex,
        number: seatNum,
        label: `Choir Stalls Row ${spec.row} Seat ${seatNum}`,
        pos: { x, y: floorY, z },
        isCenter: Math.abs(normX) < 0.45,
        isSideGallery: false,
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
        'Main raked orchestra floor with open ceiling canopy reflections and immediate stage presence.',
      seatCount: countByTier('stalls'),
    },
    {
      id: 'foyer-stalls',
      name: 'Foyer Stalls',
      shortCode: 'FS',
      levelIndex: 0,
      description:
        'Rear stalls beneath Circle 1 balcony overhang; warmer direct balance with shadowed overhead reverberation.',
      seatCount: countByTier('foyer-stalls'),
    },
    {
      id: 'circle-1',
      name: 'Circle 1',
      shortCode: 'C1',
      levelIndex: 1,
      description:
        'First elevated wrap-around gallery — prized balance of stage sightlines and full orchestral acoustic blend.',
      seatCount: countByTier('circle-1'),
    },
    {
      id: 'circle-2',
      name: 'Circle 2',
      shortCode: 'C2',
      levelIndex: 2,
      description:
        'Second elevated wrap-around gallery with expansive reverberant envelopment and clear orchestral overview.',
      seatCount: countByTier('circle-2'),
    },
    {
      id: 'circle-3',
      name: 'Circle 3',
      shortCode: 'C3',
      levelIndex: 3,
      description:
        'Top grand balcony and upper side galleries closest to the timber ceiling and coupled reverberation chambers.',
      seatCount: countByTier('circle-3'),
    },
    {
      id: 'choir',
      name: 'Choir Stalls',
      shortCode: 'CH',
      levelIndex: 1,
      description:
        'Elevated gallery directly behind the stage beneath the Klais pipe organ, facing the conductor and hall.',
      seatCount: countByTier('choir'),
    },
  ];

  const choirCount = countByTier('choir');
  const standardCount = seats.length - choirCount;

  return {
    id: 'esplanade-concert-hall',
    name: 'Esplanade Concert Hall',
    city: 'Singapore',
    country: 'Singapore',
    enclosureType: 'enclosed-hall',
    architectureStyle: 'Modified Shoebox-with-Galleries',
    acousticsDesigner: 'Artec Consultants (Russell Johnson)',
    architecture: ARCHITECTURE_PROFILE,
    surfaceMaterials: SURFACE_MATERIALS,
    capacity: {
      standard: standardCount,
      choir: choirCount,
      total: seats.length,
    },
    dimensions: DIMENSIONS,
    stage: STAGE,
    canopy: {
      defaultHeightM: 14.5,
      minHeightM: 10.5,
      maxHeightM: 17.0,
      panelCount: 50,
      widthM: 22.0,
      zMinM: -11.5,
      zMaxM: 3.5,
    },
    balconies: BALCONIES,
    tiers,
    acousticPresets: ACOUSTIC_PRESETS,
    defaultSeatId: 'ST-H-19',
    seats,
  };
}
