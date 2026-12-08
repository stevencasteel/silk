/**
 * Tether band emission (01 §8.3, 05 §7.6). Owner: WP7.
 *
 * On top of the PBR emissive core (token × intensity × strand mask) it adds,
 * keyed on the along-rope coordinate (uv.x: 0 anchor → 1 cocoon):
 *   - the READY shimmer: a soft band that scrolls up the rope (UV position,
 *     not a luminance flash);
 *   - the LOOSE contraction pulse: a bright ring travelling cocoon → anchor;
 *   - a fresnel edge (STRAINED DANGER edge, FRAY).
 * All positions are driven from sim time by TetherVisualizerSystem.
 */
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import type { Material } from "@babylonjs/core/Materials/material";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { Color3 } from "@babylonjs/core/Maths/math.color";

export class TetherBandPlugin extends MaterialPluginBase {
  /** Linear core colour (shimmer and pulse reuse it). */
  public readonly core = new Color3();
  public shimmerCenter = 0;
  public shimmerWidth = 0.08;
  public shimmerGain = 0;
  public pulseCenter = -1;
  public pulseWidth = 0.1;
  public pulseGain = 0;
  public readonly edge = new Color3();
  public edgeIntensity = 0;

  constructor(material: Material) {
    super(material, "TetherBand", 225, { TETHER_BAND: false });
    this._enable(true);
  }

  public prepareDefines(defines: Record<string, boolean>): void {
    defines["TETHER_BAND"] = true;
  }

  public getClassName(): string {
    return "TetherBandPlugin";
  }

  public isCompatible(shaderLanguage: ShaderLanguage): boolean {
    return shaderLanguage === ShaderLanguage.GLSL;
  }

  public getUniforms() {
    return {
      ubo: [
        { name: "bandCore", size: 4, type: "vec4" },
        { name: "bandWaves", size: 4, type: "vec4" },
        { name: "bandWaves2", size: 4, type: "vec4" },
        { name: "bandEdge", size: 4, type: "vec4" }
      ],
      fragment: `
        #ifdef TETHER_BAND
        uniform vec4 bandCore;
        uniform vec4 bandWaves;
        uniform vec4 bandWaves2;
        uniform vec4 bandEdge;
        #endif
      `
    };
  }

  public bindForSubMesh(uniformBuffer: UniformBuffer): void {
    uniformBuffer.updateFloat4("bandCore", this.core.r, this.core.g, this.core.b, 0);
    uniformBuffer.updateFloat4("bandWaves", this.shimmerCenter, this.shimmerWidth, this.shimmerGain, 0);
    uniformBuffer.updateFloat4("bandWaves2", this.pulseCenter, this.pulseWidth, this.pulseGain, 0);
    const e = this.edgeIntensity;
    uniformBuffer.updateFloat4("bandEdge", this.edge.r * e, this.edge.g * e, this.edge.b * e, 0);
  }

  public getCustomCode(shaderType: string, shaderLanguage?: ShaderLanguage): Record<string, string> | null {
    if (shaderLanguage !== ShaderLanguage.GLSL) return null;
    if (shaderType === "vertex") {
      return {
        CUSTOM_VERTEX_DEFINITIONS: `
          #ifdef TETHER_BAND
          varying float vBandT;
          #endif
        `,
        CUSTOM_VERTEX_MAIN_END: `
          #ifdef TETHER_BAND
          #ifdef UV1
          vBandT = uv.x;
          #else
          vBandT = 0.5;
          #endif
          #endif
        `
      };
    }
    if (shaderType !== "fragment") return null;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `
        #ifdef TETHER_BAND
        varying float vBandT;
        #endif
      `,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        #ifdef TETHER_BAND
        {
          float ds = (vBandT - bandWaves.x) / max(bandWaves.y, 1e-3);
          float dp = (vBandT - bandWaves2.x) / max(bandWaves2.y, 1e-3);
          float glow = bandWaves.z * exp(-ds * ds) + bandWaves2.z * exp(-dp * dp);
          float ndv = clamp(dot(normalize(normalW), viewDirectionW), 0.0, 1.0);
          float fres = pow(1.0 - ndv, 2.0);
          finalEmissive += bandCore.rgb * glow + bandEdge.rgb * fres;
        }
        #endif
      `
    };
  }
}
