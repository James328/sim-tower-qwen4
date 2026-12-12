import { describe, expect, it } from "vitest";
import { advanceDays, newGame, startDaily, startScenario } from "../src/sim/game";
import {
  DAILY_DAYS,
  dailyScore,
  dailySeed,
  decodeShareCode,
  encodeShareCode,
  isTamperedCode,
  parseDailyHash,
} from "../src/sim/daily";
import { SCENARIOS, checkScenario } from "../src/sim/scenarios";
import { build, canBuild, placeElevator } from "../src/sim/tower";
import { loadGame, saveGame } from "../src/sim/save";

// M3: scenarios & daily challenges — deterministic date-seeded runs,
// scenario constraints and objectives, scoring, share codes, save migration.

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

function useMemStorage(): void {
  (globalThis as { localStorage?: unknown }).localStorage = new MemStorage();
}

describe("daily seeds & parity", () => {
  it("dailySeed is stable and date-sensitive", () => {
    const a = dailySeed("2026-12-12");
    expect(dailySeed("2026-12-12")).toBe(a);
    expect(dailySeed("2026-12-13")).not.toBe(a);
    expect(Number.isInteger(a) && a >= 0 && a <= 0xffffffff).toBe(true);
  });

  it("the same date always produces an identical starting tower", () => {
    const a = startDaily("2026-12-12");
    const b = startDaily("2026-12-12");
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    // Sanity: it's a real tower, not an empty plot.
    expect(a.units.length).toBe(1);
    expect(a.people.residents).toBeGreaterThan(0);
    expect(a.daily).toEqual({ date: "2026-12-12", days: DAILY_DAYS });
  });

  it("different dates give different towers", () => {
    const a = startDaily("2026-12-12");
    const b = startDaily("2026-12-13");
    expect(JSON.stringify(a.floors)).not.toBe(JSON.stringify(b.floors));
  });

  it("runs stay in lockstep with no player input (pure determinism)", () => {
    const a = startDaily("2026-01-01");
    const b = startDaily("2026-01-01");
    advanceDays(a, 5);
    advanceDays(b, 5);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("the daily run ends at the day limit with a score", () => {
    const s = startDaily("2026-06-15");
    advanceDays(s, DAILY_DAYS);
    expect(s.flags.over).toBe(true);
    const score = dailyScore(s);
    expect(score).toBeGreaterThan(0);
    expect(s.notices.some((n) => n.text.includes("final score"))).toBe(true);
    // Scoring is pure: same state, same number.
    expect(dailyScore(s)).toBe(score);
    // Advancing further changes nothing.
    const json = JSON.stringify(s);
    advanceDays(s, 2);
    expect(JSON.stringify(s)).toBe(json);
  });
});

describe("share codes", () => {
  it("round-trips through encode/decode", () => {
    const code = encodeShareCode("2026-12-12", 4813);
    expect(decodeShareCode(code)).toEqual({ date: "2026-12-12", score: 4813 });
  });

  it("rejects tampered scores and malformed codes", () => {
    const code = encodeShareCode("2026-12-12", 4813);
    const [, d, , h] = code.split(".");
    const tampered = `SD1.${d}.9999.${h}`;
    expect(decodeShareCode(tampered)).toBeNull();
    expect(isTamperedCode(tampered)).toBe(true);
    expect(isTamperedCode(code)).toBe(false);
    expect(isTamperedCode("not-a-code")).toBe(false);
    expect(decodeShareCode("SD1.2026121")).toBeNull();
  });

  it("parses both challenge and bare-date invites from a URL hash", () => {
    const code = encodeShareCode("2026-12-12", 1234);
    expect(parseDailyHash(`#d=${code}`)).toEqual({ date: "2026-12-12", score: 1234 });
    expect(parseDailyHash("#d=2026-12-12")).toEqual({ date: "2026-12-12" });
    expect(parseDailyHash("#other")).toBeNull();
    expect(parseDailyHash("")).toBeNull();
  });
});

describe("scenario definitions", () => {
  it("has a hand-crafted roster with unique ids and objectives", () => {
    expect(SCENARIOS.length).toBeGreaterThanOrEqual(3);
    const ids = new Set(SCENARIOS.map((s) => s.id));
    expect(ids.size).toBe(SCENARIOS.length);
    for (const sc of SCENARIOS) {
      expect(sc.objectives.length).toBeGreaterThan(0);
      const objIds = new Set(sc.objectives.map((o) => o.id));
      expect(objIds.size).toBe(sc.objectives.length);
      for (const o of sc.objectives) {
        expect(o.title.length).toBeGreaterThan(0);
        expect(o.desc.length).toBeGreaterThan(0);
        expect(o.hint.length).toBeGreaterThan(0);
      }
    }
  });

  it("every setup produces a sane state", () => {
    for (const sc of SCENARIOS) {
      const s = startScenario(sc.id)!;
      expect(s).not.toBeNull();
      expect(s.scenario).toEqual({ id: sc.id, done: [] });
      expect(s.cash).toBeGreaterThanOrEqual(0);
      const cols = new Set<number>();
      for (const u of s.units) {
        expect(cols.has(u.col)).toBe(false);
        cols.add(u.col);
        expect(u.bottom).toBeLessThanOrEqual(u.top);
      }
      for (const key of Object.keys(s.floors)) {
        expect(s.floors[Number(key)].cells.length).toBe(20);
      }
    }
  });
});

describe("scenario constraints", () => {
  it("Low Rise enforces the height cap and bans express elevators", () => {
    const s = startScenario("low-rise")!;
    expect(canBuild(s, 10, 5, "office").ok).toBe(true);
    const over = canBuild(s, 11, 5, "office");
    expect(over.ok).toBe(false);
    expect(over.msg).toContain("Height limit");
    expect(placeElevator(s, 5, 0, 10, "standard").ok).toBe(true);
    s.stars = 3; // get past the express unlock so the scenario ban is what fires
    const expr = placeElevator(s, 8, 0, 5, "express");
    expect(expr.ok).toBe(false);
    expect(expr.msg).toContain("not allowed");
    // Basements are still fine under the cap.
    expect(canBuild(s, -1, 12, "parking").ok).toBe(true);
  });

  it("free build is unaffected by scenario constraints", () => {
    const s = newGame(42);
    expect(canBuild(s, 50, 5, "office").ok).toBe(true);
  });
});

describe("scenario objectives", () => {
  it("No Way In: building the lobby completes the first objective at rollover", () => {
    const s = startScenario("no-way-in")!;
    expect(s.floors[0].cells.includes("lobby")).toBe(false);
    const r = build(s, 0, 0, "lobby");
    expect(r.ok).toBe(true);
    advanceDays(s, 1);
    expect(s.scenario!.done).toContain("doors-open");
    // The free-build goal ladder stays dormant during scenarios.
    expect(s.goalsDone).toEqual([]);
  });

  it("No Way In recovers: stress falls and tenants come back with a lobby", () => {
    const s = startScenario("no-way-in")!;
    build(s, 0, 0, "lobby");
    advanceDays(s, 12);
    expect(s.people.stress).toBeLessThan(55);
    expect(s.people.residents).toBeGreaterThan(40);
  });

  it("Broke Back runs event-free", () => {
    const s = startScenario("broke-back")!;
    advanceDays(s, 20);
    expect(s.vip).toBeNull();
    expect(s.bomb).toBeNull();
    expect(s.stars).toBe(1);
  });

  it("completing every objective wins the scenario", () => {
    const s = startScenario("low-rise")!;
    s.people.residents = 150;
    s.people.workers = 120;
    s.demandMet = 0.6;
    s.stars = 2;
    checkScenario(s);
    expect(s.scenario!.done.length).toBe(4);
    expect(s.flags.won).toBe(true);
    expect(s.notices.some((n) => n.kind === "win")).toBe(true);
  });

  it("checkScenario is a no-op without a scenario", () => {
    const s = newGame(1);
    checkScenario(s);
    expect(s.flags.won).toBe(false);
  });
});

describe("daily scoring", () => {
  it("rewards cash, population and stars; punishes stress", () => {
    const base = newGame(5);
    const withCash = { ...structuredClone(base), cash: base.cash + 100_000 };
    expect(dailyScore(withCash)).toBeGreaterThan(dailyScore(base));
    const withPop = structuredClone(base);
    withPop.people.residents += 100;
    expect(dailyScore(withPop)).toBeGreaterThan(dailyScore(base));
    const stressed = structuredClone(base);
    stressed.people.stress = 90;
    expect(dailyScore(stressed)).toBeLessThan(dailyScore(base));
    expect(dailyScore(base)).toBeGreaterThanOrEqual(0);
  });

  it("an untouched daily start scores a small positive number", () => {
    const s = startDaily("2026-03-01");
    expect(dailyScore(s)).toBeGreaterThan(0);
    expect(dailyScore(s)).toBeLessThan(2000);
  });
});

describe("save migration", () => {
  it("M2-era saves load with scenario/daily defaulted to null", () => {
    useMemStorage();
    const s = newGame(9);
    s.cash = 1234;
    // Simulate an M2-era save: strip the M3 fields entirely.
    const legacy = JSON.parse(JSON.stringify(s)) as Record<string, unknown>;
    delete legacy.scenario;
    delete legacy.daily;
    localStorage.setItem("skyrise:save", JSON.stringify({ version: 1, state: legacy }));
    const loaded = loadGame();
    expect(loaded).not.toBeNull();
    expect(loaded!.scenario).toBeNull();
    expect(loaded!.daily).toBeNull();
    expect(loaded!.cash).toBe(1234);
  });

  it("scenario and daily runs survive a save/load round-trip", () => {
    useMemStorage();
    const s = startScenario("bottleneck")!;
    s.scenario!.done.push("smooth");
    saveGame(s);
    const loaded = loadGame()!;
    expect(loaded.scenario).toEqual({ id: "bottleneck", done: ["smooth"] });
    expect(loaded.daily).toBeNull();

    const d = startDaily("2026-09-09");
    saveGame(d);
    const loaded2 = loadGame()!;
    expect(loaded2.daily).toEqual({ date: "2026-09-09", days: DAILY_DAYS });
  });
});

describe("mode gating in advance()", () => {
  it("scenario runs skip the goal ladder and win checks", () => {
    const s = startScenario("no-way-in")!;
    s.cash = 100_000;
    build(s, 0, 0, "lobby"); // would complete free-build goal "lobby"
    advanceDays(s, 2);
    expect(s.goalsDone).toEqual([]);
    expect(s.scenario!.done).toContain("doors-open");
  });

  it("free build still records goals (regression)", () => {
    const s = newGame(3);
    s.cash = 100_000;
    build(s, 0, 0, "lobby");
    advanceDays(s, 1);
    expect(s.goalsDone).toContain("lobby");
  });

  it("a scenario ending in bankruptcy does not also crown a win", () => {
    const s = startScenario("broke-back")!;
    s.cash = -1000;
    s.bankruptDays = 29;
    advanceDays(s, 1);
    expect(s.flags.over).toBe(true);
    expect(s.flags.won).toBe(false);
  });
});