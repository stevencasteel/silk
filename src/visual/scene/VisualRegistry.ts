import * as BABYLON from "@babylonjs/core";
import { IVisualRegistry } from "../../contracts/IVisualRegistry";
import { EntityId } from "../../core/ecs/Entity";

export class VisualRegistry implements IVisualRegistry {
  private scene: BABYLON.Scene | null = null;
  private shadowGen: BABYLON.ShadowGenerator | null = null;
  private visualNodes = new Map<EntityId, BABYLON.TransformNode>();

  public setScene(scene: BABYLON.Scene): void {
    this.scene = scene;
  }

  /**
   * Installs the shadow generator. Nodes registered earlier are added now;
   * later registrations are added as they arrive.
   */
  public setShadowGenerator(shadowGen: BABYLON.ShadowGenerator | null): void {
    this.shadowGen = shadowGen;
    if (shadowGen) {
      this.visualNodes.forEach((node) => this.addCasters(node));
    }
  }

  private addCasters(node: BABYLON.TransformNode): void {
    const gen = this.shadowGen;
    if (!gen) return;
    const meshes: BABYLON.AbstractMesh[] =
      node instanceof BABYLON.AbstractMesh ? [node] : [];
    meshes.push(...node.getChildMeshes(false));
    for (const m of meshes) {
      // Emissive specks (eyes, feet) cast nothing worth the shadow-map cost.
      if (m.name.includes("weaver_eye") || m.name.includes("foot_") || m.name.includes("eye_")) continue;
      if (!m.isVisible && m.getTotalVertices() === 0) continue;
      gen.addShadowCaster(m, false);
    }
  }

  public getScene(): BABYLON.Scene | null {
    return this.scene;
  }

  public getTransformNode(id: EntityId): BABYLON.TransformNode | null {
    return this.visualNodes.get(id) || null;
  }

  public registerTransformNode(id: EntityId, node: BABYLON.TransformNode): void {
    this.visualNodes.set(id, node);
    this.addCasters(node);
  }

  public unregisterTransformNode(id: EntityId): void {
    const node = this.visualNodes.get(id);
    if (node) {
      node.dispose();
      this.visualNodes.delete(id);
    }
  }

  public registerShadowCaster(mesh: BABYLON.AbstractMesh): void {
    this.shadowGen?.addShadowCaster(mesh, false);
  }

  public clear(): void {
    this.visualNodes.forEach((node) => node.dispose());
    this.visualNodes.clear();
  }
}
