/**
 * Spawns (and respawns on reset) the two actors: the Weaver and the player.
 * Hazards are spawned by the PacingDirector through the bug systems.
 * Owner: WP3. The materialize presentation on (re)spawn is WP4's (it reacts
 * to GAME_RESET / ENCOUNTER_BEAT INTRO_START); no particles are requested here.
 */
import { ISystem } from "../contracts/ISystem";
import { SystemPhase, InitPhase } from "../contracts/SystemPhase";
import { EntityId } from "../core/ecs/Entity";
import { SystemContext } from "../core/engine/SystemContext";
import { ARENA_CONFIG } from "../core/engine/ArenaConfig";
import { EntityAssembler } from "./EntityAssembler";
import * as BABYLON from "@babylonjs/core";

export class EntitySpawnerSystem implements ISystem {
  readonly phase = SystemPhase.Intents;
  readonly initPhase = InitPhase.World;
  private sharedPlayerShape: BABYLON.PhysicsShapeCapsule | null = null;

  constructor(private context: SystemContext) {}

  public async init(): Promise<void> {
    const scene = this.context.visualQuery.getScene();
    if (scene && scene.isPhysicsEnabled()) {
      const cylHalfHeight = (ARENA_CONFIG.ENTITY.PLAYER_HEIGHT - 2 * ARENA_CONFIG.ENTITY.PLAYER_RADIUS) / 2;
      this.sharedPlayerShape = new BABYLON.PhysicsShapeCapsule(
        new BABYLON.Vector3(0, -cylHalfHeight, 0),
        new BABYLON.Vector3(0, cylHalfHeight, 0),
        ARENA_CONFIG.ENTITY.PLAYER_RADIUS,
        scene
      );
    }

    // Boot progress for this system is reported by Engine.initAll (monotonic, no dev-speak).
    await this.spawnWeaver();
    await this.spawnPlayer();
  }

  public async spawnWeaver(existingId?: EntityId): Promise<EntityId> {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return -1;
    const weaverId = existingId ?? this.context.world.create();
    this.context.world.clearEntityComponents(weaverId);
    await EntityAssembler.assembleWeaver(this.context, weaverId, scene);
    this.context.refs.weaver = weaverId;
    return weaverId;
  }

  public async spawnPlayer(existingId?: EntityId): Promise<EntityId> {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return -1;
    const playerId = existingId ?? this.context.world.create();
    this.context.world.clearEntityComponents(playerId);
    await EntityAssembler.assemblePlayer(this.context, playerId, scene, this.sharedPlayerShape);
    this.context.refs.player = playerId;
    return playerId;
  }

  public dispose(): void {
    if (this.sharedPlayerShape) this.sharedPlayerShape.dispose();
  }
}
