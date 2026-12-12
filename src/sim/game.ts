import { applyDay } from "./economy";
import { ageRequests, generateRequests, stepElevators } from "./elevators";
import { checkDayEvents } from "./events";
import { checkWin } from "./progression";
import { dayTenants, updateTenants } from "./tenants";
import {
  SAVE_VERSION,
  TICKS_PER_DAY,
  emptyDayStats,
  type GameState,
} from "./types";

// The tick orchestrator: one call to advance(state) moves the world one tick
// (30 game-minutes) and applies daily settlement on day rollovers.

export const START_CASH = 30000;

export function newGame(seed: number): GameState {
  return {
    version: SAVE_VERSION,
    seed: seed >>> 0,
    rngS: (seed >>> 0) ^ 0x9e3779b9, // decorrelate from the seed itself
    tick: 0,
    cash: START_CASH,
    stars: 1,
    people: { residents: 0, workers: 0, guests: 0, visitors: 0, stress: 10 },
    floors: {},
    units: [],
    nextUnitId: 1,
    requests: {},
    avgWaitEwma: 0,
    waitByFloor: {},
    demandMet: 1,
    serviceMet: 1,
    dayStats: emptyDayStats(),
    lifetime: { earned: 0, served: 0, movedIn: 0, frustrated: 0 },
    vip: null,
    vipCooldownUntilDay: 5,
    bomb: null,
    bankruptDays: 0,
    flags: { won: false, over: false },
    builtTypes: [],
    beaconBuilt: false,
    notices: [],
  };
}

export function advance(state: GameState): void {
  if (state.flags.over) return;

  state.tick++;

  // Minute-scale flow.
  ageRequests(state);
  generateRequests(state);
  stepElevators(state);
  updateTenants(state);

  // Day rollover: settle money, grow tenants, roll events, check progression.
  if (state.tick % TICKS_PER_DAY === 0) {
    applyDay(state);
    dayTenants(state);
    checkDayEvents(state);
    checkWin(state);
  }
}

// Advance n ticks (used by the UI for fast-forward and by tests).
export function advanceDays(state: GameState, days: number): void {
  const n = days * TICKS_PER_DAY;
  for (let i = 0; i < n && !state.flags.over; i++) advance(state);
}
