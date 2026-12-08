/**
 * Weaver chitin emission (02 §3.4, §7.3; 06 B8/B11). Owner: WP7.
 *
 * One plugin per chitin material. It adds, to the PBR emissive term:
 *   BROOD × sigilI × (hourglass sigil + 0.5 × vein filigree)
 *   BROOD × crackI × crack(openLevel)
 *
 * Analytic fallback (always available, `public/textures/` empty): a 3-level
 * crack network from domain-warped 3D cellular edges in object space (no
 * seams, no UVs), with trunk cracks (level 1, P2), branches (level 2, P3)
 * and hairline crazing (level 3, DYING). `open` is continuous 0..3 so the
 * dressing system can animate a stage opening over ART_PHASES.CRACK_OPEN_TIME.
 *
 * Authored path: when the T06m pack is bound (`setMask`), cracks come from
 * mask.a with the 06 B11 encoding (`a > 0.02 && a <= openLevel + 0.08`) and
 * veins + sigil from mask.b; the analytic network is compiled out.
 *
 * The hourglass sigil (06 B8: drawn in code, exactly symmetric) is analytic
 * on the abdomen's camera-facing side in both paths.
 */
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import type { Material } from "@babylonjs/core/Materials/material";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { WEAVER_BODY, WEAVER_SHAPE } from "../../core/config/actors";

export interface ChitinPluginOptions {
  /** Draw the hourglass sigil (abdomen only). */
  sigil: boolean;
  /** 1 / radius of the mesh's local units (normalises object space). */
  invRadius: number;
  /** Seed offset so each body part's crack network differs. */
  seed: number;
}

const f = (n: number): string => (Number.isInteger(n) ? n.toFixed(1) : String(n));

export class WeaverChitinPlugin extends MaterialPluginBase {
  /** Linear BROOD (written by the dressing system from the palette). */
  public readonly brood = new Color3();
  public sigilIntensity: number = WEAVER_BODY.SIGIL.i;
  public crackIntensity = 0;
  /** Continuous 0..3 (closed .. DYING). */
  public open = 0;
  private mask: BaseTexture | null = null;
  private readonly opts: ChitinPluginOptions;

  constructor(material: Material, opts: ChitinPluginOptions) {
    super(material, "WeaverChitin", 210, { CHITIN_FX: false, CHITIN_SIGIL: false, CHITIN_MASK: false });
    this.opts = opts;
    this._enable(true);
  }

  /** Bind the runtime-packed T06m mask (R irid, G thickness, B veins+sigil, A cracks). */
  public setMask(tex: BaseTexture | null): void {
    if (this.mask === tex) return;
    this.mask = tex;
    this.markAllDefinesAsDirty();
  }

  public prepareDefines(defines: Record<string, boolean>): void {
    defines["CHITIN_FX"] = true;
    defines["CHITIN_SIGIL"] = this.opts.sigil;
    defines["CHITIN_MASK"] = !!this.mask;
  }

  public getClassName(): string {
    return "WeaverChitinPlugin";
  }

  public isCompatible(shaderLanguage: ShaderLanguage): boolean {
    return shaderLanguage === ShaderLanguage.GLSL;
  }

  public getSamplers(samplers: string[]): void {
    samplers.push("chitinMask");
  }

  public getUniforms() {
    return {
      ubo: [
        { name: "chitinBrood", size: 4, type: "vec4" },
        { name: "chitinParams", size: 4, type: "vec4" }
      ],
      vertex: `
        #ifdef CHITIN_FX
        uniform vec4 chitinParams;
        #endif
      `,
      fragment: `
        #ifdef CHITIN_FX
        uniform vec4 chitinBrood;
        uniform vec4 chitinParams;
        #ifdef CHITIN_MASK
        uniform sampler2D chitinMask;
        #endif
        #endif
      `
    };
  }

  public bindForSubMesh(uniformBuffer: UniformBuffer): void {
    uniformBuffer.updateFloat4("chitinBrood", this.brood.r, this.brood.g, this.brood.b, this.sigilIntensity);
    uniformBuffer.updateFloat4("chitinParams", this.open, this.crackIntensity, this.opts.invRadius, this.opts.seed);
    if (this.mask) uniformBuffer.setTexture("chitinMask", this.mask);
  }

  public getCustomCode(shaderType: string, shaderLanguage?: ShaderLanguage): Record<string, string> | null {
    if (shaderLanguage !== ShaderLanguage.GLSL) return null;
    if (shaderType === "vertex") {
      return {
        CUSTOM_VERTEX_DEFINITIONS: `
          #ifdef CHITIN_FX
          varying vec3 vChitinLocal;
          #ifdef CHITIN_MASK
          varying vec2 vChitinUv;
          #endif
          #endif
        `,
        CUSTOM_VERTEX_MAIN_END: `
          #ifdef CHITIN_FX
          vChitinLocal = position * chitinParams.z;
          #ifdef CHITIN_MASK
          #ifdef UV1
          vChitinUv = uv;
          #else
          vChitinUv = vec2(0.0);
          #endif
          #endif
          #endif
        `
      };
    }
    if (shaderType !== "fragment") return null;
    const S = WEAVER_SHAPE;
    const B = WEAVER_BODY;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `
        #ifdef CHITIN_FX
        varying vec3 vChitinLocal;
        #ifdef CHITIN_MASK
        varying vec2 vChitinUv;
        #endif
        vec3 chitinHash3(vec3 p) {
          p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6)));
          return fract(sin(p) * 43758.5453123);
        }
        // F2 - F1 of a 3D cellular field: ~0 on cell borders (the crack lines).
        float chitinEdge(vec3 p) {
          vec3 i = floor(p);
          vec3 fr = fract(p);
          float f1 = 8.0;
          float f2 = 8.0;
          for (int z = -1; z <= 1; z++)
          for (int y = -1; y <= 1; y++)
          for (int x = -1; x <= 1; x++) {
            vec3 g = vec3(float(x), float(y), float(z));
            vec3 o = chitinHash3(i + g);
            vec3 r = g + o - fr;
            float d = dot(r, r);
            if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) { f2 = d; }
          }
          return sqrt(f2) - sqrt(f1);
        }
        float chitinLine(float edge, float width, float amount) {
          float w = width * amount;
          return amount <= 0.0 ? 0.0 : 1.0 - smoothstep(w * 0.45, w, edge);
        }
        #ifdef CHITIN_SIGIL
        // Hourglass: two triangles tip to tip (06 B8), on the camera-facing side.
        float chitinHourglass(vec3 p) {
          float y = p.y - (${f(S.SIGIL_CENTER_Y)});
          float ay = abs(y);
          float h = ${f(S.SIGIL_HALF_H)};
          float halfW = mix(${f(S.SIGIL_WAIST)}, ${f(S.SIGIL_HALF_W)}, clamp(ay / h, 0.0, 1.0));
          float dx = abs(p.x) - halfW;
          float dy = ay - h;
          float d = max(dx, dy);
          float aa = max(fwidth(d), 0.002);
          float face = smoothstep(0.02, -0.12, p.z);
          return (1.0 - smoothstep(-aa, aa, d)) * face;
        }
        #endif
        #endif
      `,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        #ifdef CHITIN_FX
        {
          vec3 cp = vChitinLocal + vec3(chitinParams.w);
          float cOpen = chitinParams.x;
          float crack = 0.0;
          float vein = 0.0;
          float sigil = 0.0;
          #ifdef CHITIN_MASK
            vec4 cm = texture2D(chitinMask, vChitinUv);
            float lvl = cOpen / 3.0;
            crack = (cm.a > 0.02 && cm.a <= lvl + 0.08) ? 1.0 : 0.0;
            vein = cm.b;
          #else
            vec3 wp = cp + 0.18 * sin(cp.yzx * 5.3 + cp.zxy * 2.1);
            if (cOpen > 0.0) {
              crack = chitinLine(chitinEdge(wp * ${f(B.CRACK_FREQ[0])}), ${f(B.CRACK_WIDTH[0])}, clamp(cOpen, 0.0, 1.0));
              if (cOpen > 1.0) crack = max(crack, chitinLine(chitinEdge(wp * ${f(B.CRACK_FREQ[1])} + 7.0), ${f(B.CRACK_WIDTH[1])}, clamp(cOpen - 1.0, 0.0, 1.0)));
              if (cOpen > 2.0) crack = max(crack, chitinLine(chitinEdge(wp * ${f(B.CRACK_FREQ[2])} + 13.0), ${f(B.CRACK_WIDTH[2])}, clamp(cOpen - 2.0, 0.0, 1.0)));
            }
            vein = chitinLine(chitinEdge(cp * ${f(B.VEIN_FREQ)} + 31.0), ${f(B.VEIN_WIDTH)}, 1.0) * ${f(B.VEIN_I)};
          #endif
          #ifdef CHITIN_SIGIL
            sigil = chitinHourglass(vChitinLocal);
          #endif
          finalEmissive += chitinBrood.rgb * (chitinBrood.w * (sigil + 0.5 * vein) + chitinParams.y * crack);
        }
        #endif
      `
    };
  }
}
