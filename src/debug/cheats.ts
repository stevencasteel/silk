/**
 * Dev cheats gate (07 §8.7): cheats exist only in DEV builds AND with
 * `?cheats` (or `?debug=cheats`) in the URL. Production builds compile this
 * to `false`, so every cheat branch behind it is dead-code-eliminated.
 */
function hasCheatsFlag(): boolean {
  if (typeof window === "undefined") return false;
  const params = new URLSearchParams(window.location.search);
  if (params.has("cheats")) return true;
  const debug = params.get("debug");
  return !!debug && debug.split(",").some((f) => f.trim().toLowerCase() === "cheats");
}

export const CHEATS_ENABLED: boolean = import.meta.env.DEV && hasCheatsFlag();
