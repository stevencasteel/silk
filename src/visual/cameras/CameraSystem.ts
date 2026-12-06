import { ISystem } from "../../contracts/ISystem";
import { SubscriptionTracker, solveSpringDamper } from "../../core/utils/EngineUtils";
import { SystemPhase, InitPhase } from "../../contracts/SystemPhase";
import { GameEvent } from "../../core/events/GameEvents";
import { POST_PROCESSING_PRESETS, CAMERA_TUNING } from "../../core/engine/ArenaConfig";
import { SystemContext } from "../../core/engine/SystemContext";
import { TransformComponent, WeaverAIComponent } from "../../core/ecs/Components";
import { getQualityTier } from "../scene/QualityTier";
import * as BABYLON from "@babylonjs/core";

/**
 * Camera direction for the shaft.
 *
 * - Scroll is simulated at the fixed tick and interpolated at display rate,
 *   so it is smooth on 120/144 Hz screens.
 * - Shake uses a trauma model (offset ~ trauma^2) sampled from continuous
 *   noise in render(), so it never steps at the simulation rate.
 * - Tension pulls the lens in; a fling kicks it out on a spring and rolls
 *   the frame a touch toward the launch direction.
 */
export class CameraSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly initPhase = InitPhase.World;

  private camera: BABYLON.FreeCamera | null = null;
  private _tracker = new SubscriptionTracker();
  private readonly target = new BABYLON.Vector3();
  private baseFov = 0.8;

  // Scroll, simulated at the fixed tick.
  private scrollY = 0;
  private prevScrollY = 0;

  // Trauma shake.
  private trauma = 0;
  private shakeDirX = 0;
  private shakeDirY = 0;
  private strain = 0;
  private shakeScale = 1;

  // Lens springs (fixed tick).
  private fov = 0;
  private fovVel = 0;
  private prevFov = 0;
  private fovTarget = 0;
  private roll = 0;
  private rollVel = 0;
  private prevRoll = 0;
  private tension = 0;

  private time = 0;

  constructor(private context: SystemContext) {}

  private acquire(): BABYLON.FreeCamera | null {
    if (this.camera) return this.camera;
    const scene = this.context.visualQuery.getScene();
    if (scene?.activeCamera) {
      this.camera = scene.activeCamera as BABYLON.FreeCamera;
      this.baseFov = this.camera.fov;
      this.fov = this.prevFov = this.fovTarget = this.baseFov;
    }
    return this.camera;
  }

  public init(): void {
    this.acquire();
    this.shakeScale = getQualityTier().reducedMotion ? 0.3 : 1;

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.CAMERA_SHAKE_TRIGGERED, (p) => {
        // Amplitude ~ trauma^2, so add the square root to stay faithful to the old tuning.
        this.trauma = Math.min(1.25, this.trauma + Math.sqrt(Math.max(0, p.amplitude)) * 0.9);
        this.shakeDirX = p.dirX ?? 0;
        this.shakeDirY = p.dirY ?? 0;
      })
    );
    this._tracker.add(
      this.context.broker.subscribe(GameEvent.TETHER_TENSION_CHANGE, ({ tension }) => {
        this.tension = tension;
        this.strain = tension >= 0.8 ? (tension - 0.8) / 0.2 : 0;
      })
    );
    this._tracker.add(
      this.context.broker.subscribe(GameEvent.PLAYER_STATE_CHANGE, (p) => {
        if (p.state === "LAUNCHING") {
          const power = p.launchPower ?? 0.5;
          // Kick the lens wide and roll slightly with the fling.
          this.fovVel += 0.55 * power;
          const tVel = this.context.stores.get<TransformComponent>("transform");
          const pt = tVel.get(this.context.refs.player);
          if (pt) this.rollVel += Math.sign(pt.x - pt.prevX || 1) * -0.25 * power;
        }
      })
    );
    this._tracker.add(
      this.context.broker.subscribe(GameEvent.GAME_RESET, () => {
        this.scrollY = this.prevScrollY = 0;
        this.trauma = 0;
        this.fov = this.prevFov = this.baseFov;
        this.fovVel = 0;
        this.roll = this.prevRoll = 0;
        this.rollVel = 0;
      })
    );
  }

  public update(dt: number): void {
    if (!this.acquire()) return;
    this.prevScrollY = this.scrollY;
    this.prevFov = this.fov;
    this.prevRoll = this.roll;

    this.trauma = Math.max(0, this.trauma - dt * 1.6);

    const transforms = this.context.stores.get<TransformComponent>("transform");
    const playerTrans = transforms.get(this.context.refs.player);
    const weaverTrans = transforms.get(this.context.refs.weaver);
    const wAI = this.context.stores.get<WeaverAIComponent>("weaverAI").get(this.context.refs.weaver);

    if (playerTrans) {
      const baseY = POST_PROCESSING_PRESETS.CAMERA.DEFAULT_TARGET.y;
      const playerLocalY = playerTrans.y - baseY;
      const engaging =
        wAI && (wAI.state === "STRIKING" || wAI.state === "SHOCKWAVE" || wAI.state === "ASCENDING");
      const lowerLimit = CAMERA_TUNING.LOWER_COMFORT_Y;

      if (engaging && playerLocalY < lowerLimit) {
        // Follow the player down while the boss is on the attack.
        const desired = playerLocalY - lowerLimit;
        const maxStep = Math.max(12.0, this.context.runtime.currentScrollSpeed) * dt;
        this.scrollY = Math.max(CAMERA_TUNING.MIN_SCROLL_Y, Math.max(this.scrollY - maxStep, desired));
      } else {
        let targetY = 0;
        if (weaverTrans) {
          const weaverLocalY = weaverTrans.y - baseY;
          if (weaverLocalY > 10.0) targetY = Math.min(6.0, (weaverLocalY - 10.0) * 0.3);
        }
        this.scrollY += (targetY - this.scrollY) * (1 - Math.exp(-dt * 5.0));
      }
    }

    // Tension narrows the lens by up to 7%: the world closes in as the thread strains.
    const strainZoom = Math.max(0, (this.tension - 0.427) / 0.573);
    this.fovTarget = this.baseFov * (1 - 0.07 * strainZoom * strainZoom);
    const fovSpring = solveSpringDamper(this.fov, this.fovTarget, this.fovVel, dt, 90, 13);
    this.fov = fovSpring.value;
    this.fovVel = fovSpring.velocity;

    const rollSpring = solveSpringDamper(this.roll, 0, this.rollVel, dt, 60, 9);
    this.roll = rollSpring.value;
    this.rollVel = rollSpring.velocity;
  }

  /** Smooth, band-limited noise in [-1, 1]; continuous in t for any frame rate. */
  private noise(t: number, seed: number): number {
    return (
      Math.sin(t * 1.0 + seed) * 0.5 +
      Math.sin(t * 2.31 + seed * 1.7) * 0.3 +
      Math.sin(t * 4.79 + seed * 2.9) * 0.2
    );
  }

  public render(alpha: number): void {
    const camera = this.acquire();
    if (!camera) return;
    const scene = this.context.visualQuery.getScene();
    this.time += scene ? scene.getEngine().getDeltaTime() / 1000 : 1 / 60;

    const preset = POST_PROCESSING_PRESETS.CAMERA;
    const scrollY = this.prevScrollY + (this.scrollY - this.prevScrollY) * alpha;

    // Trauma shake: amplitude scales with trauma squared, frequency ~ 24 Hz.
    const shake = this.trauma * this.trauma * this.shakeScale;
    const t = this.time * 24;
    let sx = this.noise(t, 1.3) * shake * 0.9;
    let sy = this.noise(t, 7.9) * shake * 0.9;
    const sz = this.noise(t, 4.1) * shake * 0.5;
    const len = Math.hypot(this.shakeDirX, this.shakeDirY);
    if (len > 0 && shake > 0) {
      // Bias motion along the hit direction so impacts feel like they push.
      const dx = this.shakeDirX / len;
      const dy = this.shakeDirY / len;
      const along = (sx * dx + sy * dy) * 0.85;
      const across = (-sx * dy + sy * dx) * 0.25;
      sx = along * dx - across * dy;
      sy = along * dy + across * dx;
    }
    // Overload tremble while the tether is at breaking point.
    const tremble = this.strain * 0.2 * this.shakeScale;
    sx += this.noise(this.time * 60, 11.0) * tremble;
    sy += this.noise(this.time * 60, 17.0) * tremble;

    camera.position.set(preset.DEFAULT_POS.x + sx, preset.DEFAULT_POS.y + scrollY + sy, preset.DEFAULT_POS.z + sz);
    this.target.set(
      preset.DEFAULT_TARGET.x + sx * 0.25,
      preset.DEFAULT_TARGET.y + scrollY + sy * 0.25,
      preset.DEFAULT_TARGET.z
    );
    camera.setTarget(this.target);

    camera.fov = this.prevFov + (this.fov - this.prevFov) * alpha;
    const roll =
      this.prevRoll + (this.roll - this.prevRoll) * alpha + this.noise(t, 23.0) * shake * 0.03;
    // setTarget() resets roll, so apply it afterwards.
    camera.rotation.z = roll;
  }

  public dispose(): void {
    this._tracker.clear();
  }
}
