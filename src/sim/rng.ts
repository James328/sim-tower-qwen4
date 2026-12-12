// Deterministic seeded RNG (mulberry32). The whole simulation must be a pure
// function of (initial state, seed) so daily challenges and save/load replays
// stay reproducible. Never use Math.random() inside sim/.
export interface Rng {
  s: number;
}

export function makeRng(seed: number): Rng {
  return { s: seed >>> 0 };
}

export function rngState(rng: Rng): number {
  return rng.s;
}

export function setRngState(rng: Rng, s: number): void {
  rng.s = s >>> 0;
}

// mulberry32 core: returns a float in [0, 1).
export function nextFloat(rng: Rng): number {
  rng.s = (rng.s + 0x6d2b79f5) >>> 0;
  let t = rng.s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// Integer in [0, max).
export function nextInt(rng: Rng, max: number): number {
  return Math.floor(nextFloat(rng) * max);
}

// Integer in [min, max] inclusive.
export function nextRange(rng: Rng, min: number, max: number): number {
  return min + nextInt(rng, max - min + 1);
}

// True with probability p.
export function nextChance(rng: Rng, p: number): boolean {
  return nextFloat(rng) < p;
}

// Pick a random element.
export function nextPick<T>(rng: Rng, arr: readonly T[]): T {
  return arr[nextInt(rng, arr.length)];
}