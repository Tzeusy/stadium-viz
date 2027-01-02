import * as THREE from 'three/webgpu';
import type { VenueArchitectureProfile } from '../venues/types';

export interface ProceduralTexturePair {
  readonly map: THREE.DataTexture | null;
  readonly bumpMap: THREE.DataTexture | null;
  readonly roughnessMap: THREE.DataTexture | null;
}

export interface VenueMaterialSet {
  readonly shell: THREE.MeshStandardMaterial;
  readonly wallFeature: THREE.MeshStandardMaterial;
  readonly floor: THREE.MeshStandardMaterial;
  readonly stageDeck: THREE.MeshStandardMaterial;
  readonly stageTrim: THREE.MeshStandardMaterial;
  readonly woodPrimary: THREE.MeshStandardMaterial;
  readonly woodAccent: THREE.MeshStandardMaterial;
  readonly balconySoffit: THREE.MeshStandardMaterial;
  readonly canopyPanel: THREE.MeshStandardMaterial;
  readonly translucentCanopy: THREE.MeshStandardMaterial;
  readonly balustradeGlass: THREE.MeshStandardMaterial;
  readonly metalRail: THREE.MeshStandardMaterial;
  readonly darkSteel: THREE.MeshStandardMaterial;
  readonly organPipe: THREE.MeshStandardMaterial;
  readonly prosceniumCurtain: THREE.MeshStandardMaterial;
  readonly seatUpholstery: THREE.MeshStandardMaterial;
  readonly seatWoodShell: THREE.MeshStandardMaterial;
  readonly seatMetalFrame: THREE.MeshStandardMaterial;
  readonly roofLeaf: THREE.MeshStandardMaterial;
  readonly warmEmissive: THREE.MeshStandardMaterial;
  readonly aisleLed: THREE.MeshStandardMaterial;
  readonly floodlightEmissive: THREE.MeshStandardMaterial;
  readonly ledWall: THREE.MeshStandardMaterial;
  readonly ledWallCanvas: HTMLCanvasElement | null;
  readonly ledWallTexture: THREE.DataTexture | null;
  dispose(): void;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const c = new THREE.Color(hex);
  return {
    r: Math.round(c.r * 255),
    g: Math.round(c.g * 255),
    b: Math.round(c.b * 255),
  };
}

function createDataTexture(
  data: Uint8Array,
  width: number,
  height: number,
  isColor: boolean,
  repeatX: number,
  repeatY: number,
  maxAnisotropy: number,
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function setRgba(
  buf: Uint8Array,
  idx: number,
  r: number,
  g: number,
  b: number,
): void {
  buf[idx] = clampByte(r);
  buf[idx + 1] = clampByte(g);
  buf[idx + 2] = clampByte(b);
  buf[idx + 3] = 255;
}

function setGray(buf: Uint8Array, idx: number, v: number): void {
  const b = clampByte(v);
  buf[idx] = b;
  buf[idx + 1] = b;
  buf[idx + 2] = b;
  buf[idx + 3] = 255;
}

/**
 * Generates and manages deterministic, tileable CPU-synthesized DataTexture
 * PBR maps (wood plank grain, slatted timber louvres, woven concert velvet,
 * architectural cast concrete, brushed metal, and concert LED stage wall).
 * Pure Uint8Array DataTextures avoid browser 2D-canvas GPU readback bugs and
 * upload identically across WebGPU, WebGL2, Vulkan ANGLE, Metal, and SwiftShader.
 */
export class ProceduralMaterialLibrary {
  private readonly sharedTextures: THREE.Texture[] = [];
  private readonly maxAnisotropy: number;

  private readonly woodGrainPair: ProceduralTexturePair;
  private readonly timberLouvrePair: ProceduralTexturePair;
  private readonly velvetPair: ProceduralTexturePair;
  private readonly concretePair: ProceduralTexturePair;
  private readonly plasterPair: ProceduralTexturePair;
  private readonly curtainPair: ProceduralTexturePair;
  private readonly brushedMetalPair: ProceduralTexturePair;

  constructor(maxAnisotropy = 8) {
    this.maxAnisotropy = Math.max(1, Math.min(16, maxAnisotropy));
    // Compact 128x128 tileable DataTextures with linear mipmaps cut startup CPU
    // synthesis by 4x while preserving crisp procedural grain, louvers & concrete
    this.woodGrainPair = this.buildWoodPlankTextures(128, 101);
    this.timberLouvrePair = this.buildTimberLouvreTextures(128, 202);
    this.velvetPair = this.buildVelvetTextures(64, 303);
    this.concretePair = this.buildConcreteTextures(128, 404);
    this.plasterPair = this.buildPlasterTextures(128, 606);
    this.curtainPair = this.buildCurtainPleatTextures(128, 707);
    this.brushedMetalPair = this.buildBrushedMetalTextures(64, 505);
  }

  private trackTexture(tex: THREE.DataTexture): THREE.DataTexture {
    tex.userData.sharedVenueTexture = true;
    this.sharedTextures.push(tex);
    return tex;
  }

  private buildWoodPlankTextures(
    size: number,
    seed: number,
  ): ProceduralTexturePair {
    const rand = mulberry32(seed);
    const cBuf = new Uint8Array(size * size * 4);
    const bBuf = new Uint8Array(size * size * 4);
    const rBuf = new Uint8Array(size * size * 4);

    const plankCount = 8;
    const plankH = size / plankCount;
    const plankTone = new Float32Array(plankCount);
    const plankRough = new Float32Array(plankCount);
    const plankPhase = new Float32Array(plankCount);
    const plankFreq = new Float32Array(plankCount);
    const plankSeamX = new Int32Array(plankCount);

    for (let p = 0; p < plankCount; p += 1) {
      plankTone[p] = (rand() - 0.5) * 26;
      plankRough[p] = (rand() - 0.5) * 28;
      plankPhase[p] = rand() * Math.PI * 2;
      plankFreq[p] = 0.045 + rand() * 0.035;
      plankSeamX[p] = Math.floor(((p * 0.37 + 0.19) % 1) * size);
    }

    for (let y = 0; y < size; y += 1) {
      const p = Math.min(plankCount - 1, Math.floor(y / plankH));
      const localY = y - p * plankH;
      const isRowSeam = localY < 1.5;
      const baseR = 228 + plankTone[p]!;
      const baseG = 216 + plankTone[p]! * 0.92;
      const baseB = 200 + plankTone[p]! * 0.82;
      const baseRough = 136 + plankRough[p]!;
      const phase = plankPhase[p]!;
      const freq = plankFreq[p]!;
      const seamX = plankSeamX[p]!;

      for (let x = 0; x < size; x += 1) {
        const idx = (y * size + x) * 4;
        const isCrossSeam = Math.abs(x - seamX) <= 1;
        if (isRowSeam || isCrossSeam) {
          setRgba(cBuf, idx, baseR * 0.52, baseG * 0.48, baseB * 0.44);
          setGray(bBuf, idx, 46);
          setGray(rBuf, idx, 218);
          continue;
        }

        const wave = Math.sin(x * freq + phase) * 2.2;
        const fiber =
          Math.sin((localY + wave) * 1.45 + phase) * 12 +
          Math.sin((localY + wave) * 3.1 + x * 0.02) * 5 +
          (rand() - 0.5) * 6;

        setRgba(cBuf, idx, baseR + fiber, baseG + fiber * 0.9, baseB + fiber * 0.8);
        setGray(bBuf, idx, 128 + fiber * 2.1);
        setGray(rBuf, idx, baseRough - fiber * 0.7);
      }
    }

    return {
      map: this.trackTexture(
        createDataTexture(cBuf, size, size, true, 4, 4, this.maxAnisotropy),
      ),
      bumpMap: this.trackTexture(
        createDataTexture(bBuf, size, size, false, 4, 4, this.maxAnisotropy),
      ),
      roughnessMap: this.trackTexture(
        createDataTexture(rBuf, size, size, false, 4, 4, this.maxAnisotropy),
      ),
    };
  }

  private buildTimberLouvreTextures(
    size: number,
    seed: number,
  ): ProceduralTexturePair {
    const rand = mulberry32(seed);
    const cBuf = new Uint8Array(size * size * 4);
    const bBuf = new Uint8Array(size * size * 4);
    const rBuf = new Uint8Array(size * size * 4);

    const slatCount = 16;
    const cellW = size / slatCount;
    const slatTone = new Float32Array(slatCount);
    const slatRough = new Float32Array(slatCount);
    for (let s = 0; s < slatCount; s += 1) {
      slatTone[s] = (rand() - 0.5) * 24;
      slatRough[s] = 118 + (rand() - 0.5) * 22;
    }

    const revealPeriod = size / 4;

    for (let y = 0; y < size; y += 1) {
      const isHorizontalReveal = y % revealPeriod < 2;
      for (let x = 0; x < size; x += 1) {
        const idx = (y * size + x) * 4;
        if (isHorizontalReveal) {
          setRgba(cBuf, idx, 42, 32, 24);
          setGray(bBuf, idx, 32);
          setGray(rBuf, idx, 224);
          continue;
        }

        const s = Math.min(slatCount - 1, Math.floor(x / cellW));
        const u = (x - s * cellW) / cellW; // 0 .. 1 within cell
        if (u < 0.16 || u > 0.84) {
          // Deep recessed acoustic shadow gap between wooden slats
          setRgba(cBuf, idx, 38, 30, 24);
          setGray(bBuf, idx, 24);
          setGray(rBuf, idx, 232);
        } else {
          // Crowned vertical wooden louver profile with subtle grain
          const localU = (u - 0.16) / 0.68; // 0 .. 1 across slat face
          const crown = Math.sin(localU * Math.PI); // 0 edges .. 1 center
          const tone = slatTone[s]!;
          const grain =
            Math.sin(localU * 18 + s * 1.7 + y * 0.04) * 7 +
            (rand() - 0.5) * 4;
          const r = 178 + crown * 56 + tone + grain;
          const g = 162 + crown * 52 + tone * 0.92 + grain * 0.9;
          const b = 142 + crown * 48 + tone * 0.84 + grain * 0.8;

          setRgba(cBuf, idx, r, g, b);
          setGray(bBuf, idx, 138 + crown * 108);
          setGray(rBuf, idx, slatRough[s]! - crown * 14);
        }
      }
    }

    return {
      map: this.trackTexture(
        createDataTexture(cBuf, size, size, true, 6, 3, this.maxAnisotropy),
      ),
      bumpMap: this.trackTexture(
        createDataTexture(bBuf, size, size, false, 6, 3, this.maxAnisotropy),
      ),
      roughnessMap: this.trackTexture(
        createDataTexture(rBuf, size, size, false, 6, 3, this.maxAnisotropy),
      ),
    };
  }

  private buildVelvetTextures(
    size: number,
    seed: number,
  ): ProceduralTexturePair {
    const rand = mulberry32(seed);
    const cBuf = new Uint8Array(size * size * 4);
    const bBuf = new Uint8Array(size * size * 4);
    const rBuf = new Uint8Array(size * size * 4);

    // Bright neutral white weave so InstancedMesh.setColorAt tints with 100% fidelity!
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const idx = (y * size + x) * 4;
        const weave = Math.sin(x * 0.785) * 0.5 + Math.cos(y * 0.785) * 0.5;
        const micro = (rand() - 0.5) * 12;
        setGray(cBuf, idx, 244 + weave * 6 + micro * 0.4);
        setGray(bBuf, idx, 128 + weave * 24 + micro * 1.3);
        setGray(rBuf, idx, 214 - weave * 14 + micro * 0.8);
      }
    }

    return {
      map: this.trackTexture(
        createDataTexture(cBuf, size, size, true, 3, 3, this.maxAnisotropy),
      ),
      bumpMap: this.trackTexture(
        createDataTexture(bBuf, size, size, false, 3, 3, this.maxAnisotropy),
      ),
      roughnessMap: this.trackTexture(
        createDataTexture(rBuf, size, size, false, 3, 3, this.maxAnisotropy),
      ),
    };
  }

  private buildConcreteTextures(
    size: number,
    seed: number,
  ): ProceduralTexturePair {
    const rand = mulberry32(seed);
    const cBuf = new Uint8Array(size * size * 4);
    const bBuf = new Uint8Array(size * size * 4);
    const rBuf = new Uint8Array(size * size * 4);

    const panels = 4;
    const step = size / panels;

    for (let y = 0; y < size; y += 1) {
      const ly = y % step;
      const isHSeam = ly < 1.5;
      for (let x = 0; x < size; x += 1) {
        const idx = (y * size + x) * 4;
        const lx = x % step;
        const isVSeam = lx < 1.5;

        // Subtle tie-rod dimples on concrete formwork panels
        const d1 = Math.hypot(lx - step * 0.25, ly - step * 0.5);
        const d2 = Math.hypot(lx - step * 0.75, ly - step * 0.5);
        const isDimple = d1 < 2.2 || d2 < 2.2;

        if (isHSeam || isVSeam || isDimple) {
          setRgba(cBuf, idx, 134, 138, 148);
          setGray(bBuf, idx, 62);
          setGray(rBuf, idx, 224);
          continue;
        }

        const cloud =
          Math.sin(x * 0.055 + y * 0.04) * 10 +
          Math.cos(x * 0.12 - y * 0.09) * 7 +
          (rand() - 0.5) * 14;
        const base = 206 + cloud;
        setRgba(cBuf, idx, base, base, base + 4);
        setGray(bBuf, idx, 128 + cloud * 1.8);
        setGray(rBuf, idx, 198 - cloud * 0.9);
      }
    }

    return {
      map: this.trackTexture(
        createDataTexture(cBuf, size, size, true, 5, 3, this.maxAnisotropy),
      ),
      bumpMap: this.trackTexture(
        createDataTexture(bBuf, size, size, false, 5, 3, this.maxAnisotropy),
      ),
      roughnessMap: this.trackTexture(
        createDataTexture(rBuf, size, size, false, 5, 3, this.maxAnisotropy),
      ),
    };
  }

  private buildPlasterTextures(
    size: number,
    seed: number,
  ): ProceduralTexturePair {
    const rand = mulberry32(seed);
    const cBuf = new Uint8Array(size * size * 4);
    const bBuf = new Uint8Array(size * size * 4);
    const rBuf = new Uint8Array(size * size * 4);

    // Subtle classical lime plaster / stucco panels with recessed moulding seams
    const panelSize = size / 2;
    for (let y = 0; y < size; y += 1) {
      const ly = y % panelSize;
      const borderY = ly < 2 || ly > panelSize - 3;
      for (let x = 0; x < size; x += 1) {
        const idx = (y * size + x) * 4;
        const lx = x % panelSize;
        const borderX = lx < 2 || lx > panelSize - 3;
        const subtleGrain =
          Math.sin(x * 0.09 + y * 0.06) * 4 +
          Math.cos(x * 0.17 - y * 0.11) * 3 +
          (rand() - 0.5) * 6;
        if (borderX || borderY) {
          setRgba(cBuf, idx, 198 + subtleGrain, 194 + subtleGrain, 188 + subtleGrain);
          setGray(bBuf, idx, 96);
          setGray(rBuf, idx, 192);
        } else {
          const v = 236 + subtleGrain;
          setRgba(cBuf, idx, v, v - 2, v - 5);
          setGray(bBuf, idx, 134 + subtleGrain * 1.4);
          setGray(rBuf, idx, 168 - subtleGrain * 0.6);
        }
      }
    }

    return {
      map: this.trackTexture(
        createDataTexture(cBuf, size, size, true, 6, 3, this.maxAnisotropy),
      ),
      bumpMap: this.trackTexture(
        createDataTexture(bBuf, size, size, false, 6, 3, this.maxAnisotropy),
      ),
      roughnessMap: this.trackTexture(
        createDataTexture(rBuf, size, size, false, 6, 3, this.maxAnisotropy),
      ),
    };
  }

  private buildCurtainPleatTextures(
    size: number,
    seed: number,
  ): ProceduralTexturePair {
    const rand = mulberry32(seed);
    const cBuf = new Uint8Array(size * size * 4);
    const bBuf = new Uint8Array(size * size * 4);
    const rBuf = new Uint8Array(size * size * 4);

    // Rich vertical theatrical velvet pleats
    const pleats = 10;
    for (let y = 0; y < size; y += 1) {
      const drapeShade = 0.88 + 0.12 * Math.sin((y / size) * Math.PI);
      for (let x = 0; x < size; x += 1) {
        const idx = (y * size + x) * 4;
        const phase = (x / size) * pleats * Math.PI * 2;
        const fold = Math.sin(phase) * 0.5 + 0.5;
        const micro = (rand() - 0.5) * 8;
        const lum = (128 + fold * 112) * drapeShade + micro;
        setGray(cBuf, idx, lum);
        setGray(bBuf, idx, 42 + fold * 192);
        setGray(rBuf, idx, 236 - fold * 48);
      }
    }

    return {
      map: this.trackTexture(
        createDataTexture(cBuf, size, size, true, 3, 1, this.maxAnisotropy),
      ),
      bumpMap: this.trackTexture(
        createDataTexture(bBuf, size, size, false, 3, 1, this.maxAnisotropy),
      ),
      roughnessMap: this.trackTexture(
        createDataTexture(rBuf, size, size, false, 3, 1, this.maxAnisotropy),
      ),
    };
  }

  private buildBrushedMetalTextures(
    size: number,
    seed: number,
  ): ProceduralTexturePair {
    const rand = mulberry32(seed);
    const cBuf = new Uint8Array(size * size * 4);
    const bBuf = new Uint8Array(size * size * 4);
    const rBuf = new Uint8Array(size * size * 4);

    for (let y = 0; y < size; y += 1) {
      const streak = (rand() - 0.5) * 26;
      const cv = 218 + streak;
      const bv = 128 + streak * 1.4;
      const rv = 94 - streak * 0.9;
      for (let x = 0; x < size; x += 1) {
        const idx = (y * size + x) * 4;
        const micro = (rand() - 0.5) * 5;
        setRgba(cBuf, idx, cv + micro, cv + micro, cv + 3 + micro);
        setGray(bBuf, idx, bv + micro);
        setGray(rBuf, idx, rv + micro);
      }
    }

    return {
      map: this.trackTexture(
        createDataTexture(cBuf, size, size, true, 2, 2, this.maxAnisotropy),
      ),
      bumpMap: this.trackTexture(
        createDataTexture(bBuf, size, size, false, 2, 2, this.maxAnisotropy),
      ),
      roughnessMap: this.trackTexture(
        createDataTexture(rBuf, size, size, false, 2, 2, this.maxAnisotropy),
      ),
    };
  }

  private buildLedWallTexture(accentHex: string): THREE.DataTexture {
    const size = 256;
    const buf = new Uint8Array(size * size * 4);
    const accent = hexToRgb(accentHex);

    for (let y = 0; y < size; y += 1) {
      const v = y / size;
      // Glowing horizontal equalizer wave bands across concert stage LED backdrop
      let bandGlow = 0;
      for (let b = 0; b < 6; b += 1) {
        const centerV = 0.14 + b * 0.145;
        const dist = Math.abs(v - centerV);
        if (dist < 0.032) {
          bandGlow = Math.max(bandGlow, 1 - dist / 0.032);
        }
      }
      const isRowGrid = y % 8 === 0;

      for (let x = 0; x < size; x += 1) {
        const idx = (y * size + x) * 4;
        const u = x / size;
        const horizFade = Math.sin(u * Math.PI);
        const diag = Math.sin((u + v) * Math.PI) * 0.5 + 0.5;
        const isColGrid = x % 8 === 0;
        const gridDim = isRowGrid || isColGrid ? 0.62 : 1.0;

        const bgR = 9 + diag * 12;
        const bgG = 17 + diag * 24;
        const bgB = 34 + diag * 44;

        const glow = bandGlow * (0.25 + 0.75 * horizFade);
        const r = (bgR + glow * Math.min(240, accent.r + 70)) * gridDim;
        const g = (bgG + glow * Math.min(245, accent.g + 95)) * gridDim;
        const b = (bgB + glow * Math.min(255, accent.b + 135)) * gridDim;

        setRgba(buf, idx, r, g, b);
      }
    }

    const texture = new THREE.DataTexture(buf, size, size, THREE.RGBAFormat);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    return texture;
  }

  createVenueMaterialSet(
    architecture: VenueArchitectureProfile,
  ): VenueMaterialSet {
    const { palette, wallTreatment } = architecture;
    const isTimberHall = wallTreatment === 'timber-louvres';
    const isSculptedTheatre = wallTreatment === 'sculpted-theatre';
    const isPlasterHall =
      wallTreatment === 'neoclassical-plaster' ||
      wallTreatment === 'art-deco-fluted';
    const isWarmHall = isTimberHall || isPlasterHall || isSculptedTheatre;
    const isConcreteBowl = wallTreatment === 'concrete-bowl';

    const wallTex = isTimberHall
      ? this.timberLouvrePair
      : isSculptedTheatre
        ? this.woodGrainPair
        : isPlasterHall
          ? this.plasterPair
          : this.concretePair;
    const woodTex = isConcreteBowl
      ? this.concretePair
      : isPlasterHall
        ? this.plasterPair
        : this.woodGrainPair;

    const shell = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.shellHex),
      map: this.concretePair.map,
      bumpMap: this.concretePair.bumpMap,
      bumpScale: 0.05,
      roughnessMap: this.concretePair.roughnessMap,
      roughness: 0.88,
      metalness: 0.08,
    });

    const wallFeature = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.woodPrimaryHex),
      map: wallTex.map,
      bumpMap: wallTex.bumpMap,
      bumpScale: isTimberHall
        ? 0.14
        : isSculptedTheatre
          ? 0.08
          : isPlasterHall
            ? 0.06
            : 0.08,
      roughnessMap: wallTex.roughnessMap,
      roughness: isTimberHall
        ? 0.56
        : isSculptedTheatre
          ? 0.52
          : isPlasterHall
            ? 0.64
            : 0.72,
      metalness: isWarmHall ? 0.04 : 0.18,
    });

    const floor = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.shellHex).lerp(
        new THREE.Color(palette.woodAccentHex),
        0.35,
      ),
      map: isWarmHall ? this.woodGrainPair.map : this.concretePair.map,
      bumpMap: isWarmHall
        ? this.woodGrainPair.bumpMap
        : this.concretePair.bumpMap,
      bumpScale: 0.03,
      roughness: 0.78,
      metalness: 0.05,
    });

    const stageDeck = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.stageFloorHex),
      map: this.woodGrainPair.map,
      bumpMap: this.woodGrainPair.bumpMap,
      bumpScale: 0.035,
      roughnessMap: this.woodGrainPair.roughnessMap,
      roughness: isWarmHall ? 0.42 : 0.58,
      metalness: isWarmHall ? 0.04 : 0.12,
    });

    const stageTrim = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.metalRailHex),
      map: this.brushedMetalPair.map,
      roughnessMap: this.brushedMetalPair.roughnessMap,
      roughness: 0.32,
      metalness: 0.78,
    });

    const woodPrimary = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.woodPrimaryHex),
      map: woodTex.map,
      bumpMap: woodTex.bumpMap,
      bumpScale: isPlasterHall ? 0.04 : 0.05,
      roughnessMap: woodTex.roughnessMap,
      roughness: isConcreteBowl ? 0.74 : isPlasterHall ? 0.58 : 0.48,
      metalness: isConcreteBowl ? 0.12 : 0.05,
    });

    const woodAccent = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.woodAccentHex),
      map: isConcreteBowl ? this.concretePair.map : this.woodGrainPair.map,
      bumpMap: isConcreteBowl
        ? this.concretePair.bumpMap
        : this.woodGrainPair.bumpMap,
      bumpScale: 0.05,
      roughnessMap: isConcreteBowl
        ? this.concretePair.roughnessMap
        : this.woodGrainPair.roughnessMap,
      roughness: isConcreteBowl ? 0.78 : 0.54,
      metalness: isConcreteBowl ? 0.14 : 0.06,
    });

    const balconySoffit = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.woodAccentHex).multiplyScalar(0.82),
      map: this.concretePair.map,
      roughness: 0.72,
      metalness: 0.06,
    });

    const canopyPanel = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.woodPrimaryHex).lerp(
        new THREE.Color('#efe4d2'),
        0.24,
      ),
      map: this.woodGrainPair.map,
      bumpMap: this.woodGrainPair.bumpMap,
      bumpScale: 0.03,
      roughness: 0.38,
      metalness: 0.08,
    });

    const translucentCanopy = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#eef3f7'),
      roughness: 0.18,
      metalness: 0.08,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
    });

    const balustradeGlass = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#dcebf4'),
      roughness: 0.1,
      metalness: 0.16,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const metalRail = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.metalRailHex),
      map: this.brushedMetalPair.map,
      bumpMap: this.brushedMetalPair.bumpMap,
      bumpScale: 0.015,
      roughnessMap: this.brushedMetalPair.roughnessMap,
      roughness: 0.28,
      metalness: 0.86,
    });

    const darkSteel = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#1f2632'),
      map: this.brushedMetalPair.map,
      roughnessMap: this.brushedMetalPair.roughnessMap,
      roughness: 0.46,
      metalness: 0.72,
    });

    const organPipe = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#d7d3cb'),
      map: this.brushedMetalPair.map,
      roughnessMap: this.brushedMetalPair.roughnessMap,
      roughness: 0.24,
      metalness: 0.92,
    });

    const prosceniumCurtain = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.seatFabricHex).multiplyScalar(0.88),
      map: this.curtainPair.map,
      bumpMap: this.curtainPair.bumpMap,
      bumpScale: 0.14,
      roughnessMap: this.curtainPair.roughnessMap,
      roughness: 0.88,
      metalness: 0.03,
    });

    // White base albedo so per-instance seat colors multiply with full fidelity!
    const seatUpholstery = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ffffff'),
      map: this.velvetPair.map,
      bumpMap: this.velvetPair.bumpMap,
      bumpScale: 0.025,
      roughnessMap: this.velvetPair.roughnessMap,
      roughness: 0.84,
      metalness: 0.02,
    });

    // White base albedo so per-instance wood / heatmap / ticketing colors tint faithfully!
    const seatWoodShell = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ffffff'),
      map: this.woodGrainPair.map,
      roughness: 0.48,
      metalness: 0.05,
    });

    const seatMetalFrame = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#272c36'),
      roughness: 0.42,
      metalness: 0.78,
    });

    const roofLeaf = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#b8c6d8'),
      map: this.concretePair.map,
      roughness: 0.42,
      metalness: 0.32,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
    });

    const warmEmissive = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#fff1d6'),
      emissive: new THREE.Color('#ffcf86'),
      emissiveIntensity: 2.0,
      roughness: 0.25,
      metalness: 0.0,
    });

    const aisleLed = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ffe4b5'),
      emissive: new THREE.Color('#ffb347'),
      emissiveIntensity: 1.55,
      roughness: 0.3,
      metalness: 0.0,
    });

    const floodlightEmissive = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#eef6ff'),
      emissive: new THREE.Color('#cfe6ff'),
      emissiveIntensity: 2.2,
      roughness: 0.2,
      metalness: 0.0,
    });

    const ledWallTexture = this.buildLedWallTexture(palette.metalRailHex);
    const ledWall = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ffffff'),
      map: ledWallTexture,
      emissive: new THREE.Color('#7dd3fc'),
      emissiveMap: ledWallTexture,
      emissiveIntensity: 1.15,
      roughness: 0.28,
      metalness: 0.15,
    });

    const ownedMaterials: THREE.Material[] = [
      shell,
      wallFeature,
      floor,
      stageDeck,
      stageTrim,
      woodPrimary,
      woodAccent,
      balconySoffit,
      canopyPanel,
      translucentCanopy,
      balustradeGlass,
      metalRail,
      darkSteel,
      organPipe,
      prosceniumCurtain,
      seatUpholstery,
      seatWoodShell,
      seatMetalFrame,
      roofLeaf,
      warmEmissive,
      aisleLed,
      floodlightEmissive,
      ledWall,
    ];

    return {
      shell,
      wallFeature,
      floor,
      stageDeck,
      stageTrim,
      woodPrimary,
      woodAccent,
      balconySoffit,
      canopyPanel,
      translucentCanopy,
      balustradeGlass,
      metalRail,
      darkSteel,
      organPipe,
      prosceniumCurtain,
      seatUpholstery,
      seatWoodShell,
      seatMetalFrame,
      roofLeaf,
      warmEmissive,
      aisleLed,
      floodlightEmissive,
      ledWall,
      ledWallCanvas: null,
      ledWallTexture,
      dispose: () => {
        for (const mat of ownedMaterials) {
          mat.dispose();
        }
        ledWallTexture.dispose();
      },
    };
  }

  dispose(): void {
    for (const tex of this.sharedTextures) {
      tex.dispose();
    }
    this.sharedTextures.length = 0;
  }
}
