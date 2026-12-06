/**
 * Deterministic random streams (07 §4.11, T9). mulberry32 seeded from
 * SILK_SEED; `fork(label)` derives an independent stream per consumer
 * (decks, waves, music, ambience, particles) so adding draws in one domain
 * never shifts another. Use instead of Math.random() in gameplay, AI, spawns
 * and audio timing. Allocation-free after construction.
 */
import { SILK_SEED } from "../config/seed";

/** FNV-1a 32-bit hash of a label. */
function hashLabel(label: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < label.length; i++) {
    h ^= label.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export class SeededRng {
  private state: number;
  private readonly initialSeed: number;

  constructor(seed: number = SILK_SEED) {
    this.initialSeed = seed >>> 0;
    this.state = this.initialSeed;
  }

  /** The seed this stream started from. */
  public get seed(): number {
    return this.initialSeed;
  }

  /** Uniform in [0, 1). mulberry32. */
  public next(): number {
    let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Uniform in [min, max). */
  public range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  /** Integer in [min, max] (inclusive). */
  public int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  /** True with probability p. */
  public chance(p: number): boolean {
    return this.next() < p;
  }

  /** ±amount jitter. */
  public jitter(amount: number): number {
    return (this.next() * 2 - 1) * amount;
  }

  /** A random element (undefined for an empty array). */
  public pick<T>(items: ReadonlyArray<T>): T | undefined {
    return items.length === 0 ? undefined : items[Math.floor(this.next() * items.length)];
  }

  /** In-place Fisher–Yates shuffle. */
  public shuffle<T>(items: T[]): T[] {
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = items[i];
      items[i] = items[j];
      items[j] = tmp;
    }
    return items;
  }

  /** An independent stream derived from this stream's seed and a label. */
  public fork(label: string): SeededRng {
    return new SeededRng((this.initialSeed ^ hashLabel(label)) >>> 0);
  }

  /** Rewind to the initial seed (or a new one): deterministic restarts. */
  public reset(seed: number = this.initialSeed): void {
    this.state = seed >>> 0;
  }
}

/** The root stream. Prefer `rng("<domain>")` over drawing from it directly. */
export const rootRng = new SeededRng(SILK_SEED);

/** Convenience: an independent stream for a domain label, e.g. rng("weaver.decks"). */
export function rng(label: string): SeededRng {
  return rootRng.fork(label);
}
