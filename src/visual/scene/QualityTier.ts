/**
 * One decision, made once, about how much GPU work the device can take.
 * Everything optional in the renderer reads from here so phones and
 * integrated GPUs stay smooth while desktops get the full look.
 */
export interface QualityTier {
  name: "high" | "low";
  msaaSamples: number;
  shadows: boolean;
  softShadows: boolean;
  shadowMapSize: number;
  ssao: boolean;
  godRays: boolean;
  glowRatio: number;
  dustParticles: number;
  hardwareScaling: number;
  reducedMotion: boolean;
}

let cached: QualityTier | null = null;

export function getQualityTier(): QualityTier {
  if (cached) return cached;

  const hasWindow = typeof window !== "undefined";
  const touch = hasWindow && navigator.maxTouchPoints > 0;
  const narrow = hasWindow && window.innerWidth < 768;
  const lowCores = hasWindow && (navigator.hardwareConcurrency ?? 8) <= 4;
  const reducedMotion =
    hasWindow && !!window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const forced = hasWindow ? new URLSearchParams(window.location.search).get("quality") : null;

  const low = forced === "low" || (forced !== "high" && (touch || narrow || lowCores));

  cached = low
    ? {
        name: "low",
        msaaSamples: 1,
        shadows: true,
        softShadows: false,
        shadowMapSize: 1024,
        ssao: false,
        godRays: false,
        glowRatio: 0.25,
        dustParticles: 60,
        hardwareScaling: hasWindow && window.devicePixelRatio > 1.5 ? 1.5 : 1,
        reducedMotion
      }
    : {
        name: "high",
        msaaSamples: 4,
        shadows: true,
        softShadows: true,
        shadowMapSize: 2048,
        ssao: true,
        godRays: true,
        glowRatio: 0.5,
        dustParticles: 220,
        hardwareScaling: 1,
        reducedMotion
      };
  return cached;
}
