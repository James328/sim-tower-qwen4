import { def } from "./defs";
import { roomList, roomScale } from "./rooms";
import { dayOf } from "./types";
import type { GameState, RentTier } from "./types";

// RentTier lives in types.ts (GameState stores it); re-exported for callers.
export type { RentTier };

// M12 money & tenants: rent levels per room type, a quarterly market that
// moves rent income and move-in pull, tower value with a loan line and
// quarterly property tax, and an aggregate lease-satisfaction metric that
// feeds tenant growth and move-outs. Everything here is a pure function of
// GameState (the market derives from seed + quarter, never the RNG stream),
// so determinism and legacy saves (all new fields optional) hold.

// ---- rent levels ----

export type RentKind = "condo" | "office"; // the two types that charge rent

export const RENT_TIERS: Record<RentTier, { label: string; income: number; pull: number }> = {
  discount: { label: "Low", income: 0.8, pull: 1.4 },
  standard: { label: "Standard", income: 1.0, pull: 1.0 },
  premium: { label: "Premium", income: 1.3, pull: 0.55 },
};

export function rentTierOf(state: GameState, kind: RentKind): RentTier {
  return state.rentTier?.[kind] ?? "standard";
}

export function setRentTier(state: GameState, kind: RentKind, tier: RentTier): void {
  state.rentTier = { ...(state.rentTier ?? {}), [kind]: tier };
}

// Combined income multiplier for a rent-charging kind: rent tier × market.
export function rentIncomeMult(state: GameState, kind: RentKind): number {
  return RENT_TIERS[rentTierOf(state, kind)].income * marketAt(state.seed, dayOf(state)).income;
}

// Combined move-in pull for a rent-charging kind (scales daily growth).
export function rentPullMult(state: GameState, kind: RentKind): number {
  return RENT_TIERS[rentTierOf(state, kind)].pull * marketAt(state.seed, dayOf(state)).pull;
}

// ---- quarterly market ----

export type MarketState = "cooling" | "steady" | "heating" | "booming";

export const QUARTER_DAYS = 90;

export const MARKETS: Record<MarketState, { label: string; income: number; pull: number; sat: number }> = {
  cooling: { label: "Cooling", income: 0.9, pull: 0.85, sat: -4 },
  steady: { label: "Steady", income: 1.0, pull: 1.0, sat: 0 },
  heating: { label: "Heating", income: 1.08, pull: 1.15, sat: 2 },
  booming: { label: "Booming", income: 1.18, pull: 1.35, sat: 4 },
};

export function quarterOf(day: number): number {
  return Math.floor((day - 1) / QUARTER_DAYS);
}

// Deterministic per-quarter market: quarter 0 is always Steady (a gentle
// start), later quarters come from a weighted hash of (seed, quarter) — the
// same run always sees the same market sequence, and it never depends on how
// the player played.
export function marketAt(seed: number, day: number): { state: MarketState; label: string; income: number; pull: number; sat: number; quarter: number } {
  const q = quarterOf(day);
  let idx: number;
  if (q <= 0) {
    idx = 1; // steady
  } else {
    let h = (seed ^ Math.imul(q, 0x9e3779b9)) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 0x85ebca6b) >>> 0;
    const roll = h % 100;
    idx = roll < 25 ? 0 : roll < 65 ? 1 : roll < 90 ? 2 : 3; // cooling/steady/heating/booming
  }
  const state: MarketState = (["cooling", "steady", "heating", "booming"] as const)[idx];
  return { state, ...MARKETS[state], quarter: q };
}

// ---- tower value, loan, tax ----

export const LOAN_RATE = 0.0004; // daily interest on the loan balance (~1.2%/month)
export const LOAN_STEP = 5000; // UI borrow step
export const TAX_RATE = 0.0125; // quarterly property tax, fraction of tower value

// What the tower is worth on the market: three-quarters of what went into it
// (rooms at build cost, elevator shafts at their invested amount) plus a
// prestige premium per star.
export function towerValue(state: GameState): number {
  let v = 0;
  // M15: rooms, not cells — a 2x1 condo is one build cost, not two.
  for (const r of roomList(state)) v += def(r.kind).cost * 0.75 * roomScale(r);
  for (const u of state.units) v += u.invested * 0.75;
  v += state.stars * 4000;
  return Math.round(v);
}

export function loanHeadroom(state: GameState): number {
  return Math.max(0, Math.round(towerValue(state) * 0.5) - (state.loan ?? 0));
}

// Borrow in LOAN_STEP chunks, clamped to the headroom (50% of tower value).
export function borrow(state: GameState): { ok: boolean; msg?: string; amount: number } {
  const head = loanHeadroom(state);
  const amount = Math.min(LOAN_STEP, head);
  if (amount <= 0) return { ok: false, msg: "No borrowing headroom — grow the tower first.", amount: 0 };
  state.loan = (state.loan ?? 0) + amount;
  state.cash += amount;
  return { ok: true, msg: `Borrowed $${amount.toLocaleString()} at ${(LOAN_RATE * 3000).toFixed(1)}%/month.`, amount };
}

// Repay as much of the loan as cash allows.
export function repayLoan(state: GameState): { ok: boolean; msg?: string; amount: number } {
  const debt = state.loan ?? 0;
  if (debt <= 0) return { ok: false, msg: "No loan to repay.", amount: 0 };
  const amount = Math.min(debt, Math.max(0, Math.floor(state.cash)));
  if (amount <= 0) return { ok: false, msg: "No cash to repay with.", amount: 0 };
  state.loan = debt - amount;
  state.cash -= amount;
  return { ok: true, msg: `Repaid $${amount.toLocaleString()}.`, amount };
}

// Interest accrued on the loan balance for one day (called from applyDay).
export function loanInterestDue(state: GameState): number {
  return Math.round((state.loan ?? 0) * LOAN_RATE);
}

// Property tax for the quarter that just ended (0 when the tower is empty).
export function propertyTaxDue(state: GameState): number {
  return Math.round(towerValue(state) * TAX_RATE);
}

// ---- lease satisfaction ----

// Aggregate 0..100 lease satisfaction: how happy residents are with their
// arrangement. Rent tier matters more when the market is weak (a premium
// tower in a cooling market chafes); services, needs and short waits help;
// stress and a stretched wallet hurt. Drives move-outs and gates move-ins.
export function leaseSatOf(state: GameState): number {
  const m = marketAt(state.seed, dayOf(state));
  const tier = rentTierOf(state, "condo");
  // Premium rent irritates more in a weak market, less in a hot one.
  const tierSens = m.state === "cooling" ? 1.5 : m.state === "steady" ? 1 : 0.4;
  const tierFit = tier === "discount" ? 6 : tier === "premium" ? -8 : 0;
  const sat =
    52 +
    18 * state.serviceMet +
    14 * state.demandMet +
    10 * (1 - Math.min(1, state.avgWaitEwma / 30)) -
    0.25 * state.people.stress +
    tierFit * tierSens +
    m.sat;
  return Math.max(0, Math.min(100, Math.round(sat)));
}