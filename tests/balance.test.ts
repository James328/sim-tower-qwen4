import { describe, expect, it } from "vitest";
import { advanceDays, newGame } from "../src/sim/game";
import { build, placeElevator, setCars } from "../src/sim/tower";
import { dayOf } from "../src/sim/tenants";
import type { GameState } from "../src/sim/types";

// Balance check: a scripted "reasonable player" should be able to reach 2★
// (via a VIP pass) well within a few hundred in-game days, stay solvent, and
// keep tenant stress manageable. If this drifts, the tuning constants in
// defs.ts / tenants.ts / elevators.ts need a pass (see NOTES.md).

function buildCompetentTower(): GameState {
  const s = newGame(11);
  s.cash = 500_000; // test convenience: assume early-game earnings
  build(s, 0, 0, "lobby");
  // two shafts, three cars each — what a competent mid-1★ player runs
  placeElevator(s, 16, 0, 14, "standard");
  setCars(s, s.units[0].id, 3);
  placeElevator(s, 18, 0, 14, "standard");
  setCars(s, s.units[1].id, 3);
  // housing floors 1-6, offices 7-9 (cols 0-8)
  for (let f = 1; f <= 6; f++) for (let c = 0; c <= 8; c++) build(s, f, c, "condo");
  for (let f = 7; f <= 9; f++) for (let c = 0; c <= 8; c++) build(s, f, c, "office");
  // amenity + service spine (cols 10-12) — 1★-unlocked only, like a real
  // early game; restaurant/hotel/medical/parking arrive with 2★.
  build(s, 1, 10, "fastfood");
  build(s, 1, 11, "fastfood");
  build(s, 1, 12, "shop");
  build(s, 2, 10, "fastfood");
  build(s, 2, 11, "shop");
  build(s, 2, 12, "shop");
  build(s, 3, 10, "fastfood");
  build(s, 3, 11, "shop");
  build(s, 3, 12, "shop");
  build(s, -1, 10, "cleaning");
  build(s, -1, 11, "cleaning");
  build(s, -1, 12, "cleaning");
  build(s, -2, 10, "security");
  build(s, -2, 11, "security");
  return s;
}

describe("balance: a competent run reaches 2 stars", () => {
  it("reaches 2★ within 240 days, solvent and calm", () => {
    const s = buildCompetentTower();
    let vipSeen = false;
    for (let d = 0; d < 240 && s.stars < 2; d++) {
      advanceDays(s, 1);
      if (s.vip) vipSeen = true;
      expect(s.flags.over, `bankrupt on day ${dayOf(s)}`).toBe(false);
    }
    expect(vipSeen).toBe(true);
    expect(s.stars).toBeGreaterThanOrEqual(2);
    expect(s.people.residents).toBeGreaterThan(100);
    expect(s.cash).toBeGreaterThan(0);
    expect(s.people.stress).toBeLessThan(70);
  });

  it("keeps elevator waits tolerable with 6 cars", () => {
    const s = buildCompetentTower();
    advanceDays(s, 60);
    // 60 days in: waits should average well under a day of ticks.
    expect(s.avgWaitEwma).toBeLessThan(25);
    // A little frustration is fine (peak hours always bite), but it must stay
    // a trickle, not a flood.
    expect(s.lifetime.frustrated).toBeLessThan(1000);
  });
});
