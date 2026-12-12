import { dayOf } from "./tenants";
import { type DayRecord, type GameState } from "./types";

// Daily snapshot history (M2 stats dashboard). Pure state mutation, no RNG:
// the record is a pure function of the state as it stood at day rollover.

export const HISTORY_CAP = 180; // ~6 in-game months of daily points

export function recordDay(state: GameState): void {
  const s = state.dayStats;
  // Called at day rollover: the day that just ended is dayOf(state) - 1
  // (dayOf counts the day currently starting).
  const rec: DayRecord = {
    day: dayOf(state) - 1,
    cash: Math.round(state.cash),
    income: Math.round(s.rent + s.office + s.hotel + s.tickets),
    upkeep: Math.round(s.upkeep),
    residents: Math.round(state.people.residents),
    workers: Math.round(state.people.workers),
    stress: Math.round(state.people.stress * 10) / 10,
    demandMet: Math.round(state.demandMet * 1000) / 1000,
    waitEwma: Math.round(state.avgWaitEwma * 10) / 10,
    movedIn: s.movedIn,
    movedOut: s.movedOut,
  };
  state.history.push(rec);
  if (state.history.length > HISTORY_CAP) {
    state.history.splice(0, state.history.length - HISTORY_CAP);
  }
}
