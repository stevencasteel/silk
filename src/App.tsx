import { useEffect, useRef } from "react";
import { bootstrapApplication } from "./app/bootstrap";
import { HudOverlay } from "./ui/hud/HudOverlay";
import { ErrorBoundary } from "./ui/hud/ErrorBoundary";
import { Engine } from "./core/engine/Engine";
import { Cursor } from "./ui/cursor/Cursor";
import { useOverlayStore } from "./ui/hud/hudStore";
import { GameEvent } from "./core/events/GameEvents";
import { DebugOverlayHost } from "./debug/DebugOverlayHost";
import "./App.css";

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const awaitingGesture = useOverlayStore((state) => state.awaitingGesture);
  const overlayVisible = useOverlayStore((state) => state.overlayVisible);
  const isPaused = useOverlayStore((state) => state.isPaused);
  const bootStatus = useOverlayStore((state) => state.bootStatus);

  const showBlur = awaitingGesture || overlayVisible || isPaused || bootStatus !== "READY";

  useEffect(() => {
    const handleFocus = () => {
      if (canvasRef.current) {
        canvasRef.current.focus();
      }
    };
    window.addEventListener("pointerdown", handleFocus, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", handleFocus);
    };
  }, []);

  useEffect(() => {
    if (!canvasRef.current) return;

    let cancelled = false;
    let engineInstance: Engine | null = null;

    bootstrapApplication(canvasRef.current)
      .then((engine) => {
        if (cancelled) {
          engine.stop();
          return;
        }
        engineInstance = engine;

        const unsubscribe = engine.eventBroker.subscribe(
          GameEvent.GAME_BOOT_PROGRESS,
          (payload) => {
            if (payload.stage === "READY") {
              unsubscribe();
              useOverlayStore.getState().setAwaitingGesture(true);
            }
          }
        );

        engineInstance.start();
      })
      .catch((error) => {
        // StrictMode mounts twice in dev: the first bootstrap is superseded, not failed.
        if (cancelled) return;
        console.error("Failed to initialize game:", error);
      });

    return () => {
      cancelled = true;
      if (engineInstance) {
        engineInstance.stop();
        if (engineInstance._bootProgressUnsubscribe) {
          engineInstance._bootProgressUnsubscribe();
        }
      }
    };
  }, []);

  return (
    <div className="app-wrapper">
      <div className="cabinet-outer">
        <div className="viewport-container">
          <canvas
            ref={canvasRef}
            className={showBlur ? "canvas-blurred" : ""}
            style={{ width: "100%", height: "100%", touchAction: "none" }}
          />
          <div className="vignette-overlay" />
          <ErrorBoundary>
            <HudOverlay />
          </ErrorBoundary>
        </div>
      </div>
      <Cursor />
      <DebugOverlayHost />
    </div>
  );
}