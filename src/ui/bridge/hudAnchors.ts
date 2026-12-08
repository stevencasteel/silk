/**
 * `services.hudAnchors` (TD16, 04 §8.3): the heal-orb target is the real
 * centre of the next empty HP pip, unprojected onto the play plane. Rects are
 * cached by the pip row (on change / resize), never read per frame.
 */
import type { IHudAnchors, HudAnchorId } from "../../contracts/IServices";
import type { RuntimeState } from "../../core/engine/RuntimeState";
import { frameSize, frameToWorld } from "./hudTicker";

const anchorPx: Record<HudAnchorId, { x: number; y: number; valid: boolean }> = {
  "hp-next": { x: 0, y: 0, valid: false }
};

/** Called by PlayerHealth with the element's centre in frame px (or null when hidden). */
export function setAnchorFromElement(id: HudAnchorId, el: Element | null): void {
  const a = anchorPx[id];
  if (!el) {
    a.valid = false;
    return;
  }
  const r = el.getBoundingClientRect();
  a.x = r.left + r.width * 0.5 - frameSize.left;
  a.y = r.top + r.height * 0.5 - frameSize.top;
  a.valid = r.width > 0;
}

export class HudAnchorsService implements IHudAnchors {
  constructor(private readonly runtime: RuntimeState) {}

  worldPoint(anchor: HudAnchorId, out: { x: number; y: number }): boolean {
    const a = anchorPx[anchor];
    // HUD not mounted (title, results): no anchor; the caller keeps its own fallback.
    if (!a.valid) return false;
    frameToWorld(this.runtime, a.x, a.y, out);
    return true;
  }
}
