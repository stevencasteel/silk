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
import { HoldSet } from "../../gameplay/player/attack/HoldSet";
import { ReleaseClock } from "../../gameplay/player/attack/ReleaseClock";
import { AttackStateSystem } from "../../gameplay/player/attack/AttackStateSystem";
import { AttackResolverSystem } from "../../gameplay/player/attack/AttackResolverSystem";
import { GamepadInputAdapter } from "../../gameplay/player/input/GamepadInputAdapter";
import { KinematicIntegrationSystem } from "../../physics/systems/KinematicIntegrationSystem";
import { EnvironmentClampingSystem } from "../../physics/systems/EnvironmentClampingSystem";
import { CollisionResolutionSystem } from "../../physics/systems/CollisionResolutionSystem";
import { KinematicCommitSystem } from "../../physics/systems/KinematicCommitSystem";
import { CombatSystem } from "../../gameplay/combat/CombatSystem";
import { HealthSystem } from "../../gameplay/combat/HealthSystem";
import { DebugOverlayRegistry } from "../../debug/DebugOverlayRegistry";
import { AttackDebugOverlay } from "../../debug/attack/AttackDebugOverlay";
import { setAttackDebugBridge } from "../../debug/attack/attackDebugBridge";

export function install({ context }: InstallContext): SystemEntry[] {
  // One hold set shared by keyboard/touch (PlayerInputSystem) and gamepad.
  const holdSet = new HoldSet();
  const attack = new AttackStateSystem(context, holdSet, new ReleaseClock());

  const playerKinematics = new PlayerKinematicsSystem(context, attack);
  playerKinematics.registerState(new PlayerAirborneState(attack));
  playerKinematics.registerState(new PlayerWallStickingState(attack));
  playerKinematics.registerState(new PlayerLaunchingState(attack));

  if (import.meta.env.DEV) {
    setAttackDebugBridge({ context, attack, holdSet });
    DebugOverlayRegistry.register("attackdebug", AttackDebugOverlay);
  }

  return [
    { name: "GamepadInputAdapter", slot: "INPUT_GAMEPAD", system: new GamepadInputAdapter(holdSet) },
    { name: "PlayerInputSystem", slot: "PLAYER_INPUT", system: new PlayerInputSystem(context, holdSet) },
    { name: "KinematicIntegrationSystem", slot: "KINEMATIC_INTEGRATION", system: new KinematicIntegrationSystem(context) },
    { name: "AttackStateSystem", slot: "ATTACK_STATE", system: attack },
    { name: "PlayerKinematicsSystem", slot: "PLAYER_KINEMATICS", system: playerKinematics },
    { name: "TetherReelingSystem", slot: "TETHER_REELING", system: new TetherReelingSystem(context, attack) },
    { name: "EnvironmentClampingSystem", slot: "ENVIRONMENT_CLAMPING", system: new EnvironmentClampingSystem(context) },
    { name: "AttackResolverSystem", slot: "ATTACK_RESOLVER", system: new AttackResolverSystem(context, attack) },
    { name: "CollisionResolutionSystem", slot: "COLLISION_RESOLUTION", system: new CollisionResolutionSystem(context) },
    { name: "VerticalBoundarySystem", slot: "VERTICAL_BOUNDARY", system: new VerticalBoundarySystem(context) },
    { name: "TetherStrainSystem", slot: "TETHER_STRAIN", system: new TetherStrainSystem(context, attack) },
    { name: "KinematicCommitSystem", slot: "KINEMATIC_COMMIT", system: new KinematicCommitSystem(context) },
    { name: "TutorialSystem", slot: "TUTORIAL", system: new TutorialSystem(context, attack) },
    { name: "CombatSystem", slot: "COMBAT", system: new CombatSystem(context) },
    { name: "HealthSystem", slot: "HEALTH", system: new HealthSystem(context) },
  ];
}
