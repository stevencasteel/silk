/**
 * Procedural tether strand mask (T10 fallback, 06 B-list). Owner: WP7.
 * Greyscale twisted-fibre stripes, generated once on a canvas; used as the
 * band's emissive mask so the core glows along fibres. Authored T10 replaces
 * it through `services.textures` when present.
 */
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { Scene } from "@babylonjs/core/scene";
import { SeededRng } from "../../core/utils/SeededRng";

const W = 256;
const H = 64;
const FIBRES = 9;

export function createStrandTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture("wp7StrandMask", { width: W, height: H }, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const rng = new SeededRng().fork("tether-strands");
  // Base: mid grey so the core never goes dark between fibres.
  ctx.fillStyle = "white";
  ctx.globalAlpha = 1;
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 0.45;
  ctx.fillStyle = "black";
  ctx.fillRect(0, 0, W, H);
  // Twisted fibres: diagonal bright lines that wrap (seamless in U and V).
  ctx.strokeStyle = "white";
  ctx.lineCap = "round";
  for (let i = 0; i < FIBRES; i++) {
    const y0 = (i / FIBRES) * H + rng.jitter(2);
    ctx.globalAlpha = 0.55 + rng.next() * 0.45;
    ctx.lineWidth = 2 + rng.next() * 3;
    for (let k = -1; k <= 1; k++) {
      ctx.beginPath();
      ctx.moveTo(0, y0 + k * H);
      ctx.lineTo(W, y0 + k * H + H);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  tex.update(true);
  return tex;
}
