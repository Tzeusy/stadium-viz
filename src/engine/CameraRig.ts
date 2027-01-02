import * as THREE from 'three/webgpu';
import type { Seat, Vec3, VenueDefinition } from '../venues/types';
import type { CameraMode } from './types';

const DEG2RAD = Math.PI / 180;
const MAX_HEAD_YAW_RAD = 75 * DEG2RAD;
const MAX_HEAD_PITCH_RAD = 45 * DEG2RAD;
const CLICK_DRAG_THRESHOLD_PX = 5;
const FLY_DURATION_SEC = 0.95;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export interface CameraRigEvents {
  readonly onPointerClick?: (ndcX: number, ndcY: number) => void;
  readonly onPointerHover?: (ndcX: number, ndcY: number) => void;
  readonly onPointerLeave?: () => void;
  readonly onHeadYawOffsetChange?: (deltaYawRad: number) => void;
  readonly onModeChange?: (mode: CameraMode) => void;
}

interface FlightState {
  active: boolean;
  elapsedSec: number;
  durationSec: number;
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  arcLiftM: number;
  startQuat: THREE.Quaternion;
  endQuat: THREE.Quaternion;
}

/**
 * Dual-mode architectural camera rig:
 * - 'overview': smooth damped spherical orbital camera around the active venue
 * - 'seat-pov': cubic-eased fly-to-seat camera arriving at seat.eyePosition
 *   aimed at venue.stage.focusPoint, with natural human head mouse-look
 *   (yaw +/-75 deg, pitch +/-45 deg) driving real-time binaural audio rotation.
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;

  private domElement: HTMLElement | null = null;
  private events: CameraRigEvents = {};
  private mode: CameraMode = 'overview';
  private reducedMotion = false;

  // Venue spatial envelope for overview bounds & safe flight arc ceiling
  private venueTarget = new THREE.Vector3(0, 4, 4);
  private stageFocus = new THREE.Vector3(0, 2, -4);
  private interiorMinX = -12;
  private interiorMaxX = 12;
  private interiorMinZ = -12;
  private interiorMaxZ = 24;
  private ceilingSafeY = 22;
  private minOrbitRadius = 8;
  private maxOrbitRadius = 65;

  // Overview spherical coordinates (smoothed toward target)
  private orbitAzimuth = 0.42;
  private targetOrbitAzimuth = 0.42;
  private orbitPolar = 1.12;
  private targetOrbitPolar = 1.12;
  private orbitRadius = 32;
  private targetOrbitRadius = 32;

  // Seat POV orientation state
  private activeSeat: Seat | null = null;
  private viewerEyeOffsetDeltaM = 0;
  private baseSeatYaw = Math.PI;
  private baseSeatPitch = 0;
  private headYawOffset = 0;
  private targetHeadYawOffset = 0;
  private headPitchOffset = 0;
  private targetHeadPitchOffset = 0;
  private lastEmittedHeadYaw = 0;

  // FOV smoothing (supports 35 deg Binoculars / 50 deg Natural / 70 deg Wide)
  private currentFov = 50;
  private targetFov = 50;

  // Flight animation & instantaneous velocity for Motion Blur
  private flight: FlightState = {
    active: false,
    elapsedSec: 0,
    durationSec: FLY_DURATION_SEC,
    startPos: new THREE.Vector3(),
    endPos: new THREE.Vector3(),
    arcLiftM: 0,
    startQuat: new THREE.Quaternion(),
    endQuat: new THREE.Quaternion(),
  };

  private readonly prevCameraPos = new THREE.Vector3();
  private readonly prevCameraQuat = new THREE.Quaternion();
  private motionIntensity01 = 0;

  // Pointer interaction state
  private activePointerId: number | null = null;
  private pointerDownX = 0;
  private pointerDownY = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private pointerDragged = false;

  // Scratch vectors to avoid per-frame allocations
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();

  constructor(aspect = 16 / 9) {
    this.camera = new THREE.PerspectiveCamera(50, aspect, 0.15, 650);
    this.camera.position.set(16, 15, 30);
    this.camera.lookAt(this.venueTarget);
    this.prevCameraPos.copy(this.camera.position);
    this.prevCameraQuat.copy(this.camera.quaternion);
  }

  get activeMode(): CameraMode {
    return this.mode;
  }

  get currentMotionIntensity01(): number {
    return this.motionIntensity01;
  }

  attach(domElement: HTMLElement, events: CameraRigEvents): void {
    this.detach();
    this.domElement = domElement;
    this.events = events;

    domElement.addEventListener('pointerdown', this.handlePointerDown);
    domElement.addEventListener('pointermove', this.handlePointerMove);
    domElement.addEventListener('pointerup', this.handlePointerUp);
    domElement.addEventListener('pointercancel', this.handlePointerUp);
    domElement.addEventListener('pointerleave', this.handlePointerLeave);
    domElement.addEventListener('wheel', this.handleWheel, { passive: false });
    domElement.addEventListener('dblclick', this.handleDoubleClick);
  }

  detach(): void {
    if (!this.domElement) {
      return;
    }
    this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.domElement.removeEventListener('pointerup', this.handlePointerUp);
    this.domElement.removeEventListener('pointercancel', this.handlePointerUp);
    this.domElement.removeEventListener(
      'pointerleave',
      this.handlePointerLeave,
    );
    this.domElement.removeEventListener('wheel', this.handleWheel);
    this.domElement.removeEventListener('dblclick', this.handleDoubleClick);
    this.domElement = null;
  }

  configureForVenue(venue: VenueDefinition): void {
    const { widthM, minZM, maxZM, ceilingHeightM } = venue.dimensions;
    const depthM = maxZM - minZM;
    const span = Math.max(widthM, depthM);

    this.stageFocus.set(
      venue.stage.focusPoint.x,
      venue.stage.focusPoint.y,
      venue.stage.focusPoint.z,
    );

    const centerZ = minZM + depthM * 0.45;
    const centerY = Math.min(ceilingHeightM * 0.28, venue.stage.heightM + 3.2);
    this.venueTarget.set(0, centerY, centerZ);
    this.ceilingSafeY = Math.max(4, ceilingHeightM - 1.8);

    const wallPad = Math.min(2.2, Math.max(1.2, widthM * 0.035));
    this.interiorMinX = -(widthM / 2 - wallPad);
    this.interiorMaxX = widthM / 2 - wallPad;
    this.interiorMinZ = minZM + wallPad;
    this.interiorMaxZ = maxZM - wallPad;

    const interiorSpan = Math.min(widthM, depthM);
    this.minOrbitRadius = Math.max(5.5, interiorSpan * 0.16);
    this.maxOrbitRadius = Math.max(
      this.minOrbitRadius + 6,
      Math.hypot(widthM * 0.46, depthM * 0.46),
    );

    this.orbitAzimuth = 0.42;
    this.targetOrbitAzimuth = 0.42;
    this.orbitPolar = 1.12;
    this.targetOrbitPolar = 1.12;
    this.orbitRadius = clamp(
      span * 0.44,
      this.minOrbitRadius,
      this.maxOrbitRadius,
    );
    this.targetOrbitRadius = this.orbitRadius;

    this.activeSeat = null;
    this.flight.active = false;
    this.mode = 'overview';
    this.resetHeadLook(true);
    this.applyOverviewCameraImmediate();
    this.events.onModeChange?.('overview');
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    if (reduced && this.flight.active) {
      this.finishFlightImmediate();
    }
  }

  setFov(fovDeg: number): void {
    this.targetFov = clamp(fovDeg, 25, 85);
    if (this.reducedMotion) {
      this.currentFov = this.targetFov;
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }
  }

  /**
   * Adjusts the vertical Seat POV eye offset (meters) relative to each seat's
   * default 170 cm seated eye height. Applies live when in Seat POV mode.
   */
  setViewerEyeOffsetDeltaM(deltaM: number): void {
    const safeDelta = Number.isFinite(deltaM) ? clamp(deltaM, -0.5, 0.5) : 0;
    if (Math.abs(safeDelta - this.viewerEyeOffsetDeltaM) < 1e-6) return;
    this.viewerEyeOffsetDeltaM = safeDelta;

    if (!this.activeSeat) return;

    const adjustedEye = this.computeAdjustedSeatEye(
      this.activeSeat,
      this.tmpVecA,
    );
    const { yaw, pitch } = this.computeBaseSeatAngles(
      adjustedEye,
      this.stageFocus,
    );
    this.baseSeatYaw = yaw;
    this.baseSeatPitch = pitch;

    if (this.mode === 'seat-pov') {
      if (this.flight.active) {
        this.flight.endPos.copy(adjustedEye);
        this.composeSeatQuaternion(
          this.baseSeatYaw,
          this.baseSeatPitch,
          this.flight.endQuat,
        );
      } else {
        this.camera.position.copy(adjustedEye);
        this.composeSeatQuaternion(
          this.baseSeatYaw + this.headYawOffset,
          clamp(this.baseSeatPitch + this.headPitchOffset, -1.25, 1.25),
          this.camera.quaternion,
        );
      }
    }
  }

  setMode(mode: CameraMode, seat?: Seat | null): void {
    if (seat !== undefined) {
      this.activeSeat = seat;
    }

    if (mode === 'seat-pov' && this.activeSeat) {
      this.flyToSeat(this.activeSeat, true);
      return;
    }

    if (mode === 'overview') {
      const prevMode = this.mode;
      this.mode = 'overview';
      this.resetHeadLook(true);

      const endPos = this.computeOverviewPosition(
        this.targetOrbitAzimuth,
        this.targetOrbitPolar,
        this.targetOrbitRadius,
        new THREE.Vector3(),
      );
      const endQuat = this.computeLookAtQuat(
        endPos,
        this.venueTarget,
        new THREE.Quaternion(),
      );

      this.startFlight(endPos, endQuat, 0.72);
      if (prevMode !== 'overview') {
        this.events.onModeChange?.('overview');
      }
    }
  }

  flyToSeat(seat: Seat, switchToPov = true): void {
    this.activeSeat = seat;
    if (!switchToPov) {
      return;
    }

    const prevMode = this.mode;
    this.mode = 'seat-pov';
    this.resetHeadLook(true);

    const eye = this.computeAdjustedSeatEye(seat, new THREE.Vector3());

    const { yaw, pitch } = this.computeBaseSeatAngles(eye, this.stageFocus);
    this.baseSeatYaw = yaw;
    this.baseSeatPitch = pitch;

    const endQuat = this.composeSeatQuaternion(
      this.baseSeatYaw,
      this.baseSeatPitch,
      new THREE.Quaternion(),
    );

    this.startFlight(eye, endQuat, FLY_DURATION_SEC);
    if (prevMode !== 'seat-pov') {
      this.events.onModeChange?.('seat-pov');
    }
  }

  resetHeadLook(immediate = false): void {
    this.targetHeadYawOffset = 0;
    this.targetHeadPitchOffset = 0;
    if (immediate) {
      this.headYawOffset = 0;
      this.headPitchOffset = 0;
    }
    this.emitHeadYawIfChanged();
  }

  update(dtSec: number): void {
    const dt = Math.min(0.05, Math.max(0.001, dtSec));

    this.prevCameraPos.copy(this.camera.position);
    this.prevCameraQuat.copy(this.camera.quaternion);

    // Smooth FOV interpolation
    if (Math.abs(this.targetFov - this.currentFov) > 0.02) {
      const alpha = this.reducedMotion ? 1 : 1 - Math.exp(-10 * dt);
      this.currentFov += (this.targetFov - this.currentFov) * alpha;
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    if (this.flight.active) {
      this.flight.elapsedSec += dt;
      const rawT =
        this.flight.durationSec <= 0
          ? 1
          : clamp(this.flight.elapsedSec / this.flight.durationSec, 0, 1);
      const easedT = easeInOutCubic(rawT);

      this.camera.position.lerpVectors(
        this.flight.startPos,
        this.flight.endPos,
        easedT,
      );
      // Graceful parabolic arc lift during fly-through, clamped below ceiling
      const arcOffset = Math.sin(rawT * Math.PI) * this.flight.arcLiftM;
      this.camera.position.y = Math.min(
        this.ceilingSafeY,
        this.camera.position.y + arcOffset,
      );

      this.camera.quaternion.slerpQuaternions(
        this.flight.startQuat,
        this.flight.endQuat,
        easedT,
      );

      if (rawT >= 1) {
        this.flight.active = false;
      }
    } else if (this.mode === 'overview') {
      const damp = this.reducedMotion ? 1 : 1 - Math.exp(-9 * dt);
      this.orbitAzimuth += (this.targetOrbitAzimuth - this.orbitAzimuth) * damp;
      this.orbitPolar += (this.targetOrbitPolar - this.orbitPolar) * damp;
      this.orbitRadius += (this.targetOrbitRadius - this.orbitRadius) * damp;

      this.computeOverviewPosition(
        this.orbitAzimuth,
        this.orbitPolar,
        this.orbitRadius,
        this.camera.position,
      );
      this.camera.lookAt(this.venueTarget);
    } else if (this.mode === 'seat-pov' && this.activeSeat) {
      const damp = this.reducedMotion ? 1 : 1 - Math.exp(-14 * dt);
      this.headYawOffset +=
        (this.targetHeadYawOffset - this.headYawOffset) * damp;
      this.headPitchOffset +=
        (this.targetHeadPitchOffset - this.headPitchOffset) * damp;

      const adjustedEye = this.computeAdjustedSeatEye(
        this.activeSeat,
        this.tmpVecA,
      );
      this.camera.position.copy(adjustedEye);
      this.composeSeatQuaternion(
        this.baseSeatYaw + this.headYawOffset,
        clamp(this.baseSeatPitch + this.headPitchOffset, -1.25, 1.25),
        this.camera.quaternion,
      );
      this.emitHeadYawIfChanged();
    }

    // Estimate normalized instantaneous motion intensity [0..1] for Motion Blur
    if (this.reducedMotion) {
      this.motionIntensity01 = 0;
    } else {
      const linearSpeed =
        this.camera.position.distanceTo(this.prevCameraPos) / dt;
      const angularSpeed =
        this.camera.quaternion.angleTo(this.prevCameraQuat) / dt;
      const rawIntensity = clamp(
        linearSpeed / 22 + angularSpeed / 2.8,
        0,
        1,
      );
      const targetIntensity = this.flight.active
        ? Math.max(rawIntensity, 0.25)
        : rawIntensity < 0.04
          ? 0
          : rawIntensity * 0.45;
      const blend = 1 - Math.exp(-12 * dt);
      this.motionIntensity01 +=
        (targetIntensity - this.motionIntensity01) * blend;
      if (this.motionIntensity01 < 0.005) {
        this.motionIntensity01 = 0;
      }
    }
  }

  private computeAdjustedSeatEye(seat: Seat, out: THREE.Vector3): THREE.Vector3 {
    const minSafeEyeY = seat.position.y + 0.65;
    const adjustedY = clamp(
      seat.eyePosition.y + this.viewerEyeOffsetDeltaM,
      minSafeEyeY,
      Math.max(minSafeEyeY, this.ceilingSafeY),
    );
    return out.set(seat.eyePosition.x, adjustedY, seat.eyePosition.z);
  }

  private startFlight(
    endPos: THREE.Vector3,
    endQuat: THREE.Quaternion,
    durationSec: number,
  ): void {
    const travelDist = this.camera.position.distanceTo(endPos);
    if (this.reducedMotion || travelDist < 0.05) {
      this.flight.active = false;
      this.camera.position.copy(endPos);
      this.camera.quaternion.copy(endQuat);
      this.motionIntensity01 = 0;
      return;
    }

    this.flight.active = true;
    this.flight.elapsedSec = 0;
    this.flight.durationSec = durationSec;
    this.flight.startPos.copy(this.camera.position);
    this.flight.endPos.copy(endPos);
    this.flight.arcLiftM = clamp(travelDist * 0.14, 0.35, 5.5);
    this.flight.startQuat.copy(this.camera.quaternion);
    this.flight.endQuat.copy(endQuat);
  }

  private finishFlightImmediate(): void {
    if (!this.flight.active) return;
    this.flight.active = false;
    this.camera.position.copy(this.flight.endPos);
    this.camera.quaternion.copy(this.flight.endQuat);
    this.motionIntensity01 = 0;
  }

  private applyOverviewCameraImmediate(): void {
    this.computeOverviewPosition(
      this.orbitAzimuth,
      this.orbitPolar,
      this.orbitRadius,
      this.camera.position,
    );
    this.camera.lookAt(this.venueTarget);
  }

  /**
   * Computes a damped overview camera position clamped smoothly along the
   * orbit ray against the venue's interior shell envelope so orbiting or
   * zooming out never clips outside solid outer walls or ceiling.
   */
  computeOverviewPositionForAngles(
    azimuth: number,
    polar: number,
    radius: number,
    out: THREE.Vector3 = new THREE.Vector3(),
  ): THREE.Vector3 {
    return this.computeOverviewPosition(azimuth, polar, radius, out);
  }

  private computeOverviewPosition(
    azimuth: number,
    polar: number,
    radius: number,
    out: THREE.Vector3,
  ): THREE.Vector3 {
    const sinP = Math.sin(polar);
    const dx = sinP * Math.sin(azimuth);
    const dy = Math.cos(polar);
    const dz = sinP * Math.cos(azimuth);

    let maxR = Math.max(1.5, radius);
    if (dx > 1e-4) {
      maxR = Math.min(maxR, (this.interiorMaxX - this.venueTarget.x) / dx);
    } else if (dx < -1e-4) {
      maxR = Math.min(maxR, (this.interiorMinX - this.venueTarget.x) / dx);
    }
    if (dy > 1e-4) {
      maxR = Math.min(maxR, (this.ceilingSafeY - this.venueTarget.y) / dy);
    } else if (dy < -1e-4) {
      maxR = Math.min(maxR, (2.2 - this.venueTarget.y) / dy);
    }
    if (dz > 1e-4) {
      maxR = Math.min(maxR, (this.interiorMaxZ - this.venueTarget.z) / dz);
    } else if (dz < -1e-4) {
      maxR = Math.min(maxR, (this.interiorMinZ - this.venueTarget.z) / dz);
    }

    const safeR = Math.max(1.5, maxR);
    const x = clamp(
      this.venueTarget.x + safeR * dx,
      this.interiorMinX,
      this.interiorMaxX,
    );
    const y = clamp(
      this.venueTarget.y + safeR * dy,
      2.2,
      this.ceilingSafeY,
    );
    const z = clamp(
      this.venueTarget.z + safeR * dz,
      this.interiorMinZ,
      this.interiorMaxZ,
    );
    return out.set(x, y, z);
  }

  private computeLookAtQuat(
    from: THREE.Vector3,
    to: THREE.Vector3,
    out: THREE.Quaternion,
  ): THREE.Quaternion {
    this.tmpMat.lookAt(from, to, THREE.Object3D.DEFAULT_UP);
    return out.setFromRotationMatrix(this.tmpMat);
  }

  private computeBaseSeatAngles(
    eye: Vec3,
    focus: THREE.Vector3,
  ): { yaw: number; pitch: number } {
    this.tmpVecA.set(focus.x - eye.x, focus.y - eye.y, focus.z - eye.z);
    const horiz = Math.hypot(this.tmpVecA.x, this.tmpVecA.z);
    // Camera looks down its local -Z axis: yaw = atan2(-dx, -dz)
    const yaw = Math.atan2(-this.tmpVecA.x, -this.tmpVecA.z);
    const pitch = Math.atan2(this.tmpVecA.y, Math.max(0.001, horiz));
    return { yaw, pitch };
  }

  private composeSeatQuaternion(
    yaw: number,
    pitch: number,
    out: THREE.Quaternion,
  ): THREE.Quaternion {
    this.tmpEuler.set(pitch, yaw, 0, 'YXZ');
    return out.setFromEuler(this.tmpEuler);
  }

  private emitHeadYawIfChanged(): void {
    // CCW around +Y: turning head left (headYawOffset > 0) shifts a frontal
    // stage source toward the right ear (+pan), matching SpatialAudioEngine.
    const audioYawDelta = this.headYawOffset;
    if (Math.abs(audioYawDelta - this.lastEmittedHeadYaw) > 0.004) {
      this.lastEmittedHeadYaw = audioYawDelta;
      this.events.onHeadYawOffsetChange?.(audioYawDelta);
    }
  }

  private toNdc(clientX: number, clientY: number): { x: number; y: number } {
    if (!this.domElement) {
      return { x: 0, y: 0 };
    }
    const rect = this.domElement.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    return {
      x: ((clientX - rect.left) / w) * 2 - 1,
      y: -((clientY - rect.top) / h) * 2 + 1,
    };
  }

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || this.activePointerId !== null) {
      return;
    }
    this.activePointerId = event.pointerId;
    this.pointerDownX = event.clientX;
    this.pointerDownY = event.clientY;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
    this.pointerDragged = false;
    try {
      this.domElement?.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic pointer events without capture support
    }
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (this.activePointerId === event.pointerId) {
      const dx = event.clientX - this.lastPointerX;
      const dy = event.clientY - this.lastPointerY;
      this.lastPointerX = event.clientX;
      this.lastPointerY = event.clientY;

      const totalTravel = Math.hypot(
        event.clientX - this.pointerDownX,
        event.clientY - this.pointerDownY,
      );
      if (totalTravel >= CLICK_DRAG_THRESHOLD_PX) {
        this.pointerDragged = true;
      }

      if (this.pointerDragged) {
        // Interrupt active flight smoothly if user takes manual control
        if (this.flight.active) {
          this.flight.active = false;
        }

        if (this.mode === 'overview') {
          this.targetOrbitAzimuth -= dx * 0.0055;
          this.targetOrbitPolar = clamp(
            this.targetOrbitPolar - dy * 0.0045,
            0.22,
            1.48,
          );
        } else {
          // Seat POV natural human head mouse-look (yaw +/-75 deg, pitch +/-45 deg)
          this.targetHeadYawOffset = clamp(
            this.targetHeadYawOffset - dx * 0.0042,
            -MAX_HEAD_YAW_RAD,
            MAX_HEAD_YAW_RAD,
          );
          this.targetHeadPitchOffset = clamp(
            this.targetHeadPitchOffset - dy * 0.0036,
            -MAX_HEAD_PITCH_RAD,
            MAX_HEAD_PITCH_RAD,
          );
        }
      }
      return;
    }

    const ndc = this.toNdc(event.clientX, event.clientY);
    this.events.onPointerHover?.(ndc.x, ndc.y);
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (this.activePointerId !== event.pointerId) {
      return;
    }
    try {
      this.domElement?.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore if pointer capture already released
    }

    const wasClick = !this.pointerDragged;
    this.activePointerId = null;
    this.pointerDragged = false;

    if (wasClick) {
      const ndc = this.toNdc(event.clientX, event.clientY);
      this.events.onPointerClick?.(ndc.x, ndc.y);
    }
  };

  private readonly handlePointerLeave = (): void => {
    if (this.activePointerId === null) {
      this.events.onPointerLeave?.();
    }
  };

  private readonly handleWheel = (event: WheelEvent): void => {
    event.preventDefault();
    if (this.mode === 'overview') {
      const zoomFactor = 1 + clamp(event.deltaY * 0.001, -0.22, 0.22);
      this.targetOrbitRadius = clamp(
        this.targetOrbitRadius * zoomFactor,
        this.minOrbitRadius,
        this.maxOrbitRadius,
      );
    } else {
      // In seat POV, scroll wheel adjusts optical zoom FOV gently (binoculars <-> wide)
      this.setFov(this.targetFov + Math.sign(event.deltaY) * 2.5);
    }
  };

  private readonly handleDoubleClick = (): void => {
    if (this.mode === 'seat-pov') {
      this.resetHeadLook(false);
    }
  };

  dispose(): void {
    this.detach();
    this.tmpVecB.set(0, 0, 0);
    this.tmpQuat.identity();
  }
}
