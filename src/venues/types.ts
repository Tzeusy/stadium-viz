export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

/** Open string identifier so any hall, theatre, arena, or stadium can define its own tiers. */
export type VenueTierId = string;

export type PriceCategory = 'CAT1' | 'CAT2' | 'CAT3' | 'CAT4' | 'CAT5';

export type SightlineQuality =
  | 'unobstructed'
  | 'elevated'
  | 'side-angle'
  | 'rear-stage'
  | 'under-balcony';

/** Open acoustic zone descriptor for arbitrary venues. */
export type AcousticZone = string;

export type SoundSourceMode = 'orchestra' | 'solo' | 'pa-line-array';

export type VenueEnclosureType =
  | 'enclosed-hall'
  | 'domed-arena'
  | 'retractable-roof'
  | 'open-air-stadium';

/** 6 standard ISO 3382-1 octave bands: 125 Hz, 250 Hz, 500 Hz, 1 kHz, 2 kHz, 4 kHz. */
export type BandValues = readonly [number, number, number, number, number, number];

export interface AcousticSurfaceMaterial {
  readonly absorption: BandValues; // 0.0 (reflective) .. 1.0 (absorptive / open sky)
  readonly scattering: number; // 0.0 (specular) .. 1.0 (diffuse)
}

export interface VenueSurfaceMaterials {
  readonly stage: AcousticSurfaceMaterial;
  readonly walls: AcousticSurfaceMaterial;
  readonly ceiling: AcousticSurfaceMaterial;
  readonly floor: AcousticSurfaceMaterial;
  readonly balcony: AcousticSurfaceMaterial;
  readonly canopy: AcousticSurfaceMaterial;
  readonly reverbChamber: AcousticSurfaceMaterial;
  readonly banner: AcousticSurfaceMaterial;
}

export interface OrchestraPitSpec {
  /** Depth of recessed orchestra pit immediately downstage of stage.frontEdgeZ (meters). */
  readonly depthM: number;
  /** Recessed pit floor height below y = 0 (typically negative, e.g. -1.4 m). */
  readonly recessedY: number;
  /** Optional pit width (defaults to stage.widthM). */
  readonly widthM?: number;
}

export interface VenueArchitectureProfile {
  readonly wallTreatment:
    | 'timber-louvres'
    | 'concrete-bowl'
    | 'acoustic-baffles'
    | 'neoclassical-plaster'
    | 'art-deco-fluted'
    | 'sculpted-theatre';
  readonly stageShape:
    | 'semi-circular'
    | 'rectangular'
    | 'end-stage'
    | 'in-the-round'
    | 'proscenium';
  readonly rearStageFeature:
    | 'pipe-organ'
    | 'led-wall'
    | 'proscenium-curtain'
    | 'open-bowl'
    | 'none';
  /** Visual styling for suspended acoustic reflectors (defaults to 'timber-clouds'). */
  readonly canopyStyle?: 'timber-clouds' | 'translucent-reflectors';
  /** Optional clear proscenium opening height above stage.heightM (meters). */
  readonly prosceniumHeightM?: number;
  /** Optional sunken orchestra pit recess immediately in front of the stage apron. */
  readonly orchestraPit?: OrchestraPitSpec;
  /** Optional relative/public URL to a custom Blender/Meshy .glb shell override. */
  readonly externalModelUrl?: string;
  readonly palette: {
    readonly shellHex: string;
    readonly woodPrimaryHex: string;
    readonly woodAccentHex: string;
    readonly seatFabricHex: string;
    readonly metalRailHex: string;
    readonly stageFloorHex: string;
  };
}

export interface SoundSourceSpec {
  readonly id: string;
  readonly label: string;
  readonly position: Vec3;
  readonly direction: Vec3;
  readonly directivityExponent: number;
  readonly weight: number;
  readonly pan: number; // -1 left .. +1 right
}

export interface SeatSightline {
  readonly distanceToStageM: number;
  readonly horizontalAngleDeg: number;
  readonly verticalAngleDeg: number;
  readonly underOverhang: boolean;
  readonly overhangClearanceM: number | null;
  readonly quality: SightlineQuality;
  readonly note: string;
}

export interface Seat {
  readonly id: string;
  readonly instanceIndex: number;
  readonly tierId: VenueTierId;
  readonly sectionId: string;
  readonly sectionLabel: string;
  readonly row: string;
  readonly number: number;
  readonly label: string;
  readonly position: Vec3;
  readonly eyePosition: Vec3;
  readonly facingYawRad: number;
  readonly facingPitchRad: number;
  readonly map2D: Vec2;
  readonly sightline: SeatSightline;
  readonly priceCategory: PriceCategory;
  readonly acousticZone: AcousticZone;
}

export interface VenueTierMeta {
  readonly id: VenueTierId;
  readonly name: string;
  readonly shortCode: string;
  readonly levelIndex: number;
  readonly description: string;
  readonly seatCount: number;
}

export interface BalconySpec {
  readonly tierId: VenueTierId;
  readonly frontZ: number;
  readonly rearZ: number;
  /** Floor height of the front row (Row A) of the rear center balcony; deeper rows step up via row risers. */
  readonly frontY: number;
  /** Structural rear concourse height behind the balcony seating rows. */
  readonly rearY: number;
  /** Underside soffit height at frontZ (directly overhangs lower tiers). */
  readonly soffitFrontY: number;
  /** Underside soffit height at rearZ. */
  readonly soffitRearY: number;
  /**
   * Optional parabolic forward bow of the rear balcony front lip (meters):
   * at x = ±outerX, the front lip curves toward the stage (-Z) by frontCurveDepthM,
   * creating authentic horseshoe / fan-shaped balconies. Defaults to 0 (straight).
   */
  readonly frontCurveDepthM?: number;
  /** Optional solid front parapet lip height above frontY (meters; defaults to 0.66 m). */
  readonly parapetHeightM?: number;
  /** Optional solid side-gallery parapet lip height above sideFrontY (meters; defaults to 0.72 m). */
  readonly sideParapetHeightM?: number;
  /** Optional rear-balcony top handrail height above frontY (meters; defaults to parapetHeightM + 0.44 m). */
  readonly railHeightM?: number;
  /** Optional side-gallery top handrail height above sideFrontY (meters; defaults to sideParapetHeightM + 0.48 m). */
  readonly sideRailHeightM?: number;
  /** When false, renders a rear-only balcony without left/right side gallery wings. Defaults to true. */
  readonly hasSideGalleries?: boolean;
  readonly sideInnerX: number;
  readonly sideOuterX: number;
  readonly sideStartZ: number;
  readonly sideEndZ: number;
  readonly sideFrontY: number;
  readonly sideRearY: number;
  /** Underside soffit height along side gallery balconies. */
  readonly sideSoffitY: number;
}

export interface CanopySpec {
  readonly defaultHeightM: number;
  readonly minHeightM: number;
  readonly maxHeightM: number;
  readonly panelCount: number;
  readonly widthM: number;
  readonly zMinM: number;
  readonly zMaxM: number;
}

export interface StageSpec {
  readonly widthM: number;
  readonly depthM: number;
  readonly heightM: number;
  readonly frontEdgeZ: number;
  readonly focusPoint: Vec3;
  readonly orchestraSources: readonly SoundSourceSpec[];
  readonly soloSources: readonly SoundSourceSpec[];
  readonly paSources: readonly SoundSourceSpec[];
}

export interface AcousticPreset {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly canopyHeightM: number | null;
  readonly chamberDoorOpenness: number; // 0..1
  readonly bannerAbsorption: number; // 0..1
  readonly roofOpenRatio: number; // 0 (closed) .. 1 (open sky)
  readonly soundSourceMode: SoundSourceMode;
  readonly targetRt60Sec: number;
}

export interface VenueDimensions {
  readonly widthM: number;
  readonly minZM: number;
  readonly maxZM: number;
  readonly ceilingHeightM: number;
  readonly hallVolumeM3: number;
  readonly reverbChamberVolumeM3: number;
}

export interface VenueCapacity {
  readonly standard: number;
  readonly choir: number;
  readonly total: number;
}

export interface AggregatedSectionBlockSpec {
  readonly targetTierId: VenueTierId;
  readonly targetSectionId: string;
  readonly sectionStart: number;
  readonly sectionEnd: number;
  /** Direction along the modeled section's seat ordering as section numbers increase (+1 or -1). */
  readonly alongDirection: 1 | -1;
  /** Optional normalized sub-slice [start01, end01] within the modeled section (defaults to [0, 1]). */
  readonly targetSeatSlice?: readonly [number, number];
  /** Valid real-world alphabetical row sequence front-to-back (e.g. A–Z, AA–FF). */
  readonly rowOrder: readonly string[];
  /** Optional valid numeric row range front-to-back (e.g. Row 1–28 on Indoor Stadium Level 2). */
  readonly numericRowRange?: { readonly min: number; readonly max: number };
  /** Typical real-world seats per row within a single numbered section. */
  readonly seatsPerSectionRow: number;
  /** Optional note for near-stage / restricted-angle sections in end-stage configuration. */
  readonly viewNote?: string;
}

export interface AggregatedFloorZoneSpec {
  /** Case-insensitive real-world floor/standing block aliases (e.g. 'PB1', 'Pen A', 'Floor A'). */
  readonly aliases: readonly string[];
  readonly displayName: string;
  readonly targetTierId: VenueTierId;
  /** Normalized [0..1] horizontal span (left->right) within the floor tier. */
  readonly xSpan: readonly [number, number];
  /** Normalized [0..1] depth span (front->back) within the floor tier. */
  readonly zSpan: readonly [number, number];
  readonly rowOrder: readonly string[];
  readonly numericRowRange?: { readonly min: number; readonly max: number };
  readonly seatsPerRow: number;
}

export interface VenueSeatAggregationSpec {
  /** Real-world full venue capacity represented by this downsampled model (e.g. 55000 or 12000). */
  readonly realWorldCapacity: number;
  /** Human-readable description of the real-world ticket mapping convention. */
  readonly mappingLabel: string;
  /** Suggested real-world ticket lookup example shown in Ctrl+K command bar. */
  readonly sampleQuery: string;
  readonly numberedSections: readonly AggregatedSectionBlockSpec[];
  readonly floorZones: readonly AggregatedFloorZoneSpec[];
}

export interface VenueDefinition {
  readonly id: string;
  readonly name: string;
  readonly city: string;
  readonly country: string;
  readonly enclosureType: VenueEnclosureType;
  readonly architectureStyle: string;
  readonly acousticsDesigner: string;
  readonly officialUrl?: string;
  readonly architecture: VenueArchitectureProfile;
  readonly surfaceMaterials: VenueSurfaceMaterials;
  readonly capacity: VenueCapacity;
  readonly dimensions: VenueDimensions;
  readonly stage: StageSpec;
  readonly canopy: CanopySpec | null;
  readonly balconies: readonly BalconySpec[];
  readonly tiers: readonly VenueTierMeta[];
  readonly acousticPresets: readonly AcousticPreset[];
  readonly defaultSeatId: string;
  readonly seats: readonly Seat[];
  /**
   * Optional declarative mapping from full real-world venue tickets (e.g. 55,000-seat
   * stadium sections/rows/seats) onto downsampled/aggregated modeled seats.
   */
  readonly seatLookupAggregation?: VenueSeatAggregationSpec;
}

export interface VenueSummary {
  readonly id: string;
  readonly name: string;
  readonly city: string;
  readonly country: string;
  readonly totalSeats: number;
  readonly architectureStyle: string;
  readonly acousticsDesigner?: string;
  readonly officialUrl?: string;
}
