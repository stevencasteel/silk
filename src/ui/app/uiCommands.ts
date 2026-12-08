/**
 * Typed UI → game commands (04 §14.2 rule 4). Only broker events: no window
 * CustomEvents, no synthetic keyboard events.
 */
import { GameEvent, type CheckpointIndex } from "../../core/events/GameEvents";
import { uiPublish, getUiBridge } from "../bridge/uiBridge";
import { useUiStore } from "../stores/uiStore";
import { useSettings } from "../stores/settingsStore";
import { useSession } from "../stores/sessionStore";
import { clearFeeds } from "../stores/feedQueues";

let gestureSent = false;

function focusCanvas(): void {
  const c = document.querySelector<HTMLCanvasElement>("canvas.game-canvas");
  c?.focus({ preventScroll: true });
}

export const uiCommands = {
  sfx(kind: "move" | "back" | "confirm" | "error" | "tick"): void {
    const map = {
      move: GameEvent.UI_SFX_MOVE,
      back: GameEvent.UI_SFX_BACK,
      confirm: GameEvent.UI_SFX_CONFIRM,
      error: GameEvent.UI_SFX_ERROR,
      tick: GameEvent.UI_SFX_TICK
    } as const;
    uiPublish(map[kind], undefined);
  },

  startRun(opts: { forceFirstThread?: boolean; fromCheckpoint?: CheckpointIndex } = {}): void {
    const s = useSettings.getState().s;
    useSession.getState().reset();
    useSession.getState().set({ difficulty: s.difficulty });
    clearFeeds();
    useUiStore.getState().beginRun();
    // The engine's loop starts on the first gesture (frozen Engine); it also unlocks audio.
    if (!gestureSent) {
      gestureSent = true;
      uiPublish(GameEvent.USER_GESTURE_REGISTERED, undefined);
    }
    uiPublish(GameEvent.UI_START_RUN_REQUESTED, {
      difficulty: s.difficulty,
      forceFirstThread: !!opts.forceFirstThread,
      fromCheckpoint: opts.fromCheckpoint ?? 0
    });
    uiPublish(GameEvent.PAUSE_REQUESTED, { paused: false, reason: "USER" });
    focusCanvas();
  },

  restart(fromCheckpoint: CheckpointIndex = 0): void {
    useSession.getState().reset();
    clearFeeds();
    useUiStore.getState().beginRun();
    uiPublish(GameEvent.GAME_RESTART_REQUESTED, { fromCheckpoint });
    uiPublish(GameEvent.PAUSE_REQUESTED, { paused: false, reason: "USER" });
    focusCanvas();
  },

  quitToTitle(): void {
    clearFeeds();
    uiPublish(GameEvent.QUIT_TO_TITLE_REQUESTED, undefined);
    uiPublish(GameEvent.PAUSE_REQUESTED, { paused: false, reason: "USER" });
    useUiStore.getState().clearOverlays();
    useUiStore.getState().setTitleStage("menu");
    useUiStore.getState().setScreen("title");
  },

  pause(): void {
    if (useUiStore.getState().screen !== "playing") return;
    uiPublish(GameEvent.UI_SFX_PAUSE, undefined);
    uiPublish(GameEvent.PAUSE_REQUESTED, { paused: true, reason: "USER" });
    // If the engine has not started yet the event is ignored: open the menu anyway.
    if (!getUiBridge()?.runtime.gameStarted) useUiStore.getState().push("pause");
  },

  resume(): void {
    uiPublish(GameEvent.UI_SFX_RESUME, undefined);
    useUiStore.getState().clearOverlays();
    uiPublish(GameEvent.PAUSE_REQUESTED, { paused: false, reason: "USER" });
    focusCanvas();
  },

  /** Back semantics (U8): pop the top overlay; in play with nothing open, pause. */
  back(): void {
    const ui = useUiStore.getState();
    if (ui.screen === "results") return;
    const top = ui.overlays[ui.overlays.length - 1];
    if (top === "pause" && ui.overlays.length === 1) {
      uiCommands.resume();
      return;
    }
    if (top) {
      uiCommands.sfx("back");
      ui.pop();
      return;
    }
    if (ui.screen === "playing") uiCommands.pause();
  }
};
