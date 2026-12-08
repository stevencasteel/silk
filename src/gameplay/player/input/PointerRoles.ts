/**
 * Touch roles (01 §5.1–5.2). A pointer's role is fixed at pointerdown from
 * the portrait third it lands in, and kept wherever it drags:
 *   SIDE_L / SIDE_R  grip toward that wall (owning pointer; vertical drag climbs/slides)
 *   MIDDLE           reel in while airborne; a BRACE while gripping (joins the hold set)
 * Owner: WP1.
 */
import { ATTACK_INPUT } from "../../../core/config/attack";

export type PointerRole = "SIDE_L" | "SIDE_R" | "MIDDLE";

export function roleForX(clientX: number, width: number): PointerRole {
  const w = width > 0 ? width : 1;
  const r = clientX / w;
  if (r < ATTACK_INPUT.TOUCH_SIDE_FRACTION) return "SIDE_L";
  if (r > 1 - ATTACK_INPUT.TOUCH_SIDE_FRACTION) return "SIDE_R";
  return "MIDDLE";
}

/** -1 for SIDE_L, +1 for SIDE_R, 0 for MIDDLE. */
export function sideOf(role: PointerRole): -1 | 0 | 1 {
  return role === "SIDE_L" ? -1 : role === "SIDE_R" ? 1 : 0;
}

/**
 * Pointers that start on UI never steer the cocoon. The UI marks blocking
 * controls with `data-ui-blocks-input` (04 §8.8); the legacy roots are kept
 * until WP8 replaces them.
 */
const UI_SELECTOR =
  "[data-ui-blocks-input], button, a, input, select, textarea, [role='button'], [role='slider'], .hud-root, .overlay-root, #debug-telemetry-root, [data-silk-debug-overlays]";

export function isUiTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== "function") return false;
  return (target as Element).closest(UI_SELECTOR) !== null;
}

/** Keys typed into form fields are not game input. */
export function isTextEntryTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true;
}
