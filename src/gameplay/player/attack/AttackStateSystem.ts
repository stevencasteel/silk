/**
 * The player attack state machine: Draw, Loose, Strike (01 §3–6).
 *
 *   FREE ─grip─► DRAW ─charge─► READY ─READY_SAFE─► STRAINED ─STRAIN_TIME─► FRAY
 *                 │ release       │ release            │ release
 *                 ▼               ▼                    ▼
 *               DROP            LOOSE (+perfect) ───► STRIKE ─► HIT ─► REBOUND ─► FREE
 *                                                       └─────► MISS ─whip-catch─► TUMBLE ─► FREE
 *   opposite press while gripping ─► HOP          web shot ─► TRAPPED ─escape─► FREE
 *
 * The single writer of AttackStateComponent and `runtime.attackReadout`, and
 * the publisher of every player attack event (07 §4.4). Runs in the
 * Kinematics band before PlayerKinematics: it commits input (debounced,
 * timestamped releases), advances the draw clock and sets the launch
 * velocity; the movement states then execute the motion and call `tryGrip`
 * on wall contact, and AttackResolverSystem settles LOOSE/STRIKE into HIT or
 * MISS. All timers run on sim time (frozen by hit-stop and pause).
 *
 * Never requests a freeze (TD7: FeedbackDirector presets, FreezeStub until
 * then), never publishes camera shake or particles (05 §3.5): the semantic
 * events carry everything. Owner: WP1.
 */
import type { ISystem, IInitializable, IDisposable } from "../../../contracts/ISystem";
import { SystemPhase } from "../../../contracts/SystemPhase";
import type { SystemContext } from "../../../core/engine/SystemContext";
import { GameEvent } from "../../../core/events/GameEvents";
import type { CalloutId } from "../../../contracts/GameplayTypes";
import type { AttackPhase } from "../../../contracts/Readouts";
import { ATTACK, ATTACK_INPUT, ATTACK_MOTION } from "../../../core/config/attack";
import { WEAVER_ENCOUNTER } from "../../../core/config/encounter";
import { WEAVER_ATTACKS } from "../../../core/config/weaverAttacks";
import { ARENA_CONFIG, GAMEPLAY_TUNING, POST_PROCESSING_PRESETS } from "../../../core/engine/ArenaConfig";
import type {
  AttackStateComponent,
  HealthComponent,
  InvulnerabilityComponent,
  KinematicTargetComponent,
  KinematicVelocityComponent,
  TetherComponent,
  TransformComponent,
  TraversalStateComponent
} from "../../../core/ecs/Components";
import { getWeaverAbdomenTip } from "../../../core/utils/EngineUtils";
import type { HoldSet, FireMode } from "./HoldSet";
import type { ReleaseClock } from "./ReleaseClock";
import {
  chainEnabled,
  classifyHud,
  crackOf,
  drawTime,
  frayDamage,
  isGripping,
  isStrikeActive,
  leadOf,
  perfectWindow,
  powerVisualOf,
  predictImpact,
  readySafe,
  ringGlyphOf,
  spinneretRadius,
  tension01Of,
  type BossSnapshot,
  type ImpactPrediction,
  type Point2
} from "./AttackTuning";

/** Dev-only telemetry the ?attackdebug overlay reads (written only in DEV). */
export interface AttackDebugTelemetry {
  lastReleaseLagMs: number;
  lastReadyAgeAtRelease: number;
  transitions: Array<{ t: number; state: AttackPhase; prev: AttackPhase }>;
}

export class AttackStateSystem implements ISystem, IInitializable, IDisposable {
  readonly phase = SystemPhase.Kinematics;

  // ---- scratch (preallocated; zero allocation per tick) ----------------------
  private readonly boss: Required<BossSnapshot> = {
    x: 0, y: 0, vx: 0, vy: 0, spinneretX: 0, spinneretY: 0,
    prevX: 0, prevY: 0, prevSpinneretX: 0, prevSpinneretY: 0, bodyR: ATTACK.BODY_RADIUS, spinR: ATTACK.SPINNERET_RADIUS
  };
  private readonly prediction: ImpactPrediction = { predicted: "NONE", impactX: 0, impactY: 0, predictedMiss: 0 };
  private readonly pScratch: Point2 = { x: 0, y: 0 };
  private readonly aimScratch: Point2 = { x: 0, y: 0 };

  // ---- internal state -------------------------------------------------------
  private enteredTick = -1;
  private gripStamp = Number.NEGATIVE_INFINITY;
  private hopConsumed = Number.NEGATIVE_INFINITY;
  private dropConsumed = Number.NEGATIVE_INFINITY;
  private fireSeenThisGrip = false;
  private buttonHintShown = false;
  private contactWall: -1 | 0 | 1 = 0;
  private contactStamp = Number.NEGATIVE_INFINITY;
  private contactSpeed = 0;
  private pendingHurt = false;
  private inert = false;
  /** Severed the thread (03 §6.4): hanging on a wall, input off for the rest of the run. */
  private severed = false;
  private severElapsed = 0;
  private severAutoAfter: number = WEAVER_ENCOUNTER.DEATH.SEVER_AUTO_AFTER;
  private severArmed = false;
  private camYPrev = Number.NaN;
  private readonly unsubscribes: Array<() => void> = [];

  /** Camera vertical velocity estimate (u/s) for camera-relative wall motion. */
  public camVy = 0;
  /** Grips this run (TutorialSystem: CLIMB_TIP, BRACE_TIP). */
  public gripCount = 0;
  /** Set by TutorialSystem while First Thread runs (guaranteed first hit). */
  public firstThreadActive = false;
  public readonly debug: AttackDebugTelemetry = { lastReleaseLagMs: 0, lastReadyAgeAtRelease: 0, transitions: [] };

  constructor(
    private readonly context: SystemContext,
    public readonly holdSet: HoldSet,
    private readonly releaseClock: ReleaseClock
  ) {}

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  public init(): void {
    const b = this.context.broker;
    this.unsubscribes.push(
      b.subscribe(GameEvent.PLAYER_DAMAGED, (p) => {
        if (p.amount > 0 && !p.blocked && p.source !== "TETHER_FRAY") this.pendingHurt = true;
      }),
      b.subscribe(GameEvent.GAME_RESET, () => this.resetRun()),
      b.subscribe(GameEvent.WEAVER_GATHER_RESOLVED, ({ outcome }) => this.onGather(outcome)),
      b.subscribe(GameEvent.SEVER_PROMPT, ({ autoAfter }) => this.onSeverPrompt(autoAfter)),
      b.subscribe(GameEvent.ENCOUNTER_STATE_CHANGED, ({ state }) => {
        if (state === "DEFEAT" || state === "OUTRO" || state === "RESULTS") this.goInert();
      })
    );
  }

  public dispose(): void {
    for (const u of this.unsubscribes) u();
    this.unsubscribes.length = 0;
  }

  private resetRun(): void {
    this.enteredTick = -1;
    this.gripStamp = Number.NEGATIVE_INFINITY;
    this.hopConsumed = Number.NEGATIVE_INFINITY;
    this.dropConsumed = Number.NEGATIVE_INFINITY;
    this.contactWall = 0;
    this.pendingHurt = false;
    this.inert = false;
    this.severed = false;
    this.severElapsed = 0;
    this.severArmed = false;
    this.gripCount = 0;
    this.camYPrev = Number.NaN;
    this.camVy = 0;
    this.holdSet.gripActive = false;
    this.holdSet.gripWall = 0;
    const a = this.attack;
    if (a) this.writeReadout();
  }

  // ---------------------------------------------------------------------------
  // Accessors
  // ---------------------------------------------------------------------------

  public get attack(): AttackStateComponent | undefined {
    return this.context.stores.get<AttackStateComponent>("attackState").get(this.context.refs.player);
  }

  public get fireMode(): FireMode {
    return this.context.runtime.settings.fireMode;
  }

  /** Input ignored: intro before CONTROL, defeat, dead, severed. */
  public inputLocked(): boolean {
    if (this.inert) return true;
    const s = this.context.runtime.encounterReadout.state;
    return s === "INTRO" || s === "DEFEAT";
  }

  public get isSevered(): boolean {
    return this.severed;
  }

  /** Camera centre Y (world): the grip band and wall motion are camera-relative. */
  public cameraY(): number {
    const y = this.context.runtime.cameraReadout.y;
    return y !== 0 ? y : POST_PROCESSING_PRESETS.CAMERA.DEFAULT_TARGET.y;
  }

  // ---------------------------------------------------------------------------
  // Tick
  // ---------------------------------------------------------------------------

  public update(dt: number): void {
    const ctx = this.context;
    const pid = ctx.refs.player;
    const a = ctx.stores.get<AttackStateComponent>("attackState").get(pid);
    const trav = ctx.stores.get<TraversalStateComponent>("traversal").get(pid);
    const target = ctx.stores.get<KinematicTargetComponent>("target").get(pid);
    const vel = ctx.stores.get<KinematicVelocityComponent>("velocity").get(pid);
    const health = ctx.stores.get<HealthComponent>("health").get(pid);
    if (!a || !trav || !target || !vel || !health) return;

    const clock = ctx.runtime.clock;
    const now = performance.now();
    this.releaseClock.record(now, clock.simTime);
    this.updateCamera(dt);

    a.prevX = target.x;
    a.prevY = target.y;
    a.phaseTime += dt;
    if (a.clingLockTimer > 0) {
      a.clingLockTimer -= dt;
      if (a.clingLockTimer <= 0) {
        a.clingLockTimer = 0;
        a.clingLockWall = 0;
      }
    }
    if (a.chainTimer > 0) {
      a.chainTimer -= dt;
      if (a.chainTimer <= 0) {
        a.chainTimer = 0;
        this.setChain(a, 0, "EXPIRED");
      }
    }

    if (health.current <= 0 && !this.inert) this.goInert();

    this.reconcile(a, trav);
    if (this.pendingHurt) {
      this.pendingHurt = false;
      this.onHurt(a, trav);
    }
    if (a.severMode) this.updateSever(a, trav, target, vel, clock.realDt);

    switch (a.phase) {
      case "DRAW":
      case "READY":
      case "STRAINED":
        if (!a.severMode) this.updateGrip(a, trav, target, vel, dt, now, clock.frozen);
        break;
      case "LOOSE":
        if (clock.tick > this.enteredTick && dt > 0) this.setPhase(a, "STRIKE");
        break;
      case "HIT":
        if (clock.tick > this.enteredTick) {
          trav.state = "AIRBORNE";
          this.setPhase(a, "REBOUND");
        }
        break;
      case "REBOUND":
        if (a.phaseTime >= ATTACK.REBOUND_TIME) this.setPhase(a, "FREE");
        break;
      case "MISS":
        if (a.phaseTime >= ATTACK_MOTION.MISS_MAX_TIME) {
          trav.state = "AIRBORNE";
          this.setPhase(a, "TUMBLE");
        }
        break;
      case "TUMBLE":
        if (a.phaseTime >= ATTACK.TUMBLE_TIME) this.setPhase(a, "FREE");
        break;
      case "DROP":
        if (clock.tick > this.enteredTick) this.setPhase(a, "FREE");
        break;
      case "HOP":
        if (a.phaseTime >= ATTACK.HOP_TIME) this.setPhase(a, "FREE");
        break;
      case "FRAY":
        if (a.phaseTime >= ATTACK.FRAY_STAGGER) this.setPhase(a, "FREE");
        break;
      case "FREE":
        this.updateFreeGrace(a, trav, target, vel, now);
        break;
      default:
        break;
    }

    this.holdSet.gripActive = isGripping(a);
    this.holdSet.gripWall = this.holdSet.gripActive ? a.wallDir : 0;
    this.writePhaseFields(a);
  }

  private updateCamera(dt: number): void {
    const y = this.cameraY();
    if (dt > 0 && !Number.isNaN(this.camYPrev)) {
      const v = (y - this.camYPrev) / dt;
      const m = ATTACK_MOTION.CAMERA_VY_MAX;
      this.camVy = v > m ? m : v < -m ? -m : v;
    } else if (dt > 0) {
      this.camVy = 0;
    }
    if (dt > 0) this.camYPrev = y;
  }

  // ---------------------------------------------------------------------------
  // External writes to traversal state (perches, spikes, webs) → phases
  // ---------------------------------------------------------------------------

  private reconcile(a: AttackStateComponent, trav: TraversalStateComponent): void {
    if (trav.isWebTrapped) {
      if (a.phase !== "TRAPPED") {
        this.clearCharge(a);
        if (a.severMode) a.severMode = false;
        this.setPhase(a, "TRAPPED");
      }
      return;
    }
    if (a.phase === "TRAPPED") {
      const wall = trav.wallDir < 0 ? -1 : trav.wallDir > 0 ? 1 : 0;
      if (trav.state === "WALL_STICKING" && wall !== 0 && !this.inputLocked() && this.holdSet.towardHeld(wall)) {
        this.beginGrip(a, wall, 0, trav.stickyEntityId !== undefined && trav.stickyEntityId !== -1);
      } else {
        if (trav.state === "WALL_STICKING") this.detach(trav);
        this.setPhase(a, "FREE");
      }
      return;
    }
    const gripping = isGripping(a);
    if (gripping && trav.state !== "WALL_STICKING") {
      // Knocked off by a hazard (spikes, a perch dying): the draw is lost.
      this.clearCharge(a);
      this.setPhase(a, "FREE");
      return;
    }
    if (!gripping && trav.state === "WALL_STICKING" && !this.severed) {
      // Another system latched us onto a perch (HealthBugSystem): it is a grip.
      const wall = trav.wallDir < 0 ? -1 : 1;
      if (this.inputLocked()) {
        this.detach(trav);
      } else {
        this.beginGrip(a, wall, 0, trav.stickyEntityId !== undefined && trav.stickyEntityId !== -1);
      }
      return;
    }
    if ((a.phase === "LOOSE" || a.phase === "STRIKE") && trav.state !== "LAUNCHING") {
      this.setPhase(a, "FREE");
    }
  }

  /** Non-zero damage (01 §3): the chain resets; a draw is lost and the grip breaks. */
  private onHurt(a: AttackStateComponent, trav: TraversalStateComponent): void {
    this.setChain(a, 0, "HURT");
    if (isGripping(a)) {
      this.clearCharge(a);
      this.detach(trav);
      this.setPhase(a, "FREE");
    }
  }

  private goInert(): void {
    this.inert = true;
    const ctx = this.context;
    const a = this.attack;
    const trav = ctx.stores.get<TraversalStateComponent>("traversal").get(ctx.refs.player);
    if (!a || !trav) return;
    a.severMode = false;
    if (isGripping(a) || isStrikeActive(a)) {
      this.clearCharge(a);
      if (!this.severed && trav.state !== "AIRBORNE") this.detach(trav);
      this.setPhase(a, "FREE");
    }
  }

  // ---------------------------------------------------------------------------
  // Gripping: DRAW / READY / STRAINED
  // ---------------------------------------------------------------------------

  private updateGrip(
    a: AttackStateComponent,
    trav: TraversalStateComponent,
    target: KinematicTargetComponent,
    vel: KinematicVelocityComponent,
    dt: number,
    now: number,
    frozen: boolean
  ): void {
    const hs = this.holdSet;
    const wall: -1 | 1 = a.wallDir < 0 ? -1 : 1;
    const mode = this.fireMode;

    if (this.inputLocked()) return;

    // Blur / pause latch (01 D15): timers freeze; on resume re-hold within the grace or DROP.
    if (hs.blurState === "BLURRED") return;
    if (hs.blurState === "GRACE") {
      if (hs.physicallyHeld(wall, mode)) {
        hs.clearBlur();
      } else {
        if (now >= hs.graceUntil) {
          hs.clearBlur();
          this.drop(a, trav, vel, "BLUR");
        }
        return;
      }
    }
    if (frozen) {
      // Input is queued through a freeze and applied on the first tick after (01 §5.2).
      return;
    }

    // HOP: an opposite-direction press made after the grip (01 §5.2 A+D rule).
    const opp: -1 | 1 = wall < 0 ? 1 : -1;
    const oppPress = hs.towardPress(opp);
    if (oppPress > this.gripStamp && oppPress > this.hopConsumed) {
      this.hopConsumed = oppPress;
      this.hop(a, trav, vel, wall);
      return;
    }

    if (mode === "BUTTON") {
      this.updateButtonMode(a, trav, target, vel, dt, now, wall);
    } else {
      this.updateReleaseMode(a, trav, target, vel, dt, now, wall);
    }
  }

  private updateReleaseMode(
    a: AttackStateComponent,
    trav: TraversalStateComponent,
    target: KinematicTargetComponent,
    vel: KinematicVelocityComponent,
    dt: number,
    now: number,
    wall: -1 | 1
  ): void {
    const hs = this.holdSet;
    let pendingT = Number.NaN;
    if (!hs.held(wall, "RELEASE")) {
      const empty = hs.emptySince(wall, "RELEASE");
      pendingT = this.readyAgeAt(a, empty);
      if (now - empty >= ATTACK.RELEASE_DEBOUNCE * 1000) {
        this.debug.lastReleaseLagMs = now - empty;
        this.commitRelease(a, trav, target, vel, pendingT);
        return;
      }
    }
    this.advanceDraw(a, trav, target, vel, dt, true, pendingT);
  }

  private updateButtonMode(
    a: AttackStateComponent,
    trav: TraversalStateComponent,
    target: KinematicTargetComponent,
    vel: KinematicVelocityComponent,
    dt: number,
    now: number,
    wall: -1 | 1
  ): void {
    const hs = this.holdSet;
    // DROP: tap the toward direction again (the grip is latched in Button mode).
    const towardPress = hs.towardPress(wall);
    if (towardPress > this.gripStamp && towardPress > this.dropConsumed) {
      this.dropConsumed = towardPress;
      this.drop(a, trav, vel, "CANCEL");
      return;
    }
    const fire = hs.fireHeld();
    if (fire) this.fireSeenThisGrip = true;
    if (a.phase === "DRAW") {
      if (!fire && this.fireSeenThisGrip && !this.buttonHintShown && a.charge01 > ATTACK_INPUT.BUTTON_EARLY_HINT_CHARGE) {
        this.buttonHintShown = true;
        this.callout("TOO_EARLY");
      }
      if (fire) this.buttonHintShown = false;
      this.advanceDraw(a, trav, target, vel, dt, fire, Number.NaN);
      return;
    }
    if (!fire && this.fireSeenThisGrip) {
      // Button mode releases have no debounce (01 §5.1).
      const t = this.readyAgeAt(a, hs.emptySince(wall, "BUTTON"));
      this.debug.lastReleaseLagMs = now - hs.emptySince(wall, "BUTTON");
      this.commitRelease(a, trav, target, vel, t);
      return;
    }
    this.advanceDraw(a, trav, target, vel, dt, true, Number.NaN);
  }

  /**
   * The draw clock. `pendingT` is the readyAge at a not-yet-committed release
   * (NaN when the hold set is held): a release that landed before the fray
   * moment defers the FRAY so the debounce never turns a release into a fray.
   */
  private advanceDraw(
    a: AttackStateComponent,
    trav: TraversalStateComponent,
    target: KinematicTargetComponent,
    vel: KinematicVelocityComponent,
    dt: number,
    charging: boolean,
    pendingT: number
  ): void {
    const settings = this.context.runtime.settings;
    if (a.phase === "DRAW") {
      const dTime = drawTime(a.chain, settings);
      if (charging) a.charge01 += dt / dTime;
      else a.charge01 = Math.max(0, a.charge01 - (dt / dTime) * ATTACK.DROP_DRAIN_MULT);
      if (a.charge01 >= 1) {
        a.charge01 = 1;
        a.readyAge = 0;
        a.perfectOpen = true;
        this.setPhase(a, "READY");
        if (settings.autoLoose) this.loose(a, trav, target, vel, "READY", true);
      }
      return;
    }

    const rs = readySafe(settings);
    a.readyAge += dt;
    a.perfectOpen = a.phase === "READY" && a.readyAge < perfectWindow(settings);
    if (a.phase === "READY" && a.readyAge >= rs) {
      a.strain01 = 0;
      a.crack = 0;
      a.perfectOpen = false;
      this.setPhase(a, "STRAINED");
    }
    if (a.phase === "STRAINED") {
      const s = (a.readyAge - rs) / ATTACK.STRAIN_TIME;
      a.strain01 = s < 0 ? 0 : s > 1 ? 1 : s;
      const crack = crackOf(a.strain01);
      if (crack !== a.crack && crack < 3) {
        a.crack = crack;
        this.publishTension(a, "STRAINED");
      }
      if (a.strain01 >= 1) {
        const releasedBeforeFray = !Number.isNaN(pendingT) && pendingT < rs + ATTACK.STRAIN_TIME;
        if (!releasedBeforeFray) this.fray(a, trav, target, vel);
      }
    }
  }

  /** readyAge at a stamp: negative while still drawing (time left until READY). */
  private readyAgeAt(a: AttackStateComponent, stamp: number): number {
    const clock = this.context.runtime.clock;
    const lag = Math.max(0, clock.simTime - this.releaseClock.simAt(stamp));
    const current =
      a.phase === "DRAW" ? -(1 - a.charge01) * drawTime(a.chain, this.context.runtime.settings) : a.readyAge;
    return current - lag;
  }

  private commitRelease(
    a: AttackStateComponent,
    trav: TraversalStateComponent,
    target: KinematicTargetComponent,
    vel: KinematicVelocityComponent,
    t: number
  ): void {
    this.debug.lastReadyAgeAtRelease = t;
    if (t < -ATTACK.EARLY_RELEASE_LENIENCY) {
      this.drop(a, trav, vel, "EARLY");
      return;
    }
    const settings = this.context.runtime.settings;
    const from = t >= readySafe(settings) ? "STRAINED" : "READY";
    const perfect = from === "READY" && t >= 0 && t < perfectWindow(settings);
    this.loose(a, trav, target, vel, from, perfect);
  }

  // ---------------------------------------------------------------------------
  // Exits
  // ---------------------------------------------------------------------------

  private loose(
    a: AttackStateComponent,
    trav: TraversalStateComponent,
    target: KinematicTargetComponent,
    vel: KinematicVelocityComponent,
    from: "READY" | "STRAINED",
    perfect: boolean
  ): void {
    const speed = perfect ? ATTACK.STRIKE_SPEED_PERFECT : ATTACK.STRIKE_SPEED;
    this.fillBoss();
    this.pScratch.x = target.x;
    this.pScratch.y = target.y;
    this.computeAim(this.pScratch, speed, a.firstStrikeOfRun, this.aimScratch);
    let dx = this.aimScratch.x - target.x;
    let dy = this.aimScratch.y - target.y;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    dx /= len;
    dy /= len;
    a.aimX = this.aimScratch.x;
    a.aimY = this.aimScratch.y;
    a.dirX = dx;
    a.dirY = dy;
    a.speed = speed;
    a.releasedPerfect = perfect;
    a.releasedFrom = from;
    a.charge01 = 1;
    a.perfectOpen = false;
    vel.x = dx * speed;
    vel.y = dy * speed;

    this.leaveWall(trav);
    trav.state = "LAUNCHING";
    trav.launchTimer = ATTACK.STRIKE_MAX_TIME;
    trav.launchPower = 1; // @deprecated mirror for not-yet-migrated readers (DEAD KEYS)
    this.setPhase(a, "LOOSE");
    this.context.broker.publish(GameEvent.ATTACK_LOOSED, {
      perfect,
      from,
      dirX: dx,
      dirY: dy,
      speed,
      chain: a.chain,
      x: target.x,
      y: target.y
    });
  }

  private drop(
    a: AttackStateComponent,
    trav: TraversalStateComponent,
    vel: KinematicVelocityComponent,
    why: "EARLY" | "BLUR" | "CANCEL"
  ): void {
    const wall: -1 | 1 = a.wallDir < 0 ? -1 : 1;
    vel.x = -wall * ATTACK.DROP_PUSH;
    vel.y = 0;
    this.lockWall(a, wall, ATTACK.DROP_SAME_WALL_LOCK);
    this.clearCharge(a);
    this.leaveWall(trav);
    trav.state = "AIRBORNE";
    this.setPhase(a, "DROP");
    this.context.broker.publish(GameEvent.ATTACK_CANCELLED, { kind: why === "BLUR" ? "BLUR" : "DROP" });
    if (why === "EARLY") this.callout("TOO_EARLY");
  }

  private hop(a: AttackStateComponent, trav: TraversalStateComponent, vel: KinematicVelocityComponent, wall: -1 | 1): void {
    vel.x = -wall * ATTACK.HOP_VEL_X;
    vel.y = ATTACK.HOP_VEL_Y;
    this.lockWall(a, wall, ATTACK.HOP_SAME_WALL_LOCK);
    this.clearCharge(a);
    this.leaveWall(trav);
    trav.state = "AIRBORNE";
    this.setPhase(a, "HOP");
    this.context.broker.publish(GameEvent.ATTACK_CANCELLED, { kind: "HOP" });
  }

  /** Overhold (01 D9): −1 HP through HealthSystem (i-frames respected), knocked off, chain lost. Never an instant death. */
  private fray(
    a: AttackStateComponent,
    trav: TraversalStateComponent,
    target: KinematicTargetComponent,
    vel: KinematicVelocityComponent
  ): void {
    const ctx = this.context;
    const pid = ctx.refs.player;
    const wall: -1 | 1 = a.wallDir < 0 ? -1 : 1;
    const dmg = frayDamage(ctx.runtime.settings);
    const iframe = ctx.stores.get<InvulnerabilityComponent>("iframe").get(pid);
    const health = ctx.stores.get<HealthComponent>("health").get(pid);
    const hpLost: 0 | 1 = dmg > 0 && (!iframe || iframe.timeRemaining <= 0) && !!health && health.current > 0 ? 1 : 0;
    if (dmg > 0) {
      ctx.commands.dispatch({ type: "DAMAGE_REQUEST", targetId: pid, amount: dmg, source: "TETHER_FRAY", x: target.x, y: target.y });
    }
    const knockX = -wall * ATTACK.FRAY_KNOCK_X;
    const knockY = ATTACK.FRAY_KNOCK_Y;
    vel.x = knockX;
    vel.y = knockY;
    this.lockWall(a, wall, ATTACK.FRAY_STAGGER);
    this.clearCharge(a);
    this.leaveWall(trav);
    trav.state = "AIRBORNE";
    this.setChain(a, 0, "FRAY");
    this.setPhase(a, "FRAY");
    ctx.broker.publish(GameEvent.TETHER_FRAYED, { x: target.x, y: target.y, hpLost, knockX, knockY });
    this.callout("HELD_TOO_LONG");
  }

  // ---------------------------------------------------------------------------
  // Grip (called by the movement states on wall / perch contact)
  // ---------------------------------------------------------------------------

  /**
   * Wall or perch contact this tick. Grips when the toward input is held (or,
   * latched Button mode, pressed within GRIP_BUFFER_BEFORE), the phase allows
   * clinging and the wall is not locked. Otherwise the contact is remembered
   * for GRIP_GRACE_AFTER so a late press still grips (01 §5.2).
   */
  public tryGrip(wallDir: -1 | 1, impactSpeed: number, onBug: boolean): boolean {
    const a = this.attack;
    if (!a) return false;
    const now = performance.now();
    if (!this.canCling(a, wallDir)) return false;
    if (!this.towardInWindow(wallDir, now)) {
      this.contactWall = wallDir;
      this.contactStamp = now;
      this.contactSpeed = impactSpeed;
      return false;
    }
    this.beginGrip(a, wallDir, impactSpeed, onBug);
    return true;
  }

  /** Clinging allowed at all (phase, locks): REBOUND, TUMBLE, HOP, FRAY and strikes never cling. */
  public canCling(a: AttackStateComponent, wallDir: -1 | 1): boolean {
    if (this.inputLocked() || this.severed) return false;
    if (a.phase !== "FREE") return false;
    if (a.clingLockWall === wallDir && a.clingLockTimer > 0) return false;
    return true;
  }

  private towardInWindow(wallDir: -1 | 1, now: number): boolean {
    const hs = this.holdSet;
    if (hs.towardHeld(wallDir)) return true;
    if (this.fireMode === "BUTTON") return now - hs.towardPress(wallDir) <= ATTACK.GRIP_BUFFER_BEFORE * 1000;
    return false;
  }

  /** GRIP_GRACE_AFTER: a toward press shortly after touching the wall still grips. */
  private updateFreeGrace(
    a: AttackStateComponent,
    trav: TraversalStateComponent,
    target: KinematicTargetComponent,
    vel: KinematicVelocityComponent,
    now: number
  ): void {
    const wall = this.contactWall;
    if (wall === 0) return;
    if (now - this.contactStamp > ATTACK.GRIP_GRACE_AFTER * 1000) {
      this.contactWall = 0;
      return;
    }
    const wallX = wall * ARENA_CONFIG.HORIZONTAL.WALL_LIMIT_X;
    if (Math.abs(target.x - wallX) > ATTACK_MOTION.GRIP_CONTACT_SLOP) return;
    if (!this.canCling(a, wall) || !this.holdSet.towardHeld(wall)) return;
    this.contactWall = 0;
    trav.state = "WALL_STICKING";
    trav.wallDir = wall;
    trav.wallNormalX = -wall;
    trav.wallNormalY = 0;
    trav.stickyEntityId = -1;
    target.x = wallX;
    vel.x = 0;
    vel.y = 0;
    this.beginGrip(a, wall, this.contactSpeed, false);
  }

  private beginGrip(a: AttackStateComponent, wallDir: -1 | 1, impactSpeed: number, onBug: boolean): void {
    const ctx = this.context;
    const pid = ctx.refs.player;
    const tether = ctx.stores.get<TetherComponent>("tether").get(pid);
    const target = ctx.stores.get<KinematicTargetComponent>("target").get(pid);
    const now = performance.now();
    a.wallDir = wallDir;
    a.charge01 = 0;
    a.readyAge = 0;
    a.strain01 = 0;
    a.crack = 0;
    a.perfectOpen = false;
    a.releasedPerfect = false;
    a.releasedFrom = null;
    a.onBug = onBug;
    a.towing = false;
    a.restLength = tether ? tether.maxLength : GAMEPLAY_TUNING.REEL.MIN_LENGTH;
    // 01 §5.2 "aim reset": each grip clears the previous aim and lock.
    a.aimX = 0;
    a.aimY = 0;
    a.dirX = 0;
    a.dirY = 0;
    a.speed = 0;
    this.gripStamp = now;
    this.hopConsumed = now;
    this.dropConsumed = now;
    this.fireSeenThisGrip = this.holdSet.fireHeld();
    this.buttonHintShown = false;
    this.contactWall = 0;
    this.holdSet.onGrip();
    this.holdSet.gripActive = true;
    this.holdSet.gripWall = wallDir;
    this.gripCount++;
    this.setPhase(a, "DRAW");
    ctx.broker.publish(GameEvent.ATTACK_GRIPPED, {
      wallDir,
      impactSpeed,
      x: target ? target.x : 0,
      y: target ? target.y : 0,
      onBug
    });
  }

  // ---------------------------------------------------------------------------
  // Called by AttackResolverSystem and the kinematics
  // ---------------------------------------------------------------------------

  /** HIT bookkeeping (01 §3 notes): returns the chain used for this hit's damage. */
  public chainForHit(a: AttackStateComponent): number {
    return a.chainTimer > 0 ? a.chain : 0;
  }

  /** After a strike HIT: chain up, window restarts (it ticks after the freeze, sim time). */
  public onStrikeHit(a: AttackStateComponent): void {
    if (chainEnabled(this.context.runtime.settings)) {
      const next = a.chainTimer > 0 ? Math.min(ATTACK.CHAIN.MAX, a.chain + 1) : 1;
      this.setChain(a, next, "HIT");
      a.chainTimer = ATTACK.CHAIN.WINDOW;
    }
    a.firstStrikeOfRun = false;
  }

  public onStrikeMiss(a: AttackStateComponent): void {
    a.chainTimer = 0;
    this.setChain(a, 0, "MISS");
    a.firstStrikeOfRun = false;
  }

  /** MISS → TUMBLE when the rope goes taut (01 D8 whip-catch). */
  public whipCaught(x: number, y: number, ropeDirX: number, ropeDirY: number): void {
    const a = this.attack;
    if (!a || a.phase !== "MISS") return;
    const trav = this.context.stores.get<TraversalStateComponent>("traversal").get(this.context.refs.player);
    if (trav) trav.state = "AIRBORNE";
    this.setPhase(a, "TUMBLE");
    this.context.broker.publish(GameEvent.WHIP_CAUGHT, { x, y, ropeDirX, ropeDirY });
  }

  public setChain(a: AttackStateComponent, chain: number, reason: "HIT" | "EXPIRED" | "MISS" | "FRAY" | "HURT"): void {
    const prev = a.chain;
    if (reason !== "HIT") a.chainTimer = 0;
    if (chain === prev) return;
    a.chain = chain;
    this.context.broker.publish(GameEvent.CHAIN_CHANGED, { chain, prev, reason });
  }

  public setPhase(a: AttackStateComponent, next: AttackPhase): void {
    const prev = a.phase;
    a.phase = next;
    a.phaseTime = 0;
    this.enteredTick = this.context.runtime.clock.tick;
    if (next !== "READY") a.perfectOpen = false;
    if (next !== "STRAINED") a.crack = 0;
    if (!isGripping(a)) a.towing = false;
    const trav = this.context.stores.get<TraversalStateComponent>("traversal").get(this.context.refs.player);
    if (trav && !isStrikeActive(a)) trav.launchPower = 0; // @deprecated mirror (DEAD KEYS)
    this.publishTension(a, prev);
    this.writePhaseFields(a);
    if (import.meta.env.DEV) {
      const log = this.debug.transitions;
      log.push({ t: this.context.runtime.clock.simTime, state: next, prev });
      if (log.length > 24) log.shift();
    }
  }

  private publishTension(a: AttackStateComponent, prev: AttackPhase): void {
    this.context.broker.publish(GameEvent.TENSION_STATE_CHANGED, {
      state: a.phase,
      prev,
      charge01: a.charge01,
      readyAge: a.readyAge,
      strain01: a.strain01,
      chain: a.chain,
      crack: a.phase === "STRAINED" ? a.crack : 0
    });
  }

  public callout(id: CalloutId, value?: number, worldX?: number, worldY?: number): void {
    this.context.broker.publish(GameEvent.CALLOUT_REQUESTED, {
      id,
      value,
      worldX,
      worldY,
      anchor: worldX === undefined ? "COCOON" : "WORLD"
    });
  }

  // ---------------------------------------------------------------------------
  // GATHER (03 §5.7) and SEVER (03 §6.4)
  // ---------------------------------------------------------------------------

  private onGather(outcome: "ANCHORED" | "SPUN" | "DEMO_RELEASE"): void {
    const ctx = this.context;
    const a = this.attack;
    const trav = ctx.stores.get<TraversalStateComponent>("traversal").get(ctx.refs.player);
    const vel = ctx.stores.get<KinematicVelocityComponent>("velocity").get(ctx.refs.player);
    if (!a || !trav || !vel) return;
    if (outcome === "ANCHORED" && isGripping(a)) {
      // The Weaver over-strains: the draw jumps straight to READY, perfect window open now.
      a.charge01 = 1;
      a.readyAge = 0;
      a.strain01 = 0;
      a.crack = 0;
      a.perfectOpen = true;
      this.setPhase(a, "READY");
      this.callout("ANCHORED");
      if (ctx.runtime.settings.autoLoose) {
        const target = ctx.stores.get<KinematicTargetComponent>("target").get(ctx.refs.player);
        if (target) this.loose(a, trav, target, vel, "READY", true);
      }
    } else if (outcome === "SPUN" && !isGripping(a) && !isStrikeActive(a)) {
      vel.x = 0;
      vel.y = -WEAVER_ATTACKS.GATHER.FREE_FLING;
      trav.state = "AIRBORNE";
      this.setPhase(a, "TUMBLE");
    }
  }

  private onSeverPrompt(autoAfter: number): void {
    const a = this.attack;
    if (!a || this.severed) return;
    a.severMode = true;
    this.severElapsed = 0;
    this.severAutoAfter = autoAfter > 0 ? autoAfter : WEAVER_ENCOUNTER.DEATH.SEVER_AUTO_AFTER;
    this.severArmed = this.holdSet.anyHeld();
    this.writePhaseFields(a);
  }

  private updateSever(
    a: AttackStateComponent,
    trav: TraversalStateComponent,
    target: KinematicTargetComponent,
    vel: KinematicVelocityComponent,
    realDt: number
  ): void {
    this.severElapsed += realDt;
    const settings = this.context.runtime.settings;
    if (settings.autoLoose) {
      this.sever(a, trav, target, vel, false);
      return;
    }
    const held = this.holdSet.anyHeld();
    if (!this.severArmed && held) this.severArmed = true;
    else if (this.severArmed && !held) {
      this.sever(a, trav, target, vel, false);
      return;
    }
    if (this.severElapsed >= this.severAutoAfter) this.sever(a, trav, target, vel, true);
  }

  /** The thread cuts at the cocoon; the cocoon auto-grips the nearest wall and hangs. */
  private sever(
    a: AttackStateComponent,
    trav: TraversalStateComponent,
    target: KinematicTargetComponent,
    vel: KinematicVelocityComponent,
    auto: boolean
  ): void {
    const ctx = this.context;
    a.severMode = false;
    this.severed = true;
    this.inert = true;
    const tether = ctx.stores.get<TetherComponent>("tether").get(ctx.refs.player);
    if (tether) tether.isAttached = false;
    ctx.broker.publish(GameEvent.WEAVER_SEVERED, {
      auto,
      reactionMs: Math.round(this.severElapsed * 1000),
      x: target.x,
      y: target.y
    });
    const wall: -1 | 1 = target.x >= 0 ? 1 : -1;
    trav.state = "WALL_STICKING";
    trav.wallDir = wall;
    trav.wallNormalX = -wall;
    trav.wallNormalY = 0;
    trav.stickyEntityId = -1;
    target.x = wall * ARENA_CONFIG.HORIZONTAL.WALL_LIMIT_X;
    vel.x = 0;
    vel.y = 0;
    this.clearCharge(a);
    a.wallDir = wall;
    this.setPhase(a, "FREE");
  }

  // ---------------------------------------------------------------------------
  // Aim (01 §6.1) and readout (07 §4.3)
  // ---------------------------------------------------------------------------

  /** Fills `this.boss` from the Weaver's current (pre-move) transform. */
  public fillBoss(): Required<BossSnapshot> | null {
    const ctx = this.context;
    const wid = ctx.refs.weaver;
    const wTrans = ctx.stores.get<TransformComponent>("transform").get(wid);
    if (!wTrans) return null;
    const wTarget = ctx.stores.get<KinematicTargetComponent>("target").get(wid);
    const wVel = ctx.stores.get<KinematicVelocityComponent>("velocity").get(wid);
    const b = this.boss;
    const x = wTarget ? wTarget.x : wTrans.x;
    const y = wTarget ? wTarget.y : wTrans.y;
    b.x = x;
    b.y = y;
    const readout = ctx.runtime.weaverReadout;
    if (readout.maxHp > 0) {
      b.vx = readout.vx;
      b.vy = readout.vy;
    } else {
      b.vx = wVel ? wVel.x : 0;
      b.vy = wVel ? wVel.y : 0;
    }
    const scale = wTrans.scaleX || 1;
    const tip = getWeaverAbdomenTip(x, y, wTrans.z, wTrans.qx, wTrans.qy, wTrans.qz, wTrans.qw, ARENA_CONFIG.ENTITY.WEAVER_RADIUS * scale);
    b.spinneretX = tip.x;
    b.spinneretY = tip.y;
    b.prevX = x;
    b.prevY = y;
    b.prevSpinneretX = tip.x;
    b.prevSpinneretY = tip.y;
    b.spinR = spinneretRadius(ctx.runtime.settings);
    const a = this.attack;
    b.bodyR = ATTACK.BODY_RADIUS + (a && a.firstStrikeOfRun ? ATTACK.ONBOARD_BODY_BONUS : 0);
    return b;
  }

  /** A = S + V × tF × LEAD (locked at LOOSE, never re-evaluated). */
  private computeAim(p: Point2, speed: number, firstStrike: boolean, out: Point2): void {
    const b = this.boss;
    const dx = b.spinneretX - p.x;
    const dy = b.spinneretY - p.y;
    const d0 = Math.sqrt(dx * dx + dy * dy);
    const tF = d0 / speed;
    let lead = leadOf(this.context.runtime.settings);
    // First Thread: the first strike of a run always lands (01 §11 step 3).
    if (firstStrike && this.firstThreadActive) lead = ATTACK.LEAD.HIGH;
    out.x = b.spinneretX + b.vx * tF * lead;
    out.y = b.spinneretY + b.vy * tF * lead;
  }

  /** Phase-derived readout fields (cheap; called on every transition and tick). */
  private writePhaseFields(a: AttackStateComponent): void {
    const r = this.context.runtime.attackReadout;
    const settings = this.context.runtime.settings;
    r.phase = a.phase;
    r.phaseTime = a.phaseTime;
    r.hud = classifyHud(a.phase);
    r.power = a.severMode ? "READY" : powerVisualOf(a.phase, a.perfectOpen);
    r.ring = a.severMode ? "CLOSED_CHEVRON" : ringGlyphOf(a.phase, a.perfectOpen);
    r.charge01 = isGripping(a) ? a.charge01 : 0;
    r.readyAge = a.phase === "READY" || a.phase === "STRAINED" ? a.readyAge : 0;
    r.strain01 = a.phase === "STRAINED" ? a.strain01 : 0;
    r.tension01 = tension01Of(a.phase, a.charge01, a.strain01);
    r.perfectOpen = a.perfectOpen;
    r.perfectWindow = perfectWindow(settings);
    r.drawTime = drawTime(a.chain, settings);
    r.readySafe = readySafe(settings);
    r.strainTime = ATTACK.STRAIN_TIME;
    r.chain = a.chain;
    r.chainTimer = a.chainTimer;
    r.wallDir = a.wallDir < 0 ? -1 : a.wallDir > 0 ? 1 : 0;
    r.trapped = a.phase === "TRAPPED";
    r.severMode = a.severMode;
  }

  /**
   * Full readout, after physics (TetherStrainSystem calls this in the
   * Collision band, so the cocoon position and the prediction are final).
   */
  public writeReadout(): void {
    const ctx = this.context;
    const pid = ctx.refs.player;
    const a = ctx.stores.get<AttackStateComponent>("attackState").get(pid);
    const target = ctx.stores.get<KinematicTargetComponent>("target").get(pid);
    if (!a || !target) return;
    this.writePhaseFields(a);
    const r = ctx.runtime.attackReadout;
    r.cocoonX = target.x;
    r.cocoonY = target.y;

    const gripping = isGripping(a);
    const showPrediction = (gripping && (a.phase !== "DRAW" || a.charge01 >= 0.5)) || a.severMode;
    if (a.severMode) {
      const tether = ctx.stores.get<TetherComponent>("tether").get(pid);
      if (tether) {
        const dx = tether.anchorX - target.x;
        const dy = tether.anchorY - target.y;
        const l = Math.sqrt(dx * dx + dy * dy) || 1;
        r.dirX = dx / l;
        r.dirY = dy / l;
      }
      r.predicted = "NONE";
      r.aimX = target.x;
      r.aimY = target.y;
      r.speed = 0;
      return;
    }
    if (showPrediction && this.fillBoss()) {
      const speedNow = a.phase === "READY" && a.perfectOpen ? ATTACK.STRIKE_SPEED_PERFECT : ATTACK.STRIKE_SPEED;
      this.pScratch.x = target.x;
      this.pScratch.y = target.y;
      this.computeAim(this.pScratch, speedNow, a.firstStrikeOfRun, this.aimScratch);
      predictImpact(this.pScratch, this.aimScratch, speedNow, this.boss, this.prediction);
      const dx = this.aimScratch.x - target.x;
      const dy = this.aimScratch.y - target.y;
      const l = Math.sqrt(dx * dx + dy * dy) || 1;
      r.aimX = this.aimScratch.x;
      r.aimY = this.aimScratch.y;
      r.dirX = dx / l;
      r.dirY = dy / l;
      r.speed = speedNow;
      r.predicted = this.prediction.predicted;
      r.predictedMiss = this.prediction.predictedMiss;
      r.impactX = this.prediction.impactX;
      r.impactY = this.prediction.impactY;
    } else if (a.phase === "LOOSE" || a.phase === "STRIKE") {
      // Locked: keep the release-time prediction, show the locked line.
      r.aimX = a.aimX;
      r.aimY = a.aimY;
      r.dirX = a.dirX;
      r.dirY = a.dirY;
      r.speed = a.speed;
    } else {
      r.predicted = "NONE";
      r.predictedMiss = 0;
      r.dirX = 0;
      r.dirY = 0;
      r.speed = 0;
    }
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private clearCharge(a: AttackStateComponent): void {
    a.charge01 = 0;
    a.readyAge = 0;
    a.strain01 = 0;
    a.crack = 0;
    a.perfectOpen = false;
    a.towing = false;
  }

  private lockWall(a: AttackStateComponent, wall: -1 | 1, seconds: number): void {
    a.clingLockWall = wall;
    a.clingLockTimer = seconds;
  }

  /** Leaving a wall or perch (strikes, hops, drops): perch spikes get the legacy safe window. */
  private leaveWall(trav: TraversalStateComponent): void {
    if (trav.stickyEntityId !== undefined && trav.stickyEntityId !== -1) {
      trav.lastStickyEntityId = trav.stickyEntityId;
      trav.safeLaunchTimer = ATTACK_MOTION.PERCH_SAFE_LAUNCH;
    }
    trav.stickyEntityId = -1;
    trav.wallDir = 0;
  }

  private detach(trav: TraversalStateComponent): void {
    this.leaveWall(trav);
    trav.state = "AIRBORNE";
  }
}
