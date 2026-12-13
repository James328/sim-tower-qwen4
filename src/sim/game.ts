import { applyDay } from "./economy";
import { checkAchievements } from "./achievements";
import { DAILY_DAYS, dailyScore, dailySeed, generateDailyTower } from "./daily";
import { DEFAULT_DIFFICULTY, difficultyDef, type Difficulty } from "./difficulty";
import { initialEventNext, pruneEffects } from "./effects";
import { ageRequests, generateRequests, stepElevators } from "./elevators";
import { checkDayEvents } from "./events";
import { recordDay } from "./history";
import { checkGoals } from "./goals";
import { checkWin } from "./progression";
import { synthesizeRooms } from "./rooms";
import { checkScenario, scenarioById } from "./scenarios";
import { dayOf, dayTenants, updateTenants } from "./tenants";
import {
  SAVE_VERSION,
  TICKS_PER_DAY,
  emptyDayStats,
  type GameState,
} from "./types";

// The tick orchestrator: one call to advance(state) moves the world one tick
// (30 game-minutes) and applies daily settlement on day rollovers.

export function newGame(seed: number, difficulty: Difficulty = DEFAULT_DIFFICULTY): GameState {
  const diff = difficultyDef({ difficulty });
  return {
    version: SAVE_VERSION,
    seed: seed >>> 0,
    rngS: (seed >>> 0) ^ 0x9e3779b9, // decorrelate from the seed itself
    difficulty: diff.id,
    tick: 0,
    cash: diff.startCash,
    stars: 1,
    people: { residents: 0, workers: 0, guests: 0, visitors: 0, stress: 10 },
    floors: {},
    units: [],
    nextUnitId: 1,
    rooms: [], // M15: room registry (footprint-aware build/demolish)
    nextRoomId: 1,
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
    effects: [],
    eventNext: initialEventNext(),
    bankruptDays: 0,
    flags: { won: false, over: false },
    builtTypes: [],
    beaconBuilt: false,
    history: [],
    goalsDone: [],
    achievements: [],
    scenario: null,
    daily: null,
    notices: [],
  };
}

// Start a hand-crafted scenario run (M3). The scenario's own seed and
// difficulty come from its definition, so every player gets the same map.
export function startScenario(id: string): GameState | null {
  const def = scenarioById(id);
  if (!def) return null;
  const s = newGame(def.seed, def.difficulty);
  def.setup(s);
  synthesizeRooms(s); // scenario maps are written cell-by-cell; roomise them
  s.scenario = { id: def.id, done: [] };
  s.notices.push({ kind: "info", text: `Scenario — ${def.name}: ${def.tagline}` });
  return s;
}

// Start the daily challenge for a UTC date (M3): same date → same tower.
export function startDaily(date: string): GameState {
  const s = newGame(dailySeed(date), "normal");
  generateDailyTower(s);
  synthesizeRooms(s); // the generator writes cells; roomise them
  s.daily = { date, days: DAILY_DAYS };
  s.notices.push({
    kind: "info",
    text: `Daily challenge — ${date}. ${DAILY_DAYS} days, one score. Everyone gets this same tower.`,
  });
  return s;
}

export function advance(state: GameState): void {
  if (state.flags.over) return;

  state.tick++;

  // Minute-scale flow.
  ageRequests(state);
  generateRequests(state);
  stepElevators(state);
  updateTenants(state);

  // Day rollover: settle money, grow tenants, snapshot history, roll events,
  // then check progression. Scenario/daily runs swap the free-build ladder for
  // their own objective checks, and scenarios can opt out of random events.
  if (state.tick % TICKS_PER_DAY === 0) {
    pruneEffects(state);
    applyDay(state);
    dayTenants(state);
    recordDay(state);
    const sc = state.scenario ? scenarioById(state.scenario.id) : undefined;
    if (!sc?.constraints.noEvents) checkDayEvents(state);
    if (state.scenario || state.daily) {
      checkScenario(state);
    } else {
      checkGoals(state);
      checkWin(state);
    }
    checkAchievements(state);
    // Daily runs end at the day limit: final score, run over.
    if (state.daily && !state.flags.over && dayOf(state) > state.daily.days) {
      state.flags.over = true;
      state.notices.push({
        kind: "win",
        text: `Challenge over — final score ${dailyScore(state).toLocaleString()}.`,
      });
    }
  }
}

// Advance n ticks (used by the UI for fast-forward and by tests).
export function advanceDays(state: GameState, days: number): void {
  const n = days * TICKS_PER_DAY;
  for (let i = 0; i < n && !state.flags.over; i++) advance(state);
}
