import { capOf } from "./elevators";
import { makeRng, nextInt, nextRange, type Rng } from "./rng";
import { maxBuiltFloor } from "./tower";
import { TOWER_WIDTH, type GameState } from "./types";

// M7 visible tenant agents: a visualisation layer on top of the aggregate
// sim. The sim never reads agents (flow stays aggregate), but the layer runs
// on its own seeded RNG stream - never state.rngS - so a run replays the same
// way. Agents walk along their floor toward an elevator shaft, board a car
// that is at their floor with room, ride to a target floor and repeat.

export type AgentMode = "walk" | "wait" | "ride" | "idle";

export interface Agent {
  id: number;
  purpose: 0 | 1 | 2; // resident | worker | visitor
  floor: number; // current floor (fractional while riding)
  target: number;
  x: number; // horizontal position in column units [0, TOWER_WIDTH)
  mode: AgentMode;
  unitId: number | null; // shaft being ridden
  carIndex: number; // car within that shaft while riding
  idleUntil: number; // layer-time seconds before the next decision
}

export interface AgentLayer {
  agents: Agent[];
  t: number; // seconds since the layer was created
  rng: Rng;
  nextId: number;
}

export const AGENT_MAX = 40;
const WALK_SPEED = 6; // columns per second
const IDLE_MIN = 0.6;
const IDLE_SPAN = 2.4;

export function createAgentLayer(seed: number): AgentLayer {
  return { agents: [], t: 0, rng: makeRng((seed ^ 0x51ed5) >>> 0), nextId: 1 };
}

function poolSize(s: GameState): number {
  const n =
    Math.round((s.people.residents + s.people.workers) / 10) +
    Math.round(s.people.visitors / 2);
  return Math.max(0, Math.min(AGENT_MAX, n));
}

// The nearest shaft that spans and serves `floor`.
function shaftColFor(s: GameState, floor: number, x: number): number | null {
  let best: number | null = null;
  let bestDist = Infinity;
  for (const u of s.units) {
    if (floor < u.bottom || floor > u.top) continue;
    if (u.customStops && !u.stops.includes(floor)) continue;
    const d = Math.abs(u.col - x);
    if (d < bestDist) {
      bestDist = d;
      best = u.col;
    }
  }
  return best;
}

// Floors people can actually stand on: at least one real room. A crown of
// beacon (or an empty floor the beacon happens to sit on) is not a floor.
function builtFloors(s: GameState): number[] {
  const out: number[] = [];
  const top = maxBuiltFloor(s);
  for (let f = 0; f <= top; f++) {
    const cells = s.floors[f]?.cells;
    if (cells && cells.some((c) => c !== null && c !== "beacon")) out.push(f);
  }
  return out;
}

export function updateAgents(layer: AgentLayer, s: GameState, dt: number): void {
  layer.t += dt;
  const floors = builtFloors(s);
  if (floors.length === 0) {
    layer.agents = [];
    return;
  }

  // Reconcile the pool with current demand.
  const want = poolSize(s);
  while (layer.agents.length > want) layer.agents.pop();
  while (layer.agents.length < want) {
    const purpose = nextInt(layer.rng, 3) as 0 | 1 | 2;
    layer.agents.push({
      id: layer.nextId++,
      purpose,
      floor: floors[nextInt(layer.rng, floors.length)]!,
      target: -1,
      x: nextRange(layer.rng, 0.5, TOWER_WIDTH - 1.5),
      mode: "idle",
      unitId: null,
      carIndex: -1,
      idleUntil: layer.t + nextRange(layer.rng, IDLE_MIN, IDLE_MIN + IDLE_SPAN),
    });
  }

  for (const a of layer.agents) {
    // Floor stopped being walkable (demolished, or only a beacon left):
    // drop back to idle and pick a new destination next tick.
    if (a.mode !== "ride" && !floors.includes(a.floor)) {
      a.mode = "idle";
      a.unitId = null;
      a.carIndex = -1;
      a.idleUntil = 0;
    }
    switch (a.mode) {
      case "idle": {
        if (layer.t < a.idleUntil) break;
        const options = floors.filter((f) => f !== a.floor);
        a.target = options.length
          ? options[nextInt(layer.rng, options.length)]!
          : a.floor;
        a.mode = "walk";
        break;
      }
      case "walk": {
        const shaft = shaftColFor(s, Math.round(a.floor), a.x);
        if (shaft === null) {
          // No elevator serves this floor: wait it out, then rethink.
          a.mode = "idle";
          a.idleUntil = layer.t + 1;
          break;
        }
        const dir = Math.sign(shaft - a.x);
        a.x += dir * WALK_SPEED * dt;
        if (Math.abs(shaft - a.x) < 0.2) {
          a.x = shaft;
          a.mode = "wait";
        }
        break;
      }
      case "wait": {
        for (const u of s.units) {
          if (u.col !== a.x) continue;
          if (a.floor < u.bottom || a.floor > u.top) continue;
          const cap = capOf(u);
          const idx = u.cars.findIndex(
            (c) => c.load < cap && Math.round(c.pos) === Math.round(a.floor),
          );
          if (idx < 0) continue;
          a.mode = "ride";
          a.unitId = u.id;
          a.carIndex = idx;
          break;
        }
        break;
      }
      case "ride": {
        const u = s.units.find((x) => x.id === a.unitId);
        const car = u?.cars[a.carIndex];
        if (!u || !car) {
          a.mode = "idle";
          a.unitId = null;
          a.carIndex = -1;
          a.idleUntil = layer.t + 0.5;
          break;
        }
        a.floor = car.pos; // follow the car
        const atTarget =
          car.dwell > 0 && Math.round(car.pos) === a.target;
        if (atTarget) {
          a.floor = a.target;
          a.mode = "idle";
          a.unitId = null;
          a.carIndex = -1;
          a.idleUntil = layer.t + nextRange(layer.rng, IDLE_MIN, IDLE_MIN + IDLE_SPAN);
        }
        break;
      }
    }
  }
}