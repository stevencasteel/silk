import * as BABYLON from "@babylonjs/core";
import type { SystemContext } from "../../core/engine/SystemContext";
import { GameEvent } from "../../core/events/GameEvents";
import { VALUE_TARGETS } from "../../core/config/world";
import { palCss } from "../../core/engine/Palette";
import type { TextureId } from "../../core/config/textures";
import type { RenderSystem } from "../scene/RenderSystem";
import type { ShaftRegistry } from "../scene/ShaftRegistry";
import type { TextureLibrary } from "../textures/TextureLibrary";
import { CvdSimPostProcess, type CvdMode } from "../scene/CvdSimPostProcess";
import { runSignalAudit } from "./SignalAudit";

/**
 * Art debug views (02 §4.4), dev builds and `?debug=art`:
 *
 *   F6   value view (L* ÷ 100 as greyscale) + T0–T5 legend
 *   F7   CVD cycle: off → deutan → protan → tritan
 *   F8   seam check: T01, T02, T09 offset by half, 2 × 2 tiles
 *   F9   SignalAudit (writes window.__silkSignalAudit)
 *   F10  Signal Assist cycle: OFF → ON → TRITAN (publishes SETTINGS_CHANGED)
 *
 * F5, F11, F12 stay with the browser. Nothing here exists in a production
 * build without the flag.
 */
export function artDebugEnabled(): boolean {
  if (typeof window === "undefined") return false;
  if (import.meta.env.DEV) return true;
  try {
    const q = new URLSearchParams(window.location.search);
    return q.get("debug") === "art" || q.has("artdebug");
  } catch {
    return false;
  }
}

const CVD_CYCLE: readonly CvdMode[] = ["OFF", "DEUTAN", "PROTAN", "TRITAN"];

export function installArtDebugViews(
  render: RenderSystem,
  context: SystemContext,
  textures: TextureLibrary,
  registry: ShaftRegistry
): void {
  if (!artDebugEnabled()) return;
  render.onReady((scene, camera) => {
    const cvd = new CvdSimPostProcess(camera);
    let cvdIndex = 0;
    let valueView = false;
    let seam: BABYLON.TransformNode | null = null;
    let legend: HTMLDivElement | null = null;
    let badge: HTMLDivElement | null = null;

    const showBadge = (text: string): void => {
      if (!badge) {
        badge = document.createElement("div");
        Object.assign(badge.style, {
          position: "fixed",
          top: "8px",
          right: "8px",
          zIndex: "99999",
          font: "500 12px ui-monospace, SFMono-Regular, Menlo, monospace",
          color: palCss("PEARL"),
          background: palCss("VOID", 0.8),
          padding: "4px 8px",
          pointerEvents: "none",
        });
        document.body.appendChild(badge);
      }
      badge.textContent = text;
      badge.style.display = text ? "block" : "none";
    };

    const apply = (): void => {
      const mode: CvdMode = valueView ? "VALUE" : CVD_CYCLE[cvdIndex];
      cvd.setMode(mode);
      showBadge(mode === "OFF" ? "" : `ART VIEW: ${mode}`);
      if (valueView && !legend) {
        legend = document.createElement("div");
        Object.assign(legend.style, {
          position: "fixed",
          left: "8px",
          bottom: "8px",
          zIndex: "99999",
          font: "500 11px ui-monospace, SFMono-Regular, Menlo, monospace",
          color: palCss("PEARL"),
          background: palCss("VOID", 0.85),
          padding: "6px 8px",
          whiteSpace: "pre",
          pointerEvents: "none",
        });
        const v = VALUE_TARGETS;
        legend.textContent = [
          "VALUE (L*) TARGETS  02 §5",
          `T0 cocoon+tether  ${v.T0[0]}–${v.T0[1]}`,
          "T1 live signals   emissive 1.4–3.5",
          `T2 Weaver body    ${v.T2_BODY[0]}–${v.T2_BODY[1]} (rim ~${v.T2_RIM}) on Halo ${v.HALO[0]}–${v.HALO[1]}`,
          `T3 bug bodies     ${v.T3[0]}–${v.T3[1]}`,
          `T4 structure      ${v.T4[0]}–${v.T4[1]}`,
          `T5 backdrop, fog  ${v.T5[0]}–${v.T5[1]}`,
        ].join("\n");
        document.body.appendChild(legend);
      }
      if (legend) legend.style.display = valueView ? "block" : "none";
    };

    const toggleSeam = async (): Promise<void> => {
      if (seam) {
        seam.dispose(false, true);
        seam = null;
        return;
      }
      const root = new BABYLON.TransformNode("seamCheck", scene);
      root.parent = camera;
      seam = root;
      const ids: TextureId[] = ["T01", "T02", "T09"];
      for (let i = 0; i < ids.length; i++) {
        const h = await textures.get(ids[i], scene);
        if (!h || seam !== root) continue;
        const plane = BABYLON.MeshBuilder.CreatePlane(`seam_${ids[i]}`, { size: 4.2 }, scene);
        // Half-offset, 2 × 2 tiles, without touching the shared texture.
        plane.setVerticesData(BABYLON.VertexBuffer.UVKind, [0.5, 0.5, 2.5, 0.5, 2.5, 2.5, 0.5, 2.5]);
        const mat = new BABYLON.StandardMaterial(`seamMat_${ids[i]}`, scene);
        mat.disableLighting = true;
        mat.emissiveTexture = h.texture as BABYLON.Texture;
        mat.fogEnabled = false;
        plane.material = mat;
        plane.parent = root;
        plane.position.set((i - 1) * 4.6, 0, 14);
        plane.renderingGroupId = 3;
      }
    };

    const cycleAssist = (): void => {
      const s = context.runtime.settings;
      const next = s.signalAssist === "OFF" ? "ON" : s.signalAssist === "ON" ? "TRITAN" : "OFF";
      context.broker.publish(GameEvent.SETTINGS_CHANGED, { settings: { ...s, signalAssist: next } });
      showBadge(`SIGNAL ASSIST: ${next}`);
    };

    window.addEventListener("keydown", (e) => {
      if (e.repeat) return;
      switch (e.code) {
        case "F6":
          valueView = !valueView;
          apply();
          break;
        case "F7":
          valueView = false;
          cvdIndex = (cvdIndex + 1) % CVD_CYCLE.length;
          apply();
          break;
        case "F8":
          void toggleSeam();
          break;
        case "F9":
          void runSignalAudit(render, context, registry, cvd);
          break;
        case "F10":
          cycleAssist();
          break;
        default:
          return;
      }
      e.preventDefault();
    });
    (window as unknown as { __silkArt?: unknown }).__silkArt = {
      setView: (m: CvdMode) => {
        valueView = m === "VALUE";
        cvdIndex = Math.max(0, CVD_CYCLE.indexOf(m));
        apply();
      },
      audit: () => runSignalAudit(render, context, registry, cvd),
      seam: () => toggleSeam(),
    };
  });
}
