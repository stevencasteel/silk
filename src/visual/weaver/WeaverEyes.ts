/**
 * The Weaver's 8-eye cluster (02 §3.2, §7.3). Owner: WP7.
 *
 * Material: ASH-dark glass (clear-coat 1.0, roughness 0.05) whose emissive is
 * `state token × state intensity × iris`, where the iris is analytic in view
 * space (no UVs, no texture): a dark pupil facing the camera, a bright iris
 * ring and a dark limbal edge, so each eye reads as an eye at phone scale.
 * When the authored T15 EYE_IRIS cell is available it can replace the
 * analytic mask later without touching callers.
 *
 * `WeaverEyesController` owns per-eye lids (scaleY): shutter (EXPOSED),
 * blink (PHASE_SHIFT / EYES_BLINK), open-in-pairs (INTRO_EYES_OPEN) and
 * shutter-one-by-one (CONVULSE). Lids move on sim time, never strobe.
 */
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import type { Material } from "@babylonjs/core/Materials/material";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { WEAVER_EYES } from "../../core/config/actors";

const f = (n: number): string => (Number.isInteger(n) ? n.toFixed(1) : String(n));

export class EyeIrisPlugin extends MaterialPluginBase {
  constructor(material: Material) {
    super(material, "WeaverEyeIris", 230, { WEAVER_IRIS: false });
    this._enable(true);
  }

  public prepareDefines(defines: Record<string, boolean>): void {
    defines["WEAVER_IRIS"] = true;
  }

  public getClassName(): string {
    return "EyeIrisPlugin";
  }

  public isCompatible(shaderLanguage: ShaderLanguage): boolean {
    return shaderLanguage === ShaderLanguage.GLSL;
  }

  public getCustomCode(shaderType: string, shaderLanguage?: ShaderLanguage): Record<string, string> | null {
    if (shaderLanguage !== ShaderLanguage.GLSL || shaderType !== "fragment") return null;
    return {
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        #ifdef WEAVER_IRIS
        {
          float ndv = clamp(dot(normalize(normalW), viewDirectionW), 0.0, 1.0);
          float r = sqrt(max(0.0, 1.0 - ndv * ndv));
          float iris = smoothstep(${f(WEAVER_EYES.PUPIL * 0.7)}, ${f(WEAVER_EYES.PUPIL)}, r) * (1.0 - smoothstep(${f(WEAVER_EYES.IRIS_RING)}, 0.98, r));
          float pupilGlow = 0.35 * (1.0 - smoothstep(0.0, ${f(WEAVER_EYES.PUPIL)}, r));
          finalEmissive *= mix(iris + pupilGlow, 1.0, 0.25);
        }
        #endif
      `
    };
  }
}

const enum LidMode {
  OPEN,
  SHUT,
  BLINK
}

/** Per-eye lid state, preallocated. */
interface Lid {
  mesh: Mesh;
  baseY: number;
  open: number; // 0 shut .. 1 open
  target: number;
  delay: number;
}

export class WeaverEyesController {
  private readonly lids: Lid[] = [];
  private mode: LidMode = LidMode.OPEN;
  private blinkT = 0;

  constructor(eyes: readonly Mesh[]) {
    for (let i = 0; i < eyes.length; i++) {
      this.lids.push({ mesh: eyes[i], baseY: eyes[i].scaling.y, open: 1, target: 1, delay: 0 });
    }
  }

  /** All lids toward open (1) or shut (`WEAVER_EYES.EXPOSED.scaleY`). */
  public setShut(shut: boolean): void {
    if (this.mode === LidMode.BLINK) return;
    this.mode = shut ? LidMode.SHUT : LidMode.OPEN;
    const t = shut ? 0 : 1;
    for (let i = 0; i < this.lids.length; i++) {
      this.lids[i].target = t;
      this.lids[i].delay = 0;
    }
  }

  /** One blink: 1 → 0.1 → 1 over `WEAVER_EYES.PHASE_SHIFT.blinkTime`. */
  public blink(): void {
    this.mode = LidMode.BLINK;
    this.blinkT = 0;
  }

  /** Close instantly (intro start). */
  public closeAll(): void {
    this.mode = LidMode.SHUT;
    for (let i = 0; i < this.lids.length; i++) {
      this.lids[i].open = 0;
      this.lids[i].target = 0;
      this.lids[i].delay = 0;
    }
  }

  /** Staggered open (pairs) or close (one by one). */
  public stagger(open: boolean, step: number, pairs: boolean): void {
    this.mode = open ? LidMode.OPEN : LidMode.SHUT;
    for (let i = 0; i < this.lids.length; i++) {
      const slot = pairs ? (i >> 1) : i;
      this.lids[i].target = open ? 1 : 0;
      this.lids[i].delay = slot * step;
    }
  }

  public update(dt: number): void {
    const shutY = WEAVER_EYES.EXPOSED.scaleY;
    if (this.mode === LidMode.BLINK) {
      this.blinkT += dt;
      const T = WEAVER_EYES.PHASE_SHIFT.blinkTime;
      const u = Math.min(1, this.blinkT / T);
      const lid = Math.abs(1 - 2 * u); // 1 → 0 → 1
      for (let i = 0; i < this.lids.length; i++) {
        this.lids[i].open = lid;
        this.lids[i].target = 1;
      }
      if (u >= 1) this.mode = LidMode.OPEN;
    } else {
      const rate = dt / Math.max(0.001, WEAVER_EYES.EXPOSED.shutterTime);
      for (let i = 0; i < this.lids.length; i++) {
        const l = this.lids[i];
        if (l.delay > 0) {
          l.delay -= dt;
          continue;
        }
        if (l.open < l.target) l.open = Math.min(l.target, l.open + rate);
        else if (l.open > l.target) l.open = Math.max(l.target, l.open - rate);
      }
    }
    for (let i = 0; i < this.lids.length; i++) {
      const l = this.lids[i];
      l.mesh.scaling.y = l.baseY * (shutY + (1 - shutY) * l.open);
    }
  }

  /** Mean openness 0..1 (emissive follows the lids). */
  public openness(): number {
    let s = 0;
    for (let i = 0; i < this.lids.length; i++) s += this.lids[i].open;
    return this.lids.length ? s / this.lids.length : 1;
  }
}
