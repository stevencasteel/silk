import * as BABYLON from "@babylonjs/core";

/**
 * Debug-only colour-vision simulation and value view (02 §4.1, §4.4).
 * Runs last, after tonemapping: decode sRGB → linear, multiply by the
 * Machado 2009 matrix (severity 1.0), clamp, re-encode. Mode 4 is the F6
 * value view: L* / 100 as greyscale.
 */
export type CvdMode = "OFF" | "DEUTAN" | "PROTAN" | "TRITAN" | "VALUE";

/** Row-major Machado matrices, linear RGB, severity 1.0 (02 §4.1). */
export const CVD_MATRICES: Readonly<Record<"PROTAN" | "DEUTAN" | "TRITAN", readonly number[]>> = {
  PROTAN: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  DEUTAN: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  TRITAN: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
};

const SHADER = `
precision highp float;
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform float mode;
uniform vec3 row0;
uniform vec3 row1;
uniform vec3 row2;
vec3 toLin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
void main(void) {
  vec4 s = texture2D(textureSampler, vUV);
  if (mode < 0.5) { gl_FragColor = s; return; }
  vec3 lin = toLin(clamp(s.rgb, 0.0, 1.0));
  if (mode > 3.5) {
    float y = dot(lin, vec3(0.2126, 0.7152, 0.0722));
    float l = y > 0.008856 ? 116.0 * pow(y, 1.0 / 3.0) - 16.0 : 903.3 * y;
    gl_FragColor = vec4(vec3(l / 100.0), 1.0);
    return;
  }
  vec3 o = clamp(vec3(dot(row0, lin), dot(row1, lin), dot(row2, lin)), 0.0, 1.0);
  gl_FragColor = vec4(toSrgb(o), s.a);
}
`;

export class CvdSimPostProcess {
  private readonly pp: BABYLON.PostProcess;
  private mode: CvdMode = "OFF";

  constructor(camera: BABYLON.Camera) {
    BABYLON.Effect.ShadersStore["silkCvdFragmentShader"] = SHADER;
    this.pp = new BABYLON.PostProcess("silkCvd", "silkCvd", ["mode", "row0", "row1", "row2"], null, 1, camera);
    this.pp.onApply = (effect) => {
      const m = this.mode;
      effect.setFloat("mode", m === "OFF" ? 0 : m === "DEUTAN" ? 1 : m === "PROTAN" ? 2 : m === "TRITAN" ? 3 : 4);
      const mat = m === "DEUTAN" || m === "PROTAN" || m === "TRITAN" ? CVD_MATRICES[m] : CVD_MATRICES.DEUTAN;
      effect.setFloat3("row0", mat[0], mat[1], mat[2]);
      effect.setFloat3("row1", mat[3], mat[4], mat[5]);
      effect.setFloat3("row2", mat[6], mat[7], mat[8]);
    };
  }

  public setMode(mode: CvdMode): void {
    this.mode = mode;
  }

  public getMode(): CvdMode {
    return this.mode;
  }

  public dispose(camera: BABYLON.Camera): void {
    this.pp.dispose(camera);
  }
}
