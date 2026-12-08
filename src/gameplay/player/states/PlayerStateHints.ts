import type { TraversalState } from "../../../core/ecs/Components";
import { palCss } from "../../../core/engine/Palette";

/**
 * @deprecated INT: remove (07 §5 WP1: deleted; kept only because WP8's
 * HudSyncSystem still imports it). The old tension-threshold hints are gone:
 * the cocoon ring, the charge meter and the First Thread coach cards teach
 * the draw now. Always returns an empty hint.
 */
export class PlayerStateHints {
  public static getHintForState(
    state: TraversalState,
    tension: number
  ): { text: string; color: string; opacity: number } {
    void state;
    void tension;
    return { text: "", color: palCss("PEARL"), opacity: 0 };
  }
}
