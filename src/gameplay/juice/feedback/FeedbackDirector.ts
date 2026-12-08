import type { ISystem } from "../../../contracts/ISystem";
import { SystemPhase } from "../../../contracts/SystemPhase";
import { TelegraphKind, WeaverVisualState } from "../../../contracts/Readouts";
import type { SystemContext } from "../../../core/engine/SystemContext";
import { GameEvent } from "../../../core/events/GameEvents";
import type { HitStopReason } from "../../../core/engine/SimClock";
import type {
  ActorCosmeticComponent,
  HealthComponent,
  KinematicVelocityComponent,
  TransformComponent
} from "../../../core/ecs/Components";
import type { PaletteToken } from "../../../core/engine/Palette";
import { CAMERA_FEEL, FLASH_LIMITER, PHOTOSENSITIVITY, TIME } from "../../../core/config/time";
import { FEEDBACK_PRESETS, PARTICLES, type FeedbackPreset, type FeedbackPresetId } from "../../../core/config/feedback";
import { SubscriptionTracker } from "../../../core/utils/EngineUtils";
import { getQualityTier } from "../../../visual/scene/QualityTier";
import type { SoftParticleSystem } from "../../../visual/vfx/SoftParticleSystem";
import type { RingFxSystem } from "../../../visual/vfx/RingFxSystem";
import type { StrandDebrisSystem } from "../../../visual/vfx/StrandDebrisSystem";
import type { DecalSystem } from "../../../visual/vfx/DecalSystem";
import type { ShakeChannel } from "./ShakeChannel";
import type { Haptics } from "./Haptics";
import { freezeOf, validateFeedbackPresets, type PresetViolation } from "./FeedbackPresets";

/** Options for one preset firing. */
export interface FireOpts {
  /** Wall side for WALL decals (−1 / +1). */
  wallSign?: number;
  /** Particle / strand intensity multiplier. */
  intensity?: number;
  /** Skip the haptic (the caller plays a conditional one). */
  noHaptic?: boolean;
  /** Override the hit-stop reason. */
  reason?: HitStopReason;
}

interface LegacyShake {
  amplitude: number;
  duration: number;
  dirX: number;
  dirY: number;
}

const LEGACY_SHAKE_CAP = 8;
/** Seconds the boss rim / CA last when a preset gives no duration. */
const CA_TAIL = 0.2;
/** 05 §2.2: the shockwave blast rumbles only if the player is within this range. */
const SHOCK_HAPTIC_RANGE = 12;
/** Wall slide speed that starts the fibre stream (u/s down). */
const WALL_SLIDE_SPEED = 6;

/**
 * FeedbackDirector (05 §3): gameplay says what happened; this decides how it
 * lands. One preset per matrix row (FEEDBACK_PRESETS) drives every channel:
 * hit-stop and slow-mo (HitStopDirector, TD7: the only event-driven freezes),
 * trauma voices / floors / FOV / roll (ShakeChannel), flashes through the
 * FlashLimiter (rims on ActorCosmeticComponent, fx light, vignette, impact
 * frame, CA, desaturation via services.postFx / fxLight), soft particles,
 * rings, strands, decals and haptics. Audio is WP5's (same events).
 *
 * Real time. Zero allocation per frame: positions and directions go through
 * preallocated scratch; queues are fixed-size.
 *
 * Merge window: until WP1 publishes the attack events, the legacy events
 * (WEAVER_DAMAGED, PLAYER_WALL_HIT, LAUNCHING, the legacy shake event, …)
 * are mapped to the same presets so the game never loses its feel. The
 * first modern attack event switches the legacy mapping off for good.
 */
export class FeedbackDirector implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly timeDomain = "real" as const;

  private readonly tracker = new SubscriptionTracker();
  private readonly pos = { x: 0, y: 0 };
  private readonly pos2 = { x: 0, y: 0 };
  private readonly lowTier = getQualityTier().name === "low";

  // Merge-window state.
  private modernSeen = false;
  private legacyWeaverHit = false;
  private legacyWeaverHitCrit = false;
  private modernResolvedThisTick = false;
  private presetShakeThisTick = false;
  private readonly legacyShakes: LegacyShake[] = [];
  private legacyShakeCount = 0;

  // Impact frame (held for the freeze).
  private impactFrameOn = false;

  // Floors with ramps (05 §5.4).
  private lungeFloorId = -1;
  private lungeFloorStart = 0;
  private lungeFloorDur = 1;
  private shockFloorId = -1;
  private shockFloorStart = 0;
  private shockFloorDur = 1;
  private strainedFloor = false;

  // Lunge whiff tracking.
  private lungeActive = false;
  private lungeHitPlayer = false;

  // Continuous emitters (sim-time accumulators).
  private flecksAcc = 0;
  private fibreAcc = 0;

  // Retrigger guards (real time).
  private lastGlance = -1e9;
  private lastSplat = -1e9;
  private lastStruggle = -1e9;
  private lastHeal = -1e9;
  private lastSpawnTick = -1e9;
  private lastLanding = -1e9;

  private lastPlayerHp = -1;
  private lastCrack = 0;
  private wasPerfectOpen = false;

  /** Dev log of fired presets (feeldebug). */
  public readonly recent: string[] = [];
  /** validateFeedbackPresets() result at boot (dev) / on demand. */
  public violations: PresetViolation[] = [];

  constructor(
    private readonly context: SystemContext,
    private readonly shake: ShakeChannel,
    private readonly particles: SoftParticleSystem,
    private readonly rings: RingFxSystem,
    private readonly strands: StrandDebrisSystem,
    private readonly decals: DecalSystem,
    private readonly haptics: Haptics
  ) {
    for (let i = 0; i < LEGACY_SHAKE_CAP; i++) this.legacyShakes.push({ amplitude: 0, duration: 0, dirX: 0, dirY: 0 });
  }

  public init(): void {
    if (import.meta.env.DEV) {
      this.violations = validateFeedbackPresets();
      for (const v of this.violations) console.error(`[FeedbackDirector] ${v.rule} ${v.id}: ${v.message}`);
    }
    this.subscribeAttack();
    this.subscribeHarm();
    this.subscribeWeaver();
    this.subscribeWorld();
    this.subscribeLegacy();
    this.tracker.add(
      this.context.broker.subscribe(GameEvent.HITSTOP_ENDED, () => {
        if (this.impactFrameOn) {
          this.impactFrameOn = false;
          this.context.services.postFx.impactFrame(false);
        }
      })
    );
    this.tracker.add(this.context.broker.subscribe(GameEvent.GAME_RESET, () => this.reset()));
  }

  // ---------------------------------------------------------------------------
  // Preset firing
  // ---------------------------------------------------------------------------

  /**
   * Fire a preset at (x, y). (dirX, dirY) is the event direction (strike
   * direction, knock direction, away-from-wall…); presets pick EVENT /
   * NEG_EVENT / NONE per channel.
   */
  public fire(id: FeedbackPresetId, x: number, y: number, dirX: number, dirY: number, opts?: FireOpts): void {
    const p: FeedbackPreset = FEEDBACK_PRESETS[id];
    const services = this.context.services;
    const settings = this.context.runtime.settings;
    const rm = settings.reducedMotionEffective;

    const fz = freezeOf(p);
    if (fz > 0) services.hitStop.request(fz, opts?.reason ?? this.reasonOf(id));
    const pre = fz > 0 ? TIME.PREADVANCE : 0;

    if (p.shake) {
      const d = p.shake.dir ?? "NONE";
      const sx = d === "EVENT" ? dirX : d === "NEG_EVENT" ? -dirX : 0;
      const sy = d === "EVENT" ? dirY : d === "NEG_EVENT" ? -dirY : 0;
      this.shake.addVoice(p.shake.add, p.shake.dur ?? 0, sx, sy, p.shake.hz ?? 20, p.tier === 5);
      this.presetShakeThisTick = true;
    }
    if (p.fov) this.shake.fovPunch(p.fov.pct, p.fov.inS, p.fov.outS);
    if (p.roll) this.shake.rollKick(p.roll);
    if (p.slowMo) {
      services.hitStop.slowMo(p.slowMo.id, p.slowMo.scale, p.slowMo.holdReal, p.slowMo.rampOutReal, p.slowMo.cooldownReal ?? 0);
    }

    // Flashes (05 §6): every counted request through the limiter.
    let flashOk = false;
    if (p.flash) flashOk = this.flash(p.flash.kind, p.flash.token, p.flash.intensity, p.flash.dur, p.flash.range ?? 0, p.flash.target, x, y);
    if (p.rim) this.flash("RIM", p.rim.token, p.rim.intensity, p.rim.dur, 0, p.rim.target, x, y);
    if (p.vignette) {
      const g = services.flash.request("VIGNETTE", 1, p.vignette.add);
      if (g === "GRANTED" || g === "MERGED") services.postFx.pulseVignette(p.vignette.add, p.vignette.dur);
    }
    if (p.exposure) {
      const g = services.flash.request("EXPOSURE", 1, Math.abs(p.exposure.delta));
      if (g === "GRANTED" || g === "MERGED") {
        const d = Math.max(-PHOTOSENSITIVITY.EXPOSURE_KICK_MAX, Math.min(PHOTOSENSITIVITY.EXPOSURE_KICK_MAX, p.exposure.delta));
        services.postFx.exposureKick(d, p.exposure.dur);
      }
    }
    if (p.impactFrame && fz > 0 && !settings.reduceFlashing && !this.lowTier) {
      const g = services.flash.request("IMPACT_FRAME", 1, 1);
      if ((g === "GRANTED" || g === "MERGED") && (flashOk || !p.flash)) {
        services.postFx.impactFrame(true);
        this.impactFrameOn = true;
      }
    }
    if (p.ca && !rm && !settings.reduceFlashing) {
      services.postFx.chromatic(Math.min(PHOTOSENSITIVITY.CA_MAX, p.ca), fz + CA_TAIL);
    }
    if (p.desat) services.postFx.desaturate(p.desat.amount, p.desat.dur);

    // Shapes.
    const intensity = opts?.intensity ?? 1;
    if (p.particles) {
      for (let i = 0; i < p.particles.length; i++) {
        const e = p.particles[i];
        this.particles.emit(e.recipe, x, y, 0, dirX, dirY, e.count, intensity, pre);
      }
    }
    if (p.ring) this.rings.spawn(p.ring, x, y, 0, 1, pre);
    if (p.rings) for (let i = 0; i < p.rings.length; i++) this.rings.spawn(p.rings[i], x, y, i * 0.04, 1, pre);
    if (p.strands) this.strands.emit(p.strands.recipe, x, y, 0, dirX, dirY, p.strands.count, pre);
    if (p.decal) this.decals.place(p.decal, x, y, opts?.wallSign ?? 0);
    if (p.haptic && !opts?.noHaptic) this.haptics.play(p.haptic, p.tier);

    if (import.meta.env.DEV) {
      this.recent.push(id);
      if (this.recent.length > 8) this.recent.shift();
    }
  }

  private reasonOf(id: FeedbackPresetId): HitStopReason {
    switch (id) {
      case "GRIP":
        return "GRIP";
      case "LOOSE_READY":
      case "LOOSE_PERFECT":
        return "LOOSE";
      case "HIT_CRIT":
      case "HIT_CRIT_PERFECT":
        return "HIT_CRIT";
      case "FRAY":
        return "FRAY";
      case "PHASE_CHANGE":
        return "PHASE";
      case "BOSS_KILL":
        return "KILL";
      case "HURT_THORN":
      case "HURT_SPIKE":
      case "HURT_HEAVY":
      case "PLAYER_DEATH":
        return "PLAYER_HURT";
      default:
        return "HIT_BODY";
    }
  }

  /** Flash through the limiter; returns true when the full-strength flash was granted or merged. */
  private flash(
    kind: "FX_LIGHT" | "RIM" | "VIGNETTE",
    token: PaletteToken,
    intensity: number,
    dur: number,
    range: number,
    target: "PLAYER" | "WEAVER" | undefined,
    x: number,
    y: number
  ): boolean {
    const services = this.context.services;
    if (kind === "RIM") {
      const isWeaver = target === "WEAVER";
      const area = isWeaver ? 0.15 : 0.02;
      const g = services.flash.request("RIM", area, intensity);
      if (g === "DENIED") return false;
      const I = g === "DOWNGRADED" ? Math.min(intensity, FLASH_LIMITER.DOWNGRADE_RIM) : intensity;
      const cos = this.context.stores
        .get<ActorCosmeticComponent>("cosmetic")
        .get(isWeaver ? this.context.refs.weaver : this.context.refs.player);
      if (cos) {
        // Highest rim of the tick wins; timers decay on SIM time (holds through the freeze).
        if (!(cos.rimFlashTimer && cos.rimFlashTimer > 0) || (cos.rimFlashIntensity ?? 0) <= I) {
          cos.rimFlashToken = token;
          cos.rimFlashIntensity = I;
          cos.rimFlashTimer = dur;
        }
      }
      return g !== "DOWNGRADED";
    }
    if (kind === "FX_LIGHT") {
      const g = services.flash.request("FX_LIGHT", 0.1, intensity);
      if (g === "DENIED") return false;
      const I = g === "DOWNGRADED" ? Math.min(intensity, FLASH_LIMITER.DOWNGRADE_FX_INTENSITY) : intensity;
      const r = Math.min(range > 0 ? range : PHOTOSENSITIVITY.FX_LIGHT_MAX_RANGE, PHOTOSENSITIVITY.FX_LIGHT_MAX_RANGE);
      let fx = x;
      let fy = y;
      if (target === "WEAVER" && this.weaverPos(this.pos2)) {
        fx = this.pos2.x;
        fy = this.pos2.y;
      }
      services.fxLight.flash(token, I, r, dur, fx, fy);
      return g !== "DOWNGRADED";
    }
    const g = services.flash.request("VIGNETTE", 1, intensity);
    if (g === "GRANTED" || g === "MERGED") {
      services.postFx.pulseVignette(intensity, dur);
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // Positions (scratch, no allocation)
  // ---------------------------------------------------------------------------

  private playerPos(out: { x: number; y: number }): boolean {
    const t = this.context.stores.get<TransformComponent>("transform").get(this.context.refs.player);
    if (!t) return false;
    out.x = t.x;
    out.y = t.y;
    return true;
  }

  private weaverPos(out: { x: number; y: number }): boolean {
    const t = this.context.stores.get<TransformComponent>("transform").get(this.context.refs.weaver);
    if (!t) return false;
    out.x = t.x;
    out.y = t.y;
    return true;
  }

  /** Fire a preset at the cocoon (debug hotkeys, cinematic helpers). */
  public fireAtPlayer(id: FeedbackPresetId, dirX = 0, dirY = 0): void {
    this.atPlayer(id, dirX, dirY);
  }

  private atPlayer(id: FeedbackPresetId, dirX = 0, dirY = 0, opts?: FireOpts): void {
    if (!this.playerPos(this.pos)) return;
    this.fire(id, this.pos.x, this.pos.y, dirX, dirY, opts);
  }

  private atWeaver(id: FeedbackPresetId, dirX = 0, dirY = 0, opts?: FireOpts): void {
    if (!this.weaverPos(this.pos)) return;
    this.fire(id, this.pos.x, this.pos.y, dirX, dirY, opts);
  }

  private now(): number {
    return this.context.runtime.clock.realTime;
  }

  // ---------------------------------------------------------------------------
  // Event map (05 §3.3)
  // ---------------------------------------------------------------------------

  private markModern(): void {
    this.modernSeen = true;
  }

  private subscribeAttack(): void {
    const b = this.context.broker;
    this.tracker.add(
      b.subscribe(GameEvent.ATTACK_GRIPPED, (p) => {
        this.markModern();
        this.fire("GRIP", p.x, p.y, -p.wallDir, 0, { wallSign: p.wallDir });
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.TENSION_STATE_CHANGED, (p) => {
        this.markModern();
        if (p.state === "READY" && p.prev !== "READY") this.atPlayer("READY");
        if (p.state === "STRAINED" && p.prev !== "STRAINED") {
          this.atPlayer("STRAINED_ENTER");
          const f = FEEDBACK_PRESETS.STRAINED_ENTER.floor;
          this.shake.setFloor("STRAINED", f.from, f.hz);
          this.strainedFloor = true;
          this.lastCrack = 0;
        }
        if (p.state !== "STRAINED" && this.strainedFloor) {
          this.shake.clearFloor("STRAINED");
          this.strainedFloor = false;
        }
        if (p.state === "STRAINED" && p.crack > this.lastCrack) {
          this.lastCrack = p.crack;
          this.atPlayer("STRAIN_CRACK");
        }
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.ATTACK_LOOSED, (p) => {
        this.markModern();
        const id: FeedbackPresetId = p.from === "STRAINED" ? "LOOSE_STRAINED" : p.perfect ? "LOOSE_PERFECT" : "LOOSE_READY";
        this.fire(id, p.x, p.y, p.dirX, p.dirY);
        this.strikeFlight(p.x, p.y, p.dirX, p.dirY);
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.ATTACK_RESOLVED, (p) => {
        this.markModern();
        this.modernResolvedThisTick = true;
        if (p.outcome === "MISS" || p.killing) return; // MISS: PLAYER_WHIFFED; kill: CinematicDirector
        const a = this.context.runtime.attackReadout;
        let dx = a.dirX;
        let dy = a.dirY;
        if (dx * dx + dy * dy < 1e-6) {
          dx = -p.nx;
          dy = -p.ny;
        }
        const id: FeedbackPresetId =
          p.outcome === "CRIT" ? (p.perfect ? "HIT_CRIT_PERFECT" : "HIT_CRIT") : p.perfect ? "HIT_BODY_PERFECT" : "HIT_BODY";
        this.fire(id, p.x, p.y, dx, dy);
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.WEB_SHREDDED, (p) => {
        this.fire(p.wasThorn ? "WEB_SHRED_THORN" : "WEB_SHRED", p.x, p.y, 0, 0);
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.CHAIN_CHANGED, (p) => {
        if (p.reason === "HIT") {
          this.atPlayer("CHAIN_UP");
        } else if (p.prev >= 1 && this.playerPos(this.pos)) {
          // One unravelling strand per lost chain strand (05 §2.1).
          this.strands.emit("CHAIN_UNRAVEL", this.pos.x, this.pos.y, 0, 0, -1, Math.min(4, p.prev));
        }
      })
    );
    this.tracker.add(b.subscribe(GameEvent.PLAYER_WHIFFED, (p) => this.fire("MISS", p.x, p.y, p.vx, p.vy)));
    this.tracker.add(b.subscribe(GameEvent.WHIP_CAUGHT, (p) => this.fire("WHIP_CATCH", p.x, p.y, p.ropeDirX, p.ropeDirY)));
    this.tracker.add(
      b.subscribe(GameEvent.ATTACK_CANCELLED, (p) => {
        if (p.kind === "DROP") this.atPlayer("DROP");
        else if (p.kind === "HOP") {
          const a = this.context.runtime.attackReadout;
          this.atPlayer("HOP", -a.wallDir, 0.5);
        }
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.WEAVER_BOUNCED, (p) => {
        if (!p) return;
        const t = this.now();
        if (t - this.lastGlance < 0.5) return;
        this.lastGlance = t;
        this.fire("GLANCE", p.x, p.y, p.nx, p.ny);
      })
    );
    this.tracker.add(b.subscribe(GameEvent.TETHER_FRAYED, (p) => this.fire("FRAY", p.x, p.y, p.knockX, p.knockY)));
  }

  /** STRIKE flight extras (05 §2.1): roll kick along dir; speed lines on HIGH. */
  private strikeFlight(x: number, y: number, dirX: number, dirY: number): void {
    const s = dirX >= 0 ? 1 : -1;
    this.shake.rollKick(CAMERA_FEEL.STRIKE_ROLL_DEG * s);
    if (!this.lowTier && !this.context.runtime.settings.reducedMotionEffective) {
      this.particles.emit("SPEED_LINES", x, y, 0, dirX, dirY, 6);
    }
  }

  private subscribeHarm(): void {
    const b = this.context.broker;
    this.tracker.add(
      b.subscribe(GameEvent.PLAYER_DAMAGED, (p) => {
        // Damage gating (05 §3.4): only real damage gets harm feedback.
        if (p.blocked) {
          this.atPlayer("IFRAME_BLOCK", p.dirX ?? 0, p.dirY ?? 0);
          return;
        }
        if (!(p.amount > 0)) return;
        if (this.lungeActive && p.source === "LUNGE") this.lungeHitPlayer = true;
        const src = String(p.source);
        if (src === "TETHER_FRAY" || src === "TETHER_SNAP") return; // FRAY preset covers it
        let id: FeedbackPresetId = "HURT_THORN";
        if (src === "SPIKE" || src === "HAZARD" || src.indexOf("SPIKE") >= 0 || src.indexOf("BUG") >= 0) id = "HURT_SPIKE";
        else if (src === "LUNGE" || src === "SHOCKWAVE" || src === "DROP_LINE" || src === "GATHER" || src.indexOf("SHOCK") >= 0 || src.indexOf("STRIK") >= 0) {
          id = "HURT_HEAVY";
        }
        let dx = p.dirX ?? 0;
        let dy = p.dirY ?? 0;
        if (dx === 0 && dy === 0 && this.playerPos(this.pos) && this.weaverPos(this.pos2)) {
          dx = this.pos.x - this.pos2.x;
          dy = this.pos.y - this.pos2.y;
        }
        if (p.x !== undefined && p.y !== undefined) this.fire(id, p.x, p.y, dx, dy);
        else this.atPlayer(id, dx, dy);
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.PLAYER_HEALTH_CHANGED, (p) => {
        const prev = this.lastPlayerHp;
        this.lastPlayerHp = p.hp;
        if (p.hp === 1 && prev > 1) {
          this.atPlayer("LAST_THREAD");
          this.context.services.postFx.setLowHp(true);
        } else if (p.hp > 1 || p.hp <= 0) {
          this.context.services.postFx.setLowHp(false);
        }
      })
    );
    this.tracker.add(b.subscribe(GameEvent.PLAYER_WEBBED, (p) => this.fire("WEBBED", p.x, p.y, p.dirX, p.dirY)));
    this.tracker.add(
      b.subscribe(GameEvent.WEB_STRUGGLE, (p) => {
        const t = this.now();
        if (t - this.lastStruggle < 0.06) return;
        this.lastStruggle = t;
        this.atPlayer("STRUGGLE", p.nextDir, 0);
      })
    );
    this.tracker.add(b.subscribe(GameEvent.PLAYER_WEB_BROKEN, (p) => this.fire("WEB_BREAK", p.x, p.y, 0, 0)));
    this.tracker.add(
      b.subscribe(GameEvent.PLAYER_HEALED, () => {
        const t = this.now();
        if (t - this.lastHeal < 0.08) return;
        this.lastHeal = t;
        this.atPlayer("HEAL");
      })
    );
  }

  private subscribeWeaver(): void {
    const b = this.context.broker;
    this.tracker.add(
      b.subscribe(GameEvent.TELEGRAPH_STARTED, (p) => {
        const t = this.now();
        switch (p.kind) {
          case TelegraphKind.AIMED_SHOT:
          case TelegraphKind.FAN_SHOT:
            this.fire("SHOT_CHARGE", p.originX, p.originY, 0, 0);
            break;
          case TelegraphKind.LUNGE:
            this.fire("LUNGE_WINDUP", p.originX, p.originY, 0, 0);
            this.lungeFloorId = p.id;
            this.lungeFloorStart = t;
            this.lungeFloorDur = Math.max(0.1, p.duration);
            this.haptics.setFloor(0.05, 0);
            break;
          case TelegraphKind.SHOCKWAVE:
            this.fire("SHOCK_WINDUP", p.originX, p.originY, 0, 0);
            this.shockFloorId = p.id;
            this.shockFloorStart = t;
            this.shockFloorDur = Math.max(0.1, p.duration);
            break;
          case TelegraphKind.SPAWN_WARNING:
            if (t - this.lastSpawnTick >= 0.3) {
              this.lastSpawnTick = t;
              this.fire("SPAWN_WARNING", p.originX, p.originY, 0, 0);
            }
            break;
          default:
            break;
        }
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.TELEGRAPH_REVEALED, (p) => {
        if (p.variant === "THORNWEB") this.atWeaver("SHOT_REVEAL");
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.TELEGRAPH_RESOLVED, (p) => {
        if (p.id === this.lungeFloorId) this.clearLungeFloor();
        if (p.id === this.shockFloorId) this.clearShockFloor();
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.WEAVER_SHOOT, (p) => {
        // Modern shots carry a variant and fire at charge 100%. Legacy WEAVER_SHOOT is the
        // charge start (its muzzle burst arrives through the legacy particle adapter).
        if (p.variant === undefined) return;
        this.fire(p.variant === "GAUZE" ? "SHOT_FIRE_GAUZE" : "SHOT_FIRE", p.x, p.y, p.tx - p.x, p.ty - p.y);
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.WEAVER_VISUAL_STATE_CHANGED, (p) => {
        if (p.state !== WeaverVisualState.ACTIVE) return;
        if (p.kind === TelegraphKind.LUNGE) {
          this.clearLungeFloor();
          const w = this.context.runtime.weaverReadout;
          this.atWeaver("LUNGE_THRUST", w.vx, w.vy);
        } else if (p.kind === TelegraphKind.SHOCKWAVE) {
          this.clearShockFloor();
          const near = this.playerPos(this.pos) && this.weaverPos(this.pos2) &&
            Math.hypot(this.pos.x - this.pos2.x, this.pos.y - this.pos2.y) <= SHOCK_HAPTIC_RANGE;
          this.atWeaver("SHOCK_BLAST", 0, 0, { noHaptic: !near });
        }
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.WEAVER_VULN_CHANGED, (p) => {
        if (p.state === "FLINCH") this.atWeaver("FLINCH", 0, 1);
      })
    );
    this.tracker.add(b.subscribe(GameEvent.WEAVER_EXPOSED_STARTED, () => this.atWeaver("EXPOSED_START")));
    this.tracker.add(b.subscribe(GameEvent.WEAVER_EXPOSED_ENDED, () => this.atWeaver("EXPOSED_END")));
    this.tracker.add(
      b.subscribe(GameEvent.WEAVER_ATTACK_STARTED, (p) => {
        if (p.kind === "LUNGE" || p.kind === "LUNGE2" || p.kind === "COUNTER_LUNGE") {
          this.lungeActive = true;
          this.lungeHitPlayer = false;
        }
        if (p.kind === "WHIFF_PUNISH") this.atWeaver("PUNISH_CHARGE");
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.WEAVER_ATTACK_RESOLVED, (p) => {
        if (this.lungeActive) {
          if (p.outcome === "DONE" && !this.lungeHitPlayer) this.atWeaver("LUNGE_WHIFF");
          this.lungeActive = false;
        }
      })
    );
    this.tracker.add(b.subscribe(GameEvent.WEAVER_PHASE_CHANGED, () => this.atWeaver("PHASE_CHANGE")));
    this.tracker.add(b.subscribe(GameEvent.WEAVER_FOOTFALL, (p) => this.fire("FOOTFALL", p.x, p.y, 0, 0)));
  }

  private subscribeWorld(): void {
    const b = this.context.broker;
    this.tracker.add(
      b.subscribe(GameEvent.PROJECTILE_IMPACT, (p) => {
        if (!p.isWall) return;
        const t = this.now();
        if (t - this.lastSplat < 0.05) return;
        this.lastSplat = t;
        this.fire("WEB_SPLAT", p.x, p.y, p.x >= 0 ? -1 : 1, 0, { wallSign: p.x >= 0 ? 1 : -1 });
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.HEALTH_BUG_RUPTURED, (p) => {
        if (!this.playerPos(this.pos)) return;
        if (p && p.bySpikes) {
          // A hazard pop heals nothing: glass only, no HEAL plus.
          this.particles.emit("GLASS_SHARD", this.pos.x, this.pos.y, 0, 0, 0, 10);
          return;
        }
        this.fire("BUG_POP", this.pos.x, this.pos.y, 0, 0);
      })
    );
    this.tracker.add(b.subscribe(GameEvent.HAZARD_DISARMED, (p) => this.fire("CLIMBER_DISARM", p.x, p.y, 0, 1)));
    this.tracker.add(
      b.subscribe(GameEvent.HAZARD_PURGED, () => {
        const cam = this.context.runtime.cameraReadout;
        this.fire("PURGE", cam.x, cam.y, 0, 0);
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.LAMP_CHANGED, (p) => {
        if (!p.lit) this.fire("LAMP_DIE", p.x, p.y, 0, -1);
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.PLAYER_LANDED, (p) => {
        const t = this.now();
        if (t - this.lastLanding < 0.25) return;
        this.lastLanding = t;
        this.fire("LANDING", p.x, p.y, 0, 1);
      })
    );
  }

  private subscribeLegacy(): void {
    const b = this.context.broker;
    this.tracker.add(
      b.subscribe(GameEvent.CAMERA_SHAKE_TRIGGERED, (p) => {
        if (this.legacyShakeCount >= LEGACY_SHAKE_CAP) return;
        const s = this.legacyShakes[this.legacyShakeCount++];
        s.amplitude = p.amplitude;
        s.duration = p.duration;
        s.dirX = p.dirX ?? 0;
        s.dirY = p.dirY ?? 0;
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.PLAYER_WALL_HIT, (p) => {
        if (this.modernSeen) return;
        this.fire("GRIP", p.x, p.y, p.wallNormalX, 0, { wallSign: -p.wallNormalX });
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.PLAYER_STATE_CHANGE, (p) => {
        if (this.modernSeen || p.state !== "LAUNCHING") return;
        if (!this.playerPos(this.pos)) return;
        const v = this.context.stores.get<KinematicVelocityComponent>("velocity").get(this.context.refs.player);
        const dx = v ? v.x : 0;
        const dy = v ? v.y : 1;
        const power = p.launchPower ?? 0.5;
        const id: FeedbackPresetId = power >= 0.95 ? "LOOSE_PERFECT" : power < 0.35 ? "LOOSE_STRAINED" : "LOOSE_READY";
        this.fire(id, this.pos.x, this.pos.y, dx, dy);
        this.strikeFlight(this.pos.x, this.pos.y, dx, dy);
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.WEAVER_DAMAGED, (p) => {
        if (this.modernSeen || !(p.amount > 0)) return;
        this.legacyWeaverHit = true;
        if (p.zone === "SPINNERET") this.legacyWeaverHitCrit = true;
      })
    );
  }

  // ---------------------------------------------------------------------------
  // Per tick
  // ---------------------------------------------------------------------------

  public update(): void {
    const runtime = this.context.runtime;
    const simDt = runtime.clock.simDt;

    // Legacy boss hit (deferred so a same-tick ATTACK_RESOLVED wins).
    if (this.legacyWeaverHit) {
      const crit = this.legacyWeaverHitCrit;
      this.legacyWeaverHit = false;
      this.legacyWeaverHitCrit = false;
      if (!this.modernResolvedThisTick && !runtime.gameFinished && this.weaverPos(this.pos2)) {
        let dx = 0;
        let dy = 1;
        if (this.playerPos(this.pos)) {
          dx = this.pos2.x - this.pos.x;
          dy = this.pos2.y - this.pos.y;
        }
        const hp = this.context.stores.get<HealthComponent>("health").get(this.context.refs.weaver);
        if (!hp || hp.current > 0) this.fire(crit ? "HIT_CRIT" : "HIT_BODY", this.pos2.x, this.pos2.y, dx, dy);
      }
    }
    this.modernResolvedThisTick = false;

    // Legacy shakes: a preset that shook this tick owns the frame (no doubling).
    if (this.legacyShakeCount > 0) {
      if (!this.presetShakeThisTick) {
        for (let i = 0; i < this.legacyShakeCount; i++) {
          const s = this.legacyShakes[i];
          const add = Math.min(0.6, Math.sqrt(Math.max(0, s.amplitude)) * 0.55);
          this.shake.addVoice(add, Math.max(0.12, Math.min(0.8, s.duration)), s.dirX, s.dirY, 20, false);
        }
      }
      this.legacyShakeCount = 0;
    }
    this.presetShakeThisTick = false;

    // Rim timers decay on sim time (they hold through the freeze; 05 §4.3).
    this.decayRim(this.context.refs.player, simDt);
    this.decayRim(this.context.refs.weaver, simDt);

    // Floors with ramps (05 §5.4).
    const t = this.now();
    if (this.lungeFloorId >= 0) {
      const f = FEEDBACK_PRESETS.LUNGE_WINDUP.floor;
      const k = Math.min(1, (t - this.lungeFloorStart) / this.lungeFloorDur);
      this.shake.setFloor("LUNGE_PREP", f.from + (f.to - f.from) * k, f.hz);
      if (k >= 1.25) this.clearLungeFloor();
    }
    if (this.shockFloorId >= 0) {
      const f = FEEDBACK_PRESETS.SHOCK_WINDUP.floor;
      const k = Math.min(1, (t - this.shockFloorStart) / this.shockFloorDur);
      this.shake.setFloor("SHOCK_TELEGRAPH", f.from + (f.to - f.from) * k, f.hz);
      if ((t - this.shockFloorStart) / this.shockFloorDur >= 1.25) this.clearShockFloor();
    }

    // Continuous emitters (sim time, so they freeze with the world).
    const a = runtime.attackReadout;
    if (simDt > 0 && this.playerPos(this.pos)) {
      if (a.phase === "STRAINED") {
        const r = PARTICLES.RATES.FRAY_FLECKS;
        this.flecksAcc += (r[0] + (r[1] - r[0]) * a.strain01) * simDt;
        while (this.flecksAcc >= 1) {
          this.flecksAcc -= 1;
          this.particles.emit("FRAY_FLECKS", this.pos.x, this.pos.y, 0, 0, 0, 1);
        }
      } else {
        this.flecksAcc = 0;
      }
      const v = this.context.stores.get<KinematicVelocityComponent>("velocity").get(this.context.refs.player);
      if (a.wallDir !== 0 && v && v.y < -WALL_SLIDE_SPEED) {
        this.fibreAcc += PARTICLES.RATES.WALL_FIBRE * simDt;
        while (this.fibreAcc >= 1) {
          this.fibreAcc -= 1;
          this.particles.emit("WALL_FIBRE", this.pos.x + a.wallDir * 0.35, this.pos.y, 0, 0, 1, 1);
        }
      } else {
        this.fibreAcc = 0;
      }
    }

    // Perfect window close (05 §2.1 row; the ✦ itself is WP7's).
    if (this.wasPerfectOpen && !a.perfectOpen && a.phase === "READY") this.atPlayer("PERFECT_CLOSE");
    this.wasPerfectOpen = a.perfectOpen;
  }

  private decayRim(id: number, simDt: number): void {
    const cos = this.context.stores.get<ActorCosmeticComponent>("cosmetic").get(id);
    if (!cos || !(cos.rimFlashTimer && cos.rimFlashTimer > 0)) return;
    cos.rimFlashTimer = Math.max(0, cos.rimFlashTimer - simDt);
  }

  private clearLungeFloor(): void {
    if (this.lungeFloorId < 0) return;
    this.lungeFloorId = -1;
    this.shake.clearFloor("LUNGE_PREP");
    this.haptics.clearFloor();
  }

  private clearShockFloor(): void {
    if (this.shockFloorId < 0) return;
    this.shockFloorId = -1;
    this.shake.clearFloor("SHOCK_TELEGRAPH");
  }

  private reset(): void {
    this.clearLungeFloor();
    this.clearShockFloor();
    if (this.strainedFloor) {
      this.shake.clearFloor("STRAINED");
      this.strainedFloor = false;
    }
    if (this.impactFrameOn) {
      this.impactFrameOn = false;
      this.context.services.postFx.impactFrame(false);
    }
    this.context.services.postFx.setLowHp(false);
    this.legacyShakeCount = 0;
    this.legacyWeaverHit = false;
    this.lungeActive = false;
    this.lastPlayerHp = -1;
    this.flecksAcc = 0;
    this.fibreAcc = 0;
  }

  public dispose(): void {
    this.tracker.clear();
  }
}
