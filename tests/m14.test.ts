import { describe, expect, it } from "vitest";
import { advanceDays, newGame } from "../src/sim/game";
import { build, placeElevator } from "../src/sim/tower";
import { dayOf } from "../src/sim/tenants";
import { makeRng } from "../src/sim/rng";
import { difficultyDef } from "../src/sim/difficulty";
import {
  INCIDENT_CAP,
  INCIDENT_COST,
  checkIncidents,
  fixIncident,
  incidentStressTerm,
} from "../src/sim/incidents";
import {
  WEATHERS,
  forecast,
  weatherAt,
  weatherStressTerm,
} from "../src/sim/weather";
import { SEASONS, type Season } from "../src/sim/seasons";
import { TICKS_PER_DAY, type GameState, type Incident } from "../src/sim/types";

// M14 weather & incidents: a hash-derived daily weather with an honest
// forecast, effect hooks into footfall/energy/stress, and small fixable
// incidents on the seeded event stream. Weather is optional state-free;
// incidents are an optional saved field, so legacy saves load unchanged.

function tower(floors: number): GameState {
  const s = newGame(11, "normal"); // sandbox would mute incidents along with events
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

function dayWith(seed: number, season: Season, want: string, from = 1, to = 365): number | null {
  for (let d = from; d <= to; d++) {
    const s = SEASONS[Math.floor((d - 1) / 30) % 4];
    if (s !== season) continue;
    if (weatherAt(seed, d, season).weather === want) return d;
  }
  return null;
}

describe("weather", () => {
  it("is deterministic per (seed, day, season)", () => {
    expect(weatherAt(7, 40, "Spring")).toEqual(weatherAt(7, 40, "Spring"));
    // A full year replays identically.
    const year = (seed: number) =>
      Array.from({ length: 365 }, (_, i) => weatherAt(seed, i + 1, SEASONS[Math.floor(i / 30) % 4]).weather);
    expect(year(3)).toEqual(year(3));
    expect(year(3)).not.toEqual(year(4));
  });

  it("keeps heatwaves to summer and snow to winter", () => {
    for (let seed = 1; seed <= 20; seed++) {
      for (let d = 1; d <= 365; d++) {
        const season = SEASONS[Math.floor((d - 1) / 30) % 4];
        const w = weatherAt(seed, d, season).weather;
        if (w === "heat") expect(season).toBe("Summer");
        if (w === "snow") expect(season).toBe("Winter");
      }
    }
  });

  it("all six kinds appear across a year for some seed", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const seen = new Set(
        Array.from({ length: 365 }, (_, i) => weatherAt(seed, i + 1, SEASONS[Math.floor(i / 30) % 4]).weather),
      );
      if (seen.size === 6) return;
    }
    throw new Error("no seed produced all six weather kinds in a year");
  });

  it("storm chills footfall, heatwave raises the energy load", () => {
    expect(WEATHERS.storm.footfall).toBeLessThan(WEATHERS.clear.footfall);
    expect(WEATHERS.snow.footfall).toBeLessThan(1);
    expect(WEATHERS.heat.energy).toBeGreaterThan(1);
    expect(WEATHERS.clear.stress).toBe(0);
    expect(WEATHERS.storm.stress).toBeGreaterThan(WEATHERS.rain.stress);
  });

  it("the forecast matches the days it points at", () => {
    const s = tower(2);
    const f = forecast(s, 3);
    expect(f).toHaveLength(3);
    const day = dayOf(s);
    for (let i = 0; i < 3; i++) {
      const season = SEASONS[Math.floor((day + i + 1 - 1) / 30) % 4];
      expect(f[i].weather).toBe(weatherAt(s.seed, day + i + 1, season).weather);
    }
  });

  it("a storm day keeps the tower emptier than a clear day", () => {
    // One seed with both a storm day and a clear day inside the same season,
    // so footfall is the only thing that really differs.
    let stormDay: number | null = null;
    let clearDay: number | null = null;
    for (let seed = 1; seed <= 50; seed++) {
      const a = dayWith(seed, "Spring", "storm", 1, 30);
      const b = dayWith(seed, "Spring", "clear", 1, 30);
      if (a !== null && b !== null) {
        stormDay = a;
        clearDay = b;
        break;
      }
    }
    expect(stormDay).not.toBeNull();
    expect(clearDay).not.toBeNull();

    const run = (day: number): number => {
      const s = tower(6);
      // Plenty of amenity capacity so the visitor target is demand-bound,
      // not supply-bound — otherwise both days clamp to the same ceiling.
      for (const c of [4, 5, 6]) build(s, 0, c, "fastfood");
      for (const c of [7, 8, 9, 10, 11]) build(s, 0, c, "shop");
      s.people.residents = 60;
      s.people.workers = 40;
      s.tick = (day - 1) * TICKS_PER_DAY;
      advanceDays(s, 1);
      return s.people.visitors;
    };
    expect(run(stormDay!)).toBeLessThan(run(clearDay!));
  });

  it("weather stress pressure is flat and difficulty-scaled", () => {
    const s = tower(3);
    // Find a storm day for this seed and park the sim on it.
    let stormDay: number | null = null;
    for (let d = 1; d <= 365; d++) {
      const season = SEASONS[Math.floor((d - 1) / 30) % 4];
      if (weatherAt(s.seed, d, season).weather === "storm") {
        stormDay = d;
        break;
      }
    }
    expect(stormDay).not.toBeNull();
    s.tick = (stormDay! - 1) * TICKS_PER_DAY;
    const term = weatherStressTerm(s);
    expect(term).toBe(WEATHERS.storm.stress * difficultyDef(s).stressMult);
    expect(term).toBeGreaterThan(0);
  });
});

describe("incidents", () => {
  it("stays quiet for the first week", () => {
    const s = tower(4);
    advanceDays(s, 6); // through day 7
    expect(dayOf(s)).toBe(7);
    expect(s.incidents ?? []).toHaveLength(0);
  });

  it("a busy tower sees incidents over a few months", () => {
    const t = tower(8);
    t.people.residents = 300;
    t.people.workers = 200;
    const seen = new Set<string>();
    for (let d = 0; d < 90; d++) {
      advanceDays(t, 1);
      for (const inc of t.incidents ?? []) {
        seen.add(`${inc.id}:${inc.kind}`);
      }
    }
    // At ~6-10% per day across 90 days, at least one kind must have appeared.
    expect(seen.size).toBeGreaterThanOrEqual(1);
  });

  it("caps at two simultaneous incidents", () => {
    const s = tower(5);
    s.people.residents = 200;
    let rng = makeRng(99);
    let maxSeen = 0;
    for (let i = 0; i < 1500; i++) {
      // Advance a day each roll so ids stay unique and expiry keeps up.
      s.tick += TICKS_PER_DAY;
      checkIncidents(s, rng);
      rng = makeRng(1000 + i);
      maxSeen = Math.max(maxSeen, (s.incidents ?? []).length);
      expect((s.incidents ?? []).length).toBeLessThanOrEqual(INCIDENT_CAP);
    }
    expect(maxSeen).toBeGreaterThan(0);
  });

  it("elevator trouble takes a car down; fixing it gets it moving again", () => {
    const s = tower(4);
    // A shaft to break.
    placeElevator(s, 10, 0, 4, "standard");
    let rng = makeRng(5);
    let found: Incident | null = null;
    for (let i = 0; i < 500 && !found; i++) {
      s.tick += TICKS_PER_DAY;
      checkIncidents(s, rng);
      rng = makeRng(5000 + i);
      found = (s.incidents ?? []).find((x) => x.kind === "elevator") ?? null;
    }
    expect(found).not.toBeNull();
    const u = s.units.find((x) => x.id === found!.unitId)!;
    expect((u.cars[found!.carIndex].outFor ?? 0)).toBeGreaterThan(0);

    s.cash = 10_000;
    const r = fixIncident(s, found!.id);
    expect(r.ok).toBe(true);
    expect(s.cash).toBe(10_000 - INCIDENT_COST.elevator);
    expect((s.incidents ?? []).some((x) => x.id === found!.id)).toBe(false);
    expect(u.cars[found!.carIndex].outFor ?? 0).toBe(0);
  });

  it("fixes cost cash and refuse without it; expiry removes incidents", () => {
    const s = tower(5);
    s.people.residents = 200;
    let rng = makeRng(7);
    let inc: GameState["incidents"] = undefined;
    for (let i = 0; i < 400 && !inc?.length; i++) {
      s.tick += TICKS_PER_DAY;
      checkIncidents(s, rng);
      rng = makeRng(7000 + i);
      inc = s.incidents;
    }
    expect(inc!.length).toBeGreaterThan(0);
    const first = inc![0];

    s.cash = 0;
    expect(fixIncident(s, first.id).ok).toBe(false);
    expect((s.incidents ?? []).some((x) => x.id === first.id)).toBe(true);

    s.cash = 50_000;
    expect(fixIncident(s, first.id).ok).toBe(true);

    // Expiry: park past the end day and roll again.
    s.tick = (first.endDay + 1 - 1) * TICKS_PER_DAY + 1;
    checkIncidents(s, makeRng(11));
    expect((s.incidents ?? []).some((x) => x.id === first.id)).toBe(false);
    expect(fixIncident(s, first.id).ok).toBe(false); // already over
  });

  it("incident stress scales with the tower's complaints", () => {
    const s = tower(3);
    expect(incidentStressTerm(s)).toBe(0);
    s.incidents = [
      { id: 1, kind: "burst", floor: 2, unitId: null, carIndex: -1, startDay: 1, endDay: 99 },
      { id: 2, kind: "power", floor: null, unitId: null, carIndex: -1, startDay: 1, endDay: 99 },
    ];
    expect(incidentStressTerm(s)).toBe((6 + 5) * difficultyDef(s).stressMult);
    // Expired incidents do not press on anyone.
    s.incidents[0].endDay = dayOf(s) - 1;
    expect(incidentStressTerm(s)).toBe(5 * difficultyDef(s).stressMult);
  });

  it("two identical runs see identical incidents", () => {
    const run = () => {
      const s = tower(6);
      s.people.residents = 250;
      advanceDays(s, 60);
      return (s.incidents ?? []).map((i) => `${i.id}:${i.kind}:${i.floor}:${i.unitId}`);
    };
    expect(run()).toEqual(run());
  });

  it("legacy saves without incidents keep working", () => {
    const s = tower(3);
    delete s.incidents;
    advanceDays(s, 30);
    // No crash, and the field appears lazily once something rolls.
    expect(s.incidents === undefined || Array.isArray(s.incidents)).toBe(true);
  });
});