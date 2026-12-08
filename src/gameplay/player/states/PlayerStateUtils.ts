import type { SystemContext } from "../../../core/engine/SystemContext";
import type {
  KinematicTargetComponent,
  KinematicVelocityComponent,
  TetherComponent,
  TraversalStateComponent,
  TransformComponent,
  StickySurfaceComponent,
  WallBugComponent,
  HealthBugComponent,
  SpikeBugComponent,
  CollisionStateComponent,
  InputIntentComponent,
  TraversalState
} from "../../../core/ecs/Components";
import { ARENA_CONFIG, GAMEPLAY_TUNING } from "../../../core/engine/ArenaConfig";
import { ATTACK, ATTACK_MOTION } from "../../../core/config/attack";
import { GameEvent } from "../../../core/events/GameEvents";
import type { AttackStateSystem } from "../attack/AttackStateSystem";

/**
 * Movement helpers shared by the traversal states (Airborne / WallSticking /
 * Launching). Pure motion and contact rules: phase changes go through the
 * AttackStateSystem (grip window, whip-catch). No camera shake, no particle
 * requests (05 §3.5): feedback hangs off the semantic events. Owner: WP1.
 */
export class PlayerStateUtils {
  /** Per-60 Hz-frame drag, frame-rate independent. */
  public static drag(dt: number): number {
    return Math.pow(ATTACK_MOTION.DRAG_PER_FRAME, dt * ATTACK_MOTION.DRAG_FPS_BASIS);
  }

  /** Web-trap steering share (legacy: 0.5 − 0.1 per extra layer, floor 0.1). */
  public static trappedSteer(trav: TraversalStateComponent): number {
    if (!trav.isWebTrapped) return 1;
    const mass = trav.webMass || 1;
    return Math.max(ATTACK_MOTION.TRAPPED_STEER_MIN, ATTACK_MOTION.TRAPPED_STEER_BASE - (mass - 1) * ATTACK_MOTION.TRAPPED_STEER_PER_MASS);
  }

  /** Rope as a one-sided constraint: taut, it removes outward radial speed and keeps the swing. */
  public static enforcePendulumConstraint(
    target: KinematicTargetComponent,
    vel: KinematicVelocityComponent,
    tether: TetherComponent
  ): boolean {
    if (!tether.isAttached) return false;
    const dx = target.x - tether.anchorX;
    const dy = target.y - tether.anchorY;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist <= 0.001 || dist <= tether.maxLength) return false;

    const nx = dx / dist;
    const ny = dy / dist;
    target.x = tether.anchorX + nx * tether.maxLength;
    target.y = tether.anchorY + ny * tether.maxLength;

    const radialVel = vel.x * nx + vel.y * ny;
    if (radialVel > 0) {
      const initialSpeed = Math.sqrt(vel.x * vel.x + vel.y * vel.y);
      vel.x -= radialVel * nx;
      vel.y -= radialVel * ny;
      // Conserve the swing's energy into the tangent (never adds speed).
      const tangentSpeed = Math.sqrt(vel.x * vel.x + vel.y * vel.y);
      if (tangentSpeed > 0.01 && initialSpeed > tangentSpeed) {
        const k = Math.min(initialSpeed / tangentSpeed, 1.0);
        vel.x *= k;
        vel.y *= k;
      }
    }
    return true;
  }

  /**
   * 01 D8 WHIP-CATCH: after a MISS the rope snaps taut; the radial component
   * is dropped and only WHIP_CATCH_KEEP of the tangential speed survives as a
   * pendulum. Returns true on the catch tick.
   */
  public static enforceWhipCatch(
    target: KinematicTargetComponent,
    vel: KinematicVelocityComponent,
    tether: TetherComponent,
    controller: AttackStateSystem
  ): boolean {
    if (!tether.isAttached) return false;
    const dx = target.x - tether.anchorX;
    const dy = target.y - tether.anchorY;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist <= 0.001 || dist <= tether.maxLength) return false;
    const nx = dx / dist;
    const ny = dy / dist;
    target.x = tether.anchorX + nx * tether.maxLength;
    target.y = tether.anchorY + ny * tether.maxLength;
    const radial = vel.x * nx + vel.y * ny;
    const tx = vel.x - radial * nx;
    const ty = vel.y - radial * ny;
    vel.x = tx * ATTACK.WHIP_CATCH_KEEP;
    vel.y = ty * ATTACK.WHIP_CATCH_KEEP;
    controller.whipCaught(target.x, target.y, -nx, -ny);
    return true;
  }

  /**
   * Wall-contact squash on the transform (scale spring; visual only).
   * `impactSpeed` defaults to the player's |vx| (HealthBugSystem calls it with ctx only).
   */
  public static applyWallImpactSquash(ctx: SystemContext, impactSpeed?: number): void {
    const pTrans = ctx.stores.get<TransformComponent>("transform").get(ctx.refs.player);
    if (!pTrans) return;
    if (impactSpeed === undefined) {
      const v = ctx.stores.get<KinematicVelocityComponent>("velocity").get(ctx.refs.player);
      impactSpeed = v ? Math.abs(v.x) : 0;
    }
    const squash = GAMEPLAY_TUNING.PLAYER.SQUASH_STRETCH;
    const impactFactor = Math.min(1.0, impactSpeed / 50.0);
    pTrans.scaleX = Math.max(0.3, squash.SQUASH_WALL_X - impactFactor * 0.35);
    pTrans.scaleY = Math.min(2.0, squash.SQUASH_WALL_Y + impactFactor * 0.5);
    pTrans.scaleZ = 1.0;
    pTrans.scaleVelX = 15.0 + impactFactor * 55.0;
    pTrans.scaleVelY = -(15.0 + impactFactor * 55.0);
  }

  /** Latch onto the shaft wall (the caller has already been granted the grip, or is web-trapped). */
  public static stickToWall(
    ctx: SystemContext,
    trav: TraversalStateComponent,
    target: KinematicTargetComponent,
    vel: KinematicVelocityComponent,
    wallDir: -1 | 1,
    y: number,
    impactSpeed: number
  ): void {
    PlayerStateUtils.applyWallImpactSquash(ctx, impactSpeed);
    trav.state = "WALL_STICKING";
    trav.wallDir = wallDir;
    trav.wallNormalX = -wallDir;
    trav.wallNormalY = 0;
    trav.stickyEntityId = -1;
    target.x = wallDir * ARENA_CONFIG.HORIZONTAL.WALL_LIMIT_X;
    target.y = y;
    vel.x = 0;
    vel.y = 0;
    ctx.broker.publish(GameEvent.PLAYER_WALL_HIT, { x: target.x, y: target.y, wallNormalX: -wallDir });
  }

  /**
   * Perch bugs (wall bugs, spike bugs, lantern mites): contact grips through
   * the attack controller's grip window, spiked sides hurt. Not called during
   * a strike (strikes are LETHAL to bugs; their owners resolve that).
   */
  public static handleBugCollisions(
    ctx: SystemContext,
    controller: AttackStateSystem,
    target: KinematicTargetComponent,
    vel: KinematicVelocityComponent,
    trav: TraversalStateComponent,
    _input: InputIntentComponent,
    nextX: number,
    nextY: number,
    isTrapped: boolean,
    currentState: TraversalState
  ): TraversalState | null {
    const stickyStore = ctx.stores.get<StickySurfaceComponent>("stickySurface");
    const transforms = ctx.stores.get<TransformComponent>("transform");
    const bugStore = ctx.stores.get<WallBugComponent>("wallBug");
    const hBugStore = ctx.stores.get<HealthBugComponent>("healthBug");
    const spikeBugStore = ctx.stores.get<SpikeBugComponent>("spikeBug");
    if (!stickyStore || !transforms) return null;

    const playerRadius = ARENA_CONFIG.ENTITY.PLAYER_RADIUS;
    for (const [bugId, sticky] of stickyStore.entries()) {
      if (!sticky.isActive) continue;
      const bugTrans = transforms.get(bugId);
      if (!bugTrans) continue;
      const hBug = hBugStore ? hBugStore.get(bugId) : undefined;
      const halfW = sticky.width / 2;
      const halfH = sticky.height / 2;

      if (trav.lastStickyEntityId !== undefined && trav.lastStickyEntityId === bugId) {
        const margin = 1.5;
        const outX = Math.abs(target.x - bugTrans.x) > halfW + playerRadius + margin;
        const outY = Math.abs(target.y - bugTrans.y) > halfH + ARENA_CONFIG.ENTITY.PLAYER_HALF_HEIGHT + margin;
        if (outX || outY) trav.lastStickyEntityId = undefined;
        else continue;
      }

      const distToBugX = nextX - bugTrans.x;
      const contactDist = halfW + playerRadius + 0.15;
      if (Math.abs(distToBugX) > contactDist) continue;
      if (nextY < bugTrans.y - halfH || nextY > bugTrans.y + halfH) continue;

      const bugWallDir: -1 | 1 = distToBugX > 0 ? -1 : 1;
      const bug = bugStore ? bugStore.get(bugId) : undefined;
      const sBug = spikeBugStore ? spikeBugStore.get(bugId) : undefined;
      const contactedSide = distToBugX > 0 ? "RIGHT" : "LEFT";
      const webShield = hBug ? hBug.isWebTrapped || isTrapped : sBug ? sBug.spikesDisarmed || isTrapped : isTrapped;
      const inSafeWindow = trav.safeLaunchTimer !== undefined && trav.safeLaunchTimer > 0;

      let spikesActive = false;
      if (bug) {
        spikesActive = bug.spikedSide === contactedSide && !bug.spikesDisarmed;
      } else if (sBug) {
        spikesActive = sBug.spikedSide === contactedSide && !sBug.spikesDisarmed;
      } else if (hBug && !hBug.spikesDisarmed) {
        spikesActive =
          (hBug.variant === "SPIKED_LEFT" && distToBugX < 0) ||
          (hBug.variant === "SPIKED_RIGHT" && distToBugX > 0) ||
          (hBug.variant === "SPIKED_TOP" && nextY > bugTrans.y) ||
          (hBug.variant === "SPIKED_BOTTOM" && nextY < bugTrans.y);
      }

      if (spikesActive && !webShield && !inSafeWindow) {
        const pCol = ctx.stores.get<CollisionStateComponent>("collisionState").get(ctx.refs.player);
        if (pCol) {
          pCol.lastHitType = "WALL";
          pCol.hitPointX = target.x;
          pCol.hitPointY = target.y;
        }
        ctx.commands.dispatch({
          type: "DAMAGE_REQUEST",
          targetId: ctx.refs.player,
          amount: GAMEPLAY_TUNING.COMBAT.SPIKE_DAMAGE,
          source: "SPIKE",
          knockbackX: -bugWallDir * GAMEPLAY_TUNING.COMBAT.SPIKE_KNOCKBACK_X,
          knockbackY: GAMEPLAY_TUNING.COMBAT.SPIKE_KNOCKBACK_Y,
          x: target.x,
          y: target.y,
          dirX: -bugWallDir,
          dirY: 0
        });
        target.x = bugTrans.x - bugWallDir * (halfW + playerRadius + 0.3);
        vel.x = -bugWallDir * GAMEPLAY_TUNING.COMBAT.SPIKE_KNOCKBACK_X;
        vel.y = GAMEPLAY_TUNING.COMBAT.SPIKE_KNOCKBACK_Y;
        return currentState === "LAUNCHING" ? "AIRBORNE" : null;
      }

      const impactSpeed = Math.abs(vel.x);
      if (isTrapped || controller.tryGrip(bugWallDir, impactSpeed, true)) {
        PlayerStateUtils.applyWallImpactSquash(ctx, impactSpeed);
        trav.state = "WALL_STICKING";
        trav.wallDir = bugWallDir;
        trav.wallNormalX = -bugWallDir;
        trav.wallNormalY = 0;
        trav.stickyEntityId = bugId;
        trav.stickyWallX = bugTrans.x - bugWallDir * (halfW + playerRadius);
        const clampedOffsetY = Math.max(-halfH, Math.min(halfH, nextY - bugTrans.y));
        trav.stickyWallYOffset = clampedOffsetY;
        target.x = trav.stickyWallX;
        target.y = bugTrans.y + clampedOffsetY;
        vel.x = 0;
        vel.y = 0;
        ctx.broker.publish(GameEvent.PLAYER_WALL_HIT, { x: target.x, y: target.y, wallNormalX: -bugWallDir });
        return "WALL_STICKING";
      }

      // Bump off the perch's side.
      target.x = bugTrans.x - bugWallDir * (halfW + playerRadius);
      if (Math.sign(vel.x) === bugWallDir) vel.x *= ATTACK_MOTION.WALL_BOUNCE;
      return currentState === "LAUNCHING" ? "AIRBORNE" : null;
    }
    return null;
  }

  /**
   * While on a wall or perch: a spike bug climbing into the cocoon, or the
   * perch's own spiked side turning toward it, knocks the player off.
   * Returns true when the player was knocked off.
   */
  public static handleActiveWallBugSpikeCheck(
    ctx: SystemContext,
    vel: KinematicVelocityComponent,
    trav: TraversalStateComponent
  ): boolean {
    const transforms = ctx.stores.get<TransformComponent>("transform");
    const pTrans = transforms.get(ctx.refs.player);
    const spikeBugStore = ctx.stores.get<SpikeBugComponent>("spikeBug");

    if (pTrans && spikeBugStore) {
      const pRadius = ARENA_CONFIG.ENTITY.PLAYER_RADIUS;
      const pHeight = ARENA_CONFIG.ENTITY.PLAYER_HALF_HEIGHT;
      const playerBottomY = pTrans.y - pHeight;

      for (const [sbId, sBug] of spikeBugStore.entries()) {
        if (sBug.spikesDisarmed) continue;
        const sbTrans = transforms.get(sbId);
        if (!sbTrans) continue;
        const contactDist = pRadius + sBug.width / 2 + 0.15;
        if (Math.abs(pTrans.x - sbTrans.x) > contactDist) continue;
        const bugTopY = sbTrans.y + sBug.height / 2;
        if (playerBottomY > bugTopY + 0.45 || playerBottomY < bugTopY - 0.7) continue;

        ctx.commands.dispatch({
          type: "DAMAGE_REQUEST",
          targetId: ctx.refs.player,
          amount: 1,
          source: "SPIKE",
          knockbackX: trav.wallNormalX * ATTACK_MOTION.SPIKE_HEAD_KNOCK_X,
          knockbackY: ATTACK_MOTION.SPIKE_HEAD_KNOCK_Y,
          x: pTrans.x,
          y: pTrans.y,
          dirX: trav.wallNormalX,
          dirY: 1
        });

        if (trav.isWebTrapped) {
          // The spikes tear the web open: a break-free, not a struggle win.
          trav.isWebTrapped = false;
          trav.escapeProgress = 0;
          trav.lastEscapeDirection = "";
          trav.safeLaunchTimer = ATTACK_MOTION.WEB_ESCAPE_SAFE;
          ctx.broker.publish(GameEvent.PLAYER_WEB_BROKEN, { x: pTrans.x, y: pTrans.y });
        }

        pTrans.y = bugTopY + pHeight + 0.2;
        vel.x = trav.wallNormalX * ATTACK_MOTION.SPIKE_HEAD_KNOCK_X;
        vel.y = ATTACK_MOTION.SPIKE_HEAD_KNOCK_Y;
        trav.state = "AIRBORNE";
        trav.wallDir = 0;
        trav.stickyEntityId = -1;
        return true;
      }
    }

    if (trav.stickyEntityId !== undefined && trav.stickyEntityId !== -1) {
      const bug = ctx.stores.get<WallBugComponent>("wallBug").get(trav.stickyEntityId);
      const hBug = ctx.stores.get<HealthBugComponent>("healthBug").get(trav.stickyEntityId);
      const sBug = ctx.stores.get<SpikeBugComponent>("spikeBug").get(trav.stickyEntityId);
      const isTrapped = !!trav.isWebTrapped;
      const webShield = hBug ? hBug.isWebTrapped || isTrapped : isTrapped;

      let spikedOnClingSide = false;
      if (bug && !bug.spikesDisarmed) {
        spikedOnClingSide =
          (trav.wallDir === -1 && bug.spikedSide === "RIGHT") || (trav.wallDir === 1 && bug.spikedSide === "LEFT");
      } else if (sBug && !sBug.spikesDisarmed) {
        spikedOnClingSide =
          (trav.wallDir === -1 && sBug.spikedSide === "RIGHT") || (trav.wallDir === 1 && sBug.spikedSide === "LEFT");
      } else if (hBug && !hBug.spikesDisarmed) {
        spikedOnClingSide =
          (trav.wallDir === -1 && hBug.variant === "SPIKED_RIGHT") || (trav.wallDir === 1 && hBug.variant === "SPIKED_LEFT");
      }

      const inSafeWindow = trav.safeLaunchTimer !== undefined && trav.safeLaunchTimer > 0;
      if (spikedOnClingSide && !webShield && !inSafeWindow) {
        trav.state = "AIRBORNE";
        trav.lastStickyEntityId = trav.stickyEntityId;
        trav.stickyEntityId = -1;
        trav.wallDir = 0;
        ctx.commands.dispatch({
          type: "DAMAGE_REQUEST",
          targetId: ctx.refs.player,
          amount: GAMEPLAY_TUNING.COMBAT.SPIKE_DAMAGE,
          source: "SPIKE",
          knockbackX: trav.wallNormalX * GAMEPLAY_TUNING.COMBAT.SPIKE_KNOCKBACK_X,
          knockbackY: GAMEPLAY_TUNING.COMBAT.SPIKE_KNOCKBACK_Y,
          dirX: trav.wallNormalX,
          dirY: 0
        });
        vel.x = trav.wallNormalX * GAMEPLAY_TUNING.COMBAT.SPIKE_KNOCKBACK_X;
        vel.y = GAMEPLAY_TUNING.COMBAT.SPIKE_KNOCKBACK_Y;
        return true;
      }
    }
    return false;
  }

  /**
   * Web-trap struggle (04 §8.5): every change of input direction is one
   * press; the escape publishes PLAYER_WEB_BROKEN (+ the FREE callout).
   */
  public static updateWebStruggle(
    ctx: SystemContext,
    target: KinematicTargetComponent,
    input: InputIntentComponent,
    trav: TraversalStateComponent
  ): void {
    if (!trav.isWebTrapped) return;
    const th = ATTACK_MOTION.STRUGGLE_INPUT;
    let dir: "UP" | "DOWN" | "LEFT" | "RIGHT" | "" = "";
    if (input.x < -th) dir = "LEFT";
    else if (input.x > th) dir = "RIGHT";
    else if (input.y > th) dir = "UP";
    else if (input.y < -th) dir = "DOWN";
    if (dir === "" || dir === trav.lastEscapeDirection) return;

    trav.escapeProgress = (trav.escapeProgress || 0) + 1;
    trav.lastEscapeDirection = dir;
    trav.webFlashTimer = 0.35;
    const required = trav.escapeRequired || ATTACK_MOTION.STRUGGLE_BASE_REQUIRED;
    const nextDir: -1 | 0 | 1 = dir === "LEFT" ? 1 : dir === "RIGHT" ? -1 : 0;
    ctx.broker.publish(GameEvent.WEB_STRUGGLE, {
      progress: trav.escapeProgress,
      required,
      mass: trav.webMass || 1,
      nextDir
    });

    if (trav.escapeProgress >= required) {
      trav.isWebTrapped = false;
      trav.escapeProgress = 0;
      trav.lastEscapeDirection = "";
      trav.safeLaunchTimer = ATTACK_MOTION.WEB_ESCAPE_SAFE;
      const pTrans = ctx.stores.get<TransformComponent>("transform").get(ctx.refs.player);
      if (pTrans) {
        pTrans.scaleX = 1.4;
        pTrans.scaleY = 1.4;
        pTrans.scaleZ = 1.4;
      }
      ctx.broker.publish(GameEvent.PLAYER_WEB_BROKEN, { x: target.x, y: target.y });
      ctx.broker.publish(GameEvent.CALLOUT_REQUESTED, { id: "BROKE_FREE", anchor: "COCOON" });
    }
  }
}
