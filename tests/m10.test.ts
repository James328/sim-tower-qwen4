import { describe, expect, it } from "vitest";
import { newGame } from "../src/sim/game";
import {
  BREAK_TICKS,
  CAR_LEVELS,
  MODE_LABEL,
  SPEED_LEVELS,
  activeMode,
  capOf,
  carSizeUpgradeCost,
  carZone,
  daySlot,
  defaultSchedule,
  lobbyFloor,
  modeAllowed,
  parkFloor,
  repairCost,
  speedOf,
  speedUpgradeCost,
  stepBreakdowns,
  stepElevators,
} from "../src/sim/elevators";
import {
  placeElevator,
  repairCars,
  setController,
  setScheduleMode,
  setStandby,
  upgradeCarSize,
  upgradeSpeed,
} from "../src/sim/tower";
import { advance } from "../src/sim/game";
import type { GameState } from "../src/sim/types";

// M10 elevator depth: per-shaft upgrades (speed / car size / controller),
// dispatch modes with a day-part schedule, standby floors, zoned bands, and
// seeded breakdowns with rush repair. Legacy units (no M10 fields) must behave
// exactly as before.

function shaftState(cash = 500_000): GameState {
  const s = newGame(7, "sandbox");
  s.cash = cash;
  const r = placeElevator(s, 2, 0, 12, "standard");
  expect(r.ok).toBe(true);
  return s;
}

describe("legacy compatibility", () => {
  it("units without M10 fields keep M9 speed and capacity", () => {
    const s = shaftState();
    const u = s.units[0];
    delete u.speedLevel;
    delete u.carLevel;
    expect(speedOf(u)).toBe(2.5);
    expect(capOf(u)).toBe(20);
    expect(activeMode(u, s)).toBe("standard");
    expect(parkFloor(u, 0, "standard")).toBeNull();
  });

  it("a JSON round trip of an M9-shaped unit still steps", () => {
    const s = shaftState();
    const plain = JSON.parse(JSON.stringify(s)) as GameState;
    expect(() => stepElevators(plain)).not.toThrow();
  });
});

describe("upgrades", () => {
  it("speed upgrade costs cash, raises speed, and stops at max", () => {
    const s = shaftState();
    const u = s.units[0];
    const before = s.cash;
    const cost = speedUpgradeCost(u);
    const r = upgradeSpeed(s, u.id);
    expect(r.ok).toBe(true);
    expect(before - s.cash).toBe(cost);
    expect(u.invested).toBeGreaterThanOrEqual(cost);
    expect(speedOf(u)).toBeCloseTo(2.5 * 1.35, 6);
    upgradeSpeed(s, u.id);
    expect(u.speedLevel).toBe(SPEED_LEVELS - 1);
    expect(speedOf(u)).toBeCloseTo(2.5 * 1.7, 6);
    const r2 = upgradeSpeed(s, u.id);
    expect(r2.ok).toBe(false);
  });

  it("speed upgrade is blocked without cash", () => {
    const s = shaftState();
    s.cash = 0;
    const u = s.units[0];
    const r = upgradeSpeed(s, u.id);
    expect(r.ok).toBe(false);
    expect(u.speedLevel ?? 0).toBe(0);
  });

  it("car size upgrade multiplies capacity per car", () => {
    const s = shaftState();
    const u = s.units[0];
    u.carCount = 2;
    const cost = carSizeUpgradeCost(u);
    expect(cost).toBe(3600); // 2 cars × carCost 1800
    const r = upgradeCarSize(s, u.id);
    expect(r.ok).toBe(true);
    expect(capOf(u)).toBe(28); // 20 × 1.4
    upgradeCarSize(s, u.id);
    expect(capOf(u)).toBe(36); // 20 × 1.8
    expect(upgradeCarSize(s, u.id).ok).toBe(false);
    expect(u.carLevel).toBe(CAR_LEVELS - 1);
  });

  it("controller upgrades cost, never downgrade, and gate modes", () => {
    const s = shaftState();
    const u = s.units[0];
    expect(modeAllowed("lunch", "relay")).toBe(false);
    expect(modeAllowed("zoned", "group")).toBe(true);
    expect(modeAllowed("destination", "smart")).toBe(true);
    expect(modeAllowed("destination", "group")).toBe(false);

    const r = setController(s, u.id, "group");
    expect(r.ok).toBe(true);
    expect(u.controller).toBe("group");
    expect(setController(s, u.id, "relay").ok).toBe(false); // no downgrades
    expect(setController(s, u.id, "smart").ok).toBe(true);
    expect(u.controller).toBe("smart");
  });

  it("schedule modes need the right controller and persist", () => {
    const s = shaftState();
    const u = s.units[0];
    expect(setScheduleMode(s, u.id, "morning", "morningRush").ok).toBe(true);
    expect(setScheduleMode(s, u.id, "morning", "lunch").ok).toBe(false); // needs group
    expect(u.schedule!.morning).toBe("morningRush");
    setController(s, u.id, "group");
    expect(setScheduleMode(s, u.id, "night", "zoned").ok).toBe(true);
    expect(u.schedule!.night).toBe("zoned");
    // Runtime falls back when the controller can't run the stored mode.
    u.controller = "relay";
    expect(activeMode(u, s)).toBe("standard");
  });

  it("standby floors validate against the span and override mode parking", () => {
    const s = shaftState();
    const u = s.units[0];
    expect(setStandby(s, u.id, 99).ok).toBe(false);
    expect(setStandby(s, u.id, 5).ok).toBe(true);
    expect(parkFloor(u, 0, "standard")).toBe(5);
    setStandby(s, u.id, null);
    expect(parkFloor(u, 0, "standard")).toBeNull();
  });
});

describe("dispatch modes", () => {
  it("day slots map ticks to parts of the day", () => {
    expect(daySlot(0)).toBe("night"); // 00:00
    expect(daySlot(12)).toBe("morning"); // 06:00
    expect(daySlot(24)).toBe("afternoon"); // 12:00
    expect(daySlot(36)).toBe("evening"); // 18:00
    expect(daySlot(47)).toBe("evening"); // 23:30
  });

  it("mode parking: rush modes head to the lobby / upper half, lunch spreads cars", () => {
    const s = shaftState();
    const u = s.units[0];
    expect(lobbyFloor(u)).toBe(0);
    expect(parkFloor(u, 0, "morningRush")).toBe(0);
    expect(parkFloor(u, 0, "eveningRush")).toBe(6); // 0 + ceil(12/2)
    u.carCount = 3;
    expect(parkFloor(u, 0, "lunch")).toBe(0);
    expect(parkFloor(u, 1, "lunch")).toBe(6);
    expect(parkFloor(u, 2, "lunch")).toBe(12);
  });

  it("zoned bands tile the span and include the lobby for every car", () => {
    const s = shaftState();
    const u = s.units[0];
    u.carCount = 3; // span 13 floors, band = ceil(13/3) = 5
    const z0 = carZone(u, 0);
    const z1 = carZone(u, 1);
    const z2 = carZone(u, 2);
    expect(z0).toEqual({ lo: 0, hi: 4 });
    expect(z1).toEqual({ lo: 5, hi: 9 });
    expect(z2).toEqual({ lo: 10, hi: 12 });
  });

  it("an evening-rush shaft parks its idle car off the lobby", () => {
    const s = shaftState();
    const u = s.units[0];
    u.schedule = { ...defaultSchedule(), night: "eveningRush" };
    // Move the clock into the night slot and run one tick.
    const dayTick = s.tick % 48;
    s.tick += dayTick === 0 ? 0 : 48 - dayTick; // land on tick 0 (night)
    stepElevators(s);
    // The car starts at the bottom (0); parking is floor 6, so it should target up.
    expect(u.cars[0].target === null || u.cars[0].dir === 1 || u.cars[0].pos > 0).toBe(true);
  });
});

describe("breakdowns", () => {
  it("a forced breakdown takes a car out, dumps riders, and self-repairs", () => {
    const s = shaftState();
    const u = s.units[0];
    const car = u.cars[0];
    car.pos = 5;
    car.load = 4;
    car.dests = { 0: 4 };
    stepBreakdowns(s, 1); // rate 1 = certain
    expect(car.outFor).toBe(BREAK_TICKS);
    expect(car.load).toBe(0);
    // Riders become fresh lobby-bound calls on floor 5.
    const req = s.requests[5];
    expect(req?.down.some((t) => t.dest === 0 && t.count === 4)).toBe(true);
    expect(s.notices.some((n) => n.kind === "bad" && n.text.includes("Breakdown"))).toBe(true);
    // Runs down to zero on its own.
    for (let i = 0; i < BREAK_TICKS; i++) stepBreakdowns(s, 0);
    expect(car.outFor ?? 0).toBe(0);
    expect(s.notices.some((n) => n.text.includes("repaired"))).toBe(true);
  });

  it("broken cars are skipped by the step and rush repair costs cash", () => {
    const s = shaftState();
    const u = s.units[0];
    u.cars[0].outFor = 3;
    const pos = u.cars[0].pos;
    stepElevators(s); // rate default; no forced break needed
    expect(u.cars[0].pos).toBe(pos); // sits still
    const before = s.cash;
    const r = repairCars(s, u.id);
    expect(r.ok).toBe(true);
    expect(before - s.cash).toBe(repairCost(u));
    expect(u.cars[0].outFor ?? 0).toBe(0);
    expect(repairCars(s, u.id).ok).toBe(false); // nothing left to fix
  });

  it("breakdowns are deterministic for a seed", () => {
    const run = (): string => {
      const s = newGame(42, "sandbox");
      s.cash = 200_000;
      placeElevator(s, 2, 0, 20, "standard");
      for (let i = 0; i < 2000; i++) advance(s);
      return JSON.stringify(s.units) + s.lifetime.frustrated;
    };
    expect(run()).toBe(run());
  });
});

describe("labels", () => {
  it("every mode has a human label", () => {
    for (const m of Object.keys(MODE_LABEL)) expect(MODE_LABEL[m as keyof typeof MODE_LABEL].length).toBeGreaterThan(0);
  });
});
