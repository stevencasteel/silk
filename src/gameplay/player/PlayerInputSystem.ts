import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase, InitPhase } from "../../contracts/SystemPhase";
import type { SystemContext } from "../../core/engine/SystemContext";
import type { InputIntentComponent } from "../../core/ecs/Components";
import { GameEvent } from "../../core/events/GameEvents";
import { HoldSet } from "./attack/HoldSet";
import { isTextEntryTarget, isUiTarget, roleForX } from "./input/PointerRoles";

/**
 * Keyboard and pointer input (01 §5). Event handlers write timestamped
 * presses and releases into the shared HoldSet (`event.timeStamp`), with
 * pointer capture and a role fixed per pointer at pointerdown. Each tick the
 * system folds the hold set into InputIntentComponent {x, y}: x = steer /
 * toward-wall intent, y = climb-slide on a wall or reel in the air.
 *
 * Blur, tab-hide and pause latch the hold set (HoldSet.blur); focus or
 * unpause starts the 0.30 s re-hold grace. A blur never fires a strike.
 * Owner: WP1.
 */
export class PlayerInputSystem implements ISystem {
  readonly phase = SystemPhase.Input;
  readonly initPhase = InitPhase.Bootstrap;

  private paused = false;
  private readonly unsubscribes: Array<() => void> = [];
  private readonly keyPayload = { key: "", code: "", pressed: false };

  constructor(
    private readonly context: SystemContext,
    private readonly holdSet: HoldSet
  ) {}

  public init(): void {
    window.addEventListener("keydown", this.handleKeyDown);
    window.addEventListener("keyup", this.handleKeyUp);
    window.addEventListener("pointerdown", this.handlePointerDown);
    window.addEventListener("pointermove", this.handlePointerMove);
    window.addEventListener("pointerup", this.handlePointerUp);
    window.addEventListener("pointercancel", this.handlePointerCancel);
    window.addEventListener("blur", this.handleBlur);
    window.addEventListener("focus", this.handleFocus);
    document.addEventListener("visibilitychange", this.handleVisibility);

    const broker = this.context.broker;
    this.unsubscribes.push(
      broker.subscribe(GameEvent.GAME_PAUSED, ({ isPaused }) => {
        this.paused = isPaused;
        const stamp = performance.now();
        if (isPaused) this.holdSet.blur(stamp);
        else this.holdSet.resume(stamp);
      }),
      broker.subscribe(GameEvent.GAME_RESET, () => {
        this.holdSet.releaseAll(performance.now());
        this.holdSet.clearBlur();
      })
    );
  }

  public update(): void {
    const input = this.context.stores.get<InputIntentComponent>("input").get(this.context.refs.player);
    if (!input) return;
    input.x = this.holdSet.steerX();
    input.y = this.holdSet.verticalY();
  }

  public dispose(): void {
    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("keyup", this.handleKeyUp);
    window.removeEventListener("pointerdown", this.handlePointerDown);
    window.removeEventListener("pointermove", this.handlePointerMove);
    window.removeEventListener("pointerup", this.handlePointerUp);
    window.removeEventListener("pointercancel", this.handlePointerCancel);
    window.removeEventListener("blur", this.handleBlur);
    window.removeEventListener("focus", this.handleFocus);
    document.removeEventListener("visibilitychange", this.handleVisibility);
    for (const u of this.unsubscribes) u();
    this.unsubscribes.length = 0;
    this.holdSet.releaseAll(performance.now());
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (isTextEntryTarget(e.target)) return;
    const key = e.key.toLowerCase();
    const ours = this.holdSet.keyDown(key, e.timeStamp);
    if (ours || key === "spacebar") e.preventDefault();
    if (e.repeat) return;
    this.keyPayload.key = key;
    this.keyPayload.code = e.code.toLowerCase();
    this.keyPayload.pressed = true;
    this.context.broker.publish(GameEvent.PLAYER_INPUT_KEY_STATE_CHANGED, this.keyPayload);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    const key = e.key.toLowerCase();
    this.holdSet.keyUp(key, e.timeStamp);
    this.keyPayload.key = key;
    this.keyPayload.code = e.code.toLowerCase();
    this.keyPayload.pressed = false;
    this.context.broker.publish(GameEvent.PLAYER_INPUT_KEY_STATE_CHANGED, this.keyPayload);
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (this.paused || !this.context.runtime.gameStarted) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (isUiTarget(e.target)) return;
    const width = window.innerWidth || 1;
    this.holdSet.pointerDown(e.pointerId, roleForX(e.clientX, width), e.clientY, e.timeStamp, e.pointerType === "touch");
    // Capture so the owning pointer keeps its role wherever it drags (01 §5.2).
    const target = e.target as Element | null;
    if (target && typeof target.setPointerCapture === "function") {
      try {
        target.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic or already-released pointers cannot be captured; the window listeners still see them.
      }
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    this.holdSet.pointerMove(e.pointerId, e.clientY);
  };

  private handlePointerUp = (e: PointerEvent): void => {
    this.holdSet.pointerUp(e.pointerId, e.timeStamp);
  };

  /** Inside a grip a cancel is a BLUR (grace to re-plant), never a release. */
  private handlePointerCancel = (e: PointerEvent): void => {
    if (!this.holdSet.hasPointer(e.pointerId)) return;
    this.holdSet.cancelPointer(e.pointerId, e.timeStamp);
  };

  private handleBlur = (): void => {
    this.holdSet.blur(performance.now());
  };

  private handleFocus = (): void => {
    if (!this.paused) this.holdSet.resume(performance.now());
  };

  private handleVisibility = (): void => {
    const stamp = performance.now();
    if (document.hidden) this.holdSet.blur(stamp);
    else if (!this.paused) this.holdSet.resume(stamp);
  };
}
