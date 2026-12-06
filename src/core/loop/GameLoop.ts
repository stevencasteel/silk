import { IClock } from "../clock/IClock";
import { IScheduler } from "./IScheduler";

export class GameLoop {
  private isRunning: boolean = false;
  /** True between start() and stop(): visibility changes only pause/resume within that window. */
  private wanted: boolean = false;
  private lastTime: number = 0;
  private accumulator: number = 0;
  private readonly fixedStep: number = 1 / 60;

  private onUpdate: (dt: number) => void;
  private onRender: (interpolationAlpha: number) => void;
  private clock: IClock;
  private scheduler: IScheduler;

  constructor(
    onUpdate: (dt: number) => void,
    onRender: (interpolationAlpha: number) => void,
    clock: IClock,
    scheduler: IScheduler
  ) {
    this.onUpdate = onUpdate;
    this.onRender = onRender;
    this.clock = clock;
    this.scheduler = scheduler;

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.handleVisibilityChange);
    }
  }

  public start(): void {
    this.wanted = true;
    this.resume();
  }

  private resume(): void {
    if (this.isRunning || !this.wanted) return;
    this.isRunning = true;
    this.lastTime = this.clock.now();
    this.accumulator = 0;
    this.scheduler.start((t) => this.tick(t));
  }

  public stop(): void {
    this.wanted = false;
    this.pause();
  }

  private pause(): void {
    this.isRunning = false;
    this.scheduler.stop();
  }

  private tick(now: number): void {
    if (!this.isRunning) return;

    let dt = (now - this.lastTime) / 1000;
    this.lastTime = now;

    if (dt > 0.1) {
      dt = 0.1;
    }

    this.accumulator += dt;

    while (this.accumulator >= this.fixedStep) {
      this.onUpdate(this.fixedStep);
      this.accumulator -= this.fixedStep;
    }

    const alpha = this.accumulator / this.fixedStep;
    this.onRender(alpha);
  }

  private handleVisibilityChange = (): void => {
    // Never start the loop here: a tab becoming visible mid-boot used to
    // start rendering before the camera and scene existed.
    if (document.hidden) {
      this.pause();
    } else {
      this.resume();
    }
  };

  public cleanup(): void {
    this.stop();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    }
  }
}
