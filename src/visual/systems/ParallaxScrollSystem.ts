import {
  ARENA_CONFIG,
  CANONICAL_UNITS,
  POST_PROCESSING_PRESETS
} from "../../core/engine/ArenaConfig";
import { ISystem } from "../../contracts/ISystem";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { SystemPhase } from "../../contracts/SystemPhase";
import {
  WeaverAIComponent,
  HealthComponent,
  KinematicVelocityComponent
} from "../../core/ecs/Components";
import { SystemContext } from "../../core/engine/SystemContext";
import { GameEvent } from "../../core/events/GameEvents";
import * as BABYLON from "@babylonjs/core";

export class ParallaxScrollSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;

  private currentScrollOffset = 0.0;
  private prevScrollOffset = 0.0;
  private scrollSpeed: number = ARENA_CONFIG.SCROLL_SPEED.BASE;

  private cachedScrollables: BABYLON.AbstractMesh[] | null = null;
  private cameraLocked: { mesh: BABYLON.AbstractMesh; baseY: number }[] | null = null;
  private scrollingTextures: BABYLON.Texture[] = [];
  private hitStopTimer = 0.0;
  private _tracker = new SubscriptionTracker();

  constructor(private context: SystemContext) {}

  public init(): void {
    this._tracker.add(
      this.context.broker.subscribe(GameEvent.PLAYER_DAMAGED, () => {
        this.hitStopTimer = 0.08;
      })
    );
    this._tracker.add(
      this.context.broker.subscribe(GameEvent.WEAVER_DAMAGED, () => {
        this.hitStopTimer = 0.15;
      })
    );
    this._tracker.add(
      this.context.broker.subscribe(GameEvent.GAME_RESET, () => {
        this.hitStopTimer = 0.0;
        this.currentScrollOffset = 0.0;
        this.prevScrollOffset = 0.0;
        this.scrollSpeed = ARENA_CONFIG.SCROLL_SPEED.BASE;
        this.context.runtime.currentScrollSpeed = ARENA_CONFIG.SCROLL_SPEED.BASE;
        this.context.runtime.altitude = 0;
      })
    );
  }

  public update(dt: number): void {
    if (this.hitStopTimer > 0) {
      this.hitStopTimer -= dt;
    }

    const wAI = this.context.stores
      .get<WeaverAIComponent>("weaverAI")
      .get(this.context.refs.weaver);
    const wHealth = this.context.stores
      .get<HealthComponent>("health")
      .get(this.context.refs.weaver);
    const wVel = this.context.stores
      .get<KinematicVelocityComponent>("velocity")
      .get(this.context.refs.weaver);

    const targetScrollSpeed =
      (this.hitStopTimer > 0 || this.context.runtime.tetherDamagePauseTimer > 0)
        ? 0.0
        : this.getDesiredScrollSpeed(wAI, wHealth, wVel);

    this.scrollSpeed = BABYLON.Scalar.Lerp(this.scrollSpeed, targetScrollSpeed, 0.15);
    this.context.runtime.currentScrollSpeed = this.scrollSpeed;

    this.prevScrollOffset = this.currentScrollOffset;
    this.currentScrollOffset += this.scrollSpeed * dt;

    if (this.scrollSpeed > 0) {
      this.context.runtime.altitude += this.scrollSpeed * dt;
    }
  }

  private getDesiredScrollSpeed(
    wAI: WeaverAIComponent | undefined,
    wHealth: HealthComponent | undefined,
    wVel: KinematicVelocityComponent | undefined
  ): number {
    if (!wHealth || wHealth.current <= 0 || !wAI) {
      return 0.0;
    }

    const profile = this.context.runtime.activeProfile;

    if (wAI.state === "PATROLLING") {
      const isBerserk = wHealth.current < wHealth.max * 0.5;
      return isBerserk ? profile.scrollSpeed * 1.5 : profile.scrollSpeed;
    }

    void wVel;
    if (wAI.state === "STRIKING") {
      return 0.0;
    }

    if (wAI.state === "ASCENDING") {
      const isBerserk = wHealth.current < wHealth.max * 0.5;
      return isBerserk ? profile.scrollSpeed * 1.5 : profile.scrollSpeed;
    }

    return 0.0;
  }

  public render(alpha: number): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;

    const mapping = CANONICAL_UNITS.SCROLL_MAPPING;
    const totalRange = mapping.TOTAL_RANGE;
    const interpolatedOffset =
      this.prevScrollOffset + (this.currentScrollOffset - this.prevScrollOffset) * alpha;

    let wrappedOffset = interpolatedOffset % totalRange;
    if (wrappedOffset < 0) {
      wrappedOffset += totalRange;
    }

    const defaultCameraY = POST_PROCESSING_PRESETS.CAMERA.DEFAULT_POS.y;
    const cameraYOffset = scene.activeCamera ? scene.activeCamera.position.y - defaultCameraY : 0.0;

    if (!this.cameraLocked) {
      this.cameraLocked = [];
      for (const name of ["leftWall", "rightWall", "shaftBackdropWall"]) {
        const m = scene.getMeshByName(name);
        if (m) this.cameraLocked.push({ mesh: m, baseY: ARENA_CONFIG.VERTICAL.WALL_GEOMETRY_HEIGHT * 0.1 });
      }
      for (const m of scene.meshes) {
        if (m.metadata?.type === "camera_locked") {
          this.cameraLocked.push({ mesh: m, baseY: m.metadata.initialY });
        }
      }
      // Concrete on the walls and back wall slides with the shaft, so the
      // surfaces themselves read as moving rather than as a static backdrop.
      this.scrollingTextures = [];
      for (const name of ["wallMat", "shaftBackdropMat"]) {
        const mat = scene.getMaterialByName(name) as BABYLON.PBRMaterial | null;
        if (!mat) continue;
        for (const t of [mat.albedoTexture, mat.bumpTexture, mat.metallicTexture]) {
          if (t instanceof BABYLON.Texture) this.scrollingTextures.push(t);
        }
      }
    }
    for (let i = 0; i < this.cameraLocked.length; i++) {
      const c = this.cameraLocked[i];
      c.mesh.position.y = c.baseY + cameraYOffset;
    }
    const wallHeight = ARENA_CONFIG.VERTICAL.WALL_GEOMETRY_HEIGHT;
    for (let i = 0; i < this.scrollingTextures.length; i++) {
      const t = this.scrollingTextures[i];
      // Offset is in texture repeats: world units / height * repeats over that height.
      t.vOffset = (((interpolatedOffset - cameraYOffset) / wallHeight) * t.vScale) % 1;
    }

    if (!this.cachedScrollables) {
      this.cachedScrollables = scene.meshes.filter(
        (m) => typeof m.metadata?.type === "string" && m.metadata.type.startsWith("scrolling_")
      ) as BABYLON.AbstractMesh[];
    }

    for (let i = 0; i < this.cachedScrollables.length; i++) {
      const element = this.cachedScrollables[i];
      let y = element.metadata.initialY - wrappedOffset + cameraYOffset;
      while (y < mapping.BOTTOM_BOUNDARY) y += totalRange;
      while (y > mapping.TOP_BOUNDARY) y -= totalRange;
      element.position.y = y;
    }
  }

  public dispose(): void {
    this._tracker.clear();
    this.cachedScrollables = null;
    this.cameraLocked = null;
    this.scrollingTextures = [];
  }
}
