/**
 * Weaver shots (owner WP2; 03 §5.1–5.2, §5.6, 02 §3.5).
 *
 * The Weaver's attack states drive shots through the shot API below
 * (`beginCharge` → `setCharge` → `fire`, `spawnRain`, `cancelCharge`,
 * `dissolveAll`); there is no shot counter and no `% 3` rule: the attack
 * passes the variant. THORNWEB costs 1 HP and never traps; GAUZE costs 0 HP
 * and cocoons the player (existing web-trap logic) with the anti-stunlock
 * rules: never fired at a trapped player (the selector), 1.5 s of web
 * immunity after an escape, web mass capped at 3.
 *
 * A strike passing through a shot shreds it: WP1's AttackResolver publishes
 * `WEB_SHREDDED` and this system returns the shot to the pool. Before WP1
 * lands, a LAUNCHING player touching a shot shreds it here (fallback).
 *
 * Publishes: WEAVER_SHOOT {variant, id} (fire), PLAYER_WEBBED, PROJECTILE_IMPACT.
 * Never writes shake, flash, light, sound or particles (FeedbackDirector,
 * AudioDirector and the VFX systems react to the events).
 */
import { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import { GameEvent } from "../../core/events/GameEvents";
import { SystemContext } from "../../core/engine/SystemContext";
import { EntityId } from "../../core/ecs/Entity";
import {
  TransformComponent,
  KinematicVelocityComponent,
  ProjectileComponent,
  TraversalStateComponent,
  CollisionStateComponent,
  InputIntentComponent,
  HurtboxComponent,
  HitboxComponent,
  WallBugComponent,
  SpikeBugComponent,
  HealthBugComponent,
  HealthComponent,
  AttackStateComponent
} from "../../core/ecs/Components";
import { ARENA_CONFIG } from "../../core/engine/ArenaConfig";
import { WEAVER_ENCOUNTER } from "../../core/config/encounter";
import { WEAVER_SHOTS } from "../../core/config/weaverAttacks";
import type { ShotVariant } from "../../contracts/GameplayTypes";
import { isStrikeActive } from "../player/attack/AttackTuning";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { ProjectilePool } from "./ProjectilePool";

export class ProjectileSystem implements ISystem {
  readonly phase = SystemPhase.Gameplay;
  private pool: ProjectilePool | null = null;
  private _tracker = new SubscriptionTracker();

  /** Seconds of web immunity left after an escape (03 §5.1 anti-stunlock). */
  private webImmunity = 0;
  private wasTrapped = false;

  private readonly shootPayload = {
    x: 0, y: 0, tx: 0, ty: 0, isRelease: true, variant: "GAUZE" as ShotVariant, id: 0
  };

  constructor(private context: SystemContext) {}

  public init(): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;
    this.pool = new ProjectilePool(
      this.context,
      scene,
      (id, side, x) => this.handleBoundaryHit(id, side, x),
      (otherId, projId) => this.handleOverlap(otherId, projId)
    );

    const broker = this.context.broker;
    this._tracker.add(broker.subscribe(GameEvent.GAME_RESET, () => this.resetAll()));
    this._tracker.add(broker.subscribe(GameEvent.GAME_OVER, () => this.dissolveAll()));
    this._tracker.add(broker.subscribe(GameEvent.GAME_WIN, () => this.dissolveAll()));
    this._tracker.add(
      broker.subscribe(GameEvent.WEB_SHREDDED, ({ projectileId }) => {
        const p = this.proj(projectileId);
        if (p && p.isActive) this.dissolve(projectileId, p);
      })
    );
    this._tracker.add(
      broker.subscribe(GameEvent.HAZARD_PURGED, ({ reason }) => {
        if (reason === "PHASE" || reason === "DEATH" || reason === "DEFEAT") this.dissolveAll();
      })
    );
  }

  // ===========================================================================
  // Shot API (called by the Weaver's attack states)
  // ===========================================================================

  /** A charge ball grows at the spinneret for `attackId` (harmless until fired). */
  public beginCharge(attackId: number, x: number, y: number): void {
    if (!this.pool) return;
    if (this.findCharging(attackId) !== -1) return;
    const id = this.pool.acquire(x, y);
    if (id === -1) return;
    const p = this.proj(id)!;
    p.isCharging = true;
    p.attackId = attackId;
    p.charge01 = 0;
    const slot = this.pool.slot(id);
    if (slot) this.pool.visuals.setLook(slot, "CHARGE");
  }

  /** Every tick of a wind-up: charge progress, spinneret position and (after the reveal) the variant. */
  public setCharge(attackId: number, charge01: number, x: number, y: number, reveal: ShotVariant | null): void {
    const id = this.findCharging(attackId);
    if (id === -1 || !this.pool) return;
    const p = this.proj(id)!;
    p.charge01 = Math.max(0, Math.min(1, charge01));
    p.lifeTime = 0;
    const t = this.trans(id)!;
    t.x = x;
    t.y = y;
    const s = Math.max(0.001, p.charge01);
    t.scaleX = s;
    t.scaleY = s;
    t.scaleZ = s;
    if (reveal && !p.revealed) {
      p.revealed = true;
      p.variant = reveal;
    }
    const slot = this.pool.slot(id);
    if (slot) this.pool.visuals.setLook(slot, p.revealed ? (p.variant === "THORNWEB" ? "THORN" : "GAUZE") : "CHARGE");
  }

  /** The wind-up was interrupted or cancelled: the ball dissolves (no damage). */
  public cancelCharge(attackId: number): void {
    const id = this.findCharging(attackId);
    if (id === -1) return;
    this.dissolve(id, this.proj(id)!);
  }

  /**
   * Fires one shot. With `fromCharge` the attack's charge ball (if any) is
   * the projectile (it fires at exactly 100%, 03 §5.1); otherwise a new shot
   * appears at (x, y). Returns the entity id (-1 if the pool refused).
   */
  public fire(
    attackId: number,
    x: number,
    y: number,
    dirX: number,
    dirY: number,
    speed: number,
    variant: ShotVariant,
    fromCharge: boolean
  ): EntityId {
    if (!this.pool) return -1;
    let id = fromCharge ? this.findCharging(attackId) : -1;
    if (id === -1) id = this.pool.acquire(x, y);
    if (id === -1) return -1;
    const p = this.proj(id)!;
    p.isCharging = false;
    p.attackId = attackId;
    p.variant = variant;
    p.revealed = true;
    p.lifeTime = 0;
    const t = this.trans(id)!;
    this.pool.place(t, x, y, 1);
    this.launch(id, p, dirX, dirY, speed);

    const slot = this.pool.slot(id);
    if (slot) this.pool.visuals.setLook(slot, variant === "THORNWEB" ? "THORN" : "GAUZE");

    const sp = this.shootPayload;
    sp.x = x;
    sp.y = y;
    sp.tx = x + dirX * 10;
    sp.ty = y + dirY * 10;
    sp.isRelease = true;
    sp.variant = variant;
    sp.id = attackId;
    this.context.broker.publish(GameEvent.WEAVER_SHOOT, sp);
    return id;
  }

  /** One WEB_RAIN drop falling straight down from (x, y). */
  public spawnRain(attackId: number, x: number, y: number, speed: number, variant: ShotVariant): void {
    if (!this.pool) return;
    const id = this.pool.acquire(x, y);
    if (id === -1) return;
    const p = this.proj(id)!;
    p.attackId = attackId;
    p.variant = variant;
    p.revealed = true;
    p.isRain = true;
    this.pool.place(this.trans(id)!, x, y, 1);
    this.launch(id, p, 0, -1, speed);
    const slot = this.pool.slot(id);
    if (slot) this.pool.visuals.setLook(slot, variant === "THORNWEB" ? "THORN" : "GAUZE");
  }

  /** Shots of `attackId` still in flight (ledger: an attack resolves when its shots do). */
  public liveCount(attackId: number): number {
    if (!this.pool) return 0;
    let n = 0;
    const ids = this.pool.getEntities();
    for (let i = 0; i < ids.length; i++) {
      const p = this.proj(ids[i]);
      if (p && p.isActive && p.attackId === attackId && !p.isStuck && !p.isTrappingPlayer && p.dissolveTimer <= 0) n++;
    }
    return n;
  }

  /** Live shots dissolve into strands over 0.3 s, harmless (03 §6.2 purge). */
  public dissolveAll(): void {
    if (!this.pool) return;
    const ids = this.pool.getEntities();
    for (let i = 0; i < ids.length; i++) {
      const p = this.proj(ids[i]);
      if (p && p.isActive && !p.isTrappingPlayer && p.dissolveTimer <= 0) this.dissolve(ids[i], p);
    }
  }

  /** True during the 1.5 s web immunity after an escape (GATHER and shots read it). */
  public isWebImmune(): boolean {
    return this.webImmunity > 0;
  }

  // ===========================================================================
  // Collision callbacks
  // ===========================================================================

  private handleBoundaryHit(id: EntityId, side: "LEFT" | "RIGHT", currentX: number): void {
    const p = this.proj(id);
    if (!p || !p.isActive || p.isStuck || p.isTrappingPlayer || p.isCharging || p.dissolveTimer > 0) return;
    const t = this.trans(id);
    const col = this.context.stores.get<CollisionStateComponent>("collisionState").get(id);
    const v = this.vel(id);
    if (!t) return;
    p.isStuck = true;
    p.isStuckOnWall = true;
    p.stuckTime = 0;
    const x = Math.sign(currentX) * (ARENA_CONFIG.HORIZONTAL.PLAY_AREA_HALF_WIDTH - 0.05);
    this.flatten(t, x, t.y);
    if (v) {
      v.x = 0;
      v.y = 0;
    }
    if (col) {
      col.isWallClinging = true;
      col.wallNormalX = side === "RIGHT" ? -1 : 1;
      col.lastHitType = "WALL";
      col.hitPointX = t.x;
      col.hitPointY = t.y;
    }
    this.setStuckLook(id, p);
    this.context.broker.publish(GameEvent.PROJECTILE_IMPACT, { x: t.x, y: t.y, isWall: true });
  }

  private handleOverlap(otherId: EntityId, projId: EntityId): void {
    const ctx = this.context;
    if (otherId !== ctx.refs.player) return;
    const p = this.proj(projId);
    const t = this.trans(projId);
    const pT = this.trans(otherId);
    if (!p || !t || !pT || !p.isActive) return;
    if (p.isCharging || p.isTrappingPlayer || p.isStuck || p.dissolveTimer > 0) return;
    const pHealth = ctx.stores.get<HealthComponent>("health").get(otherId);
    if (pHealth && pHealth.current <= 0) return;

    const trav = ctx.stores.get<TraversalStateComponent>("traversal").get(otherId);
    const attack = ctx.stores.get<AttackStateComponent>("attackState").get(otherId);

    // A strike passing through a shot shreds it (01 §7.1). WP1's resolver
    // normally gets there first (WEB_SHREDDED); this is the pre-WP1 path.
    if ((attack && isStrikeActive(attack)) || (trav && trav.state === "LAUNCHING")) {
      this.context.broker.publish(GameEvent.PROJECTILE_IMPACT, { x: t.x, y: t.y, isWall: false });
      this.dissolve(projId, p);
      return;
    }

    const v = this.vel(projId);
    let dirX = pT.x - t.x;
    let dirY = pT.y - t.y;
    if (v) {
      const s = Math.hypot(v.x, v.y);
      if (s > 0.1) {
        dirX = v.x / s;
        dirY = v.y / s;
      }
    }
    const dl = Math.hypot(dirX, dirY) || 1;
    dirX /= dl;
    dirY /= dl;

    if (p.variant === "THORNWEB") {
      ctx.commands.dispatch({
        type: "DAMAGE_REQUEST",
        targetId: otherId,
        amount: 1,
        source: "THORNWEB",
        knockbackX: dirX * WEAVER_SHOTS.THORN_KNOCKBACK,
        knockbackY: dirY * WEAVER_SHOTS.THORN_KNOCKBACK
      });
      ctx.broker.publish(GameEvent.PROJECTILE_IMPACT, { x: t.x, y: t.y, isWall: false, hitPlayer: true });
      this.dissolve(projId, p, 0.12);
      return;
    }

    // GAUZE: 0 HP, traps. Immune for 1.5 s after an escape (anti-stunlock).
    if (this.webImmunity > 0 || !trav) return;
    const already = !!trav.isWebTrapped;
    if (already) {
      const mass = Math.min(WEAVER_ENCOUNTER.WEB_MASS_MAX, (trav.webMass || 1) + 1);
      trav.webMass = mass;
      trav.escapeRequired = WEAVER_SHOTS.ESCAPE_BASE + (mass - 1) * WEAVER_SHOTS.ESCAPE_PER_LAYER;
      trav.escapeProgress = Math.max(0, (trav.escapeProgress || 0) - 1);
      this.push(otherId, dirX, dirY, WEAVER_SHOTS.GAUZE_PUSH_STACK);
      ctx.broker.publish(GameEvent.PROJECTILE_IMPACT, { x: t.x, y: t.y, isWall: false, hitPlayer: true });
      ctx.broker.publish(GameEvent.PLAYER_WEBBED, { mass, x: t.x, y: t.y, dirX, dirY });
      this.dissolve(projId, p, 0.12);
      return;
    }

    trav.state = "AIRBORNE";
    trav.wallDir = 0;
    trav.wallNormalX = 0;
    trav.wallNormalY = 0;
    trav.stickyEntityId = -1;
    trav.isWebTrapped = true;
    trav.webMass = 1;
    trav.escapeProgress = 0;
    trav.escapeRequired = WEAVER_SHOTS.ESCAPE_BASE;
    trav.webFlashTimer = 0;
    const input = ctx.stores.get<InputIntentComponent>("input").get(otherId);
    let startDir: "UP" | "DOWN" | "LEFT" | "RIGHT" | "" = "";
    if (input) {
      if (input.x < -0.1) startDir = "LEFT";
      else if (input.x > 0.1) startDir = "RIGHT";
      else if (input.y > 0.1) startDir = "UP";
      else if (input.y < -0.1) startDir = "DOWN";
    }
    trav.lastEscapeDirection = startDir;
    p.isTrappingPlayer = true;
    this.wasTrapped = true;
    if (v) {
      v.x = 0;
      v.y = 0;
    }
    const slot = this.pool?.slot(projId);
    if (slot) this.pool!.visuals.setLook(slot, "TRAPPED");
    this.push(otherId, dirX, dirY, WEAVER_SHOTS.GAUZE_PUSH);
    ctx.broker.publish(GameEvent.PROJECTILE_IMPACT, { x: t.x, y: t.y, isWall: false, hitPlayer: true });
    ctx.broker.publish(GameEvent.PLAYER_WEBBED, { mass: 1, x: t.x, y: t.y, dirX, dirY });
  }

  // ===========================================================================
  // Tick
  // ===========================================================================

  public update(dt: number): void {
    const pool = this.pool;
    if (!pool) return;
    const ctx = this.context;
    const transforms = ctx.stores.get<TransformComponent>("transform");
    const projStore = ctx.stores.get<ProjectileComponent>("projectile");
    const simTime = ctx.runtime.clock.simTime;
    const reducedMotion = ctx.runtime.settings.reducedMotionEffective;

    const pTrav = ctx.stores.get<TraversalStateComponent>("traversal").get(ctx.refs.player);
    const trapped = !!(pTrav && pTrav.isWebTrapped);
    if (this.wasTrapped && !trapped) this.webImmunity = WEAVER_ENCOUNTER.WEB_IMMUNITY_AFTER_ESCAPE;
    this.wasTrapped = trapped;
    if (this.webImmunity > 0) this.webImmunity = Math.max(0, this.webImmunity - dt);

    // The cocoon's hurt/hit radius swells with web mass (existing trap feel).
    const pHurt = ctx.stores.get<HurtboxComponent>("hurtbox").get(ctx.refs.player);
    const pHit = ctx.stores.get<HitboxComponent>("hitbox").get(ctx.refs.player);
    const r = ARENA_CONFIG.ENTITY.PLAYER_RADIUS * (trapped ? 1 + ((pTrav?.webMass ?? 1) - 1) * 0.8 : 1);
    if (pHurt) pHurt.radius = r;
    if (pHit) pHit.radius = r;

    const scroll = ctx.runtime.currentScrollSpeed;
    const ids = pool.getEntities();
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const p = projStore.get(id);
      const slot = pool.slot(id);
      if (!p || !slot) continue;
      if (!p.isActive) {
        // Bug systems may deactivate a stuck shot directly: keep the look in sync.
        if (slot.look !== "HIDDEN") pool.visuals.setLook(slot, "HIDDEN");
        continue;
      }
      const t = transforms.get(id);
      if (!t) continue;
      p.lifeTime += dt;

      if (p.dissolveTimer > 0) {
        p.dissolveTimer -= dt;
        const shrink = Math.exp(-dt * 12);
        t.scaleX = Math.max(0.001, (t.scaleX ?? 1) * shrink);
        t.scaleY = Math.max(0.001, (t.scaleY ?? 1) * shrink);
        t.scaleZ = Math.max(0.001, (t.scaleZ ?? 1) * shrink);
        const v = this.vel(id);
        if (v) {
          const drag = Math.exp(-dt * 10);
          v.x *= drag;
          v.y *= drag;
        }
        if (p.dissolveTimer <= 0) pool.release(id);
        continue;
      }

      if (p.isCharging) {
        // Orphaned charge (the attack state stopped feeding it): dissolve.
        if (p.lifeTime > 0.25) this.dissolve(id, p);
        continue;
      }

      if (p.isTrappingPlayer) {
        this.updateTrap(id, p, t, dt);
        continue;
      }

      if (p.isStuckToBug && p.stickyEntityId !== undefined) {
        const bugT = transforms.get(p.stickyEntityId);
        if (!bugT) {
          pool.release(id);
          continue;
        }
        p.stuckTime += dt;
        t.x = bugT.x + (p.stickyOffsetX || 0);
        t.y = bugT.y + (p.stickyOffsetY || 0);
        t.prevX = bugT.prevX + (p.stickyOffsetX || 0);
        t.prevY = bugT.prevY + (p.stickyOffsetY || 0);
        continue;
      }

      if (p.isStuckOnWall) {
        p.stuckTime += dt;
        t.y -= scroll * dt;
        if (t.y < WEAVER_SHOTS.OFFSCREEN_MIN_Y) pool.release(id);
        continue;
      }

      // In flight.
      if (this.collideBugs(id, p, t)) continue;
      const v = this.vel(id);
      if (v) {
        const s = Math.hypot(v.x, v.y);
        if (s > 0.1) this.orient(t, v.x / s, v.y / s);
        // Gentle stretch along the travel axis (local Y) with speed.
        const stretch = Math.min(0.35, s * 0.012);
        t.scaleX = 1 - stretch * 0.3;
        t.scaleY = 1 + stretch;
        t.scaleZ = 1 - stretch * 0.3;
      }
      pool.visuals.animate(slot, simTime, reducedMotion);
      if (
        t.y < WEAVER_SHOTS.OFFSCREEN_MIN_Y ||
        t.y > WEAVER_SHOTS.OFFSCREEN_MAX_Y ||
        p.lifeTime > WEAVER_SHOTS.MAX_LIFE
      ) {
        pool.release(id);
      }
    }
  }

  // ===========================================================================
  // Internals
  // ===========================================================================

  private updateTrap(id: EntityId, p: ProjectileComponent, t: TransformComponent, dt: number): void {
    const ctx = this.context;
    const pT = this.trans(ctx.refs.player);
    const trav = ctx.stores.get<TraversalStateComponent>("traversal").get(ctx.refs.player);
    if (!pT || !trav || !trav.isWebTrapped) {
      this.dissolve(id, p, 0.2);
      return;
    }
    if (trav.webFlashTimer !== undefined && trav.webFlashTimer > 0) {
      trav.webFlashTimer = Math.max(0, trav.webFlashTimer - dt);
    }
    const flash = trav.webFlashTimer !== undefined ? Math.min(1, trav.webFlashTimer / 0.35) : 0;
    const progress = (trav.escapeProgress || 0) / Math.max(1, trav.escapeRequired || WEAVER_SHOTS.ESCAPE_BASE);
    this.pool?.visuals.setTrappedProgress(progress, flash);

    const added = Math.min(10, ((trav.webMass || 1) - 1) * 1.2);
    let tx = 1 + added;
    let ty = 1.15 + added;
    let tz = 1 + added;
    let ox = 0;
    let oy = 0;
    if (flash > 0 && trav.lastEscapeDirection) {
      const stretch = 0.55 * flash;
      const shift = 0.45 * flash;
      switch (trav.lastEscapeDirection) {
        case "LEFT": ox = -shift; tx += stretch; ty -= stretch * 0.35; tz -= stretch * 0.35; break;
        case "RIGHT": ox = shift; tx += stretch; ty -= stretch * 0.35; tz -= stretch * 0.35; break;
        case "UP": oy = shift; ty += stretch; tx -= stretch * 0.35; tz -= stretch * 0.35; break;
        case "DOWN": oy = -shift; ty += stretch; tx -= stretch * 0.35; tz -= stretch * 0.35; break;
        default: break;
      }
    }
    if (trav.state === "WALL_STICKING") {
      const wallOffset = trav.wallDir * 0.25;
      t.x = pT.x + wallOffset + ox;
      t.y = pT.y + oy;
      t.prevX = pT.prevX + wallOffset + ox;
      t.prevY = pT.prevY + oy;
      t.qx = 0;
      t.qy = 0;
      t.qz = 0;
      t.qw = 1;
      t.prevQx = 0;
      t.prevQy = 0;
      t.prevQz = 0;
      t.prevQw = 1;
      tx = 0.28 + added * 0.28 + (tx - 1 - added);
      ty = 2.0 + added + (ty - 1.15 - added);
      tz = 2.0 + added + (tz - 1 - added);
    } else {
      t.x = pT.x + ox;
      t.y = pT.y + oy;
      t.prevX = pT.prevX + ox;
      t.prevY = pT.prevY + oy;
      t.qx = pT.qx;
      t.qy = pT.qy;
      t.qz = pT.qz;
      t.qw = pT.qw;
      t.prevQx = pT.prevQx;
      t.prevQy = pT.prevQy;
      t.prevQz = pT.prevQz;
      t.prevQw = pT.prevQw;
    }
    // Critically-damped-ish spring toward the target scale.
    const k = 180;
    const c = 15;
    t.scaleVelX = (t.scaleVelX ?? 0) + (-k * ((t.scaleX ?? 1) - tx) - c * (t.scaleVelX ?? 0)) * dt;
    t.scaleVelY = (t.scaleVelY ?? 0) + (-k * ((t.scaleY ?? 1) - ty) - c * (t.scaleVelY ?? 0)) * dt;
    t.scaleVelZ = (t.scaleVelZ ?? 0) + (-k * ((t.scaleZ ?? 1) - tz) - c * (t.scaleVelZ ?? 0)) * dt;
    t.scaleX = (t.scaleX ?? 1) + t.scaleVelX * dt;
    t.scaleY = (t.scaleY ?? 1) + t.scaleVelY * dt;
    t.scaleZ = (t.scaleZ ?? 1) + t.scaleVelZ * dt;
  }

  /** Shots stick to grubs and climbers and web up lanterns (existing behaviour, by variant). */
  private collideBugs(id: EntityId, p: ProjectileComponent, t: TransformComponent): boolean {
    const ctx = this.context;
    const transforms = ctx.stores.get<TransformComponent>("transform");
    const R = WEAVER_SHOTS.RADIUS;

    const hBugs = ctx.stores.get<HealthBugComponent>("healthBug");
    if (hBugs) {
      for (const [hId, h] of hBugs.entries()) {
        if (h.isWebTrapped || h.state === "DEAD") continue;
        const hT = transforms.get(hId);
        if (!hT) continue;
        if (Math.hypot(t.x - hT.x, t.y - hT.y) < R + 2.0) {
          ctx.broker.publish(GameEvent.PROJECTILE_IMPACT, { x: t.x, y: t.y, isWall: false });
          if (p.variant === "THORNWEB") {
            h.state = "DEAD";
            this.dissolve(id, p, 0.12);
          } else {
            h.isWebTrapped = true;
            h.stuckToProjectileId = id;
          }
          return p.variant === "THORNWEB";
        }
      }
    }

    const sBugs = ctx.stores.get<SpikeBugComponent>("spikeBug");
    if (sBugs) {
      for (const [sId, sb] of sBugs.entries()) {
        const sT = transforms.get(sId);
        if (!sT) continue;
        const hw = sb.width / 2;
        const hh = sb.height / 2;
        if (Math.abs(t.x - sT.x) <= hw + R && Math.abs(t.y - sT.y) <= hh + R) {
          sb.spikesDisarmed = true;
          sb.state = "STUCK_SCROLLING";
          this.stickToBug(id, p, t, sId, sT, hw);
          return true;
        }
      }
    }

    const wBugs = ctx.stores.get<WallBugComponent>("wallBug");
    if (wBugs) {
      for (const [bId, bug] of wBugs.entries()) {
        const bT = transforms.get(bId);
        if (!bT) continue;
        const hw = bug.width / 2;
        const hh = bug.height / 2;
        if (Math.abs(t.x - bT.x) <= hw + R && Math.abs(t.y - bT.y) <= hh + R) {
          const hitLeft = t.x < bT.x;
          if ((bug.spikedSide === "LEFT" && hitLeft) || (bug.spikedSide === "RIGHT" && !hitLeft)) {
            bug.spikesDisarmed = true;
          }
          this.stickToBug(id, p, t, bId, bT, hw);
          return true;
        }
      }
    }
    return false;
  }

  private stickToBug(
    id: EntityId,
    p: ProjectileComponent,
    t: TransformComponent,
    bugId: EntityId,
    bugT: TransformComponent,
    halfW: number
  ): void {
    p.isStuck = true;
    p.isStuckToBug = true;
    p.stuckTime = 0;
    p.stickyEntityId = bugId;
    p.stickyOffsetX = t.x < bugT.x ? -halfW : halfW;
    p.stickyOffsetY = t.y - bugT.y;
    const v = this.vel(id);
    if (v) {
      v.x = 0;
      v.y = 0;
    }
    this.flatten(t, t.x, t.y);
    this.setStuckLook(id, p);
    this.context.broker.publish(GameEvent.PROJECTILE_IMPACT, { x: t.x, y: t.y, isWall: false });
  }

  private setStuckLook(id: EntityId, p: ProjectileComponent): void {
    const slot = this.pool?.slot(id);
    if (slot) this.pool!.visuals.setLook(slot, p.variant === "THORNWEB" ? "STUCK_THORN" : "STUCK_GAUZE");
  }

  /** A splat on a surface: thin along x, wide in y/z. */
  private flatten(t: TransformComponent, x: number, y: number): void {
    t.x = x;
    t.prevX = x;
    t.y = y;
    t.qx = 0;
    t.qy = 0;
    t.qz = 0;
    t.qw = 1;
    t.prevQx = 0;
    t.prevQy = 0;
    t.prevQz = 0;
    t.prevQw = 1;
    t.scaleX = 0.24;
    t.scaleY = 1.45;
    t.scaleZ = 1.45;
    t.prevScaleX = 0.24;
    t.prevScaleY = 1.45;
    t.prevScaleZ = 1.45;
  }

  private launch(id: EntityId, p: ProjectileComponent, dirX: number, dirY: number, speed: number): void {
    const v = this.vel(id);
    const l = Math.hypot(dirX, dirY) || 1;
    if (v) {
      v.x = (dirX / l) * speed;
      v.y = (dirY / l) * speed;
      p.fallbackX = v.x;
      p.fallbackY = v.y;
    }
    const t = this.trans(id);
    if (t) {
      this.orient(t, dirX / l, dirY / l);
      t.prevQx = t.qx;
      t.prevQy = t.qy;
      t.prevQz = t.qz;
      t.prevQw = t.qw;
    }
  }

  /** Rotation about Z so local +Y points along (dx, dy). Allocation-free. */
  private orient(t: TransformComponent, dx: number, dy: number): void {
    const angle = Math.atan2(dy, dx) - Math.PI / 2;
    const h = angle * 0.5;
    t.qx = 0;
    t.qy = 0;
    t.qz = Math.sin(h);
    t.qw = Math.cos(h);
  }

  private push(entity: EntityId, dirX: number, dirY: number, force: number): void {
    this.context.commands.dispatch({
      type: "APPLY_IMPULSE",
      entityId: entity,
      x: dirX * force,
      y: dirY * force,
      z: 0
    });
  }

  private dissolve(id: EntityId, p: ProjectileComponent, time: number = WEAVER_SHOTS.DISSOLVE_TIME): void {
    if (!p.isActive) return;
    p.isCharging = false;
    p.isTrappingPlayer = false;
    p.dissolveTimer = Math.max(0.05, time);
    const v = this.vel(id);
    if (v && p.isStuck) {
      v.x = 0;
      v.y = 0;
    }
  }

  private findCharging(attackId: number): EntityId {
    if (!this.pool) return -1;
    const ids = this.pool.getEntities();
    for (let i = 0; i < ids.length; i++) {
      const p = this.proj(ids[i]);
      if (p && p.isActive && p.isCharging && p.attackId === attackId && p.dissolveTimer <= 0) return ids[i];
    }
    return -1;
  }

  private resetAll(): void {
    this.pool?.reset();
    this.webImmunity = 0;
    this.wasTrapped = false;
  }

  private proj(id: EntityId): ProjectileComponent | undefined {
    return this.context.stores.get<ProjectileComponent>("projectile").get(id);
  }

  private trans(id: EntityId): TransformComponent | undefined {
    return this.context.stores.get<TransformComponent>("transform").get(id);
  }

  private vel(id: EntityId): KinematicVelocityComponent | undefined {
    return this.context.stores.get<KinematicVelocityComponent>("velocity").get(id);
  }

  public dispose(): void {
    this._tracker.clear();
    this.pool?.dispose();
    this.pool = null;
  }
}
