/**
 * Where the actor-art systems read player power from (TD1). Owner: WP7.
 *
 * `runtime.attackReadout` is WP1's (single writer). Until WP1's
 * AttackStateSystem is merged nobody writes it, so this module also owns a
 * clearly-scoped LEGACY BRIDGE: a private readout filled from the old
 * traversal/tether components so the ring, reticle and band are visible and
 * testable on a branch without WP1. The bridge switches itself off for good
 * the first tick the real readout is live (`drawTime > 0` or a non-FREE
 * phase), and never writes `runtime.attackReadout`.
 *
 * INT: delete `PowerReadoutBridgeSystem` and `attackReadoutOf` falls through
 * to `runtime.attackReadout` (listed under DEAD KEYS).
 */
import { createAttackReadout, type AttackPhase, type AttackReadout } from "../../contracts/Readouts";
import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import type { SystemContext } from "../../core/engine/SystemContext";
import type { RuntimeState } from "../../core/engine/RuntimeState";
import { ATTACK } from "../../core/config/attack";
import { TETHER_BAND } from "../../core/config/actors";
import { ARENA_CONFIG } from "../../core/engine/ArenaConfig";
import type { TetherComponent, TransformComponent } from "../../core/ecs/Components";
import type { TraversalStateComponent } from "../../core/ecs/components/player/PlayerComponents";
import { GameEvent } from "../../core/events/GameEvents";
import { getWeaverAbdomenTip, SubscriptionTracker } from "../../core/utils/EngineUtils";
import {
  classifyHud,
  powerVisualOf,
  ringGlyphOf
} from "../../gameplay/player/attack/AttackTuning";

const legacy: AttackReadout = createAttackReadout();
let wp1Live = false;
let forced: AttackReadout | null = null;

/** Dev only (`?debug=matlab`): drive every power readout consumer from a fake readout. */
export function setForcedAttackReadout(r: AttackReadout | null): void {
  forced = r;
}

/** The readout every WP7 consumer reads. */
export function attackReadoutOf(runtime: RuntimeState): AttackReadout {
  if (forced) return forced;
  if (!wp1Live) {
    const r = runtime.attackReadout;
    if (r.drawTime > 0 || r.phase !== "FREE") wp1Live = true;
  }
  return wp1Live ? runtime.attackReadout : legacy;
}

export function isGrippingPhase(p: AttackPhase): boolean {
  return p === "DRAW" || p === "READY" || p === "STRAINED";
}

/** Legacy bridge (see header). Slot: WP7 gap, RenderSync, sim time. */
export class PowerReadoutBridgeSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly timeDomain = "sim" as const;
  private readonly subs = new SubscriptionTracker();
  private pendingHit = false;

  constructor(private readonly context: SystemContext) {}

  public init(): void {
    this.subs.add(
      this.context.broker.subscribe(GameEvent.WEAVER_DAMAGED, () => {
        this.pendingHit = true;
      })
    );
    this.subs.add(
      this.context.broker.subscribe(GameEvent.GAME_RESET, () => {
        this.set("FREE");
        legacy.chain = 0;
      })
    );
  }

  public dispose(): void {
    this.subs.clear();
  }

  private set(phase: AttackPhase): void {
    if (legacy.phase !== phase) {
      legacy.phase = phase;
      legacy.phaseTime = 0;
    }
  }

  public update(dt: number): void {
    attackReadoutOf(this.context.runtime);
    if (wp1Live) return;
    const { stores, refs } = this.context;
    const trav = stores.get<TraversalStateComponent>("traversal").get(refs.player);
    const tether = stores.get<TetherComponent>("tether").get(refs.player);
    const pT = stores.get<TransformComponent>("transform").get(refs.player);
    const wT = stores.get<TransformComponent>("transform").get(refs.weaver);
    if (!trav || !pT) return;
    const r = legacy;
    const prev = r.phase;
    r.phaseTime += dt;

    if (trav.isWebTrapped) {
      this.set("TRAPPED");
      r.charge01 = 0;
    } else if (trav.state === "WALL_STICKING") {
      if (!isGrippingPhase(prev)) {
        this.set("DRAW");
        r.charge01 = 0;
        r.readyAge = 0;
        r.strain01 = 0;
      }
      if (r.phase === "DRAW") {
        r.charge01 = Math.min(1, r.charge01 + dt / ATTACK.DRAW_TIME);
        if (r.charge01 >= 1) this.set("READY");
      } else if (r.phase === "READY") {
        r.readyAge += dt;
        if (r.readyAge >= ATTACK.READY_SAFE) this.set("STRAINED");
      } else if (r.phase === "STRAINED") {
        r.strain01 = Math.min(1, r.strain01 + dt / ATTACK.STRAIN_TIME);
      }
      r.wallDir = trav.wallDir > 0 ? 1 : trav.wallDir < 0 ? -1 : 0;
    } else if (trav.state === "LAUNCHING") {
      if (isGrippingPhase(prev)) this.set(prev === "DRAW" ? "STRIKE" : "LOOSE");
      else if (prev === "LOOSE") this.set("STRIKE");
      if (this.pendingHit && (r.phase === "STRIKE" || r.phase === "LOOSE")) this.set("HIT");
      else if (prev === "HIT") this.set("REBOUND");
    } else {
      if (prev === "HIT") this.set("REBOUND");
      else if (prev !== "REBOUND" || r.phaseTime > ATTACK.REBOUND_TIME) this.set("FREE");
      r.charge01 = 0;
    }
    this.pendingHit = false;

    r.perfectWindow = ATTACK.PERFECT_WINDOW;
    r.perfectOpen = r.phase === "READY" && r.readyAge < r.perfectWindow;
    r.drawTime = ATTACK.DRAW_TIME;
    r.readySafe = ATTACK.READY_SAFE;
    r.strainTime = ATTACK.STRAIN_TIME;
    if (r.phase !== "STRAINED") r.strain01 = 0;
    if (r.phase !== "READY" && r.phase !== "STRAINED") r.readyAge = 0;
    r.tension01 = r.phase === "DRAW" ? r.charge01 * TETHER_BAND.TENSION_DRAW_SCALE : r.phase === "READY" ? 1 : r.phase === "STRAINED" ? 1 + 0.25 * r.strain01 : tether ? Math.min(1, tether.tension) * 0.5 : 0;
    r.hud = classifyHud(r.phase);
    r.power = powerVisualOf(r.phase, r.perfectOpen);
    r.ring = ringGlyphOf(r.phase, r.perfectOpen);
    r.cocoonX = pT.x;
    r.cocoonY = pT.y;
    if (wT && isGrippingPhase(r.phase)) {
      const tip = getWeaverAbdomenTip(wT.x, wT.y, wT.z, wT.qx, wT.qy, wT.qz, wT.qw, ARENA_CONFIG.ENTITY.WEAVER_RADIUS, 1);
      const dx = tip.x - pT.x;
      const dy = tip.y - pT.y;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      r.dirX = dx / len;
      r.dirY = dy / len;
      r.aimX = tip.x;
      r.aimY = tip.y;
      r.impactX = tip.x;
      r.impactY = tip.y;
      r.predicted = len < 15 ? "CRIT" : len < 38 ? "BODY" : "MISS";
      r.predictedMiss = 0;
    }
  }
}
