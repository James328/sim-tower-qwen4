import { beforeEach, describe, expect, it } from "vitest";
import { newGame } from "../src/sim/game";
import { STAR_THRESHOLDS, checkWin, starReady } from "../src/sim/progression";
import type { GameState } from "../src/sim/types";

let s: GameState;
beforeEach(() => {
  s = newGame(1);
});

describe("progression", () => {
  it("starReady needs population, variety and demand coverage", () => {
    const t = STAR_THRESHOLDS[2]!;
    s.people.residents = t.pop;
    s.builtTypes = Array.from({ length: t.types }, (_, i) => `type${i}`);
    s.demandMet = t.demandMet;
    expect(starReady(s)).toBe(true);

    s.people.residents = t.pop - 1;
    expect(starReady(s)).toBe(false);
    s.people.residents = t.pop;
    s.builtTypes = s.builtTypes.slice(0, t.types - 1);
    expect(starReady(s)).toBe(false);
    s.builtTypes.push("extra");
    s.demandMet = t.demandMet - 0.1;
    expect(starReady(s)).toBe(false);
  });

  it("never offers a star beyond 5", () => {
    s.stars = 5;
    expect(starReady(s)).toBe(false);
  });

  it("checkWin fires only with 5★ and the Beacon", () => {
    s.stars = 5;
    checkWin(s);
    expect(s.flags.won).toBe(false); // no beacon yet
    s.beaconBuilt = true;
    checkWin(s);
    expect(s.flags.won).toBe(true);
    expect(s.notices.some((n) => n.kind === "win")).toBe(true);
    checkWin(s); // idempotent
    expect(s.notices.filter((n) => n.kind === "win").length).toBe(1);
  });
});
