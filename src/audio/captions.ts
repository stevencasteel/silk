/**
 * Sound captions (03 §10): bracketed text for cues that carry information a
 * player would otherwise only hear. Published as "wp5:CAPTION" only while
 * `settings.soundCaptions` is on; one caption per cue per `MIN_GAP` seconds.
 */
import "./audio.events";
import type { CueId } from "../core/config/audio";

export const CAPTIONS: Readonly<Record<CueId, string>> = {
  CHARGE_WHISTLE: "[rising whistle: spit]",
  WEB_SHOT: "[web spit]",
  THORN_TICK: "[thorn click: barbed shot]",
  BASS_SWELL: "[bass swell: pounce]",
  LUNGE_RUSH: "[rush: pounce]",
  SHOCK_HUM: "[rising hum: shudder]",
  SHOCK_BOOM: "[boom: shudder]",
  RATCHET: "[ratchet: reel]",
  SPAWN_TICK: "[soft tick: something climbs]",
  EXPOSED_CHIME: "[glass chime: exposed]",
  EXPOSED_END: "[chime fades: guard up]",
  PHASE_STINGER: "[the Weaver screams]",
  BOSS_TAUNT: "[Weaver hiss]",
  LAST_THREAD: "[heartbeat: last thread]",
  LAMP_DIE: "[a lamp dies]",
  STRAIN_TICK: "[thread straining]",
  CRACK_SNAP: "[thread cracking]",
  FRAY_SNAP: "[thread snaps]",
  PLUCK_READY: "[pluck: ready]",
  HEAL_CHIME: "[bright chime: healed]",
  WEBBED: "[wrapped in web]",
  KILL_IMPACT: "[killing blow]",
  PLAYER_DEATH: "[the line is cut]",
};

export const CAPTION_MIN_GAP = 1.5;
