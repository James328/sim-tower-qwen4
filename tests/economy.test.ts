import { beforeEach, describe, expect, it } from "vitest";
import { applyDay } from "../src/sim/economy";
import { newGame } from "../src/sim/game";
import { build, placeElevator, setCars } from "../src/sim/tower";
import type { GameState } from "../src/sim/types";

let s: GameState;
beforeEach(() => {
  s = newGame(1);
  s.cash = 1_000_000;
});

describe("economy", () => {
  it("charges rent and office income per person per day", () => {
    build(s, 1, 0, "condo");
    build(s, 1, 1, "office");
    s.people.residents = 10;
    s.people.workers = 20;
    applyDay(s);
    expect(s.dayStats.rent).toBe(60); // 10 * 6.0
    expect(s.dayStats.office).toBe(80); // 20 * 4.0
  });

  it("earns tickets capped by demand", () => {
    build(s, 1, 0, "fastfood"); // 2x1, cap 180, ticket 1.8
    s.people.residents = 400; // food demand = 400*0.9 = 360 > 180 cap
    applyDay(s);
    expect(s.dayStats.tickets).toBeCloseTo(180 * 1.8, 6);
  });

  it("counts cell upkeep and per-car elevator upkeep", () => {
    build(s, 1, 0, "office"); // upkeep 26
    placeElevator(s, 5, 0, 5, "standard");
    setCars(s, s.units[0].id, 2); // 2 * 45 = 90
    s.people.residents = 0;
    s.people.workers = 0;
    applyDay(s);
    expect(s.dayStats.upkeep).toBe(26 + 90);
    expect(s.dayStats.elevatorUpkeep).toBe(90);
  });

  it("applies net cash and tracks bankruptcy days", () => {
    s.cash = 100;
    applyDay(s); // empty tower: upkeep 0, income 0 -> cash stays 100
    expect(s.bankruptDays).toBe(0);
    s.cash = -50;
    applyDay(s);
    expect(s.bankruptDays).toBe(1);
    s.bankruptDays = 29;
    s.cash = -50;
    applyDay(s);
    expect(s.flags.over).toBe(true);
    expect(s.notices.some((n) => n.kind === "over")).toBe(true);
  });

  it("hotel guests pay the guest rate", () => {
    build(s, 2, 0, "hotel");
    s.people.guests = 5;
    applyDay(s);
    expect(s.dayStats.hotel).toBe(45); // 5 * 9.0
  });
});
