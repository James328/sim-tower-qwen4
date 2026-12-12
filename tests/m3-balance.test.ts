import { describe, expect, it } from "vitest";
import { advanceDays, startScenario } from "../src/sim/game";
import { build, placeElevator, setCars } from "../src/sim/tower";
import type { GameState } from "../src/sim/types";

// M3 balance: every scenario must be winnable by a scripted "competent
// player" within a sane number of days and without going bankrupt. If one
// drifts, the scenario setup numbers or objective thresholds need a pass
// (see NOTES.md).

const DAY_LIMIT = 240;

type Op = (s: GameState) => boolean;

function countCells(s: GameState, id: string): number {
  let n = 0;
  for (const k of Object.keys(s.floors)) for (const c of s.floors[Number(k)].cells) if (c === id) n++;
  return n;
}

// A live strategy: runs a per-day decision function, so the player can react
// to cash/population instead of following a fixed queue. Bankruptcy still ends
// the run.
function playLive(id: string, play: (s: GameState, day: number) => void, days = DAY_LIMIT): GameState {
  const s = startScenario(id)!;
  for (let d = 0; d < days && !s.flags.won; d++) {
    play(s, d);
    advanceDays(s, 1);
    expect(s.flags.over, `${id}: bankrupt on day ${d + 1}`).toBe(false);
  }
  return s;
}

// A greedy build queue: each day, work through the plan while it is
// affordable — the closest thing to a player clicking through a build list.
function playScenario(id: string, plan: Op[], days = DAY_LIMIT): GameState {
  const s = startScenario(id)!;
  const queue = [...plan];
  for (let d = 0; d < days && !s.flags.won; d++) {
    while (queue.length) {
      const op = queue[0];
      if (!op(s)) break; // can't afford (or can't place) yet — retry tomorrow
      queue.shift();
    }
    advanceDays(s, 1);
    expect(s.flags.over, `${id}: bankrupt on day ${d + 1}`).toBe(false);
  }
  return s;
}

describe("scenario balance", () => {
  it("No Way In: a lobby plus a few services reopens the tower", () => {
    const s = playScenario("no-way-in", [
      (s) => build(s, 0, 0, "lobby").ok,
      (s) => build(s, 0, 10, "shop").ok,
      (s) => build(s, 0, 11, "shop").ok,
      (s) => build(s, 0, 12, "fastfood").ok,
      (s) => build(s, -1, 6, "cleaning").ok,
      (s) => build(s, -1, 7, "cleaning").ok,
    ]);
    expect(s.scenario!.done, `done: ${s.scenario!.done}`).toEqual([
      "doors-open",
      "calm",
      "reopen",
    ]);
    expect(s.flags.won).toBe(true);
  });

  it("The Bottleneck: more cars, shops and a second shaft calm the tower", () => {
    const s = playScenario("bottleneck", [
      (s) => setCars(s, s.units[0].id, 3).ok, // +2 cars on the lone shaft
      (s) => build(s, 0, 10, "shop").ok,
      (s) => build(s, 0, 11, "shop").ok,
      (s) => build(s, 0, 12, "fastfood").ok,
      (s) => build(s, -1, 5, "cleaning").ok,
      (s) => build(s, -1, 6, "cleaning").ok,
      (s) => placeElevator(s, 16, 0, 15, "standard").ok,
      (s) => setCars(s, s.units[1].id, 2).ok,
      (s) => build(s, 0, 13, "fastfood").ok,
      (s) => build(s, -1, 7, "cleaning").ok,
    ]);
    expect(s.scenario!.done, `done: ${s.scenario!.done}`).toEqual([
      "smooth",
      "needs",
      "stable",
    ]);
    expect(s.flags.won).toBe(true);
  });

  it("Broke Back: food + cleaning first, then grow into the black", () => {
    const s = playLive("broke-back", (st) => {
      // Day-0 triage: food + cleaning (the hint), then rooms as cash allows.
      if (countCells(st, "fastfood") < 1) build(st, 0, 6, "fastfood");
      if (countCells(st, "cleaning") < 1) build(st, -1, 6, "cleaning");
      // Grow rooms when comfortably above water.
      if (st.cash > 9_000) {
        for (let f = 6; f <= 7; f++)
          for (let c = 4; c <= 9; c++) if (!st.floors[f]?.cells[c]) build(st, f, c, "condo");
        for (let f = 8; f <= 9; f++)
          for (let c = 4; c <= 9; c++) if (!st.floors[f]?.cells[c]) build(st, f, c, "office");
      }
      // Amenity scaling with population.
      const pop = st.people.residents + st.people.workers;
      if (st.cash > 5_000) {
        const ff = countCells(st, "fastfood");
        if (ff < Math.ceil(pop / 110) + 1 && ff < 4) build(st, 0, 6 + ff, "fastfood");
        const sh = countCells(st, "shop");
        if (sh < Math.ceil(pop / 120) + 1 && sh < 4) build(st, 0, 9 + sh, "shop");
        if (countCells(st, "cleaning") < 2) build(st, -1, 7, "cleaning");
      }
    });
    expect([...s.scenario!.done].sort(), `done: ${s.scenario!.done}`).toEqual(
      ["needs", "booming", "black"].sort(),
    );
    expect(s.flags.won).toBe(true);
  });

  it("Low Rise: a phased, reserve-aware build earns 2★ under the cap", () => {
    let phase0Done = false;
    const s = playLive("low-rise", (st) => {
      if (!phase0Done) {
        phase0Done = true;
        build(st, 0, 0, "lobby");
        placeElevator(st, 10, 0, 10, "standard");
        setCars(st, st.units[0].id, 2);
        build(st, 0, 12, "fastfood");
        build(st, 0, 13, "fastfood");
        build(st, 0, 14, "shop");
        build(st, 0, 15, "shop");
        build(st, -1, 12, "cleaning");
        for (let c = 0; c <= 8; c++) build(st, 1, c, "office");
        for (let c = 0; c <= 8; c++) build(st, 2, c, "condo");
        return;
      }
      const RESERVE = 2_500;
      const pop = st.people.residents + st.people.workers;
      const condos = countCells(st, "condo");
      // 1. Amenity scaling once the crowd outgrows 2+2+1 (VIP needs demandMet >= 0.45).
      if (st.cash > 6_000 + RESERVE && pop > 200) {
        const ff = countCells(st, "fastfood");
        if (ff < 4) return void build(st, 0, [12, 13, 16, 17][ff], "fastfood");
        const shops = countCells(st, "shop");
        if (shops < 3) return void build(st, 0, [14, 15, 18][shops], "shop");
        if (countCells(st, "cleaning") < 2) return void build(st, -1, 13, "cleaning");
      }
      // 2. More cars for waits (VIP needs avgWait <= 25).
      const cars = st.units[0]?.carCount ?? 0;
      if (cars < 4 && st.cash > 8_000 + RESERVE) {
        setCars(st, st.units[0].id, cars + 1);
        return;
      }
      // 3. Condo trickle: one cell a day while comfortably above the reserve.
      if (condos < 42 && st.cash > 12_000 + RESERVE) {
        outer: for (let f = 3; f <= 6; f++)
          for (let c = 0; c <= 8; c++)
            if (!st.floors[f]?.cells[c]) {
              build(st, f, c, "condo");
              break outer;
            }
      }
    });
    expect([...s.scenario!.done].sort(), `done: ${s.scenario!.done}`).toEqual(
      ["homes", "desks", "served", "twostar"].sort(),
    );
    expect(s.flags.won).toBe(true);
  });
});
