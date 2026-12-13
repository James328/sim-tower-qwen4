import { beforeEach, describe, expect, it } from "vitest";
import { newGame } from "../src/sim/game";
import {
  build,
  canBuild,
  cellAt,
  countCells,
  demolish,
  maxBuiltFloor,
  placeElevator,
  removeElevator,
  setCars,
  shaftAt,
  toggleStop,
} from "../src/sim/tower";
import type { GameState } from "../src/sim/types";

let s: GameState;
beforeEach(() => {
  s = newGame(1);
  s.cash = 1_000_000;
});

describe("tower construction", () => {
  it("builds rooms and deducts cash", () => {
    const res = build(s, 1, 3, "office");
    expect(res.ok).toBe(true);
    expect(cellAt(s, 1, 3)).toBe("office");
    expect(s.cash).toBe(1_000_000 - 900);
    expect(s.builtTypes).toContain("office");
  });

  it("rejects occupied cells, out of bounds and locked facilities", () => {
    build(s, 1, 3, "office");
    expect(canBuild(s, 1, 3, "condo").ok).toBe(false);
    expect(canBuild(s, 999, 3, "condo").ok).toBe(false);
    expect(canBuild(s, 1, 3, "cinema").ok).toBe(false); // needs 3★
    s.cash = 0;
    expect(canBuild(s, 2, 3, "office").ok).toBe(false);
  });

  it("enforces lobby/skylobby placement rules", () => {
    s.stars = 2;
    expect(canBuild(s, 1, 0, "lobby").ok).toBe(false);
    expect(build(s, 0, 0, "lobby").ok).toBe(true);
    expect(build(s, 3, 0, "skylobby").ok).toBe(false); // not a multiple of 15
    expect(build(s, 15, 0, "skylobby").ok).toBe(true);
  });

  it("respects underground rules", () => {
    s.stars = 2;
    expect(canBuild(s, -2, 3, "office").ok).toBe(false);
    expect(build(s, -2, 3, "parking").ok).toBe(true); // 2x1: cols 3-4
    expect(build(s, -2, 5, "medical").ok).toBe(true); // 2x1: cols 5-6
    expect(build(s, -2, 6, "medical").ok).toBe(false); // overlaps the first
  });

  it("demolishes with partial refund", () => {
    build(s, 1, 3, "office");
    const res = demolish(s, 1, 3);
    expect(res.ok).toBe(true);
    expect(cellAt(s, 1, 3)).toBe(null);
    expect(s.cash).toBe(1_000_000 - 900 + 270);
  });

  it("tracks maxBuiltFloor and countCells", () => {
    build(s, 0, 0, "lobby");
    build(s, 1, 0, "office");
    build(s, 1, 1, "office");
    build(s, 5, 0, "condo");
    expect(maxBuiltFloor(s)).toBe(5);
    expect(countCells(s, "office")).toBe(2);
  });
});

describe("elevators", () => {
  it("places a shaft spanning floors and blocks rooms in it", () => {
    const res = placeElevator(s, 5, -3, 10, "standard");
    expect(res.ok).toBe(true);
    expect(shaftAt(s, 5, 0)).toBeDefined();
    expect(shaftAt(s, 5, 11)).toBeUndefined();
    expect(canBuild(s, 4, 5, "office").ok).toBe(false);
  });

  it("enforces span limit, one unit per column and cost", () => {
    expect(placeElevator(s, 5, -3, 40, "standard").ok).toBe(false); // > 30 floors
    placeElevator(s, 5, -3, 10, "standard");
    expect(placeElevator(s, 5, 0, 5, "standard").ok).toBe(false);
    expect(placeElevator(s, 6, 0, 5, "express").ok).toBe(false); // needs 3★
  });

  it("adds and removes cars", () => {
    placeElevator(s, 5, 0, 10, "standard");
    const id = s.units[0].id;
    expect(setCars(s, id, 3).ok).toBe(true);
    expect(s.units[0].cars.length).toBe(3);
    expect(setCars(s, id, 5).ok).toBe(false);
    expect(setCars(s, id, 0).ok).toBe(false);
    expect(removeElevator(s, id).ok).toBe(true);
    expect(s.units.length).toBe(0);
  });

  it("toggleStop switches to custom stops within the span", () => {
    placeElevator(s, 5, 0, 10, "standard");
    const id = s.units[0].id;
    expect(s.units[0].stops.length).toBe(11); // full span by default
    toggleStop(s, id, 5);
    expect(s.units[0].customStops).toBe(true);
    expect(s.units[0].stops).not.toContain(5);
    toggleStop(s, id, 11); // outside span
    expect(s.units[0].stops.length).toBe(10);
  });
});
