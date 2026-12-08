/**
 * `services.postFx` (07 §4.2, 02 §10, 05 §7.7). Owner: WP6.
 *
 * Owns every runtime change to the image-processing stack. Requests are
 * envelopes (add → decay over `dur` real seconds) combined each frame onto
 * the POST_V2 base grade plus the phase grade nudges (02 §9). Everything is
 * photosensitivity-gated: full-screen pulses go through `services.flash`
 * (TD10), chromatic aberration is capped at PHOTOSENSITIVITY.CA_MAX and is 0
 * under reduced motion, exposure kicks are capped at EXPOSURE_KICK_MAX.
 *
 * Zero allocation per frame. Real-time domain (05 §4.3: post pulses and
 * grain keep running through a freeze).
 */
import * as BABYLON from "@babylonjs/core";
import type { IFlashLimiter, IPostFx } from "../../contracts/IServices";
import type { RuntimeState } from "../../core/engine/RuntimeState";
import { FLASH_LIMITER, PHOTOSENSITIVITY } from "../../core/config/time";
import { PHASE_LIGHTING, POST_V2 } from "../../core/config/world";
import { palLinear } from "../../core/engine/Palette";

/** One additive envelope: value decays linearly to 0 over `dur`. */
class Envelope {
  value = 0;
  private rate = 0;

  add(amount: number, dur: number): void {
    this.value = Math.max(this.value, amount);
    this.rate = dur > 0 ? this.value / dur : Infinity;
  }

  tick(dt: number): number {
    if (this.value > 0) this.value = Math.max(0, this.value - this.rate * dt);
    return this.value;
  }

  clear(): void {
    this.value = 0;
  }
}

export class PostFxController implements IPostFx {
  private pipeline: BABYLON.DefaultRenderingPipeline | null = null;
  private readonly vignette = new Envelope();
  private readonly desat = new Envelope();
  private readonly ca = new Envelope();
  private readonly exposure = new Envelope();
  private exposureSign = 1;
  private impact = false;
  private impactRestore = 0;
  private lowHp = false;
  private time = 0;

  // Phase grade nudges (02 §9), eased.
  private highlightsDensity: number = POST_V2.CURVES.HIGHLIGHTS.density;
  private highlightsTarget: number = POST_V2.CURVES.HIGHLIGHTS.density;
  private shadowsHue: number = POST_V2.CURVES.SHADOWS.hue;
  private shadowsHueTarget: number = POST_V2.CURVES.SHADOWS.hue;
  /** Exposure dip on phase change (02 §9: −0.05 over 0.4 s, within budget). */
  private readonly phaseDip = new Envelope();
  /** Extra vignette while the player is at STRIKE power (02 §10). */
  private strikeVignette = 0;

  constructor(
    private readonly runtime: RuntimeState,
    private readonly flash: () => IFlashLimiter
  ) {}

  public attach(pipeline: BABYLON.DefaultRenderingPipeline): void {
    this.pipeline = pipeline;
  }

  // ---- IPostFx -------------------------------------------------------------

  public pulseVignette(add: number, dur: number): void {
    if (add <= 0) return;
    const g = this.flash().request("VIGNETTE", 0.5, add);
    if (g === "GRANTED" || g === "MERGED") this.vignette.add(add, dur);
  }

  public desaturate(amount: number, dur: number): void {
    // Accept −30 (02 §10 sign) or 30: both mean "30 less saturation".
    this.desat.add(Math.abs(amount), dur);
  }

  public chromatic(amount: number, dur: number): void {
    if (this.runtime.settings.reducedMotionEffective) return;
    this.ca.add(Math.min(PHOTOSENSITIVITY.CA_MAX, Math.max(0, amount)), dur);
  }

  public exposureKick(delta: number, dur: number): void {
    const g = this.flash().request("EXPOSURE", 1, Math.abs(delta));
    if (g !== "GRANTED" && g !== "MERGED") return;
    this.exposureSign = delta < 0 ? -1 : 1;
    this.exposure.add(Math.min(PHOTOSENSITIVITY.EXPOSURE_KICK_MAX, Math.abs(delta)), dur);
  }

  public impactFrame(active: boolean): void {
    if (active) {
      if (this.runtime.settings.reduceFlashing) return;
      const g = this.flash().request("IMPACT_FRAME", 1, 1);
      if (g !== "GRANTED" && g !== "MERGED") return;
      this.impact = true;
      this.impactRestore = 1;
    } else {
      this.impact = false;
    }
  }

  public setLowHp(active: boolean): void {
    this.lowHp = active;
  }

  // ---- world-art hooks -------------------------------------------------------

  /** Phase grade nudges (02 §9): P2 highlights 5; P3 highlights 3, shadows hue 220. */
  public setPhase(phase: 1 | 2 | 3): void {
    this.highlightsTarget =
      phase === 3 ? PHASE_LIGHTING.P3.HIGHLIGHT_DENSITY : phase === 2 ? PHASE_LIGHTING.P2.HIGHLIGHT_DENSITY : POST_V2.CURVES.HIGHLIGHTS.density;
    this.shadowsHueTarget = phase === 3 ? PHASE_LIGHTING.P3.SHADOWS_HUE : POST_V2.CURVES.SHADOWS.hue;
    if (phase > 1) this.phaseDip.add(0.05, 0.4);
  }

  public setStrikeVignette(on: boolean): void {
    this.strikeVignette = on ? POST_V2.STRIKE_VIGNETTE_ADD : 0;
  }

  public reset(): void {
    this.vignette.clear();
    this.desat.clear();
    this.ca.clear();
    this.exposure.clear();
    this.phaseDip.clear();
    this.impact = false;
    this.impactRestore = 0;
    this.lowHp = false;
    this.setPhase(1);
    this.phaseDip.clear();
    this.highlightsDensity = this.highlightsTarget;
    this.shadowsHue = this.shadowsHueTarget;
  }

  /** Applies the combined grade. Real dt. */
  public update(realDt: number): void {
    const p = this.pipeline;
    if (!p) return;
    this.time += realDt;
    const rm = this.runtime.settings.reducedMotionEffective;

    const vig = this.vignette.tick(realDt);
    const des = this.desat.tick(realDt);
    const ca = rm ? 0 : this.ca.tick(realDt);
    const exp = this.exposure.tick(realDt) * this.exposureSign;
    const dip = this.phaseDip.tick(realDt);
    if (!this.impact && this.impactRestore > 0) {
      this.impactRestore = Math.max(0, this.impactRestore - realDt / FLASH_LIMITER.IMPACT_FRAME.RESTORE);
    }
    const imp = this.impact ? 1 : this.impactRestore;

    const k = Math.min(1, realDt * 2);
    this.highlightsDensity += (this.highlightsTarget - this.highlightsDensity) * k;
    this.shadowsHue += (this.shadowsHueTarget - this.shadowsHue) * k;

    let lowHp = 0;
    if (this.lowHp) {
      const lh = POST_V2.VIGNETTE.LOW_HP;
      lowHp = rm ? lh.add : lh.add * (0.5 + 0.5 * Math.sin(this.time * Math.PI * 2 * Math.min(lh.hz, PHOTOSENSITIVITY.PULSE_MAX_HZ)));
    }

    const ip = p.imageProcessing;
    ip.exposure = POST_V2.EXPOSURE + exp - dip;
    ip.contrast = POST_V2.CONTRAST + (FLASH_LIMITER.IMPACT_FRAME.CONTRAST - POST_V2.CONTRAST) * imp;
    ip.vignetteWeight = POST_V2.VIGNETTE.weight + vig + lowHp + this.strikeVignette + FLASH_LIMITER.IMPACT_FRAME.VIGNETTE_ADD * imp;
    const curves = ip.colorCurves;
    if (curves) {
      curves.globalSaturation = POST_V2.CURVES.GLOBAL_SATURATION - des + FLASH_LIMITER.IMPACT_FRAME.SAT * imp;
      curves.highlightsDensity = this.highlightsDensity;
      curves.shadowsHue = this.shadowsHue;
    }
    p.chromaticAberration.aberrationAmount = ca;
  }

  /** Applies the static base grade once (called by RenderSystem after building the pipeline). */
  public applyBase(): void {
    const p = this.pipeline;
    if (!p) return;
    const ip = p.imageProcessing;
    ip.toneMappingEnabled = true;
    ip.toneMappingType = BABYLON.ImageProcessingConfiguration.TONEMAPPING_ACES;
    ip.exposure = POST_V2.EXPOSURE;
    ip.contrast = POST_V2.CONTRAST;
    ip.vignetteEnabled = true;
    ip.vignetteWeight = POST_V2.VIGNETTE.weight;
    ip.vignetteStretch = 0.2;
    ip.vignetteCameraFov = 0.8;
    const vc = palLinear(POST_V2.VIGNETTE.token, { r: 0, g: 0, b: 0 });
    ip.vignetteColor = new BABYLON.Color4(vc.r, vc.g, vc.b, 1);
    ip.vignetteBlendMode = BABYLON.ImageProcessingConfiguration.VIGNETTEMODE_MULTIPLY;
    ip.ditheringEnabled = true;
    ip.ditheringIntensity = 1 / 255;

    const c = new BABYLON.ColorCurves();
    const cv = POST_V2.CURVES;
    c.globalSaturation = cv.GLOBAL_SATURATION;
    c.shadowsHue = cv.SHADOWS.hue;
    c.shadowsDensity = cv.SHADOWS.density;
    c.shadowsSaturation = cv.SHADOWS.saturation;
    c.shadowsExposure = cv.SHADOWS.exposure;
    c.midtonesHue = cv.MIDTONES.hue;
    c.midtonesDensity = cv.MIDTONES.density;
    c.midtonesSaturation = cv.MIDTONES.saturation;
    c.highlightsHue = cv.HIGHLIGHTS.hue;
    c.highlightsDensity = cv.HIGHLIGHTS.density;
    c.highlightsSaturation = cv.HIGHLIGHTS.saturation;
    c.highlightsExposure = cv.HIGHLIGHTS.exposure;
    ip.colorCurvesEnabled = POST_V2.LUT_URL === null;
    ip.colorCurves = c;
  }
}
