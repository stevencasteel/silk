/**
 * Fauna and Weaver-silk materials (02 §3.5, §7.4–7.7). Owner: WP3
 * (GAUZE / THORNWEB keys are read by WP2's projectiles).
 * WP0 transcription of the 02 tables; colours are PaletteToken names only.
 */
export const FAUNA_MATERIALS = {
  LANTERN_GLASS: { albedo: "GLASS", roughness: 0.1, refraction: { HIGH: { ior: 1.33, intensity: 0.8 }, LOW: { alpha: 0.18 } } },
  LANTERN_CORE: { emissive: "HEAL", intensity: 1.6, radius: 0.5, glow: true, breatheHz: 1, plus: { token: "PEARL_RIM", intensity: 2.0 } },
  GRUB_SHELL: { albedo: "GRUB_SHELL", texture: "T17", roughness: 0.55, clearCoat: 0.3 },
  GRUB_RUNG: { albedo: "RUNG", roughness: 0.8, emissive: "RUNG", intensity: 0.12, spacing: 0.6 },
  GRUB_SPIKE: { base: "CLIMBER_SHELL", tip: "DANGER", tipEmissive: 2.0, glow: true },
  CLIMBER_SHELL: { albedo: "CLIMBER_SHELL", texture: "T17", roughness: 0.6 },
  CLIMBER_RING: { emissive: "DANGER", intensity: 2.0, glow: true, disarmFade: 0.15 },
  CLIMBER_EYE: { emissive: "BROOD", intensity: 1.0, disarmedIntensity: 0.3 },
  CLIMBER_DISARMED: { albedo: "ASH", lerp: 0.3, spikeRetract: 0.2 },
  GAUZE: { albedo: "SPOILED_SILK", roughness: 0.65, alpha: 0.85, metallic: 0, texture: "T11" },
  THORNWEB: { shell: "CLIMBER_SHELL", roughness: 0.7, core: "DANGER", coreEmissive: 2.5 },
} as const;
