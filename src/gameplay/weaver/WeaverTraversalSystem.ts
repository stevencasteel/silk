/**
 * Weaver kinematics (owner WP2). Turns velocity into the kinematic target the
 * commit system applies, against the analytic shaft (walls at ±15, the
 * ceiling line, the visible floor). No physics raycasts: the arena is a
 * box, and analytic tests are deterministic.
 *
 * PATROL: the sweep helper owns vel.x and turns at the ±9.8 body clamp (HOLD
 * = the crit window). Otherwise: integrate the brain's velocity, clamp x to the
 * wall-contact line (±10.6), y between the visible floor (or anywhere while
 * DYING) and the intro parking height.
 */
import { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import { SystemContext } from "../../core/engine/SystemContext";
import {
  KinematicVelocityComponent,
  WeaverTraversalComponent,
  TransformComponent,
  KinematicTargetComponent,
  WeaverAIComponent,
  WeaverSweepComponent
} from "../../core/ecs/Components";
import { ARENA_CONFIG } from "../../core/engine/ArenaConfig";
import { WEAVER_MOTION } from "../../core/config/weaverAttacks";
import { GameEvent } from "../../core/events/GameEvents";
import { WeaverSweepHelper } from "./WeaverSweepHelper";

export class WeaverTraversalSystem implements ISystem {
  readonly phase = SystemPhase.Kinematics;
  private readonly wallPayload = { x: 0, y: 0, wallNormalX: 0 };

  constructor(private context: SystemContext) {}

  public update(dt: number): void {
    const id = this.context.refs.weaver;
    const stores = this.context.stores;
    const vel = stores.get<KinematicVelocityComponent>("velocity").get(id);
    const trav = stores.get<WeaverTraversalComponent>("weaverTraversal").get(id);
    const trans = stores.get<TransformComponent>("transform").get(id);
    const target = stores.get<KinematicTargetComponent>("target").get(id);
    const ai = stores.get<WeaverAIComponent>("weaverAI").get(id);
    if (!vel || !trav || !trans || !target || !ai) return;

    const sweepStore = stores.get<WeaverSweepComponent>("weaverSweep");
    const R = WEAVER_MOTION.BODY_RADIUS;

    if (ai.sweepActive) {
      let sweep = sweepStore.get(id);
      if (!sweep) {
        sweep = { phase: "SWEEP", timer: 0, direction: vel.x >= 0 ? 1 : -1 };
        sweepStore.add(id, sweep);
      }
      WeaverSweepHelper.updateSweepPhase(dt, sweep, ai.sweepSpeed ?? 4.5, vel, trans);
      let nextX = trans.x + vel.x * dt;
      const clamp = WEAVER_MOTION.BODY_X_CLAMP;
      if (Math.abs(nextX) >= clamp && sweep.phase !== "HOLD" && Math.sign(vel.x) === Math.sign(nextX)) {
        nextX = Math.sign(nextX) * clamp;
        const normal = nextX > 0 ? -1 : 1;
        WeaverSweepHelper.handleWallImpact(sweep, vel, trans, normal, ai.sweepHold ?? WEAVER_MOTION.DEFAULT_HOLD);
        const p = this.wallPayload;
        p.x = nextX;
        p.y = trans.y;
        p.wallNormalX = normal;
        this.context.broker.publish(GameEvent.WEAVER_WALL_HIT, p);
      }
      target.x = Math.max(-clamp, Math.min(clamp, nextX));
      // Hold the ceiling line.
      target.y = trans.y + (WEAVER_MOTION.CEILING_Y - trans.y) * Math.min(1, dt * 8);
    } else {
      if (sweepStore.get(id)) sweepStore.remove(id);
      target.x = trans.x + vel.x * dt;
      target.y = trans.y + vel.y * dt;
    }

    const wallX = WEAVER_MOTION.WALL_CONTACT_X;
    if (target.x > wallX) {
      target.x = wallX;
      if (vel.x > 0) vel.x = 0;
    } else if (target.x < -wallX) {
      target.x = -wallX;
      if (vel.x < 0) vel.x = 0;
    }
    const ceiling = WEAVER_MOTION.INTRO_PARK_Y + 2;
    if (target.y > ceiling) {
      target.y = ceiling;
      if (vel.y > 0) vel.y = 0;
    }
    let grounded = false;
    if (!ai.allowFall) {
      const floor = Math.max(ai.floorY ?? ARENA_CONFIG.VERTICAL.FLOOR_Y + R, ARENA_CONFIG.VERTICAL.FLOOR_Y + R);
      if (target.y < floor) {
        target.y = floor;
        if (vel.y < 0) vel.y = 0;
        grounded = true;
      }
    }
    target.active = true;

    trav.isGrounded = grounded;
    trav.isWallClinging = Math.abs(target.x) >= wallX - 0.05;
    trav.wallNormalX = trav.isWallClinging ? (target.x > 0 ? -1 : 1) : 0;
  }
}
