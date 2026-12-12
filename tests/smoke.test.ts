import { describe, expect, it } from "vitest";
import { advance, advanceDays, newGame } from "../src/sim/game";
import { build, placeElevator, setCars } from "../src/sim/tower";
import type { GameState } from "../src/sim/types";

// Builds a small but functioning tower: lobby, shaft, housing, offices,
// food/shopping, and basic services. Returns a fresh state each call.
function buildStarterTower(seed: number): GameState {
  const s = newGame(seed);
  s.cash = 500_000;
  build(s, 0, 0, "lobby");
  placeElevator(s, 10, 0, 9, "standard");
  setCars(s, s.units[0].id, 2);
  // housing floors 1-3
  for (let f = 1; f <= 3; f++)
    for (let c = 0; c <= 4; c++) build(s, f, c, "condo");
  // offices floor 4
  for (let c = 0; c <= 4; c++) build(s, 4, c, "office");
  // amenities + services
  build(s, 1, 6, "fastfood");
  build(s, 2, 6, "shop");
  build(s, -1, 0, "cleaning");
  build(s, -1, 1, "security");
  return s;
}

function assertSane(s: GameState): void {
  expect(Number.isFinite(s.cash)).toBe(true);
  expect(Number.isFinite(s.people.residents)).toBe(true);
  expect(Number.isFinite(s.people.stress)).toBe(true);
  expect(s.people.stress).toBeGreaterThanOrEqual(0);
  expect(s.people.stress).toBeLessThanOrEqual(100);
  expect(s.demandMet).toBeGreaterThanOrEqual(0);
  expect(s.demandMet).toBeLessThanOrEqual(1);
  for (const key of Object.keys(s.requests)) {
    for (const t of [...s.requests[Number(key)].up, ...s.requests[Number(key)].down]) {
      expect(Number.isFinite(t.count)).toBe(true);
      expect(t.count).toBeGreaterThanOrEqual(0);
    }
  }
}

describe("smoke game", () => {
  it("runs 60 days without crashing and grows a population", () => {
    const s = buildStarterTower(7);
    advanceDays(s, 60);
    assertSane(s);
    expect(s.tick).toBe(60 * 48);
    expect(s.people.residents).toBeGreaterThan(0);
    expect(s.people.workers).toBeGreaterThan(0);
    expect(s.lifetime.earned).toBeGreaterThan(0);
    expect(s.flags.over).toBe(false);
  });

  it("is fully deterministic: same seed, same inputs, same outcome", () => {
    const a = buildStarterTower(123);
    const b = buildStarterTower(123);
    advanceDays(a, 30);
    advanceDays(b, 30);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("different seeds diverge", () => {
    const a = buildStarterTower(1);
    const b = buildStarterTower(2);
    advanceDays(a, 10);
    advanceDays(b, 10);
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(b));
  });

  it("save -> load -> continue matches unbroken run", () => {
    const a = buildStarterTower(9);
    advanceDays(a, 10);
    // serialize through JSON the way save.ts does
    const json = JSON.stringify({ version: 1, state: a });
    const b = JSON.parse(json).state as GameState;
    advanceDays(a, 20);
    advanceDays(b, 20);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });

  it("advance() is a no-op after game over", () => {
    const s = buildStarterTower(3);
    s.flags.over = true;
    const before = JSON.stringify(s);
    advance(s);
    expect(JSON.stringify(s)).toBe(before);
  });
});
