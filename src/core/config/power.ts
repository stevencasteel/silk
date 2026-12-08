/**
 * Player-power visuals (TD1 / TD2). One row per PowerVisual; every consumer
 * (cocoon ring, tether band, tether light, HUD meter, music drone) reads
 * `attackReadout.power` and looks the row up here. Nobody re-derives power.
 * Owner: WP7.
 *
 * TD1 tokens: SWING THREAD/PEARL_RIM; DRAW PEARL fill on THREAD; READY CYAN;
 * PERFECT ARC; STRIKE ARC + ARC_CORONA; STRAINED CYAN + DANGER sawtooth edge;
 * FRAY DANGER. CYAN keeps its single meaning: "you can act now".
 * TD2: the tether THINS under draw (0.14 → 0.09 by charge01); visibility is
 * carried by the emissive core (0.6 → 3.0), glow and TETHER_LIGHT.
 */
import type { PaletteToken } from "../engine/Palette";
import type { PowerVisual, RingGlyph } from "../../contracts/Readouts";

export interface PowerVisualRow {
  /** Tether core / cocoon inner token. */
  coreToken: PaletteToken;
  /**
   * Band core intensity. DRAW: the value reached at charge01 = 1; the band
   * ramps from SWING's value, so READY entry is a visible step (TD2 0.6 → 3.0).
   */
  coreEmissive: number;
  /** Cocoon fresnel rim token. */
  rimToken: PaletteToken;
  /** Mix toward PEARL_RIM (0 = pure rimToken). */
  rimMix?: number;
  rimI: number;
  /** Sawtooth / fray edge token on the ring and band (STRAINED, FRAY). */
  edgeToken?: PaletteToken;
  /** Tether radius [from, to] across charge01. */
  radius: readonly [number, number];
  /** Strand UV scroll, u/s (0 under reduced motion). */
  scrollUps: number;
  /** TETHER_LIGHT intensity (HIGH tier only). */
  tetherLight: number;
  ringGlyph: RingGlyph;
  /** Must be ≤ PHOTOSENSITIVITY.PULSE_MAX_HZ (2). Static +15% under reduced motion. */
  ringPulseHz?: number;
}

export const POWER_VISUALS: Readonly<Record<PowerVisual, PowerVisualRow>> = {
  SWING:    { coreToken: "THREAD", coreEmissive: 0.6, rimToken: "PEARL_RIM", rimI: 1.5,
              radius: [0.14, 0.14], scrollUps: 0.5, tetherLight: 4, ringGlyph: "NONE" },
  DRAW:     { coreToken: "PEARL", coreEmissive: 1.6, rimToken: "PEARL_RIM", rimI: 1.5,
              radius: [0.14, 0.09], scrollUps: 1.0, tetherLight: 8, ringGlyph: "ARC_NOTCH" },
  READY:    { coreToken: "CYAN", coreEmissive: 2.0, rimToken: "CYAN", rimMix: 0.5, rimI: 1.8,
              radius: [0.09, 0.09], scrollUps: 1.5, tetherLight: 14, ringGlyph: "CLOSED_CHEVRON", ringPulseHz: 1 },
  PERFECT:  { coreToken: "ARC", coreEmissive: 3.0, rimToken: "ARC", rimI: 2.2,
              radius: [0.09, 0.09], scrollUps: 1.5, tetherLight: 20, ringGlyph: "STAR" },
  STRIKE:   { coreToken: "ARC", coreEmissive: 3.0, rimToken: "ARC_CORONA", rimI: 2.2,
              radius: [0.09, 0.09], scrollUps: 3.0, tetherLight: 30, ringGlyph: "NONE" },
  STRAINED: { coreToken: "CYAN", coreEmissive: 2.0, rimToken: "CYAN", rimMix: 0.5, rimI: 1.8, edgeToken: "DANGER",
              radius: [0.09, 0.09], scrollUps: 3.0, tetherLight: 14, ringGlyph: "SAWTOOTH" },
  FRAY:     { coreToken: "DANGER", coreEmissive: 2.5, rimToken: "DANGER", rimI: 2.2, edgeToken: "DANGER_EDGE",
              radius: [0.09, 0.14], scrollUps: 0, tetherLight: 10, ringGlyph: "SHARDS" },
};
