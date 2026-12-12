import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { advanceDays, newGame } from "../src/sim/game";
import { difficultyDef } from "../src/sim/difficulty";
import { checkDayEvents } from "../src/sim/events";
import {
  computeGreen,
  ecoTier,
  ENERGY_PRICE,
  GRID_ALLOWANCE,
  WATER_MAINS,
  WATER_PRICE,
} from "../src/sim/green";
import { greenStressTerm } from "../src/sim/tenants";
import { starReady } from "../src/sim/progression";
import { clearSave, loadGame, saveGame } from "../src/sim/save";
import { build } from "../src/sim/tower";
import type { GameState } from "../src/sim/types";

// M4 green systems: energy/water capacity vs. load, the grid premium, the eco
// rating (and its star gate), green grants, and save compatibility. Everything
// is derived from GameState — these tests pin the arithmetic.

// Minimal localStorage stub (vitest runs in a node environment).
class MemStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.has(k) ? this.map.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

beforeEach(() => {
  (globalThis as { localStorage?: unknown }).localStorage = new MemStorage();
});
afterEach(() => {
  clearSave();
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

// A funded 2★ free-build state: green facilities are 2★ unlocks.
function tower(seed = 4242): GameState {
  const s = newGame(seed);
  s.stars = 2;
  s.cash = 200_000;
  return s;
}

function put(s: GameState, floor: number, col: number, id: string): void {
  expect(build(s, floor, col, id).ok, `${id} @ ${floor},${col}`).toBe(true);
}

// Lobby + a 10×2 office block: energy load 1 + 20·2 = 41 vs. the free
// allowance of 30 → a shortfall of 11 units.
function officeTower(seed?: number): GameState {
  const s = tower(seed);
  put(s, 0, 0, "lobby");
  for (let f = 1; f <= 2; f++) for (let c = 0; c < 10; c++) put(s, f, c, "office");
  return s;
}

describe("green systems", () => {
  it("an empty tower is grey and pays nothing", () => {
    const s = tower();
    const g = computeGreen(s);
    expect(g.eco).toBe(0);
    expect(ecoTier(g.eco)).toBe("Grey");
    expect(g.energyShort).toBe(0);
    expect(g.waterShort).toBe(0);
    expect(g.energyCost + g.waterCost).toBe(0);
    expect(greenStressTerm(s)).toBe(0);
  });

  it("green facilities unlock at 2★", () => {
    const s = newGame(7); // 1★ start
    for (const id of ["solar", "vgarden", "waterrec", "wasteproc"]) {
      expect(build(s, 0, 5, id).ok, id).toBe(false);
    }
    s.stars = 2;
    for (const [i, id] of ["solar", "vgarden", "waterrec", "wasteproc"].entries()) {
      expect(build(s, 0, 5 + i, id).ok, id).toBe(true);
    }
  });

  it("energy shortfall is billed at the grid price, solar closes it", () => {
    const s = officeTower();
    const g = computeGreen(s);
    expect(g.energyLoad).toBe(1 + 20 * 2);
    expect(g.energySupply).toBe(GRID_ALLOWANCE);
    expect(g.energyShort).toBe(g.energyLoad - GRID_ALLOWANCE);
    expect(g.energyCost).toBe(g.energyShort * ENERGY_PRICE);

    put(s, 0, 1, "solar"); // +12 generation covers the 11-unit gap
    const g2 = computeGreen(s);
    expect(g2.energyShort).toBe(0);
    expect(g2.energyCost).toBe(0);
  });

  it("population draws water; recyclers raise the cap", () => {
    const s = tower();
    s.people.residents = 800;
    s.people.workers = 400;
    const g = computeGreen(s);
    expect(g.waterCap).toBe(WATER_MAINS);
    expect(g.waterLoad).toBeCloseTo(800 * 0.05 + 400 * 0.04, 6);
    expect(g.waterShort).toBeCloseTo(g.waterLoad - WATER_MAINS, 6);
    expect(g.waterCost).toBeCloseTo(g.waterShort * WATER_PRICE, 6);

    put(s, 0, 1, "waterrec"); // +30 capacity
    const g2 = computeGreen(s);
    expect(g2.waterCap).toBe(WATER_MAINS + 30);
    expect(g2.waterShort).toBe(0);
    expect(g2.waterCost).toBe(0);
  });

  it("day rollover records the premium and the ledger balances", () => {
    const s = officeTower();
    const before = s.cash;
    const predicted = computeGreen(s).energyCost + computeGreen(s).waterCost;
    advanceDays(s, 1);
    expect(s.dayStats.green).toBeCloseTo(predicted, 6);
    const d = s.dayStats;
    const net = d.rent + d.office + d.hotel + d.tickets - d.upkeep - (d.green ?? 0);
    expect(s.cash).toBeCloseTo(before + net, 6);
  });

  it("the stress term rises with shortfalls and vanishes when covered", () => {
    const s = officeTower();
    const mult = difficultyDef(s).stressMult;
    const frac = computeGreen(s).energyShort / computeGreen(s).energyLoad;
    expect(greenStressTerm(s)).toBeCloseTo(100 * mult * 0.01 * frac, 6);

    put(s, 0, 1, "solar");
    expect(greenStressTerm(s)).toBe(0);

    // Water draws add their own (heavier) term.
    s.people.residents = 2000;
    const wf = Math.min(1, computeGreen(s).waterShort / computeGreen(s).waterLoad);
    expect(greenStressTerm(s)).toBeCloseTo(100 * mult * 0.03 * wf, 6);
  });

  it("the eco rating climbs with green cells and gates 4★", () => {
    const s = officeTower();
    const ecoGrey = computeGreen(s).eco;
    put(s, 0, 1, "solar");
    put(s, 0, 2, "solar");
    put(s, 0, 3, "vgarden");
    const ecoGreen = computeGreen(s).eco;
    expect(ecoGreen).toBeGreaterThan(ecoGrey);
    expect(ecoTier(ecoGreen)).not.toBe("Grey");

    // 4★ needs eco 35: same tower, one star short, everything else met.
    const t = officeTower();
    t.stars = 3;
    t.people.residents = 2000;
    t.demandMet = 0.55;
    t.builtTypes = Array.from({ length: 10 }, (_, i) => `type${i}`);
    expect(computeGreen(t).eco).toBeLessThan(35);
    expect(starReady(t)).toBe(false);
    put(t, 0, 1, "solar"); // tiny tower: one green cell = full green share
    expect(computeGreen(t).eco).toBeGreaterThanOrEqual(35);
    expect(starReady(t)).toBe(true);
  });

  it("eco 30+ towers hear from the city — deterministically", () => {
    const mk = (): GameState => {
      const s = officeTower(99);
      put(s, 0, 1, "solar");
      put(s, 0, 2, "solar");
      put(s, 0, 3, "vgarden");
      return s;
    };
    expect(computeGreen(mk()).eco).toBeGreaterThanOrEqual(30);

    const run = (days: number): GameState => {
      const s = mk();
      for (let i = 0; i < days; i++) checkDayEvents(s);
      return s;
    };
    const a = run(300);
    const b = run(300);
    // Same seed → same notices, same cash. Grants and awards both pay out.
    expect(a.notices).toEqual(b.notices);
    expect(a.cash).toBe(b.cash);
    expect(a.cash).toBeGreaterThan(mk().cash);
    for (const n of a.notices) {
      expect(n.kind).toBe("good");
      expect(n.text).toMatch(/Green grant|Eco award/);
    }

    // A grey tower never hears from the city.
    const grey = officeTower(99);
    for (let i = 0; i < 300; i++) checkDayEvents(grey);
    expect(grey.notices).toEqual([]);
    expect(grey.cash).toBe(officeTower(99).cash);
  });

  it("pre-M4 saves (no green field) load and settle fine", () => {
    const s = officeTower();
    advanceDays(s, 1);
    saveGame(s);
    // Simulate a save from before M4: the derived green field is simply absent.
    const loaded = loadGame()!;
    delete (loaded.dayStats as { green?: number }).green;
    saveGame(loaded);
    const old = loadGame()!;
    expect(old.dayStats.green).toBeUndefined();
    expect(() => advanceDays(old, 1)).not.toThrow();
    expect(typeof old.dayStats.green).toBe("number");
    expect(computeGreen(old).eco).toBeGreaterThan(0);
  });
});