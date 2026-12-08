/**
 * `?pacingdebug` (03 §9, 07 WP3). Dev builds only (registered from
 * installPacing behind import.meta.env.DEV).
 *
 * Shows the encounter state, beat, budget, ledger, intensity, stress, the
 * gate's last answer, the heal economy, the lane map, the live intensity
 * curve over the nominal 03 §9.2 curve, the per-phase intensity means
 * (acceptance: P1 < P2 < P3 < P3b) and a beat / spawn log with run
 * timestamps. Start / Restart / checkpoint / Quit buttons publish the UI
 * events WP8 will own, so the flow is testable before WP8 lands.
 */
import { useEffect, useState } from "react";
import { palCss } from "../../core/engine/Palette";
import { getDevHandles } from "../core/devHandles";
import { GameEvent } from "../../core/events/GameEvents";
import { getPacingDebugSources, NOMINAL_INTENSITY } from "./pacingDebugSources";
import type { Difficulty } from "../../core/config/settings";

interface View {
  head: string;
  ledger: string;
  lanes: string;
  means: string;
  log: string;
  live: string;
  nominal: string;
  cursor: number;
}

const W = 286;
const H = 100;
const scratch: string[] = [];
const laneScratch: number[] = [];

function polyline(values: ArrayLike<number>, n: number): string {
  let out = "";
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (v < 0) continue;
    out += `${i},${(H - Math.min(100, v)).toFixed(1)} `;
  }
  return out;
}

function read(): View | null {
  const sources = getPacingDebugSources();
  if (!sources) return null;
  const { director: d, flow: f, gate: g } = sources;
  const h = getDevHandles();
  const r = h?.runtime.encounterReadout;
  if (!r) return null;
  const sec = Math.floor(r.runTimeS);
  const means = [0, 0, 0, 0, 0];
  const counts = [0, 0, 0, 0, 0];
  for (let i = 0; i < d.intensityBySecond.length; i++) {
    const v = d.intensityBySecond[i];
    if (v < 0) continue;
    const s = d.segmentBySecond[i];
    means[s] += v;
    counts[s]++;
  }
  const m = (s: number) => (counts[s] ? (means[s] / counts[s]).toFixed(0) : "–");
  const ok =
    counts[1] && counts[2] && counts[3] && counts[4]
      ? means[1] / counts[1] < means[2] / counts[2] &&
        means[2] / counts[2] < means[3] / counts[3] &&
        means[3] / counts[3] < means[4] / counts[4]
        ? "rising ✓"
        : "NOT rising ✗"
      : "incomplete";
  d.lanes.snapshot(laneScratch);
  return {
    head:
      `ENCOUNTER ${r.state} ${r.stateTime.toFixed(1)}s · P${r.phase}${r.crescendo ? "b" : ""} ${(r.phaseProgress * 100).toFixed(0)}% · ${r.difficulty} · cp ${r.checkpoint} · run ${r.runTimeS.toFixed(1)}s\n` +
      `timeline ${f.timelineId ?? "–"} ${f.timelineT.toFixed(2)}s · passive ${r.bossPassive} · spawns ${r.spawnsAllowed}\n` +
      `BEAT ${r.beat} ${d.beatTime.toFixed(1)}/${Number.isFinite(d.beatDuration) ? d.beatDuration.toFixed(1) : "∞"} ×${d.beatMult} ramp ${d.buildRamp.toFixed(2)}\n` +
      `budget ${r.budget.toFixed(1)} · ledger ${r.ledger.toFixed(1)} · I ${r.intensity.toFixed(0)} · stress ${r.stress.toFixed(0)} · armed ${d.armedAlive()} · band ${d.damagingInBand()}\n` +
      `gate ${g.lastVerdict} ${g.lastKind ?? ""} (${g.lastReason}) · ${d.heal.describe(r.difficulty)} · spawn ${d.spawnBlock || "ok"}`,
    ledger: d.describeLedger(scratch).join(" · ") || "empty",
    lanes: laneScratch.map((v, i) => (i === 9 ? "|L" : i === 10 ? "R" : "") + (v ? "█" : "·")).join(""),
    means: `means P1 ${m(1)} · P2 ${m(2)} · P3 ${m(3)} · P3b ${m(4)} → ${ok}`,
    log: d.log.slice(-14).join("\n"),
    live: polyline(d.intensityBySecond, Math.min(W, d.intensityBySecond.length)),
    nominal: polyline(NOMINAL_INTENSITY, NOMINAL_INTENSITY.length),
    cursor: Math.min(W, sec)
  };
}

function publishStart(difficulty: Difficulty, fromCheckpoint: 0 | 1 | 2 | 3): void {
  getDevHandles()?.broker.publish(GameEvent.UI_START_RUN_REQUESTED, { difficulty, forceFirstThread: false, fromCheckpoint });
}

export function PacingDebugOverlay() {
  const [view, setView] = useState<View | null>(read);
  const [difficulty, setDifficulty] = useState<Difficulty>("NORMAL");
  useEffect(() => {
    const id = window.setInterval(() => setView(read()), 200);
    return () => window.clearInterval(id);
  }, []);
  if (!view) return null;
  const btn = {
    font: "11px ui-monospace, Menlo, monospace",
    color: palCss("PEARL"),
    background: palCss("STEEL"),
    border: `1px solid ${palCss("PEARL", 0.25)}`,
    padding: "2px 6px",
    marginRight: 4,
    cursor: "pointer"
  } as const;
  const broker = getDevHandles()?.broker;
  return (
    <div
      data-ui-blocks-input
      style={{
        position: "absolute",
        right: 8,
        top: 8,
        width: 420,
        padding: "6px 8px",
        font: "11px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
        color: palCss("PEARL"),
        background: palCss("VOID", 0.85),
        border: `1px solid ${palCss("PEARL", 0.16)}`,
        pointerEvents: "auto",
        zIndex: 50
      }}
    >
      <div style={{ marginBottom: 4 }}>
        <button style={btn} onClick={() => publishStart(difficulty, 0)}>Start</button>
        <button style={btn} onClick={() => broker?.publish(GameEvent.GAME_RESTART_REQUESTED, { fromCheckpoint: 0 })}>Restart</button>
        <button style={btn} onClick={() => publishStart(difficulty, 2)}>CP2</button>
        <button style={btn} onClick={() => publishStart(difficulty, 3)}>CP3</button>
        <button style={btn} onClick={() => broker?.publish(GameEvent.QUIT_TO_TITLE_REQUESTED, undefined)}>Title</button>
        <button style={btn} onClick={() => broker?.publish("wp3:SKIP_INTRO", undefined)}>Skip</button>
        <select
          style={btn}
          value={difficulty}
          onChange={(e) => setDifficulty(e.target.value as Difficulty)}
        >
          <option value="STORY">STORY</option>
          <option value="NORMAL">NORMAL</option>
          <option value="HARD">HARD</option>
        </select>
      </div>
      <pre style={{ margin: 0, whiteSpace: "pre-wrap" }}>{view.head}</pre>
      <svg viewBox={`0 0 ${W} ${H}`} width={404} height={110} style={{ display: "block", margin: "4px 0", background: palCss("FAR_WALL") }}>
        <polyline points={view.nominal} fill="none" stroke={palCss("DUST")} strokeWidth={1} />
        <polyline points={view.live} fill="none" stroke={palCss("CYAN")} strokeWidth={1.2} />
        <line x1={view.cursor} x2={view.cursor} y1={0} y2={H} stroke={palCss("PEARL", 0.4)} strokeWidth={0.6} />
      </svg>
      <pre style={{ margin: 0, whiteSpace: "pre-wrap", color: palCss("SILK_RESIDUE") }}>{`nominal (grey) vs live (cyan)\n${view.means}\nlanes ${view.lanes}\nledger ${view.ledger}`}</pre>
      <pre style={{ margin: "4px 0 0", whiteSpace: "pre-wrap", maxHeight: 190, overflow: "hidden" }}>{view.log}</pre>
    </div>
  );
}
