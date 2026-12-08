import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase, InitPhase } from "../../contracts/SystemPhase";
import { GameEvent } from "../../core/events/GameEvents";
import { POST_PROCESSING_PRESETS, CAMERA_TUNING } from "../../core/engine/ArenaConfig";
import { CAMERA_FEEL, CAMERA_FRAME } from "../../core/config/time";
import type { SystemContext } from "../../core/engine/SystemContext";
import type { TransformComponent, WeaverAIComponent } from "../../core/ecs/Components";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import type { ShakeChannel, ShakeSample } from "../../gameplay/juice/feedback/ShakeChannel";
import * as BABYLON from "@babylonjs/core";

/** Title rig (04 §6.1): frames the Weaver high in the Halo band, slow dolly ping-pong. */
const TITLE = { Y_OFFSET: 9, DOLLY_SPEED: 0.4, PERIOD: 30, BLEND_IN: 0.8, BLEND_OUT: 0.4 } as const;

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * The play camera (05 §5, 04 §3.1). Owner: WP4; sole writer of
 * `runtime.cameraReadout`.
 *
 * - Framing: FOVMODE_HORIZONTAL_FIXED with the fov that fits the 28.4 u play
 *   width plus 0.8 u margins at z −38 (frames wider than 9:16 keep the 9:16
 *   height). Taller frames see more shaft, never less width.
 * - Scroll follow (fixed real tick, interpolated): the camera follows the
 *   cocoon down while the boss is on the attack and looks up at a high boss.
 * - Lens: DRAW narrows the fov by 3% × charge01 (spring); ShakeChannel adds
 *   trauma noise, recoil, FOV punches and roll kicks on top.
 * - Directives: `cameraDirective.scrollOffsetY` (WP3 intro/transition
 *   offsets), mode TITLE (WP8: TitleCameraRig), CINEMATIC push target/z; the
 *   CinematicDirector (WP4) drives kill/death pushes through `push()`.
 * - Reduced motion: no pushes, no FOV punches or draw squeeze, no roll, a
 *   static title rig; shake ×0.3 (ShakeChannel).
 */
export class CameraSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly initPhase = InitPhase.World;
  readonly timeDomain = "real" as const;

  private camera: BABYLON.FreeCamera | null = null;
  private readonly tracker = new SubscriptionTracker();
  private readonly target = new BABYLON.Vector3();
  private readonly shakeOut: ShakeSample = { x: 0, y: 0, z: 0, roll: 0, fovPct: 0 };

  // Scroll, simulated at the fixed tick.
  private scrollY = 0;
  private prevScrollY = 0;

  // DRAW lens squeeze (fraction, spring).
  private drawFov = 0;
  private drawFovVel = 0;
  private prevDrawFov = 0;

  // Cinematic push (CinematicDirector or directive), real time.
  private pushActive = false;
  private pushFromX = 0;
  private pushToX = 0;
  private pushFromZ = 0;
  private pushToZ = 0;
  private pushFromFov = 0;
  private pushToFov = 0;
  private pushT = 0;
  private pushDur = 1;
  private pushX = 0;
  private pushZ = 0;
  private pushFov = 0;
  private prevPushX = 0;
  private prevPushZ = 0;
  private prevPushFov = 0;

  // Title rig (render-driven: the sim does not tick on the title screen).
  private titleTime = 0;
  private titleBlend = 0;

  constructor(
    private readonly context: SystemContext,
    private readonly shake: ShakeChannel
  ) {}

  private acquire(): BABYLON.FreeCamera | null {
    if (this.camera) return this.camera;
    const scene = this.context.visualQuery.getScene();
    if (scene?.activeCamera) {
      this.camera = scene.activeCamera as BABYLON.FreeCamera;
      this.camera.fovMode = BABYLON.Camera.FOVMODE_HORIZONTAL_FIXED;
    }
    return this.camera;
  }

  public init(): void {
    this.acquire();
    this.pushZ = this.prevPushZ = CAMERA_FRAME.Z;
    this.tracker.add(this.context.broker.subscribe(GameEvent.GAME_RESET, () => this.resetRig()));
    this.tracker.add(this.context.broker.subscribe(GameEvent.QUIT_TO_TITLE_REQUESTED, () => this.resetRig()));
  }

  private resetRig(): void {
    this.scrollY = this.prevScrollY = 0;
    this.drawFov = this.drawFovVel = this.prevDrawFov = 0;
    this.pushActive = false;
    this.pushX = this.prevPushX = 0;
    this.pushZ = this.prevPushZ = CAMERA_FRAME.Z;
    this.pushFov = this.prevPushFov = 0;
    this.shake.clear();
  }

  /**
   * Ease the framing toward a cinematic target (05 §5.6). `targetX` null keeps
   * the shaft centre. Real time, ease in-out cubic. Ignored under reduced motion.
   */
  public push(targetX: number | null, z: number, fovPct: number, durReal: number): void {
    if (this.context.runtime.settings.reducedMotionEffective) return;
    const x = targetX === null ? 0 : Math.max(-CAMERA_FRAME.PUSH_X_CLAMP, Math.min(CAMERA_FRAME.PUSH_X_CLAMP, targetX));
    this.pushFromX = this.pushX;
    this.pushFromZ = this.pushZ;
    this.pushFromFov = this.pushFov;
    this.pushToX = x;
    this.pushToZ = z;
    this.pushToFov = fovPct;
    this.pushT = 0;
    this.pushDur = Math.max(0.01, durReal);
    this.pushActive = true;
  }

  /** Return to the play framing over `durReal` seconds. */
  public release(durReal: number): void {
    this.push(null, CAMERA_FRAME.Z, 0, durReal);
  }

  public update(dt: number): void {
    if (!this.acquire()) return;
    this.prevScrollY = this.scrollY;
    this.prevDrawFov = this.drawFov;
    this.prevPushX = this.pushX;
    this.prevPushZ = this.pushZ;
    this.prevPushFov = this.pushFov;

    this.shake.tick(dt);
    this.updateScroll(dt);
    this.updateDrawLens(dt);
    this.updatePush(dt);
  }

  private updateScroll(dt: number): void {
    const transforms = this.context.stores.get<TransformComponent>("transform");
    const playerTrans = transforms.get(this.context.refs.player);
    const weaverTrans = transforms.get(this.context.refs.weaver);
    const wAI = this.context.stores.get<WeaverAIComponent>("weaverAI").get(this.context.refs.weaver);
    if (!playerTrans) return;

    const baseY = POST_PROCESSING_PRESETS.CAMERA.DEFAULT_TARGET.y;
    const playerLocalY = playerTrans.y - baseY;
    const engaging = wAI && (wAI.state === "STRIKING" || wAI.state === "SHOCKWAVE" || wAI.state === "ASCENDING");
    const lowerLimit = CAMERA_TUNING.LOWER_COMFORT_Y;

    if (engaging && playerLocalY < lowerLimit) {
      // Follow the cocoon down while the boss is on the attack.
      const desired = playerLocalY - lowerLimit;
      const maxStep = Math.max(CAMERA_FRAME.FOLLOW_MIN_STEP, this.context.runtime.currentScrollSpeed) * dt;
      this.scrollY = Math.max(CAMERA_TUNING.MIN_SCROLL_Y, Math.max(this.scrollY - maxStep, desired));
    } else {
      let targetY = 0;
      if (weaverTrans) {
        const weaverLocalY = weaverTrans.y - baseY;
        if (weaverLocalY > CAMERA_FRAME.WEAVER_LOOK_UP_START) {
          targetY = Math.min(
            CAMERA_FRAME.WEAVER_LOOK_UP_MAX,
            (weaverLocalY - CAMERA_FRAME.WEAVER_LOOK_UP_START) * CAMERA_FRAME.WEAVER_LOOK_UP_GAIN
          );
        }
      }
      this.scrollY += (targetY - this.scrollY) * (1 - Math.exp(-dt * CAMERA_FRAME.RECENTRE_RATE));
    }
  }

  private updateDrawLens(dt: number): void {
    const a = this.context.runtime.attackReadout;
    const drawing = a.phase === "DRAW" || a.phase === "READY" || a.phase === "STRAINED";
    const target =
      drawing && !this.context.runtime.settings.reducedMotionEffective ? CAMERA_FEEL.DRAW_FOV_PCT * a.charge01 : 0;
    const K = CAMERA_FEEL.FOV_SPRING.K;
    const C = CAMERA_FEEL.FOV_SPRING.C;
    this.drawFovVel += (-K * (this.drawFov - target) - C * this.drawFovVel) * dt;
    this.drawFov += this.drawFovVel * dt;
  }

  private updatePush(dt: number): void {
    const dir = this.context.runtime.cameraDirective;
    if (!this.pushActive && dir.mode === "CINEMATIC" && (dir.pushTargetX !== null || dir.pushZ !== null)) {
      // WP3 directive push (eased with a time constant, never a cut).
      const k = 1 - Math.exp(-dt / CAMERA_FRAME.PUSH_TAU);
      const tx = dir.pushTargetX ?? 0;
      const tz = dir.pushZ ?? CAMERA_FRAME.Z;
      this.pushX += (Math.max(-CAMERA_FRAME.PUSH_X_CLAMP, Math.min(CAMERA_FRAME.PUSH_X_CLAMP, tx)) - this.pushX) * k;
      this.pushZ += (tz - this.pushZ) * k;
      this.pushFov += (dir.fovPct - this.pushFov) * k;
      return;
    }
    if (!this.pushActive) {
      if (dir.mode === "PLAY" && (this.pushX !== 0 || this.pushZ !== CAMERA_FRAME.Z || this.pushFov !== 0)) {
        const k = 1 - Math.exp(-dt / CAMERA_FRAME.PUSH_TAU);
        this.pushX += (0 - this.pushX) * k;
        this.pushZ += (CAMERA_FRAME.Z - this.pushZ) * k;
        this.pushFov += (dir.fovPct - this.pushFov) * k;
      }
      return;
    }
    this.pushT += dt;
    const t = Math.min(1, this.pushT / this.pushDur);
    const e = easeInOutCubic(t);
    this.pushX = this.pushFromX + (this.pushToX - this.pushFromX) * e;
    this.pushZ = this.pushFromZ + (this.pushToZ - this.pushFromZ) * e;
    this.pushFov = this.pushFromFov + (this.pushToFov - this.pushFromFov) * e;
    if (t >= 1) this.pushActive = false;
  }

  /** Horizontal fov that fits the play width (+ margins) at distance `dist`, for `aspect` = w/h. */
  private baseHorizontalFov(dist: number, aspect: number): number {
    const halfW = CAMERA_FRAME.PLAY_WIDTH * 0.5 + CAMERA_FRAME.MARGIN;
    let fitHalfW = halfW;
    if (aspect > CAMERA_FRAME.MAX_ASPECT) {
      // Wider than the 9:16 frame: keep the 9:16 height, show extra side wall.
      fitHalfW = (halfW / CAMERA_FRAME.MAX_ASPECT) * aspect;
    }
    return 2 * Math.atan(fitHalfW / Math.max(1, dist));
  }

  public render(alpha: number): void {
    const camera = this.acquire();
    if (!camera) return;
    const scene = this.context.visualQuery.getScene();
    const engine = scene?.getEngine();
    const displayDt = engine ? Math.min(0.1, engine.getDeltaTime() / 1000) : 1 / 60;
    const runtime = this.context.runtime;
    const rm = runtime.settings.reducedMotionEffective;
    const preset = POST_PROCESSING_PRESETS.CAMERA;

    // Title rig blend (04 §6.1).
    const titleMode = runtime.cameraDirective.mode === "TITLE";
    const blendRate = titleMode ? 1 / TITLE.BLEND_IN : -1 / TITLE.BLEND_OUT;
    this.titleBlend = Math.max(0, Math.min(1, this.titleBlend + blendRate * displayDt));
    if (titleMode && !rm) this.titleTime += displayDt;

    const scrollY = this.prevScrollY + (this.scrollY - this.prevScrollY) * alpha;
    const pushX = this.prevPushX + (this.pushX - this.prevPushX) * alpha;
    const pushZ = this.prevPushZ + (this.pushZ - this.prevPushZ) * alpha;
    const pushFov = this.prevPushFov + (this.pushFov - this.prevPushFov) * alpha;
    const drawFov = this.prevDrawFov + (this.drawFov - this.prevDrawFov) * alpha;

    const s = this.shake.sample(alpha, this.shakeOut);

    // Title dolly: triangle wave over PERIOD, amplitude DOLLY_SPEED × PERIOD / 2.
    const half = TITLE.PERIOD * 0.5;
    const ph = this.titleTime % TITLE.PERIOD;
    const tri = ph < half ? ph : TITLE.PERIOD - ph;
    const titleY = TITLE.Y_OFFSET - tri * TITLE.DOLLY_SPEED;
    const rigY = scrollY + runtime.cameraDirective.scrollOffsetY;
    const baseY = rigY + (titleY - rigY) * easeInOutCubic(this.titleBlend);
    const shakeW = 1 - this.titleBlend;

    const x = pushX;
    const y = preset.DEFAULT_POS.y + baseY;
    const z = pushZ;
    camera.position.set(x + s.x * shakeW, y + s.y * shakeW, z + s.z * shakeW);
    this.target.set(x + s.x * 0.25 * shakeW, preset.DEFAULT_TARGET.y + baseY + s.y * 0.25 * shakeW, preset.DEFAULT_TARGET.z);
    camera.setTarget(this.target);

    const dist = Math.abs(z - preset.DEFAULT_TARGET.z);
    const aspect = engine ? engine.getAspectRatio(camera) : CAMERA_FRAME.MAX_ASPECT;
    const baseFov = this.baseHorizontalFov(Math.abs(CAMERA_FRAME.Z), aspect);
    const lensPct = rm ? 0 : drawFov + s.fovPct + pushFov;
    camera.fov = baseFov * (1 + lensPct);
    // setTarget() resets roll, so apply it afterwards.
    camera.rotation.z = s.roll * shakeW;

    // Readout: the unshaken framing (spawns and HUD projection must not jitter).
    const out = runtime.cameraReadout;
    out.x = x;
    out.y = y;
    out.z = z;
    out.fovRad = camera.fov;
    const halfW = dist * Math.tan(camera.fov * 0.5);
    out.visibleHalfWidth = halfW;
    out.visibleHalfHeight = halfW / Math.max(0.05, aspect);
  }

  public dispose(): void {
    this.tracker.clear();
  }
}
