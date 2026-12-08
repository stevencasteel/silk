/**
 * Procedural SFX instruments (05 §8.9), pre-built at unlock and pooled.
 * Every voice owns a Strip (level → filter → panner → bus, + shaft/slap
 * sends), so one-shots overlap instead of cutting each other off.
 */
import * as Tone from "tone";
import { AUDIO } from "../core/config/audio";
import { dbToGain } from "./Loudness";
import type { Buses } from "./Buses";

/** Shared, mutable flags read at trigger time. */
export const AUDIO_FLAGS = { mono: false, nightMode: false };

export class Strip {
  readonly level: Tone.Gain;
  readonly filter: Tone.Filter;
  readonly panner: Tone.Panner;
  private readonly shaftSend: Tone.Gain;
  private readonly slapSend: Tone.Gain;

  constructor(dest: Tone.InputNode, buses: Buses) {
    this.panner = new Tone.Panner(0).connect(dest);
    this.filter = new Tone.Filter({ type: "lowpass", frequency: 20000, rolloff: -12 }).connect(this.panner);
    this.level = new Tone.Gain(0).connect(this.filter);
    this.shaftSend = new Tone.Gain(0).connect(buses.shaft);
    this.slapSend = new Tone.Gain(0).connect(buses.slap);
    this.panner.connect(this.shaftSend);
    this.panner.connect(this.slapSend);
  }

  set(t: number, lin: number, pan: number, shaft: number, slap: number,
      type: BiquadFilterType = "lowpass", freq = 20000, q = 1): void {
    this.level.gain.cancelScheduledValues(t);
    this.level.gain.setValueAtTime(lin, t);
    this.filter.frequency.cancelScheduledValues(t);
    this.panner.pan.setValueAtTime(AUDIO_FLAGS.mono ? 0 : pan, t);
    this.shaftSend.gain.setValueAtTime(shaft, t);
    this.slapSend.gain.setValueAtTime(slap, t);
    if (this.filter.type !== type) this.filter.type = type;
    this.filter.frequency.setValueAtTime(freq, t);
    this.filter.Q.setValueAtTime(q, t);
  }

  dispose(): void {
    this.level.dispose(); this.filter.dispose(); this.panner.dispose();
    this.shaftSend.dispose(); this.slapSend.dispose();
  }
}

/** Global voice budget (05 §8.5: SFX ≤ 32, UI ≤ 6). */
export class VoiceBudget {
  private readonly ends: Float64Array;
  private cursor = 0;
  constructor(readonly cap: number) {
    this.ends = new Float64Array(cap * 2);
  }
  active(now: number): number {
    let n = 0;
    for (let i = 0; i < this.ends.length; i++) if (this.ends[i] > now) n++;
    return n;
  }
  /** Reserve a voice; false (drop) when over the cap and the cue is low priority. */
  claim(now: number, until: number, priority: number): boolean {
    if (this.active(now) >= this.cap && priority < 2) return false;
    // Overwrite the oldest slot (steals the oldest record).
    let idx = this.cursor;
    let min = Infinity;
    for (let i = 0; i < this.ends.length; i++) {
      if (this.ends[i] < min) { min = this.ends[i]; idx = i; }
    }
    this.ends[idx] = until;
    this.cursor = (idx + 1) % this.ends.length;
    return true;
  }
}

interface Voice<T> { node: T; strip: Strip; busyUntil: number }

class Pool<T extends Tone.ToneAudioNode> {
  readonly items: Voice<T>[] = [];
  constructor(count: number, make: () => T, dest: Tone.InputNode, buses: Buses, trimDb: number) {
    for (let i = 0; i < count; i++) {
      const strip = new Strip(dest, buses);
      const node = make();
      const trim = new Tone.Gain(dbToGain(trimDb));
      node.chain(trim, strip.level);
      this.items.push({ node, strip, busyUntil: 0 });
      this.trims.push(trim);
    }
  }
  private readonly trims: Tone.Gain[] = [];
  take(now: number, dur: number): Voice<T> {
    let best = this.items[0];
    for (const v of this.items) {
      if (v.busyUntil <= now) { best = v; break; }
      if (v.busyUntil < best.busyUntil) best = v;
    }
    best.busyUntil = now + dur;
    return best;
  }
  dispose(): void {
    for (const v of this.items) { v.node.dispose(); v.strip.dispose(); }
    for (const t of this.trims) t.dispose();
  }
}

const S = AUDIO.SYNTHS;
const TRIM = AUDIO.SYNTH_TRIM;

export function noteHz(note: string | number, cents = 0): number {
  const f = typeof note === "number" ? note : Tone.Frequency(note).toFrequency();
  return cents === 0 ? f : f * Math.pow(2, cents / 1200);
}

export type GlideHandle = { node: Tone.FMSynth; strip: Strip; busyUntil: number };

export interface Send { pan: number; shaft: number; slap: number; lpf: number }

/** One instrument family per destination bus (SFX and UI each get one). */
export class SynthBank {
  private readonly pluckP: Pool<Tone.PluckSynth>;
  private readonly dullP: Pool<Tone.PluckSynth>;
  private readonly bellP: Pool<Tone.FMSynth>;
  private readonly subP: Pool<Tone.MembraneSynth>;
  private readonly noiseWP: Pool<Tone.NoiseSynth>;
  private readonly noisePP: Pool<Tone.NoiseSynth>;
  private readonly metalP: Pool<Tone.MetalSynth>;
  private readonly growlP: Pool<Tone.FMSynth>;
  private readonly glideP: Pool<Tone.FMSynth>;
  private readonly pools: Pool<Tone.ToneAudioNode>[];

  constructor(dest: Tone.InputNode, buses: Buses, small: boolean) {
    const k = small ? 0.5 : 1;
    const n = (x: number) => Math.max(1, Math.round(x * k));
    this.pluckP = new Pool(n(S.PLUCK.pool), () => new Tone.PluckSynth({
      attackNoise: S.PLUCK.attackNoise, dampening: S.PLUCK.dampening, resonance: S.PLUCK.resonance,
    }), dest, buses, TRIM.PLUCK);
    this.dullP = new Pool(n(S.PLUCK_DULL.pool), () => new Tone.PluckSynth({
      attackNoise: S.PLUCK_DULL.attackNoise, dampening: S.PLUCK_DULL.dampening, resonance: S.PLUCK_DULL.resonance,
    }), dest, buses, TRIM.PLUCK_DULL);
    this.bellP = new Pool(n(S.BELL.pool), () => new Tone.FMSynth({
      harmonicity: S.BELL.harmonicity, modulationIndex: S.BELL.modulationIndex,
      envelope: { attack: 0.002, decay: S.BELL.decay, sustain: 0, release: 0.6 },
      modulationEnvelope: { attack: 0.002, decay: 0.2, sustain: 0, release: 0.3 },
    }), dest, buses, TRIM.BELL);
    this.subP = new Pool(n(S.SUB.pool), () => new Tone.MembraneSynth({
      pitchDecay: S.SUB.pitchDecay, octaves: S.SUB.octaves,
      envelope: { attack: 0.001, decay: S.SUB.decay, sustain: 0, release: 0.1 },
    }), dest, buses, TRIM.SUB);
    this.noiseWP = new Pool(n(3), () => new Tone.NoiseSynth({
      noise: { type: "white" }, envelope: { attack: 0.001, decay: 0.06, sustain: 0, release: 0.02 },
    }), dest, buses, TRIM.CRACK);
    this.noisePP = new Pool(n(2), () => new Tone.NoiseSynth({
      noise: { type: "pink" }, envelope: { attack: 0.001, decay: 0.08, sustain: 0, release: 0.05 },
    }), dest, buses, TRIM.TEAR);
    this.metalP = new Pool(n(3), () => new Tone.MetalSynth({
      harmonicity: S.TICK.harmonicity, resonance: S.TICK.resonance, modulationIndex: 20, octaves: 1,
      envelope: { attack: 0.001, decay: S.TICK.decay, release: 0.01 },
    }), dest, buses, TRIM.TICK);
    this.growlP = new Pool(1, () => new Tone.FMSynth({
      harmonicity: 0.5, modulationIndex: 14, oscillator: { type: "sawtooth" },
      envelope: { attack: 0.04, decay: 0.3, sustain: 0.5, release: 0.3 },
      modulationEnvelope: { attack: 0.05, decay: 0.2, sustain: 0.6, release: 0.3 },
    }), dest, buses, TRIM.GROWL);
    this.glideP = new Pool(n(4), () => new Tone.FMSynth({
      harmonicity: 1, modulationIndex: 1.5, oscillator: { type: "sine" },
      envelope: { attack: 0.02, decay: 0.1, sustain: 1, release: 0.25 },
      modulationEnvelope: { attack: 0.05, decay: 0.2, sustain: 0.5, release: 0.3 },
    }), dest, buses, -6);
    this.pools = [this.glideP, this.pluckP, this.dullP, this.bellP, this.subP, this.noiseWP, this.noisePP, this.metalP, this.growlP];
  }

  pluck(t: number, note: string | number, lin: number, s: Send, cents = 0, dull = false, dampening?: number): void {
    const v = (dull ? this.dullP : this.pluckP).take(t, 1.0);
    v.strip.set(t, lin, s.pan, s.shaft, s.slap, "lowpass", s.lpf);
    const base = dull ? S.PLUCK_DULL.dampening : S.PLUCK.dampening;
    v.node.dampening = dampening ?? base;
    v.node.triggerAttackRelease(noteHz(note, cents), 0.8, t);
  }

  bell(t: number, note: string | number, lin: number, s: Send, release = 0.6): void {
    const v = this.bellP.take(t, 0.3 + release);
    v.strip.set(t, lin, s.pan, s.shaft, s.slap, "lowpass", s.lpf);
    v.node.envelope.release = Math.max(0.05, release);
    v.node.triggerAttackRelease(noteHz(note), 0.05, t, 1);
  }

  /** Sub thump / boom / sweep (`sweepTo` > 0: pitch glides start → sweepTo over `dur`). */
  sub(t: number, hz: number, lin: number, s: Send, dur = 0.35, sweepTo = 0): void {
    const v = this.subP.take(t, dur + 0.2);
    v.strip.set(t, lin, s.pan, s.shaft, s.slap, "lowpass", s.lpf);
    const syn = v.node;
    if (sweepTo > 0) {
      syn.octaves = Math.max(0.1, Math.log2(hz / sweepTo));
      syn.pitchDecay = dur;
      syn.envelope.decay = dur * 1.1;
      syn.triggerAttackRelease(sweepTo, dur, t, 1);
    } else {
      syn.octaves = S.SUB.octaves;
      syn.pitchDecay = S.SUB.pitchDecay;
      syn.envelope.decay = dur;
      syn.triggerAttackRelease(hz, Math.min(0.1, dur), t, 1);
    }
  }

  /** Low thud (05 THUD, 70–90 Hz, decay 0.15). */
  thud(t: number, hz: number, lin: number, s: Send, decay: number = S.THUD.decay): void {
    const v = this.subP.take(t, decay + 0.1);
    v.strip.set(t, lin, s.pan, s.shaft, s.slap, "lowpass", s.lpf);
    v.node.octaves = S.THUD.octaves;
    v.node.pitchDecay = S.THUD.pitchDecay;
    v.node.envelope.decay = decay;
    v.node.triggerAttackRelease(hz, 0.05, t, 1);
  }

  /**
   * Filtered noise burst: white (crack, hiss, boom) or pink (tear, whoosh).
   * `sweepTo` glides the filter centre over the burst.
   */
  noise(t: number, pink: boolean, lin: number, s: Send, attack: number, decay: number,
        type: BiquadFilterType, freq: number, q = 1, sweepTo = 0): void {
    const v = (pink ? this.noisePP : this.noiseWP).take(t, attack + decay + 0.05);
    v.strip.set(t, lin, s.pan, s.shaft, s.slap, type, freq, q);
    if (sweepTo > 0) v.strip.filter.frequency.exponentialRampToValueAtTime(sweepTo, t + attack + decay);
    v.node.envelope.attack = attack;
    v.node.envelope.decay = decay;
    v.node.triggerAttackRelease(attack + decay, t, 1);
  }

  /** Chitin crack (05 CRACK: white burst → BP 2.5 kHz Q 2). */
  crack(t: number, lin: number, s: Send, decay: number = S.CRACK.decay): void {
    this.noise(t, false, lin, s, 0.001, decay, "bandpass", S.CRACK.bp, S.CRACK.q);
  }

  /** Metallic voice: tick (harm 12), glass (5.1), clank (3.1). */
  metal(t: number, kind: "TICK" | "GLASS" | "CLANK", lin: number, s: Send, hz = 0, decay = 0): void {
    const v = this.metalP.take(t, 0.5);
    const syn = v.node;
    let trimDb = 0;
    if (kind === "TICK") {
      syn.harmonicity = S.TICK.harmonicity; syn.resonance = S.TICK.resonance; syn.modulationIndex = 20; syn.octaves = 1;
      syn.envelope.decay = decay || S.TICK.decay;
    } else if (kind === "GLASS") {
      syn.harmonicity = S.GLASS.harmonicity; syn.resonance = S.GLASS.resonance;
      syn.modulationIndex = S.GLASS.modulationIndex; syn.octaves = S.GLASS.octaves;
      syn.envelope.decay = decay || S.GLASS.decay;
      trimDb = TRIM.GLASS - TRIM.TICK;
    } else {
      syn.harmonicity = S.CLANK.harmonicity; syn.resonance = S.CLANK.resonance; syn.modulationIndex = 16; syn.octaves = 1.2;
      syn.envelope.decay = decay || S.CLANK.decay;
      trimDb = TRIM.CLANK - TRIM.TICK;
    }
    v.strip.set(t, lin * dbToGain(trimDb), s.pan, s.shaft, s.slap, "lowpass", s.lpf);
    syn.triggerAttackRelease(hz || (kind === "CLANK" ? 140 : 300), 0.02, t, 1);
  }

  /** Boss-vocal stand-in when the recordings are absent: a falling FM growl. */
  growl(t: number, lin: number, s: Send, dur: number, fromHz: number, toHz: number): void {
    const v = this.growlP.take(t, dur + 0.3);
    v.strip.set(t, lin, s.pan, s.shaft, s.slap, "lowpass", 1400, 1);
    v.node.triggerAttackRelease(fromHz, dur, t, 1);
    v.node.frequency.exponentialRampToValueAtTime(toHz, t + dur);
  }

  /**
   * Sustained glide (risers, charge whistle, bass swell, hum): pitch
   * fromHz → toHz and level linFrom → linTo over `dur`, optional filter
   * sweep. Returns a handle for an early release.
   */
  glide(t: number, fromHz: number, toHz: number, dur: number, linFrom: number, linTo: number, s: Send,
        saw = false, lpfFrom = 0, lpfTo = 0): GlideHandle {
    const v = this.glideP.take(t, dur + 0.3);
    v.strip.set(t, linFrom, s.pan, s.shaft, s.slap, "lowpass", lpfFrom > 0 ? lpfFrom : s.lpf, 0.9);
    v.strip.level.gain.linearRampToValueAtTime(Math.max(0, linTo), t + dur);
    if (lpfFrom > 0 && lpfTo > 0) v.strip.filter.frequency.exponentialRampToValueAtTime(lpfTo, t + dur);
    const want = saw ? "sawtooth" : "sine";
    if (v.node.oscillator.type !== want) v.node.oscillator.type = want;
    v.node.modulationIndex.setValueAtTime(saw ? 0.5 : 1.5, t);
    v.node.triggerAttackRelease(fromHz, dur, t, 1);
    if (toHz !== fromHz) v.node.frequency.exponentialRampToValueAtTime(toHz, t + dur);
    return v as GlideHandle;
  }

  release(h: GlideHandle | null, t: number): void {
    if (!h) return;
    h.node.triggerRelease(t);
    h.busyUntil = t + 0.3;
  }

  dispose(): void {
    for (const p of this.pools) p.dispose();
  }
}
