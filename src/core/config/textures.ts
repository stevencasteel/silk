/**
 * Texture contract (06_texture_brief.md §8, TD17). `TEXTURE_PIPELINE` and
 * `TEXTURE_MANIFEST` are verbatim from 06 §8. Owner: WP6.
 *
 * Runtime rules (07 §4.8, T12):
 * - Files live in `public/textures/<kebab-id>-<size>.webp` and are listed in
 *   `public/textures/manifest.json` (shape: `TextureFileManifest` below),
 *   produced OUTSIDE this repo by the texture agent and copied in later.
 * - The folder may be empty at runtime. Every consumer must work perfectly
 *   without it (procedural / analytic fallback). A missing file never throws,
 *   never blocks boot, never logs an error (one console.info per id at most).
 * - No remote fetches: only same-origin relative URLs.
 */

export type TextureId =
  | "T01" | "T02" | "T03" | "T05" | "T05w" | "T06" | "T06m" | "T07" | "T09"
  | "T10" | "T11" | "T13" | "T14a" | "T14b" | "T15" | "T16" | "T17" | "T18";

export const TEXTURE_IDS: readonly TextureId[] = [
  "T01", "T02", "T03", "T05", "T05w", "T06", "T06m", "T07", "T09",
  "T10", "T11", "T13", "T14a", "T14b", "T15", "T16", "T17", "T18",
];

export const TEXTURE_PIPELINE = {
  BUDGET_BYTES: { HIGH: 9_000_000, LOW: 3_500_000, TOTAL: 12_000_000 },
  LUMA_KEY: [0.04, 0.25], NEUTRAL_MAX_CSTAR: 8, HP_RADIUS_4K: 32, ANISO: { HIGH: 8, LOW: 4 },
  SEAM_MAX_DE: 3, FLATNESS_MAX: 0.12, MIN_PATTERN_PITCH_PX: 8, MAX_FINE_PATTERN_CONTRAST: 0.15,
} as const;

type Tier = 'HIGH' | 'LOW';
export const TEXTURE_MANIFEST = {
  T06:  { id: 't06-weaver-carapace', ship: { HIGH: '2k', LOW: '1k' }, wrap: 'UV', kind: 'albedo', token: 'CHITIN',
          nr: { normal: 2.5, k: 0.4, baseRough: 0.45, tiers: ['HIGH', 'LOW'] as Tier[] } },
  T06m: { cracks: 't06m-weaver-cracks', veins: 't06m-weaver-veins', ship: { HIGH: '2k', LOW: '1k' },
          lossless: ['cracks'], levels: [0, 85, 170, 255], revealTolerance: 0.08, sigil: 'HOURGLASS' },
  T01:  { id: 't01-cling-concrete', ship: { HIGH: '2k', LOW: '1k' }, wrap: 'UV', kind: 'albedo', token: 'CLING_CONCRETE', tileU: 8,
          nr: { normal: 2.0, k: 0.6, baseRough: 0.85, tiers: ['HIGH', 'LOW'] as Tier[] }, sheen: [0.55, 0.75] },
  T09:  { id: 't09-silk-weave', ship: { HIGH: '1k', LOW: '512' }, wrap: 'UV', kind: 'albedo', token: 'PEARL',
          nr: { normal: 0.8, k: 0.3, baseRough: 0.35, tiers: ['HIGH'] as Tier[] }, sheen: [0.45, 0.8], anisoSigma: 3 },
  T10:  { id: 't10-tether-strand', ship: { HIGH: '1k', LOW: '512' }, wrap: 'UV', kind: 'mask', pitchPerRadius: 6 },
  T02:  { id: 't02-back-panels', ship: { HIGH: '1k', LOW: '512' }, wrap: 'UV', kind: 'albedo', token: 'BACK_PANEL',
          nr: { normal: 1.0, k: 0.4, baseRough: 0.6, tiers: ['HIGH'] as Tier[] } },
  T15:  { id: 't15-fx-atlas', ship: { HIGH: '1k', LOW: '512' }, kind: 'atlas', grid: [4, 4],
          cells: ['SOFT_DOT','SPARK_STREAK','SILK_TUFT','SILK_FIBRE_CURL','SILK_STRAND','CHITIN_CHIP_A','CHITIN_CHIP_B',
                  'GLASS_SHARD','ASH_FLAKE','SMOKE_PUFF','DUST_WISP','SETAE_COMB','EYE_IRIS','RING_THIN','POOL_RADIAL','HALO_SOFT'] },
  T14a: { id: 't14a-key-art', dom: true, widths: [1080, 2160] },
  T14b: { id: 't14b-logotype', dom: true, widths: [1024, 2048], fallback: 'LogotypeFallback' },
  T07:  { id: 't07-weaver-leg', ship: { HIGH: '1k', LOW: '512' }, wrap: 'UV', kind: 'albedo', token: 'CHITIN',
          nr: { normal: 2.0, k: 0.4, baseRough: 0.45, tiers: ['HIGH'] as Tier[] } },
  T11:  { id: 't11-radial-web', ship: { HIGH: '1k', LOW: '512' }, kind: 'mask', token: 'SPOILED_SILK' },
  T17:  { id: 't17-bug-shell', ship: { HIGH: '1k', LOW: '512' }, wrap: 'UV', kind: 'albedo',
          tokens: ['GRUB_SHELL', 'CLIMBER_SHELL'], nr: { normal: 1.8, k: 0.5, baseRough: 0.55, tiers: ['HIGH'] as Tier[] } },
  T03:  { id: 't03-steel-trim', ship: { HIGH: '2k', LOW: '1k' }, wrap: 'U', kind: 'trim', tokens: ['STEEL', 'PRIMER'],
          bands: 8, roughMul: { STEEL: 0.92, PRIMER: 1.17 }, nr: { normal: 1.5, k: 0.5, baseRough: 0.6, size: '1k', tiers: ['HIGH'] as Tier[] } },
  T16:  { id: 't16-foreground-atlas', ship: { HIGH: '1k', LOW: '512' }, kind: 'atlas', grid: [4, 2], alphaCutOff: 0.5, token: 'VOID' },
  T05:  { grime: 't05-grime-atlas', wear: 't05-stencil-wear', ship: { HIGH: '1k', LOW: '512' }, kind: 'atlas', grid: [4, 4],
          wearCells: [12, 13, 14, 15], minAbsX: 8, opacity: 0.6 },
  T18:  { id: 't18-ui-panel-frame', dom: true, widths: [512, 1024], slicePct: 12.5 },
} as const;

/**
 * TextureId → kebab file ids in the shipped manifest. Most ids map to one
 * file; T06m ships two masks (cracks, veins). T13 is STRETCH (06 B4).
 */
export const TEXTURE_FILE_IDS: Readonly<Record<TextureId, readonly string[]>> = {
  T01: ["t01-cling-concrete"],
  T02: ["t02-back-panels"],
  T03: ["t03-steel-trim"],
  T05: ["t05-grime-atlas"],
  T05w: ["t05-stencil-wear"],
  T06: ["t06-weaver-carapace"],
  T06m: ["t06m-weaver-cracks", "t06m-weaver-veins"],
  T07: ["t07-weaver-leg"],
  T09: ["t09-silk-weave"],
  T10: ["t10-tether-strand"],
  T11: ["t11-radial-web"],
  T13: ["t13-far-matte"],
  T14a: ["t14a-key-art"],
  T14b: ["t14b-logotype"],
  T15: ["t15-fx-atlas"],
  T16: ["t16-foreground-atlas"],
  T17: ["t17-bug-shell"],
  T18: ["t18-ui-panel-frame"],
};

/** Size keys in the shipped manifest: square tiers for 3D, widths for DOM art. */
export type TextureSizeKey = "2k" | "1k" | "512" | "1080" | "2160";

export interface TextureFileEntry {
  /** Path relative to `public/textures/` (e.g. `t06-weaver-carapace-2k.webp`). */
  file: string;
  w: number;
  h: number;
  bytes: number;
}

/**
 * Shape of `public/textures/manifest.json` (written by the texture pipeline,
 * outside this repo). Readers must treat every field as possibly absent and
 * must tolerate the whole file being missing.
 */
export interface TextureFileManifest {
  version: 1;
  files: Record<
    string,
    {
      kind: string;
      /** Mean linear luma of the albedo (02 D19). Absent for masks. */
      meanLinearLuma?: number;
      sizes: Partial<Record<TextureSizeKey, TextureFileEntry>>;
    }
  >;
}

/** Same-origin, relative (artifact CSP: no remote hosts). */
export const TEXTURE_BASE_URL = "./textures/";
export const TEXTURE_MANIFEST_URL = "./textures/manifest.json";
