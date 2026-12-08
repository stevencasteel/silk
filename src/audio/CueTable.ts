/**
 * Cue layers (05 §8.10). `AUDIO.CUES` holds the numbers (gain, voices,
 * interval, class, sends); this file holds the recipes. Every cue with a
 * sample layer has a synth fallback, so the game is fully voiced with zero
 * audio files. Pitch jitter draws from a seeded stream (T9).
 */
import { AUDIO, MUSIC, type CueId, type CueSpec } from "../core/config/audio";
import { rng } from "../core/utils/SeededRng";
import { dbToGain } from "./Loudness";
import { noteHz, type GlideHandle, type Send, type SynthBank, type VoiceBudget } from "./SynthBank";
import { REVERSED_SPLAT, type SamplePool, type SampleOpts } from "./SamplePool";

const RNG = rng("audio.cues");

export interface CueArgs {
  /** World x/y (pan, below-frame muffle). */
  x?: number;
  y?: number;
  /** Playback-rate override (impact speed, strained/ready/perfect). */
  rate?: number;
  /** Cue-specific number: chain, crack index, orb index, progress, duration... */
  value?: number;
  /** Note override (TWANG_DULL A1 at death...). */
  note?: string;
  /** Extra dB on top of the table gain. */
  db?: number;
}

const L = dbToGain;
const j = (amt: number) => 1 + RNG.jitter(amt);

interface Ctx {
  b: SynthBank;
  sp: SamplePool;
  /** Sample opts scratch (reset per call). */
  o: SampleOpts;
  /** Rate multiplier for SIM-class samples (clock.audioRate). */
  simRate: number;
}

type Recipe = (k: Ctx, t: number, g: number, s: Send, a: CueArgs) => void | GlideHandle;

function so(k: Ctx, s: Send, rate = 1, offset = 0, duration?: number, filter?: BiquadFilterType, freq?: number): SampleOpts {
  const o = k.o;
  o.rate = rate * k.simRate; o.offset = offset; o.duration = duration;
  o.pan = s.pan; o.shaft = s.shaft; o.slap = s.slap;
  o.filter = filter ?? "lowpass"; o.freq = freq ?? s.lpf;
  return o;
}

function hitBody(k: Ctx, t: number, g: number, s: Send): void {
  const had = k.sp.play("boss_hit", t, g, so(k, s, 0.97 + RNG.next() * 0.06));
  k.b.sub(t, 45, g * L(1), s);
  k.b.crack(t, g * L(had ? -5 : -1), s);
  if (!had) {
    k.b.noise(t, false, g * L(-2), s, 0.002, 0.18, "lowpass", 1400, 0.7);
    k.b.thud(t, 95, g * L(-2), s);
  }
}

function hitCrit(k: Ctx, t: number, g: number, s: Send): void {
  hitBody(k, t, g, s);
  k.b.metal(t, "GLASS", g * L(-3), s, 320);
  if (!k.sp.play("boss_hit_spider_sounds", t, g * L(-5), so(k, s, 1, 0, 1.2))) {
    k.b.growl(t + 0.02, g * L(-8), s, 0.45, 320, 140);
  }
}

function hurtHeavy(k: Ctx, t: number, g: number, s: Send): void {
  k.b.thud(t, 60, g, s);
  k.b.sub(t, 40, g * L(-3), s);
  if (!k.sp.play("web_hit_player", t, g * L(-6), so(k, s, 0.8))) {
    k.b.noise(t, true, g * L(-6), s, 0.002, 0.2, "lowpass", 900);
  }
}

const PENTA = ["A4", "C5", "D5", "E5", "G5"];
const STRUGGLE = ["A3", "C4", "D4", "E4", "G4", "A4"];

export const RECIPES: Readonly<Record<CueId, Recipe>> = {
  GRIP: (k, t, g, s, a) => {
    const rate = (a.rate ?? 1) * j(0.03);
    if (k.sp.play("stuck-in-web-shot_stick-to-surface", t, g, so(k, s, rate))) {
      k.b.pluck(t, "A5", g * L(-10), s);
    } else {
      k.b.pluck(t, "A5", g * L(-3), s);
      k.b.noise(t, true, g * L(-6), s, 0.001, 0.05, "bandpass", 1800 * rate, 1.2);
    }
  },
  RUNG_CREAK: (k, t, g, s) => {
    if (!k.sp.play("stage3_tether_stretch", t, g, so(k, s, 1.3, 0.4, 0.25, "lowpass", 1500))) {
      k.b.pluck(t, "A2", g * L(-4), s, 0, true);
      k.b.crack(t, g * L(-8), s, 0.03);
    }
  },
  PLUCK_READY: (k, t, g, s) => {
    k.b.pluck(t, MUSIC.PLUCKS.READY, g, s);
    k.b.pluck(t, "A2", g * L(-9), s);
  },
  PERFECT_SHIMMER: (k, t, g, s, a) => {
    k.b.bell(t, MUSIC.PLUCKS.PERFECT, g, s, a.value ?? 0.25);
  },
  STRAIN_TICK: (k, t, g, s) => {
    k.b.metal(t, "TICK", g, s, 420);
  },
  CRACK_SNAP: (k, t, g, s, a) => {
    k.b.crack(t, g, s);
    k.b.pluck(t, "E6", g * L(-8), s, 200 * (a.value ?? 0));
  },
  TWANG: (k, t, g, s) => {
    k.b.pluck(t, "A2", g, s);
    k.b.pluck(t, "E3", g, s);
  },
  TWANG_DULL: (k, t, g, s, a) => {
    k.b.pluck(t, a.note ?? "A2", g, s, 0, true);
  },
  WHOOSH: (k, t, g, s, a) => {
    const rate = (a.rate ?? 1) * j(0.02);
    if (!k.sp.play("player_fling", t, g, so(k, s, rate))) {
      k.b.noise(t, true, g * L(2), s, 0.04, 0.28, "bandpass", 2400 * rate, 0.9, 380);
    }
  },
  WHOOSH_LIGHT: (k, t, g, s) => {
    if (!k.sp.play("player_fling", t, g, so(k, s, 1.3, 0, undefined, "highpass", 600))) {
      k.b.noise(t, true, g, s, 0.02, 0.14, "highpass", 1500, 0.7);
    }
  },
  SUB_THUMP: (k, t, g, s) => {
    k.b.sub(t, 45, g, s);
  },
  SHRED: (k, t, g, s) => {
    const had = k.sp.play("web_break", t, g, so(k, s, 1.35, 0, 0.5));
    k.b.noise(t, true, g * L(had ? -6 : 0), s, 0.001, 0.08, "highpass", 2000, 0.8);
    if (!had) k.b.crack(t + 0.03, g * L(-4), s, 0.04);
  },
  HIT_BODY: (k, t, g, s) => hitBody(k, t, g, s),
  HIT_CRIT: (k, t, g, s) => hitCrit(k, t, g, s),
  PERFECT_BELL: (k, t, g, s) => {
    k.b.bell(t, "E5", g, s, 0.8);
    k.b.bell(t, "A5", g, s, 0.8);
  },
  PLUCK_CHAIN: (k, t, g, s, a) => {
    const c = MUSIC.PLUCKS.CHAIN;
    const i = Math.max(0, Math.min(c.length - 1, (a.value ?? 1) - 1));
    k.b.pluck(t, c[i], g, s);
  },
  CHAIN_LOST: (k, t, g, s) => {
    k.b.pluck(t, "E4", g, s);
    k.b.pluck(t + 0.09, "A3", g, s);
  },
  FWIP: (k, t, g, s) => {
    if (!k.sp.play("player_fling", t, g, so(k, s, 0.8, 0, undefined, "lowpass", 2000))) {
      k.b.noise(t, true, g, s, 0.03, 0.18, "lowpass", 1400, 0.7, 500);
    }
  },
  WHIP_CRACK: (k, t, g, s) => {
    k.b.crack(t, g, s, 0.025);
    k.b.pluck(t, "E5", g * L(-6), s);
  },
  PLUCK_DOWN: (k, t, g, s) => {
    k.b.pluck(t, "A3", g, s, -50);
  },
  GLANCE: (k, t, g, s) => {
    k.b.thud(t, 70, g, s);
    k.b.metal(t, "TICK", g * L(-6), s, 380);
  },
  FRAY_SNAP: (k, t, g, s) => {
    k.b.crack(t, g, s, 0.04);
    k.b.pluck(t, "E5", g * L(-3), s, 0, true, 8000);
    if (!k.sp.play("web_break", t, g * L(-6), so(k, s, 0.8))) {
      k.b.noise(t, true, g * L(-6), s, 0.001, 0.2, "highpass", 1600);
    }
  },
  THUD_SOFT: (k, t, g, s) => {
    k.b.thud(t, 90, g, s);
  },
  WEB_SHOT: (k, t, g, s) => {
    if (!k.sp.play("web_shot", t, g, so(k, s, j(0.03)))) {
      k.b.noise(t, true, g, s, 0.01, 0.2, "bandpass", 1800, 1.5, 3600);
      k.b.pluck(t, "E3", g * L(-10), s);
    }
  },
  CHARGE_WHISTLE: (k, t, g, s, a) => {
    const dur = Math.max(0.2, a.value ?? 1.0);
    return k.b.glide(t, noteHz("E4"), noteHz("E5"), dur, g * L(-4), g * L(4), s);
  },
  THORN_TICK: (k, t, g, s) => {
    k.b.metal(t, "TICK", g, s, 520);
    k.b.crack(t, g * L(-6), s);
  },
  THWIP: (k, t, g, s) => {
    k.b.noise(t, false, g, s, 0.001, 0.03, "bandpass", 1200, 2, 500);
    k.b.pluck(t, "E3", g * L(-8), s);
  },
  THWIP_SOFT: (k, t, g, s) => {
    k.b.noise(t, false, g, s, 0.001, 0.03, "lowpass", 1500, 0.8, 600);
    k.b.pluck(t, "E3", g * L(-8), s);
  },
  BOSS_TAUNT: (k, t, g, s) => {
    if (!k.sp.play("boss_annoyed", t, g, so(k, s, 1.1))) k.b.growl(t, g, s, 0.6, 170, 95);
  },
  BOSS_GRUNT: (k, t, g, s) => {
    if (!k.sp.play("boss_annoyed", t, g, so(k, s, j(0.04), 0, 0.8))) k.b.growl(t, g, s, 0.32, 140, 80);
  },
  BOSS_SCREECH: (k, t, g, s, a) => {
    if (!k.sp.play("boss_hit_spider_sounds", t, g, so(k, s, a.rate ?? 1))) {
      const r = a.rate ?? 1;
      k.b.growl(t, g, s, 1.2, 460 * r, 150 * r);
      k.b.noise(t, false, g * L(-8), s, 0.05, 0.8, "highpass", 3000, 0.7);
    }
  },
  SPLAT: (k, t, g, s) => {
    if (!k.sp.play("web_splat", t, g, so(k, s, j(0.05)))) {
      k.b.noise(t, true, g, s, 0.003, 0.12, "lowpass", 900, 0.8);
      k.b.thud(t, 120, g * L(-10), s);
    }
  },
  EXPOSED_CHIME: (k, t, g, s) => {
    k.b.bell(t, "A5", g, s, 0.9);
    k.b.bell(t, "E6", g, s, 0.9);
  },
  EXPOSED_END: (k, t, g, s) => {
    k.b.bell(t, "E6", g, s, 0.4);
    k.b.bell(t + 0.12, "A5", g, s, 0.4);
  },
  BASS_SWELL: (k, t, g, s, a) => {
    const dur = Math.max(0.2, a.value ?? 0.8);
    return k.b.glide(t, noteHz("A1"), noteHz("A1"), dur, g * L(-3), g * L(3), s, true, 200, 1200);
  },
  LUNGE_RUSH: (k, t, g, s) => {
    k.sp.play("player_fling", t, g, so(k, s, 0.6));
    k.b.noise(t, true, g * L(-3), s, 0.05, 0.45, "lowpass", 1200, 0.7);
  },
  THUD: (k, t, g, s) => {
    k.b.thud(t, 60, g, s, 0.22);
  },
  SHOCK_HUM: (k, t, g, s, a) => {
    const dur = Math.max(0.2, a.value ?? 1.27);
    k.b.glide(t, 110, 110, dur, g * L(-9), g * L(-3), s);
    return k.b.glide(t, 55, 55, dur, g * L(-3), g * L(3), s);
  },
  SHOCK_BOOM: (k, t, g, s) => {
    k.b.sub(t, 38, g, s, 0.6);
    k.b.noise(t, false, g * L(-4), s, 0.005, 0.4, "lowpass", 800, 0.7);
  },
  LAMP_DIE: (k, t, g, s) => {
    k.b.metal(t, "CLANK", g, s, 90);
    k.b.glide(t, 120, 60, 0.4, g * L(-6), 0, s);
  },
  LAMP_ON: (k, t, g, s) => {
    k.b.thud(t, 110, g * L(-3), s, 0.1);
    k.b.glide(t, 120, 120, 0.6, 0, g * L(-6), s);
  },
  GAIT_TAP: (k, t, g, s) => {
    k.b.metal(t, "TICK", g, s, 260 * j(0.08), 0.05);
  },
  HURT_THORN: (k, t, g, s) => {
    const had = k.sp.play("web_hit_player", t, g, so(k, s, 0.9));
    k.b.thud(t, 90, g * L(-2), s);
    k.b.noise(t, false, g * L(had ? -8 : -3), s, 0.002, 0.2, "highpass", 3000, 0.7);
    if (!had) k.b.crack(t, g * L(-3), s);
  },
  HURT_SPIKE: (k, t, g, s) => {
    const had = k.sp.play("touched_spike", t, g, so(k, s, j(0.03)));
    k.b.thud(t, 85, g * L(-2), s);
    if (!had) {
      k.b.crack(t, g * L(-1), s, 0.05);
      k.b.metal(t, "TICK", g * L(-4), s, 600);
    }
  },
  HURT_HEAVY: (k, t, g, s) => hurtHeavy(k, t, g, s),
  TINK: (k, t, g, s) => {
    k.b.metal(t, "TICK", g, s, 700);
    k.b.bell(t, "A6", g * L(-6), s, 0.15);
  },
  WEBBED: (k, t, g, s) => {
    const had = k.sp.play("web_hit_player", t, g, so(k, s, 0.95, 0, undefined, "lowpass", 1800));
    if (!k.sp.play("web_splat", t, g * L(-4), so(k, s, 0.95))) {
      k.b.noise(t, true, g * L(had ? -4 : 0), s, 0.01, 0.3, "lowpass", 1200, 0.7);
    }
    if (!had) k.b.pluck(t, "A2", g * L(-4), s, 0, true);
  },
  STRUGGLE_TICK: (k, t, g, s, a) => {
    const i = Math.max(0, Math.min(STRUGGLE.length - 1, Math.floor((a.value ?? 0) * (STRUGGLE.length - 1) + 0.0001)));
    k.b.pluck(t, STRUGGLE[i], g, s, 0, true);
  },
  WEB_BREAK: (k, t, g, s) => {
    const had = k.sp.play("web_break", t, g, so(k, s, j(0.03)));
    k.b.noise(t, true, g * L(had ? -6 : 0), s, 0.001, 0.12, "highpass", 2000, 0.8);
    if (!had) {
      k.b.crack(t, g * L(-3), s);
      k.b.pluck(t + 0.02, "A4", g * L(-8), s);
    }
  },
  LAST_THREAD: (k, t, g, s) => {
    k.b.glide(t, noteHz("A2"), noteHz("A2"), 0.8, 0.0001, g, s);
    k.b.pluck(t + 0.4, "A3", g * L(-6), s);
  },
  HEAL_CHIME: (k, t, g, s, a) => {
    k.b.bell(t, noteHz("E5", 100 * (a.value ?? 0)), g, s, 0.5);
  },
  BUG_POP: (k, t, g, s) => {
    if (k.sp.play("health_bug_rupture", t, g, so(k, s, j(0.04)))) {
      k.b.metal(t, "GLASS", g * L(-8), s, 500, 0.15);
    } else {
      k.b.metal(t, "GLASS", g * L(-2), s, 500, 0.2);
      k.b.noise(t, true, g * L(-3), s, 0.001, 0.08, "bandpass", 1400, 1);
    }
  },
  CLANK: (k, t, g, s) => {
    k.b.metal(t, "CLANK", g, s);
  },
  SPAWN_TICK: (k, t, g, s) => {
    k.b.metal(t, "TICK", g, s, 340);
    k.b.pluck(t, "E2", g * L(-6), s, 0, true);
  },
  MATERIALIZE: (k, t, g, s) => {
    if (!k.sp.play(REVERSED_SPLAT, t, g, so(k, s, 1.2))) {
      k.b.noise(t, true, g, s, 0.3, 0.05, "lowpass", 1500, 0.7);
    }
  },
  KILL_IMPACT: (k, t, g, s) => {
    hitCrit(k, t, g, s);
    k.b.sub(t, 60, g * L(1), s, 1.2, 30);
  },
  DEATH_RISER: (k, t, g, s) => {
    k.b.noise(t, false, g, s, 1.0, 0.08, "lowpass", 200, 0.7, 6000);
  },
  SHATTER: (k, t, g, s) => {
    const had = k.sp.play("boss_death", t, g, so(k, s));
    k.b.metal(t, "GLASS", g * L(had ? -4 : 0), s, noteHz(300, 30), 0.6);
    k.b.metal(t + 0.01, "GLASS", g * L(had ? -4 : 0), s, noteHz(300, -30), 0.6);
    k.b.sub(t, 32, g * L(-2), s, 0.9);
    if (!had) k.b.noise(t, false, g * L(-6), s, 0.002, 1.0, "lowpass", 3000, 0.7, 400);
  },
  PLAYER_DEATH: (k, t, g, s) => {
    if (!k.sp.play("player_death_slowmo", t, g, so(k, s))) {
      k.b.sub(t, 80, g, s, 1.5, 30);
      k.b.pluck(t + 0.05, "A1", g * L(-4), s, 0, true);
    }
    hurtHeavy(k, t, g * L(-2), s);
  },
  DEFEAT_BED: (k, t, g, s) => {
    if (!k.sp.play("player_death_rumble", t, g, so(k, s))) {
      k.b.noise(t, true, g, s, 1.0, 4.0, "lowpass", 220, 0.7);
      k.b.sub(t, 34, g * L(-4), s, 3.0);
    }
  },
  // ---- UI (UI bus, never ducked) -----------------------------------------
  UI_MOVE: (k, t, g, s, a) => {
    k.b.pluck(t, PENTA[Math.abs(Math.floor(a.value ?? 0)) % PENTA.length], g, s);
  },
  UI_CONFIRM: (k, t, g, s) => {
    k.b.pluck(t, "A4", g, s);
    k.b.pluck(t, "E5", g, s);
  },
  UI_BACK: (k, t, g, s) => {
    k.b.pluck(t, "E4", g, s);
    k.b.pluck(t + 0.07, "A3", g, s);
  },
  UI_PAUSE: (k, t, g, s) => {
    k.b.pluck(t, "E4", g, s, 0, true);
    k.b.pluck(t + 0.08, "A3", g, s, 0, true);
  },
  UI_RESUME: (k, t, g, s) => {
    k.b.pluck(t, "A3", g, s);
    k.b.pluck(t + 0.08, "E4", g, s);
  },
  UI_TICK: (k, t, g, s) => {
    k.b.metal(t, "TICK", g, s, 500, 0.02);
  },
  UI_STEP: (k, t, g, s) => {
    k.b.pluck(t, "A4", g, s);
    k.b.pluck(t + 0.09, "E5", g, s);
  },
  UI_REVEAL: (k, t, g, s) => {
    k.b.bell(t, "E5", g, s, 0.5);
  },
  UI_DING: (k, t, g, s) => {
    k.b.bell(t, "A5", g, s, 0.6);
    k.b.pluck(t, "E5", g * L(-6), s);
  },
  UI_ERROR: (k, t, g, s) => {
    k.b.pluck(t, "Bb2", g, s, 0, true);
  },
  CALLOUT_FAIL: (k, t, g, s) => {
    k.b.pluck(t, "A2", g, s, 0, true);
  },
};

/** Typical tail per cue for the voice budget. */
function tailOf(spec: CueSpec): number {
  return spec.tier >= 4 ? 2.0 : spec.tier >= 2 ? 0.8 : 0.5;
}

/**
 * Plays cues: retrigger interval, per-cue voice count, global budget,
 * priority drop, pan, below-frame muffle, night-mode trims.
 */
export class CuePlayer {
  private readonly lastAt = new Map<CueId, number>();
  private readonly ends = new Map<CueId, Float64Array>();
  private readonly ctx: Ctx;
  private readonly uiCtx: Ctx;
  private readonly send: Send = { pan: 0, shaft: 0, slap: 0, lpf: 20000 };
  private readonly emptyArgs: CueArgs = {};
  /** Set per frame by the director. */
  camY = 0;
  nightMode = false;
  /** Count of cues dropped by the budget (debug). */
  dropped = 0;

  constructor(
    sfx: SynthBank, ui: SynthBank, sp: SamplePool,
    private readonly sfxBudget: VoiceBudget, private readonly uiBudget: VoiceBudget,
    private readonly onPlayed: (id: CueId) => void,
  ) {
    this.ctx = { b: sfx, sp, o: {}, simRate: 1 };
    this.uiCtx = { b: ui, sp, o: {}, simRate: 1 };
  }

  set audioRate(r: number) {
    this.ctx.simRate = r;
  }

  /** Plays `id` at context time `t`. Returns a glide handle for sustained cues, else null. */
  play(id: CueId, t: number, args?: CueArgs): GlideHandle | null {
    const spec = AUDIO.CUES[id];
    const recipe = RECIPES[id];
    if (!spec || !recipe) return null;
    const a = args ?? this.emptyArgs;
    const last = this.lastAt.get(id) ?? -1e9;
    if (t - last < spec.minInterval) return null;

    let ends = this.ends.get(id);
    if (!ends) {
      ends = new Float64Array(Math.max(1, spec.voices));
      this.ends.set(id, ends);
    }
    let slot = 0;
    let busy = 0;
    for (let i = 0; i < ends.length; i++) {
      if (ends[i] > t) busy++;
      if (ends[i] < ends[slot]) slot = i;
    }
    const priority = Math.min(3, spec.tier);
    if (busy >= ends.length && priority < 2) { this.dropped++; return null; }
    const tail = tailOf(spec);
    const budget = spec.cls === "UI" ? this.uiBudget : this.sfxBudget;
    if (!budget.claim(t, t + tail, priority)) { this.dropped++; return null; }
    ends[slot] = t + tail;
    this.lastAt.set(id, t);

    const s = this.send;
    const x = a.x;
    s.pan = x === undefined ? 0 : Math.max(-1, Math.min(1, x / AUDIO.PAN_HALF_WIDTH)) * AUDIO.PAN_SCALE;
    s.shaft = spec.shaft ?? 0;
    s.slap = spec.slap ?? 0;
    s.lpf = a.y !== undefined && a.y - this.camY < AUDIO.BELOW_FRAME_Y ? AUDIO.BELOW_FRAME_LPF : 20000;
    let db = spec.gainDb + (a.db ?? 0);
    if (this.nightMode && spec.tier >= 4) db += AUDIO.MASTER.NIGHT.highTierCutDb;
    const k = spec.cls === "UI" ? this.uiCtx : this.ctx;
    const prevRate = k.simRate;
    if (spec.cls !== "SIM") k.simRate = 1;
    const h = recipe(k, t, dbToGain(db), s, a);
    k.simRate = prevRate;
    this.onPlayed(id);
    return h ?? null;
  }
}
