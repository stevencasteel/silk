/**
 * The mixer graph (05 §8.1–8.3). Built once, after the audio unlock.
 *
 *  SFX one-shots ─► strips ─► sfxIn ─► duckGain ─► timeLPF ─► Channel(SFX) ─┐
 *  SIM loops ─► loopsIn ─► loopDuck ─► freezeGain ─► sfxIn                    │
 *  Bug loops ─► bug Volume ─► loopsIn                                         │
 *  Stems ─► stemsIn ─► duckGain ─► duckLPF ─► timeLPF ─► Channel(MUSIC) ──────┤
 *  Stingers ─► stinger Volume ─► Channel(MUSIC) (not ducked)                  │
 *  Ambience ─► ambIn ─► duckGain ─► duckLPF ─► Channel(AMBIENCE) ─────────────┤
 *  UI ─► Channel(UI) (never ducked) ──────────────────────────────────────────┤
 *  shaft Reverb ─► Channel(RETURN_SHAFT); slap Delay ─► LPF ─► Channel(SLAP) ─┤
 *                     master: Compressor ─► Limiter(−1) ─► masterVol ─► out ◄┘
 */
import * as Tone from "tone";
import { AUDIO } from "../core/config/audio";
import type { Settings } from "../core/config/settings";
import { sliderToDb } from "./Loudness";

export type BusName = "SFX" | "MUSIC" | "AMBIENCE" | "UI";

export class Buses {
  readonly comp: Tone.Compressor;
  readonly limiter: Tone.Limiter;
  readonly masterVol: Tone.Volume;
  /** Mute-when-unfocused gate (separate from the slider). */
  readonly focusGain: Tone.Gain;

  readonly sfx: Tone.Channel;
  readonly sfxIn: Tone.Gain;
  readonly sfxDuck: Tone.Gain;
  readonly sfxTimeLpf: Tone.Filter;
  readonly loopsIn: Tone.Gain;
  readonly loopDuck: Tone.Gain;
  readonly freezeGain: Tone.Gain;
  readonly bug: Tone.Volume;

  readonly music: Tone.Channel;
  readonly stemsIn: Tone.Gain;
  readonly stemsDuck: Tone.Gain;
  readonly stemsDuckLpf: Tone.Filter;
  readonly stemsTimeLpf: Tone.Filter;
  readonly stinger: Tone.Volume;

  readonly amb: Tone.Channel;
  readonly ambIn: Tone.Gain;
  readonly ambDuck: Tone.Gain;
  readonly ambDuckLpf: Tone.Filter;

  readonly ui: Tone.Channel;

  readonly shaft: Tone.Reverb;
  readonly shaftRet: Tone.Channel;
  readonly slap: Tone.FeedbackDelay;
  readonly slapLpf: Tone.Filter;
  readonly slapRet: Tone.Channel;

  constructor(lowTier: boolean) {
    const M = AUDIO.MASTER;
    this.comp = new Tone.Compressor({
      threshold: M.COMP.threshold, ratio: M.COMP.ratio, attack: M.COMP.attack,
      release: M.COMP.release, knee: M.COMP.knee,
    });
    this.limiter = new Tone.Limiter(M.LIMIT);
    this.masterVol = new Tone.Volume(0);
    this.focusGain = new Tone.Gain(1);
    this.comp.chain(this.limiter, this.masterVol, this.focusGain, Tone.getDestination());

    const B = AUDIO.BUSES;
    // SFX
    this.sfx = new Tone.Channel({ volume: B.SFX }).connect(this.comp);
    this.sfxTimeLpf = new Tone.Filter({ type: "lowpass", frequency: 20000, rolloff: -12 }).connect(this.sfx);
    this.sfxDuck = new Tone.Gain(1).connect(this.sfxTimeLpf);
    this.sfxIn = new Tone.Gain(1).connect(this.sfxDuck);
    this.freezeGain = new Tone.Gain(1).connect(this.sfxIn);
    this.loopDuck = new Tone.Gain(1).connect(this.freezeGain);
    this.loopsIn = new Tone.Gain(1).connect(this.loopDuck);
    this.bug = new Tone.Volume(B.BUG).connect(this.loopsIn);

    // MUSIC
    this.music = new Tone.Channel({ volume: B.MUSIC }).connect(this.comp);
    this.stemsTimeLpf = new Tone.Filter({ type: "lowpass", frequency: 20000, rolloff: -12 }).connect(this.music);
    this.stemsDuckLpf = new Tone.Filter({ type: "lowpass", frequency: 20000, rolloff: -12 }).connect(this.stemsTimeLpf);
    this.stemsDuck = new Tone.Gain(1).connect(this.stemsDuckLpf);
    this.stemsIn = new Tone.Gain(1).connect(this.stemsDuck);
    this.stinger = new Tone.Volume(0).connect(this.music);

    // AMBIENCE
    this.amb = new Tone.Channel({ volume: B.AMBIENCE }).connect(this.comp);
    this.ambDuckLpf = new Tone.Filter({ type: "lowpass", frequency: 20000, rolloff: -12 }).connect(this.amb);
    this.ambDuck = new Tone.Gain(1).connect(this.ambDuckLpf);
    this.ambIn = new Tone.Gain(1).connect(this.ambDuck);

    // UI
    this.ui = new Tone.Channel({ volume: B.UI }).connect(this.comp);

    // Returns
    const rv = lowTier ? AUDIO.REVERB.LOW : AUDIO.REVERB.HIGH;
    this.shaftRet = new Tone.Channel({ volume: B.RETURN_SHAFT }).connect(this.comp);
    this.shaft = new Tone.Reverb({ decay: rv.decay, preDelay: rv.preDelay, wet: 1 }).connect(this.shaftRet);
    this.slapRet = new Tone.Channel({ volume: B.RETURN_SLAP }).connect(this.comp);
    this.slapLpf = new Tone.Filter({ type: "lowpass", frequency: AUDIO.SLAP.lpf, rolloff: -12 }).connect(this.slapRet);
    this.slap = new Tone.FeedbackDelay({ delayTime: AUDIO.SLAP.time, feedback: AUDIO.SLAP.feedback, wet: 1 }).connect(this.slapLpf);
    // Stingers ring into the shaft (the 4 s Picardy tail of 05 §9.5).
    this.stingerSend = new Tone.Gain(0.35).connect(this.shaft);
    this.stinger.connect(this.stingerSend);
  }

  private readonly stingerSend: Tone.Gain;

  /** The bus a cue class plays into. */
  input(bus: BusName): Tone.InputNode {
    switch (bus) {
      case "SFX": return this.sfxIn;
      case "MUSIC": return this.stinger;
      case "AMBIENCE": return this.ambIn;
      default: return this.ui;
    }
  }

  /** 05 §8.2 sliders + night mode (§8.3). */
  applySettings(s: Readonly<Settings>): void {
    const v = s.volume;
    const set = (ch: Tone.Channel | Tone.Volume, base: number, slider: number) => {
      const db = sliderToDb(slider);
      if (!Number.isFinite(db)) {
        ch.mute = true;
        return;
      }
      ch.mute = false;
      ch.volume.rampTo(base + db, 0.05);
    };
    const B = AUDIO.BUSES;
    set(this.masterVol, 0, v.master);
    set(this.sfx, B.SFX, v.sfx);
    set(this.shaftRet, B.RETURN_SHAFT, v.sfx);
    set(this.slapRet, B.RETURN_SLAP, v.sfx);
    set(this.music, B.MUSIC, v.music);
    set(this.amb, B.AMBIENCE, v.ambience);
    set(this.ui, B.UI, v.ui);
    const M = AUDIO.MASTER;
    this.comp.threshold.value = s.nightMode ? M.NIGHT.threshold : M.COMP.threshold;
    this.comp.ratio.value = s.nightMode ? M.NIGHT.ratio : M.COMP.ratio;
  }

  dispose(): void {
    const nodes: Tone.ToneAudioNode[] = [
      this.comp, this.limiter, this.masterVol, this.focusGain, this.sfx, this.sfxIn, this.sfxDuck,
      this.sfxTimeLpf, this.loopsIn, this.loopDuck, this.freezeGain, this.bug, this.music, this.stemsIn,
      this.stemsDuck, this.stemsDuckLpf, this.stemsTimeLpf, this.stinger, this.amb, this.ambIn,
      this.ambDuck, this.ambDuckLpf, this.ui, this.shaft, this.shaftRet, this.slap, this.slapLpf, this.slapRet, this.stingerSend,
    ];
    for (const n of nodes) n.dispose();
  }
}
