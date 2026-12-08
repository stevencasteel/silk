/**
 * Screen-reader announcements (04 §12.5): one polite and one assertive live
 * region, written directly (no React state). Polite is throttled to 1 / 1.1 s.
 */
let polite: HTMLElement | null = null;
let assertive: HTMLElement | null = null;
let lastPolite = 0;

export function bindLiveRegions(p: HTMLElement | null, a: HTMLElement | null): void {
  polite = p;
  assertive = a;
}

export function announce(text: string, urgent = false): void {
  if (!text) return;
  if (urgent) {
    if (assertive) assertive.textContent = text;
    return;
  }
  const now = Date.now();
  if (now - lastPolite < 1100 || !polite) return;
  lastPolite = now;
  polite.textContent = text;
}
