import type {
  AttackGateAnswer,
  DomTextureId,
  GlyphUv,
  IAttackGate,
  IFxLight,
  IGlyphAtlas,
  IHudAnchors,
  ILaneMap,
  IPostFx,
  IShake,
  ITextureLibrary,
  ServiceKey,
  ServiceMap,
  TextureHandle
} from "../../contracts/IServices";
import type { RuntimeState } from "./RuntimeState";

/**
 * Service locator for cross-domain capabilities (07 §4.2).
 *
 * WP0 fills every key with a working stub (`createDefaultServices`). An owning
 * WP replaces its key from its installer with `services.provide(key, impl)`
 * during construction, i.e. before `initAll`. Consumers read the property on
 * use (`ctx.services.flash.request(...)`); never cache the implementation
 * across frames before init has run.
 */
export class ServiceRegistry {
  private readonly impls: ServiceMap;
  private readonly provided = new Set<ServiceKey>();

  constructor(defaults: ServiceMap) {
    this.impls = { ...defaults };
  }

  public provide<K extends ServiceKey>(key: K, impl: ServiceMap[K]): void {
    if (import.meta.env.DEV && this.provided.has(key)) {
      console.warn(`[ServiceRegistry] "${key}" provided twice; the last one wins.`);
    }
    this.impls[key] = impl;
    this.provided.add(key);
  }

  public get<K extends ServiceKey>(key: K): ServiceMap[K] {
    return this.impls[key];
  }

  /** True once `provide()` was called for this key (i.e. the WP0 default was replaced). */
  public isProvided(key: ServiceKey): boolean {
    return this.provided.has(key);
  }

  public get hitStop(): ServiceMap["hitStop"] {
    return this.impls.hitStop;
  }
  public get flash(): ServiceMap["flash"] {
    return this.impls.flash;
  }
  public get shake(): ServiceMap["shake"] {
    return this.impls.shake;
  }
  public get postFx(): ServiceMap["postFx"] {
    return this.impls.postFx;
  }
  public get fxLight(): ServiceMap["fxLight"] {
    return this.impls.fxLight;
  }
  public get textures(): ServiceMap["textures"] {
    return this.impls.textures;
  }
  public get glyphAtlas(): ServiceMap["glyphAtlas"] {
    return this.impls.glyphAtlas;
  }
  public get attackGate(): ServiceMap["attackGate"] {
    return this.impls.attackGate;
  }
  public get lanes(): ServiceMap["lanes"] {
    return this.impls.lanes;
  }
  public get hudAnchors(): ServiceMap["hudAnchors"] {
    return this.impls.hudAnchors;
  }
}

// ---------------------------------------------------------------------------
// WP0 stubs (behave exactly like today's game: no new effects)
// ---------------------------------------------------------------------------

export class NoopShake implements IShake {
  addVoice(): void {}
  setFloor(): void {}
  clearFloor(): void {}
  fovPunch(): void {}
  rollKick(): void {}
}

export class NoopPostFx implements IPostFx {
  pulseVignette(): void {}
  desaturate(): void {}
  chromatic(): void {}
  exposureKick(): void {}
  impactFrame(): void {}
  setLowHp(): void {}
}

export class NoopFxLight implements IFxLight {
  flash(): void {}
}

/** No textures at all: every consumer keeps its procedural / current look. */
export class NullTextureLibrary implements ITextureLibrary {
  public readonly manifestLoaded: Promise<void> = Promise.resolve();
  get(): Promise<TextureHandle | null> {
    return Promise.resolve(null);
  }
  domUrl(id: DomTextureId, width: number): string | null {
    void id;
    void width;
    return null;
  }
  bytesTotal(): number {
    return 0;
  }
  bytesLoaded(): number {
    return 0;
  }
}

export class NullGlyphAtlas implements IGlyphAtlas {
  texture(): unknown | null {
    return null;
  }
  uv(_name: string, out: GlyphUv): void {
    out.u0 = 0;
    out.v0 = 0;
    out.u1 = 1;
    out.v1 = 1;
  }
}

export class AlwaysGoAttackGate implements IAttackGate {
  canStartAttack(_kind: string, _cost: number, out: AttackGateAnswer): AttackGateAnswer {
    out.verdict = "GO";
    out.wait = 0;
    return out;
  }
}

export class FreeLaneMap implements ILaneMap {
  isFree(): boolean {
    return true;
  }
  reserve(): void {}
  release(): void {}
}

/** Today's heal-orb target: (-12.5, camY + 11.5) (TD16). */
export class LegacyHudAnchors implements IHudAnchors {
  constructor(private readonly runtime: RuntimeState) {}
  worldPoint(anchor: "hp-next", out: { x: number; y: number }): boolean {
    void anchor;
    out.x = -12.5;
    out.y = this.runtime.cameraReadout.y + 11.5;
    return true;
  }
}

/**
 * Default map with every WP0 stub. `hitStop` and `flash` are real and are
 * passed in by the composition root.
 */
export function createDefaultServices(
  runtime: RuntimeState,
  hitStop: ServiceMap["hitStop"],
  flash: ServiceMap["flash"]
): ServiceMap {
  return {
    hitStop,
    flash,
    shake: new NoopShake(),
    postFx: new NoopPostFx(),
    fxLight: new NoopFxLight(),
    textures: new NullTextureLibrary(),
    glyphAtlas: new NullGlyphAtlas(),
    attackGate: new AlwaysGoAttackGate(),
    lanes: new FreeLaneMap(),
    hudAnchors: new LegacyHudAnchors(runtime)
  };
}
