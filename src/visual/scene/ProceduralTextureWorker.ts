/**
 * Texture worker (02 §14.1.6–7, 06 §3 "Runtime"). Three request kinds:
 *
 * - `{ op: "gen", reqId, kind, size }`: seeded, tileable world fallback
 *   (textureFallbacks.ts) plus its NR map; replies with transferable buffers.
 * - `{ op: "nr", reqId, rgba, w, h, params }`: NR derivation (and optional
 *   sheen mask) for an authored texture.
 * - legacy `{ name, resolution, ... }` (no `op`): the old albedo / normal /
 *   ORM generator used by the actor factories. It is now seeded (no
 *   Math.random), wraps at its period (no seams) and writes a NEUTRAL
 *   albedo detail map: the material's albedoColor carries the colour, so
 *   texture × colour no longer darkens twice (02 D19, EngineUtils fix).
 */
import { deriveNr, type NrParams } from "../textures/NrDerivation";
import { generateFallback, PeriodicNoise, type FallbackKind } from "../textures/textureFallbacks";
import { SeededRng } from "../../core/utils/SeededRng";

const ctx: Worker = self as unknown as Worker;

interface GenRequest {
  op: "gen";
  reqId: number;
  kind: FallbackKind;
  size: number;
  nr: NrParams | null;
}

interface NrRequest {
  op: "nr";
  reqId: number;
  rgba: ArrayBuffer;
  w: number;
  h: number;
  params: NrParams;
}

interface LegacyRequest {
  op?: undefined;
  name: string;
  resolution: number;
  noiseScale: number;
  bumpStrength: number;
  roughnessMin: number;
  roughnessMax: number;
  metallic: number;
  ridgeStrength?: number;
  ridgeScale?: number;
  ridgeDirectionX?: number;
  ridgeDirectionY?: number;
  colorVariation?: number;
}

type Request = GenRequest | NrRequest | LegacyRequest;

function hashName(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function legacy(config: LegacyRequest): void {
  const res = config.resolution;
  const albedoBuffer = new ArrayBuffer(res * res * 4);
  const normalBuffer = new ArrayBuffer(res * res * 4);
  const ormBuffer = new ArrayBuffer(res * res * 4);
  const albedoData = new Uint8ClampedArray(albedoBuffer);
  const normalData = new Uint8ClampedArray(normalBuffer);
  const ormData = new Uint8ClampedArray(ormBuffer);
  const heightMap = new Float32Array(res * res);

  const noise = new PeriodicNoise(new SeededRng().fork("legacy:" + hashName(config.name)));
  const S = Math.max(1, Math.round(config.noiseScale));
  const fine = Math.max(1, Math.round(config.noiseScale * 2.6));
  const warpF = Math.max(1, Math.round(config.noiseScale * 0.33));
  const ridgeScale = config.ridgeScale ?? 0;
  const ridgeStrength = config.ridgeStrength ?? 0;
  const dirX = config.ridgeDirectionX ?? 0.25;
  const dirY = config.ridgeDirectionY ?? 1.0;
  const dirLen = Math.sqrt(dirX * dirX + dirY * dirY) || 1;
  // Integer ridge frequencies keep |sin| periodic across the tile.
  const kx = Math.round(((S * dirX) / dirLen) * ridgeScale);
  const ky = Math.round(((S * dirY) / dirLen) * ridgeScale);
  const colorVariation = config.colorVariation ?? 0.12;

  for (let y = 0; y < res; y++) {
    const v = y / res;
    for (let x = 0; x < res; x++) {
      const u = x / res;
      const warp = noise.fbm(u, v, warpF, warpF, 3);
      const low = noise.fbm(u, v, S, S, 4);
      const fineN = noise.fbm(u + 0.31, v + 0.67, fine, fine, 3);
      let ridge = 0;
      if (ridgeScale > 0) ridge = 1 - Math.abs(Math.sin((u * kx + v * ky + warp * 1.8) * Math.PI));
      heightMap[y * res + x] = Math.min(1, Math.max(0, low * 0.72 + fineN * 0.18 + ridge * ridgeStrength));
    }
  }

  const bump = config.bumpStrength;
  for (let y = 0; y < res; y++) {
    const ym = ((y - 1 + res) % res) * res;
    const yp = ((y + 1) % res) * res;
    for (let x = 0; x < res; x++) {
      const idx = (y * res + x) * 4;
      const h = heightMap[y * res + x];
      const xm = (x - 1 + res) % res;
      const xp = (x + 1) % res;
      const dx = (heightMap[ym + xp] + heightMap[yp + xp] - heightMap[ym + xm] - heightMap[yp + xm]) * bump * 0.5;
      const dy = (heightMap[yp + xm] + heightMap[yp + xp] - heightMap[ym + xm] - heightMap[ym + xp]) * bump * 0.5;
      const len = Math.sqrt(dx * dx + dy * dy + 1);
      normalData[idx] = (dx / len + 1) * 0.5 * 255;
      normalData[idx + 1] = (dy / len + 1) * 0.5 * 255;
      normalData[idx + 2] = (1 / len + 1) * 0.5 * 255;
      normalData[idx + 3] = 255;

      const pore = noise.noise((x / res) * S * 4, (y / res) * S * 4, S * 4, S * 4);
      // Neutral detail around 1.0: colour is the material's albedoColor (D19).
      const tint = 0.9 + (h - 0.5) * colorVariation + (pore - 0.5) * colorVariation * 0.35;
      const g = Math.min(255, Math.max(0, tint * 255));
      albedoData[idx] = g;
      albedoData[idx + 1] = g;
      albedoData[idx + 2] = g;
      albedoData[idx + 3] = 255;

      ormData[idx] = (1 - (1 - h) * 0.3) * 255;
      ormData[idx + 1] = (config.roughnessMin + (1 - h) * (config.roughnessMax - config.roughnessMin)) * 255;
      ormData[idx + 2] = config.metallic * 255;
      ormData[idx + 3] = 255;
    }
  }

  ctx.postMessage({ name: config.name, albedoBuffer, normalBuffer, ormBuffer }, [albedoBuffer, normalBuffer, ormBuffer]);
}

ctx.onmessage = (e: MessageEvent<Request>) => {
  const req = e.data;
  if (req.op === "gen") {
    const px = generateFallback(req.kind, req.size);
    const nr = req.nr && !px.isMask ? deriveNr(px.rgba, px.w, px.h, req.nr) : null;
    const transfer: ArrayBuffer[] = [px.rgba.buffer as ArrayBuffer];
    if (px.mask) transfer.push(px.mask.buffer as ArrayBuffer);
    if (nr) transfer.push(nr.nr.buffer as ArrayBuffer);
    ctx.postMessage(
      {
        reqId: req.reqId,
        w: px.w,
        h: px.h,
        rgba: px.rgba.buffer,
        mask: px.mask ? px.mask.buffer : null,
        nr: nr ? nr.nr.buffer : null,
        isMask: px.isMask,
      },
      transfer
    );
    return;
  }
  if (req.op === "nr") {
    const out = deriveNr(new Uint8ClampedArray(req.rgba), req.w, req.h, req.params);
    const transfer: ArrayBuffer[] = [out.nr.buffer as ArrayBuffer];
    if (out.sheen) transfer.push(out.sheen.buffer as ArrayBuffer);
    ctx.postMessage(
      { reqId: req.reqId, nr: out.nr.buffer, sheen: out.sheen ? out.sheen.buffer : null, meanLinearLuma: out.meanLinearLuma },
      transfer
    );
    return;
  }
  legacy(req);
};
