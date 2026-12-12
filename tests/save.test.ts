import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearSave, hasSave, loadGame, saveGame } from "../src/sim/save";
import { newGame } from "../src/sim/game";
import { build, placeElevator } from "../src/sim/tower";
import { advance } from "../src/sim/game";

// Minimal localStorage stub (vitest runs in a node environment).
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

describe("save", () => {
  it("round-trips a mid-game state", () => {
    const s = newGame(5);
    s.cash = 12345;
    build(s, 0, 0, "lobby");
    build(s, 1, 0, "condo");
    placeElevator(s, 10, 0, 4, "standard");
    for (let i = 0; i < 10; i++) advance(s);
    s.people.residents = 12.5;
    s.notices.push({ kind: "info", text: "ephemeral" });

    saveGame(s);
    const loaded = loadGame();
    expect(loaded).not.toBeNull();
    const { notices: _n, ...rest } = s;
    expect(loaded).toEqual({ ...rest, notices: [] });
    // Numeric-keyed records survive JSON round-trip as integer keys.
    expect(Object.keys(loaded!.floors).map(Number)).toContain(1);
  });

  it("drops notices on save (UI ephemera)", () => {
    const s = newGame(5);
    s.notices.push({ kind: "info", text: "x" });
    saveGame(s);
    expect(loadGame()!.notices).toEqual([]);
  });

  it("returns null for missing, corrupt or wrong-version saves", () => {
    expect(loadGame()).toBeNull();
    localStorage.setItem("skyrise:save", "{not json");
    expect(loadGame()).toBeNull();
    localStorage.setItem("skyrise:save", JSON.stringify({ version: 999, state: newGame(1) }));
    expect(loadGame()).toBeNull();
  });

  it("hasSave/clearSave track presence", () => {
    expect(hasSave()).toBe(false);
    saveGame(newGame(1));
    expect(hasSave()).toBe(true);
    clearSave();
    expect(hasSave()).toBe(false);
  });
});
