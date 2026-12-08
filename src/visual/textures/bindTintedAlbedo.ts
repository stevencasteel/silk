/**
 * Tinted-albedo binding (02 D19, 07 §4.8). Owner: WP6.
 *
 * Sets `albedoTexture` and `albedoColor = linear(token) / meanLinearLuma`, so
 * the texture carries detail while the palette token carries the colour and
 * value: the surface AVERAGES to its token (fixes the double darkening at
 * EngineUtils.ts:245). Procedural fallbacks set `meanLinearLuma` from their
 * own generator, so the same rule holds with or without authored files.
 *
 * With `handle === null` (no file, no fallback) the material keeps the plain
 * token colour: the scene stays readable with `public/textures/` empty.
 */
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { TextureHandle } from "../../contracts/IServices";
import { palLinear, type PaletteToken } from "../../core/engine/Palette";

/** Guard against near-black masks blowing the tint up. */
const MIN_LUMA = 0.05;
/** Keep the compensated tint inside a sane HDR range. */
const MAX_GAIN = 8;

export function bindTintedAlbedo(
  mat: PBRMaterial,
  handle: TextureHandle | null,
  token: PaletteToken,
  scale = 1
): void {
  const c = palLinear(token, mat.albedoColor);
  c.r *= scale;
  c.g *= scale;
  c.b *= scale;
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

/**
 * Binds a derived NR map (normal RGB + roughness A, 02 §14.1.6): RGB as the
 * bump map, A as roughness through the metallic texture. B (normal z ≈ 1)
 * stands in for metalness so the scalar `metallic` is kept as-is.
 * `roughness` becomes a multiplier of the baked roughness (set it to 1 for
 * the baked value). No-op when the handle has no NR map.
 */
export function bindNr(mat: PBRMaterial, handle: TextureHandle | null, bumpLevel = 1): void {
  const nr = handle?.nr as BaseTexture | undefined;
  if (!nr) return;
  mat.bumpTexture = nr;
  nr.level = bumpLevel;
  mat.metallicTexture = nr;
  mat.useAmbientOcclusionFromMetallicTextureRed = false;
  mat.useRoughnessFromMetallicTextureGreen = false;
  mat.useRoughnessFromMetallicTextureAlpha = true;
  mat.useMetallnessFromMetallicTextureBlue = true;
}

/** Shares a handle's UV tiling across its albedo, NR and packed maps. */
export function tileHandle(handle: TextureHandle | null, uScale: number, vScale: number): void {
  if (!handle) return;
  const apply = (t: unknown): void => {
    const tex = t as Texture | undefined;
    if (!tex || typeof tex.uScale !== "number") return;
    tex.uScale = uScale;
    tex.vScale = vScale;
  };
  apply(handle.texture);
  apply(handle.nr);
  if (handle.packed) for (const k of Object.keys(handle.packed)) apply(handle.packed[k]);
}
