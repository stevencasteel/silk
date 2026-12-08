/**
 * Preset types and the hierarchy validator (05 §1.3). The data lives in
 * `src/core/config/feedback.ts` (FEEDBACK_PRESETS).
 *
 * H1  every nonzero value lies inside its tier band (freeze, trauma, pad
 *     strong, vibrate on-time). Loudness bands are WP5's (cue gains live in
 *     AUDIO.CUES) and are checked by `?audiodebug`.
 * H2  bands strictly increase between tiers for freeze and trauma (minimum
 *     nonzero of tier n > maximum of tier n − 1); pad strong may touch
 *     (05 §2 itself gives GLANCE F1 and LOOSE_STRAINED F2 the same 0.10).
 * H3  a tier ≥ 2 preset with no freeze names a `freezeExempt` reason.
 * H4  only F5 sets trauma 1.0 or freeze 0.25.
 * H5  within a tier, the strongest player-success preset ≥ the strongest
 *     player-harm preset in trauma and freeze (FD4).
 */
import { ATTACK, type HitStopKey } from "../../../core/config/attack";
import { FEEDBACK_TIERS } from "../../../core/config/time";
import {
  FEEDBACK_PRESETS,
  HAPTICS,
  type FeedbackPreset,
  type FeedbackPresetId
} from "../../../core/config/feedback";

export type { FeedbackPreset, FeedbackPresetId };

export interface PresetViolation {
  id: string;
  rule: "H1" | "H2" | "H3" | "H4" | "H5";
  message: string;
}

const EPS = 1e-6;

/** Freeze seconds of a preset (keys resolve into ATTACK.HITSTOP). */
export function freezeOf(p: FeedbackPreset): number {
  if (p.freeze === undefined) return 0;
  if (typeof p.freeze === "number") return p.freeze;
  return ATTACK.HITSTOP[p.freeze as HitStopKey] ?? 0;
}

function padStrongOf(p: FeedbackPreset): number {
  return p.haptic ? HAPTICS.PATTERNS[p.haptic].pad[0] : 0;
}

function vibrateOnOf(p: FeedbackPreset): number {
  if (!p.haptic) return 0;
  const v = HAPTICS.PATTERNS[p.haptic].vibrate;
  let on = 0;
  for (let i = 0; i < v.length; i += 2) on += v[i];
  return on;
}

function inBand(v: number, band: readonly [number, number] | readonly number[]): boolean {
  return v >= band[0] - EPS && v <= band[1] + EPS;
}

/** Runs H1–H5 over FEEDBACK_PRESETS. Empty array = green. Allocates (boot / debug only). */
export function validateFeedbackPresets(
  presets: Readonly<Record<string, FeedbackPreset>> = FEEDBACK_PRESETS
): PresetViolation[] {
  const out: PresetViolation[] = [];
  const ids = Object.keys(presets);

  const tierMin = { freeze: [9, 9, 9, 9, 9, 9], trauma: [9, 9, 9, 9, 9, 9], pad: [9, 9, 9, 9, 9, 9] };
  const tierMax = { freeze: [0, 0, 0, 0, 0, 0], trauma: [0, 0, 0, 0, 0, 0], pad: [0, 0, 0, 0, 0, 0] };
  const succMax = { freeze: [0, 0, 0, 0, 0, 0], trauma: [0, 0, 0, 0, 0, 0] };
  const harmMax = { freeze: [0, 0, 0, 0, 0, 0], trauma: [0, 0, 0, 0, 0, 0] };
  const harmId = { freeze: ["", "", "", "", "", ""], trauma: ["", "", "", "", "", ""] };

  for (const id of ids) {
    const p = presets[id];
    const band = FEEDBACK_TIERS[p.tier];
    const fz = freezeOf(p);
    const tr = p.shake?.add ?? 0;
    const pad = padStrongOf(p);
    const vib = vibrateOnOf(p);

    // H1
    if (fz > 0 && !inBand(fz, band.freeze)) out.push({ id, rule: "H1", message: `freeze ${fz} outside F${p.tier} [${band.freeze.join(", ")}]` });
    if (tr > 0 && !inBand(tr, band.trauma)) out.push({ id, rule: "H1", message: `trauma ${tr} outside F${p.tier} [${band.trauma.join(", ")}]` });
    if (pad > 0 && !inBand(pad, band.padStrong)) out.push({ id, rule: "H1", message: `pad strong ${pad} outside F${p.tier} [${band.padStrong.join(", ")}]` });
    if (vib > band.vibrateMs + EPS) out.push({ id, rule: "H1", message: `vibrate on-time ${vib} ms > F${p.tier} ${band.vibrateMs} ms` });

    // H3
    if (p.tier >= 2 && fz <= 0 && !p.freezeExempt) out.push({ id, rule: "H3", message: `F${p.tier} preset without a freeze needs freezeExempt` });

    // H4
    if (p.tier < 5 && (tr >= 1 - EPS || fz >= ATTACK.HITSTOP.KILL - EPS)) {
      out.push({ id, rule: "H4", message: "only F5 may reach trauma 1.0 or freeze 0.25" });
    }

    const t = p.tier;
    if (fz > 0) {
      tierMin.freeze[t] = Math.min(tierMin.freeze[t], fz);
      tierMax.freeze[t] = Math.max(tierMax.freeze[t], fz);
    }
    if (tr > 0) {
      tierMin.trauma[t] = Math.min(tierMin.trauma[t], tr);
      tierMax.trauma[t] = Math.max(tierMax.trauma[t], tr);
    }
    if (pad > 0) {
      tierMin.pad[t] = Math.min(tierMin.pad[t], pad);
      tierMax.pad[t] = Math.max(tierMax.pad[t], pad);
    }
    if (p.kind === "SUCCESS") {
      succMax.freeze[t] = Math.max(succMax.freeze[t], fz);
      succMax.trauma[t] = Math.max(succMax.trauma[t], tr);
    } else if (p.kind === "HARM") {
      if (fz > harmMax.freeze[t]) {
        harmMax.freeze[t] = fz;
        harmId.freeze[t] = id;
      }
      if (tr > harmMax.trauma[t]) {
        harmMax.trauma[t] = tr;
        harmId.trauma[t] = id;
      }
    }
  }

  // H2
  for (let t = 1; t <= 5; t++) {
    for (const ch of ["freeze", "trauma"] as const) {
      let prevMax = 0;
      for (let k = 0; k < t; k++) prevMax = Math.max(prevMax, tierMax[ch][k]);
      if (tierMin[ch][t] < 9 && tierMin[ch][t] <= prevMax + EPS) {
        out.push({ id: `F${t}`, rule: "H2", message: `${ch}: min ${tierMin[ch][t]} ≤ lower-tier max ${prevMax}` });
      }
    }
    let prevPad = 0;
    for (let k = 0; k < t; k++) prevPad = Math.max(prevPad, tierMax.pad[k]);
    if (tierMin.pad[t] < 9 && tierMin.pad[t] < prevPad - EPS) {
      out.push({ id: `F${t}`, rule: "H2", message: `pad strong: min ${tierMin.pad[t]} < lower-tier max ${prevPad}` });
    }
  }

  // H5
  for (let t = 0; t <= 5; t++) {
    for (const ch of ["freeze", "trauma"] as const) {
      if (harmMax[ch][t] > succMax[ch][t] + EPS) {
        out.push({ id: harmId[ch][t], rule: "H5", message: `F${t} harm ${ch} ${harmMax[ch][t]} > success max ${succMax[ch][t]}` });
      }
    }
  }
  return out;
}
