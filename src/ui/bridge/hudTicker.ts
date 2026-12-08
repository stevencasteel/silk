/**
 * The HUD's single per-frame loop (04 §14.2 rule 2), driven by
 * HudBridgeSystem.render(). Writers mutate refs (transform / attributes)
 * directly: no React state per frame, no allocation.
 */
import type { RuntimeState } from "../../core/engine/RuntimeState";

export type HudWriter = (runtime: RuntimeState, nowMs: number) => void;

const writers: HudWriter[] = [];

export function registerHudWriter(w: HudWriter): () => void {
  writers.push(w);
  return () => {
    const i = writers.indexOf(w);
    if (i >= 0) writers.splice(i, 1);
  };
}

export function runHudWriters(runtime: RuntimeState, nowMs: number): void {
  for (let i = 0; i < writers.length; i++) writers[i](runtime, nowMs);
}

/** Frame (canvas) size in CSS px, kept current by a ResizeObserver. */
export const frameSize = { w: 1, h: 1, left: 0, top: 0 };

/** World (play plane) → frame px. Writes into `out`; zero allocation. */
export function worldToFrame(runtime: RuntimeState, wx: number, wy: number, out: { x: number; y: number }): void {
  const cam = runtime.cameraReadout;
  const hw = cam.visibleHalfWidth || 15;
  const hh = cam.visibleHalfHeight || (hw * frameSize.h) / frameSize.w;
  out.x = frameSize.w * 0.5 + ((wx - cam.x) / hw) * frameSize.w * 0.5;
  out.y = frameSize.h * 0.5 - ((wy - cam.y) / hh) * frameSize.h * 0.5;
}

/** Frame px → world (play plane). */
export function frameToWorld(runtime: RuntimeState, px: number, py: number, out: { x: number; y: number }): void {
  const cam = runtime.cameraReadout;
  const hw = cam.visibleHalfWidth || 15;
  const hh = cam.visibleHalfHeight || (hw * frameSize.h) / frameSize.w;
  out.x = cam.x + ((px - frameSize.w * 0.5) / (frameSize.w * 0.5)) * hw;
  out.y = cam.y - ((py - frameSize.h * 0.5) / (frameSize.h * 0.5)) * hh;
}
