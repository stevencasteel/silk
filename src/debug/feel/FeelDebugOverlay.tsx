import { useEffect, useState } from "react";
import { palCss } from "../../core/engine/Palette";
import { FEEL_DEBUG_HOTKEYS } from "../../core/config/feedback";
import { FLASH_LIMITER } from "../../core/config/time";
import { validateFeedbackPresets } from "../../gameplay/juice/feedback/FeedbackPresets";
import { getFeelHandles } from "./feelHandles";

interface FlashSummary {
  counted: number;
  granted: number;
  merged: number;
  downgraded: number;
  minGapMs: number;
  maxPerSec: number;
  tail: string;
}

interface FeelView {
  validator: string[];
  freeze: string;
  requests: string;
  slowmo: string;
  trauma: number;
  floor: number;
  peak: number;
  voices: Array<{ tau: number; climax: boolean }>;
  flash: FlashSummary;
  pools: string;
  presets: string;
  haptics: string;
  beats: string;
  camera: string;
}

function summarizeFlashes(): FlashSummary {
  const log = typeof window !== "undefined" ? window.__silkFlashLog ?? [] : [];
  let counted = 0;
  let granted = 0;
  let merged = 0;
  let downgraded = 0;
  let minGap = Number.POSITIVE_INFINITY;
  let maxPerSec = 0;
  const grants: number[] = [];
  for (const e of log) {
    if (!e.counted) continue;
    counted++;
    if (e.merged) merged++;
    else if (e.granted) {
      granted++;
      if (grants.length > 0) minGap = Math.min(minGap, e.t - grants[grants.length - 1]);
      grants.push(e.t);
      let n = 0;
      for (let i = grants.length - 1; i >= 0 && e.t - grants[i] < 1000; i--) n++;
      maxPerSec = Math.max(maxPerSec, n);
    } else if (e.downgradedTo !== "NONE") downgraded++;
  }
  const tail = log
    .slice(-5)
    .map((e) => `${e.kind}${e.counted ? (e.granted ? "+" : e.merged ? "~" : "-") : "."}`)
    .join(" ");
  return { counted, granted, merged, downgraded, minGapMs: minGap, maxPerSec, tail };
}

function read(): FeelView | null {
  const h = getFeelHandles();
  if (!h) return null;
  const c = h.runtime.clock;
  const occ = { add: 0, alpha: 0, cont: 0, cap: 0 };
  h.particles.occupancy(occ);
  const cam = h.runtime.cameraReadout;
  return {
    validator: h.director.violations.map((v) => `${v.rule} ${v.id}: ${v.message}`),
    freeze: c.frozen ? `FROZEN ${c.freezeReason ?? ""} ${Math.round(c.freezeRemaining * 1000)}ms` : "running",
    requests: (h.hitStop.recentRequests ?? []).map((r) => `${r.reason} ${Math.round(r.duration * 1000)}`).join(" · ") || "none",
    slowmo:
      (h.hitStop.describeLayers?.() ?? []).map((l) => `${l.id} ${l.value.toFixed(2)}`).join(" · ") ||
      `none (scale ${c.timeScale.toFixed(2)}, audio ${c.audioRate.toFixed(2)})`,
    trauma: h.shake.currentTrauma,
    floor: h.shake.currentFloor,
    peak: h.shake.peakTrauma,
    voices: h.shake.describeVoices(),
    flash: summarizeFlashes(),
    pools: `particles ${occ.add + occ.alpha + occ.cont}/${occ.cap} (add ${occ.add} · alpha ${occ.alpha} · cont ${occ.cont})  strands ${h.strands.active}/${h.strands.capacity}  rings ${h.rings.active}  decals ${h.decals.active}`,
    presets: h.director.recent.join(" › ") || "none",
    haptics: h.haptics.recent.join(" › ") || "none",
    beats: h.cinematic.beatLog.map((b) => `${b.beat}@${b.t.toFixed(2)}`).join(" ") || "none",
    camera: `cam y ${cam.y.toFixed(1)} z ${cam.z.toFixed(1)} fov ${cam.fovRad.toFixed(3)} · half W ${cam.visibleHalfWidth.toFixed(2)} H ${cam.visibleHalfHeight.toFixed(2)}`
  };
}

function bar(v: number, width = 24): string {
  const n = Math.max(0, Math.min(width, Math.round(v * width)));
  return "█".repeat(n) + "·".repeat(width - n);
}

/**
 * `?feeldebug` (05 §13): freeze timeline, slow-mo layers, trauma voices and
 * floors, the FlashLimiter log, pool occupancy, the preset validator and the
 * cinematic beat log. Shift+1…9 fire presets at the cocoon; F4 (engine) holds
 * a 0.25 s freeze.
 */
export function FeelDebugOverlay() {
  const [view, setView] = useState<FeelView | null>(read);
  const [fresh, setFresh] = useState<string[] | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setView(read()), 100);
    const onKey = (e: KeyboardEvent): void => {
      if (!e.shiftKey || e.repeat) return;
      const m = /^Digit([1-9])$/.exec(e.code);
      if (!m) return;
      const h = getFeelHandles();
      const preset = FEEL_DEBUG_HOTKEYS[Number(m[1]) - 1];
      if (!h || !preset) return;
      h.director.fireAtPlayer(preset, 1, 0.3);
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  if (!view) return null;
  const validator = fresh ?? view.validator;
  const ok = validator.length === 0;
  const f = view.flash;
  const flashOk = f.minGapMs >= FLASH_LIMITER.MIN_INTERVAL_MS && f.maxPerSec <= FLASH_LIMITER.MAX_PER_SEC;
  return (
    <div
      style={{
        position: "absolute",
        right: 8,
        top: 8,
        maxWidth: 520,
        padding: "6px 8px",
        font: "11px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
        color: palCss("PEARL"),
        background: palCss("VOID", 0.82),
        border: `1px solid ${palCss("PEARL", 0.16)}`,
        whiteSpace: "pre",
        pointerEvents: "auto",
        zIndex: 50
      }}
    >
      <div style={{ color: ok ? palCss("HEAL") : palCss("DANGER") }}>
        {ok ? "PRESETS  H1–H5 ✓" : `PRESETS  ✗ ${validator.length}\n${validator.slice(0, 6).join("\n")}`}
        {"  "}
        <button
          type="button"
          onClick={() => setFresh(validateFeedbackPresets().map((v) => `${v.rule} ${v.id}: ${v.message}`))}
          style={{ font: "inherit", color: palCss("PEARL"), background: "transparent", border: `1px solid ${palCss("PEARL", 0.3)}` }}
        >
          re-run
        </button>
      </div>
      {`FREEZE   ${view.freeze}
reqs     ${view.requests}
slowmo   ${view.slowmo}
TRAUMA   ${bar(view.trauma)} ${view.trauma.toFixed(2)}  floor ${view.floor.toFixed(2)}  peak ${view.peak.toFixed(2)}
voices   ${view.voices.map((v) => `${v.climax ? "!" : ""}${v.tau.toFixed(2)}`).join(" ") || "-"}
`}
      <span style={{ color: flashOk ? palCss("PEARL") : palCss("DANGER") }}>
        {`FLASH    counted ${f.counted}  granted ${f.granted}  merged ${f.merged}  downgraded ${f.downgraded}  min gap ${Number.isFinite(f.minGapMs) ? Math.round(f.minGapMs) + "ms" : "-"}  max/s ${f.maxPerSec}`}
      </span>
      {`
log      ${f.tail}
POOLS    ${view.pools}
presets  ${view.presets}
haptics  ${view.haptics}
beats    ${view.beats}
CAMERA   ${view.camera}
keys     Shift+1…9 ${FEEL_DEBUG_HOTKEYS.join(" ")} · F4 freeze`}
      <div>
        <button
          type="button"
          onClick={() => getFeelHandles()?.shake.resetPeak()}
          style={{ font: "inherit", color: palCss("PEARL"), background: "transparent", border: `1px solid ${palCss("PEARL", 0.3)}` }}
        >
          reset peak
        </button>
      </div>
    </div>
  );
}
