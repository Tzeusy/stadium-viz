import type { Vec3, VenueDefinition } from '../venues/types';
import type {
  AcousticProxyMesh,
  AcousticRuntimeConfig,
  AcousticSurfaceRole,
  AcousticTriangle,
} from './types';

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function makeTriangle(
  v0: Vec3,
  v1: Vec3,
  v2: Vec3,
  role: AcousticSurfaceRole,
  planeKey: string,
): AcousticTriangle | null {
  const e1 = sub(v1, v0);
  const e2 = sub(v2, v0);
  const c = cross(e1, e2);
  const twiceArea = Math.hypot(c.x, c.y, c.z);
  if (twiceArea < 1e-6) return null;

  return {
    v0,
    v1,
    v2,
    normal: {
      x: c.x / twiceArea,
      y: c.y / twiceArea,
      z: c.z / twiceArea,
    },
    centroid: {
      x: (v0.x + v1.x + v2.x) / 3,
      y: (v0.y + v1.y + v2.y) / 3,
      z: (v0.z + v1.z + v2.z) / 3,
    },
    areaM2: 0.5 * twiceArea,
    role,
    planeKey,
  };
}

function pushQuad(
  triangles: AcousticTriangle[],
  p0: Vec3,
  p1: Vec3,
  p2: Vec3,
  p3: Vec3,
  role: AcousticSurfaceRole,
  planeKey: string,
): void {
  const t1 = makeTriangle(p0, p1, p2, role, planeKey);
  const t2 = makeTriangle(p0, p2, p3, role, planeKey);
  if (t1) triangles.push(t1);
  if (t2) triangles.push(t2);
}

/**
 * Builds a deterministic, venue-agnostic 3D acoustic proxy mesh purely from
 * VenueDefinition dimensions, stage, balconies, and optional canopy.
 */
export function buildAcousticProxyMesh(
  venue: VenueDefinition,
  config: AcousticRuntimeConfig,
): AcousticProxyMesh {
  const triangles: AcousticTriangle[] = [];
  const { widthM, minZM, maxZM, ceilingHeightM } = venue.dimensions;
  const halfW = widthM / 2;

  // 1. Main auditorium floor (y = 0)
  pushQuad(
    triangles,
    { x: -halfW, y: 0, z: minZM },
    { x: halfW, y: 0, z: minZM },
    { x: halfW, y: 0, z: maxZM },
    { x: -halfW, y: 0, z: maxZM },
    'floor',
    'floor-main',
  );

  // 2. Ceiling / sky boundary (y = ceilingHeightM)
  pushQuad(
    triangles,
    { x: -halfW, y: ceilingHeightM, z: minZM },
    { x: -halfW, y: ceilingHeightM, z: maxZM },
    { x: halfW, y: ceilingHeightM, z: maxZM },
    { x: halfW, y: ceilingHeightM, z: minZM },
    'ceiling',
    'ceiling-main',
  );

  // 3. Outer enclosure walls
  // Left wall (x = -halfW)
  pushQuad(
    triangles,
    { x: -halfW, y: 0, z: minZM },
    { x: -halfW, y: 0, z: maxZM },
    { x: -halfW, y: ceilingHeightM, z: maxZM },
    { x: -halfW, y: ceilingHeightM, z: minZM },
    'walls',
    'wall-left',
  );
  // Right wall (x = +halfW)
  pushQuad(
    triangles,
    { x: halfW, y: 0, z: maxZM },
    { x: halfW, y: 0, z: minZM },
    { x: halfW, y: ceilingHeightM, z: minZM },
    { x: halfW, y: ceilingHeightM, z: maxZM },
    'walls',
    'wall-right',
  );
  // Upstage / front wall (z = minZM)
  pushQuad(
    triangles,
    { x: halfW, y: 0, z: minZM },
    { x: -halfW, y: 0, z: minZM },
    { x: -halfW, y: ceilingHeightM, z: minZM },
    { x: halfW, y: ceilingHeightM, z: minZM },
    'walls',
    'wall-upstage',
  );
  // Rear wall (z = maxZM)
  pushQuad(
    triangles,
    { x: -halfW, y: 0, z: maxZM },
    { x: halfW, y: 0, z: maxZM },
    { x: halfW, y: ceilingHeightM, z: maxZM },
    { x: -halfW, y: ceilingHeightM, z: maxZM },
    'walls',
    'wall-rear',
  );

  // 4. Raised stage deck
  const stageHalfW = Math.min(halfW - 0.1, venue.stage.widthM / 2);
  const stageFrontZ = venue.stage.frontEdgeZ;
  const stageRearZ = stageFrontZ - venue.stage.depthM;
  const stageY = venue.stage.heightM;

  pushQuad(
    triangles,
    { x: -stageHalfW, y: stageY, z: stageRearZ },
    { x: stageHalfW, y: stageY, z: stageRearZ },
    { x: stageHalfW, y: stageY, z: stageFrontZ },
    { x: -stageHalfW, y: stageY, z: stageFrontZ },
    'stage',
    'stage-deck',
  );
  // Stage front riser face
  pushQuad(
    triangles,
    { x: -stageHalfW, y: 0, z: stageFrontZ },
    { x: stageHalfW, y: 0, z: stageFrontZ },
    { x: stageHalfW, y: stageY, z: stageFrontZ },
    { x: -stageHalfW, y: stageY, z: stageFrontZ },
    'stage',
    'stage-front-riser',
  );

  // Optional proscenium arch walls flanking & framing the stagehouse opening
  if (venue.architecture.stageShape === 'proscenium') {
    const proscZ = stageFrontZ - Math.min(1.5, venue.stage.depthM * 0.14);
    const openHalfW = Math.min(halfW - 0.5, stageHalfW + 0.45);
    const openTopY = Math.min(
      ceilingHeightM - 1.2,
      stageY + Math.min(11.5, Math.max(6.8, venue.stage.widthM * 0.56)),
    );

    if (halfW - openHalfW > 0.25) {
      // Left proscenium splay/wing wall
      pushQuad(
        triangles,
        { x: -halfW, y: 0, z: proscZ },
        { x: -openHalfW, y: 0, z: proscZ },
        { x: -openHalfW, y: ceilingHeightM, z: proscZ },
        { x: -halfW, y: ceilingHeightM, z: proscZ },
        'walls',
        'proscenium-wall-left',
      );
      // Right proscenium splay/wing wall
      pushQuad(
        triangles,
        { x: openHalfW, y: 0, z: proscZ },
        { x: halfW, y: 0, z: proscZ },
        { x: halfW, y: ceilingHeightM, z: proscZ },
        { x: openHalfW, y: ceilingHeightM, z: proscZ },
        'walls',
        'proscenium-wall-right',
      );
    }

    if (ceilingHeightM - openTopY > 0.4) {
      // Upper proscenium header spandrel
      pushQuad(
        triangles,
        { x: -openHalfW, y: openTopY, z: proscZ },
        { x: openHalfW, y: openTopY, z: proscZ },
        { x: openHalfW, y: ceilingHeightM, z: proscZ },
        { x: -openHalfW, y: ceilingHeightM, z: proscZ },
        'walls',
        'proscenium-header',
      );
    }
  }

  // 5. Elevated balconies (underside soffits, upward seated decks, fascias, and side gallery slabs)
  for (const b of venue.balconies) {
    const outerX = Math.min(halfW, b.sideOuterX);
    // Rear balcony underside soffit (reflective balcony underside)
    pushQuad(
      triangles,
      { x: -outerX, y: b.soffitFrontY, z: b.frontZ },
      { x: outerX, y: b.soffitFrontY, z: b.frontZ },
      { x: outerX, y: b.soffitRearY, z: b.rearZ },
      { x: -outerX, y: b.soffitRearY, z: b.rearZ },
      'balcony',
      `balcony-${b.tierId}-soffit`,
    );
    // Rear balcony top seated audience surface (absorptive seating deck)
    pushQuad(
      triangles,
      { x: -outerX, y: b.frontY, z: b.frontZ },
      { x: -outerX, y: b.rearY, z: b.rearZ },
      { x: outerX, y: b.rearY, z: b.rearZ },
      { x: outerX, y: b.frontY, z: b.frontZ },
      'floor',
      `balcony-${b.tierId}-seating`,
    );
    // Rear balcony front parapet / acoustic fascia
    const fasciaTopY = b.frontY + 0.85;
    pushQuad(
      triangles,
      { x: -outerX, y: b.soffitFrontY, z: b.frontZ },
      { x: outerX, y: b.soffitFrontY, z: b.frontZ },
      { x: outerX, y: fasciaTopY, z: b.frontZ },
      { x: -outerX, y: fasciaTopY, z: b.frontZ },
      'balcony',
      `balcony-${b.tierId}-fascia`,
    );

    // Side gallery left & right slabs (only emitted when balcony includes side wings)
    const hasSideGalleries =
      b.hasSideGalleries !== false &&
      b.sideEndZ > b.sideStartZ &&
      outerX > b.sideInnerX + 0.05;

    if (hasSideGalleries) {
      for (const sign of [-1, 1] as const) {
        const innerX = sign * b.sideInnerX;
        const sideOutX = sign * outerX;
        const xMin = Math.min(innerX, sideOutX);
        const xMax = Math.max(innerX, sideOutX);
        const tag = sign < 0 ? 'left' : 'right';
        pushQuad(
          triangles,
          { x: xMin, y: b.sideSoffitY, z: b.sideStartZ },
          { x: xMax, y: b.sideSoffitY, z: b.sideStartZ },
          { x: xMax, y: b.sideSoffitY, z: b.sideEndZ },
          { x: xMin, y: b.sideSoffitY, z: b.sideEndZ },
          'balcony',
          `balcony-${b.tierId}-side-${tag}`,
        );
        pushQuad(
          triangles,
          { x: innerX, y: b.sideFrontY, z: b.sideStartZ },
          { x: innerX, y: b.sideFrontY, z: b.sideEndZ },
          { x: sideOutX, y: b.sideRearY, z: b.sideEndZ },
          { x: sideOutX, y: b.sideRearY, z: b.sideStartZ },
          'floor',
          `balcony-${b.tierId}-side-seating-${tag}`,
        );
        // Side gallery inner fascia
        pushQuad(
          triangles,
          { x: innerX, y: b.sideSoffitY, z: b.sideStartZ },
          { x: innerX, y: b.sideSoffitY, z: b.sideEndZ },
          { x: innerX, y: b.sideFrontY + 0.8, z: b.sideEndZ },
          { x: innerX, y: b.sideFrontY + 0.8, z: b.sideStartZ },
          'balcony',
          `balcony-${b.tierId}-side-fascia-${tag}`,
        );
      }
    }
  }

  // 6. Optional suspended acoustic canopy
  if (venue.canopy && config.canopyHeightM !== null) {
    const clampedY = Math.min(
      venue.canopy.maxHeightM,
      Math.max(venue.canopy.minHeightM, config.canopyHeightM),
    );
    const canopyHalfW = Math.min(halfW - 0.5, venue.canopy.widthM / 2);
    // Slightly tilted downstage (rear lower than front -> underside normal tilts +Z toward audience)
    const rearCanopyY = clampedY - 0.25;
    const frontCanopyY = clampedY + 0.45;
    pushQuad(
      triangles,
      { x: -canopyHalfW, y: rearCanopyY, z: venue.canopy.zMinM },
      { x: canopyHalfW, y: rearCanopyY, z: venue.canopy.zMinM },
      { x: canopyHalfW, y: frontCanopyY, z: venue.canopy.zMaxM },
      { x: -canopyHalfW, y: frontCanopyY, z: venue.canopy.zMaxM },
      'canopy',
      'canopy-reflector',
    );
  }

  const roleSurfaceAreasM2: Record<AcousticSurfaceRole, number> = {
    stage: 0,
    walls: 0,
    ceiling: 0,
    floor: 0,
    balcony: 0,
    canopy: 0,
    reverbChamber: 0,
    banner: 0,
  };

  let totalSurfaceAreaM2 = 0;
  for (const tri of triangles) {
    totalSurfaceAreaM2 += tri.areaM2;
    roleSurfaceAreasM2[tri.role] += tri.areaM2;
  }

  return {
    venueId: venue.id,
    triangles,
    totalSurfaceAreaM2,
    roleSurfaceAreasM2,
  };
}

export interface RayHit {
  readonly t: number;
  readonly point: Vec3;
  readonly normal: Vec3;
  readonly triIndex: number;
  readonly role: AcousticSurfaceRole;
}

/**
 * Möller–Trumbore double-sided ray-triangle intersection across the proxy mesh.
 */
export function intersectRayMesh(
  origin: Vec3,
  dir: Vec3,
  maxDist: number,
  mesh: AcousticProxyMesh,
  skipTriIndex = -1,
): RayHit | null {
  const EPS = 1e-7;
  let closestT = maxDist;
  let hitTriIndex = -1;

  for (let i = 0; i < mesh.triangles.length; i++) {
    if (i === skipTriIndex) continue;
    const tri = mesh.triangles[i]!;
    const e1x = tri.v1.x - tri.v0.x;
    const e1y = tri.v1.y - tri.v0.y;
    const e1z = tri.v1.z - tri.v0.z;
    const e2x = tri.v2.x - tri.v0.x;
    const e2y = tri.v2.y - tri.v0.y;
    const e2z = tri.v2.z - tri.v0.z;

    const px = dir.y * e2z - dir.z * e2y;
    const py = dir.z * e2x - dir.x * e2z;
    const pz = dir.x * e2y - dir.y * e2x;

    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < EPS) continue;

    const invDet = 1 / det;
    const tx = origin.x - tri.v0.x;
    const ty = origin.y - tri.v0.y;
    const tz = origin.z - tri.v0.z;

    const u = (tx * px + ty * py + tz * pz) * invDet;
    if (u < -1e-5 || u > 1 + 1e-5) continue;

    const qx = ty * e1z - tz * e1y;
    const qy = tz * e1x - tx * e1z;
    const qz = tx * e1y - ty * e1x;

    const v = (dir.x * qx + dir.y * qy + dir.z * qz) * invDet;
    if (v < -1e-5 || u + v > 1 + 1e-5) continue;

    const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
    if (t > 1e-4 && t < closestT) {
      closestT = t;
      hitTriIndex = i;
    }
  }

  if (hitTriIndex === -1) return null;

  const tri = mesh.triangles[hitTriIndex]!;
  const flip = dot(tri.normal, dir) > 0 ? -1 : 1;

  return {
    t: closestT,
    point: {
      x: origin.x + dir.x * closestT,
      y: origin.y + dir.y * closestT,
      z: origin.z + dir.z * closestT,
    },
    normal: {
      x: tri.normal.x * flip,
      y: tri.normal.y * flip,
      z: tri.normal.z * flip,
    },
    triIndex: hitTriIndex,
    role: tri.role,
  };
}

export function pointInTriangle(p: Vec3, tri: AcousticTriangle): boolean {
  const v0 = sub(tri.v2, tri.v0);
  const v1 = sub(tri.v1, tri.v0);
  const v2 = sub(p, tri.v0);

  const dot00 = dot(v0, v0);
  const dot01 = dot(v0, v1);
  const dot02 = dot(v0, v2);
  const dot11 = dot(v1, v1);
  const dot12 = dot(v1, v2);

  const denom = dot00 * dot11 - dot01 * dot01;
  if (Math.abs(denom) < 1e-9) return false;

  const invDenom = 1 / denom;
  const u = (dot11 * dot02 - dot01 * dot12) * invDenom;
  const v = (dot00 * dot12 - dot01 * dot02) * invDenom;
  return u >= -1e-4 && v >= -1e-4 && u + v <= 1 + 1e-4;
}
