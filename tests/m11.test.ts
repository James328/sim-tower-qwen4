import { describe, expect, it } from "vitest";
import { newGame, advance } from "../src/sim/game";
import { build, demolish, placeElevator } from "../src/sim/tower";
import { computeDemand } from "../src/sim/tenants";
import {
  EXTRAS,
  buyExtra,
  capMultAt,
  extrasAt,
  extraEffects,
  extrasFor,
} from "../src/sim/extras";
import { maintAt, stepBreakdowns } from "../src/sim/elevators";
import type { Difficulty } from "../src/sim/difficulty";
import type { GameState } from "../src/sim/types";

// M11 extras & services: relief coverage is spatial (radius services cover
// nearby floors only, radius-less ones cover the tower), the maintenance hub
// calms elevator breakdowns in range, and per-room extras are one-off
// purchases with small deterministic effects. Legacy saves (no extras field)
// keep working.

function tower(floors: number, difficulty: Difficulty = "sandbox"): GameState {
  const s = newGame(11, difficulty);
  s.cash = 500_000;
  s.stars = 5;
  for (let f = 0; f < floors; f++) {
    s.floors[f] = { cells: new Array(20).fill(null) };
    build(s, f, 5, "condo");
  }
  return s;
}

describe("coverage-range services", () => {
  it("a radius service only covers floors near it", () => {
    const s = tower(15);
    s.people.residents = 90; // 6 per floor, all floors populated
    build(s, 0, 2, "security"); // relief 3, radius 6
    const rep = computeDemand(s);
    // Floors 0..6 need 36 * (6/90) = 2.4 and get 3 → covered; above: nothing.
    for (let f = 0; f <= 6; f++) expect(rep.coverageByFloor[f]).toBeCloseTo(1, 6);
    for (let f = 7; f < 15; f++) expect(rep.coverageByFloor[f]).toBe(0);
    expect(rep.serviceMet).toBeCloseTo(7 / 15, 6);
  });

  it("a radius-less service covers the whole tower", () => {
    const s = tower(15);
    s.people.residents = 90;
    build(s, 0, 2, "security");
    build(s, 14, 2, "medical"); // relief 4, no radius
    const rep = computeDemand(s);
    for (let f = 0; f < 15; f++) expect(rep.coverageByFloor[f]).toBeCloseTo(1, 6);
    expect(rep.serviceMet).toBeCloseTo(1, 6);
  });

  it("coverage follows population, not floor count", () => {
    // Same station at the bottom; population low in one tower, high in the
    // other. The low tower's people sit inside the ±6 band, the high tower's
    // sit far above it.
    const low = tower(15);
    low.people.residents = 90;
    build(low, 0, 2, "security");
    for (let f = 10; f < 15; f++) demolish(low, f, 5); // people below
    const high = tower(15);
    high.people.residents = 90;
    build(high, 0, 2, "security");
    for (let f = 0; f < 10; f++) demolish(high, f, 5); // people above
    const repLow = computeDemand(low);
    const repHigh = computeDemand(high);
    expect(repLow.serviceMet).toBeGreaterThan(0.5);
    expect(repHigh.serviceMet).toBe(0);
  });

  it("an empty tower reports full coverage", () => {
    const s = tower(3);
    s.people.residents = 0;
    s.people.visitors = 0;
    s.people.guests = 0;
    const rep = computeDemand(s);
    expect(rep.serviceMet).toBe(1);
  });
});

describe("maintenance hub", () => {
  it("calms breakdowns within radius, not beyond", () => {
    const s = tower(12);
    expect(maintAt(s, 0)).toBe(1);
    build(s, 0, 2, "maintenance");
    expect(maintAt(s, 0)).toBeCloseTo(0.6, 6);
    expect(maintAt(s, 4)).toBeCloseTo(0.6, 6); // edge of radius
    expect(maintAt(s, 5)).toBe(1);
    build(s, 1, 2, "maintenance"); // second hub near floor 0
    expect(maintAt(s, 0)).toBeCloseTo(0.4, 6); // 0.36 floored at 0.4
  });

  it("forced breakdowns still fire with hubs around (rate overrides mult)", () => {
    const s = tower(5);
    build(s, 0, 2, "maintenance");
    placeElevator(s, 8, 0, 4, "standard");
    s.units[0].cars[0].pos = 0; // right next to the hub: rate × 0.6
    stepBreakdowns(s, 2); // 2 × 0.6 = 1.2 → certain
    expect(s.units[0].cars[0].outFor).toBeGreaterThan(0);
  });
});

describe("per-room extras", () => {
  it("every extra is well-formed and fits somewhere", () => {
    for (const e of EXTRAS) {
      expect(e.cost).toBeGreaterThan(0);
      expect(e.rooms.length).toBeGreaterThan(0);
      expect(e.name.length).toBeGreaterThan(0);
    }
    expect(extrasFor("lobby").some((e) => e.id === "pianist")).toBe(true);
    expect(extrasFor("condo").some((e) => e.id === "coffee")).toBe(false);
  });

  it("buying validates room fit, stars, cash and duplicates", () => {
    const s = tower(3, "normal");
    s.stars = 1;
    const r1 = buyExtra(s, 0, 5, "coffee"); // coffee doesn't fit a condo
    expect(r1.ok).toBe(false);
    const r2 = buyExtra(s, 0, 5, "plants");
    expect(r2.ok).toBe(true);
    expect(extrasAt(s, 0, 5)).toEqual(["plants"]);
    const afterBuy = s.cash;
    buyExtra(s, 0, 5, "plants"); // duplicate changes nothing
    expect(s.cash).toBe(afterBuy);
    // gym needs 3 stars
    build(s, 1, 5, "condo");
    expect(buyExtra(s, 1, 5, "gym").ok).toBe(false);
    s.stars = 3;
    expect(buyExtra(s, 1, 5, "gym").ok).toBe(true);
    s.cash = 0;
    expect(buyExtra(s, 2, 5, "walls").ok).toBe(false);
  });

  it("capMult raises that cell's demand supply", () => {
    const s = tower(1);
    demolish(s, 0, 5); // clear the condo (2x1: cols 5-6)
    build(s, 0, 5, "fastfood"); // 2x1: cols 5-6, anchor col 5
    const before = computeDemand(s).byKind.food.supply;
    expect(buyExtra(s, 0, 5, "coffee").ok).toBe(true);
    const after = computeDemand(s).byKind.food.supply;
    expect(after).toBeCloseTo(before * 1.15, 6);
    expect(capMultAt(s, 0, 5)).toBeCloseTo(1.15, 6);
    expect(capMultAt(s, 0, 6)).toBe(1);
  });

  it("stress cuts aggregate and cap; appeal caps too", () => {
    const s = tower(6);
    expect(extraEffects(s)).toEqual({ stressCut: 0, appealMult: 1 });
    for (let f = 0; f < 6; f++) buyExtra(s, f, 5, "plants"); // 6 × 0.4 = 2.4
    expect(extraEffects(s).stressCut).toBeCloseTo(2.4, 6);
    // Overstock: cut stays capped at 6.
    for (let f = 0; f < 6; f++) buyExtra(s, f, 5, "gym"); // +6 × 0.8 → capped
    expect(extraEffects(s).stressCut).toBe(6);
    // Pianist appeal multiplies but caps at 1.3 (5 × 1.06 ≈ 1.34 → 1.3).
    for (let c = 8; c <= 12; c++) build(s, 0, c, "lobby");
    for (let c = 8; c <= 12; c++) buyExtra(s, 0, c, "pianist");
    expect(extraEffects(s).appealMult).toBeCloseTo(1.3, 6);
  });

  it("demolishing a room takes its extras with it", () => {
    const s = tower(2);
    buyExtra(s, 0, 5, "plants");
    demolish(s, 0, 5);
    expect(extrasAt(s, 0, 5)).toEqual([]);
    expect(extraEffects(s).stressCut).toBe(0);
  });
});

describe("compat & determinism", () => {
  it("legacy saves without extras simulate unchanged", () => {
    const s = tower(4);
    const plain = JSON.parse(JSON.stringify(s)) as GameState;
    delete plain.floors[0].extras;
    expect(() => computeDemand(plain)).not.toThrow();
    expect(() => advance(plain)).not.toThrow();
  });

  it("a seeded run with extras and hubs is deterministic", () => {
    const run = (): string => {
      const s = tower(8);
      s.people.residents = 40;
      s.people.workers = 20;
      build(s, 0, 2, "security");
      build(s, 3, 2, "maintenance");
      buyExtra(s, 1, 5, "plants");
      buyExtra(s, 4, 5, "walls");
      for (let i = 0; i < 500; i++) advance(s);
      return JSON.stringify([s.people, s.cash, s.serviceMet, s.floors[1].extras]);
    };
    expect(run()).toBe(run());
  });
});