import { MaterialPluginBase, ShaderLanguage, type Material, type UniformBuffer } from "@babylonjs/core";
import { WORLD_GRADE } from "../../core/config/world";

/**
 * Screen-space value ramp for WORLD materials only (02 §5, §6 bands).
 *
 * The Halo band at the top keeps full value, The Dark falls away, and The
 * Cocoon band at the bottom sits near VOID, so the pearl cocoon is always
 * light-on-dark and the Weaver dark-on-light, whatever the camera does.
 * Actors never get this plugin. Also carries the Signal Assist environment
 * albedo scale (02 §4.7 ENV_ALBEDO_SCALE).
 *
 * One shared state object is written once per frame by RenderSystem; every
 * plugin instance reads it on bind (no allocation).
 */
export const WORLD_GRADE_STATE = {
  floorMul: WORLD_GRADE.FLOOR_MUL as number,
  floorAt: WORLD_GRADE.FLOOR_AT as number,
  fullAt: WORLD_GRADE.FULL_AT as number,
  viewH: 1080,
  envScale: 1,
};

export class WorldGradePlugin extends MaterialPluginBase {
  constructor(material: Material) {
    super(material, "SilkWorldGrade", 210, { SILK_WORLD_GRADE: false });
    this._enable(true);
  }

  public prepareDefines(defines: Record<string, boolean>): void {
    defines["SILK_WORLD_GRADE"] = true;
  }

  public getClassName(): string {
    return "WorldGradePlugin";
  }

  public isCompatible(shaderLanguage: ShaderLanguage): boolean {
    return shaderLanguage === ShaderLanguage.GLSL;
  }

  public getUniforms() {
    return {
      ubo: [
        { name: "u_wgRamp", size: 4, type: "vec4" },
        { name: "u_wgEnv", size: 1, type: "float" },
      ],
      fragment: `
        #ifdef SILK_WORLD_GRADE
        uniform vec4 u_wgRamp;
        uniform float u_wgEnv;
        #endif
      `,
    };
  }

  public bindForSubMesh(uniformBuffer: UniformBuffer): void {
    const s = WORLD_GRADE_STATE;
    uniformBuffer.updateFloat4("u_wgRamp", s.floorMul, s.floorAt, s.fullAt, s.viewH);
    uniformBuffer.updateFloat("u_wgEnv", s.envScale);
  }

  public getCustomCode(shaderType: string, shaderLanguage?: ShaderLanguage): Record<string, string> | null {
    if (shaderLanguage !== ShaderLanguage.GLSL || shaderType !== "fragment") return null;
    return {
      CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `
        #ifdef SILK_WORLD_GRADE
        {
          float wgY = clamp(gl_FragCoord.y / max(1.0, u_wgRamp.w), 0.0, 1.0);
          float wgK = mix(u_wgRamp.x, 1.0, smoothstep(u_wgRamp.y, u_wgRamp.z, wgY));
          finalColor.rgb *= wgK * u_wgEnv;
        }
        #endif
      `,
    };
  }
}
