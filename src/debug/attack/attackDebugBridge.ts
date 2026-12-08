/**
 * Dev-only bridge between the player installer and the ?attackdebug overlay
 * (T11: overlays never import src/ui; they read gameplay through this).
 * Set once by installPlayer in DEV builds. Owner: WP1.
 */
import type { SystemContext } from "../../core/engine/SystemContext";
import type { AttackStateSystem } from "../../gameplay/player/attack/AttackStateSystem";
import type { HoldSet } from "../../gameplay/player/attack/HoldSet";
import { GameEvent } from "../../core/events/GameEvents";
import { ARENA_CONFIG } from "../../core/engine/ArenaConfig";
import type {
  KinematicTargetComponent,
  KinematicVelocityComponent,
  TetherComponent,
  TransformComponent,
  TraversalStateComponent
} from "../../core/ecs/Components";

export interface AttackDebugBridge {
  context: SystemContext;
  attack: AttackStateSystem;
  holdSet: HoldSet;
}

export type OutcomeKind = "CRIT" | "BODY" | "MISS" | "GLANCE" | "DROP" | "FRAY";

export interface OutcomeRecord {
  kind: OutcomeKind;
  hpPhase: 1 | 2 | 3;
  t: number;
  damage: number;
  perfect: boolean;
}

let bridge: AttackDebugBridge | null = null;
const outcomes: OutcomeRecord[] = [];
const tensionLog: Array<{ t: number; state: string; prev: string }> = [];

function hpPhase(ctx: SystemContext): 1 | 2 | 3 {
  const r = ctx.runtime.weaverReadout;
  const frac = r.maxHp > 0 ? r.hpFrac : 1;
  return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3;
}

export function setAttackDebugBridge(b: AttackDebugBridge): void {
  bridge = b;
  const broker = b.context.broker;
  const push = (kind: OutcomeKind, damage = 0, perfect = false): void => {
    outcomes.push({ kind, hpPhase: hpPhase(b.context), t: b.context.runtime.clock.simTime, damage, perfect });
    if (outcomes.length > 400) outcomes.shift();
  };
  broker.subscribe(GameEvent.ATTACK_RESOLVED, (p) => push(p.outcome, p.damage, p.perfect));
  broker.subscribe(GameEvent.ATTACK_CANCELLED, (p) => {
    if (p.kind === "DROP") push("DROP");
  });
  broker.subscribe(GameEvent.TETHER_FRAYED, () => push("FRAY"));
  broker.subscribe(GameEvent.WEAVER_BOUNCED, (p) => {
    if (p) push("GLANCE");
  });
  broker.subscribe(GameEvent.TENSION_STATE_CHANGED, (p) => {
    tensionLog.push({ t: performance.now(), state: p.state, prev: p.prev });
    if (tensionLog.length > 12) tensionLog.shift();
  });
  broker.subscribe(GameEvent.GAME_RESET, () => {
    outcomes.length = 0;
  });
}

export function getAttackDebugBridge(): AttackDebugBridge | null {
  return bridge;
}

export function getOutcomes(): ReadonlyArray<OutcomeRecord> {
  return outcomes;
}

export function getTensionLog(): ReadonlyArray<{ t: number; state: string; prev: string }> {
  return tensionLog;
}

/**
 * Scripted spawn helper (07 §5 WP1 acceptance): put the cocoon on a wall at
 * `distance` u from the spinneret (same height side as now). Hold the toward
 * key before clicking: the wall contact then grips through the normal rules.
 */
export function placeOnWall(distance: number, wall: -1 | 1): void {
  const b = bridge;
  if (!b) return;
  const ctx = b.context;
  const pid = ctx.refs.player;
  const tether = ctx.stores.get<TetherComponent>("tether").get(pid);
  const target = ctx.stores.get<KinematicTargetComponent>("target").get(pid);
  const trans = ctx.stores.get<TransformComponent>("transform").get(pid);
  const vel = ctx.stores.get<KinematicVelocityComponent>("velocity").get(pid);
  const trav = ctx.stores.get<TraversalStateComponent>("traversal").get(pid);
  if (!tether || !target || !trans || !vel || !trav) return;
  const x = wall * ARENA_CONFIG.HORIZONTAL.WALL_LIMIT_X;
  const dx = x - tether.anchorX;
  const dy = Math.sqrt(Math.max(0, distance * distance - dx * dx));
  const y = tether.anchorY - dy;
  tether.maxLength = Math.min(38, Math.max(tether.maxLength, distance + 0.2));
  tether.desiredLength = tether.maxLength;
  target.x = x - wall * 0.05;
  target.y = y;
  trans.x = trans.prevX = target.x;
  trans.y = trans.prevY = target.y;
  vel.x = wall * 4;
  vel.y = 0;
  trav.state = "AIRBORNE";
}
