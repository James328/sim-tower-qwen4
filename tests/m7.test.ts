import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ACHIEVEMENTS, checkAchievements } from "../src/sim/achievements";
import { createAgentLayer, updateAgents } from "../src/sim/agents";
import { advanceDays, newGame } from "../src/sim/game";
import { loadGame, saveGame } from "../src/sim/save";
import { UndoStack, takeBuildSnapshot, restoreBuildSnapshot } from "../src/sim/undo";
import { build, demolish, placeElevator, removeElevator } from "../src/sim/tower";
import { DIFFICULTIES } from "../src/sim/difficulty";
import type { GameState } from "../src/sim/types";

// M7 polish: sandbox unlocks everything and mutes events, construction undo
// restores the build slice without rewinding time, achievements unlock
// deterministically, and the agent layer is a seeded visualisation that
// never feeds back into the sim.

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
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe("sandbox mode", () => {
  it("starts deep, unlocks gated facilities and mutes events", () => {
    const s = newGame(11, "sandbox");
    expect(s.cash).toBe(DIFFICULTIES.sandbox.startCash);
    // A star-gated facility builds at 1 star in sandbox but not in normal.
    const gated = ["cinema", "express", "beacon"].find(
      (id) => build(s, 1, 0, id).ok,
    );
    expect(gated).toBeDefined();
    const normal = newGame(11, "normal");
    normal.stars = 1;
    expect(build(normal, 1, 0, gated!).ok).toBe(false);
    // Express shafts are ungated too.
    const withShaft = newGame(12, "sandbox");
    build(withShaft, 0, 0, "lobby");
    expect(placeElevator(withShaft, 5, 0, 4, "express").ok).toBe(true);
    // 120 days with tenants: no bombs, no timed effects, no VIP.
    s.people.residents = 40;
    s.people.workers = 40;
    advanceDays(s, 120);
    expect(s.bomb).toBeNull();
    expect(s.effects).toEqual([]);
    expect(s.vip).toBeNull();
  });

  it("keeps the sandbox flag through save/load", () => {
    const s = newGame(13, "sandbox");
    saveGame(s);
    const loaded = loadGame();
    expect(loaded?.difficulty).toBe("sandbox");
  });
});

describe("construction undo", () => {
  it("restores cells and cash after build then undo", () => {
    const s = newGame(21);
    s.cash = 10_000;
    build(s, 0, 0, "lobby");
    s.cash = 10_000;
    const stack = new UndoStack();
    stack.push(s);
    expect(build(s, 1, 3, "office").ok).toBe(true);
    const afterBuild = s.floors[1]!.cells[3];
    expect(afterBuild).toBe("office");
    const cashAfter = s.cash;
    const snap = stack.pop()!;
    restoreBuildSnapshot(s, snap);
    expect(s.floors[1]).toBeUndefined(); // floor created after snapshot is gone
    expect(s.cash).toBe(10_000);
    expect(cashAfter).toBeLessThan(10_000);
  });

  it("restores a demolished room and a placed shaft", () => {
    const s = newGame(22);
    s.cash = 50_000;
    build(s, 0, 0, "lobby");
    const stack = new UndoStack();
    stack.push(s);
    demolish(s, 0, 0);
    expect(s.floors[0]!.cells[0]).toBeNull();
    restoreBuildSnapshot(s, stack.pop()!);
    expect(s.floors[0]!.cells[0]).toBe("lobby");
    // elevator then undo
    stack.push(s);
    placeElevator(s, 4, 0, 3, "standard");
    expect(s.units.length).toBe(1);
    restoreBuildSnapshot(s, stack.pop()!);
    expect(s.units.length).toBe(0);
    // remove then undo
    placeElevator(s, 4, 0, 3, "standard");
    stack.push(s);
    removeElevator(s, s.units[0]!.id);
    expect(s.units.length).toBe(0);
    restoreBuildSnapshot(s, stack.pop()!);
    expect(s.units.length).toBe(1);
  });

  it("does not keep snapshots for failed ops and trims at the limit", () => {
    const s = newGame(23);
    s.cash = 0;
    const stack = new UndoStack(5);
    stack.push(s);
    expect(build(s, 1, 0, "office").ok).toBe(false);
    // A failed op leaves the caller to pop; emulate main.ts's guard.
    stack.pop();
    expect(stack.size).toBe(0);
    for (let i = 0; i < 10; i++) stack.push(s);
    expect(stack.size).toBe(5);
  });

  it("snapshots are deep copies", () => {
    const s = newGame(24);
    build(s, 0, 0, "lobby");
    const snap = takeBuildSnapshot(s);
    s.floors[0]!.cells[0] = null;
    expect(snap.floors[0]![1][0]).toBe("lobby");
  });
});

describe("achievements", () => {
  it("unlocks deterministically and posts a notice", () => {
    const s = newGame(31);
    s.people.residents = 1;
    const got = checkAchievements(s);
    expect(got).toEqual(["opening-night"]);
    expect(s.notices.some((n) => n.text.includes("Opening Night"))).toBe(true);
    // Second pass is a no-op.
    expect(checkAchievements(s)).toEqual([]);
  });

  it("unlocks the whole set on a stuffed state, in roster order", () => {
    const s = newGame(32);
    s.people.residents = 600;
    s.cash = 300_000;
    s.stars = 5;
    for (let f = 0; f <= 50; f++) s.floors[f] = { cells: new Array(20).fill(null) };
    s.floors[50]!.cells[0] = "office"; // maxBuiltFloor needs a real room
    s.units.push({
      id: 1, col: 2, bottom: 0, top: 50, kind: "express", carCount: 1,
      cars: [{ pos: 0, prevPos: 0, dir: 0, load: 0, dests: {}, target: null, dwell: 0 }],
      stops: [], customStops: false, invested: 0, trafficEwma: 0,
    });
    s.tick = 99 * 48; // day 100
    const got = checkAchievements(s);
    // Every achievement except the eco one (no green cells in this state).
    expect(got).toEqual(
      ACHIEVEMENTS.filter((a) => a.id !== "green-pioneer").map((a) => a.id),
    );
  });

  it("survives save/load with a default empty list", () => {
    const s = newGame(33);
    saveGame(s);
    const raw = JSON.parse(localStorage.getItem("skyrise:save")!);
    delete raw.state.achievements;
    localStorage.setItem("skyrise:save", JSON.stringify(raw));
    const loaded = loadGame();
    expect(loaded?.achievements).toEqual([]);
  });
});

describe("agent layer", () => {
  function towerWithLift(): GameState {
    const s = newGame(41);
    s.cash = 50_000;
    build(s, 0, 0, "lobby");
    for (let f = 1; f <= 4; f++) build(s, f, 0, "office");
    placeElevator(s, 5, 0, 4, "standard");
    s.people.residents = 120;
    s.people.workers = 80;
    return s;
  }

  it("spawns, moves and rides without touching sim state", () => {
    const s = towerWithLift();
    const before = JSON.stringify(s);
    const layer = createAgentLayer(s.seed);
    let sawRide = false;
    for (let i = 0; i < 600; i++) {
      updateAgents(layer, s, 1 / 60);
      if (layer.agents.some((a) => a.mode === "ride")) sawRide = true;
    }
    expect(layer.agents.length).toBeGreaterThan(0);
    expect(layer.agents.length).toBeLessThanOrEqual(40);
    for (const a of layer.agents) {
      expect(Number.isFinite(a.x)).toBe(true);
      expect(Number.isFinite(a.floor)).toBe(true);
      expect(a.x).toBeGreaterThanOrEqual(0);
    }
    // Over 10 simulated seconds at least one agent must have boarded.
    expect(sawRide).toBe(true);
    // The sim never sees agents.
    expect(JSON.stringify(s)).toBe(before);
  });

  it("is deterministic for a seed and empty with no demand", () => {
    const s = towerWithLift();
    const a = createAgentLayer(7);
    const b = createAgentLayer(7);
    for (let i = 0; i < 300; i++) {
      updateAgents(a, s, 1 / 60);
      updateAgents(b, s, 1 / 60);
    }
    expect(JSON.stringify(a.agents)).toBe(JSON.stringify(b.agents));

    const empty = newGame(8);
    const layer = createAgentLayer(9);
    updateAgents(layer, empty, 1 / 60);
    expect(layer.agents).toEqual([]);
  });
});