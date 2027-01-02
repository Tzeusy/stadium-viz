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
  VenueSeatAggregationSpec,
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
  widthM: 112,
  minZM: -30,
  maxZM: 92,
  ceilingHeightM: 54,
  hallVolumeM3: 480000,
  reverbChamberVolumeM3: 0,
});

const STAGE_FOCUS: Vec3 = deepFreeze({ x: 0, y: 4.5, z: -11.0 });

const STAGE: StageSpec = deepFreeze({
  widthM: 42.0,
  depthM: 18.0,
  heightM: 2.4,
  frontEdgeZ: -4.0,
  focusPoint: STAGE_FOCUS,
  orchestraSources: [
    {
      id: 'stadium-band-left',
      label: 'Stage Ensemble Left',
      position: { x: -9.0, y: 3.4, z: -9.0 },
      direction: normalizeVec3({ x: 0.18, y: 0.14, z: 0.973 }),
      directivityExponent: 0.6,
      weight: 0.33,
      pan: -0.6,
    },
    {
      id: 'stadium-band-center',
      label: 'Stage Ensemble Center',
      position: { x: 0.0, y: 3.8, z: -11.0 },
      direction: normalizeVec3({ x: 0.0, y: 0.15, z: 0.989 }),
      directivityExponent: 0.7,
      weight: 0.34,
      pan: 0.0,
    },
    {
      id: 'stadium-band-right',
      label: 'Stage Ensemble Right',
      position: { x: 9.0, y: 3.4, z: -9.0 },
      direction: normalizeVec3({ x: -0.18, y: 0.14, z: 0.973 }),
      directivityExponent: 0.6,
      weight: 0.33,
      pan: 0.6,
    },
  ],
  soloSources: [
    {
      id: 'stadium-solo-center',
      label: 'Center Stage Performer',
      position: { x: 0.0, y: 3.8, z: -8.0 },
      direction: normalizeVec3({ x: 0.0, y: 0.16, z: 0.987 }),
      directivityExponent: 0.55,
      weight: 1.0,
      pan: 0.0,
    },
  ],
  paSources: [
    {
      id: 'stadium-pa-main-l',
      label: 'Stadium Main Line Array Left',
      position: { x: -16.5, y: 18.0, z: -3.0 },
      direction: normalizeVec3({ x: 0.1, y: -0.18, z: 0.978 }),
      directivityExponent: 1.9,
      weight: 0.36,
      pan: -0.85,
    },
    {
      id: 'stadium-pa-main-r',
      label: 'Stadium Main Line Array Right',
      position: { x: 16.5, y: 18.0, z: -3.0 },
      direction: normalizeVec3({ x: -0.1, y: -0.18, z: 0.978 }),
      directivityExponent: 1.9,
      weight: 0.36,
      pan: 0.85,
    },
    {
      id: 'stadium-pa-outfill-l',
      label: 'Stadium Outfill Array Left',
      position: { x: -21.0, y: 17.0, z: -1.0 },
      direction: normalizeVec3({ x: -0.55, y: -0.22, z: 0.805 }),
      directivityExponent: 1.6,
      weight: 0.14,
      pan: -0.95,
    },
    {
      id: 'stadium-pa-outfill-r',
      label: 'Stadium Outfill Array Right',
      position: { x: 21.0, y: 17.0, z: -1.0 },
      direction: normalizeVec3({ x: 0.55, y: -0.22, z: 0.805 }),
      directivityExponent: 1.6,
      weight: 0.14,
      pan: 0.95,
    },
  ],
});

const BALCONIES: readonly BalconySpec[] = deepFreeze([
  {
    tierId: 'mid-tier',
    frontZ: 56.0,
    rearZ: 78.0,
    frontY: 12.7,
    rearY: 21.6,
    soffitFrontY: 12.4,
    soffitRearY: 17.5,
    parapetHeightM: 0.82,
    sideParapetHeightM: 0.82,
    railHeightM: 1.32,
    sideRailHeightM: 1.32,
    sideInnerX: 35.0,
    sideOuterX: 48.0,
    sideStartZ: -8.0,
    sideEndZ: 56.0,
    sideFrontY: 13.4,
    sideRearY: 22.6,
    sideSoffitY: 12.8,
  },
  {
    tierId: 'upper-tier',
    frontZ: 68.0,
    rearZ: 90.0,
    frontY: 25.25,
    rearY: 37.5,
    soffitFrontY: 25.0,
    soffitRearY: 32.0,
    parapetHeightM: 0.85,
    sideParapetHeightM: 0.85,
    railHeightM: 1.35,
    sideRailHeightM: 1.35,
    sideInnerX: 42.5,
    sideOuterX: 55.0,
    sideStartZ: -8.0,
    sideEndZ: 68.0,
    sideFrontY: 26.6,
    sideRearY: 39.8,
    sideSoffitY: 25.6,
  },
]);

const ALPHA_ROWS_A_TO_Z: readonly string[] = Array.from({ length: 26 }, (_, i) =>
  String.fromCharCode(65 + i),
);
const NATIONAL_LOWER_ROWS: readonly string[] = [
  ...ALPHA_ROWS_A_TO_Z,
  'AA',
  'BB',
  'CC',
  'DD',
  'EE',
  'FF',
];
const NATIONAL_FLOOR_ROWS: readonly string[] = [
  ...ALPHA_ROWS_A_TO_Z,
  ...ALPHA_ROWS_A_TO_Z.map((ch) => `${ch}${ch}`),
];

const NATIONAL_SIDE_STAGE_NOTE =
  'Extreme side/near-stage angle in end-stage concert configuration';

/**
 * Declarative Singapore Sports Hub National Stadium end-stage concert ticket mapping
 * (counter-clockwise bowl: 101–150 Lower, 401–450 Mid, 601–650 Upper; 127/425/626 dead center)
 * onto the 2,100-seat downsampled 3D/2D model so every real ticket maps deterministically.
 */
const SEAT_LOOKUP_AGGREGATION: VenueSeatAggregationSpec = deepFreeze({
  realWorldCapacity: 55000,
  mappingLabel: 'Singapore National Stadium end-stage concert sections',
  sampleQuery: 'Section 424 Row M Seat 15',
  numberedSections: [
    // Level 1 — Lower Tier (101–150 CCW; 106–144 main end-stage bowl, 127 dead center)
    {
      targetTierId: 'lower-tier',
      targetSectionId: 'LT-L',
      sectionStart: 101,
      sectionEnd: 105,
      alongDirection: 1,
      targetSeatSlice: [0, 0.05],
      rowOrder: NATIONAL_LOWER_ROWS,
      numericRowRange: { min: 1, max: 32 },
      seatsPerSectionRow: 32,
      viewNote: NATIONAL_SIDE_STAGE_NOTE,
    },
    {
      targetTierId: 'lower-tier',
      targetSectionId: 'LT-L',
      sectionStart: 106,
      sectionEnd: 118,
      alongDirection: 1,
      targetSeatSlice: [0.05, 1],
      rowOrder: NATIONAL_LOWER_ROWS,
      numericRowRange: { min: 1, max: 32 },
      seatsPerSectionRow: 32,
    },
    {
      targetTierId: 'lower-tier',
      targetSectionId: 'LT-CL',
      sectionStart: 119,
      sectionEnd: 122,
      alongDirection: 1,
      rowOrder: NATIONAL_LOWER_ROWS,
      numericRowRange: { min: 1, max: 32 },
      seatsPerSectionRow: 32,
    },
    {
      targetTierId: 'lower-tier',
      targetSectionId: 'LT-C',
      sectionStart: 123,
      sectionEnd: 131,
      alongDirection: 1,
      rowOrder: NATIONAL_LOWER_ROWS,
      numericRowRange: { min: 1, max: 32 },
      seatsPerSectionRow: 32,
    },
    {
      targetTierId: 'lower-tier',
      targetSectionId: 'LT-CR',
      sectionStart: 132,
      sectionEnd: 135,
      alongDirection: -1,
      rowOrder: NATIONAL_LOWER_ROWS,
      numericRowRange: { min: 1, max: 32 },
      seatsPerSectionRow: 32,
    },
    {
      targetTierId: 'lower-tier',
      targetSectionId: 'LT-R',
      sectionStart: 136,
      sectionEnd: 144,
      alongDirection: -1,
      targetSeatSlice: [0.05, 1],
      rowOrder: NATIONAL_LOWER_ROWS,
      numericRowRange: { min: 1, max: 32 },
      seatsPerSectionRow: 32,
    },
    {
      targetTierId: 'lower-tier',
      targetSectionId: 'LT-R',
      sectionStart: 145,
      sectionEnd: 150,
      alongDirection: -1,
      targetSeatSlice: [0, 0.05],
      rowOrder: NATIONAL_LOWER_ROWS,
      numericRowRange: { min: 1, max: 32 },
      seatsPerSectionRow: 32,
      viewNote: NATIONAL_SIDE_STAGE_NOTE,
    },

    // Level 4 — Mid Tier (401–450 CCW; 405–446 main end-stage bowl, 424–425 dead center)
    {
      targetTierId: 'mid-tier',
      targetSectionId: 'MT-L',
      sectionStart: 401,
      sectionEnd: 404,
      alongDirection: 1,
      targetSeatSlice: [0, 0.05],
      rowOrder: ALPHA_ROWS_A_TO_Z,
      numericRowRange: { min: 1, max: 26 },
      seatsPerSectionRow: 32,
      viewNote: NATIONAL_SIDE_STAGE_NOTE,
    },
    {
      targetTierId: 'mid-tier',
      targetSectionId: 'MT-L',
      sectionStart: 405,
      sectionEnd: 416,
      alongDirection: 1,
      targetSeatSlice: [0.05, 1],
      rowOrder: ALPHA_ROWS_A_TO_Z,
      numericRowRange: { min: 1, max: 26 },
      seatsPerSectionRow: 32,
    },
    {
      targetTierId: 'mid-tier',
      targetSectionId: 'MT-CL',
      sectionStart: 417,
      sectionEnd: 420,
      alongDirection: 1,
      rowOrder: ALPHA_ROWS_A_TO_Z,
      numericRowRange: { min: 1, max: 26 },
      seatsPerSectionRow: 32,
    },
    {
      targetTierId: 'mid-tier',
      targetSectionId: 'MT-C',
      sectionStart: 421,
      sectionEnd: 429,
      alongDirection: 1,
      rowOrder: ALPHA_ROWS_A_TO_Z,
      numericRowRange: { min: 1, max: 26 },
      seatsPerSectionRow: 32,
    },
    {
      targetTierId: 'mid-tier',
      targetSectionId: 'MT-CR',
      sectionStart: 430,
      sectionEnd: 433,
      alongDirection: -1,
      rowOrder: ALPHA_ROWS_A_TO_Z,
      numericRowRange: { min: 1, max: 26 },
      seatsPerSectionRow: 32,
    },
    {
      targetTierId: 'mid-tier',
      targetSectionId: 'MT-R',
      sectionStart: 434,
      sectionEnd: 446,
      alongDirection: -1,
      targetSeatSlice: [0.05, 1],
      rowOrder: ALPHA_ROWS_A_TO_Z,
      numericRowRange: { min: 1, max: 26 },
      seatsPerSectionRow: 32,
    },
    {
      targetTierId: 'mid-tier',
      targetSectionId: 'MT-R',
      sectionStart: 447,
      sectionEnd: 450,
      alongDirection: -1,
      targetSeatSlice: [0, 0.05],
      rowOrder: ALPHA_ROWS_A_TO_Z,
      numericRowRange: { min: 1, max: 26 },
      seatsPerSectionRow: 32,
      viewNote: NATIONAL_SIDE_STAGE_NOTE,
    },

    // Level 6 — Upper Tier (601–650 CCW; 606–645 main end-stage bowl, 626 dead center)
    {
      targetTierId: 'upper-tier',
      targetSectionId: 'UT-L',
      sectionStart: 601,
      sectionEnd: 605,
      alongDirection: 1,
      targetSeatSlice: [0, 0.05],
      rowOrder: ALPHA_ROWS_A_TO_Z,
      numericRowRange: { min: 1, max: 26 },
      seatsPerSectionRow: 32,
      viewNote: NATIONAL_SIDE_STAGE_NOTE,
    },
    {
      targetTierId: 'upper-tier',
      targetSectionId: 'UT-L',
      sectionStart: 606,
      sectionEnd: 617,
      alongDirection: 1,
      targetSeatSlice: [0.05, 1],
      rowOrder: ALPHA_ROWS_A_TO_Z,
      numericRowRange: { min: 1, max: 26 },
      seatsPerSectionRow: 32,
    },
    {
      targetTierId: 'upper-tier',
      targetSectionId: 'UT-CL',
      sectionStart: 618,
      sectionEnd: 621,
      alongDirection: 1,
      rowOrder: ALPHA_ROWS_A_TO_Z,
      numericRowRange: { min: 1, max: 26 },
      seatsPerSectionRow: 32,
    },
    {
      targetTierId: 'upper-tier',
      targetSectionId: 'UT-C',
      sectionStart: 622,
      sectionEnd: 630,
      alongDirection: 1,
      rowOrder: ALPHA_ROWS_A_TO_Z,
      numericRowRange: { min: 1, max: 26 },
      seatsPerSectionRow: 32,
    },
    {
      targetTierId: 'upper-tier',
      targetSectionId: 'UT-CR',
      sectionStart: 631,
      sectionEnd: 634,
      alongDirection: -1,
      rowOrder: ALPHA_ROWS_A_TO_Z,
      numericRowRange: { min: 1, max: 26 },
      seatsPerSectionRow: 32,
    },
    {
      targetTierId: 'upper-tier',
      targetSectionId: 'UT-R',
      sectionStart: 635,
      sectionEnd: 645,
      alongDirection: -1,
      targetSeatSlice: [0.05, 1],
      rowOrder: ALPHA_ROWS_A_TO_Z,
      numericRowRange: { min: 1, max: 26 },
      seatsPerSectionRow: 32,
    },
    {
      targetTierId: 'upper-tier',
      targetSectionId: 'UT-R',
      sectionStart: 646,
      sectionEnd: 650,
      alongDirection: -1,
      targetSeatSlice: [0, 0.05],
      rowOrder: ALPHA_ROWS_A_TO_Z,
      numericRowRange: { min: 1, max: 26 },
      seatsPerSectionRow: 32,
      viewNote: NATIONAL_SIDE_STAGE_NOTE,
    },
  ],
  floorZones: [
    {
      aliases: [
        'PB1',
        'PA1',
        'FLOOR BLOCK A',
        'FLOOR A',
        'PEN A',
        'STANDING PEN A',
        'STANDING A',
      ],
      displayName: 'Floor Block A (Front Left)',
      targetTierId: 'pitch-floor',
      xSpan: [0.0, 0.34],
      zSpan: [0.0, 0.48],
      rowOrder: NATIONAL_FLOOR_ROWS,
      numericRowRange: { min: 1, max: 30 },
      seatsPerRow: 28,
    },
    {
      aliases: [
        'PB2',
        'PA2',
        'FLOOR BLOCK B',
        'FLOOR B',
        'PEN B',
        'STANDING PEN B',
        'STANDING B',
      ],
      displayName: 'Floor Block B (Front Center)',
      targetTierId: 'pitch-floor',
      xSpan: [0.33, 0.67],
      zSpan: [0.0, 0.48],
      rowOrder: NATIONAL_FLOOR_ROWS,
      numericRowRange: { min: 1, max: 30 },
      seatsPerRow: 28,
    },
    {
      aliases: [
        'PB3',
        'PA3',
        'FLOOR BLOCK C',
        'FLOOR C',
        'PEN C',
        'STANDING PEN C',
        'STANDING C',
      ],
      displayName: 'Floor Block C (Front Right)',
      targetTierId: 'pitch-floor',
      xSpan: [0.66, 1.0],
      zSpan: [0.0, 0.48],
      rowOrder: NATIONAL_FLOOR_ROWS,
      numericRowRange: { min: 1, max: 30 },
      seatsPerRow: 28,
    },
    {
      aliases: [
        'PB4',
        'PD1',
        'FLOOR BLOCK D',
        'FLOOR D',
        'PEN D',
        'STANDING PEN D',
        'STANDING D',
      ],
      displayName: 'Floor Block D (Rear Left)',
      targetTierId: 'pitch-floor',
      xSpan: [0.0, 0.34],
      zSpan: [0.48, 1.0],
      rowOrder: NATIONAL_FLOOR_ROWS,
      numericRowRange: { min: 1, max: 30 },
      seatsPerRow: 28,
    },
    {
      aliases: [
        'PB5',
        'PD2',
        'FLOOR BLOCK E',
        'FLOOR E',
        'PEN E',
        'STANDING PEN E',
        'STANDING E',
      ],
      displayName: 'Floor Block E (Rear Center)',
      targetTierId: 'pitch-floor',
      xSpan: [0.33, 0.67],
      zSpan: [0.48, 1.0],
      rowOrder: NATIONAL_FLOOR_ROWS,
      numericRowRange: { min: 1, max: 30 },
      seatsPerRow: 28,
    },
    {
      aliases: [
        'PB6',
        'PD3',
        'FLOOR BLOCK F',
        'FLOOR F',
        'PEN F',
        'STANDING PEN F',
        'STANDING F',
      ],
      displayName: 'Floor Block F (Rear Right)',
      targetTierId: 'pitch-floor',
      xSpan: [0.66, 1.0],
      zSpan: [0.48, 1.0],
      rowOrder: NATIONAL_FLOOR_ROWS,
      numericRowRange: { min: 1, max: 30 },
      seatsPerRow: 28,
    },
    {
      aliases: ['STANDING', 'GENERAL ADMISSION', 'GA FLOOR'],
      displayName: 'Pitch Standing Floor',
      targetTierId: 'pitch-floor',
      xSpan: [0.0, 1.0],
      zSpan: [0.0, 1.0],
      rowOrder: NATIONAL_FLOOR_ROWS,
      numericRowRange: { min: 1, max: 52 },
      seatsPerRow: 50,
    },
  ],
});

const ARCHITECTURE_PROFILE: VenueArchitectureProfile = deepFreeze({
  wallTreatment: 'concrete-bowl',
  stageShape: 'end-stage',
  rearStageFeature: 'led-wall',
  palette: {
    shellHex: '#151a24',
    woodPrimaryHex: '#4b5563',
    woodAccentHex: '#333b48',
    seatFabricHex: '#b83d2e',
    metalRailHex: '#b6c0cf',
    stageFloorHex: '#20242c',
  },
});

/** Physical 6-band octave absorption [125, 250, 500, 1k, 2k, 4k Hz] for Kallang stadium bowl. */
const SURFACE_MATERIALS: VenueSurfaceMaterials = deepFreeze({
  stage: {
    absorption: [0.12, 0.1, 0.09, 0.09, 0.1, 0.12],
    scattering: 0.22,
  },
  walls: {
    absorption: [0.12, 0.14, 0.16, 0.18, 0.2, 0.22],
    scattering: 0.4,
  },
  ceiling: {
    absorption: [0.14, 0.16, 0.18, 0.19, 0.2, 0.22],
    scattering: 0.32,
  },
  floor: {
    absorption: [0.42, 0.54, 0.64, 0.7, 0.72, 0.7],
    scattering: 0.65,
  },
  balcony: {
    absorption: [0.07, 0.08, 0.09, 0.1, 0.11, 0.12],
    scattering: 0.3,
  },
  canopy: {
    absorption: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1],
    scattering: 0.15,
  },
  reverbChamber: {
    absorption: [0.08, 0.08, 0.09, 0.1, 0.11, 0.12],
    scattering: 0.45,
  },
  banner: {
    absorption: [0.32, 0.58, 0.82, 0.88, 0.88, 0.86],
    scattering: 0.7,
  },
});

const ACOUSTIC_PRESETS: readonly AcousticPreset[] = deepFreeze([
  {
    id: 'stadium-roof-closed',
    name: 'Retractable Roof Closed',
    description:
      '310 m Kallang dome sealed for climate-controlled stadium concerts; strong overhead reflection energy and rich reverberant bloom.',
    canopyHeightM: null,
    chamberDoorOpenness: 0,
    bannerAbsorption: 0.25,
    roofOpenRatio: 0,
    soundSourceMode: 'pa-line-array',
    targetRt60Sec: 2.4,
  },
  {
    id: 'stadium-roof-open',
    name: 'Retractable Roof Open',
    description:
      'Retractable roof panels parted to open tropical sky; upward sound escapes freely for crisp, tight open-air PA clarity.',
    canopyHeightM: null,
    chamberDoorOpenness: 0,
    bannerAbsorption: 0.1,
    roofOpenRatio: 1,
    soundSourceMode: 'pa-line-array',
    targetRt60Sec: 0.95,
  },
]);

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function padSeatNumber(num: number): string {
  return num < 10 ? `0${num}` : `${num}`;
}

function rowLetter(index: number): string {
  return String.fromCharCode(65 + index);
}

function checkBalconyOverhang(
  upper: BalconySpec,
  pos: Vec3,
  eyeY: number,
): { underOverhang: boolean; clearanceM: number | null } {
  const absX = Math.abs(pos.x);

  if (
    pos.z >= upper.frontZ &&
    pos.z <= upper.rearZ &&
    absX <= upper.sideOuterX
  ) {
    const t = Math.min(
      1,
      Math.max(0, (pos.z - upper.frontZ) / (upper.rearZ - upper.frontZ)),
    );
    const soffitY =
      upper.soffitFrontY + t * (upper.soffitRearY - upper.soffitFrontY);
    return { underOverhang: true, clearanceM: round3(soffitY - eyeY) };
  }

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

  if (tierId === 'lower-tier') {
    return checkBalconyOverhang(BALCONIES[0]!, pos, eyeY);
  }
  if (tierId === 'mid-tier') {
    return checkBalconyOverhang(BALCONIES[1]!, pos, eyeY);
  }
  return { underOverhang: false, clearanceM: null };
}

function buildSightline(
  tierId: VenueTierId,
  isSideBowl: boolean,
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

  const { underOverhang, clearanceM } = computeOverhangClearance(tierId, pos);

  let quality: SightlineQuality;
  let note: string;

  if (underOverhang) {
    quality = 'under-balcony';
    note = `Under upper tier overhang (${clearanceM?.toFixed(2)} m above eye height); sheltered from dome reflections with focused direct PA clarity.`;
  } else if (isSideBowl) {
    quality = 'side-angle';
    note =
      'Angled sideline stadium bowl view sweeping across the pitch floor and giant end-stage LED production.';
  } else if (tierId === 'upper-tier') {
    quality = 'elevated';
    note =
      'Commanding upper-tier panorama beneath the 310 m retractable Kallang dome spanning the full stadium bowl.';
  } else if (tierId === 'mid-tier') {
    quality = 'elevated';
    note =
      'Elevated club-level mid-tier sightline balancing stage scale, crowd atmosphere, and direct line-array coverage.';
  } else {
    quality = 'unobstructed';
    note =
      'Direct unobstructed frontal view of the stadium end-stage and flown PA arrays.';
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
  isSideBowl: boolean,
): PriceCategory {
  if (tierId === 'pitch-floor') {
    if (rowIndex <= 9 && isCenter) return 'CAT1';
    if (rowIndex <= 12) return 'CAT2';
    return 'CAT3';
  }
  if (tierId === 'lower-tier') {
    if (!isSideBowl && rowIndex <= 3 && isCenter) return 'CAT1';
    if (rowIndex <= 4) return 'CAT2';
    return 'CAT3';
  }
  if (tierId === 'mid-tier') {
    if (!isSideBowl && rowIndex <= 2 && isCenter) return 'CAT2';
    if (rowIndex <= 3) return 'CAT3';
    return 'CAT4';
  }
  return !isSideBowl && rowIndex <= 1 && isCenter ? 'CAT4' : 'CAT5';
}

function classifyAcousticZone(
  tierId: VenueTierId,
  rowIndex: number,
  isSideBowl: boolean,
  underOverhang: boolean,
): AcousticZone {
  if (tierId === 'pitch-floor') {
    return rowIndex < 8 ? 'pitch-front' : 'pitch-rear';
  }
  if (tierId === 'lower-tier') {
    if (underOverhang) return 'lower-tier-under-overhang';
    return isSideBowl ? 'lower-tier-side' : 'lower-tier-center';
  }
  if (tierId === 'mid-tier') {
    if (underOverhang) return 'mid-tier-under-overhang';
    return isSideBowl ? 'mid-tier-side' : 'mid-tier-center';
  }
  return isSideBowl ? 'upper-tier-side' : 'upper-tier-rear';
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

  const leftInnerEdge = -(centerHalfWidth + aisleWidthM);
  for (let i = 0; i < leftCount; i++) {
    const offsetFromInner = (leftCount - 1 - i) * seatPitchM;
    result.push({
      x: leftInnerEdge - offsetFromInner,
      block: 'L',
      seatNum: seatNum++,
    });
  }

  for (let i = 0; i < centerCount; i++) {
    result.push({
      x: -centerHalfWidth + i * seatPitchM,
      block: 'C',
      seatNum: seatNum++,
    });
  }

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

export function createSingaporeNationalStadium(): VenueDefinition {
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
    isSideBowl: boolean;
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
      params.isSideBowl,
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
        params.isSideBowl,
      ),
      acousticZone: classifyAcousticZone(
        params.tierId,
        params.rowIndex,
        params.isSideBowl,
        sightline.underOverhang,
      ),
    });
  };

  // 1. PITCH FLOOR (16 rows A-P x 30 seats = 480 seats)
  for (let rowIndex = 0; rowIndex < 16; rowIndex++) {
    const row = rowLetter(rowIndex);
    const z = 3.0 + rowIndex * 2.25;
    const floorY = rowIndex * 0.03;
    const entries = makeThreeBlockRowPositions(8, 14, 8, 1.25, 2.2);
    for (const e of entries) {
      const sectionId = `PF-${e.block}`;
      const sectionLabel =
        e.block === 'L'
          ? 'Pitch Floor Left'
          : e.block === 'C'
            ? 'Pitch Floor Center'
            : 'Pitch Floor Right';
      pushSeat({
        id: `PF-${row}-${padSeatNumber(e.seatNum)}`,
        tierId: 'pitch-floor',
        sectionId,
        sectionLabel,
        row,
        rowIndex,
        number: e.seatNum,
        label: `Pitch Floor Row ${row} Seat ${e.seatNum}`,
        pos: { x: e.x, y: floorY, z },
        isCenter: e.block === 'C',
        isSideBowl: false,
      });
    }
  }

  // 2. LOWER TIER (Curved stadium lower bowl; rear/outer rows beneath mid-tier overhang)
  // 2a. Left & Right Sides (8 rows x 20 seats x 2 = 320 seats)
  const lowerSideConfigs: Array<{
    side: 'L' | 'R';
    sign: -1 | 1;
    label: string;
  }> = [
    { side: 'L', sign: -1, label: 'Lower Tier Left' },
    { side: 'R', sign: 1, label: 'Lower Tier Right' },
  ];

  for (const sc of lowerSideConfigs) {
    for (let rowIndex = 0; rowIndex < 8; rowIndex++) {
      const row = rowLetter(rowIndex);
      const x = sc.sign * (24.5 + rowIndex * 2.3);
      const y = 2.4 + rowIndex * 0.85;
      const seatCount = 20;
      const zStart = -4.0;
      const zEnd = 39.0;
      const stepZ = (zEnd - zStart) / (seatCount - 1);
      for (let i = 0; i < seatCount; i++) {
        const seatNum = i + 1;
        const z = zStart + i * stepZ;
        pushSeat({
          id: `LT-${sc.side}-${row}-${padSeatNumber(seatNum)}`,
          tierId: 'lower-tier',
          sectionId: `LT-${sc.side}`,
          sectionLabel: sc.label,
          row,
          rowIndex,
          number: seatNum,
          label: `${sc.label} Row ${row} Seat ${seatNum}`,
          pos: { x, y, z },
          isCenter: false,
          isSideBowl: true,
        });
      }
    }
  }

  // 2b. Lower Tier Rear Center (8 rows x 22 seats = 176 seats)
  for (let rowIndex = 0; rowIndex < 8; rowIndex++) {
    const row = rowLetter(rowIndex);
    const baseZ = 44.5 + rowIndex * 2.55;
    const y = 2.4 + rowIndex * 0.85;
    const entries = makeThreeBlockRowPositions(6, 10, 6, 1.65, 2.0);
    for (const e of entries) {
      const curveZ = -0.0025 * e.x * e.x;
      pushSeat({
        id: `LT-C-${row}-${padSeatNumber(e.seatNum)}`,
        tierId: 'lower-tier',
        sectionId: 'LT-C',
        sectionLabel: 'Lower Tier Center',
        row,
        rowIndex,
        number: e.seatNum,
        label: `Lower Tier Center Row ${row} Seat ${e.seatNum}`,
        pos: { x: e.x, y, z: baseZ + curveZ },
        isCenter: e.block === 'C',
        isSideBowl: false,
      });
    }
  }

  // 2c. Lower Tier Curved Corners (8 rows, 52 seats/corner x 2 = 104 seats)
  const lowerCornerCounts = [3, 4, 5, 6, 7, 8, 9, 10];
  const lowerCornerConfigs: Array<{
    code: 'CL' | 'CR';
    sign: -1 | 1;
    label: string;
  }> = [
    { code: 'CL', sign: -1, label: 'Lower Tier Rear-Left Corner' },
    { code: 'CR', sign: 1, label: 'Lower Tier Rear-Right Corner' },
  ];

  for (const cc of lowerCornerConfigs) {
    for (let rowIndex = 0; rowIndex < lowerCornerCounts.length; rowIndex++) {
      const row = rowLetter(rowIndex);
      const count = lowerCornerCounts[rowIndex]!;
      const radius = 4.5 + rowIndex * 2.35;
      const y = 2.4 + rowIndex * 0.85;
      const thetaStart = (15 * Math.PI) / 180;
      const thetaEnd = (75 * Math.PI) / 180;
      const stepTheta = (thetaEnd - thetaStart) / (count - 1);
      for (let i = 0; i < count; i++) {
        const seatNum = i + 1;
        const theta = thetaStart + i * stepTheta;
        const x = cc.sign * (21.5 + radius * Math.cos(theta));
        const z = 41.0 + radius * Math.sin(theta);
        pushSeat({
          id: `LT-${cc.code}-${row}-${padSeatNumber(seatNum)}`,
          tierId: 'lower-tier',
          sectionId: `LT-${cc.code}`,
          sectionLabel: cc.label,
          row,
          rowIndex,
          number: seatNum,
          label: `${cc.label} Row ${row} Seat ${seatNum}`,
          pos: { x, y, z },
          isCenter: false,
          isSideBowl: true,
        });
      }
    }
  }

  // 3. MID TIER (Overhangs lower-tier; rear/outer rows beneath upper-tier overhang)
  const midBaseY = 14.5;

  // 3a. Mid Tier Left & Right Sides (6 rows x 22 seats x 2 = 264 seats)
  const midSideConfigs: Array<{
    side: 'L' | 'R';
    sign: -1 | 1;
    label: string;
  }> = [
    { side: 'L', sign: -1, label: 'Mid Tier Left' },
    { side: 'R', sign: 1, label: 'Mid Tier Right' },
  ];

  for (const sc of midSideConfigs) {
    for (let rowIndex = 0; rowIndex < 6; rowIndex++) {
      const row = rowLetter(rowIndex);
      const x = sc.sign * (36.2 + rowIndex * 2.15);
      const y = 14.9 + rowIndex * 1.5;
      const seatCount = 22;
      const zStart = -4.0;
      const zEnd = 52.0;
      const stepZ = (zEnd - zStart) / (seatCount - 1);
      for (let i = 0; i < seatCount; i++) {
        const seatNum = i + 1;
        const z = zStart + i * stepZ;
        pushSeat({
          id: `MT-${sc.side}-${row}-${padSeatNumber(seatNum)}`,
          tierId: 'mid-tier',
          sectionId: `MT-${sc.side}`,
          sectionLabel: sc.label,
          row,
          rowIndex,
          number: seatNum,
          label: `${sc.label} Row ${row} Seat ${seatNum}`,
          pos: { x, y, z },
          isCenter: false,
          isSideBowl: true,
        });
      }
    }
  }

  // 3b. Mid Tier Rear Center (8 rows x 28 seats = 224 seats)
  for (let rowIndex = 0; rowIndex < 8; rowIndex++) {
    const row = rowLetter(rowIndex);
    const baseZ = 58.0 + rowIndex * 2.55;
    const y = midBaseY + rowIndex * 1.05;
    const entries = makeThreeBlockRowPositions(8, 12, 8, 1.8, 2.2);
    for (const e of entries) {
      const curveZ = -0.0018 * e.x * e.x;
      pushSeat({
        id: `MT-C-${row}-${padSeatNumber(e.seatNum)}`,
        tierId: 'mid-tier',
        sectionId: 'MT-C',
        sectionLabel: 'Mid Tier Center',
        row,
        rowIndex,
        number: e.seatNum,
        label: `Mid Tier Center Row ${row} Seat ${e.seatNum}`,
        pos: { x: e.x, y, z: baseZ + curveZ },
        isCenter: e.block === 'C',
        isSideBowl: false,
      });
    }
  }

  // 3c. Mid Tier Curved Corners (6 rows, 33 seats/corner x 2 = 66 seats)
  const midCornerCounts = [3, 4, 5, 6, 7, 8];
  const midCornerConfigs: Array<{
    code: 'CL' | 'CR';
    sign: -1 | 1;
    label: string;
  }> = [
    { code: 'CL', sign: -1, label: 'Mid Tier Rear-Left Corner' },
    { code: 'CR', sign: 1, label: 'Mid Tier Rear-Right Corner' },
  ];

  for (const cc of midCornerConfigs) {
    const midBalcony = BALCONIES[0]!;
    for (let rowIndex = 0; rowIndex < midCornerCounts.length; rowIndex++) {
      const row = rowLetter(rowIndex);
      const count = midCornerCounts[rowIndex]!;
      const radius = 6.2 + rowIndex * 2.15;
      const thetaStart = (15 * Math.PI) / 180;
      const thetaEnd = (75 * Math.PI) / 180;
      const stepTheta = (thetaEnd - thetaStart) / (count - 1);
      for (let i = 0; i < count; i++) {
        const seatNum = i + 1;
        const theta = thetaStart + i * stepTheta;
        const x = cc.sign * (30.0 + radius * Math.cos(theta));
        const z = 54.5 + radius * Math.sin(theta);
        const absX = Math.abs(x);
        const tRear = Math.max(
          0,
          Math.min(
            1,
            (z - midBalcony.frontZ) / (midBalcony.rearZ - midBalcony.frontZ),
          ),
        );
        const rearDeckY =
          midBalcony.frontY + tRear * (midBalcony.rearY - midBalcony.frontY);
        const tSide = Math.max(
          0,
          Math.min(
            1,
            (absX - midBalcony.sideInnerX) /
              (midBalcony.sideOuterX - midBalcony.sideInnerX),
          ),
        );
        const sideDeckY =
          midBalcony.sideFrontY +
          tSide * (midBalcony.sideRearY - midBalcony.sideFrontY);
        const onSide = absX >= midBalcony.sideInnerX;
        const deckY = onSide ? Math.max(rearDeckY, sideDeckY) : rearDeckY;
        const y = Math.max(deckY + 0.35, midBaseY + rowIndex * 1.05);
        pushSeat({
          id: `MT-${cc.code}-${row}-${padSeatNumber(seatNum)}`,
          tierId: 'mid-tier',
          sectionId: `MT-${cc.code}`,
          sectionLabel: cc.label,
          row,
          rowIndex,
          number: seatNum,
          label: `${cc.label} Row ${row} Seat ${seatNum}`,
          pos: { x, y, z },
          isCenter: false,
          isSideBowl: true,
        });
      }
    }
  }

  // 4. UPPER TIER (Grand elevated top stadium deck beneath retractable Kallang dome)
  const upperBaseY = 28.0;

  // 4a. Upper Tier Left & Right Sides (5 rows x 22 seats x 2 = 220 seats)
  const upperSideConfigs: Array<{
    side: 'L' | 'R';
    sign: -1 | 1;
    label: string;
  }> = [
    { side: 'L', sign: -1, label: 'Upper Tier Left' },
    { side: 'R', sign: 1, label: 'Upper Tier Right' },
  ];

  for (const sc of upperSideConfigs) {
    for (let rowIndex = 0; rowIndex < 5; rowIndex++) {
      const row = rowLetter(rowIndex);
      const x = sc.sign * (44.0 + rowIndex * 2.4);
      const y = 28.2 + rowIndex * 2.75;
      const seatCount = 22;
      const zStart = -4.0;
      const zEnd = 64.0;
      const stepZ = (zEnd - zStart) / (seatCount - 1);
      for (let i = 0; i < seatCount; i++) {
        const seatNum = i + 1;
        const z = zStart + i * stepZ;
        pushSeat({
          id: `UT-${sc.side}-${row}-${padSeatNumber(seatNum)}`,
          tierId: 'upper-tier',
          sectionId: `UT-${sc.side}`,
          sectionLabel: sc.label,
          row,
          rowIndex,
          number: seatNum,
          label: `${sc.label} Row ${row} Seat ${seatNum}`,
          pos: { x, y, z },
          isCenter: false,
          isSideBowl: true,
        });
      }
    }
  }

  // 4b. Upper Tier Rear Center (7 rows x 28 seats = 196 seats)
  for (let rowIndex = 0; rowIndex < 7; rowIndex++) {
    const row = rowLetter(rowIndex);
    const baseZ = 70.5 + rowIndex * 2.85;
    const y = upperBaseY + rowIndex * 1.45;
    const entries = makeThreeBlockRowPositions(8, 12, 8, 2.15, 2.5);
    for (const e of entries) {
      const curveZ = -0.0014 * e.x * e.x;
      pushSeat({
        id: `UT-C-${row}-${padSeatNumber(e.seatNum)}`,
        tierId: 'upper-tier',
        sectionId: 'UT-C',
        sectionLabel: 'Upper Tier Center',
        row,
        rowIndex,
        number: e.seatNum,
        label: `Upper Tier Center Row ${row} Seat ${e.seatNum}`,
        pos: { x: e.x, y, z: baseZ + curveZ },
        isCenter: e.block === 'C',
        isSideBowl: false,
      });
    }
  }

  // 4c. Upper Tier Curved Corners (5 rows, 25 seats/corner x 2 = 50 seats)
  const upperCornerCounts = [3, 4, 5, 6, 7];
  const upperCornerConfigs: Array<{
    code: 'CL' | 'CR';
    sign: -1 | 1;
    label: string;
  }> = [
    { code: 'CL', sign: -1, label: 'Upper Tier Rear-Left Corner' },
    { code: 'CR', sign: 1, label: 'Upper Tier Rear-Right Corner' },
  ];

  for (const cc of upperCornerConfigs) {
    for (let rowIndex = 0; rowIndex < upperCornerCounts.length; rowIndex++) {
      const row = rowLetter(rowIndex);
      const count = upperCornerCounts[rowIndex]!;
      const radius = 6.5 + rowIndex * 2.65;
      const thetaStart = (15 * Math.PI) / 180;
      const thetaEnd = (75 * Math.PI) / 180;
      const stepTheta = (thetaEnd - thetaStart) / (count - 1);
      const upperBalcony = BALCONIES[1]!;
      for (let i = 0; i < count; i++) {
        const seatNum = i + 1;
        const theta = thetaStart + i * stepTheta;
        const x = cc.sign * (36.5 + radius * Math.cos(theta));
        const z = 67.0 + radius * Math.sin(theta);
        const absX = Math.abs(x);
        const tRear = Math.max(
          0,
          Math.min(1, (z - upperBalcony.frontZ) / (upperBalcony.rearZ - upperBalcony.frontZ)),
        );
        const rearDeckY =
          upperBalcony.frontY + tRear * (upperBalcony.rearY - upperBalcony.frontY);
        const tSide = Math.max(
          0,
          Math.min(
            1,
            (absX - upperBalcony.sideInnerX) /
              (upperBalcony.sideOuterX - upperBalcony.sideInnerX),
          ),
        );
        const sideDeckY =
          upperBalcony.sideFrontY +
          tSide * (upperBalcony.sideRearY - upperBalcony.sideFrontY);
        const y = Math.max(upperBaseY + rowIndex * 1.15, Math.max(rearDeckY, sideDeckY) + 0.55);
        pushSeat({
          id: `UT-${cc.code}-${row}-${padSeatNumber(seatNum)}`,
          tierId: 'upper-tier',
          sectionId: `UT-${cc.code}`,
          sectionLabel: cc.label,
          row,
          rowIndex,
          number: seatNum,
          label: `${cc.label} Row ${row} Seat ${seatNum}`,
          pos: { x, y, z },
          isCenter: false,
          isSideBowl: true,
        });
      }
    }
  }

  const countByTier = (tierId: VenueTierId): number =>
    seats.filter((s) => s.tierId === tierId).length;

  const tiers: readonly VenueTierMeta[] = [
    {
      id: 'pitch-floor',
      name: 'Pitch Floor',
      shortCode: 'PF',
      levelIndex: 0,
      description:
        'Flat concert seating across the stadium pitch directly facing the end-stage and flown line arrays.',
      seatCount: countByTier('pitch-floor'),
    },
    {
      id: 'lower-tier',
      name: 'Lower Tier',
      shortCode: 'LT',
      levelIndex: 1,
      description:
        'Sweeping curved lower concrete bowl wrapping the sidelines and rear end, with upper rows shaded by the mid-tier overhang.',
      seatCount: countByTier('lower-tier'),
    },
    {
      id: 'mid-tier',
      name: 'Mid Tier',
      shortCode: 'MT',
      levelIndex: 2,
      description:
        'Elevated club and middle bowl overhanging the lower tier, with rear rows tucked beneath the upper-tier concrete soffit.',
      seatCount: countByTier('mid-tier'),
    },
    {
      id: 'upper-tier',
      name: 'Upper Tier',
      shortCode: 'UT',
      levelIndex: 3,
      description:
        'Soaring upper bowl beneath the 310 m free-span retractable Kallang dome with panoramic stadium sightlines.',
      seatCount: countByTier('upper-tier'),
    },
  ];

  return {
    id: 'singapore-national-stadium',
    name: 'Singapore National Stadium',
    city: 'Singapore',
    country: 'Singapore',
    enclosureType: 'retractable-roof',
    architectureStyle: '310 m Free-Span Retractable Dome Stadium',
    acousticsDesigner: 'Arup Sport & DP Architects',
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
    defaultSeatId: 'LT-C-C-11',
    seats,
    seatLookupAggregation: SEAT_LOOKUP_AGGREGATION,
  };
}
