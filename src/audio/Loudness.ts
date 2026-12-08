/** Level helpers and loudness normalization (05 §8.2 slider curve, §8.8). */
import { AUDIO } from "../core/config/audio";

export function dbToGain(db: number): number {
  return db <= -100 ? 0 : Math.pow(10, db / 20);
}

export function gainToDb(g: number): number {
  return g <= 0 ? -Infinity : 20 * Math.log10(g);
}

/** Settings slider (0..1) to dB: 40·log10(v), 50% = −12 dB, 0 = silent. */
export function sliderToDb(v: number): number {
  return v <= 0.0001 ? -Infinity : 40 * Math.log10(Math.min(1, v));
}

/**
 * RMS (dB) of the loudest `windowS` window of a buffer (all channels mixed),
 * O(n) with a running sum of squares.
 */
export function loudestWindowRmsDb(buffer: AudioBuffer, windowS: number = AUDIO.NORM_WINDOW_S): number {
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const n = ch0.length;
  if (n === 0) return -100;
  const win = Math.max(1, Math.min(n, Math.floor(windowS * buffer.sampleRate)));
  let sum = 0;
  let best = 0;
  for (let i = 0; i < n; i++) {
    const s = ch1 ? 0.5 * (ch0[i] + ch1[i]) : ch0[i];
    sum += s * s;
    if (i >= win) {
      const o = ch1 ? 0.5 * (ch0[i - win] + ch1[i - win]) : ch0[i - win];
      sum -= o * o;
    }
    if (i >= win - 1 && sum > best) best = sum;
  }
  const rms = Math.sqrt(Math.max(0, best) / win);
  return rms > 0 ? 20 * Math.log10(rms) : -100;
}

/** Linear gain that brings a buffer's loudest window to unity (−12 dBFS RMS), capped at +12 dB. */
export function normGainFor(buffer: AudioBuffer): number {
  const rmsDb = loudestWindowRmsDb(buffer);
  if (rmsDb <= -90) return 1;
  return dbToGain(Math.min(12, AUDIO.UNITY_RMS_DB - rmsDb));
}
