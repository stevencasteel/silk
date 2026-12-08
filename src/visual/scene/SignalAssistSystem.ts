import * as BABYLON from "@babylonjs/core";
import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase, InitPhase } from "../../contracts/SystemPhase";
import { SignalRole } from "../../contracts/GameplayTypes";
import type { SystemContext } from "../../core/engine/SystemContext";
import { GameEvent } from "../../core/events/GameEvents";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { SIGNAL_ASSIST } from "../../core/config/world";
import { palLinear, type SignalAssistMode } from "../../core/engine/Palette";
import { readMeshMeta } from "../meshMeta";
import type { ShaftRegistry } from "./ShaftRegistry";

/**
 * Signal Assist (02 §4.7, one setting): ON adds a VOID outline to every
 * DANGER and CAUTION shape (`metadata.signal`), scales environment albedo by
 * 0.7 and sodium pool alpha by 0.5; TRITAN also swaps HEAL → HEAL_TRITAN
 * (Palette.setSignalAssist, applied by SettingsSync). Hatch/edge widths are
 * read by the telegraph owner from SIGNAL_ASSIST.
 *
 * New meshes are picked up as they are added (checked once, a frame later,
 * after their factory has written `metadata.signal`). Real-time domain.
 */
export class SignalAssistSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly timeDomain = "real" as const;
  readonly initPhase = InitPhase.UI;

  private readonly tracker = new SubscriptionTracker();
  private mode: SignalAssistMode = "OFF";
  private readonly pending: BABYLON.AbstractMesh[] = [];
  private readonly outlined = new Set<BABYLON.AbstractMesh>();
  private readonly outline = new BABYLON.Color3();
  private observer: BABYLON.Nullable<BABYLON.Observer<BABYLON.AbstractMesh>> = null;

  constructor(
    private readonly context: SystemContext,
    private readonly registry: ShaftRegistry
  ) {}

  public init(): void {
    palLinear("VOID", this.outline);
    const scene = this.context.visualQuery.getScene();
    if (scene) {
      this.observer = scene.onNewMeshAddedObservable.add((m) => this.pending.push(m));
    }
    this.tracker.add(
      this.context.broker.subscribe(GameEvent.SETTINGS_CHANGED, ({ settings }) => this.setMode(settings.signalAssist))
    );
    this.setMode(this.context.runtime.settings.signalAssist);
  }

  private wants(mesh: BABYLON.AbstractMesh): boolean {
    const role = readMeshMeta(mesh)?.signal;
    return role === SignalRole.DANGER || role === SignalRole.CAUTION;
  }

  private apply(mesh: BABYLON.AbstractMesh, on: boolean): void {
    if (mesh.isDisposed() || mesh instanceof BABYLON.InstancedMesh) return;
    if (on && this.wants(mesh)) {
      mesh.renderOutline = true;
      mesh.outlineColor = this.outline;
      mesh.outlineWidth = SIGNAL_ASSIST.OUTLINE_WIDTH;
      this.outlined.add(mesh);
    } else if (this.outlined.has(mesh)) {
      mesh.renderOutline = false;
      this.outlined.delete(mesh);
    }
  }

  private setMode(mode: SignalAssistMode): void {
    this.mode = mode;
    const on = mode !== "OFF";
    this.registry.envScale = on ? SIGNAL_ASSIST.ENV_ALBEDO_SCALE : 1;
    this.registry.poolAlphaScale = on ? SIGNAL_ASSIST.POOL_ALPHA_SCALE : 1;
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;
    for (const m of scene.meshes) this.apply(m, on);
  }

  public render(): void {
    if (this.pending.length === 0) return;
    const on = this.mode !== "OFF";
    for (let i = 0; i < this.pending.length; i++) this.apply(this.pending[i], on);
    this.pending.length = 0;
  }

  public dispose(): void {
    this.tracker.clear();
    const scene = this.context.visualQuery.getScene();
    if (scene && this.observer) scene.onNewMeshAddedObservable.remove(this.observer);
    this.outlined.clear();
  }
}
