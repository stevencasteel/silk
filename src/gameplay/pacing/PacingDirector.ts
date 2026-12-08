/**
 * PacingDirector (03 §7, §8; owner WP3). The one authority for:
 * - the threat budget and ledger (§7.3) and the intensity readout;
 * - the beat machine BUILD → PEAK → RELAX with HIT_LULL / BREATHER /
 *   TRANSITION interrupts and the stress-forced relax (§7.4, §7.7);
 * - hazard spawning from authored wave cards with 1.2 s on-screen warnings
 *   at the visible edge, the lane map and the fairness governor (§7.5–7.8);
 * - the heal economy (§8) through HealEconomy;
 * - purges (phase break, crescendo, death, defeat, overdue);
 * - the attack gate WP2 asks before every boss attack (AttackGate.ts).
 *
 * Bugs are executors (WallBugSystem, SpikeBugSystem, HealthBugSystem).
 * All timers are sim seconds (`runtime.clock.simTime`). No per-tick
 * allocation: ledger, orders and lanes are preallocated; event payloads are
 * only built when a threat starts or ends.
 */
import { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import { SystemContext } from "../../core/engine/SystemContext";
import { GameEvent } from "../../core/events/GameEvents";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import {
  ARENA_CONFIG,
  ENCOUNTER_DIFFICULTY,
  PACING,
  PACING_RUNTIME,
  WEAVER_ENCOUNTER,
  WEAVER_PHASES
} from "../../core/engine/ArenaConfig";
import { TelegraphKind, type PacingBeat } from "../../contracts/Readouts";
import type { HealthComponent, ProjectileComponent, TransformComponent, TraversalStateComponent } from "../../core/ecs/Components";
import type { AttackStateComponent } from "../../core/ecs/components/player/AttackStateComponent";
import type { WallBugSystem } from "../player/WallBugSystem";
import type { SpikeBugSystem } from "../player/SpikeBugSystem";
import type { HealthBugSystem } from "../player/HealthBugSystem";
import { LaneMap } from "./LaneMap";
import { ThreatLedger, type LedgerEntry, type LedgerKind } from "./ThreatLedger";
import { StressMeter } from "./StressMeter";
import { WaveCatalog, type SpawnOrder, type WaveCardId } from "./WaveCatalog";
import { HealEconomy, type HealRequest } from "./HealEconomy";
import { createScreenEdges, readScreenEdges } from "./ScreenEdges";
import type { EncounterBeatId } from "../../contracts/GameplayTypes";
import type { WeaverAttackKind } from "../../contracts/IServices";
import "./pacing.events";

const B = PACING.BUDGET;
const LOG_SIZE = PACING_RUNTIME.POOL.LOG;

interface PendingLantern {
  active: boolean;
  warningId: number;
  warningAt: number;
  x: number;
  req: HealRequest;
}

export class PacingDirector implements ISystem {
  readonly phase = SystemPhase.Intents;

  public readonly ledger = new ThreatLedger();
  public readonly stress = new StressMeter();
  public readonly waves = new WaveCatalog();
  public readonly heal = new HealEconomy();
  public readonly orders: SpawnOrder[] = WaveCatalog.createOrders();

  // ---- beat machine ---------------------------------------------------------
  public beat: PacingBeat = "BUILD";
  public beatTime = 0;
  public beatDuration = Infinity;
  public beatMult = 1;
  private resumeBeat: PacingBeat = "BUILD";
  private resumeLeft = Infinity;
  private resumeMult = 1;
  public buildRamp = 0;
  private doubleHurt = false;

  // ---- governor clocks (sim seconds) ----------------------------------------
  public hitLullUntil = -Infinity;
  public hurtNoTelegraphUntil = -Infinity;
  public hurtNoSpawnUntil = -Infinity;
  public iframeGraceUntil = -Infinity;
  public trapUntil = -Infinity;
  public firstTelegraphAt = -Infinity;
  public lastThreatStartAt = -Infinity;
  public lastThreatGroup = -1;
  public spawnFreezeUntil = -Infinity;
  public lastDamagingAttackAt = 0;
  public breatherEnds = -Infinity;
  private lastHurtAt = -Infinity;
  private lastBossHitTick = -1;
  /** Live GATHER / WEB_RAIN telegraph id (governor rule 5), -1 when none. */
  public screenOwnerTelegraph = -1;

  // ---- spawning --------------------------------------------------------------
  private nextWarningId: number = PACING_RUNTIME.TELEGRAPH_ID_BASE;
  private nextGroup = 1;
  private firstClimberDone = false;
  private readonly lantern: PendingLantern = { active: false, warningId: -1, warningAt: 0, x: 0, req: { kind: "NORMAL", caged: false, bonus: 0, nearPlayerWall: false } };
  private readonly edges = createScreenEdges();

  // ---- readout -------------------------------------------------------------
  public budget = 0;
  public intensity = 0;
  public playerHp = 0;
  public playerMaxHp = 1;
  public playerX = 0;
  public playerY = 0;
  public playerSide: -1 | 1 = -1;
  public playerTrapped = false;
  private wasTrapped = false;

  // ---- debug (dev builds read these; never allocated per tick) ---------------
  public readonly log: string[] = [];
  public readonly intensityBySecond = new Float32Array(900).fill(-1);
  /** 1..3 = phase, 4 = crescendo (P3b), 0 = intro / set piece, per run second. */
  public readonly segmentBySecond = new Uint8Array(900);
  private nearMissIds = new Int32Array(PACING_RUNTIME.NEAR_MISS_MEMORY).fill(-1);
  private nearMissCursor = 0;

  private readonly tracker = new SubscriptionTracker();
  private readonly fitsCard = (card: WaveCardId): boolean => this.cardFits(card);
  private readonly nearMissVisitor = (id: number, p: ProjectileComponent): void => this.visitProjectile(id, p);

  constructor(
    private readonly context: SystemContext,
    public readonly lanes: LaneMap,
    private readonly grubs: WallBugSystem,
    private readonly climbers: SpikeBugSystem,
    private readonly lanterns: HealthBugSystem
  ) {
    lanterns.setListener(this.heal);
  }

  public init(): void {
    const b = this.context.broker;
    const t = this.tracker;
    t.add(b.subscribe(GameEvent.GAME_RESET, () => this.reset()));
    t.add(
      b.subscribe(GameEvent.WEAVER_ATTACK_STARTED, (p) => {
        if (p.demo) return;
        const now = this.now();
        this.ledger.add("BOSS", p.id, p.cost, true, now, p.kind);
        this.lastThreatStartAt = now;
        this.lastThreatGroup = -1;
        this.lastDamagingAttackAt = now;
        this.spawnFreezeUntil = -Infinity;
        this.gateWaitingSince = Number.NaN;
        this.debug(`attack ${p.kind} +${p.cost.toFixed(1)} TP`);
      })
    );
    t.add(b.subscribe(GameEvent.WEAVER_ATTACK_RESOLVED, (p) => this.ledger.removeBoss(p.id)));
    t.add(
      b.subscribe(GameEvent.TELEGRAPH_STARTED, (p) => {
        if (p.kind === TelegraphKind.SPAWN_WARNING || p.id >= PACING_RUNTIME.TELEGRAPH_ID_BASE) return;
        if (!p.demo) {
          this.lastThreatStartAt = this.now();
          this.lastThreatGroup = -1;
        }
        if (p.kind === TelegraphKind.GATHER || p.kind === TelegraphKind.WEB_RAIN) this.screenOwnerTelegraph = p.id;
      })
    );
    t.add(
      b.subscribe(GameEvent.TELEGRAPH_RESOLVED, (p) => {
        if (p.id === this.screenOwnerTelegraph && p.outcome !== "LIVE") this.screenOwnerTelegraph = -1;
      })
    );
    t.add(b.subscribe(GameEvent.WEAVER_GATHER_RESOLVED, () => (this.screenOwnerTelegraph = -1)));
    t.add(
      b.subscribe(GameEvent.ATTACK_RESOLVED, (p) => {
        if (p.outcome === "BODY" || p.outcome === "CRIT") this.onBossHit();
      })
    );
    t.add(
      b.subscribe(GameEvent.WEAVER_DAMAGED, (p) => {
        // Legacy publishers (pre-WP1) only send WEAVER_DAMAGED; dedupe per tick with ATTACK_RESOLVED.
        if (p.amount > 0 && (p.source === "PLAYER_STRIKE" || p.source === "PLAYER_FLING")) this.onBossHit();
      })
    );
    t.add(
      b.subscribe(GameEvent.PLAYER_DAMAGED, (p) => {
        if (p.amount > 0 && !p.blocked) this.onHurt();
      })
    );
    t.add(b.subscribe(GameEvent.PLAYER_WEBBED, () => this.stress.trapped()));
    t.add(b.subscribe(GameEvent.TETHER_FRAYED, () => this.stress.fray()));
    t.add(b.subscribe(GameEvent.ENCOUNTER_BEAT, (p) => this.onEncounterBeat(p.id, p.phase)));
    t.add(
      b.subscribe(GameEvent.ENCOUNTER_STATE_CHANGED, (p) => {
        if (p.state === "TRANSITION") {
          this.setBeat("TRANSITION", Infinity, PACING.TRANSITION_RELAX_MULT);
          this.cancelOrders();
        } else if (p.state === "CRESCENDO") {
          this.buildRamp = 1;
          this.setBeat("BUILD", Infinity, 1);
        } else if (p.state === "TITLE") {
          this.reset();
        }
      })
    );
  }

  // ---------------------------------------------------------------------------
  // Clock and helpers
  // ---------------------------------------------------------------------------

  private now(): number {
    return this.context.runtime.clock.simTime;
  }

  private get er() {
    return this.context.runtime.encounterReadout;
  }

  /** Phase index 0..2 (crescendo uses phase 3's rows). */
  private pi(): 0 | 1 | 2 {
    return (Math.min(3, Math.max(1, this.er.phase)) - 1) as 0 | 1 | 2;
  }

  public maxIdle(): number {
    return WEAVER_PHASES[this.pi()].maxIdle;
  }

  private debug(text: string, beat?: EncounterBeatId): void {
    if (!import.meta.env.DEV) return;
    const line = `${this.er.runTimeS.toFixed(1).padStart(6)}  ${text}`;
    if (this.log.length >= LOG_SIZE) this.log.shift();
    this.log.push(line);
    this.context.broker.publish("wp3:PACING_LOG", { t: this.er.runTimeS, text, beat });
  }

  // ---------------------------------------------------------------------------
  // Beats
  // ---------------------------------------------------------------------------

  private setBeat(beat: PacingBeat, duration: number, mult: number): void {
    const changed = beat !== this.beat;
    this.beat = beat;
    this.beatTime = 0;
    this.beatDuration = duration;
    this.beatMult = mult;
    if (changed) {
      this.computeBudget();
      this.context.broker.publish(GameEvent.PACING_BEAT_CHANGED, { beat, budget: this.budget });
      this.debug(`beat ${beat}${Number.isFinite(duration) ? " " + duration.toFixed(1) + "s" : ""} ×${mult}`);
    }
  }

  private onBossHit(): void {
    const tick = this.context.runtime.clock.tick;
    if (tick === this.lastBossHitTick) return;
    this.lastBossHitTick = tick;
    this.stress.bossHit();
    const now = this.now();
    this.hitLullUntil = now + PACING.HIT_LULL;
    if (this.beat === "TRANSITION") return;
    if (this.beat !== "HIT_LULL") {
      this.resumeBeat = this.beat;
      this.resumeLeft = this.beatDuration - this.beatTime;
      this.resumeMult = this.beatMult;
    }
    this.setBeat("HIT_LULL", PACING.HIT_LULL, this.resumeMult);
  }

  private onHurt(): void {
    const now = this.now();
    this.stress.hurt();
    this.doubleHurt = now - this.lastHurtAt <= PACING.DOUBLE_HURT.WINDOW;
    this.lastHurtAt = now;
    const Br = PACING.BREATHER;
    this.hurtNoTelegraphUntil = now + Br.NO_TELEGRAPH;
    this.hurtNoSpawnUntil = now + Br.NO_SPAWN;
    this.iframeGraceUntil = now + PACING_RUNTIME.HURT_IFRAME_GRACE;
    this.breatherEnds = now + Br.TIME;
    if (this.beat !== "TRANSITION") this.setBeat("BREATHER", Br.TIME, Br.MULT);
    this.climbers.retreatNear(this.playerWallDir(), this.playerY, Br.CLIMBER_RETREAT_DIST);
  }

  private advanceBeat(dt: number): void {
    const st = this.er.state;
    const combat = st === "PHASE" || st === "CRESCENDO";
    if (!combat && this.beat !== "TRANSITION" && this.beat !== "HIT_LULL" && this.beat !== "BREATHER") return;
    this.beatTime += dt;
    const p = this.pi();
    switch (this.beat) {
      case "BUILD":
        if (this.er.crescendo) {
          this.buildRamp = 1;
        } else if (st === "PHASE") {
          this.buildRamp = Math.min(1, this.buildRamp + dt / B.BUILD[p]);
          if (this.buildRamp >= 1) this.setBeat("PEAK", B.PEAK[p], 1);
        }
        break;
      case "PEAK":
        if (this.beatTime >= this.beatDuration) this.setBeat("RELAX", B.RELAX[p], B.RELAX_MULT);
        break;
      case "RELAX":
        if (this.beatTime >= this.beatDuration) {
          this.buildRamp = this.er.crescendo ? 1 : 0;
          this.setBeat("BUILD", Infinity, 1);
        }
        break;
      case "HIT_LULL":
        if (this.beatTime >= this.beatDuration) {
          const left = this.resumeLeft;
          this.setBeat(this.resumeBeat, Number.isFinite(left) ? Math.max(0.01, left) : Infinity, this.resumeMult);
        }
        break;
      case "BREATHER":
        if (this.beatTime >= this.beatDuration) {
          if (this.doubleHurt) {
            this.setBeat("RELAX", PACING.DOUBLE_HURT.RELAX, PACING.DOUBLE_HURT.MULT);
            this.doubleHurt = false;
          } else {
            this.setBeat("RELAX", B.RELAX[p], B.RELAX_MULT);
          }
        }
        break;
      case "TRANSITION":
        break;
    }
  }

  private computeBudget(): void {
    const p = this.pi();
    const cres = this.er.crescendo;
    const base = cres ? B.CRESCENDO : B.BASE[p];
    const cap = cres ? B.CRESCENDO_CAP : B.CAP[p];
    const ramp = cres ? 1 : this.buildRamp;
    this.budget = (base + (cap - base) * ramp) * this.beatMult * ENCOUNTER_DIFFICULTY[this.er.difficulty].BUDGET;
  }

  // ---------------------------------------------------------------------------
  // Encounter beats (from EncounterFlow)
  // ---------------------------------------------------------------------------

  private onEncounterBeat(id: EncounterBeatId, phase: 1 | 2 | 3): void {
    const now = this.now();
    switch (id) {
      case "CONTROL":
        this.heal.onControl(now);
        this.heal.onPhase(phase);
        this.lastDamagingAttackAt = now;
        this.buildRamp = 0;
        if (this.er.state === "PHASE") {
          // Checkpoint retry: RELAX before the first phrase (03 §6.6).
          this.setBeat("RELAX", WEAVER_ENCOUNTER.CHECKPOINTS.RELAX, PACING.TRANSITION_RELAX_MULT);
          this.firstTelegraphAt = now + WEAVER_ENCOUNTER.CHECKPOINTS.RELAX * 0.5;
        } else {
          this.setBeat("BUILD", Infinity, 1);
        }
        break;
      case "PHASE_BREAK":
        this.heal.onPhase(phase);
        this.cancelOrders();
        break;
      case "PURGE":
        this.purge("PHASE", false);
        break;
      case "GIFT":
        this.requestGift();
        break;
      case "INVULN_END": {
        const T = phase === 3 ? WEAVER_ENCOUNTER.TRANSITION_23 : WEAVER_ENCOUNTER.TRANSITION_12;
        this.buildRamp = 0;
        this.setBeat("RELAX", T.RELAX, PACING.TRANSITION_RELAX_MULT);
        this.firstTelegraphAt = now + (T.FIRST_TELEGRAPH_AT - T.INVULN);
        this.lastDamagingAttackAt = now;
        break;
      }
      case "CRESCENDO":
        this.purge("CRESCENDO", false);
        break;
      case "CONVULSE":
        this.purge("DEATH", true);
        break;
      case "DEFEAT_HIT":
        this.purge("DEFEAT", true);
        break;
      default:
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // Tick
  // ---------------------------------------------------------------------------

  public update(dt: number): void {
    const now = this.now();
    this.heal.setNow(now);
    this.readPlayer(now);

    const st = this.er.state;
    if (this.stress.tick(dt, this.playerHp) && st === "PHASE" && this.beat !== "TRANSITION" && this.beat !== "BREATHER") {
      const S = PACING.STRESS;
      this.setBeat("RELAX", S.FORCE_RELAX_TIME, S.FORCE_RELAX_MULT);
      this.debug("stress → forced relax");
    }

    this.advanceBeat(dt);
    this.computeBudget();
    this.maintainLedger(now);
    readScreenEdges(this.context.visualQuery.getScene(), this.context.runtime, this.edges);
    this.processOrders(now);
    this.processLantern(now);
    if (this.canDrawCard(now)) this.drawCard(now);
    if (st === "PHASE" || st === "CRESCENDO") this.checkNearMisses();

    // Intensity (03 §7.3): 100 × ledger / TP_FULL_SCALE, 0.5 s exponential.
    const raw = (100 * this.ledger.total) / PACING.TP_FULL_SCALE;
    const k = 1 - Math.exp(-dt / PACING_RUNTIME.INTENSITY_SMOOTH);
    this.intensity += (Math.min(100, raw) - this.intensity) * k;

    const r = this.er;
    r.beat = this.beat;
    r.budget = this.budget;
    r.ledger = this.ledger.total;
    r.intensity = this.intensity;
    r.stress = this.stress.value;

    const sec = Math.floor(r.runTimeS);
    if (sec >= 0 && sec < this.intensityBySecond.length && st !== "TITLE") {
      this.intensityBySecond[sec] = this.intensity;
      this.segmentBySecond[sec] = st === "CRESCENDO" ? 4 : st === "PHASE" ? r.phase : 0;
    }
  }

  private readPlayer(now: number): void {
    const ctx = this.context;
    const id = ctx.refs.player;
    const hp = ctx.stores.get<HealthComponent>("health").get(id);
    this.playerHp = hp ? hp.current : 0;
    this.playerMaxHp = hp ? hp.max : 1;
    const t = ctx.stores.get<TransformComponent>("transform").get(id);
    if (t) {
      this.playerX = t.x;
      this.playerY = t.y;
    }
    const trav = ctx.stores.get<TraversalStateComponent>("traversal").get(id);
    const attack = ctx.stores.get<AttackStateComponent>("attackState")?.get(id);
    const wall = attack && attack.wallDir !== 0 ? attack.wallDir : trav && trav.state === "WALL_STICKING" ? (trav.wallDir < 0 ? -1 : 1) : 0;
    this.playerSide = wall !== 0 ? (wall as -1 | 1) : this.playerX < 0 ? -1 : 1;
    this.playerTrapped = !!trav?.isWebTrapped || attack?.phase === "TRAPPED";
    if (this.playerTrapped) {
      this.trapUntil = now + PACING_RUNTIME.TRAP_GRACE;
    } else if (this.wasTrapped) {
      this.trapUntil = now + PACING_RUNTIME.TRAP_GRACE;
    }
    this.wasTrapped = this.playerTrapped;
    if (attack?.phase === "FRAY") this.iframeGraceUntil = Math.max(this.iframeGraceUntil, now + 0.1);
  }

  /** -1 / 1 when gripping a wall, else 0. */
  private playerWallDir(): -1 | 0 | 1 {
    const attack = this.context.stores.get<AttackStateComponent>("attackState")?.get(this.context.refs.player);
    if (attack && attack.wallDir !== 0) return attack.wallDir;
    const trav = this.context.stores.get<TraversalStateComponent>("traversal").get(this.context.refs.player);
    if (trav && trav.state === "WALL_STICKING") return trav.wallDir < 0 ? -1 : 1;
    return 0;
  }

  private maintainLedger(now: number): void {
    const entries = this.ledger.entries;
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!e.active) continue;
      if (e.kind === "BOSS") {
        // Stale guard: a boss attack never holds the ledger longer than this.
        if (now - e.since > 15) this.ledger.remove(e);
        continue;
      }
      if (e.entity < 0) continue; // still a warning; orders own it
      let keep = true;
      switch (e.kind) {
        case "CLIMBER":
          keep = this.climbers.isActive(e.entity) && this.climbers.isArmed(e.entity);
          break;
        case "GRUB_SPIKED":
          if (this.grubs.isActive(e.entity) && !this.grubs.isArmed(e.entity)) {
            // Disarmed spiked grub keeps only its perch cost.
            e.kind = "GRUB_PERCH";
            e.damaging = false;
            e.cost = PACING_RUNTIME.COST.GRUB_PERCH;
          }
          keep = this.grubs.isActive(e.entity);
          break;
        case "GRUB_PERCH":
          keep = this.grubs.isActive(e.entity);
          break;
        case "LANTERN":
          keep = this.lanterns.isActive(e.entity);
          break;
      }
      if (!keep) this.ledger.remove(e);
    }
    this.ledger.resum();
  }

  // ---------------------------------------------------------------------------
  // Governor (03 §7.8)
  // ---------------------------------------------------------------------------

  /** True when a new spawn warning may start now (group: same-card orders skip the 0.8 s gap). */
  public spawnWarningAllowed(now: number, group: number): boolean {
    const er = this.er;
    let why = "";
    if (er.state !== "PHASE" || er.crescendo || !er.spawnsAllowed) why = "state";
    else if (now < this.hurtNoSpawnUntil) why = "hurt lull";
    else if (now < this.hitLullUntil) why = "hit lull";
    else if (now < this.spawnFreezeUntil) why = "attack waiting";
    else if (now < this.trapUntil) why = "trapped";
    else if (now < this.iframeGraceUntil) why = "i-frames";
    else if (this.screenOwnerTelegraph >= 0) why = "gather/rain";
    else if (group !== this.lastThreatGroup && now - this.lastThreatStartAt < PACING.MIN_THREAT_GAP) why = "threat gap";
    this.spawnBlock = why;
    return why === "";
  }

  /** Why the last spawn check failed ("" = allowed); debug overlay. */
  public spawnBlock = "";

  private maxArmed(): number {
    return PACING.MAX_ARMED_BUGS[this.pi()];
  }

  private maxBandDamaging(): number {
    return this.er.crescendo ? PACING.CRESCENDO_MAX_BAND_DAMAGING : PACING.MAX_BAND_DAMAGING[this.pi()];
  }

  public armedAlive(): number {
    return this.grubs.countArmed() + this.climbers.countArmed() + this.pendingArmedWarnings();
  }

  public damagingInBand(): number {
    const band = PACING.COMBAT_BAND;
    return (
      this.grubs.countArmedInBand(this.playerY, band) +
      this.climbers.countArmedInBand(this.playerY, band) +
      (this.ledger.bossLive() ? 1 : 0)
    );
  }

  private pendingArmedWarnings(): number {
    let n = 0;
    for (let i = 0; i < this.orders.length; i++) {
      const o = this.orders[i];
      if (o.active && (o.kind === "CLIMBER" || o.spike !== "NONE")) n++;
    }
    return n;
  }

  private cardFits(card: WaveCardId): boolean {
    if (this.ledger.total + WaveCatalog.cost(card) > this.budget) return false;
    const armed = WaveCatalog.armedCount(card);
    if (armed > 0) {
      if (this.armedAlive() + armed > this.maxArmed()) return false;
      if (this.damagingInBand() + Math.min(armed, 1) > this.maxBandDamaging()) return false;
    }
    return true;
  }

  private canDrawCard(now: number): boolean {
    for (let i = 0; i < this.orders.length; i++) if (this.orders[i].active) return false;
    return this.spawnWarningAllowed(now, -2);
  }

  private drawCard(now: number): void {
    const card = this.waves.draw(this.er.phase, this.er.phaseProgress, now, this.fitsCard);
    if (!card) return;
    const group = this.nextGroup++;
    const n = WaveCatalog.expand(card, now, group, this.orders, !this.firstClimberDone);
    this.debug(`card ${card} (${n}) cost ${WaveCatalog.cost(card).toFixed(1)} / budget ${this.budget.toFixed(1)}`);
  }

  // ---------------------------------------------------------------------------
  // Orders → warnings → spawns
  // ---------------------------------------------------------------------------

  private processOrders(now: number): void {
    const lead = PACING.SPAWN.WARNING_LEAD;
    for (let i = 0; i < this.orders.length; i++) {
      const o = this.orders[i];
      if (!o.active) continue;
      if (o.warningId < 0) {
        if (now < o.at) continue;
        if (!this.spawnWarningAllowed(now, o.group) || !this.resolveOrder(o, now)) {
          if (now - o.at > PACING_RUNTIME.ORDER_MAX_DEFER) {
            o.active = false;
            this.debug(`order ${o.card}#${o.index} dropped`);
          }
          continue;
        }
        this.startWarning(o, now);
      } else if (now - o.warningAt >= lead) {
        this.spawnOrder(o, now);
      }
    }
  }

  private findPrev(o: SpawnOrder): SpawnOrder | null {
    for (let i = 0; i < this.orders.length; i++) {
      const p = this.orders[i];
      if (p.group === o.group && p.index === o.index - 1 && p !== o) return p;
    }
    return null;
  }

  /** Resolves wall / lane / spikes. False = cannot place now (defer). */
  private resolveOrder(o: SpawnOrder, now: number): boolean {
    const prev = this.findPrev(o);
    const prevWall = prev ? prev.wall : 0;
    let side: -1 | 1;
    switch (o.side) {
      case "PLAYER":
        side = this.playerSide;
        break;
      case "OTHER":
        side = this.playerSide === -1 ? 1 : -1;
        break;
      case "PLAYER_60":
        side = WaveCatalog.chance(PACING.WAVES["P1-CLIMB"].playerWallChance) ? this.playerSide : this.playerSide === -1 ? 1 : -1;
        break;
      case "LEFT":
        side = -1;
        break;
      case "RIGHT":
        side = 1;
        break;
      case "BOSS_OPPOSITE":
        side = this.context.runtime.weaverReadout.x > 0 ? -1 : 1;
        break;
      case "SAME_AS_PREV":
        side = prevWall === 0 ? this.playerSide : (prevWall as -1 | 1);
        break;
      case "OPPOSITE_PREV":
        side = prevWall === 1 ? -1 : 1;
        break;
      default:
        side = WaveCatalog.chance(0.5) ? -1 : 1;
    }

    if (o.kind === "CLIMBER") {
      if (this.climbers.freeSlots() === 0) return false;
      const horizon = PACING.SPAWN.WARNING_LEAD + 3;
      if (!this.lanes.wallFree(side, horizon)) return false; // a drop line or lunge owns that wall
      // Governor rule 3 (approximation): never stack a climber onto the player's wall under a live boss attack.
      if (side === this.playerSide && this.ledger.bossLive()) return false;
      o.wall = side;
      o.laneX = side * ARENA_CONFIG.HORIZONTAL.WALL_LIMIT_X;
      return true;
    }

    // Grub
    if (this.grubs.freeSlots() === 0) return false;
    const horizon = now + PACING.SPAWN.WARNING_LEAD + 5;
    let x: number;
    if (o.lane === "SAME_AS_PREV" && prev && !Number.isNaN(prev.laneX)) {
      x = prev.laneX;
    } else {
      const maxX = PACING.HAZARD.GRUB_LANE_MAX_X;
      let best = -1;
      let seen = 0;
      for (let i = 0; i < LaneMap.laneCount; i++) {
        const lx = LaneMap.laneX(i);
        const ax = Math.abs(lx);
        if (ax > maxX) continue;
        if (o.lane === "OUTER_6_9" && (ax < 6 || ax > 9.6 || Math.sign(lx) !== side)) continue;
        if (o.lane === "CENTRE" && ax > 3.3) continue;
        if (o.lane === "ANY" && o.side !== "ANY" && lx !== 0 && Math.sign(lx) !== side) continue;
        if (o.lane === "FAR_FROM_PREV" && prev && Math.abs(lx - prev.laneX) < PACING.WAVES["P3-SPIKEPAIR"].minLaneDist) continue;
        if (!this.lanes.laneFree(i, now, horizon)) continue;
        // Reservoir pick among valid lanes (seeded).
        seen++;
        if (WaveCatalog.pickIndex(seen) === 0) best = i;
      }
      if (best < 0) return false;
      x = LaneMap.laneX(best);
    }
    o.laneX = x;
    o.wall = x < 0 ? -1 : x > 0 ? 1 : side;
    switch (o.spike) {
      case "NONE":
        o.spikedSide = "NONE";
        break;
      case "TOWARD_CENTRE":
        o.spikedSide = x > 0 ? "LEFT" : "RIGHT";
        break;
      case "TOWARD_WALL":
        o.spikedSide = x > 0 ? "RIGHT" : "LEFT";
        break;
      default: {
        const towardCentre = WaveCatalog.chance(0.5);
        const s = x === 0 ? (WaveCatalog.chance(0.5) ? 1 : -1) : Math.sign(x);
        o.spikedSide = (towardCentre ? -s : s) > 0 ? "RIGHT" : "LEFT";
      }
    }
    return true;
  }

  private ledgerKindOf(o: SpawnOrder): LedgerKind {
    if (o.kind === "CLIMBER") return "CLIMBER";
    return o.spikedSide === "NONE" ? "GRUB_PERCH" : "GRUB_SPIKED";
  }

  private costOf(kind: LedgerKind): number {
    const C = PACING_RUNTIME.COST;
    return kind === "CLIMBER" ? C.CLIMBER : kind === "GRUB_SPIKED" ? C.GRUB_SPIKED : kind === "GRUB_PERCH" ? C.GRUB_PERCH : 0;
  }

  private startWarning(o: SpawnOrder, now: number): void {
    const id = this.nextWarningId++;
    o.warningId = id;
    o.warningAt = now;
    const kind = this.ledgerKindOf(o);
    const damaging = kind !== "GRUB_PERCH";
    this.ledger.add(kind, id, this.costOf(kind), damaging, now, null, o.kind === "CLIMBER" ? o.wall : 0);
    o.charged = true;
    this.lastThreatStartAt = now;
    this.lastThreatGroup = o.group;

    const lead = PACING.SPAWN.WARNING_LEAD;
    const top = o.kind === "GRUB";
    const edgeY = top ? this.edges.top : this.edges.bottom;
    const inward = top ? -2 : 2;
    this.context.broker.publish(GameEvent.TELEGRAPH_STARTED, {
      id,
      kind: TelegraphKind.SPAWN_WARNING,
      originX: o.laneX,
      originY: edgeY,
      targetX: o.laneX,
      targetY: edgeY + inward,
      duration: lead,
      variant: damaging ? "THORNWEB" : "GAUZE",
      width: o.kind === "CLIMBER" ? PACING_RUNTIME.CLIMBER.WIDTH : PACING_RUNTIME.GRUB.WIDTH,
      demo: false,
      lockAt: 0
    });
    this.context.broker.publish("wp3:SPAWN_WARNING", {
      id,
      role: damaging ? "HAZARD" : "PERCH",
      kind: o.kind,
      edge: top ? "TOP" : "BOTTOM",
      wall: o.kind === "CLIMBER" ? o.wall : 0,
      x: o.laneX,
      y: edgeY,
      duration: lead
    });
    this.debug(`warn ${o.kind}${o.spikedSide !== "NONE" ? " spiked " + o.spikedSide : ""} x ${o.laneX.toFixed(1)}`);
  }

  private spawnOrder(o: SpawnOrder, now: number): void {
    o.active = false;
    const e = this.ledger.find("HAZARD", o.warningId);
    const phase = Math.min(3, Math.max(1, this.er.phase)) as 1 | 2 | 3;
    const entity =
      o.kind === "CLIMBER"
        ? this.climbers.spawn(o.wall === 1 ? 1 : -1, phase, o.yOffset)
        : this.grubs.spawn(o.laneX, o.spikedSide, phase, 1 + (WaveCatalog.pickIndex(100) / 100) * PACING_RUNTIME.GRUB.HEIGHT_JITTER);
    if (entity < 0) {
      this.ledger.remove(e);
      this.context.broker.publish(GameEvent.TELEGRAPH_RESOLVED, { id: o.warningId, outcome: "CANCELLED" });
      return;
    }
    if (e) e.entity = entity;
    this.context.broker.publish(GameEvent.TELEGRAPH_RESOLVED, { id: o.warningId, outcome: "FIRED" });
    const damaging = o.kind === "CLIMBER" || o.spikedSide !== "NONE";
    this.context.broker.publish("wp3:HAZARD_SPAWNED", {
      id: entity,
      kind: o.kind,
      role: damaging ? "HAZARD" : "PERCH",
      x: o.laneX,
      y: o.kind === "CLIMBER" ? this.edges.bottom : this.edges.top,
      caged: false
    });
    if (o.kind === "CLIMBER" && !this.firstClimberDone) {
      this.firstClimberDone = true;
      if (o.firstClimber) this.context.broker.publish("wp3:TIP", { id: "CLIMBER_TIP", text: "CLIMBERS: HOP AWAY" });
    }
    void now;
  }

  /** Cancels every pending order (warned ones resolve CANCELLED and leave the ledger). */
  private cancelOrders(): void {
    for (let i = 0; i < this.orders.length; i++) {
      const o = this.orders[i];
      if (!o.active) continue;
      o.active = false;
      if (o.warningId >= 0) {
        this.ledger.remove(this.ledger.find("HAZARD", o.warningId));
        this.context.broker.publish(GameEvent.TELEGRAPH_RESOLVED, { id: o.warningId, outcome: "CANCELLED" });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Lanterns (heal economy)
  // ---------------------------------------------------------------------------

  private processLantern(now: number): void {
    const L = this.lantern;
    if (L.active) {
      if (now - L.warningAt >= PACING.SPAWN.WARNING_LEAD) this.spawnLantern(now);
      return;
    }
    const er = this.er;
    const hueBusy = !!this.ledger.bossLive() && this.damagingInBand() > 1;
    const allowed = er.state === "PHASE" && !er.crescendo && er.spawnsAllowed && this.screenOwnerTelegraph < 0;
    const req = this.heal.next(now, this.playerHp, this.playerMaxHp, er.difficulty, er.crescendo, this.breatherEnds, hueBusy, allowed);
    if (req) this.startLanternWarning(req, now);
  }

  private requestGift(): void {
    const req = this.heal.gift(this.playerHp, this.playerMaxHp, this.er.difficulty);
    if (req && !this.lantern.active) this.startLanternWarning(req, this.now());
  }

  private startLanternWarning(req: HealRequest, now: number): void {
    const x = this.pickLanternLane(req.nearPlayerWall, now);
    if (Number.isNaN(x)) return;
    const L = this.lantern;
    L.active = true;
    L.warningId = this.nextWarningId++;
    L.warningAt = now;
    L.x = x;
    L.req.kind = req.kind;
    L.req.caged = req.caged;
    L.req.bonus = req.bonus;
    L.req.nearPlayerWall = req.nearPlayerWall;
    // Reserve the lane through the warning so no grub takes it.
    this.lanes.reserveLane(LaneMap.laneOf(x), now, now + PACING.SPAWN.WARNING_LEAD + 1, L.warningId);
    this.context.broker.publish("wp3:SPAWN_WARNING", {
      id: L.warningId,
      role: "HEAL",
      kind: "LANTERN",
      edge: "BOTTOM",
      wall: 0,
      x,
      y: this.edges.bottom,
      duration: PACING.SPAWN.WARNING_LEAD
    });
    this.debug(`warn LANTERN ${req.kind}${req.caged ? " caged" : ""} x ${x.toFixed(1)}`);
  }

  private pickLanternLane(nearWall: boolean, now: number): number {
    const maxX = PACING_RUNTIME.LANTERN_LANE_MAX_X;
    const horizon = now + PACING.SPAWN.WARNING_LEAD + 4;
    let best = Number.NaN;
    let bestScore = Infinity;
    let seen = 0;
    for (let i = 0; i < LaneMap.laneCount; i++) {
      const lx = LaneMap.laneX(i);
      if (Math.abs(lx) > maxX + 0.01) continue;
      if (!this.lanes.laneFree(i, now, horizon)) continue;
      if (nearWall) {
        const score = Math.abs(lx - this.playerSide * maxX);
        if (score < bestScore) {
          bestScore = score;
          best = lx;
        }
      } else {
        seen++;
        if (WaveCatalog.pickIndex(seen) === 0) best = lx;
      }
    }
    return best;
  }

  private spawnLantern(now: number): void {
    const L = this.lantern;
    L.active = false;
    this.lanes.release(L.warningId);
    const id = this.lanterns.spawn(L.x, L.req.kind, L.req.caged, L.req.bonus);
    if (id < 0) return;
    this.heal.spawned(L.req.kind);
    const e = this.ledger.add("LANTERN", L.warningId, L.req.caged ? PACING_RUNTIME.COST.LANTERN_CAGED : PACING_RUNTIME.COST.LANTERN, L.req.caged, now);
    if (e) e.entity = id;
    this.context.broker.publish(GameEvent.HEAL_SPAWNED, { kind: L.req.kind, caged: L.req.caged });
    this.context.broker.publish("wp3:HAZARD_SPAWNED", { id, kind: "LANTERN", role: "HEAL", x: L.x, y: this.edges.bottom, caged: L.req.caged });
  }

  // ---------------------------------------------------------------------------
  // Purges
  // ---------------------------------------------------------------------------

  /** 03 §6.2 / §4.4 / §6.4 / §6.5: armed bugs (or everything) leave; pending warnings cancel. */
  public purge(reason: "PHASE" | "CRESCENDO" | "DEATH" | "DEFEAT" | "OVERDUE", all: boolean): void {
    this.cancelOrders();
    const n = this.climbers.purge(all) + this.grubs.purge(all);
    if (all) {
      this.lanterns.sendAllAway();
      if (this.lantern.active) {
        this.lantern.active = false;
        this.lanes.release(this.lantern.warningId);
      }
    }
    this.maintainLedger(this.now());
    this.context.broker.publish(GameEvent.HAZARD_PURGED, { reason });
    this.debug(`purge ${reason} (${n})`);
  }

  /** GO_AND_CLEAR (03 §7.3): cancel warnings, then drop unarmed / off-band bugs until `cost` fits. */
  public clearRoom(cost: number): void {
    this.cancelOrders();
    this.maintainLedger(this.now());
    if (this.ledger.total + cost > this.budget) {
      const before = this.ledger.total;
      this.grubs.purgeUnarmedOrOffBand(this.playerY, PACING.COMBAT_BAND);
      this.climbers.purgeOffBand(this.playerY, PACING.COMBAT_BAND);
      this.maintainLedger(this.now());
      if (this.ledger.total < before) this.context.broker.publish(GameEvent.HAZARD_PURGED, { reason: "OVERDUE" });
    }
  }

  // ---------------------------------------------------------------------------
  // Near misses (stress, §7.7)
  // ---------------------------------------------------------------------------

  private checkNearMisses(): void {
    const store = this.context.stores.get<ProjectileComponent>("projectile");
    store.forEach(this.nearMissVisitor);
  }

  private visitProjectile(id: number, p: ProjectileComponent): void {
    if (!p.isActive || p.isStuck || p.variant !== "THORNWEB") return;
    const t = this.context.stores.get<TransformComponent>("transform").get(id);
    if (!t) return;
    const dx = t.x - this.playerX;
    const dy = t.y - this.playerY;
    const r = PACING.STRESS.NEAR_MISS_DIST + 0.9 + ARENA_CONFIG.ENTITY.PLAYER_RADIUS;
    if (dx * dx + dy * dy > r * r) return;
    for (let i = 0; i < this.nearMissIds.length; i++) if (this.nearMissIds[i] === id) return;
    this.nearMissIds[this.nearMissCursor] = id;
    this.nearMissCursor = (this.nearMissCursor + 1) % this.nearMissIds.length;
    if (this.now() - this.lastHurtAt > 0.3) this.stress.nearMiss();
  }

  // ---------------------------------------------------------------------------

  public gateWaitingSince = Number.NaN;
  public gateLastAskAt = -Infinity;

  public reset(): void {
    this.ledger.clear();
    this.lanes.clear();
    this.stress.reset();
    this.waves.reset();
    this.heal.reset();
    for (let i = 0; i < this.orders.length; i++) this.orders[i].active = false;
    this.lantern.active = false;
    this.beat = "BUILD";
    this.beatTime = 0;
    this.beatDuration = Infinity;
    this.beatMult = 1;
    this.buildRamp = 0;
    this.doubleHurt = false;
    this.hitLullUntil = this.hurtNoTelegraphUntil = this.hurtNoSpawnUntil = -Infinity;
    this.iframeGraceUntil = this.trapUntil = this.firstTelegraphAt = -Infinity;
    this.lastThreatStartAt = this.spawnFreezeUntil = this.breatherEnds = this.lastHurtAt = -Infinity;
    this.lastThreatGroup = -1;
    this.lastDamagingAttackAt = this.now();
    this.screenOwnerTelegraph = -1;
    this.firstClimberDone = false;
    this.intensity = 0;
    this.gateWaitingSince = Number.NaN;
    this.intensityBySecond.fill(-1);
    this.segmentBySecond.fill(0);
    this.nearMissIds.fill(-1);
  }

  /** For the gate and the debug overlay. */
  public describeLedger(out: string[]): string[] {
    out.length = 0;
    const entries = this.ledger.entries;
    for (let i = 0; i < entries.length; i++) {
      const e: LedgerEntry = entries[i];
      if (!e.active) continue;
      out.push(`${e.kind === "BOSS" ? e.attack : e.kind} ${e.cost.toFixed(1)}${e.damaging ? "!" : ""}${e.entity < 0 && e.kind !== "BOSS" ? " (warning)" : ""}`);
    }
    return out;
  }

  public dispose(): void {
    this.tracker.clear();
  }
}

/** Kinds that the gate treats as reactions (03 §5.8): they skip the budget, still charged. */
export function isReaction(kind: WeaverAttackKind): boolean {
  return kind === "WHIFF_PUNISH" || kind === "COUNTER_LUNGE" || kind === "SHOCKWAVE";
}
