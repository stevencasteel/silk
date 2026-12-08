/**
 * Ducking (05 §8.4), real time. Per bus (stems, ambience, SIM loops) the
 * deepest active gain and the lowest active cutoff win; changes are applied
 * with setTargetAtTime (attack τ on the way down, release τ on the way up).
 * Allocation-free per frame.
 */
import * as Tone from "tone";
import { AUDIO, type DuckId, type DuckSpec } from "../core/config/audio";
import { dbToGain } from "./Loudness";
import type { Buses } from "./Buses";

const IDS = Object.keys(AUDIO.DUCKS) as DuckId[];
const SPECS: DuckSpec[] = IDS.map((id) => AUDIO.DUCKS[id]);
const NO_LPF = 20000;

export class DuckManager {
  /** Real time at which each duck's hold ends (−1 = inactive). */
  private readonly until = new Float64Array(IDS.length).fill(-1);
  private readonly held = new Uint8Array(IDS.length);
  /** Last applied: stems dB, amb dB, sfx dB, lpf Hz. */
  private readonly applied = new Float64Array([0, 0, 0, NO_LPF]);
  private readonly releaseTau = new Float64Array([0.1, 0.1, 0.1, 0.1]);
  /** Cached readout for ?audiodebug. */
  readonly current = { stems: 0, amb: 0, sfx: 0, lpf: NO_LPF, active: "" };

  constructor(private readonly buses: Buses) {}

  private index(id: DuckId): number {
    return IDS.indexOf(id);
  }

  /** One-shot duck: active for its hold time from `now` (real s). */
  trigger(id: DuckId, now: number): void {
    const i = this.index(id);
    if (i < 0) return;
    const spec = SPECS[i];
    const end = now + Math.max(0, spec.hold);
    if (end > this.until[i]) this.until[i] = end;
  }

  /** Held duck (TELEGRAPH, PAUSE, KILL): on until released. */
  hold(id: DuckId, on: boolean): void {
    const i = this.index(id);
    if (i < 0) return;
    this.held[i] = on ? 1 : 0;
  }

  isHeld(id: DuckId): boolean {
    const i = this.index(id);
    return i >= 0 && this.held[i] === 1;
  }

  clearAll(): void {
    this.until.fill(-1);
    this.held.fill(0);
  }

  update(now: number, debug: boolean): void {
    let stems = 0, amb = 0, sfx = 0, lpf = NO_LPF;
    let atkStems = 0.01, atkAmb = 0.01, atkSfx = 0.01, atkLpf = 0.01;
    let relStems = -1, relAmb = -1, relSfx = -1, relLpf = -1;
    for (let i = 0; i < SPECS.length; i++) {
      const s = SPECS[i];
      const active = this.held[i] === 1 || this.until[i] > now;
      if (!active) continue;
      if (s.stems < stems) { stems = s.stems; atkStems = s.attack; relStems = s.release; }
      if (s.amb < amb) { amb = s.amb; atkAmb = s.attack; relAmb = s.release; }
      if (s.sfx < sfx) { sfx = s.sfx; atkSfx = s.attack; relSfx = s.release; }
      if (s.lpf > 0 && s.lpf < lpf) { lpf = s.lpf; atkLpf = s.attack; relLpf = s.release; }
    }
    if (relStems > 0) this.releaseTau[0] = relStems;
    if (relAmb > 0) this.releaseTau[1] = relAmb;
    if (relSfx > 0) this.releaseTau[2] = relSfx;
    if (relLpf > 0) this.releaseTau[3] = relLpf;

    const t = Tone.immediate();
    const b = this.buses;
    if (stems !== this.applied[0]) {
      const tau = (stems < this.applied[0] ? atkStems : this.releaseTau[0]) / 3;
      b.stemsDuck.gain.setTargetAtTime(dbToGain(stems), t, Math.max(0.001, tau));
      this.applied[0] = stems;
    }
    if (amb !== this.applied[1]) {
      const tau = (amb < this.applied[1] ? atkAmb : this.releaseTau[1]) / 3;
      b.ambDuck.gain.setTargetAtTime(dbToGain(amb), t, Math.max(0.001, tau));
      this.applied[1] = amb;
    }
    if (sfx !== this.applied[2]) {
      const tau = (sfx < this.applied[2] ? atkSfx : this.releaseTau[2]) / 3;
      b.loopDuck.gain.setTargetAtTime(dbToGain(sfx), t, Math.max(0.001, tau));
      this.applied[2] = sfx;
    }
    if (lpf !== this.applied[3]) {
      const tau = (lpf < this.applied[3] ? atkLpf : this.releaseTau[3]) / 3;
      b.stemsDuckLpf.frequency.setTargetAtTime(lpf, t, Math.max(0.001, tau));
      b.ambDuckLpf.frequency.setTargetAtTime(lpf, t, Math.max(0.001, tau));
      this.applied[3] = lpf;
    }
    if (debug) {
      const cur = this.current;
      cur.stems = stems; cur.amb = amb; cur.sfx = sfx; cur.lpf = lpf;
      let names = "";
      for (let i = 0; i < SPECS.length; i++) {
        if (this.held[i] === 1 || this.until[i] > now) names += (names ? " " : "") + IDS[i];
      }
      cur.active = names;
    }
  }
}
