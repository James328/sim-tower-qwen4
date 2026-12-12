import { beforeEach, describe, expect, it } from "vitest";
import { advance, newGame } from "../src/sim/game";
import { pushTrip } from "../src/sim/elevators";
import { build, placeElevator, toggleStop } from "../src/sim/tower";
import type { GameState } from "../src/sim/types";

let s: GameState;
beforeEach(() => {
  s = newGame(42);
  s.cash = 1_000_000;
  build(s, 0, 0, "lobby");
});

function totalWaiting(state: GameState): number {
  let n = 0;
  for (const key of Object.keys(state.requests)) {
    const r = state.requests[Number(key)];
    n += r.up.reduce((a, t) => a + t.count, 0) + r.down.reduce((a, t) => a + t.count, 0);
  }
  return n;
}
function totalLoad(state: GameState): number {
  return state.units.reduce((a, u) => a + u.cars.reduce((b, c) => b + c.load, 0), 0);
}

describe("elevator physics", () => {
  it("picks up a waiting trip and delivers it", () => {
    placeElevator(s, 10, 0, 5, "standard");
    pushTrip(s, 3, "down", 0, 5);
    for (let i = 0; i < 30; i++) advance(s);
    expect(totalWaiting(s)).toBe(0);
    expect(totalLoad(s)).toBe(0); // everyone delivered
    expect(s.avgWaitEwma).toBeGreaterThan(0);
  });

  it("boards up to capacity and splits across trips", () => {
    placeElevator(s, 10, 0, 5, "standard");
    pushTrip(s, 2, "down", 0, 45); // capacity 20 per car
    for (let i = 0; i < 60; i++) advance(s);
    expect(totalWaiting(s)).toBe(0);
  });

  it("frustrates trips the shaft never serves", () => {
    placeElevator(s, 10, 0, 3, "standard");
    toggleStop(s, s.units[0].id, 3); // serve only 0..2 (and 3 removed)
    pushTrip(s, 5, "down", 0, 10); // floor 5 outside the shaft entirely
    for (let i = 0; i < 100; i++) advance(s);
    expect(s.lifetime.frustrated).toBeGreaterThanOrEqual(10);
    expect(totalWaiting(s)).toBe(0);
  });

  it("cars stay within their span", () => {
    placeElevator(s, 10, 1, 4, "standard");
    pushTrip(s, 2, "down", 1, 3);
    pushTrip(s, 4, "down", 1, 3);
    for (let i = 0; i < 40; i++) {
      advance(s);
      for (const car of s.units[0].cars) {
        expect(car.pos).toBeGreaterThanOrEqual(1);
        expect(car.pos).toBeLessThanOrEqual(4);
      }
    }
    expect(totalWaiting(s)).toBe(0);
  });
});

describe("trip generation", () => {
  it("generates trips from a populated tower", () => {
    build(s, 1, 0, "condo");
    s.people.residents = 120;
    placeElevator(s, 10, 0, 3, "standard");
    let peak = 0;
    for (let i = 0; i < 50; i++) {
      advance(s);
      peak = Math.max(peak, totalWaiting(s) + totalLoad(s));
    }
    expect(peak).toBeGreaterThan(0);
  });
});
