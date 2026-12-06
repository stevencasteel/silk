import { Engine } from "../core/engine/Engine";
import { ISystem } from "../contracts/ISystem";
import { EventBroker } from "../core/events/EventBroker";
import { SystemManager } from "../core/systems/SystemManager";
import { CommandBus } from "../core/commands/CommandBus";
import { EcsWorld } from "../core/ecs/EcsWorld";
import { ComponentStore } from "../core/ecs/ComponentStore";
import { EntityRefs } from "../core/ecs/EntityRefs";
import { StoreContainer } from "../core/ecs/StoreContainer";
import { SystemContext } from "../core/engine/SystemContext";
import { RuntimeState } from "../core/engine/RuntimeState";
import {
  HitStopComponent,
  CollisionResponseComponent,
  ActorCosmeticComponent,
  TransformComponent,
  KinematicVelocityComponent,
  KinematicTargetComponent,
  TetherComponent,
  HealthComponent,
  InputIntentComponent,
  WeaverAIComponent,
  TagComponent,
  TraversalStateComponent,
  InvulnerabilityComponent,
  WeaverTraversalComponent,
  WallBugComponent,
  StickySurfaceComponent,
  ProjectileComponent,
  WeaverSweepComponent,
  CollisionStateComponent,
  TetherStrainComponent,
  HitboxComponent,
  HurtboxComponent,
  ParticleRequestComponent,
  BoundaryConstraintComponent,
  HealthBugComponent,
  SpikeBugComponent
} from "../core/ecs/Components";
import { RenderSystem } from "../visual/scene/RenderSystem";
import { KinematicIntegrationSystem } from "../physics/systems/KinematicIntegrationSystem";
import { CollisionResolutionSystem } from "../physics/systems/CollisionResolutionSystem";
import { EnvironmentClampingSystem } from "../physics/systems/EnvironmentClampingSystem";
import { VisualRegistry } from "../visual/scene/VisualRegistry";
import { CameraSystem } from "../visual/cameras/CameraSystem";
import { LightingSystem } from "../visual/lighting/LightingSystem";
import { HudSyncSystem } from "../ui/hud/HudSyncSystem";
import { ProfilePersistenceSystem } from "../core/systems/ProfilePersistenceSystem";
import { EntitySpawnerSystem } from "../gameplay/EntitySpawnerSystem";
import { PlayerInputSystem } from "../gameplay/player/PlayerInputSystem";
import { WeaverBrainSystem } from "../gameplay/weaver/WeaverBrainSystem";
import { WeaverPatrollingState } from "../gameplay/weaver/states/WeaverPatrollingState";
import { WeaverStrikingState } from "../gameplay/weaver/states/WeaverStrikingState";
import { WeaverAscendingState } from "../gameplay/weaver/states/WeaverAscendingState";
import { WeaverDefeatedState } from "../gameplay/weaver/states/WeaverDefeatedState";
import { WeaverShockwaveState } from "../gameplay/weaver/states/WeaverShockwaveState";
import { WeaverTraversalSystem } from "../gameplay/weaver/WeaverTraversalSystem";
import { WeaverActionSystem } from "../gameplay/weaver/WeaverActionSystem";
import { TetherVisualizerSystem } from "../gameplay/juice/TetherVisualizerSystem";
import { PlayerKinematicsSystem } from "../gameplay/player/PlayerKinematicsSystem";
import { PlayerAirborneState } from "../gameplay/player/states/PlayerAirborneState";
import { PlayerWallStickingState } from "../gameplay/player/states/PlayerWallStickingState";
import { PlayerLaunchingState } from "../gameplay/player/states/PlayerLaunchingState";
import { TetherReelingSystem } from "../gameplay/player/TetherReelingSystem";
import { PlayerAnimationSystem } from "../gameplay/player/PlayerAnimationSystem";
import { VerticalBoundarySystem } from "../gameplay/player/VerticalBoundarySystem";
import { WallBugSystem } from "../gameplay/player/WallBugSystem";
import { HealthBugSystem } from "../gameplay/player/HealthBugSystem";
import { SpikeBugSystem } from "../gameplay/player/SpikeBugSystem";
import { TutorialSystem } from "../gameplay/player/TutorialSystem";
import { TetherStrainSystem } from "../gameplay/player/TetherStrainSystem";
import { KinematicCommitSystem } from "../physics/systems/KinematicCommitSystem";
import { ParallaxScrollSystem } from "../visual/systems/ParallaxScrollSystem";
import { EntityInterpolationSystem } from "../visual/systems/EntityInterpolationSystem";
import { VisualStateDressingSystem } from "../visual/systems/VisualStateDressingSystem";
import { LegJointAnimationSystem } from "../visual/systems/LegJointAnimationSystem";
import { TransformHistorySystem } from "../visual/systems/TransformHistorySystem";
import { CombatSystem } from "../gameplay/combat/CombatSystem";
import { HealthSystem } from "../gameplay/combat/HealthSystem";
import { GameDirectorSystem } from "../gameplay/combat/GameDirectorSystem";
import { ProjectileSystem } from "../gameplay/combat/ProjectileSystem";
import { JuiceSystem } from "../gameplay/juice/JuiceSystem";
import { WeaverShatterSystem } from "../gameplay/juice/WeaverShatterSystem";
import { WebShatterSystem } from "../gameplay/juice/WebShatterSystem";
import { HapticFeedbackSystem } from "../gameplay/juice/HapticFeedbackSystem";
import { AudioSystem } from "../gameplay/juice/AudioSystem";
import { Profiler } from "../core/diagnostics/Profiler";
import { PerformanceClock } from "../core/clock/PerformanceClock";
import { RafScheduler } from "../core/loop/RafScheduler";

export class CompositionRoot {
  public buildEngine(canvas: HTMLCanvasElement): Engine {
    const broker = new EventBroker();
    const commands = new CommandBus();
    const profiler = new Profiler();
    const systemManager = new SystemManager(profiler);
    const runtime = new RuntimeState();

    const world = new EcsWorld();
    const transforms = new ComponentStore<TransformComponent>();
    const velocities = new ComponentStore<KinematicVelocityComponent>();
    const targets = new ComponentStore<KinematicTargetComponent>();
    const tethers = new ComponentStore<TetherComponent>();
    const healths = new ComponentStore<HealthComponent>();
    const inputs = new ComponentStore<InputIntentComponent>();
    const weaverAIs = new ComponentStore<WeaverAIComponent>();
    const traversal = new ComponentStore<TraversalStateComponent>();
    const iframes = new ComponentStore<InvulnerabilityComponent>();
    const weaverTraversal = new ComponentStore<WeaverTraversalComponent>();
    const wallBugs = new ComponentStore<WallBugComponent>();
    const stickySurfaces = new ComponentStore<StickySurfaceComponent>();
    const projectiles = new ComponentStore<ProjectileComponent>();
    const weaverSweep = new ComponentStore<WeaverSweepComponent>();
    const collisionStates = new ComponentStore<CollisionStateComponent>();
    const tetherStrains = new ComponentStore<TetherStrainComponent>();
    const hitboxes = new ComponentStore<HitboxComponent>();
    const hurtboxes = new ComponentStore<HurtboxComponent>();
    const particleRequests = new ComponentStore<ParticleRequestComponent>();
    const boundaryConstraints = new ComponentStore<BoundaryConstraintComponent>();
    const healthBugs = new ComponentStore<HealthBugComponent>();
    const spikeBugs = new ComponentStore<SpikeBugComponent>();
    const hitStops = new ComponentStore<HitStopComponent>();

    const tags = new ComponentStore<TagComponent>();
    const refs = new EntityRefs(tags);

    const collisionResponses = new ComponentStore<CollisionResponseComponent>();
    const cosmetics = new ComponentStore<ActorCosmeticComponent>();

    const storeContainer = new StoreContainer();

    const registerStore = <T>(key: string, store: ComponentStore<T>) => {
      world.registerStore(store);
      storeContainer.register(key, store);
    };

    registerStore("collisionResponse", collisionResponses);
    registerStore("cosmetic", cosmetics);
    registerStore("transform", transforms);
    registerStore("velocity", velocities);
    registerStore("target", targets);
    registerStore("tether", tethers);
    registerStore("health", healths);
    registerStore("input", inputs);
    registerStore("weaverAI", weaverAIs);
    registerStore("traversal", traversal);
    registerStore("iframe", iframes);
    registerStore("weaverTraversal", weaverTraversal);
    registerStore("wallBug", wallBugs);
    registerStore("stickySurface", stickySurfaces);
    registerStore("projectile", projectiles);
    registerStore("weaverSweep", weaverSweep);
    registerStore("collisionState", collisionStates);
    registerStore("tetherStrain", tetherStrains);
    registerStore("hitbox", hitboxes);
    registerStore("hurtbox", hurtboxes);
    registerStore("tag", tags);
    registerStore("particleRequest", particleRequests);
    registerStore("boundaryConstraint", boundaryConstraints);
    registerStore("healthBug", healthBugs);
    registerStore("spikeBug", spikeBugs);
    registerStore("hitStop", hitStops);

    const visualRegistry = new VisualRegistry();

    const context = new SystemContext(
      world,
      broker,
      commands,
      refs,
      visualRegistry,
      storeContainer,
      runtime
    );

    const renderSystem = new RenderSystem(canvas, visualRegistry, broker);
    const cameraSystem = new CameraSystem(context);
    const lightingSystem = new LightingSystem(context);
    const tetherVisualizer = new TetherVisualizerSystem(context);
    const juiceSystem = new JuiceSystem(context);
    const shatterSystem = new WeaverShatterSystem(context);
    const webShatterSystem = new WebShatterSystem(context);
    const hapticSystem = new HapticFeedbackSystem(context);
    const audioSystem = new AudioSystem(context);

    const physicsSystem = new KinematicCommitSystem(context);
    const kinematicIntegrationSystem = new KinematicIntegrationSystem(context);
    const environmentClampingSystem = new EnvironmentClampingSystem(context);
    const collisionResolutionSystem = new CollisionResolutionSystem(context);

    const playerKinematics = new PlayerKinematicsSystem(context);
    playerKinematics.registerState(new PlayerAirborneState());
    playerKinematics.registerState(new PlayerWallStickingState());
    playerKinematics.registerState(new PlayerLaunchingState());
    const tetherReeling = new TetherReelingSystem(context);
    const playerAnimation = new PlayerAnimationSystem(context);
    const environmentCollision = new VerticalBoundarySystem(context);
    const strainCollision = new TetherStrainSystem(context);
    const wallBugSystem = new WallBugSystem(context);
    const healthBugSystem = new HealthBugSystem(context);
    const spikeBugSystem = new SpikeBugSystem(context);
    const tutorialSystem = new TutorialSystem(context);

    const parallaxScroll = new ParallaxScrollSystem(context);
    const interpolationSystem = new EntityInterpolationSystem(context);
    const transformHistory = new TransformHistorySystem(context);

    const dressingSystem = new VisualStateDressingSystem(context);
    const legAnimationSystem = new LegJointAnimationSystem(context);
    const inputSystem = new PlayerInputSystem(context);
    const spawner = new EntitySpawnerSystem(context);

    const weaverBrain = new WeaverBrainSystem(context);
    weaverBrain.registerState(new WeaverPatrollingState());
    weaverBrain.registerState(new WeaverStrikingState());
    weaverBrain.registerState(new WeaverAscendingState());
    weaverBrain.registerState(new WeaverDefeatedState());
    weaverBrain.registerState(new WeaverShockwaveState());
    const weaverActionSystem = new WeaverActionSystem(context);
    const weaverTraversalSystem = new WeaverTraversalSystem(context);

    const combatSystem = new CombatSystem(context);
    const healthSystem = new HealthSystem(context);
    const projectileSystem = new ProjectileSystem(context);
    const gameDirector = new GameDirectorSystem(context, spawner);

    const hudSystem = new HudSyncSystem(context);
    const persistenceSystem = new ProfilePersistenceSystem(context);


    // Registration order is the tie-breaker inside a phase, so it matters:
    // within RenderSync, EntityInterpolation must run before anything that reads
    // interpolated node positions (camera, lighting, tether, dressing).
    // Names are passed explicitly because production builds minify class names.
    const ordered: [string, ISystem][] = [
      ["EntitySpawnerSystem", spawner],
      ["RenderSystem", renderSystem],
      ["TransformHistorySystem", transformHistory],
      ["KinematicCommitSystem", physicsSystem],
      ["KinematicIntegrationSystem", kinematicIntegrationSystem],
      ["EnvironmentClampingSystem", environmentClampingSystem],
      ["CollisionResolutionSystem", collisionResolutionSystem],
      ["PlayerInputSystem", inputSystem],
      ["WeaverBrainSystem", weaverBrain],
      ["WeaverActionSystem", weaverActionSystem],
      ["PlayerKinematicsSystem", playerKinematics],
      ["TetherReelingSystem", tetherReeling],
      ["PlayerAnimationSystem", playerAnimation],
      ["WeaverTraversalSystem", weaverTraversalSystem],
      ["VerticalBoundarySystem", environmentCollision],
      ["TetherStrainSystem", strainCollision],
      ["WallBugSystem", wallBugSystem],
      ["HealthBugSystem", healthBugSystem],
      ["SpikeBugSystem", spikeBugSystem],
      ["TutorialSystem", tutorialSystem],
      ["ParallaxScrollSystem", parallaxScroll],
      ["EntityInterpolationSystem", interpolationSystem],
      ["VisualStateDressingSystem", dressingSystem],
      ["LegJointAnimationSystem", legAnimationSystem],
      ["TetherVisualizerSystem", tetherVisualizer],
      ["CameraSystem", cameraSystem],
      ["CombatSystem", combatSystem],
      ["HealthSystem", healthSystem],
      ["ProjectileSystem", projectileSystem],
      ["JuiceSystem", juiceSystem],
      ["WeaverShatterSystem", shatterSystem],
      ["WebShatterSystem", webShatterSystem],
      ["HapticFeedbackSystem", hapticSystem],
      ["AudioSystem", audioSystem],
      ["GameDirectorSystem", gameDirector],
      ["LightingSystem", lightingSystem],
      ["HudSyncSystem", hudSystem],
      ["ProfilePersistenceSystem", persistenceSystem],
    ];
    for (const [name, system] of ordered) {
      systemManager.register(system, name);
    }

    const clock = new PerformanceClock();
    const scheduler = new RafScheduler();

    return new Engine(canvas, broker, systemManager, clock, scheduler, runtime);
  }
}
