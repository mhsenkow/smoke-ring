/**
 * Free orbit camera with smooth follow — jump won't yank the view.
 * Tidal-up auto-level is heavily damped and frozen while airborne.
 */

import * as THREE from 'three';

export interface OrbitCamOptions {
  canvas: HTMLCanvasElement;
  camera: THREE.PerspectiveCamera;
  target?: THREE.Vector3;
  distance?: number;
}

export class FreeOrbitCamera {
  readonly camera: THREE.PerspectiveCamera;
  /** Smoothed look-at point (lerps toward desired). */
  readonly target: THREE.Vector3;
  private readonly desiredTarget = new THREE.Vector3();
  private distance: number;
  private readonly canvas: HTMLCanvasElement;

  private readonly orientation = new THREE.Quaternion();
  private readonly spherical = { yaw: 0.55, pitch: 0.35 };

  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private readonly sensitivity = 0.005;
  private readonly minDist = 3;
  private readonly maxDist = 500;

  private bobPhase = 0;
  private readonly bobAmp = 0.04;

  private readonly _up = new THREE.Vector3(0, 1, 0);
  private readonly _stableUp = new THREE.Vector3(0, 1, 0);
  private readonly _tidalUp = new THREE.Vector3(0, 1, 0);
  private tidalBlend = 0;
  /** When true, ignore tidal-up updates (jump / freefall). */
  private upFrozen = false;

  private readonly _offset = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _forward = new THREE.Vector3();
  private readonly _look = new THREE.Matrix4();
  private readonly _desired = new THREE.Quaternion();
  private readonly _worldUp = new THREE.Vector3(0, 1, 0);
  private readonly _basisRight = new THREE.Vector3();
  private readonly _basisFwd = new THREE.Vector3();
  private readonly _xAxis = new THREE.Vector3(1, 0, 0);

  /** How fast the look-at catches the player (higher = snappier). */
  followSharpness = 8;
  /** How fast camera-up blends (keep low to avoid jump wobble). */
  upSharpness = 1.2;

  constructor(opts: OrbitCamOptions) {
    this.canvas = opts.canvas;
    this.camera = opts.camera;
    this.target = opts.target?.clone() ?? new THREE.Vector3(0, 0, 0);
    this.desiredTarget.copy(this.target);
    this.distance = opts.distance ?? 40;
    this.bindEvents();
    this.update(0);
  }

  private bindEvents(): void {
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.button !== 2) return;
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointerup', (e) => {
      this.dragging = false;
      this.canvas.releasePointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.spherical.yaw -= dx * this.sensitivity;
      this.spherical.pitch += dy * this.sensitivity;
      const lim = Math.PI / 2 - 0.08;
      this.spherical.pitch = Math.max(-lim, Math.min(lim, this.spherical.pitch));
    });
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = Math.exp(e.deltaY * 0.001);
        this.distance = Math.max(
          this.minDist,
          Math.min(this.maxDist, this.distance * factor),
        );
      },
      { passive: false },
    );
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /**
   * Hint preferred up. Pass freeze=true while jumping so the horizon doesn't flip.
   */
  setTidalUp(
    x: number,
    y: number,
    z: number,
    strength = 0.75,
    freeze = false,
  ): void {
    this.upFrozen = freeze;
    if (freeze) return;
    const len = Math.hypot(x, y, z);
    if (len < 1e-6) {
      this.tidalBlend = 0;
      return;
    }
    this._tidalUp.set(x / len, y / len, z / len);
    this.tidalBlend = strength;
    this._stableUp.copy(this._tidalUp);
  }

  getAxes(): { forward: THREE.Vector3; right: THREE.Vector3; up: THREE.Vector3 } {
    this.camera.getWorldDirection(this._forward);
    this._forward.normalize();
    this._right.crossVectors(this._forward, this._up).normalize();
    if (this._right.lengthSq() < 1e-6) {
      this._right.set(1, 0, 0);
    }
    const up = new THREE.Vector3().crossVectors(this._right, this._forward).normalize();
    return {
      forward: this._forward.clone(),
      right: this._right.clone(),
      up,
    };
  }

  update(dt: number): void {
    this.bobPhase += dt * 0.3;
    const dtClamped = Math.min(dt, 0.05);

    // Smooth follow — jump arcs don't whip the camera
    const followT = 1 - Math.exp(-this.followSharpness * dtClamped);
    this.target.lerp(this.desiredTarget, followT);

    // Stable up: only blend when not frozen; always slow
    const upGoal = this.upFrozen
      ? this._stableUp
      : this.tidalBlend > 0
        ? this._worldUp.clone().lerp(this._tidalUp, this.tidalBlend).normalize()
        : this._worldUp;
    const upT = 1 - Math.exp(-this.upSharpness * dtClamped);
    this._up.lerp(upGoal, upT).normalize();

    this._xAxis.set(1, 0, 0);
    if (Math.abs(this._up.dot(this._xAxis)) > 0.92) this._xAxis.set(0, 0, 1);
    this._basisRight.crossVectors(this._up, this._xAxis).normalize();
    this._basisFwd.crossVectors(this._basisRight, this._up).normalize();

    const cy = Math.cos(this.spherical.yaw);
    const sy = Math.sin(this.spherical.yaw);
    const cp = Math.cos(this.spherical.pitch);
    const sp = Math.sin(this.spherical.pitch);
    this._offset
      .set(0, 0, 0)
      .addScaledVector(this._basisRight, sy * cp * this.distance)
      .addScaledVector(this._up, sp * this.distance)
      .addScaledVector(this._basisFwd, cy * cp * this.distance);

    const bob =
      Math.sin(this.bobPhase) * this.bobAmp +
      Math.sin(this.bobPhase * 1.7) * this.bobAmp * 0.3;

    this.camera.position
      .copy(this.target)
      .add(this._offset)
      .addScaledVector(this._up, bob);

    this._look.lookAt(this.camera.position, this.target, this._up);
    this._desired.setFromRotationMatrix(this._look);
    this.orientation.slerp(this._desired, 1 - Math.exp(-14 * dtClamped));
    this.camera.quaternion.copy(this.orientation);
  }

  setTarget(x: number, y: number, z: number): void {
    this.desiredTarget.set(x, y, z);
  }

  /** Snap follow instantly (teleport / load). */
  snapTarget(x: number, y: number, z: number): void {
    this.desiredTarget.set(x, y, z);
    this.target.set(x, y, z);
  }

  setDistance(d: number): void {
    this.distance = Math.max(this.minDist, Math.min(this.maxDist, d));
  }
}
