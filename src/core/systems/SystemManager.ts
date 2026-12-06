import {
  ISystem,
  isInitializable,
  isUpdateable,
  isRenderable,
  isDisposable,
  isWarmable
} from "../../contracts/ISystem";
import { IProfiler } from "../diagnostics/IProfiler";
import { InitPhase, SystemPhase } from "../../contracts/SystemPhase";
import { ISystemSortStrategy, DefaultSystemSortStrategy } from "./ISystemSortStrategy";
import type { TimeDomain } from "../engine/SimClock";

interface SystemRecord {
  system: ISystem;
  name: string;
  domain: TimeDomain;
  /** Slot order (SystemSlots); secondary key after the phase. */
  order: number;
  /** Registration sequence; final tie-breaker (keeps the legacy behaviour). */
  seq: number;
}

/**
 * Owns the ordered system list and drives init / update / render / dispose.
 *
 * Ordering: by `phase`, then by slot `order` (SystemSlots.ts), then by
 * registration sequence. Each system's `update` receives the dt of its time
 * domain: `simDt` for 'sim', `realDt` for 'real' (05 §4.2, 07 §4.1).
 */
export class SystemManager {
  private systems: ISystem[] = [];
  private records: SystemRecord[] = [];
  private recordOf: Map<ISystem, SystemRecord> = new Map();
  private systemNames: Map<ISystem, string> = new Map();
  private seq = 0;

  constructor(
    private profiler: IProfiler,
    private sortStrategy: ISystemSortStrategy = new DefaultSystemSortStrategy()
  ) {}

  /**
   * @param timeDomain overrides `system.timeDomain`. PreStep..Gameplay default
   *   to 'sim'; RenderSync/PostRender must declare one (dev builds throw).
   * @param order slot order from SystemSlots; omitted = after every slotted
   *   system of the same phase, in registration order (legacy behaviour).
   */
  public register(system: ISystem, name: string = system.constructor.name, timeDomain?: TimeDomain, order?: number): void {
    const declared = timeDomain ?? system.timeDomain;
    let domain: TimeDomain;
    if (declared) {
      domain = declared;
    } else if (system.phase >= SystemPhase.RenderSync) {
      if (import.meta.env.DEV) {
        throw new Error(
          `SystemManager: ${name} is in phase ${SystemPhase[system.phase]} and must declare a timeDomain ('sim' | 'real').`
        );
      }
      domain = "real";
    } else {
      domain = "sim";
    }
    const record: SystemRecord = {
      system,
      name,
      domain,
      order: order ?? Number.MAX_SAFE_INTEGER,
      seq: this.seq++
    };
    this.records.push(record);
    this.recordOf.set(system, record);
    this.systemNames.set(system, name);
    this.records.sort((a, b) => a.system.phase - b.system.phase || a.order - b.order || a.seq - b.seq);
    this.systems = this.records.map((r) => r.system);
  }

  /** Registered systems in execution order with their names and domains (debug overlays). */
  public describe(): ReadonlyArray<{ name: string; phase: string; domain: TimeDomain; order: number }> {
    return this.records.map((r) => ({
      name: r.name,
      phase: SystemPhase[r.system.phase],
      domain: r.domain,
      order: r.order
    }));
  }

  public async initAll(
    onProgress?: (phase: InitPhase, systemName: string, progress: number) => void
  ): Promise<void> {
    const sortedForInit = this.sortStrategy.sortByInitPhase(this.systems);

    const totalSystems = sortedForInit.length;
    let completedSystems = 0;

    for (const system of sortedForInit) {
      if (isInitializable(system)) {
        const phase = system.initPhase ?? InitPhase.Gameplay;
        const systemName = this.systemNames.get(system) || system.constructor.name;

        if (onProgress) {
          onProgress(phase, systemName, completedSystems / totalSystems);
        }

        await system.init();
        completedSystems++;

        if (onProgress) {
          onProgress(phase, systemName, completedSystems / totalSystems);
        }
      }
    }
  }

  private executeWithProfiling<T extends ISystem>(
    system: T,
    operation: (system: T) => void,
    phaseSuffix: string
  ): void {
    const isProfiling = this.profiler.isEnabled;
    const start = isProfiling ? performance.now() : 0;
    try {
      operation(system);
    } catch (err) {
      console.error(`System ${this.systemNames.get(system)} crashed during ${phaseSuffix}:`, err);
    }
    if (isProfiling) {
      this.profiler.recordSystem(
        this.systemNames.get(system)! + phaseSuffix,
        performance.now() - start
      );
    }
  }

  /**
   * @param simDt dt for 'sim' systems (0 during a freeze).
   * @param realDt dt for 'real' systems; defaults to simDt for legacy callers.
   * @param simHalted skip 'sim' systems entirely (legacy end-of-run halt).
   */
  public updateAll(simDt: number, realDt: number = simDt, simHalted = false): void {
    const isProfiling = this.profiler.isEnabled;
    if (isProfiling) {
      this.profiler.clearFrame();
      this.profiler.beginFrame();
    }

    for (let i = 0; i < this.records.length; i++) {
      const record = this.records[i];
      const system = record.system;

      if (isUpdateable(system)) {
        const real = record.domain === "real";
        if (simHalted && !real) continue;
        const dt = real ? realDt : simDt;
        if (isProfiling) {
          this.executeWithProfiling(system, (s) => s.update(dt), "");
        } else {
          try {
            system.update(dt);
          } catch (err) {
            console.error(`System ${record.name} crashed during :`, err);
          }
        }
      }
    }
  }

  public renderAll(alpha: number): void {
    const isProfiling = this.profiler.isEnabled;
    for (let i = 0; i < this.systems.length; i++) {
      const system = this.systems[i];
      if (isRenderable(system)) {
        this.executeWithProfiling(system, (s) => s.render(alpha), " (Render)");
      }
    }
    if (isProfiling) {
      this.profiler.endFrame();
    }
  }

  /**
   * Runs after every system has initialized and the world is populated:
   * the place for shader pre-compilation and GPU warm-up frames.
   */
  public async warmUpAll(): Promise<void> {
    for (const system of this.systems) {
      if (isWarmable(system)) {
        try {
          await system.warmUp();
        } catch (err) {
          console.warn(`System ${this.systemNames.get(system)} warm-up failed:`, err);
        }
      }
    }
  }

  public disposeAll(): void {
    for (const system of this.systems) {
      if (isDisposable(system)) {
        system.dispose();
      }
    }
  }

  /** The record for a registered system (undefined if not registered). */
  public domainOf(system: ISystem): TimeDomain | undefined {
    return this.recordOf.get(system)?.domain;
  }
}
