/**
 * Player-facing copy (04 §13). Glyph tokens in braces resolve per device in
 * `resolvePrompt` (U15). No string is assembled from enum names.
 */
import type { CalloutId, CoachId, BootStage } from "../../contracts/GameplayTypes";

export type CalloutPriority = 1 | 2 | 3;

/** 01 §9.2 + 03 §4.3 + 04. `{N}` takes the event value. retire 0 = never. */
export const CALLOUTS: Record<CalloutId, { text: string; pri: CalloutPriority; retire: number }> = {
  READY: { text: "READY", pri: 1, retire: 3 },
  LET_GO: { text: "LET GO", pri: 1, retire: 3 },
  TOO_EARLY: { text: "TOO EARLY: WAIT FOR THE RING", pri: 3, retire: 0 },
  MISSED: { text: "MISSED: LEAD IT", pri: 3, retire: 0 },
  GLANCE: { text: "ONLY A STRIKE HURTS IT", pri: 3, retire: 2 },
  HELD_TOO_LONG: { text: "HELD TOO LONG", pri: 3, retire: 0 },
  HIT_BODY: { text: "−{N}", pri: 2, retire: 0 },
  HIT_CRIT: { text: "SPINNERET −{N}", pri: 2, retire: 0 },
  PERFECT: { text: "+10 PERFECT", pri: 2, retire: 0 },
  CHAIN: { text: "CHAIN ×{N}", pri: 2, retire: 0 },
  SHREDDED: { text: "SHREDDED", pri: 2, retire: 2 },
  AIM_TIP: { text: "AIM FOR THE SPINNERET: RELEASE ON THE {STAR}", pri: 1, retire: 1 },
  HOP_TIP: { text: "TAP THE OTHER SIDE TO HOP", pri: 1, retire: 1 },
  EXPOSED_TIP: { text: "EXPOSED: STRIKE NOW", pri: 1, retire: 3 },
  INTERRUPT: { text: "INTERRUPTED", pri: 2, retire: 0 },
  PARRY: { text: "PARRY", pri: 2, retire: 0 },
  BRACED: { text: "IT'S BRACED: WAIT", pri: 3, retire: 2 },
  GATHER_TIP: { text: "GRAB A WALL!", pri: 3, retire: 0 },
  PHASE_BREAK: { text: "PHASE BREAK", pri: 2, retire: 0 },
  SEVER: { text: "LET GO", pri: 3, retire: 0 },
  FIRST_HIT: { text: "HIT. TENSION IS POWER.", pri: 2, retire: 0 },
  BROKE_FREE: { text: "FREE", pri: 2, retire: 0 },
  ANCHORED: { text: "ANCHORED", pri: 2, retire: 0 },
  LAST_THREAD: { text: "LAST THREAD", pri: 3, retire: 0 }
};

export interface CoachCopy {
  head: string;
  key: string;
  pad?: string;
  touch?: string;
}

/** 04 §7.3 / §7.4. `key` is the keyboard/mouse body; pad/touch override. */
export const COACH: Record<CoachId, CoachCopy> = {
  FT_GRIP: {
    head: "GRAB THE WALL",
    key: "Hold {GRIP_L} or {GRIP_R}",
    pad: "Hold {GRIP_L} or {GRIP_R}",
    touch: "Hold the left or right side of the screen"
  },
  FT_DRAW: { head: "KEEP HOLDING", key: "The ring is drawing." },
  FT_LOOSE: { head: "LET GO", key: "Release {GRIP_HELD}", touch: "Lift your finger" },
  FT_STRAIN: { head: "LET GO: THE THREAD IS FRAYING", key: "Release {GRIP_HELD} now", touch: "Lift your finger now" },
  CLIMB_TIP: { head: "CLIMB AND SLIDE", key: "{CLIMB} climb · {SLIDE} slide. Your height sets the flight.", touch: "Drag up to climb, down to slide." },
  RETICLE_TIP: { head: "READ THE MARK", key: "{DIAMOND} will hit. {DIAMOND_STAR} hits the spinneret for more." },
  AIM_TIP: { head: "AIM FOR THE SPINNERET", key: "Release on the {STAR}. It pauses at each wall: strike then." },
  HOP_TIP: { head: "HOP", key: "Tap {HOP} to hop to the other wall.", touch: "Tap the other side to hop." },
  STRUGGLE_TIP: { head: "BREAK FREE", key: "Alternate {GRIP_L} {GRIP_R} to tear the web." },
  THREAT_TIP: { head: "READ THE THREAT", key: "Hatched = incoming. Barbed shots hurt. Fuzzy shots trap." },
  SHRED_TIP: { head: "SHRED", key: "Strikes tear straight through webs." },
  REEL_TIP: { head: "IN THE AIR", key: "{REEL_IN} reel in · {PAY_OUT} let out.", touch: "Hold the middle to reel in." },
  CHAIN_TIP: { head: "CHAIN", key: "Strike again within 3.5 s to chain: faster draws, more damage." },
  HEAL_TIP: { head: "HEAL", key: "Strike a lantern mite to heal." },
  BRACE_TIP: { head: "BRACE", key: "Tip: a second finger in the middle keeps your grip while you slide." },
  LUNGE_TIP: { head: "IT LUNGES NOW", key: "From phase 2, body hits make it lunge. Spinneret hits stun it." }
};

export const BOOT_LABEL: Record<BootStage, string> = {
  CODE: "Opening the shaft",
  FONTS: "Opening the shaft",
  TEXTURES: "Spinning silk",
  AUDIO: "Tuning the thread",
  WORLD: "Waking the Weaver",
  SHADERS: "Lighting the lamps",
  READY: "Ready"
};

export const LOADING_TIPS = [
  "Hold {GRIP_L} or {GRIP_R} to grab a wall. Let go when the ring closes.",
  "Release on the {STAR} for a perfect strike.",
  "Crits land when the Weaver pauses at a wall.",
  "Strikes tear straight through webs.",
  "Hold too long and the thread frays.",
  "Strike again quickly to build a chain."
];

export const FATAL_COPY = {
  WEBGL_UNAVAILABLE: {
    head: "SILK can't start graphics",
    body: "Your browser has hardware acceleration turned off or unavailable. Turn it on in browser settings, then reload."
  },
  CONTEXT_LOST: { head: "The graphics device reset", body: "This can happen after sleep or a driver update." },
  ASSET_FAILED: { head: "Some files didn't arrive", body: "Check your connection and try again." },
  UNKNOWN: { head: "Something went wrong", body: "Reloading usually fixes it." }
} as const;

export const DIFFICULTY_COPY = {
  STORY: { name: "STORY", line: "Wide timing, aim help, fraying never costs health." },
  NORMAL: { name: "NORMAL", line: "The fight as designed." },
  HARD: { name: "HARD", line: "Tighter timing, smaller spinneret, less time to hold." }
} as const;

export const PHASE_NAMES: Record<2 | 3, string> = { 2: "BROWN-OUT", 3: "BROOD LIGHT" };

export const TOP_FAILURE_TIP = {
  NONE: "",
  FRAYS: "HELD TOO LONG: let go before the third crack.",
  MISSES: "MISSING: watch the mark. A diamond means it will hit.",
  DROPS: "LETTING GO EARLY: wait for the ring to close.",
  WEBBED: "WEBBED: hop to the other wall when a fuzzy shot comes."
} as const;

export const VERSION = "v0.9";
