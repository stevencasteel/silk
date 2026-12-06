/**
 * Feel and VFX (owner: WP4). Replace the `shake` service stub here with
 * `context.services.provide`. FreezeStubSystem and CameraReadoutShim are WP0
 * stand-ins WP4 deletes once FeedbackDirector / CameraSystem take over.
 */
import type { InstallContext, SystemEntry } from "./SystemSlots";
import { CameraSystem } from "../../visual/cameras/CameraSystem";
import { CameraReadoutShim } from "../../visual/cameras/CameraReadoutShim";
import { JuiceSystem } from "../../gameplay/juice/JuiceSystem";
import { WeaverShatterSystem } from "../../gameplay/juice/WeaverShatterSystem";
import { WebShatterSystem } from "../../gameplay/juice/WebShatterSystem";
import { HapticFeedbackSystem } from "../../gameplay/juice/HapticFeedbackSystem";
import { FreezeStubSystem } from "../../gameplay/juice/feedback/FreezeStubSystem";

export function install({ context }: InstallContext): SystemEntry[] {
  return [
    { name: "CameraSystem", slot: "CAMERA", system: new CameraSystem(context) },
    { name: "CameraReadoutShim", slot: "CAMERA_READOUT_SHIM", system: new CameraReadoutShim(context) },
    { name: "FreezeStubSystem", slot: "FREEZE_STUB", system: new FreezeStubSystem(context) },
    { name: "JuiceSystem", slot: "JUICE", system: new JuiceSystem(context) },
    { name: "WeaverShatterSystem", slot: "WEAVER_SHATTER", system: new WeaverShatterSystem(context) },
    { name: "WebShatterSystem", slot: "WEB_SHATTER", system: new WebShatterSystem(context) },
    { name: "HapticFeedbackSystem", slot: "HAPTICS", system: new HapticFeedbackSystem(context) },
  ];
}
