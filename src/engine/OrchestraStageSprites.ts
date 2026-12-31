import * as THREE from 'three/webgpu';
import type { StageSpec } from '../venues/types';
import type { StageInstrumentKind, StageSoundSourceBeacon } from './types';

interface SymphonicSectionPlacement {
  readonly id: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly instrument: StageInstrumentKind;
  readonly xNorm: number;
  readonly zNorm: number;
  readonly yOffsetM: number;
  readonly colorHex: string;
  readonly weight: number;
  readonly spriteScale: number;
}

/**
 * Authentic modern/American concert symphonic orchestra seating plan
 * (as performed by the Singapore Symphony Orchestra at Esplanade Concert Hall & Victoria Concert Hall),
 * normalized to fit cleanly inside any venue's StageSpec dimensions.
 */
const SYMPHONIC_ORCHESTRA_SECTIONS: readonly SymphonicSectionPlacement[] = [
  {
    id: 'orch-conductor',
    label: 'Conductor Podium (Downstage Center)',
    shortLabel: 'Conductor',
    instrument: 'conductor',
    xNorm: 0.0,
    zNorm: 0.14,
    yOffsetM: 1.05,
    colorHex: '#f8e3a3',
    weight: 0.65,
    spriteScale: 0.92,
  },
  {
    id: 'orch-violins-1',
    label: 'First Violins (Stage Left Front)',
    shortLabel: 'Violins I',
    instrument: 'violin',
    xNorm: -0.34,
    zNorm: 0.24,
    yOffsetM: 1.02,
    colorHex: '#f5b041',
    weight: 1.0,
    spriteScale: 1.04,
  },
  {
    id: 'orch-violins-2',
    label: 'Second Violins (Inner Stage Left)',
    shortLabel: 'Violins II',
    instrument: 'violin',
    xNorm: -0.17,
    zNorm: 0.36,
    yOffsetM: 1.02,
    colorHex: '#f7dc6f',
    weight: 0.9,
    spriteScale: 0.98,
  },
  {
    id: 'orch-violas',
    label: 'Violas (Inner Stage Right)',
    shortLabel: 'Violas',
    instrument: 'viola',
    xNorm: 0.16,
    zNorm: 0.36,
    yOffsetM: 1.02,
    colorHex: '#5dade2',
    weight: 0.85,
    spriteScale: 0.98,
  },
  {
    id: 'orch-cellos',
    label: 'Cellos (Stage Right Front)',
    shortLabel: 'Cellos',
    instrument: 'cello',
    xNorm: 0.34,
    zNorm: 0.25,
    yOffsetM: 1.0,
    colorHex: '#ec7063',
    weight: 0.95,
    spriteScale: 1.08,
  },
  {
    id: 'orch-double-basses',
    label: 'Double Basses (Upstage Far Right)',
    shortLabel: 'Basses',
    instrument: 'double-bass',
    xNorm: 0.4,
    zNorm: 0.56,
    yOffsetM: 1.28,
    colorHex: '#cd6155',
    weight: 0.85,
    spriteScale: 1.15,
  },
  {
    id: 'orch-harp',
    label: 'Concert Harp (Mid Stage Far Left)',
    shortLabel: 'Harp',
    instrument: 'harp',
    xNorm: -0.39,
    zNorm: 0.56,
    yOffsetM: 1.24,
    colorHex: '#f9e79f',
    weight: 0.72,
    spriteScale: 1.08,
  },
  {
    id: 'orch-woodwinds',
    label: 'Flutes, Oboes, Clarinets & Bassoons (Center Riser)',
    shortLabel: 'Woodwinds',
    instrument: 'woodwinds',
    xNorm: -0.04,
    zNorm: 0.54,
    yOffsetM: 1.2,
    colorHex: '#58d68d',
    weight: 0.9,
    spriteScale: 1.0,
  },
  {
    id: 'orch-horns',
    label: 'French Horns (Upstage Left Riser)',
    shortLabel: 'Horns',
    instrument: 'horn',
    xNorm: -0.22,
    zNorm: 0.7,
    yOffsetM: 1.4,
    colorHex: '#f0b27a',
    weight: 0.88,
    spriteScale: 1.02,
  },
  {
    id: 'orch-brass',
    label: 'Trumpets, Trombones & Tuba (Upstage Right Riser)',
    shortLabel: 'Brass',
    instrument: 'brass',
    xNorm: 0.22,
    zNorm: 0.72,
    yOffsetM: 1.42,
    colorHex: '#eb984e',
    weight: 0.95,
    spriteScale: 1.05,
  },
  {
    id: 'orch-timpani',
    label: 'Timpani & Percussion (Upstage Center Riser)',
    shortLabel: 'Timpani',
    instrument: 'timpani',
    xNorm: 0.0,
    zNorm: 0.84,
    yOffsetM: 1.54,
    colorHex: '#af7ac5',
    weight: 0.95,
    spriteScale: 1.12,
  },
];

/**
 * Generates an authentic 11-section symphonic orchestra sprite layout scaled
 * cleanly within any venue's StageSpec bounds (safe on both compact heritage
 * stages like Victoria Theatre and wide arena/concert stages).
 */
export function buildSymphonicOrchestraBeacons(
  stage: StageSpec,
): readonly StageSoundSourceBeacon[] {
  const usableWidth = Math.min(stage.widthM * 0.84, 24.0);
  const usableDepth = Math.min(stage.depthM * 0.9, 14.0);
  const maxAbsX = Math.max(1.0, stage.widthM / 2 - 0.75);
  const minZ = stage.frontEdgeZ - stage.depthM + 0.75;
  const maxZ = stage.frontEdgeZ - 0.65;

  return SYMPHONIC_ORCHESTRA_SECTIONS.map((sec) => {
    const rawX = sec.xNorm * usableWidth;
    const rawZ = stage.frontEdgeZ - sec.zNorm * usableDepth;
    const x = Math.max(-maxAbsX, Math.min(maxAbsX, rawX));
    const z = Math.max(minZ, Math.min(maxZ, rawZ));
    const y = stage.heightM + sec.yOffsetM;

    return {
      id: sec.id,
      label: sec.label,
      shortLabel: sec.shortLabel,
      instrument: sec.instrument,
      position: {
        x: Math.round(x * 1000) / 1000,
        y: Math.round(y * 1000) / 1000,
        z: Math.round(z * 1000) / 1000,
      },
      colorHex: sec.colorHex,
      weight: sec.weight,
      spriteScale: sec.spriteScale,
    };
  });
}

/**
 * Infers the best instrument icon kind from a beacon's id/label when no explicit
 * `instrument` field was provided by the caller.
 */
export function inferStageInstrumentKind(
  beacon: Pick<StageSoundSourceBeacon, 'id' | 'label' | 'instrument'>,
): StageInstrumentKind {
  if (beacon.instrument) return beacon.instrument;
  const hay = `${beacon.id} ${beacon.label}`.toLowerCase();
  if (hay.includes('pa') || hay.includes('array') || hay.includes('speaker') || hay.includes('outfill')) {
    return 'speaker';
  }
  if (hay.includes('conductor') || hay.includes('podium')) return 'conductor';
  if (hay.includes('piano') || hay.includes('solo')) return 'piano';
  if (hay.includes('timpani') || hay.includes('percussion') || hay.includes('drum')) return 'timpani';
  if (hay.includes('horn')) return 'horn';
  if (hay.includes('brass') || hay.includes('trumpet') || hay.includes('trombone')) return 'brass';
  if (hay.includes('flute')) return 'flute';
  if (hay.includes('woodwind') || hay.includes('clarinet') || hay.includes('oboe')) return 'woodwinds';
  if (hay.includes('harp')) return 'harp';
  if (hay.includes('double') || hay.includes('contrabass') || hay.includes('basses')) return 'double-bass';
  if (hay.includes('cello')) return 'cello';
  if (hay.includes('viola')) return 'viola';
  return 'violin';
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawBowedStringBody(
  ctx: CanvasRenderingContext2D,
  scaleX: number,
  scaleY: number,
  fillHex: string,
  accentHex: string,
  hasEndpin: boolean,
  bowHorizontal: boolean,
): void {
  ctx.save();
  ctx.translate(128, 108);

  // Subtle drop shadow
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 12;

  // Endpin (cello & double bass)
  if (hasEndpin) {
    ctx.strokeStyle = '#e5e7eb';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, 48 * scaleY);
    ctx.lineTo(0, 74);
    ctx.stroke();
  }

  // Neck & scroll
  ctx.strokeStyle = '#3b2416';
  ctx.lineWidth = 8 * Math.min(1.1, scaleX);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -34 * scaleY);
  ctx.lineTo(0, -78 * Math.min(1.1, scaleY));
  ctx.stroke();

  // Scroll curl + tuning pegs
  ctx.fillStyle = accentHex;
  ctx.beginPath();
  ctx.arc(0, -82 * Math.min(1.1, scaleY), 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#f8e9c8';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-10, -72 * Math.min(1.1, scaleY));
  ctx.lineTo(10, -72 * Math.min(1.1, scaleY));
  ctx.moveTo(-9, -64 * Math.min(1.1, scaleY));
  ctx.lineTo(9, -64 * Math.min(1.1, scaleY));
  ctx.stroke();

  // Figure-8 acoustic soundbox (upper bout + C-bout waist + lower bout)
  ctx.fillStyle = fillHex;
  ctx.strokeStyle = '#fff3d6';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, -42 * scaleY);
  ctx.bezierCurveTo(
    26 * scaleX,
    -42 * scaleY,
    29 * scaleX,
    -18 * scaleY,
    17 * scaleX,
    -6 * scaleY,
  );
  ctx.bezierCurveTo(
    11 * scaleX,
    0,
    11 * scaleX,
    8 * scaleY,
    20 * scaleX,
    14 * scaleY,
  );
  ctx.bezierCurveTo(
    36 * scaleX,
    24 * scaleY,
    34 * scaleX,
    52 * scaleY,
    0,
    52 * scaleY,
  );
  ctx.bezierCurveTo(
    -34 * scaleX,
    52 * scaleY,
    -36 * scaleX,
    24 * scaleY,
    -20 * scaleX,
    14 * scaleY,
  );
  ctx.bezierCurveTo(
    -11 * scaleX,
    8 * scaleY,
    -11 * scaleX,
    0,
    -17 * scaleX,
    -6 * scaleY,
  );
  ctx.bezierCurveTo(
    -29 * scaleX,
    -18 * scaleY,
    -26 * scaleX,
    -42 * scaleY,
    0,
    -42 * scaleY,
  );
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Fingerboard & tailpiece
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#1b1411';
  ctx.fillRect(-4 * scaleX, -58 * scaleY, 8 * scaleX, 50 * scaleY);
  ctx.beginPath();
  ctx.moveTo(-6 * scaleX, 44 * scaleY);
  ctx.lineTo(6 * scaleX, 44 * scaleY);
  ctx.lineTo(3.5 * scaleX, 20 * scaleY);
  ctx.lineTo(-3.5 * scaleX, 20 * scaleY);
  ctx.closePath();
  ctx.fill();

  // Bridge & f-holes
  ctx.fillStyle = '#fef3c7';
  ctx.fillRect(-10 * scaleX, 11 * scaleY, 20 * scaleX, 3.5);
  ctx.strokeStyle = '#22130b';
  ctx.lineWidth = 2.6;
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(s * 12 * scaleX, 2 * scaleY);
    ctx.quadraticCurveTo(s * 17 * scaleX, 14 * scaleY, s * 11 * scaleX, 25 * scaleY);
    ctx.stroke();
  }

  // Strings
  ctx.strokeStyle = 'rgba(255, 250, 235, 0.72)';
  ctx.lineWidth = 1.2;
  for (const offset of [-2.4, -0.8, 0.8, 2.4]) {
    ctx.beginPath();
    ctx.moveTo(offset * scaleX, -62 * scaleY);
    ctx.lineTo(offset * scaleX, 38 * scaleY);
    ctx.stroke();
  }

  // Bow across strings
  ctx.strokeStyle = '#f8e9c8';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  if (bowHorizontal) {
    ctx.moveTo(-58, 4);
    ctx.lineTo(58, -4);
  } else {
    ctx.moveTo(-48, 36);
    ctx.lineTo(52, -38);
  }
  ctx.stroke();

  ctx.restore();
}

function drawInstrumentGlyph(
  ctx: CanvasRenderingContext2D,
  instrument: StageInstrumentKind,
  accentHex: string,
): void {
  if (instrument === 'violin') {
    drawBowedStringBody(ctx, 0.92, 0.92, '#b9692d', accentHex, false, false);
    return;
  }
  if (instrument === 'viola') {
    drawBowedStringBody(ctx, 1.04, 1.0, '#9c4e24', accentHex, false, false);
    return;
  }
  if (instrument === 'cello') {
    drawBowedStringBody(ctx, 1.15, 1.14, '#a64328', accentHex, true, true);
    return;
  }
  if (instrument === 'double-bass') {
    drawBowedStringBody(ctx, 1.24, 1.2, '#7d3420', accentHex, true, true);
    return;
  }

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 12;

  if (instrument === 'harp') {
    // Sweeping gilded concert harp
    ctx.strokeStyle = '#f6d27a';
    ctx.fillStyle = '#d49d3a';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    // Vertical gilded pillar
    ctx.beginPath();
    ctx.moveTo(86, 40);
    ctx.lineTo(86, 166);
    ctx.stroke();
    // Base pedestal
    ctx.fillRect(74, 160, 56, 10);
    // Soundboard sloping upstage
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(122, 162);
    ctx.lineTo(176, 72);
    ctx.stroke();
    // S-curved harmonic neck
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(86, 42);
    ctx.bezierCurveTo(114, 28, 146, 82, 176, 72);
    ctx.stroke();
    // Gilded harp strings
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255, 248, 220, 0.85)';
    ctx.lineWidth = 1.6;
    for (let i = 1; i <= 9; i += 1) {
      const t = i / 10;
      const topX = 88 + t * 82;
      const topY = 44 + t * 32 + Math.sin(t * Math.PI) * 10;
      const botX = 96 + t * 52;
      const botY = 160 - t * 62;
      ctx.beginPath();
      ctx.moveTo(topX, topY);
      ctx.lineTo(botX, botY);
      ctx.stroke();
    }
  } else if (instrument === 'flute') {
    // Transverse silver concert flute
    ctx.translate(128, 108);
    ctx.rotate(-0.42);
    ctx.fillStyle = '#e5eef5';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    drawRoundedRect(ctx, -78, -6, 156, 12, 6);
    ctx.fill();
    ctx.stroke();
    // Silver key cups
    ctx.shadowBlur = 0;
    ctx.fillStyle = accentHex;
    for (const kx of [-44, -22, -6, 10, 26, 44, 58]) {
      ctx.beginPath();
      ctx.arc(kx, -8, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (instrument === 'woodwinds') {
    // Crossed concert flute + clarinet with flared bell
    ctx.translate(128, 108);
    // Clarinet body (ebony + silver keywork)
    ctx.save();
    ctx.rotate(0.55);
    ctx.fillStyle = '#1f2937';
    ctx.strokeStyle = '#e5e7eb';
    ctx.lineWidth = 2.5;
    drawRoundedRect(ctx, -8, -70, 16, 118, 4);
    ctx.fill();
    ctx.stroke();
    // Flared bell
    ctx.beginPath();
    ctx.moveTo(-9, 46);
    ctx.lineTo(9, 46);
    ctx.lineTo(18, 70);
    ctx.lineTo(-18, 70);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Silver rings & tone holes
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#d1fae5';
    for (const ky of [-42, -26, -10, 6, 22, 36]) {
      ctx.beginPath();
      ctx.arc(0, ky, 3.8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    // Transverse silver flute crossing behind/front
    ctx.save();
    ctx.rotate(-0.52);
    ctx.fillStyle = '#e2f1ea';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    drawRoundedRect(ctx, -76, -5, 152, 10, 5);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  } else if (instrument === 'horn') {
    // Coiled golden French horn with flared bell
    ctx.translate(126, 110);
    ctx.strokeStyle = '#f2be63';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(-4, -2, 40, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#fce3a8';
    ctx.beginPath();
    ctx.arc(-4, -2, 27, 0, Math.PI * 2);
    ctx.stroke();
    // Flared bell extending bottom-right
    ctx.fillStyle = '#e6a33e';
    ctx.strokeStyle = '#fff3d6';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(22, 20);
    ctx.quadraticCurveTo(50, 30, 68, 56);
    ctx.lineTo(34, 68);
    ctx.quadraticCurveTo(22, 44, 14, 28);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Leadpipe & 3 rotary valves
    ctx.strokeStyle = '#fef3c7';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-42, -16);
    ctx.lineTo(-68, -44);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#fff7ed';
    for (const vx of [-14, -4, 6]) {
      ctx.beginPath();
      ctx.arc(vx, -2, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (instrument === 'brass') {
    // Gleaming concert trumpet
    ctx.translate(128, 108);
    ctx.rotate(-0.28);
    ctx.strokeStyle = '#f5b041';
    ctx.fillStyle = '#f5b041';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    // Main tubing + tuning slide loop
    ctx.beginPath();
    ctx.moveTo(-72, -4);
    ctx.lineTo(36, -4);
    ctx.stroke();
    ctx.lineWidth = 6;
    drawRoundedRect(ctx, -38, -4, 64, 22, 10);
    ctx.stroke();
    // Flared brass bell
    ctx.strokeStyle = '#fff3d6';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(30, -9);
    ctx.quadraticCurveTo(56, -12, 74, -28);
    ctx.lineTo(74, 20);
    ctx.quadraticCurveTo(56, 4, 30, 1);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // 3 piston valves
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#fffbeb';
    for (const vx of [-16, -5, 6]) {
      ctx.fillRect(vx - 3, -24, 6, 36);
    }
  } else if (instrument === 'timpani') {
    // Pair of copper kettle drums with crossed felt mallets
    const drawKettle = (cx: number, cy: number, r: number) => {
      // Tripod legs
      ctx.strokeStyle = '#9ca3af';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.72, cy + 4);
      ctx.lineTo(cx - r * 0.85, cy + r * 1.15);
      ctx.moveTo(cx + r * 0.72, cy + 4);
      ctx.lineTo(cx + r * 0.85, cy + r * 1.15);
      ctx.moveTo(cx, cy + r * 0.85);
      ctx.lineTo(cx, cy + r * 1.18);
      ctx.stroke();
      // Copper bowl
      ctx.fillStyle = '#b8622e';
      ctx.strokeStyle = '#f8d59b';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI, false);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Calfskin/Mylar drumhead ellipse
      ctx.fillStyle = '#f5ecd9';
      ctx.beginPath();
      ctx.ellipse(cx, cy, r, r * 0.34, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    };
    drawKettle(94, 118, 36);
    drawKettle(162, 124, 32);
    // Crossed felt mallets hovering above drumheads
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#e5d4b7';
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(74, 48);
    ctx.lineTo(136, 98);
    ctx.moveTo(182, 48);
    ctx.lineTo(120, 98);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(136, 98, 7.5, 0, Math.PI * 2);
    ctx.arc(120, 98, 7.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (instrument === 'piano') {
    // Open-lid Concert Grand Piano silhouette
    ctx.fillStyle = '#18181b';
    ctx.strokeStyle = '#f8e3a3';
    ctx.lineWidth = 3;
    // Piano legs
    ctx.fillRect(68, 134, 10, 34);
    ctx.fillRect(166, 134, 10, 34);
    ctx.fillRect(118, 138, 9, 30);
    // Case body
    drawRoundedRect(ctx, 58, 106, 132, 32, 6);
    ctx.fill();
    ctx.stroke();
    // Open sweeping lid + brass prop stick
    ctx.beginPath();
    ctx.moveTo(64, 106);
    ctx.lineTo(156, 46);
    ctx.quadraticCurveTo(184, 52, 186, 86);
    ctx.lineTo(186, 106);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#f5b041';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(148, 106);
    ctx.lineTo(156, 52);
    ctx.stroke();
    // Ivory keyboard strip
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#fefce8';
    ctx.fillRect(62, 114, 52, 11);
    ctx.fillStyle = '#18181b';
    for (const kx of [68, 75, 86, 93, 100]) {
      ctx.fillRect(kx, 114, 4, 6);
    }
  } else if (instrument === 'conductor') {
    // Music stand with open orchestral score & crossed baton
    ctx.strokeStyle = '#d4af68';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    // Stand post + tripod
    ctx.beginPath();
    ctx.moveTo(128, 112);
    ctx.lineTo(128, 166);
    ctx.moveTo(100, 170);
    ctx.lineTo(128, 154);
    ctx.lineTo(156, 170);
    ctx.stroke();
    // Open score desk
    ctx.fillStyle = '#faf3e0';
    ctx.strokeStyle = '#d4af68';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(74, 72);
    ctx.lineTo(128, 82);
    ctx.lineTo(182, 72);
    ctx.lineTo(174, 120);
    ctx.lineTo(128, 128);
    ctx.lineTo(82, 120);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Center crease + score staves
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(71, 56, 36, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(128, 82);
    ctx.lineTo(128, 128);
    for (let s = 0; s < 3; s += 1) {
      const sy = 90 + s * 11;
      ctx.moveTo(86, sy - 3);
      ctx.lineTo(120, sy + 2);
      ctx.moveTo(136, sy + 2);
      ctx.lineTo(170, sy - 3);
    }
    ctx.stroke();
    // Conductor's ivory baton
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(92, 54);
    ctx.lineTo(166, 38);
    ctx.stroke();
  } else {
    // 'speaker': curved concert line-array cabinets + dispersion wave arcs
    ctx.fillStyle = '#1f2937';
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 3;
    for (let idx = 0; idx < 4; idx += 1) {
      ctx.save();
      ctx.translate(108 + idx * 3, 66 + idx * 24);
      ctx.rotate(idx * 0.08);
      drawRoundedRect(ctx, -28, -10, 56, 20, 4);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    // Acoustic dispersion arcs
    ctx.shadowBlur = 0;
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 3.5;
    for (const r of [24, 40, 56]) {
      ctx.beginPath();
      ctx.arc(136, 102, r, -0.58, 0.58);
      ctx.stroke();
    }
  }

  ctx.restore();
}

/**
 * Converts any valid CSS/hex color (3-char hex, 6-char hex, named color, rgb())
 * into a safe Canvas `rgba(r, g, b, alpha)` string so alpha stops never throw SyntaxError.
 */
export function colorWithAlpha(colorInput: string, alpha01: number): string {
  const a = Math.max(0, Math.min(1, alpha01));
  const parsed = new THREE.Color();
  let ok = false;
  try {
    // Strip optional 8-digit hex alpha suffix before parsing with THREE.Color
    const trimmed = colorInput.trim();
    const normalized = /^#[0-9a-f]{8}$/i.test(trimmed)
      ? trimmed.slice(0, 7)
      : trimmed;
    parsed.set(normalized);
    ok = true;
  } catch {
    ok = false;
  }
  if (!ok) {
    parsed.set('#f5b041');
  }
  const srgb = { r: 0, g: 0, b: 0 };
  parsed.getRGB(srgb, THREE.SRGBColorSpace);
  const r = Math.round(Math.max(0, Math.min(1, srgb.r)) * 255);
  const g = Math.round(Math.max(0, Math.min(1, srgb.g)) * 255);
  const b = Math.round(Math.max(0, Math.min(1, srgb.b)) * 255);
  return `rgba(${r}, ${g}, ${b}, ${Math.round(a * 1000) / 1000})`;
}

function createInstrumentSpriteTexture(
  instrument: StageInstrumentKind,
  colorHex: string,
  shortLabel: string,
): THREE.Texture {
  // Clean headless Node/Vitest fallback (no DOM document required)
  if (typeof document === 'undefined') {
    const data = new Uint8Array([255, 220, 140, 255]);
    const fallback = new THREE.DataTexture(data, 1, 1);
    fallback.needsUpdate = true;
    fallback.userData.sharedVenueTexture = true;
    return fallback;
  }

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    const data = new Uint8Array([255, 220, 140, 255]);
    const fallback = new THREE.DataTexture(data, 1, 1);
    fallback.needsUpdate = true;
    fallback.userData.sharedVenueTexture = true;
    return fallback;
  }

  ctx.clearRect(0, 0, size, size);

  // Soft circular architectural spotlight medallion behind the instrument
  const halo = ctx.createRadialGradient(128, 108, 14, 128, 108, 92);
  halo.addColorStop(0, colorWithAlpha(colorHex, 0.33));
  halo.addColorStop(0.55, colorWithAlpha(colorHex, 0.13));
  halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(128, 108, 92, 0, Math.PI * 2);
  ctx.fill();

  // Subtle dark circular emblem backing so instruments stay readable against bright pipe organs & LED walls
  ctx.fillStyle = 'rgba(13, 15, 22, 0.72)';
  ctx.strokeStyle = colorWithAlpha(colorHex, 0.8);
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.arc(128, 108, 78, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Crisp vector instrument silhouette
  drawInstrumentGlyph(ctx, instrument, colorHex);

  // Clean architectural section label plaque below the emblem
  if (shortLabel) {
    const cleanText = shortLabel.slice(0, 14);
    ctx.font = '600 24px Inter, system-ui, -apple-system, sans-serif';
    const textW = ctx.measureText(cleanText).width;
    const pillW = Math.min(238, Math.max(92, textW + 28));
    const pillH = 38;
    const pillX = (size - pillW) / 2;
    const pillY = 202;

    ctx.fillStyle = 'rgba(10, 12, 18, 0.88)';
    ctx.strokeStyle = colorWithAlpha(colorHex, 0.87);
    ctx.lineWidth = 2.5;
    drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 19);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cleanText, size / 2, pillY + pillH / 2 + 1);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  texture.userData.sharedVenueTexture = true;
  return texture;
}

/**
 * Caches and owns procedural orchestral instrument sprite textures for a
 * `VenueSceneBuilder` instance, guaranteeing zero GPU texture leaks on dispose.
 */
export class OrchestraSpriteAtlas {
  private readonly cache = new Map<string, THREE.Texture>();

  getTexture(
    instrument: StageInstrumentKind,
    colorHex: string,
    shortLabel: string,
  ): THREE.Texture {
    const key = `${instrument}|${colorHex.toLowerCase()}|${shortLabel}`;
    const existing = this.cache.get(key);
    if (existing) return existing;
    const created = createInstrumentSpriteTexture(
      instrument,
      colorHex,
      shortLabel,
    );
    this.cache.set(key, created);
    return created;
  }

  get size(): number {
    return this.cache.size;
  }

  dispose(): void {
    for (const tex of this.cache.values()) {
      tex.dispose();
    }
    this.cache.clear();
  }
}
