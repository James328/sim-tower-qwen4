import { describe, expect, it } from "vitest";
import { makeRng, nextChance, nextFloat, nextInt, nextPick, nextRange } from "../src/sim/rng";

describe("rng", () => {
  it("is deterministic for the same seed", () => {
    const a = makeRng(42);
    const b = makeRng(42);
    for (let i = 0; i < 100; i++) expect(nextFloat(a)).toBe(nextFloat(b));
  });

  it("differs for different seeds", () => {
    const a = makeRng(1);
    const b = makeRng(2);
    const seqA = Array.from({ length: 10 }, () => nextFloat(a));
    const seqB = Array.from({ length: 10 }, () => nextFloat(b));
    expect(seqA).not.toEqual(seqB);
  });

  it("nextFloat stays in [0, 1)", () => {
    const rng = makeRng(7);
    for (let i = 0; i < 1000; i++) {
      const x = nextFloat(rng);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it("nextInt stays in [0, max)", () => {
    const rng = makeRng(9);
    for (let i = 0; i < 500; i++) {
      const x = nextInt(rng, 5);
      expect(Number.isInteger(x)).toBe(true);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(5);
    }
  });

  it("nextRange stays inclusive", () => {
    const rng = makeRng(11);
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const x = nextRange(rng, 3, 7);
      expect(x).toBeGreaterThanOrEqual(3);
      expect(x).toBeLessThanOrEqual(7);
      seen.add(x);
    }
    expect(seen.size).toBe(5); // all values reachable
  });

  it("nextChance approximates p", () => {
    const rng = makeRng(13);
    let hits = 0;
    const n = 4000;
    for (let i = 0; i < n; i++) if (nextChance(rng, 0.3)) hits++;
    expect(hits / n).toBeCloseTo(0.3, 1);
  });

  it("nextPick picks from the array", () => {
    const rng = makeRng(17);
    const arr = ["a", "b", "c"];
    for (let i = 0; i < 50; i++) expect(arr).toContain(nextPick(rng, arr));
  });
});
