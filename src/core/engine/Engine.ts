import { GameLoop } from "../loop/GameLoop";
import { IEventBroker } from "../../contracts/ICore";
import { SystemManager } from "../systems/SystemManager";
import { IClock } from "../clock/IClock";
import { IScheduler } from "../loop/IScheduler";
import { GameEvent } from "../events/GameEvents";
import { RuntimeState } from "./RuntimeState";
import { PauseHandler } from "./PauseHandler";
import { HitStopDirector } from "./HitStopDirector";

export class Engine {
  private loop: GameLoop;
  private systemManager: SystemManager;
  private broker: IEventBroker;
  private runtime: RuntimeState;
  private pauseHandler: PauseHandler;
  private hitStop: HitStopDirector;

  public isPaused: boolean = true;
  public gameStarted: boolean = false;
  private unsubscribes: (() => void)[] = [];
  public _bootProgressUnsubscribe?: () => void;

  public get eventBroker(): IEventBroker {
    return this.broker;
  }

  constructor(
    _canvas: HTMLCanvasElement,
    broker: IEventBroker,
    systemManager: SystemManager,
    clock: IClock,
    scheduler: IScheduler,
    runtime: RuntimeState,
    hitStop?: HitStopDirector
  ) {
    this.broker = broker;
    this.systemManager = systemManager;
    this.runtime = runtime;
    this.hitStop = hitStop ?? new HitStopDirector(runtime, broker);
    this.pauseHandler = new PauseHandler(broker, (paused) => {
      this.isPaused = paused;
    });
    this.loop = new GameLoop(
      (dt) => this.update(dt),
      (alpha) => this.render(alpha),
      clock,
      scheduler
    );
  }

  public async start(): Promise<void> {
    try {
      this.isPaused = true;
      this.broker.publish(GameEvent.GAME_BOOT_PROGRESS, {
        stage: "WORLD",
        stageProgress: 0,
        status: "Starting engine...",
        progress: 0,
        phase: 0
      });

      await this.systemManager.initAll((phase, systemName, progress) => {
        const readableName = systemName.replace(/System$/, '').replace(/([A-Z])/g, ' $1').trim();
        this.broker.publish(GameEvent.GAME_BOOT_PROGRESS, {
          stage: "WORLD",
          stageProgress: progress,
          status: `Loading ${readableName}...`,
          progress: progress * 0.9,
          phase: phase
        });
      });

      this.pauseHandler.init();
      this.initGestureHandlers();
      this.initDevHotkeys();

      this.broker.publish(GameEvent.GAME_BOOT_PROGRESS, {
        stage: "SHADERS",
        stageProgress: 0,
        status: "Warming up GPU pipeline...",
        progress: 0.94,
        phase: 3
      });
      await this.systemManager.warmUpAll();

      this.broker.publish(GameEvent.GAME_BOOT_PROGRESS, {
        stage: "READY",
        stageProgress: 1,
        status: "READY",
        progress: 1,
        phase: 4
      });

      this.loop.start();
    } catch (error) {
      console.error("Critical error during engine startup:", error);
      const detail = error instanceof Error ? error.message : String(error);
      const errMsg = "BOOT FAILED: " + detail;
      // 04 §5.4: the fatal screen keys off BOOT_FAILED (WP8); the legacy
      // status string below keeps today's loading overlay behaviour.
      this.broker.publish(GameEvent.BOOT_FAILED, {
        code: /webgl|context/i.test(detail) ? "WEBGL_UNAVAILABLE" : "UNKNOWN",
        detail
      });
      this.broker.publish(GameEvent.GAME_BOOT_PROGRESS, {
        status: errMsg,
        progress: 0,
        phase: 0
      });
    }
  }

  public stop(): void {
    this.loop.cleanup();
    this.pauseHandler.dispose();
    this.systemManager.disposeAll();
    for (let i = 0; i < this.unsubscribes.length; i++) {
      this.unsubscribes[i]();
    }
    this.unsubscribes.length = 0;
    this.hitStop.dispose();
  }

  public setPaused(paused: boolean): void {
    this.pauseHandler.setPaused(paused);
  }

  private initGestureHandlers(): void {
    this.unsubscribes.push(
      this.broker.subscribe(GameEvent.USER_GESTURE_REGISTERED, () => {
        this.gameStarted = true;
        this.runtime.gameStarted = true;
        this.broker.publish(GameEvent.GAME_STARTED, undefined);
        this.pauseHandler.resumeFromGesture();
      })
    );
  }

  /**
   * One fixed tick (05 §4.2). The director decays the freeze and ramps
   * slow-mo on REAL dt and fills runtime.clock; each system then receives the
   * dt of its time domain. `gameFinished` no longer stops the loop: it only
   * halts the sim domain (clock.halted), so real-time systems keep running.
   */
  private update(realDt: number): void {
    if (this.isPaused || !this.gameStarted) return;
    this.hitStop.tick(realDt);
    const c = this.runtime.clock;
    this.systemManager.updateAll(c.simDt, c.realDt, c.halted);
  }

  /** The frozen frame is exactly the contact tick: interpolation alpha forced to 1. */
  private render(alpha: number): void {
    this.systemManager.renderAll(this.runtime.clock.frozen ? 1 : alpha);
  }

  /** Dev builds: F4 holds a 0.25 s DEBUG freeze (05 §4.7) for impact-frame screenshots. */
  private initDevHotkeys(): void {
    if (!import.meta.env.DEV || typeof window === "undefined") return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.code === "F4" && !e.repeat) {
        e.preventDefault();
        this.hitStop.request(0.25, "DEBUG");
      }
    };
    window.addEventListener("keydown", onKey);
    this.unsubscribes.push(() => window.removeEventListener("keydown", onKey));
  }
}
