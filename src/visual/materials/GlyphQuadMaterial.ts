/**
 * A quad that draws one glyph from the code-generated atlas (02 §11.6):
 * HDR fill in a palette colour plus a dark VOID halo (so it reads on any
 * background, 02 §4.3), alpha-blended, unlit. Owner: WP7.
 *
 * The scene renders through an HDR pipeline with post image processing, so
 * the colour here is linear and may exceed 1 (bloom picks it up).
 */
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { Scene } from "@babylonjs/core/scene";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector2, Vector4 } from "@babylonjs/core/Maths/math.vector";
import type { GlyphUv } from "../../contracts/IServices";

const VERTEX = `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
uniform mat4 worldViewProjection;
varying vec2 vUV;
void main(void) {
  vUV = uv;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

const FRAGMENT = `
precision highp float;
varying vec2 vUV;
uniform sampler2D atlas;
uniform vec4 rect;
uniform vec3 color;
uniform vec3 outline;
uniform vec2 alphas; // x: overall alpha, y: outline alpha
void main(void) {
  float a = texture2D(atlas, mix(rect.xy, rect.zw, vUV)).a;
  float fill = smoothstep(0.42, 0.6, a);
  float halo = smoothstep(0.04, 0.22, a);
  vec3 col = mix(outline, color, fill);
  float alpha = max(fill, halo * alphas.y) * alphas.x;
  if (alpha < 0.003) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

/**
 * ShaderMaterial keeps references to the uniform objects it is given, so each
 * quad owns its own; callers mutate them in place every frame (no allocation).
 */
export interface GlyphQuad {
  mat: ShaderMaterial;
  rect: Vector4;
  color: Color3;
  outline: Color3;
  /** x: overall alpha, y: outline (halo) alpha. */
  alphas: Vector2;
}

export function createGlyphQuad(name: string, scene: Scene, atlas: BaseTexture | null): GlyphQuad {
  const mat = new ShaderMaterial(
    name,
    scene,
    { vertexSource: VERTEX, fragmentSource: FRAGMENT },
    {
      attributes: ["position", "uv"],
      uniforms: ["worldViewProjection", "rect", "color", "outline", "alphas"],
      samplers: ["atlas"],
      needAlphaBlending: true
    }
  );
  if (atlas) mat.setTexture("atlas", atlas);
  mat.backFaceCulling = false;
  mat.disableDepthWrite = true;
  mat.alphaMode = Constants.ALPHA_COMBINE;
  const q: GlyphQuad = { mat, rect: new Vector4(0, 0, 1, 1), color: new Color3(), outline: new Color3(), alphas: new Vector2(0, 0) };
  mat.setVector4("rect", q.rect);
  mat.setColor3("color", q.color);
  mat.setColor3("outline", q.outline);
  mat.setVector2("alphas", q.alphas);
  return q;
}

/** Copies a glyph's atlas rect into the quad. */
export function setGlyphRect(q: GlyphQuad, uv: GlyphUv): void {
  q.rect.set(uv.u0, uv.v0, uv.u1, uv.v1);
}
