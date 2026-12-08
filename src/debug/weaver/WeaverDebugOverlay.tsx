/**
 * `?weaverdebug`: the Weaver's brain at 10 Hz (owner WP2).
 * State, vuln, phase, phrase and next slot, timers, the last gate verdict,
 * and a log of attack starts/ends and hits with their delay after the
 * telegraph (03 §14: no damage earlier than 0.70 s). Buttons stand in for
 * WP1 / WP3 events while those packages are not merged.
 */
import { useEffect, useState } from "react";
import { palCss } from "../../core/engine/Palette";
import { GameEvent } from "../../core/events/GameEvents";
import type { WeaverAttackKind } from "../../contracts/IServices";

import { getWeaverDebugHandles } from "./weaverDebugHandles";

interface View {
  text: string;
  log: string[];
}

function read(): View | null {
  const handles = getWeaverDebugHandles();
  if (!handles) return null;
  const { brain } = handles;
  const k = brain.kit;
  const s = brain.selector;
  const r = handles.context.runtime.weaverReadout;
  const text =
    `WEAVER  ${brain.stateName}  hp ${r.hp.toFixed(0)}/${r.maxHp.toFixed(0)} (${(r.hpFrac * 100).toFixed(0)}%)  P${r.phase}${r.crescendo ? " LAST THREAD" : ""}\n` +
    `vuln    ${r.vuln} ${r.vulnRemaining.toFixed(2)}/${r.vulnDuration.toFixed(2)}  visual ${r.visualState}  tele ${r.telegraph ?? "-"}  atk ${r.attack ?? "-"}\n` +
    `phrase  ${s.currentPhrase || "-"} next ${s.nextSlotName}  gap ${Math.max(0, s.gapTimer).toFixed(2)}  idle ${s.idle.toFixed(1)}/${k.row().maxIdle}  gate ${s.lastVerdict}\n` +
    `lulls   hit ${Math.max(0, s.hitLull).toFixed(2)} hurt ${Math.max(0, s.hurtLull).toFixed(2)} hold ${Math.max(0, s.holdUntil - k.simTime).toFixed(2)}  live telegraphs ${k.liveTelegraphCount()}\n` +
    `cool    punish ${Math.max(0, s.punishCooldown).toFixed(1)} glance ${Math.max(0, s.glanceCooldown).toFixed(1)} prox ${Math.max(0, s.proximityCooldown).toFixed(1)} counter ${Math.max(0, s.counterCooldown).toFixed(1)}  ${k.difficulty}`;
  return { text, log: k.logLines() };
}

function strike(outcome: "BODY" | "CRIT"): void {
  const handles = getWeaverDebugHandles();
  if (!handles) return;
  const r = handles.context.runtime.weaverReadout;
  handles.context.broker.publish(GameEvent.ATTACK_RESOLVED, {
    outcome, perfect: false, damage: 0, chain: 0, x: r.x, y: r.y, nx: 0, ny: 1, killing: false, vulnMult: 1, phaseBreak: false
  });
}

function damage(amount: number): void {
  const handles = getWeaverDebugHandles();
  if (!handles) return;
  const c = handles.context;
  c.commands.dispatch({ type: "DAMAGE_REQUEST", targetId: c.refs.weaver, amount, source: "DEBUG" });
}

function force(kind: WeaverAttackKind): void {
  const handles = getWeaverDebugHandles();
  if (!handles) return;
  handles.brain.selector.queueReaction(handles.brain.kit, kind, "SLOT", 5);
}

const ATTACKS: WeaverAttackKind[] = ["AIMED_SHOT", "FAN3", "FAN5", "DROP_LINE", "SHOCKWAVE", "LUNGE", "LUNGE2", "WEB_RAIN", "GATHER"];

export function WeaverDebugOverlay() {
  const [view, setView] = useState<View | null>(read);
  useEffect(() => {
    const id = window.setInterval(() => setView(read()), 100);
    return () => window.clearInterval(id);
  }, []);
  if (!view) return null;
  const btn = {
    font: "11px ui-monospace, Menlo, Consolas, monospace",
    color: palCss("PEARL"),
    background: palCss("STEEL"),
    border: `1px solid ${palCss("PEARL", 0.2)}`,
    padding: "2px 6px",
    margin: "2px 4px 2px 0",
    cursor: "pointer"
  } as const;
  const b = getWeaverDebugHandles()?.context.broker;
  return (
    <div
      style={{
        position: "absolute",
        right: 8,
        top: 8,
        maxWidth: 560,
        padding: "6px 8px",
        font: "11px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
        color: palCss("PEARL"),
        background: palCss("VOID", 0.82),
        border: `1px solid ${palCss("PEARL", 0.16)}`,
        pointerEvents: "auto"
      }}
    >
      <pre style={{ margin: 0, whiteSpace: "pre" }}>{view.text}</pre>
      <div style={{ marginTop: 4 }}>
        <button style={btn} onClick={() => strike("BODY")}>BODY</button>
        <button style={btn} onClick={() => strike("CRIT")}>CRIT</button>
        <button style={btn} onClick={() => b?.publish(GameEvent.PLAYER_WHIFFED, { x: 0, y: 0, vx: 0, vy: 0 })}>WHIFF</button>
        <button style={btn} onClick={() => b?.publish(GameEvent.WEAVER_BOUNCED, { source: "PLAYER_GLANCE", x: 0, y: 0, nx: 0, ny: 1 })}>GLANCE</button>
        <button style={btn} onClick={() => damage(50)}>−50 HP</button>
        <button style={btn} onClick={() => damage(200)}>−200 HP</button>
      </div>
      <div>
        {ATTACKS.map((k) => (
          <button key={k} style={btn} onClick={() => force(k)}>
            {k}
          </button>
        ))}
      </div>
      <pre style={{ margin: "4px 0 0", whiteSpace: "pre", color: palCss("SILK_RESIDUE") }}>{view.log.join("\n")}</pre>
    </div>
  );
}
