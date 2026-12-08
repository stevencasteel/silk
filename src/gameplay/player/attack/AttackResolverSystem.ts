/**
 * Strike resolution (01 §7.1), Collision band, before CollisionResolution.
 * Runs only while the attack phase is LOOSE or STRIKE: it reads the phase
 * directly (no hitbox flag toggled a tick late), so the very first LOOSE tick
 * has an active hit test.
 *
 *   1. Web shots crossed by this tick's segment are SHREDDED (r 0.9): no trap,
 *      no damage, the strike keeps 90% of its speed. Evaluated first.
 *   2. Swept circles against the Weaver in relative motion (this tick's
 *      positions): spinneret (abdomen tip, r 1.1) and body (r 4.4, +1.0 on
 *      the run's first strike). CRIT when the spinneret contact is no later
 *      than the body contact + CRIT_TIE_EPS.
 *   3. HIT: the cocoon is placed at the swept contact point (no teleport to
 *      the surface), damage = round((base + perfect) × (1 + 0.1c) × vulnMult)
 *      with the phase clamp (03 E3), velocity reflected about the contact
 *      normal × 0.4 (min 18), chain updated. INVULNERABLE: a GLANCE that
 *      deals 0, starts no shockwave and keeps the chain.
 *   4. MISS: timeout (STRIKE_MAX_TIME), a side wall, or moving away from the
 *      anchor more than STRIKE_PASS_DIST past it. PLAYER_WHIFFED (boss punish).
 *
 * Damage leaves as DAMAGE_REQUEST {source PLAYER_STRIKE, zone}; HealthSystem
 * applies it in the same tick (KinematicCommit flushes commands). Owner: WP1.
 */
import type { ISystem, IInitializable, IDisposable } from "../../../contracts/ISystem";
import { SystemPhase } from "../../../contracts/SystemPhase";
import type { SystemContext } from "../../../core/engine/SystemContext";
import { GameEvent } from "../../../core/events/GameEvents";
import type { StrikeOutcome } from "../../../contracts/Readouts";
import { ATTACK } from "../../../core/config/attack";
import { ARENA_CONFIG } from "../../../core/engine/ArenaConfig";
import { SpatialPartitionService } from "../../../core/engine/SpatialPartitionService";
import type {
  HealthComponent,
  KinematicTargetComponent,
  KinematicVelocityComponent,
  ProjectileComponent,
  TransformComponent,
  TraversalStateComponent
} from "../../../core/ecs/Components";
import { getWeaverAbdomenTip } from "../../../core/utils/EngineUtils";
import type { AttackStateSystem } from "./AttackStateSystem";
import {
  applyPhaseClamp,
  isStrikeActive,
  phaseThresholdsHp,
  resolveSwept,
  segmentTouchesCircle,
  spinneretRadius,
  strikeDamage,
  vulnMultOf,
  type BossSnapshot,
  type PhaseClampResult,
  type Point2,
  type SweptHit
} from "./AttackTuning";

/** Web shot hit radius (01 §7.1). */
const SHOT_RADIUS = 0.9;
/** A shredded shot never traps for this long (sim s), even if its owner has not pooled it yet. */
const SHRED_IGNORE_TIME = 1.5;

const shredded = new Map<number, number>();

/** True when `projectileId` was shredded by a strike within SHRED_IGNORE_TIME (CollisionResolution skips it). */
export function wasRecentlyShredded(projectileId: number, simTime: number): boolean {
  const until = shredded.get(projectileId);
  return until !== undefined && until > simTime;
}

export class AttackResolverSystem implements ISystem, IInitializable, IDisposable {
  readonly phase = SystemPhase.Collision;

  private readonly p0: Point2 = { x: 0, y: 0 };
  private readonly p1: Point2 = { x: 0, y: 0 };
  private readonly snap: Required<BossSnapshot> = {
    x: 0, y: 0, vx: 0, vy: 0, spinneretX: 0, spinneretY: 0,
    prevX: 0, prevY: 0, prevSpinneretX: 0, prevSpinneretY: 0, bodyR: ATTACK.BODY_RADIUS, spinR: ATTACK.SPINNERET_RADIUS
  };
  private readonly hit: SweptHit = { hit: false, outcome: "MISS", t: 1, x: 0, y: 0, nx: 0, ny: 0 };
  private readonly thresholds: number[] = [];
  private readonly clamp: PhaseClampResult = { damage: 0, phaseBreak: false, thresholdHp: Number.NaN };
  private unsubscribe: (() => void) | null = null;

  constructor(
    private readonly context: SystemContext,
    private readonly controller: AttackStateSystem
  ) {}

  public init(): void {
    this.unsubscribe = this.context.broker.subscribe(GameEvent.GAME_RESET, () => shredded.clear());
  }

  public dispose(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    shredded.clear();
  }

  public update(dt: number): void {
    const ctx = this.context;
    const a = this.controller.attack;
    if (!a || !isStrikeActive(a)) return;
    const pid = ctx.refs.player;
    const target = ctx.stores.get<KinematicTargetComponent>("target").get(pid);
    const vel = ctx.stores.get<KinematicVelocityComponent>("velocity").get(pid);
    const trav = ctx.stores.get<TraversalStateComponent>("traversal").get(pid);
    if (!target || !vel || !trav) return;

    this.p0.x = a.prevX;
    this.p0.y = a.prevY;
    this.p1.x = target.x;
    this.p1.y = target.y;

    this.shredWebs(a.speed, vel);

    const wid = ctx.refs.weaver;
    const wHealth = ctx.stores.get<HealthComponent>("health").get(wid);
    if (wHealth && wHealth.current > 0 && this.fillSnapshot(a.firstStrikeOfRun)) {
      resolveSwept(this.p0, this.p1, this.snap, dt, this.hit);
      if (this.hit.hit) {
        this.onHit(this.hit.outcome, target, vel, wHealth);
        return;
      }
    }

    // MISS checks (01 §3 STRIKE row).
    const limit = ARENA_CONFIG.HORIZONTAL.WALL_LIMIT_X;
    const ceiling = SpatialPartitionService.CEILING_Y - ARENA_CONFIG.ENTITY.PLAYER_HALF_HEIGHT;
    let miss = a.phase === "STRIKE" && a.phaseTime >= ATTACK.STRIKE_MAX_TIME;
    if (!miss && (Math.abs(target.x) >= limit - 1e-3 || target.y >= ceiling)) miss = true;
    if (!miss && a.phase === "STRIKE") {
      const rx = target.x - this.snap.spinneretX;
      const ry = target.y - this.snap.spinneretY;
      const dist = Math.sqrt(rx * rx + ry * ry);
      if (dist > ATTACK.STRIKE_PASS_DIST && vel.x * rx + vel.y * ry > 0) miss = true;
    }
    if (miss) this.onMiss(target, vel);
  }

  /** Weaver body + spinneret at the start (transform) and end (kinematic target) of this tick. */
  private fillSnapshot(firstStrike: boolean): boolean {
    const ctx = this.context;
    const wid = ctx.refs.weaver;
    const wTrans = ctx.stores.get<TransformComponent>("transform").get(wid);
    if (!wTrans) return false;
    const wTarget = ctx.stores.get<KinematicTargetComponent>("target").get(wid);
    const s = this.snap;
    const r = ARENA_CONFIG.ENTITY.WEAVER_RADIUS * (wTrans.scaleX || 1);
    s.prevX = wTrans.x;
    s.prevY = wTrans.y;
    let tip = getWeaverAbdomenTip(wTrans.x, wTrans.y, wTrans.z, wTrans.qx, wTrans.qy, wTrans.qz, wTrans.qw, r);
    s.prevSpinneretX = tip.x;
    s.prevSpinneretY = tip.y;
    s.x = wTarget ? wTarget.x : wTrans.x;
    s.y = wTarget ? wTarget.y : wTrans.y;
    tip = getWeaverAbdomenTip(s.x, s.y, wTrans.z, wTrans.qx, wTrans.qy, wTrans.qz, wTrans.qw, r);
    s.spinneretX = tip.x;
    s.spinneretY = tip.y;
    s.spinR = spinneretRadius(ctx.runtime.settings);
    s.bodyR = ATTACK.BODY_RADIUS + (firstStrike ? ATTACK.ONBOARD_BODY_BONUS : 0);
    return true;
  }

  private shredWebs(speed: number, vel: KinematicVelocityComponent): void {
    const ctx = this.context;
    const a = this.controller.attack;
    if (!a) return;
    const projectiles = ctx.stores.get<ProjectileComponent>("projectile");
    const transforms = ctx.stores.get<TransformComponent>("transform");
    const now = ctx.runtime.clock.simTime;
    for (const [id, pc] of projectiles.entries()) {
      if (!pc.isActive || pc.isStuckOnWall || pc.isCharging || pc.isTrappingPlayer) continue;
      if (wasRecentlyShredded(id, now)) continue;
      const pt = transforms.get(id);
      if (!pt || !segmentTouchesCircle(this.p0, this.p1, pt.x, pt.y, SHOT_RADIUS)) continue;
      shredded.set(id, now + SHRED_IGNORE_TIME);
      a.speed = speed * ATTACK.WEB_SHRED_SPEED_KEEP;
      speed = a.speed;
      vel.x = a.dirX * a.speed;
      vel.y = a.dirY * a.speed;
      const wasThorn = pc.isRed === true || (pc as ProjectileComponent & { variant?: string }).variant === "THORNWEB";
      ctx.broker.publish(GameEvent.WEB_SHREDDED, { projectileId: id, x: pt.x, y: pt.y, wasThorn });
      this.controller.callout("SHREDDED");
    }
  }

  private onHit(
    outcome: StrikeOutcome,
    target: KinematicTargetComponent,
    vel: KinematicVelocityComponent,
    wHealth: HealthComponent
  ): void {
    const ctx = this.context;
    const a = this.controller.attack;
    if (!a) return;
    const h = this.hit;
    const mult = vulnMultOf(ctx.runtime.weaverReadout.vuln);
    const chainUsed = this.controller.chainForHit(a);
    const raw = strikeDamage(outcome, a.releasedPerfect, chainUsed, mult);
    phaseThresholdsHp(wHealth.max, this.thresholds);
    const damage = applyPhaseClamp(wHealth.current, raw, this.thresholds, this.clamp);
    const phaseBreak = damage > 0 && this.clamp.phaseBreak;
    const killing = damage > 0 && wHealth.current - damage <= 0;

    // Contact point, then the rebound: reflect about the normal, ×0.4, min 18 u/s.
    target.x = h.x;
    target.y = h.y;
    const vx = a.dirX * a.speed;
    const vy = a.dirY * a.speed;
    const dot = vx * h.nx + vy * h.ny;
    let rx = (vx - 2 * dot * h.nx) * ATTACK.REBOUND_MULT;
    let ry = (vy - 2 * dot * h.ny) * ATTACK.REBOUND_MULT;
    const rs = Math.sqrt(rx * rx + ry * ry);
    if (rs < ATTACK.REBOUND_MIN) {
      if (rs > 1e-4) {
        rx *= ATTACK.REBOUND_MIN / rs;
        ry *= ATTACK.REBOUND_MIN / rs;
      } else {
        rx = h.nx * ATTACK.REBOUND_MIN;
        ry = h.ny * ATTACK.REBOUND_MIN;
      }
    }
    vel.x = rx;
    vel.y = ry;

    if (mult > 0) this.controller.onStrikeHit(a);
    else a.firstStrikeOfRun = false;
    this.controller.setPhase(a, "HIT");

    ctx.broker.publish(GameEvent.ATTACK_RESOLVED, {
      outcome,
      perfect: a.releasedPerfect,
      damage,
      chain: a.chain,
      x: h.x,
      y: h.y,
      nx: h.nx,
      ny: h.ny,
      killing,
      vulnMult: mult,
      phaseBreak
    });
    if (damage > 0) {
      ctx.commands.dispatch({
        type: "DAMAGE_REQUEST",
        targetId: ctx.refs.weaver,
        amount: damage,
        source: "PLAYER_STRIKE",
        zone: outcome === "CRIT" ? "SPINNERET" : "BODY",
        x: h.x,
        y: h.y,
        dirX: a.dirX,
        dirY: a.dirY
      });
      // Outcome callouts anchor at the contact point (04 U12).
      this.controller.callout(outcome === "CRIT" ? "HIT_CRIT" : "HIT_BODY", damage, h.x, h.y);
      if (a.releasedPerfect) this.controller.callout("PERFECT", ATTACK.DMG_PERFECT_BONUS, h.x, h.y);
      if (chainUsed >= 1) this.controller.callout("CHAIN", chainUsed + 1, h.x, h.y);
    }
  }

  private onMiss(target: KinematicTargetComponent, vel: KinematicVelocityComponent): void {
    const ctx = this.context;
    const a = this.controller.attack;
    if (!a) return;
    this.controller.onStrikeMiss(a);
    this.controller.setPhase(a, "MISS");
    ctx.broker.publish(GameEvent.PLAYER_WHIFFED, { x: target.x, y: target.y, vx: vel.x, vy: vel.y });
    ctx.broker.publish(GameEvent.ATTACK_RESOLVED, {
      outcome: "MISS",
      perfect: a.releasedPerfect,
      damage: 0,
      chain: 0,
      x: target.x,
      y: target.y,
      nx: 0,
      ny: 0,
      killing: false,
      vulnMult: vulnMultOf(ctx.runtime.weaverReadout.vuln),
      phaseBreak: false
    });
    this.controller.callout("MISSED");
  }
}
