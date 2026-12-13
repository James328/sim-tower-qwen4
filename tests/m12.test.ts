import { describe, expect, it } from "vitest";
import { advance, advanceDays, newGame } from "../src/sim/game";
import { build } from "../src/sim/tower";
import { dayOf } from "../src/sim/tenants";
import {
  LOAN_RATE,
  MARKETS,
  QUARTER_DAYS,
  borrow,
  leaseSatOf,
  loanHeadroom,
  marketAt,
  propertyTaxDue,
  quarterOf,
  repayLoan,
  rentIncomeMult,
  rentTierOf,
  setRentTier,
  towerValue,
} from "../src/sim/finance";
import type { GameState } from "../src/sim/types";

// M12 money & tenants: rent levels (income × move-in pull), a deterministic
// quarterly market, tower value with a loan line and quarterly property tax,
// and lease satisfaction gating growth / driving move-outs. Legacy saves
// (no rentTier/loan) keep working; SAVE_VERSION stays 1.

function tower(floors: number): GameState {
  const s = newGame(11, "sandbox");
  s.cash = 500_000;
  s.stars = 5;
  build(s, 0, 0, "lobby");
  // A little food/shopping spine so demandMet stays above the move-in gate —
  // an amenity-less tower reads demandMet 0 and no one moves in.
  build(s, 0, 2, "fastfood");
  build(s, 0, 3, "shop");
  for (let f = 1; f <= floors; f++) {
    s.floors[f] = { cells: new Array(20).fill(null) };
    build(s, f, 0, "condo");
    build(s, f, 1, "office");
  }
  return s;
}

describe("quarterly market", () => {
  it("quarter 0 is always steady, later quarters are seed-deterministic", () => {
    expect(marketAt(11, 1).state).toBe("steady");
    expect(marketAt(11, QUARTER_DAYS).state).toBe("steady"); // last day of Q1
    expect(marketAt(11, QUARTER_DAYS + 1).quarter).toBe(1);
    for (const day of [91, 137, 181, 271, 366]) {
      expect(marketAt(11, day)).toEqual(marketAt(11, day));
    }
  });

  it("different seeds see different market sequences (across many seeds)", () => {
    // Not a per-seed guarantee, but across 20 seeds at least one Q2 must
    // differ from steady — otherwise the hash is degenerate.
    const seen = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) seen.add(marketAt(seed, 91).state);
    expect(seen.size).toBeGreaterThan(1);
  });

  it("quarter boundaries land on day 91, 181, …", () => {
    expect(quarterOf(1)).toBe(0);
    expect(quarterOf(90)).toBe(0);
    expect(quarterOf(91)).toBe(1);
    expect(quarterOf(181)).toBe(2);
  });
});

describe("rent levels", () => {
  it("premium raises daily rent income, discount lowers it", () => {
    const run = (tier: "discount" | "standard" | "premium"): number => {
      const s = tower(2);
      s.people.residents = 10;
      setRentTier(s, "condo", tier);
      advanceDays(s, 1);
      return s.dayStats.rent;
    };
    const lo = run("discount");
    const std = run("standard");
    const hi = run("premium");
    // Q1 is steady, so these are pure tier multipliers of 10 × $6.
    expect(std).toBeCloseTo(60, 6);
    expect(lo).toBeCloseTo(60 * MARKETS.steady.income * 0.8, 6);
    expect(hi).toBeCloseTo(60 * 1.3, 6);
    expect(lo).toBeLessThan(std);
    expect(std).toBeLessThan(hi);
  });

  it("discount rents pull move-ins faster than premium", () => {
    const grow = (tier: "discount" | "premium"): number => {
      const s = tower(6);
      s.people.residents = 5;
      setRentTier(s, "condo", tier);
      advanceDays(s, 5); // short window: both stay under the capacity cap
      return s.people.residents;
    };
    expect(grow("discount")).toBeGreaterThan(grow("premium"));
  });

  it("defaults to standard on legacy saves", () => {
    const s = tower(1);
    delete (s as Partial<GameState>).rentTier;
    expect(rentTierOf(s, "condo")).toBe("standard");
    expect(rentTierOf(s, "office")).toBe("standard");
  });
});

describe("lease satisfaction", () => {
  it("reacts to rent tier, market and service quality", () => {
    const s = tower(2);
    s.serviceMet = 1;
    s.demandMet = 1;
    s.avgWaitEwma = 0;
    s.people.stress = 10;
    const std = leaseSatOf(s);
    setRentTier(s, "condo", "discount");
    const disc = leaseSatOf(s);
    setRentTier(s, "condo", "premium");
    const prem = leaseSatOf(s);
    expect(disc).toBeGreaterThan(std);
    expect(std).toBeGreaterThan(prem);
  });

  it("a miserable tower leaks residents through the lease rule", () => {
    // No services and no amenities: demandMet and serviceMet recompute to ~0
    // every tick, stress climbs towards ~90, waits are long. Premium rent on
    // top chafes. That combination must push lease satisfaction under the
    // move-out line.
    const s = tower(2);
    for (const key of Object.keys(s.floors)) {
      const fl = s.floors[Number(key)];
      fl.cells = fl.cells.map((c) => (c === "fastfood" || c === "shop" ? null : c));
    }
    s.people.residents = 1000;
    s.avgWaitEwma = 30;
    setRentTier(s, "condo", "premium");
    advanceDays(s, 1);
    expect(leaseSatOf(s)).toBeLessThan(38);
    expect(s.people.residents).toBeLessThan(1000);
    expect(s.dayStats.movedOut).toBeGreaterThan(0);
  });

  it("a happy tower keeps growing", () => {
    const s = tower(6);
    advanceDays(s, 20);
    expect(leaseSatOf(s)).toBeGreaterThan(45);
    expect(s.people.residents).toBeGreaterThan(0);
  });
});

describe("tower value, loans & tax", () => {
  it("tower value grows with the tower and caps borrowing at 50%", () => {
    const s = tower(2);
    const v = towerValue(s);
    expect(v).toBeGreaterThan(0);
    build(s, 3, 0, "condo");
    expect(towerValue(s)).toBeGreaterThan(v);
    expect(loanHeadroom(s)).toBe(Math.round(towerValue(s) * 0.5)); // no loan yet
  });

  it("borrow adds cash and debt (clamped to headroom), interest accrues, repay clears", () => {
    const s = tower(2); // small tower: headroom < one $5k step or barely above
    const head = loanHeadroom(s);
    const cashBefore = s.cash;
    const r = borrow(s);
    expect(r.ok).toBe(true);
    expect(r.amount).toBeLessThanOrEqual(head);
    expect(s.cash).toBe(cashBefore + r.amount);
    expect(s.loan).toBe(r.amount);
    // One day of interest on the balance.
    s.people.residents = 0;
    advanceDays(s, 1);
    const expectedInterest = Math.round(r.amount * LOAN_RATE);
    expect(s.dayStats.interest).toBe(expectedInterest);
    expect(s.loan).toBe(r.amount + expectedInterest);
    // Repay what we can.
    const debt = s.loan!;
    const cash = s.cash;
    const p = repayLoan(s);
    expect(p.ok).toBe(true);
    expect(p.amount).toBe(Math.min(debt, Math.floor(cash)));
    expect(s.loan).toBe(debt - p.amount);
  });

  it("borrowing clamps to headroom, then refuses; nothing to repay without a loan", () => {
    const s = newGame(5, "sandbox"); // bare 1★ tower: value is just the star premium
    expect(towerValue(s)).toBe(4000);
    const r1 = borrow(s);
    expect(r1.ok).toBe(true);
    expect(r1.amount).toBe(2000); // clamped to 50% of value, below the $5k step
    expect(borrow(s).ok).toBe(false); // headroom exhausted
    expect(repayLoan(newGame(6, "sandbox")).ok).toBe(false); // no loan
  });

  it("property tax lands on day 91 with a notice; no tax before", () => {
    const s = tower(3);
    advanceDays(s, QUARTER_DAYS - 1); // through day 90
    expect(dayOf(s)).toBe(QUARTER_DAYS);
    expect(s.dayStats.tax ?? 0).toBe(0);
    const expected = propertyTaxDue(s);
    advanceDays(s, 1); // day 91
    expect(dayOf(s)).toBe(QUARTER_DAYS + 1);
    expect(s.dayStats.tax).toBe(expected);
    expect(s.notices.some((n) => n.text.includes("Property tax"))).toBe(true);
    // And the new quarter's market is announced too.
    expect(s.notices.some((n) => n.text.includes("Q2 market"))).toBe(true);
  });
});

describe("compat & determinism", () => {
  it("legacy saves without M12 fields simulate unchanged", () => {
    const s = tower(2);
    const plain = JSON.parse(JSON.stringify(s)) as GameState;
    delete plain.rentTier;
    delete plain.loan;
    expect(() => advance(plain)).not.toThrow();
    expect(() => advanceDays(plain, 5)).not.toThrow();
    expect(rentIncomeMult(plain, "condo")).toBeCloseTo(MARKETS.steady.income, 6);
  });

  it("a seeded run with loans and rent tiers is deterministic", () => {
    const run = (): string => {
      const s = tower(4);
      s.people.residents = 30;
      s.people.workers = 20;
      setRentTier(s, "condo", "premium");
      setRentTier(s, "office", "discount");
      borrow(s);
      borrow(s);
      for (let i = 0; i < 400; i++) advance(s);
      repayLoan(s);
      return JSON.stringify([s.cash, s.loan, s.people, s.dayStats, s.notices]);
    };
    expect(run()).toBe(run());
  });
});