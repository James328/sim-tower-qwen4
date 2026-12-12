import { makeRng, nextFloat } from "./rng";
import { STRIKE_SPEED_MULT, hasEffect } from "./effects";
import { computeAllocation } from "./tenants";
import { TICKS_PER_DAY, type Car, type ElevatorUnit, type GameState } from "./types";

// Elevator physics + aggregate trip generation.
//
// Model: floors hold call queues (up/down trips with a destination and a
// count). Cars run a deterministic scan algorithm: serve the farthest request
// in the current direction, reverse when exhausted, idle when nothing needs
// them. Each stop costs one tick of doors. Wait times feed tenant stress and
// the M2 heatmap layer.

export const STANDARD_SPEED = 2.5; // floors per tick
export const STANDARD_CAP = 20;
export const EXPRESS_SPEED = 5.0;
export const EXPRESS_CAP = 30;
export const DWELL_TICKS = 1;
export const FRUSTRATION_AGE = 96; // ticks (2 days) before a wait gives up

const TRIP_RATE = 0.003; // trips per person per tick at full peak
const VISITOR_TRIP_RATE = 0.008; // visitors move less often than residents/workers

export function speedOf(u: ElevatorUnit): number {
  return u.kind === "standard" ? STANDARD_SPEED : EXPRESS_SPEED;
}
export function capOf(u: ElevatorUnit): number {
  return u.kind === "standard" ? STANDARD_CAP : EXPRESS_CAP;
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
): boolean {
  if (!served.has(floor)) return false;
  if ((car.dests[floor] ?? 0) > 0) return true; // drop-off
  if (car.load < cap && hasServedRequest(state, floor, dir, served)) return true;
  return false;
}

function chooseTarget(
  state: GameState,
  u: ElevatorUnit,
  car: Car,
  served: Set<number>,
  cap: number,
): { target: number; dir: 1 | -1 } | null {
  const pos = car.pos;
  // idle=true: the car is starting fresh, so any request whose destination
  // this unit serves counts, in either queue.
  const scan = (dir: 1 | -1, idle: boolean): number | null => {
    let best: number | null = null;
    const checkDir: 1 | -1 | 0 = idle ? 0 : dir;
    if (dir > 0) {
      for (let f = Math.floor(pos + 1e-9) + 1; f <= u.top; f++) {
        if (isCandidate(state, f, car, checkDir, served, cap)) best = f; // keep scanning: farthest wins
      }
    } else {
      for (let f = Math.ceil(pos - 1e-9) - 1; f >= u.bottom; f--) {
        if (isCandidate(state, f, car, checkDir, served, cap)) best = f;
      }
    }
    return best;
  };

  if (car.dir !== 0) {
    const d = car.dir as 1 | -1;
    const t = scan(d, false);
    if (t !== null) return { target: t, dir: d };
    const od = (-d) as 1 | -1;
    const o = scan(od, false);
    if (o !== null) return { target: o, dir: od };
    return null;
  }
  const up = scan(1, true);
  const down = scan(-1, true);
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

function stepCar(state: GameState, u: ElevatorUnit, car: Car, served: Set<number>): number {
  car.prevPos = car.pos;
  let boardings = 0;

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
      boardings += handleDoors(state, u, car, atFloor, served);
    }
    const choice = chooseTarget(state, u, car, served, cap);
    if (choice !== null) {
      car.target = choice.target;
      car.dir = choice.dir;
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
        if (isCandidate(state, f, car, dir as 1 | -1, served, cap)) {
          stopAt = f;
          break;
        }
      }
    } else {
      for (let f = Math.ceil(car.pos - 1e-9) - 1; f > next + 1e-9; f--) {
        if (isCandidate(state, f, car, dir as 1 | -1, served, cap)) {
          stopAt = f;
          break;
        }
      }
    }

    if (stopAt !== null) {
      car.pos = stopAt;
      car.dwell = DWELL_TICKS;
      boardings += handleDoors(state, u, car, stopAt, served);
      remaining = 0;
    } else {
      car.pos = next;
      remaining -= move;
      if (Math.abs(car.target - car.pos) < 1e-9) {
        // Arrived at target: doors.
        const f = Math.round(car.pos);
        car.dwell = DWELL_TICKS;
        boardings += handleDoors(state, u, car, f, served);
        car.target = null;
        car.dir = 0;
      }
    }
  }
  return boardings;
}

export function stepElevators(state: GameState): void {
  for (const u of state.units) {
    const served = new Set(u.stops);
    let boardings = 0;
    for (const car of u.cars) {
      boardings += stepCar(state, u, car, served);
    }
    u.trafficEwma = u.trafficEwma * 0.9 + boardings * 0.1;
  }
}