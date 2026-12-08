/**
 * Predicted-impact reticle (01 §6.3). Owner: WP7. Slot STRIKE_RETICLE
 * (RenderSync, sim time).
 *
 * Visible in READY / STRAINED; faint dots from `charge01 ≥ 0.5` in DRAW;
 * hidden in flight. Meaning by SHAPE and SIZE, never hue (02 §3.6):
 *   MISS  hollow circle 0.6 u, dots 40%
 *   BODY  filled diamond 0.9 u, dots 80%
 *   CRIT  diamond with a 4-point star 1.1 u, dots 80%, + the star at the anchor
 * The glyph is ARC on every outcome, on a VOID halo. 12 dots are drawn by one
 * analytic quad stretched from the cocoon to the impact point (one draw call,
 * no per-frame allocation); the glyphs come from the code-generated atlas.
 */
import * as BABYLON from "@babylonjs/core";
import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import type { SystemContext } from "../../core/engine/SystemContext";
import type { GlyphUv } from "../../contracts/IServices";
import { RETICLE, RETICLE_DRAW, RING_DRAW } from "../../core/config/actors";
import { palLinear } from "../../core/engine/Palette";
import { markGlow } from "../meshMeta";
import { createGlyphQuad, setGlyphRect, type GlyphQuad } from "../materials/GlyphQuadMaterial";
import { attackReadoutOf } from "./PowerReadout";

const DOTS_VERTEX = `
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

const DOTS_FRAGMENT = `
precision highp float;
varying vec2 vUV;
uniform vec4 dotsA; // length (u), width (u), dot radius (u), alpha
uniform vec3 dotColor;
uniform vec3 haloColor;
void main(void) {
  float n = ${RETICLE.DOTS}.0;
  float x = vUV.x * n;
  float cx = (floor(x) + 0.5);
  vec2 d = vec2((x - cx) * dotsA.x / n, (vUV.y - 0.5) * dotsA.y);
  float r = length(d);
  float aa = fwidth(r) * 1.2 + 1e-4;
  float dotM = 1.0 - smoothstep(dotsA.z - aa, dotsA.z + aa, r);
  float halo = 1.0 - smoothstep(dotsA.z * 1.9 - aa, dotsA.z * 1.9 + aa, r);
  // fade the first dot near the cocoon so the line grows out of the ring
  float lead = smoothstep(0.0, 1.5 / n, vUV.x);
  float a = max(dotM, halo * 0.6) * dotsA.w * lead;
  if (a < 0.003) discard;
  gl_FragColor = vec4(mix(haloColor, dotColor, dotM), a);
}
`;

export class StrikeReticleSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly timeDomain = "sim" as const;

  private dots: BABYLON.Mesh | null = null;
  private dotsMat: BABYLON.ShaderMaterial | null = null;
  private readonly dotsA = new BABYLON.Vector4();
  private readonly dotColor = new BABYLON.Color3();
  private readonly haloColor = new BABYLON.Color3();
  private glyph: { mesh: BABYLON.Mesh; q: GlyphQuad } | null = null;
  private anchorStar: { mesh: BABYLON.Mesh; q: GlyphQuad } | null = null;
  private alpha = 0;
  private glyphAlpha = 0;
  private outcome: "MISS" | "BODY" | "CRIT" = "MISS";
  private readonly uv: GlyphUv = { u0: 0, v0: 0, u1: 1, v1: 1 };

  constructor(private readonly context: SystemContext) {}

  public init(): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;
    const dots = BABYLON.MeshBuilder.CreatePlane("reticleDots", { width: 1, height: 1 }, scene);
    dots.isPickable = false;
    dots.renderingGroupId = RING_DRAW.GROUP;
    dots.alwaysSelectAsActiveMesh = true;
    dots.setEnabled(false);
    const mat = new BABYLON.ShaderMaterial(
      "reticleDotsMat",
      scene,
      { vertexSource: DOTS_VERTEX, fragmentSource: DOTS_FRAGMENT },
      { attributes: ["position", "uv"], uniforms: ["worldViewProjection", "dotsA", "dotColor", "haloColor"], needAlphaBlending: true }
    );
    mat.backFaceCulling = false;
    mat.disableDepthWrite = true;
    mat.setVector4("dotsA", this.dotsA);
    mat.setColor3("dotColor", this.dotColor);
    mat.setColor3("haloColor", this.haloColor);
    dots.material = mat;
    markGlow(dots, 0.5);
    this.dots = dots;
    this.dotsMat = mat;
    palLinear(RETICLE.TOKEN, this.dotColor).scaleInPlace(RETICLE_DRAW.GLYPH_I);
    palLinear("VOID", this.haloColor);

    const atlas = this.context.services.glyphAtlas.texture(scene) as BABYLON.BaseTexture | null;
    const make = (name: string) => {
      const mesh = BABYLON.MeshBuilder.CreatePlane(name, { size: 1 }, scene);
      mesh.isPickable = false;
      mesh.renderingGroupId = RING_DRAW.GROUP;
      mesh.setEnabled(false);
      const q = createGlyphQuad(name + "Mat", scene, atlas);
      mesh.material = q.mat;
      palLinear(RETICLE.TOKEN, q.color).scaleInPlace(RETICLE_DRAW.GLYPH_I);
      palLinear("VOID", q.outline);
      markGlow(mesh, 0.6);
      return { mesh, q };
    };
    this.glyph = make("reticleGlyph");
    this.anchorStar = make("reticleAnchorStar");
    this.context.services.glyphAtlas.uv("SILK_STAR_4PT", this.uv);
    setGlyphRect(this.anchorStar.q, this.uv);
    this.anchorStar.mesh.scaling.setAll(RETICLE_DRAW.ANCHOR_STAR_SIZE);
  }

  public update(dt: number): void {
    const a = attackReadoutOf(this.context.runtime);
    const aiming = a.phase === "READY" || a.phase === "STRAINED";
    const drawing = a.phase === "DRAW" && a.charge01 >= RETICLE.SHOW_DOTS_FROM_CHARGE;
    if (a.predicted !== "NONE") this.outcome = a.predicted;
    const spec = RETICLE[this.outcome];
    const dotTarget = aiming ? spec.dotAlpha : drawing ? RETICLE_DRAW.DRAW_DOT_ALPHA : 0;
    const step = dt / 0.08;
    this.alpha += Math.max(-step, Math.min(step, dotTarget - this.alpha));
    const gTarget = aiming && a.predicted !== "NONE" ? 1 : 0;
    this.glyphAlpha += Math.max(-step, Math.min(step, gTarget - this.glyphAlpha));
  }

  public render(): void {
    const dots = this.dots;
    const glyph = this.glyph;
    const star = this.anchorStar;
    if (!dots || !glyph || !star) return;
    const on = this.alpha > 0.003;
    dots.setEnabled(on);
    glyph.mesh.setEnabled(this.glyphAlpha > 0.003);
    star.mesh.setEnabled(this.glyphAlpha > 0.003 && this.outcome === "CRIT");
    if (!on && this.glyphAlpha <= 0.003) return;

    const a = attackReadoutOf(this.context.runtime);
    const pNode = this.context.visualQuery.getTransformNode(this.context.refs.player);
    const p = pNode ? pNode.getAbsolutePosition() : null;
    const sx = p ? p.x : a.cocoonX;
    const sy = p ? p.y : a.cocoonY;
    const z = (p ? p.z : 0) - 0.8;
    const dx = a.impactX - sx;
    const dy = a.impactY - sy;
    const len = Math.max(0.01, Math.sqrt(dx * dx + dy * dy));

    dots.position.set(sx + dx * 0.5, sy + dy * 0.5, z);
    dots.rotation.z = Math.atan2(dy, dx);
    dots.scaling.set(len, RETICLE_DRAW.LINE_W, 1);
    this.dotsA.set(len, RETICLE_DRAW.LINE_W, RETICLE_DRAW.DOT_R, this.alpha);

    const spec = RETICLE[this.outcome];
    this.context.services.glyphAtlas.uv(spec.glyph, this.uv);
    setGlyphRect(glyph.q, this.uv);
    glyph.mesh.position.set(a.impactX, a.impactY, z);
    glyph.mesh.scaling.setAll(spec.size * 1.25);
    glyph.q.alphas.set(this.glyphAlpha, 0.85 * this.glyphAlpha);
    if (this.outcome === "CRIT") {
      star.mesh.position.set(a.aimX, a.aimY, z);
      star.q.alphas.set(this.glyphAlpha, 0.85 * this.glyphAlpha);
    }
  }

  public dispose(): void {
    this.dots?.dispose();
    this.dotsMat?.dispose();
    this.glyph?.mesh.dispose();
    this.anchorStar?.mesh.dispose();
  }
}
