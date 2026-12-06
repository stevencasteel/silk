/**
 * SILK semantic palette (02 §2 / §15, TD12). The ONLY source file allowed to
 * hold colour literals (with the index.html theme-color line); enforced by
 * `npm run lint:palette`.
 *
 * No Babylon import: this module is safe for UI code. 3D code converts with
 * `palLinear(token, out)` into a preallocated Color3 (any {r,g,b} object).
 *
 * Owner after WP0: WP6, values only. The API below is frozen.
 */

export const PALETTE = {
  ENV: {
    VOID: "#07080A", FAR_WALL: "#15181B", FOG: "#1A1612", BACK_PANEL: "#2E3033",
    STEEL: "#24272B", PRIMER: "#4A2A22", CLING_CONCRETE: "#4F4A44", SILK_RESIDUE: "#8E887C",
    STENCIL: "#8E8A80", SODIUM_LIGHT: "#FFB46A", SODIUM_GLASS: "#F2B678", SODIUM_HAZE: "#E0A870",
    HALO_CORE: "#9C6532", HALO_RIM: "#5A3418", MERCURY: "#9DBDB8",
    OXBLOOD: "#3A0F1E", OXBLOOD_CORE: "#7A2338", DUST: "#6B675F",
  },
  ACTOR: {
    PEARL: "#F3EEE4", PEARL_RIM: "#FFF8EE", THREAD: "#E9E4DA", CANDLE: "#FFD9A8",
    CHITIN: "#4A2C63", CHITIN_EXPOSED: "#4E4656", CHITIN_JOINT: "#1A1020",
    SPOILED_SILK: "#9C97A6", SPOILED_FRESH: "#C9C5CF", GLASS: "#CFE8DD",
    GRUB_SHELL: "#2A2A30", RUNG: "#D9D0BE", CLIMBER_SHELL: "#1C1A1F", ASH: "#5C5A60",
  },
  SIGNAL: {
    DANGER: "#FF3D1F", DANGER_EDGE: "#FFD2C2", CAUTION: "#FFC414", CAUTION_INK: "#1A1407",
    HEAL: "#3DF59A", HEAL_TRITAN: "#1FA35A", BROOD: "#B455FF",
    CYAN: "#3FD8FF", ARC: "#EAFBFF", ARC_CORONA: "#8FF0FF",
  },
  UI: { INK: "#0B0C0E", INK_ALPHA: 0.72, TEXT_2: "#A8A39A", TEXT_DISABLED: "#6E6A64" },
} as const;

export type PaletteToken =
  | keyof typeof PALETTE.ENV
  | keyof typeof PALETTE.ACTOR
  | keyof typeof PALETTE.SIGNAL;

/** UI-only tokens (02 §2.4). TEXT = PEARL, FOCUS = CYAN. */
export type UiPaletteToken = "INK" | "TEXT_2" | "TEXT_DISABLED";

export const SIGNAL_EMISSIVE = {
  DANGER: 2.5, DANGER_EDGE: 1.5, CAUTION_START: 2.0, CAUTION_END: 3.0, HEAL: 1.6, HEAL_TRITAN: 2.0,
  BROOD_SIGIL: 0.6, BROOD_SIGIL_EXPOSED: 1.4, BROOD_EYES: 1.2, BROOD_ICHOR: 3.0,
  CYAN: 2.0, ARC: 3.5, ARC_CORONA: 2.5, PEARL_RIM: 1.5, PLAYER_BASE: 0.08,
  ENV_MAX: 0.9, SODIUM_GLASS: 0.9, RUNG: 0.12,
} as const;

/** `<meta name="theme-color">` value (02 §13.1). */
export const THEME_COLOR = PALETTE.ENV.VOID;

export type SignalAssistMode = "OFF" | "ON" | "TRITAN";

/** Every token, in a stable order (ENV, ACTOR, SIGNAL). */
export const PALETTE_TOKENS: readonly PaletteToken[] = [
  ...(Object.keys(PALETTE.ENV) as PaletteToken[]),
  ...(Object.keys(PALETTE.ACTOR) as PaletteToken[]),
  ...(Object.keys(PALETTE.SIGNAL) as PaletteToken[]),
];

// ---------------------------------------------------------------------------
// Internals: flattened hex and cached linear values (built once at import)
// ---------------------------------------------------------------------------

const HEX: Record<string, string> = { ...PALETTE.ENV, ...PALETTE.ACTOR, ...PALETTE.SIGNAL };
const UI_HEX: Record<UiPaletteToken, string> = {
  INK: PALETTE.UI.INK,
  TEXT_2: PALETTE.UI.TEXT_2,
  TEXT_DISABLED: PALETTE.UI.TEXT_DISABLED,
};

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function hexToSrgb(hex: string, out: number[], offset: number): void {
  const v = parseInt(hex.slice(1), 16);
  out[offset] = ((v >> 16) & 255) / 255;
  out[offset + 1] = ((v >> 8) & 255) / 255;
  out[offset + 2] = (v & 255) / 255;
}

const TOKEN_INDEX: Record<string, number> = {};
const SRGB: number[] = [];
const LINEAR: number[] = [];
const BYTES: number[] = [];
for (let i = 0; i < PALETTE_TOKENS.length; i++) {
  const t = PALETTE_TOKENS[i];
  TOKEN_INDEX[t] = i;
  hexToSrgb(HEX[t], SRGB, i * 3);
  for (let k = 0; k < 3; k++) {
    LINEAR[i * 3 + k] = srgbToLinear(SRGB[i * 3 + k]);
    BYTES[i * 3 + k] = Math.round(SRGB[i * 3 + k] * 255);
  }
}

let signalAssist: SignalAssistMode = "OFF";
let version = 0;

/** HEAL swaps to HEAL_TRITAN under Signal Assist "TRITAN" (02 §4.7). */
function resolve(token: PaletteToken): PaletteToken {
  return token === "HEAL" && signalAssist === "TRITAN" ? "HEAL_TRITAN" : token;
}

// ---------------------------------------------------------------------------
// Public API (frozen)
// ---------------------------------------------------------------------------

/** `#RRGGBB` for a token, honouring the Signal Assist swap. */
export function palHex(token: PaletteToken): string {
  return HEX[resolve(token)];
}

/** `#RRGGBB` for a UI-only token. */
export function uiHex(token: UiPaletteToken): string {
  return UI_HEX[token];
}

/**
 * Linear RGB (what Babylon's Color3 expects) written into `out`.
 * Zero allocation; values are cached at import. Returns `out`.
 */
export function palLinear<T extends { r: number; g: number; b: number }>(token: PaletteToken, out: T): T {
  const i = TOKEN_INDEX[resolve(token)] * 3;
  out.r = LINEAR[i];
  out.g = LINEAR[i + 1];
  out.b = LINEAR[i + 2];
  return out;
}

const CACHED: Record<string, Readonly<{ r: number; g: number; b: number }>> = {};
for (let i = 0; i < PALETTE_TOKENS.length; i++) {
  CACHED[PALETTE_TOKENS[i]] = Object.freeze({ r: LINEAR[i * 3], g: LINEAR[i * 3 + 1], b: LINEAR[i * 3 + 2] });
}

/**
 * Cached, frozen linear RGB for a token (02 §2 `pal(token)`), honouring the
 * Signal Assist swap. Zero allocation; copy it into your own Color3.
 */
export function pal(token: PaletteToken): Readonly<{ r: number; g: number; b: number }> {
  return CACHED[resolve(token)];
}

/** Linear RGB scaled by an emissive intensity, written into `out`. */
export function palLinearScaled<T extends { r: number; g: number; b: number }>(
  token: PaletteToken,
  intensity: number,
  out: T
): T {
  const i = TOKEN_INDEX[resolve(token)] * 3;
  out.r = LINEAR[i] * intensity;
  out.g = LINEAR[i + 1] * intensity;
  out.b = LINEAR[i + 2] * intensity;
  return out;
}

/** sRGB 0..1 components written into `out` (for Canvas2D / DynamicTexture work). */
export function palSrgb<T extends { r: number; g: number; b: number }>(token: PaletteToken, out: T): T {
  const i = TOKEN_INDEX[resolve(token)] * 3;
  out.r = SRGB[i];
  out.g = SRGB[i + 1];
  out.b = SRGB[i + 2];
  return out;
}

/**
 * CSS colour string, `rgb(r g b / a)`. Allocates a string: call at setup or
 * on change, never per frame. The only sanctioned way to get an alpha colour
 * outside this file.
 */
export function palCss(token: PaletteToken, alpha = 1): string {
  const i = TOKEN_INDEX[resolve(token)] * 3;
  return alpha >= 1
    ? `rgb(${BYTES[i]} ${BYTES[i + 1]} ${BYTES[i + 2]})`
    : `rgb(${BYTES[i]} ${BYTES[i + 1]} ${BYTES[i + 2]} / ${alpha})`;
}

/** `--silk-<kebab-token>`, e.g. CHITIN_EXPOSED → `--silk-chitin-exposed`. */
export function cssVarName(token: PaletteToken | UiPaletteToken): string {
  return "--silk-" + token.toLowerCase().replace(/_/g, "-");
}

/**
 * Semantic CSS aliases from 02 §13.1 (`--silk-focus` is CYAN, `--silk-text` is
 * PEARL, ...). WP8's theme generator emits these next to the per-token vars.
 */
export const CSS_ALIASES: Readonly<Record<string, PaletteToken>> = {
  "--silk-text": "PEARL",
  "--silk-focus": "CYAN",
  "--silk-sodium": "SODIUM_GLASS",
  "--silk-spoiled": "SPOILED_SILK",
};

/** Switches the HEAL swap; bumps `paletteVersion()` when anything changes. */
export function setSignalAssist(mode: SignalAssistMode): void {
  if (mode === signalAssist) return;
  signalAssist = mode;
  version++;
}

export function getSignalAssist(): SignalAssistMode {
  return signalAssist;
}

/** Increments on every palette swap. Consumers that cache colours compare it once per frame. */
export function paletteVersion(): number {
  return version;
}
