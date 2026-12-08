import { ISystem, IDisposable, IUpdateable } from "../../contracts/ISystem";
import { SystemPhase, InitPhase } from "../../contracts/SystemPhase";
import { SystemContext } from "../../core/engine/SystemContext";
import { GameEvent } from "../../core/events/GameEvents";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { TetherComponent, TraversalStateComponent, HealthBugComponent } from "../../core/ecs/Components";
import * as Tone from "tone";
import { ProceduralAmbienceEngine } from "./ProceduralAmbienceEngine";
import { rng } from "../../core/utils/SeededRng";

/** Seeded stream (T9): no Math.random in gameplay, AI or audio timing. */
const RNG = rng("audio.variation");

export class AudioSystem implements ISystem, IUpdateable, IDisposable {
  readonly phase = SystemPhase.PostRender;
  readonly initPhase = InitPhase.UI;

  private _tracker = new SubscriptionTracker();
  private _synth: Tone.Synth | null = null;
  private _noise: Tone.Noise | null = null;
  private _filter: Tone.Filter | null = null;
  private _ratchetPlayer: Tone.Player | null = null;
  private _webImpactPlayer: Tone.Player | null = null;
  private _spiderSoundsPlayer: Tone.Player | null = null;
  private _boingPlayer: Tone.Player | null = null;
  private _webShotPlayer: Tone.Player | null = null;
  private _bossDeathPlayer: Tone.Player | null = null;
  private _healthBugRupturePlayer: Tone.Player | null = null;
  private _touchedSpikePlayer: Tone.Player | null = null;
  private _flingPlayer: Tone.Player | null = null;
  private _crowdVictoryPlayer: Tone.Player | null = null;
  private _crowdDefeatPlayer: Tone.Player | null = null;
  private _webBreakPlayer: Tone.Player | null = null;
  private _webBreakListener: (() => void) | null = null;
  private _webHitPlayerPlayer: Tone.Player | null = null;
  private _bossHitPlayer: Tone.Player | null = null;
  private _playerDeathSlowmoPlayer: Tone.Player | null = null;
  private _playerDeathRumblePlayer: Tone.Player | null = null;
  private _webSplatPlayer: Tone.Player | null = null;
  private _tetherStretchPlayer: Tone.Player | null = null;
  private _generalStretchPlayer: Tone.Player | null = null;
  private _isUnreelingGeneral = false;
  private _generalStretchOffset = 0.0;
  private _generalStretchStartTime = 0.0;
  private _tetherStretchOffset = 0.0;
  private _tetherStretchStartTime = 0.0;
  private _isUnreelingTetherStage3 = false;
  private _bugVolumeBus: Tone.Volume | null = null;
  private _activeBugSounds = new Map<number, { player: Tone.Player; soundIndex: number }>();
  private _bugSpawnCounter = 0;
  private _bossAnnoyedPlayer: Tone.Player | null = null;
  private _isInitialized = false;

  private _isReeling = false;
  private _lastMaxLength = 0;

  private _ambienceEngine = new ProceduralAmbienceEngine();
  private _gestureCleanup: (() => void) | null = null;
  private _preloadedBuffers = new Map<string, Tone.ToneAudioBuffer>();

  constructor(private context: SystemContext) {}

  public async init(): Promise<void> {
    const urls = [
      "sfx/tether_ratchet.mp3",
      "sfx/boss_hit_spider_sounds.mp3",
      "sfx/boss_boing.mp3",
      "sfx/web_shot.mp3",
      "sfx/boss_death.mp3",
      "sfx/health_bug_rupture.mp3",
      "sfx/touched_spike.mp3",
      "sfx/player_fling.mp3",
      "sfx/crowd_victory.mp3",
      "sfx/crowd_defeat.mp3",
      "sfx/web_break.mp3",
      "sfx/web_hit_player.mp3",
      "sfx/boss_hit.mp3",
      "sfx/player_death_slowmo.mp3",
      "sfx/player_death_rumble.mp3",
      "sfx/web_splat.mp3",
      "sfx/stage3_tether_stretch.mp3",
      "sfx/stage1-3_tether_stretch.mp3",
      "sfx/health_bug_fly_1.mp3",
      "sfx/health_bug_fly_2.mp3",
      "sfx/health_bug_fly_3.mp3",
      "sfx/boss_annoyed.mp3"
    ];

    await Promise.all(
      urls.map((url) => {
        return new Promise<void>((resolve) => {
          const buf = new Tone.ToneAudioBuffer();
          buf.load(url).then(() => {
            this._preloadedBuffers.set(url, buf);
            resolve();
          }).catch(() => {
            resolve();
          });
        });
      })
    );

    const startOnGesture = () => {
      this.initAudio();
      if (this._isInitialized && this._gestureCleanup) {
        this._gestureCleanup();
      }
    };
    window.addEventListener("pointerdown", startOnGesture);
    window.addEventListener("keydown", startOnGesture);

    this._gestureCleanup = () => {
      window.removeEventListener("pointerdown", startOnGesture);
      window.removeEventListener("keydown", startOnGesture);
    };

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.USER_GESTURE_REGISTERED, () => {
        this.initAudio();
        this.playConfirmSound();
        if (this._gestureCleanup) {
          this._gestureCleanup();
        }
      })
    );

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.UI_SFX_TICK, () => {
        this.playTickSound();
      })
    );

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.UI_SFX_CONFIRM, () => {
        this.playConfirmSound();
      })
    );

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.UI_SFX_REVEAL, () => {
        this.playRevealSound();
      })
    );

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.UI_SFX_DING, () => {
        this.playDingSound();
      })
    );

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.GAME_WIN, () => {
        this.playVictorySound();
        this.stopRatchet();
        this.clearActiveBugSounds();
      })
    );

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.PROJECTILE_IMPACT, (payload) => {
        if (payload && !payload.hitPlayer) {
          this.playWebSplat();
        }
      })
    );

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.PLAYER_DIED, () => {
        this.playPlayerDeathSounds();
        this.clearActiveBugSounds();
      })
    );

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.GAME_OVER, () => {
        this.playDefeatSound();
        this.stopRatchet();
        this.clearActiveBugSounds();
      })
    );

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.GAME_RESET, () => {
        this.stopRatchet();
        this.stopCrowdSounds();
        this.clearActiveBugSounds();
      })
    );

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.GAME_PAUSED, ({ isPaused }) => {
        if (isPaused) {
          this.stopRatchet();
        }
      })
    );

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.PLAYER_WALL_HIT, () => {
        this.playWebImpactSound();
      })
    );

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.PLAYER_LANDED, () => {
        this.playWebImpactSound();
      })
    );

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.PLAYER_DAMAGED, (payload) => {
        if (payload) {
          if (
            payload.source === "BUG_SPIKES" ||
            payload.source === "SPIKE_BUG_HEAD" ||
            payload.source === "HEALTH_BUG_SPIKES"
          ) {
            this.playTouchedSpike();
          } else if (
            payload.source === "PROJECTILE" ||
            payload.source === "PROJECTILE_STACK"
          ) {
            this.playWebHitPlayer();
          }
        }
      })
    );

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.WEAVER_DAMAGED, (payload) => {
        this.playSpiderSounds();
        this.playBossHit();
        if (payload && (
          payload.source === "HEALTH_BUG_SPIKES" ||
          payload.source === "HEALTH_BUG_PINBALL_SPIKES"
        )) {
          this.playTouchedSpike();
        }
      })
    );

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.WEAVER_BOUNCED, () => {
        this.playBossBoing();
        this.playBossAnnoyed();
      })
    );

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.WEAVER_STATE_CHANGE, ({ state }) => {
        if (state.startsWith("SHOCKWAVE")) {
          this.playBossAnnoyed();
        }
      })
    );

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.WEAVER_SHOOT, (payload) => {
        if (payload && !payload.isRelease) {
          this.playWebShot();
        }
      })
    );

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.WEAVER_DIED, () => {
        this.playBossDeath();
      })
    );

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.HEALTH_BUG_RUPTURED, (payload) => {
        this.playHealthBugRupture();
        if (payload && payload.bySpikes) {
          this.playTouchedSpike();
        }
      })
    );

    this._webBreakListener = () => {
      this.playWebBreak();
    };
    window.addEventListener("silk-web-break", this._webBreakListener);

    this._tracker.add(
      this.context.broker.subscribe(GameEvent.PLAYER_STATE_CHANGE, (payload) => {
        if (payload.state !== "WALL_STICKING") {
          this.stopTetherStretch();
        }
        if (
          payload.state === "LAUNCHING" &&
          payload.flingStage !== undefined &&
          (payload.flingStage === 2 || payload.flingStage === 3)
        ) {
          this.playFling();
        }
      })
    );
  }

  private async initAudio(): Promise<void> {
    if (this._isInitialized) return;
    try {
      await Tone.start();
      Tone.getDestination().volume.value = -6;

      this._synth = new Tone.Synth({
        oscillator: { type: "sine" },
        envelope: { attack: 0.005, decay: 0.1, sustain: 0.0, release: 0.1 }
      }).toDestination();

      this._filter = new Tone.Filter({
        type: "bandpass",
        Q: 3
      }).toDestination();

      this._noise = new Tone.Noise("white").connect(this._filter);

      const getPlayer = (url: string, loop = false, fadeIn = 0, fadeOut = 0) => {
        // Only build players for files that actually loaded: a Player given a
        // bare URL retries the fetch and throws an unhandled rejection if it's missing.
        const preloaded = this._preloadedBuffers.get(url);
        if (!preloaded) return null;
        return new Tone.Player({
          url: preloaded,
          loop,
          autostart: false,
          fadeIn,
          fadeOut
        }).toDestination();
      };

      this._ratchetPlayer = getPlayer("sfx/tether_ratchet.mp3", true, 0.05, 0.05);
      // sfx/web_impact.mp3 was never added to the repo; web hits use web_splat instead.
      this._webImpactPlayer = getPlayer("sfx/web_splat.mp3");
      this._spiderSoundsPlayer = getPlayer("sfx/boss_hit_spider_sounds.mp3");
      this._boingPlayer = getPlayer("sfx/boss_boing.mp3");
      this._webShotPlayer = getPlayer("sfx/web_shot.mp3");
      this._bossDeathPlayer = getPlayer("sfx/boss_death.mp3");
      this._healthBugRupturePlayer = getPlayer("sfx/health_bug_rupture.mp3");
      this._touchedSpikePlayer = getPlayer("sfx/touched_spike.mp3");
      this._flingPlayer = getPlayer("sfx/player_fling.mp3");
      this._crowdVictoryPlayer = getPlayer("sfx/crowd_victory.mp3", false, 0, 1.0);
      this._crowdDefeatPlayer = getPlayer("sfx/crowd_defeat.mp3", false, 0, 1.0);
      this._webBreakPlayer = getPlayer("sfx/web_break.mp3");
      this._webHitPlayerPlayer = getPlayer("sfx/web_hit_player.mp3");
      this._bossHitPlayer = getPlayer("sfx/boss_hit.mp3");
      this._playerDeathSlowmoPlayer = getPlayer("sfx/player_death_slowmo.mp3");
      this._playerDeathRumblePlayer = getPlayer("sfx/player_death_rumble.mp3");
      this._webSplatPlayer = getPlayer("sfx/web_splat.mp3");
      this._tetherStretchPlayer = getPlayer("sfx/stage3_tether_stretch.mp3", true, 0.05, 0.05);
      this._generalStretchPlayer = getPlayer("sfx/stage1-3_tether_stretch.mp3", true, 0.05, 0.05);
      this._bugVolumeBus = new Tone.Volume(-20).toDestination();
      this._bossAnnoyedPlayer = getPlayer("sfx/boss_annoyed.mp3");

      const rawCtx = Tone.context.rawContext as AudioContext;
      if (rawCtx) {
        this._ambienceEngine.start(rawCtx, rawCtx.destination);
      }

      this._isInitialized = true;
    } catch (e) {
      console.warn("Tone.js failed to initialize:", e);
    }
  }

  public update(dt: number): void {
    void dt;
    if (!this._isInitialized || !this._ratchetPlayer) return;

    // Process Health Bug Loops
    const hBugStore = this.context.stores.get<HealthBugComponent>("healthBug");
    if (hBugStore) {
      const activeIds = new Set<number>();
      for (const [id, hBug] of hBugStore.entries()) {
        if (hBug.state !== "DEAD") {
          activeIds.add(id);
          if (!this._activeBugSounds.has(id)) {
            const soundIndex = (this._bugSpawnCounter % 3) + 1;
            this._bugSpawnCounter++;
            const buffer = this._preloadedBuffers.get(`sfx/health_bug_fly_${soundIndex}.mp3`);
            if (buffer && this._bugVolumeBus) {
              const player = new Tone.Player(buffer);
              player.loop = true;
              player.connect(this._bugVolumeBus);
              player.start();
              this._activeBugSounds.set(id, { player, soundIndex });
            }
          }
        }
      }

      // Clean up recycled or dead bug loops
      for (const id of this._activeBugSounds.keys()) {
        if (!activeIds.has(id)) {
          const soundInfo = this._activeBugSounds.get(id);
          if (soundInfo) {
            soundInfo.player.stop();
            soundInfo.player.disconnect();
            soundInfo.player.dispose();
          }
          this._activeBugSounds.delete(id);
        }
      }
    }

    const tethers = this.context.stores.get<TetherComponent>("tether");
    const playerTether = tethers.get(this.context.refs.player);

    if (playerTether && playerTether.isAttached) {
      const velocityActive = playerTether.reelVelocity !== 0;
      const lengthChangeActive = Math.abs(playerTether.maxLength - this._lastMaxLength) > 0.001;
      const isCurrentlyReeling = velocityActive || lengthChangeActive;

      const isCurrentlyUnreeling = playerTether.maxLength > this._lastMaxLength + 0.005;
      const isStage3Tension = playerTether.tension >= 0.8;

      if (isCurrentlyUnreeling) {
        if (isStage3Tension) {
          if (this._isUnreelingGeneral) {
            this._isUnreelingGeneral = false;
            this.stopGeneralStretch();
          }
          if (!this._isUnreelingTetherStage3) {
            this._isUnreelingTetherStage3 = true;
            this.startTetherStage3Stretch();
          }
        } else {
          if (this._isUnreelingTetherStage3) {
            this._isUnreelingTetherStage3 = false;
            this.stopTetherStage3Stretch();
          }
          if (!this._isUnreelingGeneral) {
            this._isUnreelingGeneral = true;
            this.startGeneralStretch();
          }
        }
      } else {
        if (this._isUnreelingGeneral) {
          this._isUnreelingGeneral = false;
          this.stopGeneralStretch();
        }
        if (this._isUnreelingTetherStage3) {
          this._isUnreelingTetherStage3 = false;
          this.stopTetherStage3Stretch();
        }
      }

      this._lastMaxLength = playerTether.maxLength;

      if (isCurrentlyReeling) {
        if (!this._isReeling) {
          this._isReeling = true;
          this.startRatchet();
        }
      } else {
        if (this._isReeling) {
          this._isReeling = false;
          this.stopRatchet();
        }
      }
    } else {
      if (this._isReeling) {
        this._isReeling = false;
        this.stopRatchet();
      }
      if (this._isUnreelingGeneral) {
        this._isUnreelingGeneral = false;
        this.stopGeneralStretch();
      }
      if (this._isUnreelingTetherStage3) {
        this._isUnreelingTetherStage3 = false;
        this.stopTetherStage3Stretch();
      }
    }
  }

  private startRatchet(): void {
    if (this._isInitialized && this._ratchetPlayer && this._ratchetPlayer.loaded) {
      if (this._ratchetPlayer.state !== "started") {
        const randomOffset = RNG.next() * 6.0;
        this._ratchetPlayer.start(undefined, randomOffset);
      }
    }
  }

  private stopRatchet(): void {
    this._isReeling = false;
    if (this._ratchetPlayer && this._ratchetPlayer.state === "started") {
      this._ratchetPlayer.stop();
    }
  }

  private stopCrowdSounds(): void {
    if (this._isInitialized) {
      if (this._crowdVictoryPlayer && this._crowdVictoryPlayer.state === "started") {
        this._crowdVictoryPlayer.stop();
      }
      if (this._crowdDefeatPlayer && this._crowdDefeatPlayer.state === "started") {
        this._crowdDefeatPlayer.stop();
      }
    }
  }

  private playWithVariance(player: Tone.Player | null, detuneVar: number, volVar: number): void {
    if (!this._isInitialized || !player || !player.loaded) return;
    try {
      if (player.state === "started") {
        player.stop();
      }
      const cents = (RNG.next() - 0.5) * 2 * detuneVar * 0.75;
      player.playbackRate = Math.pow(2, cents / 1200);
      player.volume.value = (RNG.next() - 0.5) * 2 * volVar;
      player.start();
    } catch {
      // Defensive
    }
  }

  private playWebImpactSound(): void {
    const travStore = this.context.stores.get<TraversalStateComponent>("traversal");
    const pTrav = travStore.get(this.context.refs.player);
    const isWebTrapped = pTrav ? pTrav.isWebTrapped : false;

    if (isWebTrapped) {
      this.playWithVariance(this._webImpactPlayer, 200, 2);
    }
  }

  private _lastSynthStart = 0;

  /**
   * Monophonic Tone.Synth throws if two notes start at the same instant
   * (two UI cues in one frame, or a delayed note colliding with a new one).
   * Nudge each start just past the previous one and never let it escape.
   */
  private synthNote(note: string, duration: string, at?: number | string): void {
    if (!this._synth) return;
    const requested = typeof at === "number" ? at : Tone.now() + (typeof at === "string" ? parseFloat(at) || 0 : 0);
    const time = Math.max(requested, this._lastSynthStart + 0.005);
    this._lastSynthStart = time;
    try {
      this._synth.triggerAttackRelease(note, duration, time);
    } catch {
      // A dropped UI blip is better than an uncaught error.
    }
  }

  private playTickSound(): void {
    if (!this._isInitialized || !this._synth) return;
    try {
      this._synth.envelope.attack = 0.001;
      this._synth.envelope.decay = 0.04;
      this.synthNote("A5", "16n");
    } catch {
      // Defensive catch-all
    }
  }

  private playConfirmSound(): void {
    if (!this._isInitialized || !this._synth) return;
    try {
      this._synth.envelope.attack = 0.01;
      this._synth.envelope.decay = 0.15;
      this.synthNote("A4", "8n");
      setTimeout(() => {
        this.synthNote("E5", "8n");
      }, 80);
    } catch {
      // Defensive catch-all
    }
  }

  private playDingSound(): void {
    if (!this._isInitialized || !this._synth) return;
    try {
      this._synth.envelope.attack = 0.002;
      this._synth.envelope.decay = 0.25;
      this.synthNote("G6", "4n");
    } catch {
      // Defensive catch-all
    }
  }

  private playRevealSound(): void {
    if (!this._isInitialized || !this._noise || !this._filter || !this._synth) return;
    try {
      this._filter.frequency.setValueAtTime(150, Tone.now());
      this._filter.frequency.exponentialRampToValueAtTime(800, Tone.now() + 0.28);
      this._noise.start().stop("+0.28");

      this._synth.envelope.attack = 0.05;
      this._synth.envelope.decay = 0.3;
      this.synthNote("E5", "4n", "+0.05");
    } catch {
      // Defensive catch-all
    }
  }

  private playVictorySound(): void {
    if (this._isInitialized && this._crowdVictoryPlayer && this._crowdVictoryPlayer.loaded) {
      try {
        if (this._crowdVictoryPlayer.state === "started") {
          this._crowdVictoryPlayer.stop();
        }
        this._crowdVictoryPlayer.start();
      } catch {
        // Defensive catch-all
      }
    }
    if (!this._isInitialized || !this._synth) return;
    try {
      const now = Tone.now();
      const notes = ["C5", "E5", "G5", "C6", "E6"];
      notes.forEach((note, idx) => {
        this.synthNote(note, "8n", now + idx * 0.05);
      });
    } catch {
      // Defensive catch-all
    }
  }

  private playDefeatSound(): void {
    if (this._isInitialized && this._crowdDefeatPlayer && this._crowdDefeatPlayer.loaded) {
      try {
        if (this._crowdDefeatPlayer.state === "started") {
          this._crowdDefeatPlayer.stop();
        }
        this._crowdDefeatPlayer.start();
      } catch {
        // Defensive catch-all
      }
    }
    if (!this._isInitialized || !this._synth) return;
    try {
      const now = Tone.now();
      const notes = ["G3", "E3", "C3"];
      notes.forEach((note, idx) => {
        this.synthNote(note, "4n", now + idx * 0.25);
      });
    } catch {
      // Defensive catch-all
    }
  }

  private playSpiderSounds(): void {
    this.playWithVariance(this._spiderSoundsPlayer, 150, 1.5);
  }

  private playBossAnnoyed(): void {
    setTimeout(() => {
      if (this._isInitialized && this._bossAnnoyedPlayer) {
        this.playWithVariance(this._bossAnnoyedPlayer, 120, 1.5);
      }
    }, 500);
  }

  private playBossBoing(): void {
    this.playWithVariance(this._boingPlayer, 200, 2);
  }

  private playWebShot(): void {
    this.playWithVariance(this._webShotPlayer, 250, 2.5);
  }

  private playBossDeath(): void {
    this.playWithVariance(this._bossDeathPlayer, 50, 1);
  }

  private playHealthBugRupture(): void {
    this.playWithVariance(this._healthBugRupturePlayer, 150, 2);
  }

  private playTouchedSpike(): void {
    this.playWithVariance(this._touchedSpikePlayer, 100, 1.5);
  }

  private stopTetherStretch(): void {
    this._isUnreelingTetherStage3 = false;
    if (this._tetherStretchPlayer && this._tetherStretchPlayer.state === "started") {
      this._tetherStretchPlayer.stop();
    }
  }

  private startGeneralStretch(): void {
    if (this._isInitialized && this._generalStretchPlayer && this._generalStretchPlayer.loaded) {
      if (this._generalStretchPlayer.state !== "started") {
        this._generalStretchStartTime = Tone.now();
        const duration = this._generalStretchPlayer.buffer.duration || 1.0;
        const startOffset = this._generalStretchOffset % duration;
        this._generalStretchPlayer.start(undefined, startOffset);
      }
    }
  }

  private stopGeneralStretch(): void {
    if (this._generalStretchPlayer && this._generalStretchPlayer.state === "started") {
      const elapsed = Tone.now() - this._generalStretchStartTime;
      const duration = this._generalStretchPlayer.buffer.duration || 1.0;
      this._generalStretchOffset = (this._generalStretchOffset + elapsed) % duration;
      this._generalStretchPlayer.stop();
    }
  }

  private startTetherStage3Stretch(): void {
    if (this._isInitialized && this._tetherStretchPlayer && this._tetherStretchPlayer.loaded) {
      if (this._tetherStretchPlayer.state !== "started") {
        this._tetherStretchStartTime = Tone.now();
        const duration = this._tetherStretchPlayer.buffer.duration || 1.0;
        const startOffset = this._tetherStretchOffset % duration;
        this._tetherStretchPlayer.start(undefined, startOffset);
      }
    }
  }

  private stopTetherStage3Stretch(): void {
    if (this._tetherStretchPlayer && this._tetherStretchPlayer.state === "started") {
      const elapsed = Tone.now() - this._tetherStretchStartTime;
      const duration = this._tetherStretchPlayer.buffer.duration || 1.0;
      this._tetherStretchOffset = (this._tetherStretchOffset + elapsed) % duration;
      this._tetherStretchPlayer.stop();
    }
  }

  private clearActiveBugSounds(): void {
    this._activeBugSounds.forEach(({ player }) => {
      player.stop();
      player.disconnect();
      player.dispose();
    });
    this._activeBugSounds.clear();
  }

  private playWebSplat(): void {
    this.playWithVariance(this._webSplatPlayer, 120, 1.5);
  }

  private playPlayerDeathSounds(): void {
    this.playWithVariance(this._playerDeathSlowmoPlayer, 50, 1.0);
    this.playWithVariance(this._playerDeathRumblePlayer, 50, 1.0);
  }

  private playBossHit(): void {
    this.playWithVariance(this._bossHitPlayer, 120, 1.5);
  }

  private playWebHitPlayer(): void {
    this.playWithVariance(this._webHitPlayerPlayer, 120, 1.5);
  }

  private playWebBreak(): void {
    this.playWithVariance(this._webBreakPlayer, 120, 1.5);
  }

  private playFling(): void {
    this.playWithVariance(this._flingPlayer, 100, 1.5);
  }

  public dispose(): void {
    this._tracker.clear();
    this.stopRatchet();
    this._ambienceEngine.stop();
    this.clearActiveBugSounds();
    if (this._bugVolumeBus) {
      this._bugVolumeBus.dispose();
      this._bugVolumeBus = null;
    }
    if (this._gestureCleanup) {
      this._gestureCleanup();
    }
    if (this._synth) {
      this._synth.dispose();
      this._synth = null;
    }
    if (this._noise) {
      this._noise.dispose();
      this._noise = null;
    }
    if (this._filter) {
      this._filter.dispose();
      this._filter = null;
    }
    if (this._ratchetPlayer) {
      this._ratchetPlayer.dispose();
      this._ratchetPlayer = null;
    }
    if (this._webImpactPlayer) {
      this._webImpactPlayer.dispose();
      this._webImpactPlayer = null;
    }
    if (this._spiderSoundsPlayer) {
      this._spiderSoundsPlayer.dispose();
      this._spiderSoundsPlayer = null;
    }
    if (this._bossAnnoyedPlayer) {
      this._bossAnnoyedPlayer.dispose();
      this._bossAnnoyedPlayer = null;
    }
    if (this._boingPlayer) {
      this._boingPlayer.dispose();
      this._boingPlayer = null;
    }
    if (this._webShotPlayer) {
      this._webShotPlayer.dispose();
      this._webShotPlayer = null;
    }
    if (this._bossDeathPlayer) {
      this._bossDeathPlayer.dispose();
      this._bossDeathPlayer = null;
    }
    if (this._healthBugRupturePlayer) {
      this._healthBugRupturePlayer.dispose();
      this._healthBugRupturePlayer = null;
    }
    if (this._touchedSpikePlayer) {
      this._touchedSpikePlayer.dispose();
      this._touchedSpikePlayer = null;
    }
    if (this._flingPlayer) {
      this._flingPlayer.dispose();
      this._flingPlayer = null;
    }
    if (this._crowdVictoryPlayer) {
      this._crowdVictoryPlayer.dispose();
      this._crowdVictoryPlayer = null;
    }
    if (this._crowdDefeatPlayer) {
      this._crowdDefeatPlayer.dispose();
      this._crowdDefeatPlayer = null;
    }
    if (this._webBreakListener) {
      window.removeEventListener("silk-web-break", this._webBreakListener);
      this._webBreakListener = null;
    }
    if (this._generalStretchPlayer) {
      this._generalStretchPlayer.dispose();
      this._generalStretchPlayer = null;
    }
    if (this._tetherStretchPlayer) {
      this._tetherStretchPlayer.dispose();
      this._tetherStretchPlayer = null;
    }
    if (this._webSplatPlayer) {
      this._webSplatPlayer.dispose();
      this._webSplatPlayer = null;
    }
    if (this._playerDeathSlowmoPlayer) {
      this._playerDeathSlowmoPlayer.dispose();
      this._playerDeathSlowmoPlayer = null;
    }
    if (this._playerDeathRumblePlayer) {
      this._playerDeathRumblePlayer.dispose();
      this._playerDeathRumblePlayer = null;
    }
    if (this._bossHitPlayer) {
      this._bossHitPlayer.dispose();
      this._bossHitPlayer = null;
    }
    if (this._webHitPlayerPlayer) {
      this._webHitPlayerPlayer.dispose();
      this._webHitPlayerPlayer = null;
    }
    if (this._webBreakPlayer) {
      this._webBreakPlayer.dispose();
      this._webBreakPlayer = null;
    }
    this._preloadedBuffers.forEach((buf) => buf.dispose());
    this._preloadedBuffers.clear();
    this._isInitialized = false;
  }
}
