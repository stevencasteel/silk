/**
 * Pure attack helpers (01 §2.2, TD1). No numbers here: every value comes from
 * ATTACK / ATTACK_DIFFICULTY / WEAVER_ENCOUNTER. Allocation-free.
 * Created by WP0, owned by WP1 (predictImpact / resolveSwept are stubs WP1
 * implements).
 */
import { ATTACK, ATTACK_DIFFICULTY } from "../../../core/config/attack";
import { WEAVER_ENCOUNTER } from "../../../core/config/encounter";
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
// Prediction and sweep (WP1 implements; WP0 ships safe stubs)
// ---------------------------------------------------------------------------

export interface ImpactPrediction {
  predicted: StrikeOutcome | "NONE";
  impactX: number;
  impactY: number;
  /** Closest-approach distance minus R_spinneret. */
  predictedMiss: number;
}

export interface SweptHit {
  hit: boolean;
  outcome: StrikeOutcome;
  /** Contact time fraction along p0→p1. */
  t: number;
  x: number;
  y: number;
  nx: number;
  ny: number;
}

export interface Point2 {
  x: number;
  y: number;
}

export interface BossSnapshot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  spinneretX: number;
  spinneretY: number;
}

/** 01 §6.3 relative-motion quadratic. WP0 stub: always 'NONE'. */
export function predictImpact(
  player: Point2,
  aimPoint: Point2,
  speed: number,
  boss: BossSnapshot,
  out: ImpactPrediction
): ImpactPrediction {
  void player;
  void aimPoint;
  void speed;
  void boss;
  out.predicted = "NONE";
  out.impactX = 0;
  out.impactY = 0;
  out.predictedMiss = Number.POSITIVE_INFINITY;
  return out;
}

/** 01 §7.1 swept circle test. WP0 stub: never hits. */
export function resolveSwept(p0: Point2, p1: Point2, boss: BossSnapshot, out: SweptHit): SweptHit {
  void p0;
  void p1;
  void boss;
  out.hit = false;
  out.outcome = "MISS";
  out.t = 1;
  out.x = 0;
  out.y = 0;
  out.nx = 0;
  out.ny = 0;
  return out;
}
