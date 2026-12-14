import { describe, expect, it } from "vitest";
import { EVAL_BASE, isTenantRoom, roomEval } from "../src/sim/eval";
import { buyExtra } from "../src/sim/extras";
import { advance, newGame } from "../src/sim/game";
import { build } from "../src/sim/tower";
import { setRentTier } from "../src/sim/finance";
import type { GameState, RoomRec } from "../src/sim/types";

// M19 eval overlay: roomEval is a pure per-room derivation over GameState —
// same ingredients as the tower-wide lease satisfaction, with floor-local
// inputs. No sim change, no save change.

function tower(floors: number): GameState {
  const s = newGame(11, "sandbox");
  s.cash = 500_000;
  s.stars = 5;
  build(s, 0, 0, "lobby");
  build(s, 0, 2, "fastfood"); // 2x1: cols 2-3
  build(s, 0, 4, "shop"); // 2x1: cols 4-5
  for (let f = 1; f <= floors; f++) {
    s.floors[f] = { cells: new Array(20).fill(null) };
    build(s, f, 0, "condo"); // 2x1: cols 0-1
    build(s, f, 2, "office");
  }
  return s;
}

function roomsOf(s: GameState): RoomRec[] {
  return (s.rooms ?? []).filter((r) => r.floor > 0);
}

function runTicks(s: GameState, n: number): void {
  for (let i = 0; i < n; i++) advance(s);
}

describe("roomEval", () => {
  it("scores stay within 0..100 and are deterministic", () => {
    const s = tower(6);
    runTicks(s, 400);
    const a = roomsOf(s).map((r) => roomEval(s, r));
    const b = roomsOf(s).map((r) => roomEval(s, r));
    expect(a).toEqual(b);
    for (const ev of a) {
      expect(ev.score).toBeGreaterThanOrEqual(0);
      expect(ev.score).toBeLessThanOrEqual(100);
    }
  });

  it("does not mutate the state", () => {
    const s = tower(4);
    runTicks(s, 200);
    const before = JSON.stringify(s);
    for (const r of roomsOf(s)) roomEval(s, r);
    expect(JSON.stringify(s)).toBe(before);
  });

  it("keeps parts non-zero and rounded to a tenth", () => {
    const s = tower(4);
    runTicks(s, 200);
    for (const r of roomsOf(s)) {
      for (const p of roomEval(s, r).parts) {
        expect(p.value).not.toBe(0);
        expect(Math.round(p.value * 10) / 10).toBe(p.value);
      }
    }
  });

  it("scores the base plus parts, clamped", () => {
    const s = tower(4);
    runTicks(s, 200);
    for (const r of roomsOf(s)) {
      const ev = roomEval(s, r);
      const raw = EVAL_BASE + ev.parts.reduce((sum, p) => sum + p.value, 0);
      expect(ev.score).toBe(Math.max(0, Math.min(100, Math.round(raw))));
    }
  });

  it("amenities on the same floor raise satisfaction", () => {
    const bare = newGame(3, "sandbox");
    bare.cash = 500_000;
    bare.stars = 5;
    bare.floors[1] = { cells: new Array(20).fill(null) };
    build(bare, 1, 0, "condo");

    const served = newGame(3, "sandbox");
    served.cash = 500_000;
    served.stars = 5;
    served.floors[1] = { cells: new Array(20).fill(null) };
    build(served, 1, 0, "condo");
    build(served, 1, 2, "cafe"); // 1x1 food room on the same floor

    const bareRoom = (bare.rooms ?? [])[0]!;
    const servedRoom = (served.rooms ?? []).find((r) => r.kind === "condo")!;
    expect(roomEval(served, servedRoom).score).toBeGreaterThan(
      roomEval(bare, bareRoom).score,
    );
  });

  it("higher floors get a better view", () => {
    const low = newGame(5, "sandbox");
    low.cash = 500_000;
    low.stars = 5;
    low.floors[2] = { cells: new Array(20).fill(null) };
    build(low, 2, 0, "condo");

    const high = newGame(5, "sandbox");
    high.cash = 500_000;
    high.stars = 5;
    high.floors[20] = { cells: new Array(20).fill(null) };
    build(high, 20, 0, "condo");

    const lowRoom = (low.rooms ?? [])[0]!;
    const highRoom = (high.rooms ?? [])[0]!;
    expect(roomEval(high, highRoom).score).toBeGreaterThan(
      roomEval(low, lowRoom).score,
    );
  });

  it("installed extras calm the room", () => {
    const s = tower(2);
    const room = roomsOf(s)[0]!;
    const before = roomEval(s, room).score;
    expect(buyExtra(s, room.floor, room.col, "plants").ok).toBe(true);
    const after = roomEval(s, room).score;
    expect(after).toBeGreaterThan(before);
  });

  it("isTenantRoom flags the tenant housing kinds", () => {
    expect(isTenantRoom("condo")).toBe(true);
    expect(isTenantRoom("office")).toBe(true);
    expect(isTenantRoom("hotel")).toBe(true);
    expect(isTenantRoom("shop")).toBe(false);
    expect(isTenantRoom("fastfood")).toBe(false);
    expect(isTenantRoom("restroom")).toBe(false);
  });

  it("rent-kind rooms carry the market terms", () => {
    const s = tower(3);
    runTicks(s, 200);
    const condo = roomsOf(s).find((r) => r.kind === "condo")!;
    const office = roomsOf(s).find((r) => r.kind === "office")!;
    // Both kinds pay rent, so both feel the tier and the market. Seed 11 at
    // this depth is in quarter 0, which is always steady: market sat 0 and a
    // standard tier both read zero, so neither term shows in parts yet.
    const condoLabels = roomEval(s, condo).parts.map((p) => p.label);
    expect(condoLabels).not.toContain("Market");
    expect(condoLabels).not.toContain("Rent level vs market");
    // Premium rent reads as a negative term on rent-paying rooms only.
    setRentTier(s, "condo", "premium");
    const premium = roomEval(s, condo).parts.find((p) => p.label === "Rent level vs market");
    expect(premium).toBeDefined();
    expect(premium!.value).toBeLessThan(0);
    const officeAfter = roomEval(s, office).parts.map((p) => p.label);
    expect(officeAfter).not.toContain("Rent level vs market");
  });
});