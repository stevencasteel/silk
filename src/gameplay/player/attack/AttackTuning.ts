/**
 * Pure attack helpers (01 §2.2, TD1). No numbers here: every value comes from
 * ATTACK / ATTACK_DIFFICULTY / WEAVER_ENCOUNTER. Allocation-free.
 * Created by WP0, owned by WP1 (predictImpact / resolveSwept are stubs WP1
 * implements).
 */
import { ATTACK, ATTACK_DIFFICULTY } from "../../../core/config/attack";
import { WEAVER_ENCOUNTER } from "../../../core/config/encounter";
import type { VulnState } from "../../../contracts/Readouts";
import type { Settings } from "../../../core/config/settings";
import type { AttackStateComponent } from "../../../core/ecs/components/player/AttackStateComponent";
import type {
  AttackPhase,
  HudSegment,
  PowerVisual,
  RingGlyph,
  StrikeOutcome
} from "../../../contracts/Readouts";

export type { AttackPhase, HudSegment, PowerVisual, RingGlyph, StrikeOutcome };

type SettingsLike = Pick<Settings, "difficulty" | "perfectWindow" | "timingAssist">;

// ---------------------------------------------------------------------------
// Difficulty-aware tuning
// ---------------------------------------------------------------------------

export function chainEnabled(settings: Pick<Settings, "difficulty">): boolean {
  return ATTACK_DIFFICULTY[settings.difficulty].CHAIN_ENABLED ?? ATTACK.CHAIN.ENABLED;
}

/** DRAW_TIME × (1 − 0.15c): 0.85 / 0.72 / 0.60 / 0.47 (chain clamped to MAX; 0 when chains are off). */
export function drawTime(chain: number, settings: Pick<Settings, "difficulty">): number {
  const c = chainEnabled(settings) ? Math.max(0, Math.min(ATTACK.CHAIN.MAX, chain)) : 0;
  return ATTACK.DRAW_TIME * (1 - ATTACK.CHAIN.DRAW_TIME_STEP * c);
}

/** Timing Assist forces Wide (D13); Hard tightens Standard to its preset. */
export function perfectWindow(settings: SettingsLike): number {
  const [tight, standard, wide] = ATTACK.PERFECT_WINDOW_OPTIONS;
  const assist = settings.timingAssist || ATTACK_DIFFICULTY[settings.difficulty].TIMING_ASSIST === true;
  if (assist) return wide;
  switch (settings.perfectWindow) {
    case "TIGHT":
      return tight;
    case "WIDE":
      return wide;
    case "STANDARD":
    default:
      return ATTACK_DIFFICULTY[settings.difficulty].PERFECT_WINDOW ?? standard;
  }
}

/** READY_SAFE, ×2 under Timing Assist, Hard preset override. */
export function readySafe(settings: SettingsLike): number {
  const base = ATTACK_DIFFICULTY[settings.difficulty].READY_SAFE ?? ATTACK.READY_SAFE;
  const assist = settings.timingAssist || ATTACK_DIFFICULTY[settings.difficulty].TIMING_ASSIST === true;
  return assist ? base * 2 : base;
}

/** 01 §6.1 LEAD: the stronger of the Aim Assist setting and the difficulty preset (Story: High). */
export function leadOf(settings: Pick<Settings, "difficulty" | "aimAssist">): number {
  const preset = ATTACK_DIFFICULTY[settings.difficulty].AIM_ASSIST ?? "OFF";
  return Math.max(ATTACK.LEAD[settings.aimAssist], ATTACK.LEAD[preset]);
}

/** Hard shrinks the spinneret (01 §12). */
export function spinneretRadius(settings: Pick<Settings, "difficulty">): number {
  return ATTACK_DIFFICULTY[settings.difficulty].SPINNERET_RADIUS ?? ATTACK.SPINNERET_RADIUS;
}

/** Story frays knock you off without costing HP (01 §12). */
export function frayDamage(settings: Pick<Settings, "difficulty">): number {
  return ATTACK_DIFFICULTY[settings.difficulty].FRAY_DAMAGE ?? ATTACK.FRAY_DAMAGE;
}

/** 03 §4.1: EXPOSED ×1.5, INVULNERABLE 0 (a GLANCE), everything else ×1. */
export function vulnMultOf(vuln: VulnState): number {
  if (vuln === "INVULNERABLE") return 0;
  if (vuln === "EXPOSED") return WEAVER_ENCOUNTER.EXPOSED_DAMAGE_MULT;
  return 1;
}

/** 01 §4 tension01 (visuals only): DRAW 0.8×charge, READY 1, STRAINED 1 + 0.25×strain, strike 1. */
export function tension01Of(phase: AttackPhase, charge01: number, strain01: number): number {
  switch (phase) {
    case "DRAW":
      return charge01 * 0.8;
    case "READY":
    case "LOOSE":
    case "STRIKE":
    case "HIT":
      return 1;
    case "STRAINED":
      return 1 + 0.25 * strain01;
    default:
      return 0;
  }
}

/** STRAINED crack index (0..STRAIN_CRACKS): one crack per STRAIN_TIME / STRAIN_CRACKS. */
export function crackOf(strain01: number): 0 | 1 | 2 | 3 {
  const n = Math.floor(strain01 * ATTACK.STRAIN_CRACKS + 1e-6);
  return (n <= 0 ? 0 : n >= 3 ? 3 : n) as 0 | 1 | 2 | 3;
}

// ---------------------------------------------------------------------------
// Classification (what every HUD / visual consumer switches on)
// ---------------------------------------------------------------------------

export function classifyHud(phase: AttackPhase): HudSegment {
  switch (phase) {
    case "DRAW":
      return "DRAW";
    case "READY":
      return "READY";
    case "STRAINED":
      return "STRAIN";
    case "FRAY":
      return "FRAY";
    default:
      return "NONE";
  }
}

export function ringGlyphOf(phase: AttackPhase, perfectOpen: boolean): RingGlyph {
  switch (phase) {
    case "DRAW":
      return "ARC_NOTCH";
    case "READY":
      return perfectOpen ? "STAR" : "CLOSED_CHEVRON";
    case "STRAINED":
      return "SAWTOOTH";
    case "FRAY":
      return "SHARDS";
    default:
      return "NONE";
  }
}

/** TD1: the single power mapping. */
export function powerVisualOf(phase: AttackPhase, perfectOpen: boolean): PowerVisual {
  switch (phase) {
    case "DRAW":
      return "DRAW";
    case "READY":
      return perfectOpen ? "PERFECT" : "READY";
    case "LOOSE":
    case "STRIKE":
    case "HIT":
      return "STRIKE";
    case "STRAINED":
      return "STRAINED";
    case "FRAY":
      return "FRAY";
    default:
      return "SWING";
  }
}

/** Strike = LETHAL (replaces `launchPower >= ZONES.*`). */
export function isStrikeActive(attack: Pick<AttackStateComponent, "phase">): boolean {
  return attack.phase === "LOOSE" || attack.phase === "STRIKE";
}

export function isGripping(attack: Pick<AttackStateComponent, "phase">): boolean {
  return attack.phase === "DRAW" || attack.phase === "READY" || attack.phase === "STRAINED";
}

// ---------------------------------------------------------------------------
// Damage
// ---------------------------------------------------------------------------

/** round((base + perfect) × (1 + 0.10c) × vulnMult); MISS = 0 (03 §4.2). */
export function strikeDamage(outcome: StrikeOutcome, perfect: boolean, chain: number, vulnMult: number): number {
  if (outcome === "MISS") return 0;
  const base = outcome === "CRIT" ? ATTACK.DMG_SPINNERET : ATTACK.DMG_BODY;
  const c = Math.max(0, Math.min(ATTACK.CHAIN.MAX, chain));
  return Math.round((base + (perfect ? ATTACK.DMG_PERFECT_BONUS : 0)) * (1 + ATTACK.CHAIN.DAMAGE_STEP * c) * vulnMult);
}

export interface PhaseClampResult {
  damage: number;
  /** True when this hit lands on (or would cross) a phase threshold: a PHASE BREAK. */
  phaseBreak: boolean;
  /** Threshold HP the hit was clamped to (NaN when not clamped). */
  thresholdHp: number;
}

/**
 * 03 E3: damage that would cross a phase threshold is clamped to land exactly
 * on it; the overflow is lost. `thresholdsHp` are absolute HP values in any
 * order (e.g. [396, 198] for 600 HP). Returns the clamped damage; pass `out`
 * to learn whether it was a phase break.
 */
export function applyPhaseClamp(
  hp: number,
  damage: number,
  thresholdsHp: ReadonlyArray<number>,
  out?: PhaseClampResult
): number {
  let clamped = damage;
  let threshold = Number.NaN;
  if (WEAVER_ENCOUNTER.PHASE_CLAMP) {
    const after = hp - damage;
    // The first threshold this hit reaches is the highest one strictly below hp.
    for (let i = 0; i < thresholdsHp.length; i++) {
      const t = thresholdsHp[i];
      if (t < hp && after <= t && (Number.isNaN(threshold) || t > threshold)) threshold = t;
    }
    if (!Number.isNaN(threshold)) clamped = hp - threshold;
  }
  if (out) {
    out.damage = clamped;
    out.phaseBreak = !Number.isNaN(threshold);
    out.thresholdHp = threshold;
  }
  return clamped;
}

/** Phase thresholds in absolute HP for a max HP (from WEAVER_ENCOUNTER.PHASE_HP_FRAC, skipping 1.0). */
export function phaseThresholdsHp(maxHp: number, out: number[]): number[] {
  out.length = 0;
  const fr = WEAVER_ENCOUNTER.PHASE_HP_FRAC;
  for (let i = 1; i < fr.length; i++) out.push(Math.round(maxHp * fr[i]));
  return out;
}

// ---------------------------------------------------------------------------
// Prediction and sweep (01 §6.3, §7.1). Allocation-free.
// ---------------------------------------------------------------------------

export interface ImpactPrediction {
  predicted: StrikeOutcome | "NONE";
  impactX: number;
  impactY: number;
  /** Closest-approach distance minus R_spinneret (≤ 0 means a crit line). */
  predictedMiss: number;
}

export interface SweptHit {
  hit: boolean;
  outcome: StrikeOutcome;
  /** Contact time fraction along p0→p1. */
  t: number;
  /** Player position at contact. */
  x: number;
  y: number;
  /** Contact normal (from the struck circle's centre toward the player). */
  nx: number;
  ny: number;
}

export interface Point2 {
  x: number;
  y: number;
}

/**
 * The Weaver as the attack maths sees it. `x/y` is the body centre and
 * `spinneretX/Y` the abdomen tip (tether anchor) this tick; `prev*` are the
 * same points at the start of the tick (resolveSwept uses relative motion).
 * Radii are the bare circles; the player radius is added here.
 */
export interface BossSnapshot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  spinneretX: number;
  spinneretY: number;
  prevX?: number;
  prevY?: number;
  prevSpinneretX?: number;
  prevSpinneretY?: number;
  /** Body circle radius (ATTACK.BODY_RADIUS × scale, + onboarding bonus). */
  bodyR?: number;
  /** Spinneret circle radius (difficulty-aware). */
  spinR?: number;
}

/**
 * Earliest t in [0, tMax] where |q + w·t| ≤ r, or −1. Already inside → 0.
 */
function earliestContact(qx: number, qy: number, wx: number, wy: number, r: number, tMax: number): number {
  const c = qx * qx + qy * qy - r * r;
  if (c <= 0) return 0;
  const a = wx * wx + wy * wy;
  if (a < 1e-12) return -1;
  const b = qx * wx + qy * wy;
  if (b >= 0) return -1; // moving apart
  const disc = b * b - a * c;
  if (disc < 0) return -1;
  const t = (-b - Math.sqrt(disc)) / a;
  return t >= 0 && t <= tMax ? t : -1;
}

/** Closest approach distance of q + w·t over t in [0, tMax]; writes the time into scratch[0]. */
const _closest = { t: 0 };
function closestApproach(qx: number, qy: number, wx: number, wy: number, tMax: number): number {
  const a = wx * wx + wy * wy;
  let t = a < 1e-12 ? 0 : -(qx * wx + qy * wy) / a;
  if (t < 0) t = 0;
  if (t > tMax) t = tMax;
  _closest.t = t;
  const dx = qx + wx * t;
  const dy = qy + wy * t;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * 01 §6.3: solves the relative-motion quadratic |P + dir·s·t − (C0 + V·t)| = R
 * for the spinneret (R = spinR + player) and the body (R = bodyR + player), in
 * O(1). The locked flight is straight, so this is exactly what the resolver
 * will see if the Weaver keeps its velocity.
 */
export function predictImpact(
  player: Point2,
  aimPoint: Point2,
  speed: number,
  boss: BossSnapshot,
  out: ImpactPrediction
): ImpactPrediction {
  let dx = aimPoint.x - player.x;
  let dy = aimPoint.y - player.y;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len < 1e-6 || speed <= 0) {
    out.predicted = "NONE";
    out.impactX = player.x;
    out.impactY = player.y;
    out.predictedMiss = Number.POSITIVE_INFINITY;
    return out;
  }
  dx /= len;
  dy /= len;
  const pr = ATTACK.PLAYER_STRIKE_RADIUS;
  const rSpin = (boss.spinR ?? ATTACK.SPINNERET_RADIUS) + pr;
  const rBody = (boss.bodyR ?? ATTACK.BODY_RADIUS) + pr;
  const tMax = ATTACK.STRIKE_MAX_TIME;
  const wx = dx * speed - boss.vx;
  const wy = dy * speed - boss.vy;

  const tSpin = earliestContact(player.x - boss.spinneretX, player.y - boss.spinneretY, wx, wy, rSpin, tMax);
  const tBody = earliestContact(player.x - boss.x, player.y - boss.y, wx, wy, rBody, tMax);
  const closest = closestApproach(player.x - boss.spinneretX, player.y - boss.spinneretY, wx, wy, tMax);
  out.predictedMiss = closest - rSpin;

  let t: number;
  if (tSpin >= 0 && (tBody < 0 || tSpin <= tBody + ATTACK.CRIT_TIE_EPS)) {
    out.predicted = "CRIT";
    t = tSpin;
  } else if (tBody >= 0) {
    out.predicted = "BODY";
    t = tBody;
  } else {
    out.predicted = "MISS";
    t = _closest.t;
  }
  out.impactX = player.x + dx * speed * t;
  out.impactY = player.y + dy * speed * t;
  return out;
}

/**
 * 01 §7.1 swept test for one tick: the player moves p0 → p1 while the body
 * and spinneret move prev → current. Earliest contact per circle in relative
 * motion; CRIT when the spinneret contact is no later than the body contact
 * plus CRIT_TIE_EPS seconds (`dt` converts the fraction to seconds).
 */
export function resolveSwept(p0: Point2, p1: Point2, boss: BossSnapshot, dt: number, out: SweptHit): SweptHit {
  out.hit = false;
  out.outcome = "MISS";
  out.t = 1;
  out.x = p1.x;
  out.y = p1.y;
  out.nx = 0;
  out.ny = 0;

  const pr = ATTACK.PLAYER_STRIKE_RADIUS;
  const rSpin = (boss.spinR ?? ATTACK.SPINNERET_RADIUS) + pr;
  const rBody = (boss.bodyR ?? ATTACK.BODY_RADIUS) + pr;
  const bx0 = boss.prevX ?? boss.x;
  const by0 = boss.prevY ?? boss.y;
  const sx0 = boss.prevSpinneretX ?? boss.spinneretX;
  const sy0 = boss.prevSpinneretY ?? boss.spinneretY;

  // Spinneret: relative start and relative displacement over the tick.
  const qsx = p0.x - sx0;
  const qsy = p0.y - sy0;
  const wsx = p1.x - boss.spinneretX - qsx;
  const wsy = p1.y - boss.spinneretY - qsy;
  const tSpin = earliestContact(qsx, qsy, wsx, wsy, rSpin, 1);

  const qbx = p0.x - bx0;
  const qby = p0.y - by0;
  const wbx = p1.x - boss.x - qbx;
  const wby = p1.y - boss.y - qby;
  const tBody = earliestContact(qbx, qby, wbx, wby, rBody, 1);

  if (tSpin < 0 && tBody < 0) return out;

  const eps = dt > 1e-6 ? ATTACK.CRIT_TIE_EPS / dt : 1;
  const crit = tSpin >= 0 && (tBody < 0 || tSpin <= tBody + eps);
  const t = crit ? tSpin : tBody;
  out.hit = true;
  out.outcome = crit ? "CRIT" : "BODY";
  out.t = t;
  out.x = p0.x + (p1.x - p0.x) * t;
  out.y = p0.y + (p1.y - p0.y) * t;
  const cx = crit ? sx0 + (boss.spinneretX - sx0) * t : bx0 + (boss.x - bx0) * t;
  const cy = crit ? sy0 + (boss.spinneretY - sy0) * t : by0 + (boss.y - by0) * t;
  let nx = out.x - cx;
  let ny = out.y - cy;
  const nl = Math.sqrt(nx * nx + ny * ny);
  if (nl > 1e-6) {
    nx /= nl;
    ny /= nl;
  } else {
    // Degenerate (started inside the centre): push back along the flight.
    const fx = p1.x - p0.x;
    const fy = p1.y - p0.y;
    const fl = Math.sqrt(fx * fx + fy * fy) || 1;
    nx = -fx / fl;
    ny = -fy / fl;
  }
  out.nx = nx;
  out.ny = ny;
  return out;
}

/**
 * Segment p0→p1 (player radius) against a circle at (cx, cy) radius r.
 * True when the swept player touches it (web shred, 01 §7.1).
 */
export function segmentTouchesCircle(p0: Point2, p1: Point2, cx: number, cy: number, r: number): boolean {
  const rr = r + ATTACK.PLAYER_STRIKE_RADIUS;
  const qx = p0.x - cx;
  const qy = p0.y - cy;
  const wx = p1.x - p0.x;
  const wy = p1.y - p0.y;
  return closestApproach(qx, qy, wx, wy, 1) <= rr;
}
