/**
 * Theme generator (04 §4.1, 02 §13.1). Every colour the DOM uses is a CSS
 * variable written here from `PALETTE`; stylesheets only reference vars, so
 * the palette lint stays clean and Signal Assist swaps are one call.
 */
import {
  CSS_ALIASES,
  PALETTE_TOKENS,
  cssVarName,
  palCss,
  setSignalAssist,
  uiHex,
  type PaletteToken
} from "../../core/engine/Palette";
import type { Settings } from "../../core/config/settings";
import { UI_TUNING } from "../../core/config/ui";

let cursorUrl: string | null = null;

function pearlCursor(): string {
  if (cursorUrl) return cursorUrl;
  // PEARL arrow with a VOID keyline (U9). Built once from palette tokens.
  const fill = palCss("PEARL");
  const line = palCss("VOID");
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='22' height='22' viewBox='0 0 22 22'>` +
    `<path d='M2 2 L2 17 L6.2 13.2 L9 19.5 L11.6 18.3 L8.9 12.2 L14.5 12.2 Z' fill='${fill}' stroke='${line}' stroke-width='1.4' stroke-linejoin='round'/>` +
    `</svg>`;
  cursorUrl = `url("data:image/svg+xml,${encodeURIComponent(svg)}") 2 2, auto`;
  return cursorUrl;
}

/** Writes every palette var plus the UI aliases onto :root. Idempotent. */
export function applyPaletteVars(): void {
  const root = document.documentElement.style;
  for (const token of PALETTE_TOKENS) root.setProperty(cssVarName(token), palCss(token));
  for (const alias of Object.keys(CSS_ALIASES)) root.setProperty(alias, palCss(CSS_ALIASES[alias]));
  root.setProperty("--silk-ink", uiHex("INK"));
  root.setProperty("--silk-text-2", uiHex("TEXT_2"));
  root.setProperty("--silk-text-disabled", uiHex("TEXT_DISABLED"));
  root.setProperty("--silk-cursor", pearlCursor());
}

/** Settings-dependent theme state: text scale, signal assist, reduced motion, HUD backing. */
export function applySettingsTheme(s: Settings | Omit<Settings, "reducedMotionEffective">, reducedMotion: boolean): void {
  const root = document.documentElement;
  const scale = s.textScale;
  root.style.setProperty("--ui-scale", String(scale));
  root.style.setProperty("--hud-scale", String(Math.min(scale, UI_TUNING.HUD_SCALE_CAP)));
  setSignalAssist(s.signalAssist);
  const heal: PaletteToken = s.signalAssist === "TRITAN" ? "HEAL_TRITAN" : "HEAL";
  root.style.setProperty("--silk-heal-ui", palCss(heal));
  root.dataset.signalAssist = s.signalAssist.toLowerCase();
  root.dataset.reducedMotion = reducedMotion ? "on" : "off";
  root.dataset.reduceFlashing = s.reduceFlashing ? "on" : "off";
  root.dataset.hudBacking = s.hudBacking ? "on" : "off";
}

export function systemPrefersReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export function effectiveReducedMotion(mode: Settings["reducedMotion"]): boolean {
  return mode === "ON" || (mode === "SYSTEM" && systemPrefersReducedMotion());
}
