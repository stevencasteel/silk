import { useEffect, useState } from "react";
import { palCss } from "../../core/engine/Palette";
import { getDevHandles } from "./devHandles";

interface ClockView {
  frozen: boolean;
  reason: string;
  remainingMs: number;
  timeScale: number;
  simScale: number;
  audioRate: number;
  simTime: number;
  realTime: number;
  layers: string;
  requests: string;
}

function read(): ClockView | null {
  const h = getDevHandles();
  if (!h) return null;
  const c = h.runtime.clock;
  return {
    frozen: c.frozen,
    reason: c.freezeReason ?? "-",
    remainingMs: Math.round(c.freezeRemaining * 1000),
    timeScale: c.timeScale,
    simScale: c.simScale,
    audioRate: c.audioRate,
    simTime: c.simTime,
    realTime: c.realTime,
    layers: h.hitStop.describeLayers().map((l) => `${l.id} ${l.value.toFixed(2)}`).join(" · ") || "none",
    requests: h.hitStop.recentRequests.map((r) => `${r.reason} ${Math.round(r.duration * 1000)}`).join(" · ") || "none"
  };
}

/** `?clockdebug`: the time spine at 10 Hz (F4 = 0.25 s DEBUG freeze in dev). */
export function ClockDebugOverlay() {
  const [view, setView] = useState<ClockView | null>(read);
  useEffect(() => {
    const id = window.setInterval(() => setView(read()), 100);
    return () => window.clearInterval(id);
  }, []);
  if (!view) return null;
  return (
    <pre
      style={{
        position: "absolute",
        left: 8,
        bottom: 8,
        margin: 0,
        padding: "6px 8px",
        font: "11px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
        color: palCss("PEARL"),
        background: palCss("VOID", 0.8),
        border: `1px solid ${palCss("PEARL", 0.16)}`,
        whiteSpace: "pre"
      }}
    >
      {`CLOCK  ${view.frozen ? "FROZEN " + view.reason + " " + view.remainingMs + "ms" : "running"}
scale  time ${view.timeScale.toFixed(2)}  sim ${view.simScale.toFixed(2)}  audio ${view.audioRate.toFixed(2)}
t      sim ${view.simTime.toFixed(2)}s  real ${view.realTime.toFixed(2)}s
slowmo ${view.layers}
reqs   ${view.requests}`}
    </pre>
  );
}
