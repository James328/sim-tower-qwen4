// Core game types. Everything in GameState must be plain JSON-serializable
// data (no classes, no Sets/Maps, no functions) so saves, blueprints and
// daily-challenge seeds are trivial to serialize. The simulation lives in
// sim/*.ts and mutates GameState deterministically.

import type { Difficulty } from "./difficulty";

// M12 rent levels (defined here so finance.ts and types.ts stay acyclic).
export type RentTier = "discount" | "standard" | "premium";

export const TICKS_PER_DAY = 48; // one tick = 30 game-minutes
export const MIN_FLOOR = -9; // deepest basement
export const MAX_FLOOR = 100; // highest above-ground floor
export const TOWER_WIDTH = 20; // buildable columns
export const SAVE_VERSION = 1;

export type DemandKind =
  | "food"
  | "shopping"
  | "recreation"
  | "health"
  | "clean"
  | "waste"
  | "parking";

export interface FacilityDef {
  id: string;
  name: string;
  category: "room" | "service" | "transport" | "landmark" | "green";
  cost: number; // build cost per cell (or base cost for elevator units)
  upkeep: number; // per day per cell (elevator: per car via carUpkeep)
  unlockStars: number;
  glyph: string; // single character drawn on the cell
  color: string; // palette key
  belowOk: boolean; // may be built underground
  // Economic/capacity fields (all optional; see defs.ts):
  capResidents?: number;
  capWorkers?: number;
  capGuests?: number; // hotel "rooms"
  demand?: DemandKind;
  demandCap?: number; // people served per day
  ticket?: number; // revenue per person served per day
  rent?: number; // revenue per resident per day
  workerIncome?: number; // revenue per worker per day
  guestRate?: number; // revenue per guest per day
  relief?: number; // daily stress-relief points provided
  // M11 coverage services: when set, the facility's relief (and the new
  // maintenance hub's breakdown calming) reaches floors within |Δ| ≤ radius
  // of it instead of the whole tower.
  radius?: number;
  maintMult?: number; // M11 maintenance hub: multiply the breakdown rate
  shopBoost?: number; // escalator: adds this fraction to food/shopping caps nearby
  spanMax?: number; // elevator units only: max floors in one span
  carCost?: number; // extra cost per additional car
  carUpkeep?: number; // per car per day
  // M4 green systems: energy/water flow per cell per day (see green.ts).
  energyGen?: number; // generated units (solar, waste-to-energy)
  energyUse?: number; // consumed units (grid load)
  waterGen?: number; // supply units (water recycler, on top of mains)
  waterUse?: number; // consumed units (irrigation, processing)
  // M15 footprints: room width in cells and height in floors. Omitted = 1x1.
  w?: number;
  h?: number;
}

// M15: a built room with a real footprint. `col`/`floor` is the anchor
// (bottom-left) cell; the room covers cols col..col+w-1 on floors
// floor..floor+h-1. Every covered cell holds the kind id in FloorState.cells
// so occupancy checks keep working; room-level properties (caps, income) are
// counted once per room via state.rooms, never per cell.
export interface RoomRec {
  id: number;
  kind: string; // facility id
  floor: number; // anchor floor (bottom)
  col: number; // anchor column (left)
  w: number;
  h: number;
}

// A single elevator call/destination request waiting on a floor.
export interface Trip {
  dest: number; // target floor
  count: number; // people waiting
  age: number; // ticks waited (feeds wait statistics and frustration)
}

export interface FloorReq {
  up: Trip[];
  down: Trip[];
}

export interface Car {
  pos: number; // current floor, fractional (for smooth rendering)
  prevPos: number; // position at previous tick (render interpolation only)
  dir: -1 | 0 | 1;
  load: number;
  dests: Record<number, number>; // passengers on board, by destination floor
  target: number | null; // floor the car is heading for
  dwell: number; // ticks of door-open time remaining; 0 = moving
  outFor?: number; // M10: ticks out of service (breakdown); 0/undefined = running
}

// M10 dispatch modes. Relay controllers run standard + the rush modes; group
// adds lunch/zoned; smart adds destination. A mode the controller can't run
// falls back to standard at runtime (see elevators.ts activeMode).
export type DispatchMode = "standard" | "morningRush" | "eveningRush" | "lunch" | "zoned" | "destination";
export type ControllerTier = "relay" | "group" | "smart";
export type DaySlot = "night" | "morning" | "afternoon" | "evening";
export type ElevSchedule = Record<DaySlot, DispatchMode>;

export interface ElevatorUnit {
  id: number;
  col: number; // shaft column
  bottom: number;
  top: number;
  kind: "standard" | "express";
  carCount: number;
  cars: Car[];
  stops: number[]; // served floors, ascending
  customStops: boolean; // false = every floor in span is served
  invested: number; // cash put in (for refund on demolition)
  trafficEwma: number; // recent boarding activity (drives flow dots / stats)
  // M10 upgrades (all optional; old saves default via ?? 0 / "relay"):
  speedLevel?: number; // 0..SPEED_LEVELS-1, +35% speed per step
  carLevel?: number; // 0..CAR_LEVELS-1, bigger cars per step
  controller?: ControllerTier;
  schedule?: ElevSchedule; // dispatch mode per part of the day
  standby?: number | null; // floor an idle car parks at (overrides mode parking)
}

export interface FloorState {
  cells: (string | null)[]; // facility id per column, length TOWER_WIDTH
  // M11 per-room extras, keyed by column (optional: legacy saves lack it).
  extras?: Record<number, string[]>;
}

export interface VipState {
  announceDay: number;
  visitDay: number;
  phase: "scheduled" | "done";
  result?: "pass" | "fail";
  hint?: string;
}

export interface BombState {
  phase: "call" | "defusing" | "gone";
  floor: number;
  startedDay: number;
  resolveDay: number;
  payCost: number;
  securityChoice: boolean;
}

// M5 timed effects (strikes, construction booms/busts, viral moments).
// Plain data with an inclusive last day; pruned at each rollover.
export type EffectKind = "strike" | "boom" | "bust" | "viral";
export interface ActiveEffect {
  kind: EffectKind;
  untilDay: number;
}

export interface People {
  residents: number;
  workers: number;
  guests: number; // hotel guests currently in the tower
  visitors: number; // shoppers/diners currently in the tower
  stress: number; // 0..100 tower-wide
}

export interface DayStats {
  rent: number;
  office: number;
  hotel: number;
  tickets: number;
  upkeep: number;
  elevatorUpkeep: number;
  green?: number; // M4: grid/water premium paid for the day (additive field)
  interest?: number; // M12: loan interest accrued for the day
  tax?: number; // M12: quarterly property tax paid on the day
  movedIn: number;
  movedOut: number;
}

// One entry per settled day, for the stats dashboard (M2). Capped in length
// by recordDay() so saves stay small.
export interface DayRecord {
  day: number;
  cash: number;
  income: number;
  upkeep: number;
  residents: number;
  workers: number;
  stress: number; // 0..100
  demandMet: number; // 0..1
  waitEwma: number; // ticks
  movedIn: number;
  movedOut: number;
}

export interface Notice {
  kind: "info" | "good" | "bad" | "star" | "win" | "over";
  text: string;
}

// M13: a letter in the review feed (newest kept last in state.reviews).
export interface Review {
  day: number;
  name: string;
  stars: 1 | 2 | 3 | 4 | 5;
  text: string;
}

// M14: small fixable crises (pipe bursts, power flickers, elevator trouble).
export type IncidentKind = "burst" | "power" | "elevator";
export interface Incident {
  id: number; // the day it started (at most one incident starts per day)
  kind: IncidentKind;
  floor: number | null; // pipe bursts name a floor
  unitId: number | null; // elevator trouble names a shaft
  carIndex: number; // and the car within it (-1 when not applicable)
  startDay: number;
  endDay: number; // auto-resolves after this day's rollover
}

// Scenario runs (M3): which scenario, and which objectives are done. The
// scenario definition itself lives in scenarios.ts (pure data, not saved).
export interface ScenarioState {
  id: string;
  done: string[];
}

// Daily challenge runs (M3): the UTC date the seed comes from and the run
// length in days. Everyone playing the same date gets an identical start.
export interface DailyState {
  date: string; // YYYY-MM-DD
  days: number;
}

// In-game day number (1-based). Lives here so sim modules can share it
// without import cycles; tenants.ts re-exports it for existing callers.
export function dayOf(state: { tick: number }): number {
  return Math.floor(state.tick / TICKS_PER_DAY) + 1;
}

export interface GameState {
  version: number;
  seed: number;
  rngS: number; // serialized RNG state
  difficulty: Difficulty; // M2 presets (old saves default to "normal")
  tick: number;
  cash: number;
  stars: number; // 1..5
  people: People;
  floors: Record<number, FloorState>;
  units: ElevatorUnit[];
  nextUnitId: number;
  requests: Record<number, FloorReq>;
  avgWaitEwma: number; // average boarding wait, ticks
  waitByFloor: Record<number, number>; // per-floor wait EWMA (M2 heatmaps)
  demandMet: number; // 0..1 weighted demand satisfaction
  serviceMet: number; // 0..1 relief coverage
  dayStats: DayStats;
  lifetime: { earned: number; served: number; movedIn: number; frustrated: number };
  vip: VipState | null;
  vipCooldownUntilDay: number;
  bomb: BombState | null;
  effects: ActiveEffect[]; // M5 timed effects (additive field)
  eventNext: Record<string, number>; // M5: first day each event kind may fire
  bankruptDays: number;
  flags: { won: boolean; over: boolean };
  builtTypes: string[]; // distinct facility ids ever built (variety metric)
  beaconBuilt: boolean;
  history: DayRecord[]; // daily snapshots for the stats dashboard (M2)
  goalsDone: string[]; // ids of completed goal-ladder entries (M2)
  achievements: string[]; // ids of unlocked achievements (M7)
  scenario: ScenarioState | null; // active scenario run (M3; null = free build)
  daily: DailyState | null; // active daily challenge run (M3; null = free build)
  rentTier?: { condo?: RentTier; office?: RentTier }; // M12 rent levels
  loan?: number; // M12 outstanding loan balance (0/undefined = none)
  reviews?: Review[]; // M13 letters feed (optional: legacy saves load)
  incidents?: Incident[]; // M14 active incidents (optional: legacy saves load)
  rooms?: RoomRec[]; // M15 room registry (legacy saves synthesize 1x1 rooms)
  nextRoomId?: number; // M15 room id counter
  notices: Notice[]; // drained by the UI each frame
}

export function emptyDayStats(): DayStats {
  return {
    rent: 0,
    office: 0,
    hotel: 0,
    tickets: 0,
    upkeep: 0,
    elevatorUpkeep: 0,
    movedIn: 0,
    movedOut: 0,
  };
}