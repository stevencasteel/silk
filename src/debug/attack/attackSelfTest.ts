/**
 * Scripted checks for the attack maths (07 §5 WP1 acceptance, 01 §15),
 * runnable from the ?attackdebug overlay. Pure: no game state touched.
 *   - stationary boss from 15 u → CRIT; from 38 u at patrol speed → BODY
 *     (both through predictImpact AND a 60 Hz resolveSwept flight);
 *   - damage table incl. EXPOSED and the phase clamp (98 at HP 400 → 396);
 *   - draw times per chain; the first LOOSE tick already hits a contact.
 * Owner: WP1.
 */
import { ATTACK } from "../../core/config/attack";
import {
  applyPhaseClamp,
  drawTime,
  phaseThresholdsHp,
  predictImpact,
  resolveSwept,
  strikeDamage,
  type BossSnapshot,
  type ImpactPrediction,
  type PhaseClampResult,
  type SweptHit
} from "../../gameplay/player/attack/AttackTuning";
import type { StrikeOutcome } from "../../contracts/Readouts";

export interface SelfTestLine {
  ok: boolean;
  text: string;
}

const WALL_X = 14.2;
const BOSS_X = 0;
const BOSS_Y = 30;
/** Abdomen tip below the body centre with identity rotation (EngineUtils.getWeaverAbdomenTip). */
const SPIN_DY = -ATTACK.BODY_RADIUS * 1.195;

function boss(vx: number): Required<BossSnapshot> {
  return {
    x: BOSS_X, y: BOSS_Y, vx, vy: 0, spinneretX: BOSS_X, spinneretY: BOSS_Y + SPIN_DY,
    prevX: BOSS_X, prevY: BOSS_Y, prevSpinneretX: BOSS_X, prevSpinneretY: BOSS_Y + SPIN_DY,
    bodyR: ATTACK.BODY_RADIUS, spinR: ATTACK.SPINNERET_RADIUS
  };
}

/** Flies a locked strike at 60 Hz against a boss moving at vx; returns the resolver's outcome. */
function fly(distance: number, vx: number, speed: number): StrikeOutcome {
  const b = boss(vx);
  const dx = WALL_X - b.spinneretX;
  const py = b.spinneretY - Math.sqrt(distance * distance - dx * dx);
  let px = WALL_X;
  let y = py;
  // LEAD 0: aim at the spinneret now.
  let dirX = b.spinneretX - px;
  let dirY = b.spinneretY - y;
  const l = Math.sqrt(dirX * dirX + dirY * dirY);
  dirX /= l;
  dirY /= l;
  const dt = 1 / 60;
  const hit: SweptHit = { hit: false, outcome: "MISS", t: 1, x: 0, y: 0, nx: 0, ny: 0 };
  for (let t = 0; t < ATTACK.STRIKE_MAX_TIME + dt; t += dt) {
    const p0 = { x: px, y };
    px += dirX * speed * dt;
    y += dirY * speed * dt;
    b.prevX = b.x;
    b.prevSpinneretX = b.spinneretX;
    b.x += vx * dt;
    b.spinneretX += vx * dt;
    resolveSwept(p0, { x: px, y }, b, dt, hit);
    if (hit.hit) return hit.outcome;
  }
  return "MISS";
}

function predict(distance: number, vx: number): StrikeOutcome | "NONE" {
  const b = boss(vx);
  const dx = WALL_X - b.spinneretX;
  const py = b.spinneretY - Math.sqrt(distance * distance - dx * dx);
  const out: ImpactPrediction = { predicted: "NONE", impactX: 0, impactY: 0, predictedMiss: 0 };
  predictImpact({ x: WALL_X, y: py }, { x: b.spinneretX, y: b.spinneretY }, ATTACK.STRIKE_SPEED, b, out);
  return out.predicted;
}

export function runAttackSelfTest(): SelfTestLine[] {
  const lines: SelfTestLine[] = [];
  const check = (ok: boolean, text: string): void => {
    lines.push({ ok, text });
  };
  const patrol = 4.5;

  check(predict(15, 0) === "CRIT", `predict 15u stationary → ${predict(15, 0)} (want CRIT)`);
  check(fly(15, 0, ATTACK.STRIKE_SPEED) === "CRIT", `sweep 15u stationary → ${fly(15, 0, ATTACK.STRIKE_SPEED)} (want CRIT)`);
  const away = fly(38, -patrol, ATTACK.STRIKE_SPEED);
  const toward = fly(38, patrol, ATTACK.STRIKE_SPEED);
  check(away === "BODY", `sweep 38u patrol away → ${away} (want BODY)`);
  check(toward === "BODY", `sweep 38u patrol toward → ${toward} (want BODY)`);
  check(predict(38, -patrol) === "BODY", `predict 38u patrol → ${predict(38, -patrol)} (want BODY)`);

  // First LOOSE tick: a contact inside the very first segment registers.
  const b = boss(0);
  const first: SweptHit = { hit: false, outcome: "MISS", t: 1, x: 0, y: 0, nx: 0, ny: 0 };
  resolveSwept({ x: 0, y: b.spinneretY - 2.5 }, { x: 0, y: b.spinneretY - 0.9 }, b, 1 / 60, first);
  check(first.hit && first.outcome === "CRIT", `same-tick contact → ${first.hit ? first.outcome : "none"} (want CRIT)`);

  const dmg = (o: StrikeOutcome, p: boolean, c: number, m: number): number => strikeDamage(o, p, c, m);
  check(dmg("BODY", false, 0, 1) === 25, `body c0 = ${dmg("BODY", false, 0, 1)} (25)`);
  check(dmg("CRIT", false, 0, 1) === 40, `crit c0 = ${dmg("CRIT", false, 0, 1)} (40)`);
  check(dmg("CRIT", true, 0, 1) === 50, `perfect crit = ${dmg("CRIT", true, 0, 1)} (50)`);
  check(dmg("BODY", false, 3, 1) === 33, `body c3 = ${dmg("BODY", false, 3, 1)} (33)`);
  check(dmg("BODY", false, 0, 1.5) === 38, `body EXPOSED = ${dmg("BODY", false, 0, 1.5)} (38)`);
  check(dmg("CRIT", false, 0, 1.5) === 60, `crit EXPOSED = ${dmg("CRIT", false, 0, 1.5)} (60)`);
  check(dmg("CRIT", true, 3, 1.5) === 98, `max hit = ${dmg("CRIT", true, 3, 1.5)} (98)`);
  const res: PhaseClampResult = { damage: 0, phaseBreak: false, thresholdHp: Number.NaN };
  const clamped = applyPhaseClamp(400, 98, phaseThresholdsHp(ATTACK.WEAVER_MAX_HP, []), res);
  check(400 - clamped === 396 && res.phaseBreak, `98 at HP 400 → ${400 - clamped} phaseBreak ${res.phaseBreak} (396 true)`);

  const s = { difficulty: "NORMAL" as const };
  const want = [0.85, 0.72, 0.6, 0.47];
  const got = [0, 1, 2, 3].map((c) => drawTime(c, s));
  const timesOk = got.every((t, i) => Math.abs(t - want[i]) < 0.011);
  check(timesOk, `draw times ${got.map((t) => t.toFixed(3)).join(" / ")} (0.85 / 0.72 / 0.60 / 0.47)`);
  return lines;
}
