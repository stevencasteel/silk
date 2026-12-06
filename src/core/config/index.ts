/**
 * Per-domain config barrel (TD13). ArenaConfig.ts re-exports this file once;
 * every module is owned by one WP (07 Appendix A). Frozen: a new module needs
 * INT. Never reuse a const name another module exports (export * clash = compile error).
 */
export * from "./seed";
export * from "./attack";
export * from "./power";
export * from "./encounter";
export * from "./weaverAttacks";
export * from "./pacing";
export * from "./time";
export * from "./feedback";
export * from "./audio";
export * from "./world";
export * from "./actors";
export * from "./fauna";
export * from "./textures";
export * from "./ui";
export * from "./settings";
