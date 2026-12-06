/** Audio and music (owner: WP5). All sound is synthesized at runtime. */
import type { InstallContext, SystemEntry } from "./SystemSlots";
import { AudioSystem } from "../../gameplay/juice/AudioSystem";

export function install({ context }: InstallContext): SystemEntry[] {
  return [{ name: "AudioSystem", slot: "AUDIO", system: new AudioSystem(context) }];
}
