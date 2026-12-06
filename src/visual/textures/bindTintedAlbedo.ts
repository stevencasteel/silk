/**
 * Tinted-albedo binding (02 D19, 07 §4.8). Created by WP0 as a skeleton,
 * owned by WP6.
 *
 * Sets `albedoTexture` and `albedoColor = linear(token) / meanLinearLuma`, so
 * the texture carries detail while the palette token carries the colour and
 * value (fixes the double darkening at EngineUtils.ts:245). Procedural
 * fallbacks set `meanLinearLuma` from their own generator, so the same rule
 * holds with or without authored files.
 *
 * With `handle === null` (no file, no fallback) the material keeps the plain
 * token colour: the scene stays readable with `public/textures/` empty.
 */
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { TextureHandle } from "../../contracts/IServices";
import { palLinear, type PaletteToken } from "../../core/engine/Palette";

/** Guard against near-black masks blowing the tint up. */
const MIN_LUMA = 0.05;
/** Keep the compensated tint inside a sane HDR range. */
const MAX_GAIN = 8;

export function bindTintedAlbedo(mat: PBRMaterial, handle: TextureHandle | null, token: PaletteToken): void {
  const c = palLinear(token, mat.albedoColor);
  if (!handle) {
    mat.albedoTexture = null;
    return;
  }
  mat.albedoTexture = handle.texture as BaseTexture;
  const gain = Math.min(MAX_GAIN, 1 / Math.max(MIN_LUMA, handle.meanLinearLuma));
  c.r *= gain;
  c.g *= gain;
  c.b *= gain;
}
