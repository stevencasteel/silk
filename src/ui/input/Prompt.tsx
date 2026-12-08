/**
 * Prompt tokens → device glyphs (04 §9.3). Keycaps and pad buttons are drawn
 * in code as neutral monochrome shapes: no vendor logos, never coloured by
 * vendor convention.
 */
import { Fragment, type ReactNode } from "react";
import { useInputDevice, type Device, type PadFamily } from "./inputDevice";
import { useSettings } from "../stores/settingsStore";
import { Glyph } from "../kit/Glyph";
import type { GlyphName } from "../../visual/palette/Glyphs";

type Cap = { kind: "key" | "pad" | "text"; label: string } | { kind: "glyph"; name: GlyphName };

const PAD: Record<PadFamily, Record<string, string>> = {
  xbox: { GRIP_L: "LB", GRIP_R: "RB", FIRE: "RT", PAUSE: "☰", CONFIRM: "A", BACK: "B", RETRY: "Y", TAB_L: "LB", TAB_R: "RB" },
  playstation: { GRIP_L: "L1", GRIP_R: "R1", FIRE: "R2", PAUSE: "OPTIONS", CONFIRM: "✕", BACK: "○", RETRY: "△", TAB_L: "L1", TAB_R: "R1" },
  generic: { GRIP_L: "L", GRIP_R: "R", FIRE: "RT", PAUSE: "START", CONFIRM: "A", BACK: "B", RETRY: "Y", TAB_L: "L", TAB_R: "R" }
};

function capsFor(token: string, device: Device, family: PadFamily, arrows: boolean): Cap[] {
  switch (token) {
    case "STAR":
      return [{ kind: "glyph", name: "SILK_STAR_4PT" }];
    case "DIAMOND":
      return [{ kind: "glyph", name: "DIAMOND" }];
    case "DIAMOND_STAR":
      return [{ kind: "glyph", name: "DIAMOND_STAR" }];
  }
  if (device === "touch") {
    const t: Record<string, string> = {
      GRIP_L: "left side", GRIP_R: "right side", GRIP_HELD: "finger", CLIMB: "drag up", SLIDE: "drag down",
      HOP: "other side", REEL_IN: "hold the middle", PAY_OUT: "", FIRE: "hold the middle", PAUSE: "pause button",
      CONFIRM: "tap", BACK: "back", RETRY: "retry"
    };
    if (token === "GRIP_L" || token === "GRIP_R") return [{ kind: "glyph", name: "HAND_HOLD" }];
    return [{ kind: "text", label: t[token] ?? token }];
  }
  if (device === "gamepad") {
    const p = PAD[family];
    if (token === "CLIMB" || token === "REEL_IN") return [{ kind: "pad", label: "▲" }];
    if (token === "SLIDE" || token === "PAY_OUT") return [{ kind: "pad", label: "▼" }];
    if (token === "GRIP_HELD" || token === "HOP") return [{ kind: "pad", label: `${p.GRIP_L}/${p.GRIP_R}` }];
    return [{ kind: "pad", label: p[token] ?? token }];
  }
  const k: Record<string, string> = {
    GRIP_L: arrows ? "←" : "A", GRIP_R: arrows ? "→" : "D", GRIP_HELD: arrows ? "←/→" : "A/D",
    CLIMB: arrows ? "↑" : "W", SLIDE: arrows ? "↓" : "S", REEL_IN: "W", PAY_OUT: "S", HOP: "A/D",
    FIRE: "SPACE", PAUSE: "ESC", CONFIRM: "ENTER", BACK: "ESC", RETRY: "R", TAB_L: "Q", TAB_R: "E"
  };
  return [{ kind: "key", label: k[token] ?? token }];
}

function renderCap(c: Cap, i: number): ReactNode {
  if (c.kind === "glyph") return <Glyph key={i} name={c.name} className="prompt-glyph" />;
  if (c.kind === "text") return c.label ? <span key={i} className="prompt-text">{c.label}</span> : null;
  return (
    <span key={i} className={c.kind === "key" ? "keycap" : "padcap"}>
      {c.label}
    </span>
  );
}

export function useDeviceFamily(): { device: Device; family: PadFamily; arrows: boolean } {
  const device = useInputDevice((s) => s.device);
  const detected = useInputDevice((s) => s.family);
  const arrows = useInputDevice((s) => s.arrows);
  const pref = useSettings((s) => s.s.controllerGlyphs);
  const family: PadFamily = pref === "AUTO" ? detected : (pref.toLowerCase() as PadFamily);
  return { device, family, arrows };
}

/** Renders a string with `{TOKEN}` substitutions as inline glyph components. */
export function Prompt({ text }: { text: string }) {
  const { device, family, arrows } = useDeviceFamily();
  const parts = text.split(/(\{[A-Z_]+\})/g);
  return (
    <>
      {parts.map((part, i) => {
        const m = /^\{([A-Z_]+)\}$/.exec(part);
        if (!m) return <Fragment key={i}>{part}</Fragment>;
        return <Fragment key={i}>{capsFor(m[1], device, family, arrows).map(renderCap)}</Fragment>;
      })}
    </>
  );
}

/** One action's glyph (menus: shortcut hints). */
export function ActionCap({ action }: { action: string }) {
  return <Prompt text={`{${action}}`} />;
}
