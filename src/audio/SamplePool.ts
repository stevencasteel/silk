/**
 * Optional sample extras (05 §8.5, §8.11). Buffers load from `public/sfx`
 * (same origin, never remote); a missing or undecodable file resolves
 * silently and its cue falls back to synth layers. Each kept sample gets a
 * small round-robin pool of Players sharing one buffer, each through its own
 * Strip. Loudness is normalized per buffer to unity (Loudness.ts).
 */
import * as Tone from "tone";
import { AUDIO } from "../core/config/audio";
import { normGainFor } from "./Loudness";
import { Strip, AUDIO_FLAGS } from "./SynthBank";
import type { Buses } from "./Buses";

export const REVERSED_SPLAT = "web_splat~rev";

interface PlayerVoice { player: Tone.Player; strip: Strip; busyUntil: number }

export interface SampleOpts {
  rate?: number;
  offset?: number;
  duration?: number;
  pan?: number;
  shaft?: number;
  slap?: number;
  filter?: BiquadFilterType;
  freq?: number;
}

/** A looping sample voice (SIM class); null-safe wrapper for missing files. */
export class LoopVoice {
  baseRate = 1;
  on = false;
  private lastRate = -1;
  constructor(readonly player: Tone.Player, readonly strip: Strip) {
    player.loop = true;
  }
  start(t: number, lin: number, rate: number): void {
    this.strip.level.gain.cancelScheduledValues(t);
    this.strip.level.gain.setTargetAtTime(lin, t, 0.03);
    this.baseRate = rate;
    if (!this.on) {
      this.on = true;
      this.player.playbackRate = rate;
      this.lastRate = rate;
      if (this.player.state !== "started") this.player.start(t);
    }
  }
  level(t: number, lin: number): void {
    this.strip.level.gain.setTargetAtTime(lin, t, 0.05);
  }
  stop(t: number): void {
    if (!this.on) return;
    this.on = false;
    this.strip.level.gain.setTargetAtTime(0, t, 0.03);
    this.player.stop(t + 0.15);
  }
  /** Rate × audioRate (only touches the param when it moved). */
  applyRate(mult: number): void {
    if (!this.on) return;
    const r = this.baseRate * mult;
    if (Math.abs(r - this.lastRate) > 0.005) {
      this.player.playbackRate = r;
      this.lastRate = r;
    }
  }
}

export class SamplePool {
  private readonly buffers = new Map<string, Tone.ToneAudioBuffer>();
  private readonly norm = new Map<string, number>();
  private readonly voices = new Map<string, PlayerVoice[]>();
  private readonly loops: LoopVoice[] = [];
  private loaded = 0;

  get loadedCount(): number {
    return this.loaded;
  }

  /** Fetch + decode every kept sample; resolves (never rejects) when all settle. */
  async load(onProgress: (frac: number) => void): Promise<void> {
    const names = AUDIO.SAMPLES;
    let settled = 0;
    await Promise.all(names.map(async (name) => {
      try {
        const buf = new Tone.ToneAudioBuffer();
        await buf.load(`${AUDIO.SAMPLE_DIR}${name}.mp3`);
        if (buf.loaded && buf.duration > 0) {
          this.buffers.set(name, buf);
          this.loaded++;
        }
      } catch {
        // Optional extra: the cue keeps its synth layers.
      }
      settled++;
      onProgress(settled / names.length);
    }));
    const splat = this.buffers.get("web_splat");
    if (splat) {
      try {
        const rev = Tone.ToneAudioBuffer.fromArray(splat.toArray());
        rev.reverse = true;
        this.buffers.set(REVERSED_SPLAT, rev);
      } catch { /* optional */ }
    }
    this.scheduleNormalization();
  }

  /** Measures loudness in idle slices so boot never stalls on it. */
  private scheduleNormalization(): void {
    const queue = [...this.buffers.keys()];
    const idle = (cb: () => void) => {
      const w = window as Window & { requestIdleCallback?: (cb: () => void) => number };
      if (w.requestIdleCallback) w.requestIdleCallback(cb);
      else window.setTimeout(cb, 16);
    };
    const step = () => {
      const name = queue.shift();
      if (!name) return;
      const buf = this.buffers.get(name)?.get();
      if (buf) this.norm.set(name, normGainFor(buf));
      idle(step);
    };
    idle(step);
  }

  has(name: string): boolean {
    return this.buffers.has(name);
  }

  normOf(name: string): number {
    return this.norm.get(name) ?? 1;
  }

  /** Builds the player voices once the graph exists. */
  build(buses: Buses, voicesPer: number): void {
    for (const [name, buf] of this.buffers) {
      const list: PlayerVoice[] = [];
      const count = name === "player_death_rumble" || name === "player_death_slowmo" || name === "boss_death" ? 1 : voicesPer;
      for (let i = 0; i < count; i++) {
        const strip = new Strip(buses.sfxIn, buses);
        const player = new Tone.Player({ url: buf, fadeIn: 0.003, fadeOut: 0.02 }).connect(strip.level);
        list.push({ player, strip, busyUntil: 0 });
      }
      this.voices.set(name, list);
    }
  }

  /** One-shot; returns false when the sample is absent (caller plays its synth layers). */
  play(name: string, t: number, lin: number, o: SampleOpts): boolean {
    const list = this.voices.get(name);
    if (!list || list.length === 0) return false;
    let v = list[0];
    for (const c of list) {
      if (c.busyUntil <= t) { v = c; break; }
      if (c.busyUntil < v.busyUntil) v = c;
    }
    const rate = o.rate ?? 1;
    const offset = o.offset ?? 0;
    const dur = o.duration ?? Math.max(0.01, v.player.buffer.duration - offset);
    v.busyUntil = t + dur / Math.max(0.05, rate);
    v.strip.set(t, lin * this.normOf(name), AUDIO_FLAGS.mono ? 0 : (o.pan ?? 0), o.shaft ?? 0, o.slap ?? 0,
      o.filter ?? "lowpass", o.freq ?? 20000, 0.8);
    v.player.playbackRate = rate;
    if (v.player.state === "started") v.player.stop(t);
    v.player.start(t, offset, o.duration);
    return true;
  }

  /** A dedicated loop voice into `dest` (SIM loops / bug bus); null when absent. */
  makeLoop(name: string, dest: Tone.InputNode, buses: Buses, filter?: BiquadFilterType, freq?: number): LoopVoice | null {
    const buf = this.buffers.get(name);
    if (!buf) return null;
    const strip = new Strip(dest, buses);
    strip.set(Tone.immediate(), 0, 0, 0, 0, filter ?? "lowpass", freq ?? 20000, 0.7);
    const player = new Tone.Player({ url: buf, fadeIn: 0.05, fadeOut: 0.05 }).connect(strip.level);
    const lv = new LoopVoice(player, strip);
    this.loops.push(lv);
    return lv;
  }

  stopAllLoops(t: number): void {
    for (const l of this.loops) l.stop(t);
  }

  dispose(): void {
    for (const list of this.voices.values()) for (const v of list) { v.player.dispose(); v.strip.dispose(); }
    for (const l of this.loops) { l.player.dispose(); l.strip.dispose(); }
    this.voices.clear();
    this.loops.length = 0;
  }
}
