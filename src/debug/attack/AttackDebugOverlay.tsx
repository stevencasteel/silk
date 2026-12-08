import { useEffect, useState } from "react";
import { palCss } from "../../core/engine/Palette";
import {
  getAttackDebugBridge,
  getOutcomes,
  getTensionLog,
  placeOnWall,
  type OutcomeKind
} from "./attackDebugBridge";
import { runAttackSelfTest, type SelfTestLine } from "./attackSelfTest";

/**
 * `?attackdebug` (01 §15 step 12): phase, charge, readyAge, strain, chain,
 * hold-set contents, predicted outcome and miss distance, release lag, the
 * last 10 outcomes, CRIT/BODY/MISS/GLANCE/DROP/FRAY rates per HP phase, the
 * TENSION_STATE_CHANGED timeline, a resolver self-test and wall placement
 * helpers. 10 Hz; debug only (allocates freely). Owner: WP1.
 */
const KINDS: OutcomeKind[] = ["CRIT", "BODY", "MISS", "GLANCE", "DROP", "FRAY"];

function snapshot(): string {
  const b = getAttackDebugBridge();
  if (!b) return "attackdebug: bridge not installed (DEV builds only)";
  const r = b.context.runtime.attackReadout;
  const a = b.attack.attack;
  const d = b.attack.debug;
  const lines: string[] = [];
  lines.push(`PHASE  ${r.phase.padEnd(8)} t ${r.phaseTime.toFixed(2)}s  power ${r.power}  ring ${r.ring}  hud ${r.hud}`);
  lines.push(
    `DRAW   charge ${r.charge01.toFixed(2)}  readyAge ${r.readyAge.toFixed(2)}/${r.readySafe.toFixed(2)}  strain ${r.strain01.toFixed(2)}  perfect ${r.perfectOpen ? "OPEN" : "-"} (${(r.perfectWindow * 1000).toFixed(0)}ms)  drawTime ${r.drawTime.toFixed(2)}`
  );
  lines.push(`CHAIN  ${r.chain}  timer ${r.chainTimer.toFixed(2)}s  first-strike ${a?.firstStrikeOfRun ? "yes" : "no"}  towing ${a?.towing ? "yes" : "no"}  sever ${r.severMode}`);
  lines.push(`HOLD   ${b.holdSet.describe()}  mode ${b.context.runtime.settings.fireMode}  device ${b.holdSet.lastDevice}`);
  lines.push(
    `AIM    predicted ${r.predicted}  miss ${Number.isFinite(r.predictedMiss) ? r.predictedMiss.toFixed(2) : "∞"}u  dir (${r.dirX.toFixed(2)}, ${r.dirY.toFixed(2)})  speed ${r.speed}`
  );
  lines.push(`RELEASE lag ${d.lastReleaseLagMs.toFixed(0)}ms  readyAge@release ${d.lastReadyAgeAtRelease.toFixed(3)}s`);

  const out = getOutcomes();
  const last = out.slice(-10).map((o) => `${o.kind}${o.perfect ? "*" : ""}${o.damage ? " " + o.damage : ""}`);
  lines.push(`LAST   ${last.join(" · ") || "-"}`);
  for (const ph of [1, 2, 3] as const) {
    const sub = out.filter((o) => o.hpPhase === ph);
    if (sub.length === 0) continue;
    const parts = KINDS.map((k) => `${k} ${Math.round((100 * sub.filter((o) => o.kind === k).length) / sub.length)}%`);
    lines.push(`P${ph}     n=${sub.length}  ${parts.join("  ")}`);
  }
  const log = getTensionLog();
  if (log.length > 1) {
    const t0 = log[0].t;
    lines.push(`STATES ${log.map((e) => `${e.state}@${((e.t - t0) / 1000).toFixed(2)}`).join(" ")}`);
  }
  return lines.join("\n");
}

const btn = {
  font: "11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  color: palCss("PEARL"),
  background: palCss("VOID", 0.9),
  border: `1px solid ${palCss("PEARL", 0.3)}`,
  padding: "2px 6px",
  marginRight: 4,
  cursor: "pointer"
} as const;

export function AttackDebugOverlay() {
  const [text, setText] = useState<string>(snapshot);
  const [tests, setTests] = useState<SelfTestLine[] | null>(null);
  useEffect(() => {
    const id = window.setInterval(() => setText(snapshot()), 100);
    return () => window.clearInterval(id);
  }, []);
  return (
    <div
      data-ui-blocks-input=""
      style={{
        position: "absolute",
        right: 8,
        top: 8,
        maxWidth: 640,
        padding: "6px 8px",
        font: "11px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
        color: palCss("PEARL"),
        background: palCss("VOID", 0.82),
        border: `1px solid ${palCss("PEARL", 0.16)}`
      }}
    >
      <pre style={{ margin: 0, whiteSpace: "pre-wrap" }}>{text}</pre>
      <div style={{ marginTop: 6 }}>
        <button style={btn} onClick={() => setTests(runAttackSelfTest())}>self-test</button>
        <button style={btn} onClick={() => placeOnWall(15, 1)}>wall R @15u</button>
        <button style={btn} onClick={() => placeOnWall(38, 1)}>wall R @38u</button>
        <button style={btn} onClick={() => placeOnWall(15, -1)}>wall L @15u</button>
      </div>
      {tests && (
        <pre style={{ margin: "6px 0 0", whiteSpace: "pre-wrap" }}>
          {tests.map((l) => `${l.ok ? "PASS" : "FAIL"}  ${l.text}`).join("\n")}
        </pre>
      )}
    </div>
  );
}
