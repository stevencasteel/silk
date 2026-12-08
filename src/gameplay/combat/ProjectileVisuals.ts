/**
 * Weaver shot looks (02 §3.5, §7.4; owner WP2).
 *
 * | Look        | Shape                                         | Material                                            |
 * |-------------|-----------------------------------------------|-----------------------------------------------------|
 * | CHARGE      | ball growing at the spinneret                 | CAUTION shell with a CAUTION_INK hatch (unrevealed) |
 * | GAUZE       | round matte ball, wobble 1 ± 0.06 at 1.5 Hz   | SPOILED_SILK, roughness 0.65, alpha 0.85, T11 mask  |
 * | THORN       | 6-barb star, 8% larger, spins 1 rev/s         | CLIMBER_SHELL soot shell over a DANGER core (2.5,   |
 * |             | core breathes ±10% at 1.5 Hz                  | glow), DANGER_EDGE barb tips                        |
 * | TRAPPED     | gauze swollen around the cocoon               | SPOILED_FRESH → SPOILED_SILK → ASH as it frays      |
 *
 * Every colour comes from the palette (T8). The gauze mask (T11) is loaded
 * through `services.textures` and is optional (T12): with no file the gauze
 * keeps the plain token colour. All meshes are built once; slots toggle
 * children, so firing allocates nothing.
 *
 * Deviation from the letter of 02 §3.5 (readability first): the barbs lie in
 * the play plane and the star spins about the view axis, so the six-point
 * silhouette is always visible from the camera.
 */
import * as BABYLON from "@babylonjs/core";
import { palLinear, palLinearScaled, palCss, SIGNAL_EMISSIVE } from "../../core/engine/Palette";
import { WEAVER_SHOTS } from "../../core/config/weaverAttacks";
import { FAUNA_MATERIALS } from "../../core/config/fauna";
import { markGlow, markSignal, SignalRole } from "../../visual/meshMeta";
import { bindTintedAlbedo } from "../../visual/textures/bindTintedAlbedo";
import type { ServiceRegistry } from "../../core/engine/ServiceRegistry";

export type ShotLook = "HIDDEN" | "CHARGE" | "GAUZE" | "THORN" | "TRAPPED" | "STUCK_GAUZE" | "STUCK_THORN";

export interface ShotSlotVisual {
  /** Registered with the visual registry; EntityInterpolation drives its transform. */
  root: BABYLON.Mesh;
  /** Spins the thorn star about the view axis. */
  spinner: BABYLON.TransformNode;
  gauze: BABYLON.Mesh;
  thornShell: BABYLON.Mesh;
  thornCore: BABYLON.Mesh;
  barbs: BABYLON.Mesh;
  charge: BABYLON.Mesh;
  look: ShotLook;
  phase: number;
}

const TAU = Math.PI * 2;

export class ProjectileVisuals {
  private gauzeMat: BABYLON.PBRMaterial;
  private trappedMat: BABYLON.PBRMaterial;
  private shellMat: BABYLON.PBRMaterial;
  private coreMat: BABYLON.PBRMaterial;
  private coreDimMat: BABYLON.PBRMaterial;
  private barbMat: BABYLON.PBRMaterial;
  private chargeMat: BABYLON.PBRMaterial;
  private hatch: BABYLON.DynamicTexture;

  private gauzeTpl: BABYLON.Mesh;
  private shellTpl: BABYLON.Mesh;
  private coreTpl: BABYLON.Mesh;
  private barbTpl: BABYLON.Mesh;
  private chargeTpl: BABYLON.Mesh;

  private readonly _c1 = new BABYLON.Color3();
  private readonly _c2 = new BABYLON.Color3();

  constructor(private scene: BABYLON.Scene, services: ServiceRegistry) {
    const gauzeSpec = FAUNA_MATERIALS.GAUZE;
    this.gauzeMat = this.pbr("weaverShotGauze");
    palLinear("SPOILED_SILK", this.gauzeMat.albedoColor);
    this.gauzeMat.roughness = gauzeSpec.roughness;
    this.gauzeMat.metallic = gauzeSpec.metallic;
    this.gauzeMat.alpha = gauzeSpec.alpha;
    this.gauzeMat.transparencyMode = BABYLON.Material.MATERIAL_ALPHABLEND;
    this.gauzeMat.sheen.isEnabled = true;
    this.gauzeMat.sheen.intensity = 0.35;
    palLinear("SPOILED_FRESH", this.gauzeMat.sheen.color);

    this.trappedMat = this.pbr("weaverShotTrapped");
    palLinear("SPOILED_FRESH", this.trappedMat.albedoColor);
    this.trappedMat.roughness = gauzeSpec.roughness;
    this.trappedMat.metallic = 0;
    this.trappedMat.alpha = 0.92;
    this.trappedMat.transparencyMode = BABYLON.Material.MATERIAL_ALPHABLEND;
    this.trappedMat.sheen.isEnabled = true;
    this.trappedMat.sheen.intensity = 0.4;

    const thornSpec = FAUNA_MATERIALS.THORNWEB;
    this.shellMat = this.pbr("weaverShotThornShell");
    palLinear(thornSpec.shell, this.shellMat.albedoColor);
    this.shellMat.roughness = thornSpec.roughness;
    this.shellMat.metallic = 0;
    this.shellMat.alpha = 0.78;
    this.shellMat.transparencyMode = BABYLON.Material.MATERIAL_ALPHABLEND;

    this.coreMat = this.emissive("weaverShotThornCore", thornSpec.core, WEAVER_SHOTS.THORN_CORE_EMISSIVE);
    this.coreDimMat = this.emissive("weaverShotThornCoreDim", thornSpec.core, WEAVER_SHOTS.THORN_CORE_STUCK_EMISSIVE);
    this.barbMat = this.emissive("weaverShotBarb", "DANGER_EDGE", SIGNAL_EMISSIVE.DANGER_EDGE);

    this.hatch = this.buildHatchTexture();
    this.chargeMat = this.pbr("weaverShotCharge");
    palLinear("CAUTION", this.chargeMat.albedoColor);
    this.chargeMat.albedoTexture = this.hatch;
    this.chargeMat.emissiveTexture = this.hatch;
    palLinearScaled("CAUTION", WEAVER_SHOTS.CHARGE_EMISSIVE, this.chargeMat.emissiveColor);
    this.chargeMat.roughness = 0.6;
    this.chargeMat.metallic = 0;

    const g = WEAVER_SHOTS;
    this.gauzeTpl = BABYLON.MeshBuilder.CreateSphere("weaverShotGauzeTpl", { diameter: g.GAUZE_DIAMETER, segments: 12 }, scene);
    this.gauzeTpl.material = this.gauzeMat;
    this.shellTpl = BABYLON.MeshBuilder.CreateSphere("weaverShotShellTpl", { diameter: g.THORN_DIAMETER, segments: 10 }, scene);
    this.shellTpl.material = this.shellMat;
    this.coreTpl = BABYLON.MeshBuilder.CreateSphere("weaverShotCoreTpl", { diameter: g.THORN_CORE_DIAMETER, segments: 8 }, scene);
    this.coreTpl.material = this.coreMat;
    this.chargeTpl = BABYLON.MeshBuilder.CreateSphere("weaverShotChargeTpl", { diameter: g.GAUZE_DIAMETER, segments: 12 }, scene);
    this.chargeTpl.material = this.chargeMat;
    this.barbTpl = this.buildBarbStar();
    for (const t of [this.gauzeTpl, this.shellTpl, this.coreTpl, this.chargeTpl, this.barbTpl]) {
      t.isVisible = false;
      t.setEnabled(false);
      t.isPickable = false;
    }

    // Optional authored gauze mask (T11, 06): plain token colour when absent.
    void services.textures.get("T11", scene).then((handle) => {
      if (!handle) return;
      bindTintedAlbedo(this.gauzeMat, handle, "SPOILED_SILK");
      bindTintedAlbedo(this.trappedMat, handle, "SPOILED_FRESH");
    });
  }

  /** Builds one pooled slot (called once per pool entry at init). */
  public createSlot(index: number): ShotSlotVisual {
    const root = new BABYLON.Mesh(`weaverShot_${index}`, this.scene);
    root.isPickable = false;
    const spinner = new BABYLON.TransformNode(`weaverShotSpin_${index}`, this.scene);
    spinner.parent = root;

    const gauze = this.gauzeTpl.clone(`weaverShotGauze_${index}`, root);
    const thornShell = this.shellTpl.clone(`weaverShotShell_${index}`, spinner);
    const thornCore = this.coreTpl.clone(`weaverShotCore_${index}`, spinner);
    const barbs = this.barbTpl.clone(`weaverShotBarbs_${index}`, spinner);
    const charge = this.chargeTpl.clone(`weaverShotCharge_${index}`, root);

    markGlow(thornCore, SIGNAL_EMISSIVE.DANGER);
    markSignal(thornCore, SignalRole.DANGER);
    markSignal(thornShell, SignalRole.DANGER);
    markSignal(barbs, SignalRole.DANGER);
    markGlow(charge, 1.0);
    markSignal(charge, SignalRole.CAUTION);
    markSignal(gauze, SignalRole.NEUTRAL);

    const slot: ShotSlotVisual = {
      root, spinner, gauze, thornShell, thornCore, barbs, charge,
      look: "CHARGE",
      phase: (index * 0.618) % 1
    };
    this.setLook(slot, "HIDDEN");
    return slot;
  }

  public setLook(slot: ShotSlotVisual, look: ShotLook): void {
    if (slot.look === look) return;
    slot.look = look;
    const thorn = look === "THORN" || look === "STUCK_THORN";
    const gauze = look === "GAUZE" || look === "TRAPPED" || look === "STUCK_GAUZE";
    this.show(slot.gauze, gauze);
    this.show(slot.thornShell, thorn);
    this.show(slot.thornCore, thorn);
    this.show(slot.barbs, thorn);
    this.show(slot.charge, look === "CHARGE");
    slot.root.setEnabled(look !== "HIDDEN");
    slot.gauze.material = look === "TRAPPED" ? this.trappedMat : this.gauzeMat;
    slot.thornCore.material = look === "STUCK_THORN" ? this.coreDimMat : this.coreMat;
    slot.gauze.scaling.setAll(1);
    slot.thornCore.scaling.setAll(1);
    slot.spinner.rotation.z = 0;
  }

  /**
   * Per-tick motion of the children (the root transform belongs to the
   * interpolation system). `time` is sim seconds; `reducedMotion` freezes the
   * spin and the wobble (the core breathe stays: it is ≤ 2 Hz and small).
   */
  public animate(slot: ShotSlotVisual, time: number, reducedMotion: boolean): void {
    const t = time + slot.phase;
    switch (slot.look) {
      case "GAUZE": {
        const w = reducedMotion ? 0 : Math.sin(t * TAU * WEAVER_SHOTS.GAUZE_WOBBLE_HZ) * WEAVER_SHOTS.GAUZE_WOBBLE_AMP;
        slot.gauze.scaling.set(1 + w, 1 - w, 1 + w);
        break;
      }
      case "THORN": {
        if (!reducedMotion) slot.spinner.rotation.z = (t * TAU * WEAVER_SHOTS.THORN_SPIN_REV_S) % TAU;
        const b = 1 + Math.sin(t * TAU * WEAVER_SHOTS.THORN_BREATHE_HZ) * WEAVER_SHOTS.THORN_BREATHE_AMP;
        slot.thornCore.scaling.setAll(b);
        break;
      }
      default:
        break;
    }
  }

  /**
   * The trapping cocoon frays from SPOILED_FRESH through SPOILED_SILK to ASH
   * as the player struggles (`progress01`); a struggle press darkens it
   * briefly (`pressFlash01`, a value change, not a luminance flash).
   */
  public setTrappedProgress(progress01: number, pressFlash01: number): void {
    const p = Math.max(0, Math.min(1, progress01));
    const a = this._c1;
    const b = this._c2;
    if (p < 0.5) {
      palLinear("SPOILED_FRESH", a);
      palLinear("SPOILED_SILK", b);
      BABYLON.Color3.LerpToRef(a, b, p / 0.5, this.trappedMat.albedoColor);
    } else {
      palLinear("SPOILED_SILK", a);
      palLinear("ASH", b);
      BABYLON.Color3.LerpToRef(a, b, (p - 0.5) / 0.5, this.trappedMat.albedoColor);
    }
    const k = 1 - 0.55 * Math.max(0, Math.min(1, pressFlash01));
    this.trappedMat.albedoColor.scaleToRef(k, this.trappedMat.albedoColor);
  }

  public dispose(): void {
    for (const m of [this.gauzeMat, this.trappedMat, this.shellMat, this.coreMat, this.coreDimMat, this.barbMat, this.chargeMat]) {
      m.dispose();
    }
    this.hatch.dispose();
    for (const t of [this.gauzeTpl, this.shellTpl, this.coreTpl, this.chargeTpl, this.barbTpl]) t.dispose();
  }

  // ---------------------------------------------------------------------------

  private show(mesh: BABYLON.Mesh, on: boolean): void {
    mesh.isVisible = on;
    mesh.setEnabled(on);
  }

  private pbr(name: string): BABYLON.PBRMaterial {
    const m = new BABYLON.PBRMaterial(name, this.scene);
    m.metallic = 0;
    m.roughness = 0.7;
    return m;
  }

  private emissive(name: string, token: Parameters<typeof palLinear>[0], intensity: number): BABYLON.PBRMaterial {
    const m = this.pbr(name);
    m.albedoColor.set(0, 0, 0);
    m.roughness = 1;
    palLinearScaled(token, intensity, m.emissiveColor);
    return m;
  }

  /** 64² diagonal CAUTION / CAUTION_INK hatch (code-generated; no file). */
  private buildHatchTexture(): BABYLON.DynamicTexture {
    const size = 64;
    const tex = new BABYLON.DynamicTexture("weaverShotHatch", { width: size, height: size }, this.scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    ctx.fillStyle = palCss("CAUTION");
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = palCss("CAUTION_INK");
    ctx.lineWidth = 7;
    for (let i = -size; i < size * 2; i += 18) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + size, size);
      ctx.stroke();
    }
    tex.update();
    tex.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
    tex.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
    tex.uScale = 3;
    tex.vScale = 2;
    return tex;
  }

  /** Six cones radiating in the play plane, merged into one mesh. */
  private buildBarbStar(): BABYLON.Mesh {
    const parts: BABYLON.Mesh[] = [];
    const r = WEAVER_SHOTS.THORN_DIAMETER * 0.5;
    const len = WEAVER_SHOTS.BARB_LENGTH;
    for (let i = 0; i < WEAVER_SHOTS.BARB_COUNT; i++) {
      const a = (i / WEAVER_SHOTS.BARB_COUNT) * TAU;
      const cone = BABYLON.MeshBuilder.CreateCylinder(
        `weaverShotBarb_${i}`,
        { diameterTop: 0, diameterBottom: 0.34, height: len, tessellation: 6 },
        this.scene
      );
      cone.rotation.z = a - Math.PI / 2;
      cone.position.set(Math.cos(a) * (r + len * 0.35), Math.sin(a) * (r + len * 0.35), 0);
      parts.push(cone);
    }
    const merged = BABYLON.Mesh.MergeMeshes(parts, true, true) ?? parts[0];
    merged.name = "weaverShotBarbsTpl";
    merged.material = this.barbMat;
    return merged;
  }
}
