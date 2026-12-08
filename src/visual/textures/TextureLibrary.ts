/**
 * `services.textures` (07 §4.2, §4.8, T12). Owner: WP6.
 *
 * `get(id, scene)` resolves an authored file (manifest, else a cached probe),
 * derives its NR map in the texture worker, and falls back to the
 * procedural builder registered for the id. It never rejects and never logs
 * an error: with `public/textures/` empty every consumer still gets its
 * seeded procedural look (or `null`, and keeps its plain token colour).
 *
 * Other WPs register their own fallbacks from their installer with
 * `registerTextureFallback(context.services.textures, id, builder)`.
 *
 * Derived buffers (procedural outputs and authored NR maps) are cached in
 * IndexedDB by `id + hash(url/size + params + generator version)` when the
 * host allows it; a refused or slow database is simply skipped.
 */
import * as BABYLON from "@babylonjs/core";
import type { DomTextureId, ITextureLibrary, TextureHandle } from "../../contracts/IServices";
import {
  TEXTURE_MANIFEST,
  TEXTURE_PIPELINE,
  type TextureFileManifest,
  type TextureId,
} from "../../core/config/textures";
import { WORLD_QUALITY } from "../../core/config/world";
import { deriveNr, meanLinearLumaRgba, type NrParams } from "./NrDerivation";
import { FALLBACK_GENERATOR_VERSION, generateFallback, type FallbackKind } from "./textureFallbacks";
import {
  domFromManifest,
  fileIdsOf,
  fromManifest,
  loadImage,
  loadTextureManifest,
  probeImage,
  sizePreference,
  type TextureTier,
} from "./TextureManifest";

export type TextureFallbackBuilder = (
  scene: BABYLON.Scene,
  tier: TextureTier
) => Promise<TextureHandle | null> | TextureHandle | null;

/** Extension every WP can call through the frozen ITextureLibrary (CONTRACT REQUEST: fold into the interface at INT). */
export interface ITextureFallbackRegistry {
  registerFallback(id: TextureId, builder: TextureFallbackBuilder): void;
}

/** Registers a procedural fallback on any texture service that supports it (no-op on the WP0 stub). */
export function registerTextureFallback(lib: ITextureLibrary, id: TextureId, builder: TextureFallbackBuilder): void {
  const reg = lib as Partial<ITextureFallbackRegistry>;
  if (typeof reg.registerFallback === "function") reg.registerFallback(id, builder);
}

// ---------------------------------------------------------------------------
// Pixel helpers
// ---------------------------------------------------------------------------

interface NrSpec {
  normal: number;
  k: number;
  baseRough: number;
  tiers: readonly TextureTier[];
}

function nrSpecOf(id: TextureId): NrSpec | null {
  const spec = (TEXTURE_MANIFEST as Record<string, { nr?: NrSpec }>)[id];
  return spec?.nr ?? null;
}

function sheenOf(id: TextureId): readonly [number, number] | undefined {
  const spec = (TEXTURE_MANIFEST as Record<string, { sheen?: readonly [number, number] }>)[id];
  return spec?.sheen;
}

function nrParamsFor(id: TextureId, width: number, tier: TextureTier): NrParams | null {
  const nr = nrSpecOf(id);
  if (!nr || !nr.tiers.includes(tier)) return null;
  return {
    normal: nr.normal,
    k: nr.k,
    baseRough: nr.baseRough,
    hpRadiusPx: (TEXTURE_PIPELINE.HP_RADIUS_4K * width) / 4096,
    sheen: sheenOf(id),
  };
}

function imagePixels(img: HTMLImageElement): { rgba: Uint8ClampedArray; w: number; h: number } | null {
  try {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext("2d", { willReadFrequently: true });
    if (!g) return null;
    g.drawImage(img, 0, 0);
    const data = g.getImageData(0, 0, w, h).data;
    return { rgba: data, w, h };
  } catch {
    return null;
  }
}

/** Uploads RGBA pixels (top row first) as a mipmapped, wrapped texture. */
export function rawTexture(
  scene: BABYLON.Scene,
  name: string,
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  opts: { gamma: boolean; aniso: number }
): BABYLON.RawTexture {
  const tex = new BABYLON.RawTexture(
    new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength),
    w,
    h,
    BABYLON.Constants.TEXTUREFORMAT_RGBA,
    scene,
    true,
    true,
    BABYLON.Texture.TRILINEAR_SAMPLINGMODE,
    BABYLON.Constants.TEXTURETYPE_UNSIGNED_BYTE
  );
  tex.name = name;
  tex.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
  tex.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
  tex.anisotropicFilteringLevel = opts.aniso;
  tex.gammaSpace = opts.gamma;
  return tex;
}

// ---------------------------------------------------------------------------
// Worker client (main-thread fallback when workers are refused)
// ---------------------------------------------------------------------------

interface GenReply {
  w: number;
  h: number;
  rgba: ArrayBuffer;
  mask: ArrayBuffer | null;
  nr: ArrayBuffer | null;
  isMask: boolean;
}

interface NrReply {
  nr: ArrayBuffer;
  sheen: ArrayBuffer | null;
  meanLinearLuma: number;
}

class TextureWorkerClient {
  private worker: Worker | null = null;
  private failed = false;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; fallback: () => unknown }>();

  private ensure(): Worker | null {
    if (this.failed) return null;
    if (this.worker) return this.worker;
    try {
      const w = new Worker(new URL("../scene/ProceduralTextureWorker.ts", import.meta.url), { type: "module" });
      w.onmessage = (e: MessageEvent<{ reqId?: number }>) => {
        const id = e.data?.reqId;
        if (typeof id !== "number") return;
        const p = this.pending.get(id);
        if (!p) return;
        this.pending.delete(id);
        p.resolve(e.data);
      };
      w.onerror = () => this.fail();
      this.worker = w;
      return w;
    } catch {
      this.fail();
      return null;
    }
  }

  private fail(): void {
    this.failed = true;
    this.worker?.terminate();
    this.worker = null;
    // Finish everything in flight on the main thread.
    const pending = [...this.pending.values()];
    this.pending.clear();
    for (const p of pending) p.resolve(p.fallback());
  }

  private send<T>(msg: Record<string, unknown>, transfer: Transferable[], fallback: () => T): Promise<T> {
    const w = this.ensure();
    if (!w) return Promise.resolve(fallback());
    const reqId = this.nextId++;
    return new Promise<T>((resolve) => {
      this.pending.set(reqId, { resolve: resolve as (v: unknown) => void, fallback });
      try {
        w.postMessage({ ...msg, reqId }, transfer);
      } catch {
        this.pending.delete(reqId);
        resolve(fallback());
      }
    });
  }

  gen(kind: FallbackKind, size: number, nr: NrParams | null): Promise<GenReply> {
    const local = (): GenReply => {
      const px = generateFallback(kind, size);
      const d = nr && !px.isMask ? deriveNr(px.rgba, px.w, px.h, nr) : null;
      return {
        w: px.w,
        h: px.h,
        rgba: px.rgba.buffer as ArrayBuffer,
        mask: px.mask ? (px.mask.buffer as ArrayBuffer) : null,
        nr: d ? (d.nr.buffer as ArrayBuffer) : null,
        isMask: px.isMask,
      };
    };
    return this.send({ op: "gen", kind, size, nr }, [], local);
  }

  nr(rgba: Uint8ClampedArray, w: number, h: number, params: NrParams): Promise<NrReply> {
    // Copy: the caller keeps its pixels for the albedo upload.
    const copy = new Uint8ClampedArray(rgba);
    const local = (): NrReply => {
      const d = deriveNr(rgba, w, h, params);
      return { nr: d.nr.buffer as ArrayBuffer, sheen: d.sheen ? (d.sheen.buffer as ArrayBuffer) : null, meanLinearLuma: d.meanLinearLuma };
    };
    return this.send({ op: "nr", rgba: copy.buffer, w, h, params }, [copy.buffer], local);
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.pending.clear();
  }
}

// ---------------------------------------------------------------------------
// IndexedDB cache (best effort)
// ---------------------------------------------------------------------------

const DB_NAME = "silk-textures";
const DB_STORE = "derived";

class DerivedCache {
  private db: Promise<IDBDatabase | null> | null = null;

  private open(): Promise<IDBDatabase | null> {
    if (this.db) return this.db;
    this.db = new Promise((resolve) => {
      try {
        if (typeof indexedDB === "undefined") return resolve(null);
        const req = indexedDB.open(DB_NAME, 1);
        const timer = setTimeout(() => resolve(null), 1500);
        req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
        req.onsuccess = () => {
          clearTimeout(timer);
          resolve(req.result);
        };
        req.onerror = () => {
          clearTimeout(timer);
          resolve(null);
        };
        req.onblocked = () => {
          clearTimeout(timer);
          resolve(null);
        };
      } catch {
        resolve(null);
      }
    });
    return this.db;
  }

  async get<T>(key: string): Promise<T | null> {
    const db = await this.open();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const req = db.transaction(DB_STORE, "readonly").objectStore(DB_STORE).get(key);
        req.onsuccess = () => resolve((req.result as T) ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async put(key: string, value: unknown): Promise<void> {
    const db = await this.open();
    if (!db) return;
    try {
      db.transaction(DB_STORE, "readwrite").objectStore(DB_STORE).put(value, key);
    } catch {
      /* quota or private mode: skip */
    }
  }
}

function hashString(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

// ---------------------------------------------------------------------------
// The library
// ---------------------------------------------------------------------------

export interface TextureLibraryOptions {
  tier: TextureTier;
  /** Skip authored files entirely (`?textures=off`): procedural everywhere. */
  authoredDisabled?: boolean;
}

export class TextureLibrary implements ITextureLibrary, ITextureFallbackRegistry {
  public readonly manifestLoaded: Promise<void>;
  private manifest: TextureFileManifest | null = null;
  private readonly fallbacks = new Map<TextureId, TextureFallbackBuilder>();
  private readonly handles = new Map<string, Promise<TextureHandle | null>>();
  private readonly worker = new TextureWorkerClient();
  private readonly cache = new DerivedCache();
  private readonly infoLogged = new Set<string>();
  private total = 0;
  private loaded = 0;

  constructor(private readonly opts: TextureLibraryOptions) {
    this.manifestLoaded = opts.authoredDisabled
      ? Promise.resolve()
      : loadTextureManifest().then((m) => {
          this.manifest = m;
        });
  }

  public get tier(): TextureTier {
    return this.opts.tier;
  }

  public registerFallback(id: TextureId, builder: TextureFallbackBuilder): void {
    this.fallbacks.set(id, builder);
  }

  public bytesTotal(): number {
    return this.total;
  }

  public bytesLoaded(): number {
    return this.loaded;
  }

  /** True when the manifest was found (authored set present). */
  public hasManifest(): boolean {
    return this.manifest !== null;
  }

  public domUrl(id: DomTextureId, width: number): string | null {
    if (!this.manifest) return null;
    const kebab = fileIdsOf(id)[0];
    return kebab ? domFromManifest(this.manifest, kebab, width) : null;
  }

  public get(id: TextureId, scene: unknown): Promise<TextureHandle | null> {
    const key = id + ":" + this.opts.tier;
    let p = this.handles.get(key);
    if (!p) {
      p = this.resolve(id, scene as BABYLON.Scene).catch(() => null);
      this.handles.set(key, p);
    }
    return p;
  }

  /**
   * Loads `ids` (authored or fallback) and reports stage progress 0..1:
   * byte-accurate when the manifest lists sizes, else by count.
   */
  public async preload(scene: BABYLON.Scene, ids: readonly TextureId[], onProgress?: (p: number) => void): Promise<void> {
    await this.manifestLoaded;
    let done = 0;
    const report = (): void => {
      if (!onProgress) return;
      const byBytes = this.total > 0 ? this.loaded / this.total : 1;
      const byCount = ids.length > 0 ? done / ids.length : 1;
      onProgress(Math.min(1, this.total > 0 ? Math.min(byBytes, 0.999) * 0.8 + byCount * 0.2 : byCount));
    };
    report();
    await Promise.all(
      ids.map((id) =>
        this.get(id, scene).then(() => {
          done++;
          report();
        })
      )
    );
    onProgress?.(1);
  }

  public dispose(): void {
    this.worker.dispose();
    for (const p of this.handles.values()) {
      void p.then((h) => {
        (h?.texture as BABYLON.BaseTexture | undefined)?.dispose();
        (h?.nr as BABYLON.BaseTexture | undefined)?.dispose();
      });
    }
    this.handles.clear();
  }

  // -------------------------------------------------------------------------

  private info(id: string, msg: string): void {
    if (this.infoLogged.has(id)) return;
    this.infoLogged.add(id);
    console.info(`[textures] ${id}: ${msg}`);
  }

  private async resolve(id: TextureId, scene: BABYLON.Scene): Promise<TextureHandle | null> {
    await this.manifestLoaded;
    if (!this.opts.authoredDisabled) {
      const authored = await this.loadAuthored(id, scene);
      if (authored) return authored;
    }
    const builder = this.fallbacks.get(id);
    if (!builder) {
      if (!this.opts.authoredDisabled) this.info(id, "no authored file and no fallback; material keeps its token colour");
      return null;
    }
    try {
      return (await builder(scene, this.opts.tier)) ?? null;
    } catch {
      return null;
    }
  }

  private async loadAuthored(id: TextureId, scene: BABYLON.Scene): Promise<TextureHandle | null> {
    const kebabs = fileIdsOf(id);
    if (kebabs.length === 0) return null;
    const prefs = sizePreference(id, this.opts.tier);
    const primary = await this.loadFile(kebabs[0], prefs);
    if (!primary) {
      this.info(id, this.manifest ? "not in manifest or failed to load; procedural fallback" : "no file found; procedural fallback");
      return null;
    }
    const px = imagePixels(primary.img);
    if (!px) return null;
    const aniso = this.opts.tier === "HIGH" ? TEXTURE_PIPELINE.ANISO.HIGH : TEXTURE_PIPELINE.ANISO.LOW;
    const nrParams = nrParamsFor(id, px.w, this.opts.tier);
    let mean = primary.mean ?? meanLinearLumaRgba(px.rgba, 7);
    let nrTex: BABYLON.RawTexture | undefined;
    const packed: Record<string, unknown> = {};
    if (nrParams) {
      const ckey = `nr:${id}:${hashString(primary.url + "|" + primary.bytes + "|" + px.w + "x" + px.h + "|" + JSON.stringify(nrParams))}`;
      let reply = await this.cache.get<NrReply>(ckey);
      if (!reply) {
        reply = await this.worker.nr(px.rgba, px.w, px.h, nrParams);
        void this.cache.put(ckey, reply);
      }
      if (primary.mean === null) mean = reply.meanLinearLuma;
      nrTex = rawTexture(scene, `${id}_nr`, new Uint8ClampedArray(reply.nr), px.w, px.h, { gamma: false, aniso });
      if (reply.sheen) {
        packed.sheen = rawTexture(scene, `${id}_sheen`, new Uint8ClampedArray(reply.sheen), px.w, px.h, { gamma: false, aniso });
      }
    }
    // Extra files (T06m veins): plain greyscale masks.
    for (let i = 1; i < kebabs.length; i++) {
      const extra = await this.loadFile(kebabs[i], prefs);
      const epx = extra ? imagePixels(extra.img) : null;
      if (epx) {
        const name = kebabs[i].split("-").pop() ?? `extra${i}`;
        packed[name] = rawTexture(scene, `${id}_${name}`, epx.rgba, epx.w, epx.h, { gamma: false, aniso });
      }
    }
    const tex = rawTexture(scene, `${id}_albedo`, px.rgba, px.w, px.h, { gamma: true, aniso });
    return {
      id,
      texture: tex,
      meanLinearLuma: Math.max(0.001, mean),
      nr: nrTex,
      packed: Object.keys(packed).length > 0 ? packed : undefined,
      source: "authored",
    };
  }

  private async loadFile(
    kebab: string,
    prefs: ReturnType<typeof sizePreference>
  ): Promise<{ url: string; img: HTMLImageElement; bytes: number; mean: number | null } | null> {
    if (this.manifest) {
      const file = fromManifest(this.manifest, kebab, prefs);
      if (!file) return null;
      this.total += file.bytes;
      const img = await loadImage(file.url);
      this.loaded += file.bytes;
      return img ? { url: file.url, img, bytes: file.bytes, mean: file.meanLinearLuma } : null;
    }
    const probed = await probeImage(kebab, prefs[0]);
    return probed ? { url: probed.url, img: probed.img, bytes: 0, mean: null } : null;
  }

  // -------------------------------------------------------------------------
  // Procedural world fallbacks (WP6's ids)
  // -------------------------------------------------------------------------

  /** Builds a handle from a seeded generator kind, through the worker and the cache. */
  public async buildProcedural(
    scene: BABYLON.Scene,
    id: TextureId,
    kind: FallbackKind,
    size: number
  ): Promise<TextureHandle | null> {
    const nrParams = nrParamsFor(id, size, this.opts.tier) ?? nrParamsFor(id, size, "HIGH");
    const key = `gen:${kind}:${size}:v${FALLBACK_GENERATOR_VERSION}:${hashString(JSON.stringify(nrParams))}`;
    let reply = await this.cache.get<GenReply>(key);
    if (!reply) {
      reply = await this.worker.gen(kind, size, nrParams);
      void this.cache.put(key, reply);
    }
    const aniso = this.opts.tier === "HIGH" ? TEXTURE_PIPELINE.ANISO.HIGH : TEXTURE_PIPELINE.ANISO.LOW;
    const rgba = new Uint8ClampedArray(reply.rgba);
    const tex = rawTexture(scene, `${id}_proc`, rgba, reply.w, reply.h, { gamma: !reply.isMask, aniso });
    const packed: Record<string, unknown> = {};
    if (reply.mask) {
      packed.sheen = rawTexture(scene, `${id}_proc_mask`, new Uint8ClampedArray(reply.mask), reply.w, reply.h, {
        gamma: false,
        aniso,
      });
    }
    return {
      id,
      texture: tex,
      meanLinearLuma: reply.isMask ? 1 : Math.max(0.001, meanLinearLumaRgba(rgba, 5)),
      nr: reply.nr ? rawTexture(scene, `${id}_proc_nr`, new Uint8ClampedArray(reply.nr), reply.w, reply.h, { gamma: false, aniso }) : undefined,
      packed: Object.keys(packed).length > 0 ? packed : undefined,
      source: "procedural",
    };
  }
}

/** WP6's own ids, preloaded in the TEXTURES boot stage. */
export const WORLD_TEXTURE_IDS: readonly TextureId[] = ["T01", "T02", "T03", "T05", "T05w", "T16", "T13"];

/** Registers the seeded procedural fallbacks for every world texture (07 §4.8 step 3). */
export function registerWorldFallbacks(lib: TextureLibrary): void {
  const q = lib.tier === "HIGH" ? WORLD_QUALITY.HIGH : WORLD_QUALITY.LOW;
  const big = q.fallbackRes;
  const small = Math.max(256, big >> 1);
  const reg = (id: TextureId, kind: FallbackKind, size: number): void =>
    lib.registerFallback(id, (scene) => lib.buildProcedural(scene, id, kind, size));
  reg("T01", "T01", big);
  reg("T02", "T02", big);
  reg("T03", "T03", small);
  reg("T05", "T05", small);
  reg("T05w", "T05w", 256);
  reg("T16", "T16", big);
  reg("T13", "T13", small);
}
