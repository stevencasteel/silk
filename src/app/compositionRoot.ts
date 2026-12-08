import { Engine } from "../core/engine/Engine";
import { EventBroker } from "../core/events/EventBroker";
import { SystemManager } from "../core/systems/SystemManager";
import { CommandBus } from "../core/commands/CommandBus";
import { EcsWorld } from "../core/ecs/EcsWorld";
import { ComponentStore } from "../core/ecs/ComponentStore";
import { EntityRefs } from "../core/ecs/EntityRefs";
import { StoreContainer } from "../core/ecs/StoreContainer";
import { SystemContext } from "../core/engine/SystemContext";
import { RuntimeState } from "../core/engine/RuntimeState";
import { HitStopDirector } from "../core/engine/HitStopDirector";
import { FlashLimiter } from "../core/engine/FlashLimiter";
import { ServiceRegistry, createDefaultServices } from "../core/engine/ServiceRegistry";
import { resolveSlot, type InstallContext, type Installer, type SystemEntry } from "./install/SystemSlots";
import { install as installCore } from "./install/installCore";
import { install as installWorldArt } from "./install/installWorldArt";
import { install as installPlayer } from "./install/installPlayer";
import { install as installWeaver } from "./install/installWeaver";
import { install as installPacing } from "./install/installPacing";
import { install as installActorArt } from "./install/installActorArt";
import { install as installFeel } from "./install/installFeel";
import { install as installAudio } from "./install/installAudio";
import { install as installUi } from "./install/installUi";
import { installDevTools } from "./devTools";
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
  SpikeBugComponent,
  AttackStateComponent
} from "../core/ecs/Components";
import { RenderSystem } from "../visual/scene/RenderSystem";
import { VisualRegistry } from "../visual/scene/VisualRegistry";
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
    const attackStates = new ComponentStore<AttackStateComponent>();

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
    registerStore("attackState", attackStates);

    const visualRegistry = new VisualRegistry();

    // Time spine and services (07 §4.1 / §4.2). Owners replace stubs from
    // their installers with `context.services.provide(key, impl)`.
    const hitStop = new HitStopDirector(runtime, broker);
    const flash = new FlashLimiter(runtime);
    const services = new ServiceRegistry(createDefaultServices(runtime, hitStop, flash));

    const context = new SystemContext(
      world,
      broker,
      commands,
      refs,
      visualRegistry,
      storeContainer,
      runtime,
      services
    );

    // RenderSystem first: its constructor creates the Babylon engine and scene.
    const renderSystem = new RenderSystem(canvas, visualRegistry, broker);
    renderSystem.setFlashLimiter(() => services.flash);
    const installCtx: InstallContext = { context, canvas, renderSystem };

    // Installer order (07 §4.10). Execution order comes from SystemSlots,
    // not from this list; it only fixes construction order.
    const installers: Installer[] = [
      installCore,
      installWorldArt,
      installPlayer,
      installWeaver,
      installPacing,
      installActorArt,
      installFeel,
      installAudio,
      installUi
    ];
    const entries: SystemEntry[] = [];
    for (const install of installers) {
      for (const entry of install(installCtx)) entries.push(entry);
    }
    // Names are passed explicitly because production builds minify class names.
    for (const entry of entries) {
      const { order, domain } = resolveSlot(entry);
      systemManager.register(entry.system, entry.name, domain, order);
    }

    const clock = new PerformanceClock();
    const scheduler = new RafScheduler();

    const engine = new Engine(canvas, broker, systemManager, clock, scheduler, runtime, hitStop);

    if (import.meta.env.DEV) {
      installDevTools({ runtime, hitStop, services, broker, systemManager, engine });
      // Dev console access to stores and refs (never read by game code).
      Object.assign(window, { __silkCtx: context });
    }

    return engine;
  }
}
