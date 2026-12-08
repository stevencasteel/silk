/**
 * Boot (04 §5.3): loads the composition root (CODE stage), builds the engine
 * and maps GAME_BOOT_PROGRESS stages to weighted, monotonic progress in the
 * UI store. No status strings reach the DOM; failures become a fatal code.
 */
import type { Engine } from "../core/engine/Engine";
import { GameEvent } from "../core/events/GameEvents";
import type { BootStage } from "../contracts/GameplayTypes";
import { UI_TUNING } from "../core/config/ui";
import { useUiStore } from "../ui/stores/uiStore";

let globalActiveEngine: Engine | null = null;
let currentBootstrapId = 0;

const ORDER: Exclude<BootStage, "READY">[] = ["CODE", "FONTS", "TEXTURES", "AUDIO", "WORLD", "SHADERS"];

/** Σ weights of completed stages + this stage's weight × its fraction. */
export function bootProgress(stage: BootStage, stageProgress: number): number {
  if (stage === "READY") return 1;
  const W = UI_TUNING.LOADING.WEIGHTS;
  let sum = 0;
  for (const s of ORDER) {
    if (s === stage) return sum + W[s] * Math.max(0, Math.min(1, stageProgress));
    sum += W[s];
  }
  return sum;
}

export async function bootstrapApplication(canvas: HTMLCanvasElement): Promise<Engine> {
  const ui = useUiStore.getState();
  const bootstrapId = ++currentBootstrapId;

  if (globalActiveEngine) {
    try {
      globalActiveEngine.stop();
    } catch (e) {
      console.warn("Error stopping active engine:", e);
    }
    globalActiveEngine = null;
  }

  ui.setBoot("CODE", 0);
  try {
    const { CompositionRoot } = await import("./compositionRoot");
    if (bootstrapId !== currentBootstrapId) throw new Error("Bootstrap superseded by another request");
    // System fonts only (sandboxed build): the FONTS stage completes with CODE.
    useUiStore.getState().setBoot("FONTS", bootProgress("TEXTURES", 0));

    const engine = new CompositionRoot().buildEngine(canvas);
    globalActiveEngine = engine;

    const unsubscribe = engine.eventBroker.subscribe(GameEvent.GAME_BOOT_PROGRESS, (p) => {
      if (bootstrapId !== currentBootstrapId) return;
      if (p.status) console.debug("[boot]", p.status);
      if (!p.stage) return;
      useUiStore.getState().setBoot(p.stage, bootProgress(p.stage, p.stageProgress ?? 0));
      if (p.stage === "READY" && useUiStore.getState().screen === "loading") {
        useUiStore.getState().setScreen("title");
      }
    });
    const unsubscribeFailed = engine.eventBroker.subscribe(GameEvent.BOOT_FAILED, ({ code, detail }) => {
      if (bootstrapId !== currentBootstrapId) return;
      console.error("[boot] failed:", code, detail);
      useUiStore.getState().fail(code, detail);
    });
    engine._bootProgressUnsubscribe = () => {
      unsubscribe();
      unsubscribeFailed();
    };
    return engine;
  } catch (error) {
    if (bootstrapId === currentBootstrapId) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error("Failed to initialize game:", error);
      useUiStore.getState().fail(/webgl|context/i.test(detail) ? "WEBGL_UNAVAILABLE" : "UNKNOWN", detail);
    }
    throw error;
  }
}
