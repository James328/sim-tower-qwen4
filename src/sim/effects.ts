import { TICKS_PER_DAY, type EffectKind, type FacilityDef, type GameState } from "./types";

// M5 timed effects: small stored modifiers with an inclusive last day, plus
// the cooldown bookkeeping for the wider event pool. Leaf module (types only)
// so sim systems and events can all import it without cycles.

export function nowDay(state: GameState): number {
  return Math.floor(state.tick / TICKS_PER_DAY) + 1;
}

export function hasEffect(state: GameState, kind: EffectKind): boolean {
  const day = nowDay(state);
  return state.effects.some((e) => e.kind === kind && e.untilDay >= day);
}

export function addEffect(state: GameState, kind: EffectKind, days: number): void {
  const day = nowDay(state);
  state.effects = state.effects.filter((e) => e.kind !== kind);
  state.effects.push({ kind, untilDay: day + days - 1 });
}

// Drop effects whose window has closed. Called at each day rollover.
export function pruneEffects(state: GameState): void {
  const day = nowDay(state);
  state.effects = state.effects.filter((e) => e.untilDay >= day);
}

// Construction cost, discounted while a boom runs.
export const BOOM_DISCOUNT = 0.75;

export function buildCost(state: GameState, d: FacilityDef): number {
  return hasEffect(state, "boom") ? Math.round(d.cost * BOOM_DISCOUNT) : d.cost;
}

// Upkeep multiplier while a bust runs.
export const BUST_UPKEEP_MULT = 1.25;

// Elevator speed multiplier while technicians are on strike.
export const STRIKE_SPEED_MULT = 0.6;

// First day each event kind may fire in a fresh run: the opening days stay
// calm while the player finds their feet.
export const EVENT_START_DAYS: Record<string, number> = {
  inspection: 20,
  strike: 30,
  boom: 25,
  bust: 30,
  viral: 25,
  celebrity: 15,
};

export function initialEventNext(): Record<string, number> {
  return { ...EVENT_START_DAYS };
}

// UI labels for active effects (days remaining appended by the caller).
export const EFFECT_LABEL: Record<EffectKind, string> = {
  strike: "Elevator strike",
  boom: "Construction boom",
  bust: "Market bust",
  viral: "Viral moment",
};