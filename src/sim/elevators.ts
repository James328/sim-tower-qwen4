import { makeRng, nextFloat, nextChance } from "./rng";
import { STRIKE_SPEED_MULT, hasEffect } from "./effects";
import { computeAllocation } from "./tenants";
import { def } from "./defs";
import {
  TICKS_PER_DAY,
  type Car,
  type ControllerTier,
  type DaySlot,
  type DispatchMode,
  type ElevatorUnit,
  type ElevSchedule,
  type GameState,
} from "./types";

// Elevator physics + aggregate trip generation.
//
// Model: floors hold call queues (up/down trips with a destination and a
// count). Cars run a deterministic scan algorithm: serve the farthest request
// in the current direction, reverse when exhausted, idle when nothing needs
// them. Each stop costs one tick of doors. Wait times feed tenant stress and
// the M2 heatmap layer.
//
// M10 layered dispatch modes and per-shaft upgrades (speed / car size /
// controller) on top, plus seeded breakdowns. Modes only change *where idle
// cars park* and *which calls they consider*; the scan itself is untouched,
// so "standard" behaviour is byte-identical to M9 for legacy units.

export const STANDARD_SPEED = 2.5; // floors per tick
export const STANDARD_CAP = 20;
export const EXPRESS_SPEED = 5.0;
export const EXPRESS_CAP = 30;
export const DWELL_TICKS = 1;
export const FRUSTRATION_AGE = 96; // ticks (2 days) before a wait gives up

const TRIP_RATE = 0.003; // trips per person per tick at full peak
const VISITOR_TRIP_RATE = 0.008; // visitors move less often than residents/workers

// ---- M10 upgrade constants ----
export const SPEED_LEVELS = 3; // 0..2, +35% base speed per step
export const CAR_LEVELS = 3;
const CAP_MULT = [1, 1.4, 1.8];
export const CONTROLLER_ORDER: ControllerTier[] = ["relay", "group", "smart"];
export const CONTROLLER_COST: Record<ControllerTier, number> = { relay: 0, group: 10000, smart: 25000 };
const MODE_TIER: Record<DispatchMode, ControllerTier> = {
  standard: "relay",
  morningRush: "relay",
  eveningRush: "relay",
  lunch: "group",
  zoned: "group",
  destination: "smart",
};
export const BREAK_RATE = 0.001; // chance per car per tick (tuned against the 60-day balance run)
export const BREAK_TICKS = 6; // ~3 game-hours until a car repairs itself

function carDef(u: ElevatorUnit) {
  return def(u.kind === "standard" ? "elevator" : "express");
}

export function speedOf(u: ElevatorUnit): number {
  const base = u.kind === "standard" ? STANDARD_SPEED : EXPRESS_SPEED;
  return base * (1 + 0.35 * (u.speedLevel ?? 0));
}
export function capOf(u: ElevatorUnit): number {
  const base = u.kind === "standard" ? STANDARD_CAP : EXPRESS_CAP;
  return Math.round(base * CAP_MULT[u.carLevel ?? 0]);
}

// Cost of the next speed step: scales with span and car count (a fast car on
// a tall shaft is the expensive one).
export function speedUpgradeCost(u: ElevatorUnit): number {
  const span = u.top - u.bottom + 1;
  return Math.round((300 + 20 * span) * u.carCount);
}
// Retrofitting every existing car to the next size class.
export function carSizeUpgradeCost(u: ElevatorUnit): number {
  return carDef(u).carCost! * u.carCount;
}
// Rush-repair fee for one broken car (half the price of a new one).
export function repairCost(u: ElevatorUnit): number {
  return Math.round(carDef(u).carCost! / 2);
}

export function modeAllowed(mode: DispatchMode, controller: ControllerTier): boolean {
  return CONTROLLER_ORDER.indexOf(controller) >= CONTROLLER_ORDER.indexOf(MODE_TIER[mode]);
}

// The controller tier a mode needs (for UI messages).
export const MODE_NEED: Record<DispatchMode, ControllerTier> = MODE_TIER;

export const MODE_LABEL: Record<DispatchMode, string> = {
  standard: "Standard",
  morningRush: "Morning rush",
  eveningRush: "Evening rush",
  lunch: "Lunch spread",
  zoned: "Zoned",
  destination: "Destination",
};
export function modeLabel(mode: DispatchMode): string {
  return MODE_LABEL[mode];
}

export function defaultSchedule(): ElevSchedule {
  return { night: "standard", morning: "standard", afternoon: "standard", evening: "standard" };
}

// One tick = 30 game-minutes, so the hour is tick/2.
export function daySlot(dayTick: number): DaySlot {
  const h = dayTick / 2;
  if (h < 6) return "night";
  if (h < 12) return "morning";
  if (h < 18) return "afternoon";
  return "evening";
}

// The mode this unit runs right now; a mode the controller can't run falls
// back to standard.
export function activeMode(u: ElevatorUnit, state: GameState): DispatchMode {
  const m = u.schedule?.[daySlot(state.tick % TICKS_PER_DAY)] ?? "standard";
  return modeAllowed(m, u.controller ?? "relay") ? m : "standard";
}

// The shaft's lobby: ground floor when inside the span, else its bottom.
export function lobbyFloor(u: ElevatorUnit): number {
  return u.bottom <= 0 && u.top >= 0 ? 0 : u.bottom;
}

// Where an idle car of this unit parks under a mode; null = stay put.
export function parkFloor(u: ElevatorUnit, carIdx: number, mode: DispatchMode): number | null {
  if (u.standby != null && u.standby >= u.bottom && u.standby <= u.top) return u.standby;
  const span = u.top - u.bottom;
  switch (mode) {
    case "morningRush":
      return lobbyFloor(u);
    case "eveningRush":
      return u.bottom + Math.ceil(span / 2);
    case "lunch":
      if (u.carCount <= 1) return lobbyFloor(u);
      return u.bottom + Math.round((span * carIdx) / (u.carCount - 1));
    default:
      return null; // standard / zoned / destination: stay where you are
  }
}

// Zoned mode: the floor band car #carIdx is responsible for (plus the lobby,
// which every band keeps). Bands tile the span evenly.
export function carZone(u: ElevatorUnit, carIdx: number): { lo: number; hi: number } {
  const n = Math.max(1, u.carCount);
  const band = Math.ceil((u.top - u.bottom + 1) / n);
  const lo = u.bottom + carIdx * band;
  return { lo, hi: Math.min(u.top, lo + band - 1) };
}

function inZone(z: { lo: number; hi: number } | null, lobby: number, f: number): boolean {
  if (!z) return true;
  return (f >= z.lo && f <= z.hi) || f === lobby;
}

// M11: maintenance hubs near a car's floor scale its breakdown rate — 0.6 per
// hub in range (radius from the def), floored at 0.4 so one hub never fully
// stops failures.
export function maintAt(state: GameState, floor: number): number {
  const d = def("maintenance");
  const r = d.radius ?? 4;
  let hubs = 0;
  for (const key of Object.keys(state.floors)) {
    const n = Number(key);
    if (Math.abs(n - floor) > r) continue;
    for (const id of state.floors[n].cells) {
      if (id === "maintenance") hubs++;
    }
  }
  return hubs === 0 ? 1 : Math.max(0.4, (d.maintMult ?? 0.6) ** hubs);
}

// ---- M10 breakdowns ----
// Seeded, rare, self-healing. Riders are dumped at the nearest floor as fresh
// lobby-bound calls; rush repair is a cash shortcut (tower.ts repairCars).
export function stepBreakdowns(state: GameState, rate: number = BREAK_RATE): void {
  const rng = makeRng(state.rngS);
  for (const u of state.units) {
    for (const car of u.cars) {
      if ((car.outFor ?? 0) > 0) {
        car.outFor = (car.outFor ?? 1) - 1;
        if (car.outFor === 0) state.notices.push({ kind: "info", text: `Elevator (col ${u.col}): car repaired` });
      } else if (nextChance(rng, rate * maintAt(state, Math.round(car.pos)))) {
        car.outFor = BREAK_TICKS;
        const f = Math.round(car.pos);
        if (car.load > 0 && f !== 0) pushTrip(state, f, f > 0 ? "down" : "up", 0, car.load);
        car.load = 0;
        car.dests = {};
        car.target = null;
        car.dir = 0;
        car.dwell = 0;
        state.notices.push({ kind: "bad", text: `Breakdown: a car in the col ${u.col} shaft is out of service` });
      }
    }
  }
  state.rngS = rng.s;
}

export function pushTrip(state: GameState, floor: number, dir: "up" | "down", dest: number, count: number): void {
  if (dest === floor || count <= 0) return;
  let req = state.requests[floor];
  if (!req) req = state.requests[floor] = { up: [], down: [] };
  const q = dir === "up" ? req.up : req.down;
  const existing = q.find((t) => t.dest === dest);
  if (existing) existing.count += count;
  else q.push({ dest, count, age: 0 });
}

// Age every waiting trip; give-ups feed stress directly (they never board, so
// they would otherwise be invisible to the average-wait statistic).
export function ageRequests(state: GameState): void {
  for (const key of Object.keys(state.requests)) {
    const req = state.requests[Number(key)];
    for (const list of [req.up, req.down]) {
      for (let i = list.length - 1; i >= 0; i--) {
        const t = list[i];
        t.age++;
        if (t.age > FRUSTRATION_AGE) {
          state.lifetime.frustrated += t.count;
          state.people.stress = Math.min(100, state.people.stress + Math.min(3, t.count * 0.05));
          list.splice(i, 1);
        }
      }
    }
  }
}

function peakFactor(dayTick: number): number {
  const morning = dayTick >= 9 && dayTick <= 21 ? 1 - Math.abs(dayTick - 15) / 6 : 0;
  const evening = dayTick >= 27 && dayTick <= 39 ? 1 - Math.abs(dayTick - 33) / 6 : 0;
  return 0.2 + 0.8 * Math.max(morning, evening);
}

function jitter(rng: ReturnType<typeof makeRng>): number {
  return 0.7 + 0.6 * nextFloat(rng);
}

// Generate this tick's trips from the aggregate population.
export function generateRequests(state: GameState): void {
  const rng = makeRng(state.rngS);
  const dayTick = state.tick % TICKS_PER_DAY;
  const peak = peakFactor(dayTick);
  const alloc = computeAllocation(state);

  // Exits: people on populated floors call down to the ground floor.
  for (const key of Object.keys(alloc.popByFloor)) {
    const f = Number(key);
    const pop = alloc.popByFloor[f];
    const expected = pop * TRIP_RATE * peak * jitter(rng);
    let count = Math.floor(expected);
    if (nextFloat(rng) < expected - count) count++;
    if (count > 0) pushTrip(state, f, "down", 0, count);
  }

  // Entries: people at the ground floor call up, destinations weighted by pop.
  const popFloors = Object.keys(alloc.popByFloor).map(Number).filter((f) => f !== 0);
  if (popFloors.length > 0) {
    const expectedIn =
      (state.people.residents + state.people.workers) * TRIP_RATE * peak * jitter(rng) * 0.95;
    let count = Math.floor(expectedIn);
    if (nextFloat(rng) < expectedIn - count) count++;
    const weights = popFloors.map((f) => alloc.popByFloor[f]);
    let left = count;
    let guard = 0;
    while (left > 0 && guard++ < count + popFloors.length) {
      const total = weights.reduce((s, w) => s + w, 0);
      let x = nextFloat(rng) * total;
      let pickIdx = 0;
      for (let i = 0; i < popFloors.length; i++) {
        x -= weights[i];
        if (x < 0) {
          pickIdx = i;
          break;
        }
      }
      pushTrip(state, 0, "up", popFloors[pickIdx], 1);
      left--;
    }
  }

  // Visitors: in at the lobby, out from the fun floors.
  const vis = state.people.visitors;
  if (vis > 2 && alloc.facilityFloors.length > 0) {
    const expectedV = vis * VISITOR_TRIP_RATE * (0.4 + 0.6 * peak) * jitter(rng);
    let count = Math.floor(expectedV);
    if (nextFloat(rng) < expectedV - count) count++;
    const floors = alloc.facilityFloors.map((f) => f.floor);
    const weights = alloc.facilityFloors.map((f) => f.cap);
    let left = count;
    let guard = 0;
    while (left > 0 && guard++ < count + floors.length) {
      const total = weights.reduce((s, w) => s + w, 0);
      let x = nextFloat(rng) * total;
      let pickIdx = 0;
      for (let i = 0; i < floors.length; i++) {
        x -= weights[i];
        if (x < 0) {
          pickIdx = i;
          break;
        }
      }
      pushTrip(state, 0, "up", floors[pickIdx], 1);
      // A fraction leaves again this tick (rest linger).
      if (nextFloat(rng) < 0.5) pushTrip(state, floors[pickIdx], "down", 0, 1);
      left--;
    }
  }

  state.rngS = rng.s;
}

function hasServedRequest(state: GameState, floor: number, dir: 1 | -1 | 0, served: Set<number>): boolean {
  const req = state.requests[floor];
  if (!req) return false;
  const check = (list: { dest: number }[]): boolean => list.some((t) => served.has(t.dest) && t.dest !== floor);
  if (dir === 0) return check(req.up) || check(req.down);
  return dir > 0 ? check(req.up) : check(req.down);
}

function isCandidate(
  state: GameState,
  floor: number,
  car: Car,
  dir: 1 | -1 | 0,
  served: Set<number>,
  cap: number,
  zone: { lo: number; hi: number } | null,
  lobby: number,
  dropOnly: boolean,
): boolean {
  if (!served.has(floor)) return false;
  if ((car.dests[floor] ?? 0) > 0) return true; // drop-off anywhere
  if (dropOnly) return false; // destination dispatch: no pickups on the move
  if (!inZone(zone, lobby, floor)) return false; // zoned: this car only collects in its band
  if (car.load < cap && hasServedRequest(state, floor, dir, served)) return true;
  return false;
}

function chooseTarget(
  state: GameState,
  u: ElevatorUnit,
  car: Car,
  served: Set<number>,
  cap: number,
  mode: DispatchMode,
  zone: { lo: number; hi: number } | null,
  lobby: number,
): { target: number; dir: 1 | -1 } | null {
  const pos = car.pos;
  const dropOnly = mode === "destination" && car.dir !== 0;
  // idle=true: the car is starting fresh, so any request whose destination
  // this unit serves counts, in either queue.
  const scan = (dir: 1 | -1, idle: boolean): number[] => {
    const hits: number[] = [];
    const checkDir: 1 | -1 | 0 = idle ? 0 : dir;
    if (dir > 0) {
      for (let f = Math.floor(pos + 1e-9) + 1; f <= u.top; f++) {
        if (isCandidate(state, f, car, checkDir, served, cap, zone, lobby, dropOnly)) hits.push(f);
      }
    } else {
      for (let f = Math.ceil(pos - 1e-9) - 1; f >= u.bottom; f--) {
        if (isCandidate(state, f, car, checkDir, served, cap, zone, lobby, dropOnly)) hits.push(f);
      }
    }
    return hits;
  };
  // farthest-wins within a direction; destination dispatch takes the nearest call.
  const pick = (hits: number[], dir: 1 | -1): number | null => {
    if (hits.length === 0) return null;
    if (mode === "destination") {
      let best = hits[0];
      for (const f of hits) if (Math.abs(f - pos) < Math.abs(best - pos)) best = f;
      return best;
    }
    let best = hits[0];
    for (const f of hits) {
      if (dir > 0 ? f > best : f < best) best = f; // farthest along the scan direction
    }
    return best;
  };

  if (car.dir !== 0) {
    const d = car.dir as 1 | -1;
    const t = pick(scan(d, false), d);
    if (t !== null) return { target: t, dir: d };
    const od = (-d) as 1 | -1;
    const o = pick(scan(od, false), od);
    if (o !== null) return { target: o, dir: od };
    return null;
  }
  const up = pick(scan(1, true), 1);
  const down = pick(scan(-1, true), -1);
  if (up !== null && down !== null) {
    return Math.abs(up - pos) <= Math.abs(down - pos) ? { target: up, dir: 1 } : { target: down, dir: -1 };
  }
  if (up !== null) return { target: up, dir: 1 };
  if (down !== null) return { target: down, dir: -1 };
  return null;
}

function recordWait(state: GameState, floor: number, age: number): void {
  state.avgWaitEwma = state.avgWaitEwma * 0.97 + age * 0.03;
  const prev = state.waitByFloor[floor] ?? age;
  state.waitByFloor[floor] = prev * 0.97 + age * 0.03;
}

// Doors open: unload, then board same-direction (or any, when idle) requests.
function handleDoors(
  state: GameState,
  u: ElevatorUnit,
  car: Car,
  floor: number,
  served: Set<number>,
  zone: { lo: number; hi: number } | null,
  lobby: number,
): number {
  // Unload
  const k = car.dests[floor] ?? 0;
  if (k > 0) {
    const out = Math.min(k, car.load);
    car.dests[floor] = k - out;
    if (car.dests[floor] === 0) delete car.dests[floor];
    car.load -= out;
  }

  // Board
  const req = state.requests[floor];
  if (!req) return 0;
  const cap = capOf(u);
  let boarded = 0;
  const queues: ("up" | "down")[] = car.dir === 0 ? ["up", "down"] : [car.dir > 0 ? "up" : "down"];
  for (const q of queues) {
    const list = req[q];
    for (let i = list.length - 1; i >= 0; i--) {
      if (car.load >= cap) break;
      const t = list[i];
      if (t.dest === floor || !served.has(t.dest)) continue; // unreachable by this unit
      // Zoned: only take trips that stay inside this car's band (lobby excepted).
      if (zone && !inZone(zone, lobby, t.dest)) continue;
      const take = Math.min(t.count, cap - car.load);
      t.count -= take;
      car.load += take;
      car.dests[t.dest] = (car.dests[t.dest] ?? 0) + take;
      boarded += take;
      recordWait(state, floor, t.age);
      if (t.count <= 0) list.splice(i, 1);
    }
  }
  return boarded;
}

function stepCar(
  state: GameState,
  u: ElevatorUnit,
  car: Car,
  carIdx: number,
  served: Set<number>,
  mode: DispatchMode,
): number {
  car.prevPos = car.pos;
  let boardings = 0;
  const zone = mode === "zoned" ? carZone(u, carIdx) : null;
  const lobby = lobbyFloor(u);

  // Doors consuming this tick (set when the car arrived somewhere).
  if (car.dwell > 0) {
    car.dwell--;
    return 0;
  }

  const speed = speedOf(u) * (hasEffect(state, "strike") ? STRIKE_SPEED_MULT : 1);
  const cap = capOf(u);

  // No target: serve doors at the current floor first (otherwise requests
  // here starve while the car chases calls elsewhere), then pick a target.
  if (car.target === null) {
    const atFloor = Math.round(car.pos);
    const dropOff = (car.dests[atFloor] ?? 0) > 0;
    const canBoard = car.load < cap && hasServedRequest(state, atFloor, 0, served);
    if (served.has(atFloor) && (dropOff || canBoard)) {
      car.dwell = DWELL_TICKS;
      boardings += handleDoors(state, u, car, atFloor, served, zone, lobby);
    }
    const choice = chooseTarget(state, u, car, served, cap, mode, zone, lobby);
    if (choice !== null) {
      car.target = choice.target;
      car.dir = choice.dir;
    } else {
      // M10 mode parking: idle cars head to their mode's parking floor.
      const park = parkFloor(u, carIdx, mode);
      if (park !== null && Math.round(car.pos) !== park) {
        car.target = park;
        car.dir = park > car.pos ? 1 : -1;
      }
    }
    return boardings;
  }

  // Move toward the target, stopping early at candidate floors passed.
  let remaining = speed;
  let guard = 0;
  while (remaining > 1e-9 && car.target !== null && guard++ < 8) {
    const diff = car.target - car.pos;
    const dir = Math.sign(diff);
    const move = Math.min(remaining, Math.abs(diff));
    const next = car.pos + dir * move;

    // Candidate floors strictly between pos and next (doors stop for them).
    let stopAt: number | null = null;
    if (dir > 0) {
      for (let f = Math.floor(car.pos + 1e-9) + 1; f < next - 1e-9; f++) {
        if (isCandidate(state, f, car, dir as 1 | -1, served, cap, zone, lobby, mode === "destination")) {
          stopAt = f;
          break;
        }
      }
    } else {
      for (let f = Math.ceil(car.pos - 1e-9) - 1; f > next + 1e-9; f--) {
        if (isCandidate(state, f, car, dir as 1 | -1, served, cap, zone, lobby, mode === "destination")) {
          stopAt = f;
          break;
        }
      }
    }

    if (stopAt !== null) {
      car.pos = stopAt;
      car.dwell = DWELL_TICKS;
      boardings += handleDoors(state, u, car, stopAt, served, zone, lobby);
      remaining = 0;
    } else {
      car.pos = next;
      remaining -= move;
      if (Math.abs(car.target - car.pos) < 1e-9) {
        // Arrived at target: doors.
        const f = Math.round(car.pos);
        car.dwell = DWELL_TICKS;
        boardings += handleDoors(state, u, car, f, served, zone, lobby);
        car.target = null;
        car.dir = 0;
      }
    }
  }
  return boardings;
}

export function stepElevators(state: GameState): void {
  stepBreakdowns(state);
  for (const u of state.units) {
    const served = new Set(u.stops);
    const mode = activeMode(u, state);
    let boardings = 0;
    for (let i = 0; i < u.cars.length; i++) {
      const car = u.cars[i];
      if (!car || (car.outFor ?? 0) > 0) continue; // broken cars sit still
      boardings += stepCar(state, u, car, i, served, mode);
    }
    u.trafficEwma = u.trafficEwma * 0.9 + boardings * 0.1;
  }
}