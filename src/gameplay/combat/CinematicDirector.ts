import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import type { EncounterBeatId } from "../../contracts/GameplayTypes";
import type { SystemContext } from "../../core/engine/SystemContext";
import { GameEvent } from "../../core/events/GameEvents";
import type { TransformComponent } from "../../core/ecs/Components";
import { CAMERA_FEEL, CAMERA_FRAME, FLASH_LIMITER, PHOTOSENSITIVITY, TIME } from "../../core/config/time";
import { DEATH_PRESENTATION, PARTICLES } from "../../core/config/feedback";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import type { FeedbackDirector } from "../juice/feedback/FeedbackDirector";
import type { ShakeChannel } from "../juice/feedback/ShakeChannel";
import type { Haptics } from "../juice/feedback/Haptics";
import type { WeaverShatterSystem } from "../juice/WeaverShatterSystem";
import type { CameraSystem } from "../../visual/cameras/CameraSystem";
import type { SoftParticleSystem } from "../../visual/vfx/SoftParticleSystem";
import type { RingFxSystem } from "../../visual/vfx/RingFxSystem";
import type { StrandDebrisSystem } from "../../visual/vfx/StrandDebrisSystem";
import type { DecalSystem } from "../../visual/vfx/DecalSystem";

type Seq = "NONE" | "BOSS" | "PLAYER";

const BOSS_BEATS: readonly EncounterBeatId[] = [
  "KILL", "CONVULSE", "LEGS_FAIL", "FALL", "SEVERED", "IMPACT_BELOW", "LAMPS_RETURN", "VICTORY_BURST", "VICTORY_TITLE", "RESULTS",
];
const PLAYER_BEATS: readonly EncounterBeatId[] = ["DEFEAT_HIT", "DEFEAT_SLOWMO", "DEFEAT_GATHER", "DEFEAT_WRAP", "DEFEAT_CARD"];

/** Legs let go one at a time (03 §6.4: 0.15 s apart; the fallback uses 05's 0.08). */
const LEG_COUNT = 8;
/** 05 §5.6: the kill push returns at t = 3.2 s. */
const KILL_RETURN_AT = CAMERA_FEEL.KILL_PUSH.HOLD_UNTIL;

/**
 * Kill and death presentation (05 §7.9–7.10) re-attached to 03's beats
 * (TD4 SEVER sequence, TD5 "Wrapped"). Real time. Owns slow-mo for these
 * beats (TIME.SLOWMO.KILL / DEATH), the camera pushes, the shatter, the kill
 * rings/scar/ichor, the victory thread burst and the defeat ash fall.
 *
 * Beat-driven when EncounterFlow (WP3) runs the encounter: each
 * `ENCOUNTER_BEAT` triggers its row. Otherwise (no EncounterFlow, i.e.
 * `encounterReadout.state` still TITLE during play) it self-times the same
 * rows on 05's clock (DEATH_PRESENTATION.*.FALLBACK_AT), so the legacy
 * GameDirector ending still gets the full presentation.
 *
 * Reduced motion: no camera push, shards ×0.5, static victory image, no ash
 * motion; freezes stay. Reduce Flashing: the limiter downgrades both counted
 * flashes to rims; CA 0.
 */
export class CinematicDirector implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly timeDomain = "real" as const;

  private readonly tracker = new SubscriptionTracker();
  private seq: Seq = "NONE";
  private beatDriven = false;
  private t0 = 0;
  private readonly fired = new Set<EncounterBeatId>();

  private killX = 0;
  private killY = 0;
  private killDirX = 0;
  private killDirY = 1;
  private killPerfect = false;
  private severX = 0;
  private severY = 0;
  private hasSever = false;
  private pushReleased = false;

  // Scheduled emitters.
  private ichorLeft = 0;
  private ichorAcc = 0;
  private legsLeft = 0;
  private legTimer = 0;
  private legSpacing = 0.15;
  private ringQueue = 0;
  private ringTimer = 0;
  private ringX = 0;
  private ringY = 0;
  private ashLoop = false;
  private ashAcc = 0;

  private readonly pos = { x: 0, y: 0 };

  /** Dev: beat log `{ beat, t }` relative to the sequence start (acceptance 11). */
  public readonly beatLog: Array<{ beat: string; t: number }> = [];

  constructor(
    private readonly context: SystemContext,
    private readonly feedback: FeedbackDirector,
    private readonly shake: ShakeChannel,
    private readonly camera: CameraSystem,
    private readonly shatter: WeaverShatterSystem,
    private readonly particles: SoftParticleSystem,
    private readonly rings: RingFxSystem,
    private readonly strands: StrandDebrisSystem,
    private readonly decals: DecalSystem,
    private readonly haptics: Haptics
  ) {}

  public init(): void {
    const b = this.context.broker;
    this.tracker.add(
      b.subscribe(GameEvent.ATTACK_RESOLVED, (p) => {
        if (p.killing) this.startBoss(p.x, p.y, p.perfect);
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.WEAVER_DIED, () => {
        if (this.seq !== "NONE") return;
        const w = this.weaverPos(this.pos);
        this.startBoss(w ? this.pos.x : 0, w ? this.pos.y : 0, false);
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.PLAYER_DIED, () => {
        if (this.seq === "NONE") this.startPlayer();
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.WEAVER_SEVERED, (p) => {
        this.severX = p.x;
        this.severY = p.y;
        this.hasSever = true;
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.ENCOUNTER_BEAT, (p) => {
        if (p.id === "KILL" && this.seq === "NONE") {
          const w = this.weaverPos(this.pos);
          this.startBoss(w ? this.pos.x : 0, w ? this.pos.y : 0, false);
        } else if (p.id === "DEFEAT_HIT" && this.seq === "NONE") {
          this.startPlayer();
        }
        if (this.seq === "NONE") return;
        this.beatDriven = true;
        this.runBeat(p.id);
      })
    );
    this.tracker.add(b.subscribe(GameEvent.GAME_RESET, () => this.reset()));
    this.tracker.add(b.subscribe(GameEvent.QUIT_TO_TITLE_REQUESTED, () => this.reset()));
  }

  private now(): number {
    return this.context.runtime.clock.realTime;
  }

  private weaverPos(out: { x: number; y: number }): boolean {
    const t = this.context.stores.get<TransformComponent>("transform").get(this.context.refs.weaver);
    if (!t) return false;
    out.x = t.x;
    out.y = t.y;
    return true;
  }

  private playerPos(out: { x: number; y: number }): boolean {
    const t = this.context.stores.get<TransformComponent>("transform").get(this.context.refs.player);
    if (!t) return false;
    out.x = t.x;
    out.y = t.y;
    return true;
  }

  // ---------------------------------------------------------------------------
  // Boss death (03 §6.4 beats; 05 §7.9 rows)
  // ---------------------------------------------------------------------------

  private startBoss(x: number, y: number, perfect: boolean): void {
    if (this.seq === "BOSS") return;
    this.seq = "BOSS";
    this.t0 = this.now();
    this.fired.clear();
    this.beatLog.length = 0;
    this.beatDriven = this.context.runtime.encounterReadout.state !== "TITLE";
    this.killX = x;
    this.killY = y;
    this.killPerfect = perfect;
    const a = this.context.runtime.attackReadout;
    this.killDirX = a.dirX;
    this.killDirY = a.dirY;
    if (this.killDirX * this.killDirX + this.killDirY * this.killDirY < 1e-6 && this.playerPos(this.pos)) {
      this.killDirX = x - this.pos.x;
      this.killDirY = y - this.pos.y;
    }
    this.hasSever = false;
    this.pushReleased = false;
    // The killing contact itself always plays at once.
    this.runBeat("KILL");
  }

  private runBeat(id: EncounterBeatId): void {
    if (this.fired.has(id)) return;
    if (this.seq === "BOSS" && BOSS_BEATS.indexOf(id) < 0) return;
    if (this.seq === "PLAYER" && PLAYER_BEATS.indexOf(id) < 0) return;
    this.fired.add(id);
    if (import.meta.env.DEV) this.beatLog.push({ beat: id, t: Math.round((this.now() - this.t0) * 1000) / 1000 });
    const rm = this.context.runtime.settings.reducedMotionEffective;
    const services = this.context.services;
    const cfg = DEATH_PRESENTATION.BOSS;

    switch (id) {
      // ---- boss ----
      case "KILL":
        this.feedback.fire("BOSS_KILL", this.killX, this.killY, this.killDirX, this.killDirY, { reason: "KILL" });
        if (this.killPerfect) this.rings.spawn("PERFECT_STAR", this.killX, this.killY, 0, 1, TIME.PREADVANCE);
        break;
      case "CONVULSE": {
        const k = TIME.SLOWMO.KILL;
        services.hitStop.slowMo("KILL", k.scale, k.hold, k.rampOut);
        if (!rm && this.weaverPos(this.pos)) {
          const P = CAMERA_FEEL.KILL_PUSH;
          this.camera.push(this.pos.x, P.Z_TO, P.FOV_PCT, P.IN);
        }
        this.ichorLeft = cfg.CONVULSE_ICHOR_COUNT;
        this.ichorAcc = 0;
        break;
      }
      case "LEGS_FAIL":
        this.legsLeft = LEG_COUNT;
        this.legTimer = 0;
        this.legSpacing = this.beatDriven ? 0.15 : 0.08;
        break;
      case "FALL":
        this.releasePush();
        break;
      case "SEVERED":
        services.hitStop.request(0.12, "SEVER");
        this.shake.clear();
        if (this.hasSever) this.strands.emit("TETHER_SEVER", this.severX, this.severY, 0, 0, -1, 6);
        break;
      case "IMPACT_BELOW":
        this.impact();
        if (!this.beatDriven) this.runBeat("VICTORY_BURST");
        break;
      case "VICTORY_BURST": {
        let bx = this.killX;
        let by = this.killY;
        if (this.beatDriven && this.hasSever) {
          bx = this.severX;
          by = this.severY;
        }
        const n = 48;
        if (rm) this.strands.emitStatic("VICTORY_BURST", bx, by, 0, n, 4.5);
        else this.strands.emit("VICTORY_BURST", bx, by, 0, 0, 0, n);
        break;
      }
      // ---- player ("Wrapped", TD5) ----
      case "DEFEAT_HIT": {
        let dx = 0;
        let dy = 0;
        const hasP = this.playerPos(this.pos);
        const px = this.pos.x;
        const py = this.pos.y;
        if (hasP && this.weaverPos(this.pos)) {
          dx = px - this.pos.x;
          dy = py - this.pos.y;
        }
        if (hasP) this.feedback.fire("PLAYER_DEATH", px, py, dx, dy, { reason: "PLAYER_HURT" });
        break;
      }
      case "DEFEAT_SLOWMO": {
        const d = TIME.SLOWMO.DEATH;
        services.hitStop.slowMo("DEATH", d.scale, d.hold, d.rampOut);
        const P = DEATH_PRESENTATION.PLAYER;
        services.postFx.desaturate(P.DESAT.amount, P.DESAT.dur);
        if (!rm && this.playerPos(this.pos)) {
          this.camera.push(this.pos.x, CAMERA_FRAME.Z, CAMERA_FEEL.DEATH_PUSH.FOV_PCT, CAMERA_FEEL.DEATH_PUSH.IN);
        }
        break;
      }
      case "DEFEAT_GATHER":
        if (!rm) {
          const cam = this.context.runtime.cameraReadout;
          const top = cam.y + Math.max(8, cam.visibleHalfHeight);
          this.particles.emit("ASH_FALL", cam.x, top, -1, 0, -1, DEATH_PRESENTATION.PLAYER.ASH_COUNT);
          this.ashLoop = true;
        }
        break;
      default:
        break;
    }
  }

  /** The shatter row (05 t = 1.25) at 03's IMPACT_BELOW beat (TD4). */
  private impact(): void {
    const cfg = DEATH_PRESENTATION.BOSS;
    const services = this.context.services;
    const settings = this.context.runtime.settings;
    let x = this.killX;
    let y = this.killY;
    const w = this.weaverPos(this.pos);
    if (w) {
      x = this.pos.x;
      y = this.pos.y;
    }
    let mode: "BURST" | "ARC_UP" = "BURST";
    if (this.beatDriven) {
      // The body fell past the cocoon: shards arc up from the bottom edge.
      const cam = this.context.runtime.cameraReadout;
      y = cam.y - Math.max(8, cam.visibleHalfHeight) - 1;
      mode = "ARC_UP";
    }
    this.shatter.showWeaver(false);
    this.shatter.shatter(x, y, mode);
    this.particles.emit("ICHOR_BURST", x, y, 0, 0, 1, cfg.ICHOR);
    this.ringQueue = 3;
    this.ringTimer = 0;
    this.ringX = x;
    this.ringY = y;
    this.decals.place("KILL_SCAR", x, mode === "ARC_UP" ? y + 6 : y);

    // Counted flash #2 (1.25 s after #1: allowed by the limiter).
    const fl = cfg.FX_LIGHT;
    const g = services.flash.request("FX_LIGHT", 0.1, fl.intensity);
    if (g !== "DENIED") {
      const I = g === "DOWNGRADED" ? FLASH_LIMITER.DOWNGRADE_FX_INTENSITY : fl.intensity;
      services.fxLight.flash(fl.token, I, Math.min(fl.range, PHOTOSENSITIVITY.FX_LIGHT_MAX_RANGE), fl.dur, x, y);
    }
    if (!settings.reducedMotionEffective && !settings.reduceFlashing) services.postFx.chromatic(cfg.CA.amount, cfg.CA.dur);
    const s = cfg.SHATTER_SHAKE;
    this.shake.addVoice(s.add, s.dur, 0, 0, s.hz, true);
    this.haptics.play("BOSS_SHATTER", 5);
  }

  private releasePush(): void {
    if (this.pushReleased) return;
    this.pushReleased = true;
    this.camera.release(CAMERA_FEEL.KILL_PUSH.OUT);
  }

  // ---------------------------------------------------------------------------
  // Player death
  // ---------------------------------------------------------------------------

  private startPlayer(): void {
    this.seq = "PLAYER";
    this.t0 = this.now();
    this.fired.clear();
    this.beatLog.length = 0;
    this.beatDriven = this.context.runtime.encounterReadout.state !== "TITLE";
    this.runBeat("DEFEAT_HIT");
  }

  // ---------------------------------------------------------------------------
  // Tick
  // ---------------------------------------------------------------------------

  public update(realDt: number): void {
    if (this.seq === "NONE") return;
    const t = this.now() - this.t0;
    const simDt = this.context.runtime.clock.simDt;

    // Self-timed fallback (no EncounterFlow).
    if (!this.beatDriven) {
      const at = this.seq === "BOSS" ? DEATH_PRESENTATION.BOSS.FALLBACK_AT : DEATH_PRESENTATION.PLAYER.FALLBACK_AT;
      const beats = this.seq === "BOSS" ? BOSS_BEATS : PLAYER_BEATS;
      for (let i = 0; i < beats.length; i++) {
        const id = beats[i];
        const when = at[id];
        if (when !== undefined && t >= when && !this.fired.has(id)) this.runBeat(id);
      }
      if (this.seq === "BOSS" && t >= KILL_RETURN_AT) this.releasePush();
    }

    // Ichor dribbling from the cracks (05 t = 0.25 row), sim time.
    if (this.ichorLeft > 0 && simDt > 0 && this.weaverPos(this.pos)) {
      this.ichorAcc += DEATH_PRESENTATION.BOSS.CONVULSE_ICHOR_RATE * simDt;
      while (this.ichorAcc >= 1 && this.ichorLeft > 0) {
        this.ichorAcc -= 1;
        this.ichorLeft--;
        this.particles.emit("ICHOR_BURST", this.pos.x, this.pos.y - 1.5, 0, 0, -1, 1);
      }
    }

    // Legs let go one at a time: a dust puff per leg.
    if (this.legsLeft > 0) {
      this.legTimer -= realDt;
      if (this.legTimer <= 0 && this.weaverPos(this.pos)) {
        this.legTimer += this.legSpacing;
        const i = LEG_COUNT - this.legsLeft;
        const side = i % 2 === 0 ? -1 : 1;
        const reach = 3.2 + (i >> 1) * 0.6;
        this.particles.emit("LANDING_DUST", this.pos.x + side * reach, this.pos.y + 2.2, 0, 0, 1, 3);
        this.legsLeft--;
      }
    }

    // Kill rings, 0.12 s apart (05 §7.3).
    if (this.ringQueue > 0) {
      this.ringTimer -= realDt;
      if (this.ringTimer <= 0) {
        const n = 3 - this.ringQueue;
        this.rings.spawn(n === 0 ? "KILL_RING_1" : n === 1 ? "KILL_RING_2" : "KILL_RING_3", this.ringX, this.ringY);
        this.ringQueue--;
        this.ringTimer += DEATH_PRESENTATION.BOSS.RING_SPACING;
      }
    }

    // Defeat ash loop (30 alive ≈ 5/s at 6 s life).
    if (this.ashLoop && simDt > 0) {
      this.ashAcc += PARTICLES.RATES.ASH_LOOP * simDt;
      if (this.ashAcc >= 1) {
        const n = Math.floor(this.ashAcc);
        this.ashAcc -= n;
        const cam = this.context.runtime.cameraReadout;
        this.particles.emit("ASH_FALL", cam.x, cam.y + Math.max(8, cam.visibleHalfHeight), -1, 0, -1, n);
      }
    }
  }

  public get sequence(): Seq {
    return this.seq;
  }

  private reset(): void {
    this.seq = "NONE";
    this.fired.clear();
    this.ichorLeft = 0;
    this.legsLeft = 0;
    this.ringQueue = 0;
    this.ashLoop = false;
    this.ashAcc = 0;
    this.hasSever = false;
    this.pushReleased = false;
  }

  public dispose(): void {
    this.tracker.clear();
  }
}
