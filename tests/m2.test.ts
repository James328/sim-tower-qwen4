import { describe, expect, it } from "vitest";
import { advance, advanceDays, newGame } from "../src/sim/game";
import { build, placeElevator, setCars } from "../src/sim/tower";
import { computeComplaints } from "../src/sim/complaints";
import { DEFAULT_DIFFICULTY, DIFFICULTIES, difficultyDef } from "../src/sim/difficulty";
import { checkGoals, currentGoal, GOALS } from "../src/sim/goals";
import { HISTORY_CAP, recordDay } from "../src/sim/history";
import { loadGame, saveGame } from "../src/sim/save";
import { computeDemand } from "../src/sim/tenants";
import type { GameState } from "../src/sim/types";

// M2: insights & goals — difficulty presets, history snapshots, the goal
// ladder, complaint derivation, and save migration for M1-era saves.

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

// A small tower that actually attracts tenants: lobby, one shaft, condos.
function buildTenantedTower(seed = 7): GameState {
  const s = newGame(seed);
  s.cash = 200_000;
  build(s, 0, 0, "lobby");
  placeElevator(s, 10, 0, 8, "standard");
  setCars(s, s.units[0].id, 2);
  for (let f = 1; f <= 3; f++) for (let c = 0; c <= 4; c++) build(s, f, c, "condo");
  return s;
}

describe("difficulty presets", () => {
  it("newGame applies the preset's starting cash", () => {
    expect(newGame(1).cash).toBe(DIFFICULTIES.normal.startCash);
    expect(newGame(1, "easy").cash).toBe(DIFFICULTIES.easy.startCash);
    expect(newGame(1, "hard").cash).toBe(DIFFICULTIES.hard.startCash);
    expect(newGame(1).difficulty).toBe(DEFAULT_DIFFICULTY);
  });

  it("difficultyDef tolerates saves without the field", () => {
    expect(difficultyDef({}).id).toBe(DEFAULT_DIFFICULTY);
    expect(difficultyDef({ difficulty: "hard" }).id).toBe("hard");
  });

  it("demand pressure scales the demand report", () => {
    const easy = buildTenantedTower();
    const hard = buildTenantedTower();
    easy.difficulty = "easy";
    hard.difficulty = "hard";
    // Same population on both, so the only difference is the multiplier.
    easy.people.residents = hard.people.residents = 100;
    const de = computeDemand(easy).byKind.food.demand;
    const dh = computeDemand(hard).byKind.food.demand;
    expect(dh / de).toBeCloseTo(DIFFICULTIES.hard.demandMult / DIFFICULTIES.easy.demandMult, 6);
  });

  it("same seed + difficulty stays deterministic", () => {
    const a = newGame(42, "hard");
    const b = newGame(42, "hard");
    advanceDays(a, 5);
    advanceDays(b, 5);
    expect(a.cash).toBe(b.cash);
    expect(a.rngS).toBe(b.rngS);
    expect(a.tick).toBe(b.tick);
  });
});

describe("history", () => {
  it("records one snapshot per settled day", () => {
    const s = buildTenantedTower();
    advanceDays(s, 3);
    expect(s.history).toHaveLength(3);
    expect(s.history[0].day).toBe(1);
    expect(s.history[2].day).toBe(3);
    for (const r of s.history) {
      expect(Number.isFinite(r.cash)).toBe(true);
      expect(Number.isFinite(r.stress)).toBe(true);
      expect(Number.isFinite(r.demandMet)).toBe(true);
    }
  });

  it("caps history length", () => {
    const s = buildTenantedTower();
    advanceDays(s, HISTORY_CAP + 30);
    expect(s.history.length).toBe(HISTORY_CAP);
    expect(s.history[s.history.length - 1].day).toBeGreaterThan(s.history[0].day);
  });

  it("recordDay is a pure snapshot (no RNG consumption)", () => {
    const s = buildTenantedTower();
    const rngBefore = s.rngS;
    recordDay(s);
    expect(s.rngS).toBe(rngBefore);
  });
});

describe("goal ladder", () => {
  it("starts at the lobby goal", () => {
    const s = newGame(3);
    expect(currentGoal(s)?.id).toBe("lobby");
    expect(currentGoal(s)?.id).toBe(GOALS[0].id);
  });

  it("completing a goal records it and advances the ladder", () => {
    const s = newGame(3);
    build(s, 0, 0, "lobby");
    advance(s); // still mid-day
    expect(s.goalsDone).toHaveLength(0); // goals only check at day rollover
    advanceDays(s, 1);
    expect(s.goalsDone).toContain("lobby");
    expect(currentGoal(s)?.id).toBe("shaft");
    expect(s.notices.some((n) => n.text.includes("Ground Floor"))).toBe(true);
  });

  it("checkGoals never completes a goal twice", () => {
    const s = newGame(3);
    build(s, 0, 0, "lobby");
    checkGoals(s);
    checkGoals(s);
    checkGoals(s);
    expect(s.goalsDone.filter((id) => id === "lobby")).toHaveLength(1);
  });

  it("population-gated goals do not fire on an empty tower", () => {
    const s = newGame(3);
    s.tick = 100;
    checkGoals(s);
    expect(s.goalsDone).toHaveLength(0); // stress is low but nobody lives there
  });
});

describe("complaints", () => {
  it("an empty tower with nothing built complains about nothing", () => {
    const s = newGame(3);
    expect(computeComplaints(s)).toHaveLength(0);
  });

  it("a built tower without a lobby complains about the lobby", () => {
    const s = newGame(3);
    build(s, 1, 0, "condo");
    const list = computeComplaints(s);
    expect(list.some((c) => c.id === "no-lobby" && c.severity === "bad")).toBe(true);
  });

  it("tenanted towers without amenities complain about food", () => {
    const s = buildTenantedTower();
    advanceDays(s, 10);
    expect(s.people.residents).toBeGreaterThan(0);
    const ids = computeComplaints(s).map((c) => c.id);
    expect(ids).toContain("demand-food");
  });

  it("wait complaints derive from waitByFloor", () => {
    const s = buildTenantedTower();
    s.waitByFloor[5] = 40; // 20 game-hours
    const list = computeComplaints(s);
    const w = list.find((c) => c.id === "wait-5");
    expect(w).toBeDefined();
    expect(w!.severity).toBe("bad"); // > 25 ticks
    expect(w!.text).toContain("Floor 5");
  });

  it("a well-stocked tower is quiet", () => {
    const s = buildTenantedTower();
    s.cash = 500_000;
    s.stars = 3; // cinema/recycling are star-locked; simulate a late tower
    // Amenities for every demand category, so nothing lags. (M15: wide
    // footprints — spaced so nothing collides.)
    build(s, 4, 0, "fastfood"); // 2x1: cols 0-1
    build(s, 4, 2, "shop"); // 2x1: cols 2-3
    build(s, 4, 4, "cinema"); // 3x2: cols 4-6, floors 4-5
    build(s, 4, 8, "medical"); // 2x1: cols 8-9
    build(s, -1, 0, "cleaning");
    build(s, -1, 2, "recycling"); // 2x1: cols 2-3
    build(s, -1, 4, "parking"); // 2x1: cols 4-5
    build(s, -1, 6, "security");
    build(s, -1, 8, "cleaning");
    build(s, -1, 10, "cleaning");
    build(s, -1, 12, "security");
    advanceDays(s, 20);
    expect(s.people.residents).toBeGreaterThan(0);
    const all = computeComplaints(s);
    expect(all).toHaveLength(0);
  });
});

describe("save migration", () => {
  const storage = new MemStorage();
  (globalThis as { localStorage?: unknown }).localStorage = storage;

  it("M1-era saves load with M2 defaults", () => {
    // Hand-built M1-shaped save: no difficulty/history/goalsDone.
    const legacy = {
      version: 1,
      state: {
        version: 1,
        seed: 9,
        rngS: 123,
        tick: 480,
        cash: 1234,
        stars: 2,
        people: { residents: 50, workers: 10, guests: 0, visitors: 5, stress: 20 },
        floors: { 0: { cells: ["lobby", null, null] } },
        units: [],
        nextUnitId: 1,
        requests: {},
        avgWaitEwma: 0,
        waitByFloor: {},
        demandMet: 0.8,
        serviceMet: 0.9,
        dayStats: { rent: 0, office: 0, hotel: 0, tickets: 0, upkeep: 0, elevatorUpkeep: 0, movedIn: 0, movedOut: 0 },
        lifetime: { earned: 0, served: 0, movedIn: 0, frustrated: 0 },
        vip: null,
        vipCooldownUntilDay: 10,
        bomb: null,
        bankruptDays: 0,
        flags: { won: false, over: false },
        builtTypes: ["lobby"],
        beaconBuilt: false,
        notices: [],
      },
    };
    storage.setItem("skyrise:save", JSON.stringify(legacy));
    const s = loadGame();
    expect(s).not.toBeNull();
    expect(s!.difficulty).toBe("normal");
    expect(s!.history).toEqual([]);
    expect(s!.goalsDone).toEqual([]);
    // And the migrated state keeps playing.
    advanceDays(s!, 2);
    expect(s!.history.length).toBe(2);
  });

  it("M2 fields survive a save round-trip", () => {
    const s = buildTenantedTower();
    advanceDays(s, 4);
    saveGame(s);
    const loaded = loadGame();
    expect(loaded).not.toBeNull();
    expect(loaded!.history).toEqual(s.history);
    expect(loaded!.difficulty).toBe(s.difficulty);
  });
});
