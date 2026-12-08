/**
 * Fresnel rim emission (02 §3.1 cocoon stage rim, §11.2 hit flashes). Owner: WP7.
 *
 * Adds `colour × intensity × (1 − N·V)^power` to the PBR emissive term right
 * before final colour composition, so it is tone-mapped with everything else
 * and the silhouette survives bloom (a rim, never a whole-body flash).
 *
 * Two layers share the plugin: a steady `base` rim (stage colour on the
 * cocoon, MERCURY thrust rim on the Weaver) and a `flash` rim (hit / hurt),
 * which the dressing system decays on sim time. Colours are linear RGB
 * written in place (no allocation); callers fill them from `palLinear`.
 */
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import type { Material } from "@babylonjs/core/Materials/material";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { Color3 } from "@babylonjs/core/Maths/math.color";

export class RimPlugin extends MaterialPluginBase {
  public readonly baseColor = new Color3();
  public baseIntensity = 0;
  public readonly flashColor = new Color3();
  public flashIntensity = 0;
  public power = 3;

  constructor(material: Material) {
    super(material, "SilkRim", 220, { SILK_RIM: false });
    this._enable(true);
  }

  public prepareDefines(defines: Record<string, boolean>): void {
    defines["SILK_RIM"] = true;
  }

  public getClassName(): string {
    return "RimPlugin";
  }

  public isCompatible(shaderLanguage: ShaderLanguage): boolean {
    return shaderLanguage === ShaderLanguage.GLSL;
  }

  public getUniforms() {
    return {
      ubo: [
        { name: "silkRimBase", size: 4, type: "vec4" },
        { name: "silkRimFlash", size: 4, type: "vec4" }
      ],
      fragment: `
        #ifdef SILK_RIM
        uniform vec4 silkRimBase;
        uniform vec4 silkRimFlash;
        #endif
      `
    };
  }

  public bindForSubMesh(uniformBuffer: UniformBuffer): void {
    uniformBuffer.updateFloat4("silkRimBase", this.baseColor.r * this.baseIntensity, this.baseColor.g * this.baseIntensity, this.baseColor.b * this.baseIntensity, this.power);
    uniformBuffer.updateFloat4("silkRimFlash", this.flashColor.r * this.flashIntensity, this.flashColor.g * this.flashIntensity, this.flashColor.b * this.flashIntensity, 0);
  }

  public getCustomCode(shaderType: string, shaderLanguage?: ShaderLanguage): Record<string, string> | null {
    if (shaderLanguage !== ShaderLanguage.GLSL || shaderType !== "fragment") return null;
    return {
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        #ifdef SILK_RIM
        {
          float silkNdV = clamp(dot(normalize(normalW), viewDirectionW), 0.0, 1.0);
          float silkFres = pow(1.0 - silkNdV, max(silkRimBase.w, 0.5));
          finalEmissive += (silkRimBase.rgb + silkRimFlash.rgb) * silkFres;
        }
        #endif
      `
    };
  }
}

/** Attach (or fetch) the rim plugin on a material. */
export function rimOf(material: Material): RimPlugin {
  const existing = material.pluginManager?.getPlugin<RimPlugin>("SilkRim");
  return existing ?? new RimPlugin(material);
}
