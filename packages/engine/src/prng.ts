import type { PrngState } from "./types.js";

/**
 * Deterministic 32-bit PRNG (Mulberry32) with explicit serializable state.
 * Persisting `state` in world/state.json ensures every tick is reproducible.
 */
export function createPrngState(seed: number): PrngState {
  const normalized = seed >>> 0;
  return {
    algorithm: "mulberry32",
    seed: normalized,
    state: normalized,
  };
}

export function nextRandom(prng: PrngState): { value: number; next: PrngState } {
  const nextState = (prng.state + 0x6d2b79f5) >>> 0;
  let t = Math.imul(nextState ^ (nextState >>> 15), 1 | nextState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return {
    value,
    next: {
      algorithm: "mulberry32",
      seed: prng.seed,
      state: nextState,
    },
  };
}
