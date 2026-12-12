import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { advanceDays, newGame } from "../src/sim/game";
import { addEffect, hasEffect, initialEventNext, pruneEffects } from "../src/sim/effects";
import { computeGreen } from "../src/sim/green";
import { checkDayEvents } from "../src/sim/events";
import { clearSave, loadGame, saveGame } from "../src/sim/save";
import { energySeasonMult, footfallMult, seasonOf } from "../src/sim/seasons";
import { build } from "../src/sim/tower";
import type { GameState } from "../src/sim/types";

// M5 seasons & the wider event pool: the calendar is pure and wraps yearly,
// seasons bend energy load and footfall, timed effects discount/inflate, and
// the new event kinds fire on a seeded cooldown without breaking determinism.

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

function tower(seed = 4242): GameState {
  const s = newGame(seed);
  s.stars = 2;
  s.cash = 200_000;
  return s;
}

function officeTower(seed?: number): GameState {
  const s = tower(seed);
  expect(build(s, 0, 0, "lobby").ok).toBe(true);
  for (let f = 1; f <= 2; f++) for (let c = 0; c < 10; c++) expect(build(s, f, c, "office").ok).toBe(true);
  return s;
}

// Put the clock on a given in-game day.
function setDay(s: GameState, day: number): void {
  s.tick = (day - 1) * 48;
}

describe("seasons", () => {
  it("the calendar wraps yearly and marks festival days", () => {
    const s = newGame(1);
    setDay(s, 1);
    expect(seasonOf(s)).toEqual({ name: "Spring", dayInSeason: 1, festival: false });
    setDay(s, 15);
    expect(seasonOf(s).festival).toBe(true);
    setDay(s, 30);
    expect(seasonOf(s)).toEqual({ name: "Spring", dayInSeason: 30, festival: false });
    setDay(s, 31);
    expect(seasonOf(s).name).toBe("Summer");
    setDay(s, 91);
    expect(seasonOf(s).name).toBe("Winter");
    setDay(s, 121);
    expect(seasonOf(s).name).toBe("Spring");
  });

  it("winter heats and summer cools the grid load", () => {
    expect(energySeasonMult("Winter")).toBe(1.25);
    expect(energySeasonMult("Summer")).toBe(1.2);
    expect(energySeasonMult("Spring")).toBe(1);
    expect(energySeasonMult("Autumn")).toBe(1);

    const s = officeTower();
    const spring = computeGreen(s).energyLoad;
    setDay(s, 91); // winter day 1
    expect(computeGreen(s).energyLoad).toBeCloseTo(spring * 1.25, 6);
    setDay(s, 31); // summer day 1
    expect(computeGreen(s).energyLoad).toBeCloseTo(spring * 1.2, 6);
  });

  it("footfall follows the weather and the festival", () => {
    const s = newGame(1);
    setDay(s, 31);
    expect(footfallMult(seasonOf(s))).toBeCloseTo(1.15, 6);
    setDay(s, 45); // summer festival day
    expect(footfallMult(seasonOf(s))).toBeCloseTo(1.15 * 1.3, 6);
    setDay(s, 91);
    expect(footfallMult(seasonOf(s))).toBeCloseTo(0.85, 6);
    setDay(s, 5);
    expect(footfallMult(seasonOf(s))).toBe(1);
  });
});

describe("timed effects", () => {
  it("a boom discounts construction and expires", () => {
    const s = tower();
    expect(hasEffect(s, "boom")).toBe(false);
    addEffect(s, "boom", 12);
    expect(hasEffect(s, "boom")).toBe(true);
    const before = s.cash;
    expect(build(s, 0, 5, "office").ok).toBe(true);
    expect(before - s.cash).toBe(675); // 900 * 0.75
    s.tick = (1 + 12) * 48; // past the window
    pruneEffects(s);
    expect(hasEffect(s, "boom")).toBe(false);
  });

  it("a bust inflates upkeep at the rollover", () => {
    const s = officeTower();
    addEffect(s, "bust", 10);
    advanceDays(s, 1);
    // lobby 18 + 20 offices * 26 = 538, x1.25 rounded.
    expect(s.dayStats.upkeep).toBe(Math.round(538 * 1.25));
  });

  it("effects prune at the rollover", () => {
    const s = officeTower();
    addEffect(s, "strike", 2);
    advanceDays(s, 1);
    expect(s.effects.length).toBe(1);
    advanceDays(s, 2);
    expect(s.effects.length).toBe(0);
  });
});

describe("the wider event pool", () => {
  function yearRun(seed: number): GameState {
    const s = officeTower(seed);
    for (let d = 0; d < 365; d++) advanceDays(s, 1);
    return s;
  }

  it("a year brings festivals, inspections, strikes, booms, busts and celebrities", () => {
    const s = yearRun(555);
    const texts = s.notices.map((n) => n.text);
    const joined = texts.join("\n");
    expect(joined).toMatch(/Festival day/);
    expect(joined).toMatch(/City inspection/);
    expect(joined).toMatch(/strike/);
    expect(joined).toMatch(/Construction boom/);
    expect(joined).toMatch(/Market bust/);
    expect(joined).toMatch(/celebrity/i);
  });

  it("a viral tower goes viral", () => {
    const s = tower();
    s.stars = 3;
    s.cash = 200_000;
    expect(build(s, 0, 0, "lobby").ok).toBe(true);
    expect(build(s, 0, 1, "cinema").ok).toBe(true);
    for (let d = 0; d < 200; d++) advanceDays(s, 1);
    expect(s.notices.some((n) => /Viral moment/.test(n.text))).toBe(true);
  });

  it("the pool is deterministic: same seed, same year", () => {
    const a = yearRun(777);
    const b = yearRun(777);
    expect(a.notices).toEqual(b.notices);
    expect(a.cash).toBe(b.cash);
    expect(a.rngS).toBe(b.rngS);
  });

  it("event cooldowns start calm and are stored per kind", () => {
    const s = newGame(3);
    expect(s.eventNext).toEqual(initialEventNext());
    checkDayEvents(s); // day 1: nothing is due yet
    expect(s.notices).toEqual([]);
    s.tick = 19 * 48; // day 20: inspections open
    checkDayEvents(s);
    expect(s.notices.some((n) => /City inspection/.test(n.text))).toBe(true);
    expect(s.eventNext.inspection!).toBeGreaterThan(20);
  });
});

describe("save compatibility", () => {
  it("pre-M5 saves load with default effects and cooldowns", () => {
    const s = officeTower();
    advanceDays(s, 1);
    saveGame(s);
    const loaded = loadGame()!;
    delete (loaded as { effects?: unknown }).effects;
    delete (loaded as { eventNext?: unknown }).eventNext;
    saveGame(loaded);
    const old = loadGame()!;
    expect(old.effects).toEqual([]);
    expect(old.eventNext).toEqual(initialEventNext());
    expect(() => advanceDays(old, 1)).not.toThrow();
  });
});