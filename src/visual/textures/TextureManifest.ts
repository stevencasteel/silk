/**
 * Resolution of authored texture files (07 §4.8, TD17, 06 B12).
 *
 * Order: (1) `public/textures/manifest.json` (written by the texture
 * pipeline outside this repo); (2) without a manifest, a one-time probe per
 * file of `<id>-<size>.webp`, `<id>.webp`, `<id>.png`, cached in
 * sessionStorage so a reload never re-probes; (3) the caller falls back to
 * its registered procedural builder.
 *
 * Never throws, never logs an error. Only same-origin relative URLs (strict
 * CSP: no remote hosts). The probe is the load itself (an <img>), so it also
 * works where `connect-src` refuses fetch but `img-src 'self'` allows images.
 */
import {
  TEXTURE_BASE_URL,
  TEXTURE_FILE_IDS,
  TEXTURE_MANIFEST,
  TEXTURE_MANIFEST_URL,
  type TextureFileEntry,
  type TextureFileManifest,
  type TextureId,
  type TextureSizeKey,
} from "../../core/config/textures";

export type TextureTier = "HIGH" | "LOW";

export interface ResolvedFile {
  url: string;
  /** Download size from the manifest (0 when probed). */
  bytes: number;
  meanLinearLuma: number | null;
  source: "manifest" | "probe";
}

const PROBE_KEY = "silk.tex.probe.v1:";

/** Loads and validates the manifest; null when absent or malformed. */
export async function loadTextureManifest(): Promise<TextureFileManifest | null> {
  if (typeof fetch !== "function") return null;
  try {
    const res = await fetch(TEXTURE_MANIFEST_URL, { cache: "no-cache" });
    if (!res.ok) return null;
    const type = res.headers.get("content-type") ?? "";
    // Dev servers answer unknown paths with index.html: never parse HTML.
    if (type.includes("html")) return null;
    const json = (await res.json()) as Partial<TextureFileManifest> | null;
    if (!json || json.version !== 1 || typeof json.files !== "object" || json.files === null) return null;
    return json as TextureFileManifest;
  } catch {
    return null;
  }
}

/** Preferred size keys for an id on a tier, best first (06 §8 `ship`). */
export function sizePreference(id: TextureId, tier: TextureTier): TextureSizeKey[] {
  const spec = (TEXTURE_MANIFEST as Record<string, { ship?: Record<TextureTier, string> }>)[id];
  const want = (spec?.ship?.[tier] ?? (tier === "HIGH" ? "1k" : "512")) as TextureSizeKey;
  const order: TextureSizeKey[] = ["2k", "1k", "512"];
  const start = Math.max(0, order.indexOf(want));
  // The wanted size, then smaller ones, then larger ones as a last resort.
  return [...order.slice(start), ...order.slice(0, start).reverse()];
}

/** The kebab file ids for a texture id (T06m has two). */
export function fileIdsOf(id: TextureId): readonly string[] {
  return TEXTURE_FILE_IDS[id] ?? [];
}

/** Picks the manifest entry for one kebab file id, or null. */
export function fromManifest(
  manifest: TextureFileManifest,
  kebab: string,
  prefs: readonly TextureSizeKey[]
): ResolvedFile | null {
  const entry = manifest.files[kebab];
  if (!entry || !entry.sizes) return null;
  let pick: TextureFileEntry | undefined;
  for (const key of prefs) {
    pick = entry.sizes[key];
    if (pick) break;
  }
  if (!pick || typeof pick.file !== "string" || pick.file.includes("://") || pick.file.startsWith("/")) return null;
  return {
    url: TEXTURE_BASE_URL + pick.file,
    bytes: typeof pick.bytes === "number" ? pick.bytes : 0,
    meanLinearLuma: typeof entry.meanLinearLuma === "number" && entry.meanLinearLuma > 0 ? entry.meanLinearLuma : null,
    source: "manifest",
  };
}

/** DOM art (T14a/T14b/T18): the smallest width ≥ `width`, else the largest. */
export function domFromManifest(manifest: TextureFileManifest, kebab: string, width: number): string | null {
  const entry = manifest.files[kebab];
  if (!entry || !entry.sizes) return null;
  let best: TextureFileEntry | null = null;
  let largest: TextureFileEntry | null = null;
  for (const key of Object.keys(entry.sizes) as TextureSizeKey[]) {
    const e = entry.sizes[key];
    if (!e) continue;
    if (!largest || e.w > largest.w) largest = e;
    if (e.w >= width && (!best || e.w < best.w)) best = e;
  }
  const pick = best ?? largest;
  return pick && !pick.file.includes("://") ? TEXTURE_BASE_URL + pick.file : null;
}

function readProbeCache(kebab: string, size: string): string | null | undefined {
  try {
    const v = sessionStorage.getItem(PROBE_KEY + kebab + ":" + size);
    if (v === null) return undefined;
    return v === "none" ? null : v;
  } catch {
    return undefined;
  }
}

function writeProbeCache(kebab: string, size: string, url: string | null): void {
  try {
    sessionStorage.setItem(PROBE_KEY + kebab + ":" + size, url ?? "none");
  } catch {
    /* storage refused (sandbox): probe again next session */
  }
}

/** Loads an image; resolves null on any failure (404, HTML fallback, decode error). */
export function loadImage(url: string): Promise<HTMLImageElement | null> {
  if (typeof Image === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/**
 * Probes the candidates for one kebab id without a manifest. Returns the
 * loaded image (so the probe is the download) or null. Cached per session.
 */
export async function probeImage(
  kebab: string,
  size: TextureSizeKey
): Promise<{ url: string; img: HTMLImageElement } | null> {
  const cached = readProbeCache(kebab, size);
  if (cached === null) return null;
  const candidates = cached
    ? [cached]
    : [`${TEXTURE_BASE_URL}${kebab}-${size}.webp`, `${TEXTURE_BASE_URL}${kebab}.webp`, `${TEXTURE_BASE_URL}${kebab}.png`];
  for (const url of candidates) {
    const img = await loadImage(url);
    if (img) {
      writeProbeCache(kebab, size, url);
      return { url, img };
    }
  }
  writeProbeCache(kebab, size, null);
  return null;
}
