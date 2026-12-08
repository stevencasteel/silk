import * as BABYLON from "@babylonjs/core";
import type { ITextureLibrary, TextureHandle } from "../../contracts/IServices";
import type { TextureId } from "../../core/config/textures";
import { CANONICAL_UNITS, POST_PROCESSING_PRESETS } from "../../core/engine/ArenaConfig";
import {
  GRIME_DECALS,
  SHAFT_LAYOUT,
  SODIUM_LAMPS,
  WORLD_MATERIALS,
  WORLD_QUALITY,
} from "../../core/config/world";
import { palCss, palLinear, palLinearScaled, type PaletteToken } from "../../core/engine/Palette";
import { SeededRng } from "../../core/utils/SeededRng";
import { markGlow } from "../meshMeta";
import { bindNr, bindTintedAlbedo } from "../textures/bindTintedAlbedo";
import { WorldGradePlugin } from "../lighting/WorldGradePlugin";
import type { LampRig, LampSide, ShaftRegistry } from "../scene/ShaftRegistry";
import { StencilNumerals } from "../scene/StencilNumerals";
import { ForegroundCards } from "../scene/ForegroundCards";
import type { QualityTier } from "../scene/QualityTier";

/**
 * The shaft (02 §5–§7.8, §8 lamps, D17 pools, R6 lane). Built once; the
 * systems that animate it get their handles through the ShaftRegistry.
 *
 *   L0  far matte (z +40, parallax 0.5) seen through the central opening
 *   L1  BACK_PANEL bays at z +20 framing the opening (|x| > 7.2), girders,
 *       rails, cables, stencils and grime only at |x| > 8
 *   L2  cling walls: CLING_CONCRETE board-formed concrete at x = ±15, running
 *       deep so their inner faces read in perspective as the outer thirds;
 *       sodium lamps in STEEL cages with fake pools on the wall
 *   L3  VOID foreground silhouettes (ForegroundCards)
 *
 * Albedos follow D19 (`bindTintedAlbedo`: the surface averages to its token),
 * so the same scene reads right with authored files or the seeded
 * procedural fallbacks. Every world PBR material carries WorldGradePlugin.
 */
export class ArenaGeometry {
  private readonly disposables: { dispose(): void }[] = [];
  private stencils: StencilNumerals | null = null;
  private foreground: ForegroundCards | null = null;
  private readonly height = 170;
  private readonly baseY = POST_PROCESSING_PRESETS.CAMERA.DEFAULT_POS.y;

  constructor(
    private readonly scene: BABYLON.Scene,
    private readonly textures: ITextureLibrary,
    private readonly registry: ShaftRegistry,
    private readonly tier: QualityTier
  ) {}

  private async tex(id: TextureId): Promise<TextureHandle | null> {
    try {
      return await this.textures.get(id, this.scene);
    } catch {
      return null;
    }
  }

  private grade = (mat: BABYLON.PBRMaterial): WorldGradePlugin | null => {
    try {
      return new WorldGradePlugin(mat);
    } catch {
      return null;
    }
  };

  /** A world PBR surface: token-averaged albedo (D19), NR when present, world grade. */
  private surface(
    name: string,
    token: PaletteToken,
    handle: TextureHandle | null,
    metallic: number,
    roughness: number,
    opts: { bump?: number; env?: number; f0?: number } = {}
  ): BABYLON.PBRMaterial {
    const mat = new BABYLON.PBRMaterial(name, this.scene);
    mat.metallic = metallic;
    bindTintedAlbedo(mat, handle, token);
    if (handle?.nr) {
      bindNr(mat, handle, opts.bump ?? 1);
      // Baked absolute roughness lives in NR.a; the scalar becomes a multiplier.
      mat.roughness = roughness;
    } else {
      mat.roughness = roughness;
    }
    mat.environmentIntensity = opts.env ?? 0.45;
    mat.metallicF0Factor = opts.f0 ?? 0.5;
    mat.enableSpecularAntiAliasing = true;
    this.grade(mat);
    this.disposables.push(mat);
    return mat;
  }

  /** Rewrites a plane's UVs in world units (u along its width, v along its height). */
  private static worldUVs(mesh: BABYLON.Mesh, w: number, h: number, tileU: number, tileV: number, u0 = 0, v0 = 0): void {
    const uv = mesh.getVerticesData(BABYLON.VertexBuffer.UVKind);
    if (!uv) return;
    for (let i = 0; i < uv.length; i += 2) {
      uv[i] = u0 + (uv[i] * w) / tileU;
      uv[i + 1] = v0 + (uv[i + 1] * h) / tileV;
    }
    mesh.setVerticesData(BABYLON.VertexBuffer.UVKind, uv);
  }

  private lock(node: BABYLON.TransformNode, baseY: number): void {
    this.registry.locked.push({ node, baseY });
  }

  private scrollTex(handle: TextureHandle | null, repeatLen: number, parallax = 1): void {
    if (!handle) return;
    const add = (t: unknown): void => {
      if (t instanceof BABYLON.Texture && !this.registry.textures.some((s) => s.tex === t)) {
        this.registry.textures.push({ tex: t, repeatLen, parallax });
      }
    };
    add(handle.texture);
    add(handle.nr);
    if (handle.packed) for (const k of Object.keys(handle.packed)) add(handle.packed[k]);
  }

  public async generateElevatorShaft(): Promise<void> {
    const scene = this.scene;
    const L = SHAFT_LAYOUT;
    const H = this.height;
    const q = this.tier.name === "high" ? WORLD_QUALITY.HIGH : WORLD_QUALITY.LOW;

    const [t01, t02, t03, t05, t05w, t13, t16] = await Promise.all([
      this.tex("T01"),
      this.tex("T02"),
      this.tex("T03"),
      this.tex("T05"),
      this.tex("T05w"),
      q.farMatte ? this.tex("T13") : Promise.resolve(null),
      this.tex("T16"),
    ]);

    // ---- materials ------------------------------------------------------------
    const cm = WORLD_MATERIALS.CLING_WALL;
    const cling = this.surface("clingWallMat", cm.albedo, t01, cm.metallic, t01?.nr ? 1 : cm.baseRough, { env: 0.4, f0: 0.25 });
    // Silk residue: a sheen lobe that only lights under the grazing candle (02 §7.8).
    cling.sheen.isEnabled = true;
    palLinear("PEARL", cling.sheen.color);
    cling.sheen.intensity = 0.35;
    cling.sheen.roughness = 0.35;
    const residue = t01?.packed?.sheen as BABYLON.Texture | undefined;
    if (residue) cling.sheen.texture = residue;

    const bm = WORLD_MATERIALS.BACK_PANEL;
    const bays = this.surface("backPanelMat", bm.albedo, t02, bm.metallic, t02?.nr ? 1 : bm.baseRough, { bump: 0.5, env: 0.5 });
    const openingSide = this.surface("shaftOpeningMat", "FAR_WALL", t02, 0.4, t02?.nr ? 1 : 0.7, { bump: 0.4, env: 0.2 });
    const steel = this.surface("shaftSteelMat", WORLD_MATERIALS.GIRDER.albedo, t03, WORLD_MATERIALS.GIRDER.metallic,
      t03?.nr ? 0.92 : WORLD_MATERIALS.GIRDER.roughness, { env: 0.6 });
    const primer = this.surface("shaftPrimerMat", WORLD_MATERIALS.BRACKET.albedo, t03, WORLD_MATERIALS.BRACKET.metallic,
      t03?.nr ? 1 : WORLD_MATERIALS.BRACKET.roughness, { env: 0.3 });
    const cable = this.surface("shaftCableMat", "VOID", null, 0, 0.55, { env: 0.5 });
    const farSteel = this.surface("shaftFarSteelMat", "FAR_WALL", null, 0.6, 0.6, { env: 0.15 });

    // ---- L2 cling walls ---------------------------------------------------------
    const wallDepth = L.BACK_Z - L.WALL_FRONT_Z + 0.5;
    const wallZ = (L.BACK_Z + L.WALL_FRONT_Z) / 2;
    for (const side of [-1, 1] as const) {
      const wall = BABYLON.MeshBuilder.CreatePlane(`clingWall_${side}`, { width: wallDepth, height: H }, scene);
      ArenaGeometry.worldUVs(wall, wallDepth, H, L.CLING_TILE_U, L.CLING_TILE_U, side > 0 ? 0.37 : 0);
      wall.rotation.y = side < 0 ? -Math.PI / 2 : Math.PI / 2;
      wall.position.set(side * L.WALL_INNER_X, this.baseY, wallZ);
      wall.material = cling;
      wall.receiveShadows = true;
      wall.isPickable = false;
      this.lock(wall, this.baseY);
      this.disposables.push(wall);

      // Near lip: a steel edge where the wall meets the play plane.
      const lip = BABYLON.MeshBuilder.CreateBox(`clingLip_${side}`, { width: 2.4, height: H, depth: 0.5 }, scene);
      lip.position.set(side * (L.WALL_INNER_X + 1.1), this.baseY, L.WALL_FRONT_Z);
      lip.material = steel;
      lip.isPickable = false;
      this.lock(lip, this.baseY);
      this.disposables.push(lip);
    }
    this.scrollTex(t01, L.CLING_TILE_U);

    // ---- L1 back bays and the central opening --------------------------------
    const bayW = L.WALL_INNER_X - L.OPENING_HALF_W + 0.2;
    for (const side of [-1, 1] as const) {
      const bay = BABYLON.MeshBuilder.CreatePlane(`backBay_${side}`, { width: bayW, height: H }, scene);
      ArenaGeometry.worldUVs(bay, bayW, H, L.BACK_TILE_U, L.BACK_TILE_U, side > 0 ? 0.5 : 0.13);
      bay.position.set(side * (L.OPENING_HALF_W + bayW / 2 - 0.1), this.baseY, L.BACK_Z);
      bay.material = bays;
      bay.receiveShadows = true;
      bay.isPickable = false;
      this.lock(bay, this.baseY);
      this.disposables.push(bay);

      // Opening side faces (z 20 → 40), facing the centre.
      const depth = L.FAR_Z - L.BACK_Z + 0.4;
      const sideFace = BABYLON.MeshBuilder.CreatePlane(`openingSide_${side}`, { width: depth, height: H }, scene);
      ArenaGeometry.worldUVs(sideFace, depth, H, L.BACK_TILE_U, L.BACK_TILE_U);
      sideFace.rotation.y = side < 0 ? -Math.PI / 2 : Math.PI / 2;
      sideFace.position.set(side * L.OPENING_HALF_W, this.baseY, (L.BACK_Z + L.FAR_Z) / 2);
      sideFace.material = openingSide;
      sideFace.isPickable = false;
      this.lock(sideFace, this.baseY);
      this.disposables.push(sideFace);

      // Frame column on the opening edge.
      const col = BABYLON.MeshBuilder.CreateBox(
        `openingColumn_${side}`,
        { width: 0.9, height: H, depth: 1.1, faceUV: ArenaGeometry.boxUV(0.9, H, 1.1, 4) },
        scene
      );
      col.position.set(side * (L.OPENING_HALF_W + 0.25), this.baseY, L.BACK_Z - 0.45);
      col.material = steel;
      col.receiveShadows = true;
      col.isPickable = false;
      this.lock(col, this.baseY);
      this.disposables.push(col);

      // Vertical guide rail on the bay.
      const railX = side * (L.OPENING_HALF_W + bayW * 0.42);
      const rail = BABYLON.MeshBuilder.CreateBox(
        `guideRail_${side}`,
        { width: 0.32, height: H, depth: 0.45, faceUV: ArenaGeometry.boxUV(0.32, H, 0.45, 4) },
        scene
      );
      rail.position.set(railX, this.baseY, L.BACK_Z - 0.3);
      rail.material = steel;
      rail.isPickable = false;
      this.lock(rail, this.baseY);
      this.disposables.push(rail);
    }
    this.scrollTex(t02, L.BACK_TILE_U);

    // ---- L0 far matte through the opening -------------------------------------
    const farW = 2 * L.OPENING_HALF_W * ((L.FAR_Z + 38) / (L.BACK_Z + 38)) + 6;
    const far = BABYLON.MeshBuilder.CreatePlane("farMatte", { width: farW, height: H * 1.2 }, scene);
    const farMat = new BABYLON.StandardMaterial("farMatteMat", scene);
    farMat.disableLighting = true;
    farMat.specularColor = BABYLON.Color3.Black();
    farMat.diffuseColor = BABYLON.Color3.Black();
    if (t13) {
      // Unlit: output = diffuseColor × diffuseTexture (a true tint). An
      // emissiveTexture would be ADDED to emissiveColor and wash out.
      farMat.diffuseTexture = t13.texture as BABYLON.Texture;
      const gain = 1 / Math.max(0.05, t13.meanLinearLuma);
      palLinearScaled("FAR_WALL", gain * 1.6, farMat.diffuseColor);
      ArenaGeometry.worldUVs(far, farW, H * 1.2, farW, farW * 2);
      this.scrollTex(t13, farW * 2, L.FAR_PARALLAX);
    } else {
      palLinearScaled("FAR_WALL", 1.6, farMat.emissiveColor);
    }
    far.material = farMat;
    far.position.set(0, this.baseY, L.FAR_Z);
    far.isPickable = false;
    this.lock(far, this.baseY);
    this.disposables.push(far, farMat);

    // ---- set dressing that scrolls ----------------------------------------------
    const range = CANONICAL_UNITS.SCROLL_MAPPING.TOTAL_RANGE;
    const bottom = CANONICAL_UNITS.SCROLL_MAPPING.BOTTOM_BOUNDARY;
    const rng = new SeededRng().fork("world.shaft");

    // Bay girders: I-beams across each bay only (the central lane stays clean, R6).
    const girderLen = bayW + 0.3;
    const web = BABYLON.MeshBuilder.CreateBox("g_web", { width: girderLen, height: 0.8, depth: 0.14, faceUV: ArenaGeometry.boxUV(girderLen, 0.8, 0.14, 4) }, scene);
    const ft = BABYLON.MeshBuilder.CreateBox("g_ft", { width: girderLen, height: 0.1, depth: 0.7, faceUV: ArenaGeometry.boxUV(girderLen, 0.1, 0.7, 4) }, scene);
    ft.position.y = 0.4;
    const fb = ft.clone("g_fb");
    fb.position.y = -0.4;
    const girderBase = BABYLON.Mesh.MergeMeshes([web, ft, fb], true, true)!;
    girderBase.name = "bayGirderBase";
    girderBase.material = steel;
    girderBase.isVisible = false;
    girderBase.receiveShadows = true;
    this.disposables.push(girderBase);
    const bracketBase = BABYLON.MeshBuilder.CreateBox("bayBracketBase", { width: 0.7, height: 0.5, depth: 0.5 }, scene);
    bracketBase.material = primer;
    bracketBase.isVisible = false;
    this.disposables.push(bracketBase);
    const girders = Math.round(range / L.GIRDER_EVERY);
    for (let i = 0; i < girders; i++) {
      const y = bottom + (i + 0.3) * (range / girders);
      for (const side of [-1, 1] as const) {
        const g = girderBase.createInstance(`bayGirder_${i}_${side}`);
        g.position.set(side * (L.OPENING_HALF_W + girderLen / 2 - 0.1), y + (side > 0 ? 3.5 : 0), L.BACK_Z - 0.55);
        this.registry.scrolling.push({ node: g, initialY: g.position.y, parallax: 1, range, bottom, cycle: 0 });
        const b = bracketBase.createInstance(`bayBracket_${i}_${side}`);
        b.position.set(side * (L.WALL_INNER_X - 0.4), g.position.y - 0.55, L.BACK_Z - 0.5);
        this.registry.scrolling.push({ node: b, initialY: b.position.y, parallax: 1, range, bottom, cycle: 0 });
      }
    }

    // Rail brackets (PRIMER) every few metres.
    const rb = BABYLON.MeshBuilder.CreateBox("railBracketBase", { width: 0.9, height: 0.22, depth: 0.5 }, scene);
    rb.material = primer;
    rb.isVisible = false;
    this.disposables.push(rb);
    const rbCount = Math.round(range / L.BRACKET_EVERY);
    for (let i = 0; i < rbCount; i++) {
      const y = bottom + i * L.BRACKET_EVERY;
      for (const side of [-1, 1] as const) {
        const inst = rb.createInstance(`railBracket_${i}_${side}`);
        inst.position.set(side * (L.OPENING_HALF_W + bayW * 0.42), y + (side > 0 ? 2.1 : 0), L.BACK_Z - 0.35);
        this.registry.scrolling.push({ node: inst, initialY: inst.position.y, parallax: 1, range, bottom, cycle: 0 });
      }
    }

    // Cable runs on the left bay (a bundle) and one heavy cable on the right.
    const cables = [
      { x: -13.3, d: 0.16 },
      { x: -12.95, d: 0.11 },
      { x: -12.65, d: 0.13 },
      { x: 13.1, d: 0.22 },
    ];
    cables.forEach((c, i) => {
      const cyl = BABYLON.MeshBuilder.CreateCylinder(`shaftCable_${i}`, { height: H, diameter: c.d, tessellation: 10 }, scene);
      cyl.position.set(c.x, this.baseY, L.BACK_Z - 0.4 - i * 0.05);
      cyl.material = cable;
      cyl.isPickable = false;
      this.lock(cyl, this.baseY);
      this.disposables.push(cyl);
    });

    // L0 silhouettes: deep cross-beams in the far shaft, fogged (parallax 0.5).
    const farBeam = BABYLON.MeshBuilder.CreateBox("farBeamBase", { width: farW * 0.8, height: 0.9, depth: 0.6 }, scene);
    farBeam.material = farSteel;
    farBeam.isVisible = false;
    this.disposables.push(farBeam);
    for (let i = 0; i < 5; i++) {
      const inst = farBeam.createInstance(`farBeam_${i}`);
      const y = bottom + (i + rng.range(0.2, 0.8)) * (range / 5);
      inst.position.set(rng.jitter(2), y, L.FAR_Z - 4);
      inst.rotation.z = rng.jitter(0.12);
      this.registry.scrolling.push({ node: inst, initialY: y, parallax: L.FAR_PARALLAX, range, bottom, cycle: 0 });
    }

    // ---- sodium lamps (D17: emissive glass + fake pools + halo sprite) --------
    this.buildLamps(steel, primer, range, bottom);

    // ---- grime decals (|x| > 8 only) ---------------------------------------------
    if (t05) this.buildGrime(t05, range, bottom, rng.fork("grime"));

    // ---- stencils and foreground ------------------------------------------------
    this.stencils = new StencilNumerals(scene, this.registry, t05w, this.grade);
    this.stencils.build();
    this.foreground = new ForegroundCards(scene, this.registry, t16);
    this.foreground.build();

    this.registry.built = true;
  }

  /** Box faceUV in world units (u along the long axis), tile `t`. */
  private static boxUV(w: number, h: number, d: number, t: number): BABYLON.Vector4[] {
    const f = (a: number, b: number): BABYLON.Vector4 => new BABYLON.Vector4(0, 0, a / t, b / t);
    // Babylon box face order: back, front, right, left, top, bottom.
    return [f(w, h), f(w, h), f(d, h), f(d, h), f(w, d), f(w, d)];
  }

  private radialTexture(name: string): BABYLON.DynamicTexture {
    const s = 128;
    const tex = new BABYLON.DynamicTexture(name, s, this.scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, palCss("PEARL_RIM", 1));
    g.addColorStop(0.3, palCss("PEARL_RIM", 0.55));
    g.addColorStop(0.7, palCss("PEARL_RIM", 0.12));
    g.addColorStop(1, palCss("PEARL_RIM", 0));
    ctx.clearRect(0, 0, s, s);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
    tex.update();
    tex.hasAlpha = true;
    tex.wrapU = BABYLON.Texture.CLAMP_ADDRESSMODE;
    tex.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;
    this.disposables.push(tex);
    return tex;
  }

  private additive(name: string, token: PaletteToken, tex: BABYLON.Texture, alpha: number): BABYLON.StandardMaterial {
    const mat = new BABYLON.StandardMaterial(name, this.scene);
    mat.disableLighting = true;
    mat.diffuseColor = BABYLON.Color3.Black();
    mat.specularColor = BABYLON.Color3.Black();
    palLinear(token, mat.emissiveColor);
    mat.opacityTexture = tex;
    mat.alphaMode = BABYLON.Engine.ALPHA_ADD;
    mat.alpha = alpha;
    mat.disableDepthWrite = true;
    mat.fogEnabled = false;
    mat.backFaceCulling = false;
    this.disposables.push(mat);
    return mat;
  }

  private buildLamps(steel: BABYLON.PBRMaterial, primer: BABYLON.PBRMaterial, range: number, bottom: number): void {
    const scene = this.scene;
    const L = SHAFT_LAYOUT;
    const radial = this.radialTexture("lampRadialTex");
    const count = Math.round(range / SODIUM_LAMPS.SPACING);

    const plateBase = BABYLON.MeshBuilder.CreateBox("lampPlateBase", { width: 0.16, height: 1.1, depth: 0.8 }, scene);
    plateBase.material = primer;
    plateBase.isVisible = false;
    const cageBase = BABYLON.MeshBuilder.CreateBox("lampCageBase", { width: 0.06, height: 0.08, depth: 0.62 }, scene);
    cageBase.material = steel;
    cageBase.isVisible = false;
    const barBase = BABYLON.MeshBuilder.CreateBox("lampBarBase", { width: 0.05, height: 0.72, depth: 0.05 }, scene);
    barBase.material = steel;
    barBase.isVisible = false;
    this.disposables.push(plateBase, cageBase, barBase);

    for (let i = 0; i < count; i++) {
      const side: LampSide = i % 2 === 0 ? -1 : 1;
      const y = bottom + (i + 0.5) * SODIUM_LAMPS.SPACING;
      const root = new BABYLON.TransformNode(`lamp_${i}`, scene);
      root.position.set(side * L.WALL_INNER_X, y, SODIUM_LAMPS.Z);
      this.disposables.push(root);

      const plate = plateBase.createInstance(`lampPlate_${i}`);
      plate.parent = root;
      plate.position.set(-side * 0.08, 0, 0);

      const glassMat = new BABYLON.StandardMaterial(`lampGlassMat_${i}`, scene);
      glassMat.disableLighting = true;
      glassMat.diffuseColor = BABYLON.Color3.Black();
      glassMat.specularColor = BABYLON.Color3.Black();
      palLinearScaled("SODIUM_GLASS", SODIUM_LAMPS.GLASS_EMISSIVE, glassMat.emissiveColor);
      this.disposables.push(glassMat);
      const glass = BABYLON.MeshBuilder.CreateCapsule(`lampGlass_${i}`, { radius: 0.17, height: 0.62, tessellation: 10, subdivisions: 1 }, scene);
      glass.parent = root;
      glass.position.set(-side * 0.38, 0, 0);
      glass.material = glassMat;
      glass.isPickable = false;
      markGlow(glass, SODIUM_LAMPS.GLASS_GLOW);
      this.disposables.push(glass);

      // Cage: two rings and three bars around the glass.
      for (const dy of [-0.34, 0.34]) {
        const ring = cageBase.createInstance(`lampCage_${i}_${dy}`);
        ring.parent = root;
        ring.position.set(-side * 0.38, dy, 0);
        ring.rotation.y = Math.PI / 2;
      }
      for (const dz of [-0.22, 0, 0.22]) {
        const bar = barBase.createInstance(`lampBar_${i}_${dz}`);
        bar.parent = root;
        bar.position.set(-side * (0.38 + (dz === 0 ? 0.22 : 0.14)), 0, dz);
      }

      // Fake pool on the wall (D17: not a light). Facing inward, just off the wall.
      const poolMat = this.additive(`lampPoolMat_${i}`, "SODIUM_HAZE", radial, SODIUM_LAMPS.POOL_ALPHA);
      const pool = BABYLON.MeshBuilder.CreatePlane(`lampPool_${i}`, { size: SODIUM_LAMPS.POOL_RADIUS * 2 }, scene);
      pool.parent = root;
      pool.rotation.y = side < 0 ? -Math.PI / 2 : Math.PI / 2;
      pool.position.set(-side * 0.03, -0.5, 0);
      pool.scaling.set(1.6, 1.15, 1);
      pool.material = poolMat;
      pool.isPickable = false;
      this.disposables.push(pool);

      // Halo sprite around the glass, facing the camera.
      const haloMat = this.additive(`lampHaloMat_${i}`, "SODIUM_LIGHT", radial, SODIUM_LAMPS.HALO_ALPHA);
      const halo = BABYLON.MeshBuilder.CreatePlane(`lampHalo_${i}`, { size: SODIUM_LAMPS.HALO_SIZE }, scene);
      halo.parent = root;
      halo.position.set(-side * 0.42, 0, -0.3);
      halo.material = haloMat;
      halo.isPickable = false;
      this.disposables.push(halo);
      this.registry.additive.push(pool, halo);

      const item = { node: root, initialY: y, parallax: 1, range, bottom, cycle: 0 };
      this.registry.scrolling.push(item);
      const rig: LampRig = {
        index: i,
        side,
        item,
        glass: glassMat,
        pool: poolMat,
        halo: haloMat,
        glassMesh: glass,
        level: 1,
        target: 1,
        delay: 0,
        lit: true,
      };
      this.registry.lamps.push(rig);
    }
  }

  private buildGrime(atlas: TextureHandle, range: number, bottom: number, rng: SeededRng): void {
    const scene = this.scene;
    const L = SHAFT_LAYOUT;
    const tex = atlas.texture as BABYLON.Texture;
    tex.getAlphaFromRGB = true;
    tex.wrapU = BABYLON.Texture.CLAMP_ADDRESSMODE;
    tex.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;
    const mat = new BABYLON.StandardMaterial("grimeMat", scene);
    mat.disableLighting = true;
    mat.diffuseColor = BABYLON.Color3.Black();
    mat.specularColor = BABYLON.Color3.Black();
    palLinearScaled("PRIMER", 0.12, mat.emissiveColor);
    mat.opacityTexture = tex;
    mat.alpha = GRIME_DECALS.OPACITY;
    mat.disableDepthWrite = true;
    mat.backFaceCulling = false;
    this.disposables.push(mat);
    // 12 grime cells (rows 0–2); row 3 is wear (06 B1).
    const bases: BABYLON.Mesh[] = [];
    for (let cell = 0; cell < 12; cell++) {
      const m = BABYLON.MeshBuilder.CreatePlane(`grimeBase_${cell}`, { width: 2.6, height: 2.6 }, scene);
      const col = cell % 4;
      const row = Math.floor(cell / 4);
      const u0 = col / 4;
      const u1 = (col + 1) / 4;
      const v1 = 1 - row / 4;
      const v0 = 1 - (row + 1) / 4;
      m.setVerticesData(BABYLON.VertexBuffer.UVKind, [u0, v0, u1, v0, u1, v1, u0, v1]);
      m.material = mat;
      m.isVisible = false;
      m.isPickable = false;
      bases.push(m);
      this.disposables.push(m);
    }
    const count = 16;
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const cell = rng.int(0, 11);
      const inst = bases[cell].createInstance(`grime_${i}`);
      const x = side * rng.range(Math.max(GRIME_DECALS.MIN_ABS_X + 1.4, L.OPENING_HALF_W + 1.5), L.WALL_INNER_X - 1.4);
      const y = bottom + (i + rng.range(0.1, 0.9)) * (range / count);
      const s = rng.range(0.9, 1.8);
      inst.position.set(x, y, L.BACK_Z - 0.08);
      inst.scaling.set(s * (rng.chance(0.5) ? -1 : 1), s * rng.range(1, 1.6), 1);
      this.registry.scrolling.push({ node: inst, initialY: y, parallax: 1, range, bottom, cycle: 0 });
    }
  }

  public dispose(): void {
    this.stencils?.dispose();
    this.foreground?.dispose();
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
  }
}
