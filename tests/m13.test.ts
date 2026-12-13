import { describe, expect, it } from "vitest";
import { advanceDays, newGame } from "../src/sim/game";
import { build } from "../src/sim/tower";
import { dayOf } from "../src/sim/tenants";
import { leaseSatOf, setRentTier } from "../src/sim/finance";
import {
  REVIEWS_CAP,
  agentHomes,
  agentMood,
  agentProfile,
  makePaper,
  maybeAddReview,
  personName,
} from "../src/sim/paper";
import type { GameState } from "../src/sim/types";

// M13 life & news: named agents with stable personas and moods, a weekly
// letters feed stored in state (optional field, legacy saves load), and the
// weekly paper derived on demand. Everything is hash-derived or state-derived
// — no RNG stream, so runs replay identically.

function tower(floors: number): GameState {
  const s = newGame(11, "sandbox");
  s.cash = 500_000;
  s.stars = 5;
  build(s, 0, 0, "lobby");
  build(s, 0, 2, "fastfood");
  build(s, 0, 3, "shop");
  for (let f = 1; f <= floors; f++) {
    s.floors[f] = { cells: new Array(20).fill(null) };
    build(s, f, 0, "condo");
    build(s, f, 1, "office");
  }
  return s;
}

describe("names & personas", () => {
  it("names are deterministic per (seed, id) and vary across both", () => {
    expect(personName(7, 3)).toBe(personName(7, 3));
    expect(personName(7, 3)).not.toBe(personName(7, 4));
    expect(personName(7, 3)).not.toBe(personName(8, 3));
    // Two words, both non-empty.
    const [first, last] = personName(7, 3).split(" ");
    expect(first).toBeTruthy();
    expect(last).toBeTruthy();
  });

  it("profiles are stable and carry a name plus a quirk", () => {
    const a = agentProfile(11, 5);
    const b = agentProfile(11, 5);
    expect(a).toEqual(b);
    expect(a.name).toBe(personName(11, 5));
    expect(a.note.length).toBeGreaterThan(5);
  });

  it("mood tracks lease satisfaction with per-person jitter", () => {
    const happy = tower(6);
    happy.people.residents = 40;
    advanceDays(happy, 20); // let services settle and demandMet climb
    const miserable = tower(2);
    miserable.people.residents = 50;
    miserable.avgWaitEwma = 30;
    setRentTier(miserable, "condo", "premium");
    advanceDays(miserable, 1);
    expect(leaseSatOf(happy)).toBeGreaterThan(leaseSatOf(miserable));
    const happyMood = agentMood(happy, 1);
    const sadMood = agentMood(miserable, 1);
    expect(happyMood).toBeGreaterThan(sadMood);
    // Jitter keeps individuals apart but within reach of the aggregate.
    expect(Math.abs(happyMood - leaseSatOf(happy))).toBeLessThanOrEqual(12);
    expect(happyMood).toBeGreaterThanOrEqual(0);
    expect(happyMood).toBeLessThanOrEqual(100);
  });

  it("homes point at real condo/office floors", () => {
    const s = tower(4);
    const resident = agentHomes(s, 9, 0);
    const worker = agentHomes(s, 9, 1);
    const visitor = agentHomes(s, 9, 2);
    expect(resident.home).not.toBeNull();
    expect(s.floors[resident.home!].cells).toContain("condo");
    expect(worker.work).not.toBeNull();
    expect(s.floors[worker.work!].cells).toContain("office");
    expect(visitor.home).toBeNull();
    expect(visitor.work).toBeNull();
  });
});

describe("the letters feed", () => {
  it("stays empty until the first weekly letter on day 8", () => {
    const s = tower(3);
    advanceDays(s, 6); // through day 7
    expect(dayOf(s)).toBe(7);
    expect(s.reviews ?? []).toHaveLength(0);
    advanceDays(s, 1); // day 8
    expect(dayOf(s)).toBe(8);
    expect(s.reviews!.length).toBeGreaterThanOrEqual(1);
    expect(s.reviews![0].day).toBe(8);
  });

  it("one letter per week, two in a big tower", () => {
    const small = tower(3);
    advanceDays(small, 15); // through day 16: letters on days 8 and 15
    expect(small.reviews!.filter((r) => r.day === 8)).toHaveLength(1);
    expect(small.reviews!.filter((r) => r.day === 15)).toHaveLength(1);

    const big = tower(8);
    big.people.residents = 500;
    big.people.workers = 500;
    advanceDays(big, 7); // to day 8
    expect(big.reviews!.filter((r) => r.day === 8)).toHaveLength(2);
  });

  it("a beloved tower gets loved letters; a bad one gets complaints", () => {
    const good = tower(6);
    good.people.residents = 60;
    advanceDays(good, 8);
    maybeAddReview(good); // force another letter on the same day
    const goodStars = good.reviews!.map((r) => r.stars);
    expect(Math.min(...goodStars)).toBeGreaterThanOrEqual(3);

    const bad = tower(2);
    for (const key of Object.keys(bad.floors)) {
      const fl = bad.floors[Number(key)];
      fl.cells = fl.cells.map((c) => (c === "fastfood" || c === "shop" ? null : c));
    }
    bad.people.residents = 300;
    bad.avgWaitEwma = 30;
    setRentTier(bad, "condo", "premium");
    advanceDays(bad, 8);
    const badStars = bad.reviews!.map((r) => r.stars);
    expect(Math.max(...badStars)).toBeLessThanOrEqual(3);
    // Complaint letters reference something real, and premium rent chafes.
    expect(bad.reviews!.some((r) => r.text.toLowerCase().includes("premium"))).toBe(true);
  });

  it("the feed is capped and keeps the newest letters", () => {
    const s = tower(3);
    s.reviews = Array.from({ length: REVIEWS_CAP + 5 }, (_, i) => ({
      day: i + 1,
      name: `Person ${i}`,
      stars: 3 as const,
      text: "old letter",
    }));
    maybeAddReview(s);
    expect(s.reviews).toHaveLength(REVIEWS_CAP);
    expect(s.reviews![REVIEWS_CAP - 1].day).toBe(dayOf(s));
  });

  it("two identical runs collect identical letters", () => {
    const run = () => {
      const s = tower(5);
      s.people.residents = 30;
      advanceDays(s, 30);
      return s.reviews;
    };
    expect(run()).toEqual(run());
  });
});

describe("the weekly paper", () => {
  it("numbers weeks and headlines the week's news", () => {
    const s = tower(6);
    s.people.residents = 20;
    advanceDays(s, 14); // through day 15: week 3
    const paper = makePaper(s);
    expect(paper.week).toBe(3);
    expect(paper.headline.length).toBeGreaterThan(10);
    expect(paper.lede.toLowerCase()).toContain("lease satisfaction");
    expect(paper.marketLine).toBeTruthy();
  });

  it("a moving-in week headlines the move-ins", () => {
    const s = tower(6);
    s.people.residents = 10;
    advanceDays(s, 8); // week 2 in progress
    // A prior peak above this week's count, so the record headline can't win.
    s.history.push({
      day: 5, cash: 0, income: 0, upkeep: 0, residents: 100, workers: 0,
      stress: 20, demandMet: 0.8, waitEwma: 2, movedIn: 0, movedOut: 0,
    });
    s.history.push({
      day: 8, cash: 0, income: 0, upkeep: 0, residents: 40, workers: 0,
      stress: 20, demandMet: 0.8, waitEwma: 2, movedIn: 30, movedOut: 0,
    });
    const paper = makePaper(s);
    expect(paper.headline).toContain("new residents");
    expect(paper.headline).toContain("Moving-in week");
  });

  it("survives an empty tower and collects this week's letters", () => {
    const s = newGame(3, "sandbox");
    const paper = makePaper(s);
    expect(paper.week).toBe(1);
    expect(paper.letters).toEqual([]);
    expect(paper.avgStars).toBeNull();

    s.people.residents = 10;
    advanceDays(s, 8);
    const p2 = makePaper(s);
    expect(p2.letters.length).toBeGreaterThanOrEqual(1);
    expect(p2.avgStars).not.toBeNull();
  });
});

describe("saves", () => {
  it("legacy saves without reviews keep working", () => {
    const s = tower(3);
    delete s.reviews;
    advanceDays(s, 8);
    expect(s.reviews!.length).toBeGreaterThanOrEqual(1); // lazily created
    // And the save round-trips through JSON untouched.
    const copy = JSON.parse(JSON.stringify(s)) as GameState;
    expect(copy.reviews).toEqual(s.reviews);
  });
});