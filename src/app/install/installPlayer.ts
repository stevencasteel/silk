/** Player attack loop, physics and onboarding (owner: WP1). */
import type { InstallContext, SystemEntry } from "./SystemSlots";
import { PlayerInputSystem } from "../../gameplay/player/PlayerInputSystem";
import { PlayerKinematicsSystem } from "../../gameplay/player/PlayerKinematicsSystem";
import { PlayerAirborneState } from "../../gameplay/player/states/PlayerAirborneState";
import { PlayerWallStickingState } from "../../gameplay/player/states/PlayerWallStickingState";
import { PlayerLaunchingState } from "../../gameplay/player/states/PlayerLaunchingState";
import { TetherReelingSystem } from "../../gameplay/player/TetherReelingSystem";
import { VerticalBoundarySystem } from "../../gameplay/player/VerticalBoundarySystem";
import { TetherStrainSystem } from "../../gameplay/player/TetherStrainSystem";
import { TutorialSystem } from "../../gameplay/player/TutorialSystem";
import { KinematicIntegrationSystem } from "../../physics/systems/KinematicIntegrationSystem";
import { EnvironmentClampingSystem } from "../../physics/systems/EnvironmentClampingSystem";
import { CollisionResolutionSystem } from "../../physics/systems/CollisionResolutionSystem";
import { KinematicCommitSystem } from "../../physics/systems/KinematicCommitSystem";
import { CombatSystem } from "../../gameplay/combat/CombatSystem";
import { HealthSystem } from "../../gameplay/combat/HealthSystem";

export function install({ context }: InstallContext): SystemEntry[] {
  const playerKinematics = new PlayerKinematicsSystem(context);
  playerKinematics.registerState(new PlayerAirborneState());
  playerKinematics.registerState(new PlayerWallStickingState());
  playerKinematics.registerState(new PlayerLaunchingState());

  return [
    { name: "PlayerInputSystem", slot: "PLAYER_INPUT", system: new PlayerInputSystem(context) },
    { name: "KinematicIntegrationSystem", slot: "KINEMATIC_INTEGRATION", system: new KinematicIntegrationSystem(context) },
    { name: "PlayerKinematicsSystem", slot: "PLAYER_KINEMATICS", system: playerKinematics },
    { name: "TetherReelingSystem", slot: "TETHER_REELING", system: new TetherReelingSystem(context) },
    { name: "EnvironmentClampingSystem", slot: "ENVIRONMENT_CLAMPING", system: new EnvironmentClampingSystem(context) },
    { name: "CollisionResolutionSystem", slot: "COLLISION_RESOLUTION", system: new CollisionResolutionSystem(context) },
    { name: "VerticalBoundarySystem", slot: "VERTICAL_BOUNDARY", system: new VerticalBoundarySystem(context) },
    { name: "TetherStrainSystem", slot: "TETHER_STRAIN", system: new TetherStrainSystem(context) },
    { name: "KinematicCommitSystem", slot: "KINEMATIC_COMMIT", system: new KinematicCommitSystem(context) },
    { name: "TutorialSystem", slot: "TUTORIAL", system: new TutorialSystem(context) },
    { name: "CombatSystem", slot: "COMBAT", system: new CombatSystem(context) },
    { name: "HealthSystem", slot: "HEALTH", system: new HealthSystem(context) },
  ];
}
