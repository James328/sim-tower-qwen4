import { def, isUnitKind } from "./defs";
import { buildCost } from "./effects";
import { isSandbox } from "./difficulty";
import { makeRng, nextChance, nextRange } from "./rng";
import { scenarioById } from "./scenarios";
import { addRoom, footW, footH, removeRoom, roomAt, roomCells, roomList, synthesizeRooms } from "./rooms";
import {
  CAR_LEVELS,
  CONTROLLER_COST,
  CONTROLLER_ORDER,
  MODE_NEED,
  SPEED_LEVELS,
  carSizeUpgradeCost,
  defaultSchedule,
  modeAllowed,
  modeLabel,
  repairCost,
  speedUpgradeCost,
} from "./elevators";
import {
  MAX_FLOOR,
  MIN_FLOOR,
  TOWER_WIDTH,
  type ControllerTier,
  type DaySlot,
  type DispatchMode,
  type ElevatorUnit,
  type FloorState,
  type GameState,
} from "./types";

export interface OpResult {
  ok: boolean;
  msg?: string;
}

export function getFloor(state: GameState, n: number): FloorState | undefined {
  return state.floors[n];
}

export function cellAt(state: GameState, floor: number, col: number): string | null {
  const f = state.floors[floor];
  if (!f || col < 0 || col >= TOWER_WIDTH) return null;
  return f.cells[col];
}

export function shaftAt(state: GameState, col: number, floor: number): ElevatorUnit | undefined {
  return state.units.find((u) => u.col === col && floor >= u.bottom && floor <= u.top);
}

export function unitAt(state: GameState, col: number): ElevatorUnit | undefined {
  return state.units.find((u) => u.col === col);
}

export function maxBuiltFloor(state: GameState): number {
  let max = 0;
  for (const key of Object.keys(state.floors)) {
    const n = Number(key);
    const f = state.floors[n];
    if (f && f.cells.some((c) => c !== null) && n > max) max = n;
  }
  return max;
}

// M15: counts rooms of a kind (a 2x1 condo is one room, not two cells).
export function countCells(state: GameState, id: string): number {
  let n = 0;
  for (const r of roomList(state)) if (r.kind === id) n++;
  return n;
}

export function canBuild(state: GameState, floor: number, col: number, id: string): OpResult {
  const d = def(id);
  if (floor < MIN_FLOOR || floor > MAX_FLOOR) return { ok: false, msg: "Out of bounds" };
  if (col < 0 || col >= TOWER_WIDTH) return { ok: false, msg: "Out of bounds" };
  if (d.unlockStars > state.stars && !isSandbox(state))
    return { ok: false, msg: `${d.name} unlocks at ${d.unlockStars}★` };
  if (floor < 0 && !d.belowOk) return { ok: false, msg: `${d.name} cannot be built underground` };
  // M15: the whole w×h footprint must fit and be empty.
  const w = footW(id);
  const h = footH(id);
  if (col + w > TOWER_WIDTH || floor + h - 1 > MAX_FLOOR)
    return { ok: false, msg: "Footprint does not fit" };
  for (let dy = 0; dy < h; dy++) {
    const f = state.floors[floor + dy];
    for (let dx = 0; dx < w; dx++) {
      if (f && f.cells[col + dx] !== null)
        return { ok: false, msg: w * h > 1 ? "Space occupied" : "Cell occupied" };
      if (shaftAt(state, col + dx, floor + dy)) return { ok: false, msg: "Elevator shaft" };
    }
  }
  if (id === "lobby" && floor !== 0) return { ok: false, msg: "Lobbies go on the ground floor" };
  if (id === "skylobby" && (floor <= 0 || floor % 15 !== 0))
    return { ok: false, msg: "Sky lobbies go on floors 15, 30, 45, …" };
  if (d.category === "landmark") {
    if (floor !== maxBuiltFloor(state) + 1 && floor !== maxBuiltFloor(state))
      return { ok: false, msg: "The Beacon must crown the top of the tower" };
  }
  // Scenario constraints (M3): height caps and banned facilities.
  const sc = state.scenario ? scenarioById(state.scenario.id) : undefined;
  if (sc?.constraints.maxFloor !== undefined && floor > sc.constraints.maxFloor)
    return { ok: false, msg: `Height limit in this scenario: floor ${sc.constraints.maxFloor}` };
  if (sc?.constraints.forbid?.includes(id))
    return { ok: false, msg: `${d.name} is not allowed in this scenario` };
  if (state.cash < buildCost(state, d)) return { ok: false, msg: "Not enough cash" };
  return { ok: true };
}

export function build(state: GameState, floor: number, col: number, id: string): OpResult {
  if (isUnitKind(id)) return { ok: false, msg: "Use the elevator tool" };
  const chk = canBuild(state, floor, col, id);
  if (!chk.ok) return chk;
  const d = def(id);
  // M15: fill every covered cell and register the room once.
  const w = footW(id);
  const h = footH(id);
  for (let dy = 0; dy < h; dy++) {
    if (!state.floors[floor + dy]) state.floors[floor + dy] = { cells: new Array(TOWER_WIDTH).fill(null) };
    for (let dx = 0; dx < w; dx++) state.floors[floor + dy].cells[col + dx] = id;
  }
  addRoom(state, id, floor, col);
  state.cash -= buildCost(state, d);
  if (!state.builtTypes.includes(id)) state.builtTypes.push(id);
  state.builtTypes.sort();
  if (id === "beacon") state.beaconBuilt = true;

  // Treasure hunt: building underground sometimes strikes it rich.
  if (floor < 0) {
    const rng = makeRng(state.rngS);
    if (nextChance(rng, 0.25)) {
      const loot = nextRange(rng, 20000, 50000);
      state.cash += loot;
      state.notices.push({ kind: "good", text: `Treasure underground! +$${loot.toLocaleString()}` });
    }
    state.rngS = rng.s;
  }
  return { ok: true };
}

export function demolish(state: GameState, floor: number, col: number): OpResult {
  const f = state.floors[floor];
  if (!f) return { ok: false, msg: "Nothing here" };
  const id = f.cells[col];
  if (!id) return { ok: false, msg: "Nothing here" };
  if (shaftAt(state, col, floor)) return { ok: false, msg: "Demolish the elevator first" };
  const d = def(id);
  // M15: demolish removes the whole room, whatever cell was clicked.
  let r = roomAt(state, floor, col);
  if (!r) {
    synthesizeRooms(state); // stale registry (e.g. scripted state): migrate and retry
    r = roomAt(state, floor, col);
  }
  const refund = Math.round(d.cost * 0.3);
  state.cash += refund;
  if (r) {
    for (const cell of roomCells(r)) {
      const cf = state.floors[cell.floor];
      if (cf) {
        cf.cells[cell.col] = null;
        if (cf.extras?.[cell.col]) delete cf.extras[cell.col];
      }
    }
    removeRoom(state, r.id);
  } else {
    f.cells[col] = null;
    if (f.extras?.[col]) delete f.extras[col];
  }
  return { ok: true, msg: `Demolished ${d.name} (+$${refund.toLocaleString()})` };
}

export function placeElevator(
  state: GameState,
  col: number,
  bottom: number,
  top: number,
  kind: "standard" | "express",
): OpResult {
  const id = kind === "standard" ? "elevator" : "express";
  const d = def(id);
  if (col < 0 || col >= TOWER_WIDTH) return { ok: false, msg: "Out of bounds" };
  if (bottom < MIN_FLOOR || top > MAX_FLOOR) return { ok: false, msg: "Out of bounds" };
  if (top - bottom + 1 > (d.spanMax ?? 0))
    return { ok: false, msg: `Span exceeds ${d.spanMax} floors` };
  if (d.unlockStars > state.stars && !isSandbox(state))
    return { ok: false, msg: `${d.name} unlocks at ${d.unlockStars}★` };
  // Scenario constraints (M3) apply to shafts too.
  const sc = state.scenario ? scenarioById(state.scenario.id) : undefined;
  if (sc?.constraints.forbid?.includes(id))
    return { ok: false, msg: `${d.name} is not allowed in this scenario` };
  if (sc?.constraints.maxFloor !== undefined && top > sc.constraints.maxFloor)
    return { ok: false, msg: `Height limit in this scenario: floor ${sc.constraints.maxFloor}` };
  if (unitAt(state, col)) return { ok: false, msg: "Column already has an elevator" };
  for (let n = bottom; n <= top; n++) {
    if (cellAt(state, n, col) !== null) return { ok: false, msg: "Shaft blocked by rooms" };
  }
  const cost = d.cost + d.carCost!; // base + first car
  if (state.cash < cost) return { ok: false, msg: "Not enough cash" };
  state.cash -= cost;
  const unit: ElevatorUnit = {
    id: state.nextUnitId++,
    col,
    bottom,
    top,
    kind,
    carCount: 1,
    cars: [{ pos: bottom, prevPos: bottom, dir: 0, load: 0, dests: {}, target: null, dwell: 0 }],
    stops: [],
    customStops: false,
    invested: cost,
    trafficEwma: 0,
  };
  rebuildStops(unit);
  state.units.push(unit);
  if (!state.builtTypes.includes(id)) state.builtTypes.push(id);
  state.builtTypes.sort();
  return { ok: true };
}

export function removeElevator(state: GameState, id: number): OpResult {
  const i = state.units.findIndex((u) => u.id === id);
  if (i < 0) return { ok: false, msg: "No such elevator" };
  const u = state.units[i];
  state.cash += Math.round(u.invested * 0.3);
  // clear any requests that targeted floors only it served? requests persist;
  // people will simply wait (and get frustrated) — that's the lesson.
  state.units.splice(i, 1);
  return { ok: true, msg: `Elevator removed (+$${Math.round(u.invested * 0.3).toLocaleString()})` };
}

export function setCars(state: GameState, id: number, n: number): OpResult {
  const u = state.units.find((x) => x.id === id);
  if (!u) return { ok: false, msg: "No such elevator" };
  if (n < 1 || n > 4) return { ok: false, msg: "1–4 cars" };
  const d = def(u.kind === "standard" ? "elevator" : "express");
  const delta = n - u.carCount;
  if (delta > 0) {
    const cost = delta * d.carCost!;
    if (state.cash < cost) return { ok: false, msg: "Not enough cash" };
    state.cash -= cost;
    u.invested += cost;
    for (let i = 0; i < delta; i++) {
      u.cars.push({ pos: u.bottom, prevPos: u.bottom, dir: 0, load: 0, dests: {}, target: null, dwell: 0 });
    }
  } else if (delta < 0) {
    const refund = -delta * Math.round(d.carCost! * 0.5);
    state.cash += refund;
    u.invested -= -delta * d.carCost!;
    u.cars.splice(n);
  }
  u.carCount = n;
  return { ok: true };
}

export function rebuildStops(u: ElevatorUnit): void {
  if (!u.customStops) {
    u.stops = [];
    for (let n = u.bottom; n <= u.top; n++) u.stops.push(n);
  }
}

export function toggleStop(state: GameState, id: number, floor: number): OpResult {
  const u = state.units.find((x) => x.id === id);
  if (!u) return { ok: false, msg: "No such elevator" };
  if (floor < u.bottom || floor > u.top) return { ok: false, msg: "Outside span" };
  if (!u.customStops) {
    // switch to custom mode starting from the full span
    rebuildStops(u);
    u.customStops = true;
  }
  const i = u.stops.indexOf(floor);
  if (i >= 0) {
    if (u.stops.length <= 1) return { ok: false, msg: "An elevator needs at least one stop" };
    u.stops.splice(i, 1);
  } else {
    u.stops.push(floor);
    u.stops.sort((a, b) => a - b);
  }
  return { ok: true };
}

// ---- M10: per-shaft upgrades, schedules and repairs ----

export function upgradeSpeed(state: GameState, id: number): OpResult {
  const u = state.units.find((x) => x.id === id);
  if (!u) return { ok: false, msg: "No such elevator" };
  const lvl = u.speedLevel ?? 0;
  if (lvl >= SPEED_LEVELS - 1) return { ok: false, msg: "Already at top speed" };
  const cost = speedUpgradeCost(u);
  if (state.cash < cost) return { ok: false, msg: "Not enough cash" };
  state.cash -= cost;
  u.invested += cost;
  u.speedLevel = lvl + 1;
  return { ok: true, msg: `Speed upgraded to level ${lvl + 1} (−$${cost.toLocaleString()})` };
}

export function upgradeCarSize(state: GameState, id: number): OpResult {
  const u = state.units.find((x) => x.id === id);
  if (!u) return { ok: false, msg: "No such elevator" };
  const lvl = u.carLevel ?? 0;
  if (lvl >= CAR_LEVELS - 1) return { ok: false, msg: "Cars are already the largest size" };
  const cost = carSizeUpgradeCost(u);
  if (state.cash < cost) return { ok: false, msg: "Not enough cash" };
  state.cash -= cost;
  u.invested += cost;
  u.carLevel = lvl + 1;
  return { ok: true, msg: `Cars enlarged to class ${lvl + 2} (−$${cost.toLocaleString()})` };
}

export function setController(state: GameState, id: number, tier: ControllerTier): OpResult {
  const u = state.units.find((x) => x.id === id);
  if (!u) return { ok: false, msg: "No such elevator" };
  const cur = u.controller ?? "relay";
  if (CONTROLLER_ORDER.indexOf(tier) <= CONTROLLER_ORDER.indexOf(cur))
    return { ok: false, msg: "Already on that controller (or better)" };
  const cost = CONTROLLER_COST[tier];
  if (state.cash < cost) return { ok: false, msg: "Not enough cash" };
  state.cash -= cost;
  u.invested += cost;
  u.controller = tier;
  return { ok: true, msg: `${tier === "group" ? "Group" : "Smart"} controller installed (−$${cost.toLocaleString()})` };
}

export function setScheduleMode(
  state: GameState,
  id: number,
  slot: DaySlot,
  mode: DispatchMode,
): OpResult {
  const u = state.units.find((x) => x.id === id);
  if (!u) return { ok: false, msg: "No such elevator" };
  const cur = u.controller ?? "relay";
  if (!modeAllowed(mode, cur)) {
    const need = MODE_NEED[mode];
    return { ok: false, msg: `${modeLabel(mode)} needs the ${need} controller` };
  }
  if (!u.schedule) u.schedule = defaultSchedule();
  u.schedule[slot] = mode;
  return { ok: true };
}

export function setStandby(state: GameState, id: number, floor: number | null): OpResult {
  const u = state.units.find((x) => x.id === id);
  if (!u) return { ok: false, msg: "No such elevator" };
  if (floor !== null && (floor < u.bottom || floor > u.top)) return { ok: false, msg: "Outside span" };
  u.standby = floor;
  return { ok: true };
}

// Rush-repair every broken car of a shaft for a flat fee each.
export function repairCars(state: GameState, id: number): OpResult {
  const u = state.units.find((x) => x.id === id);
  if (!u) return { ok: false, msg: "No such elevator" };
  const broken = u.cars.filter((c) => (c.outFor ?? 0) > 0);
  if (broken.length === 0) return { ok: false, msg: "No cars are out of service" };
  const cost = repairCost(u) * broken.length;
  if (state.cash < cost) return { ok: false, msg: "Not enough cash" };
  state.cash -= cost;
  for (const c of broken) c.outFor = 0;
  return { ok: true, msg: `Repaired ${broken.length} car${broken.length > 1 ? "s" : ""} (−$${cost.toLocaleString()})` };
}