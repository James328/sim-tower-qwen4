import { def } from "./defs";
import type { Difficulty } from "./difficulty";
import type { Goal } from "./goals"; // type-only: avoids a runtime cycle (goals → tower → scenarios)
import {
  TOWER_WIDTH,
  type ElevatorUnit,
  type GameState,
} from "./types";

// Scenarios (M3): data-driven rescue runs. Each scenario is a pure
// definition — a fixed seed, an initial map applied by setup(), constraints
// the builder must respect, and an objective list (the same Goal shape the
// free-build ladder uses, so the UI can render both identically).
//
// This module must not import tower.ts or game.ts (tower.ts imports us for
// constraint checks); the setup helpers below write state directly.

export interface ScenarioConstraints {
  maxFloor?: number; // nothing may be built above this floor
  forbid?: string[]; // facility ids that cannot be built (incl. elevator kinds)
  noEvents?: boolean; // skip random events (VIPs, bombs) for the whole run
}

export interface ScenarioDef {
  id: string;
  name: string;
  tagline: string;
  description: string;
  difficulty: Difficulty;
  seed: number;
  constraints: ScenarioConstraints;
  // Applies the starting map, people, cash and stars to a fresh state.
  setup(state: GameState): void;
  objectives: Goal[];
}

// ---- setup helpers (write state directly, no costs, no RNG) ----

function setCell(s: GameState, floor: number, col: number, id: string): void {
  if (!s.floors[floor]) s.floors[floor] = { cells: new Array(TOWER_WIDTH).fill(null) };
  s.floors[floor].cells[col] = id;
  if (!s.builtTypes.includes(id)) {
    s.builtTypes.push(id);
    s.builtTypes.sort();
  }
}

function addUnit(
  s: GameState,
  col: number,
  bottom: number,
  top: number,
  kind: "standard" | "express",
  carCount: number,
): void {
  const d = def(kind === "standard" ? "elevator" : "express");
  const unit: ElevatorUnit = {
    id: s.nextUnitId++,
    col,
    bottom,
    top,
    kind,
    carCount,
    cars: Array.from({ length: carCount }, () => ({
      pos: bottom,
      prevPos: bottom,
      dir: 0 as const,
      load: 0,
      dests: {},
      target: null,
      dwell: 0,
    })),
    stops: [],
    customStops: false,
    invested: d.cost + carCount * d.carCost!,
    trafficEwma: 0,
  };
  for (let n = bottom; n <= top; n++) unit.stops.push(n);
  s.units.push(unit);
}

// Fill a floor's columns [from..to] with one facility id.
function fillRow(s: GameState, floor: number, from: number, to: number, id: string): void {
  for (let c = from; c <= to; c++) setCell(s, floor, c, id);
}

// ---- the roster ----

export const SCENARIOS: ScenarioDef[] = [
  {
    id: "no-way-in",
    name: "No Way In",
    tagline: "The lobby is gone. The tenants are furious.",
    description:
      "A bomb took out the ground-floor lobby last night. The tower still stands, but " +
      "forty residents have nowhere to check in and stress is climbing fast. Reopen the " +
      "tower and win its tenants back.",
    difficulty: "normal",
    seed: 20261201,
    constraints: {},
    setup: (s) => {
      s.cash = 12_000;
      s.stars = 1;
      addUnit(s, 3, 0, 7, "standard", 1);
      setCell(s, 0, 5, "fastfood");
      setCell(s, 0, 6, "fastfood");
      setCell(s, 0, 8, "shop");
      setCell(s, 0, 9, "shop");
      for (let f = 1; f <= 5; f++) fillRow(s, f, 4, 9, "condo");
      for (let f = 6; f <= 7; f++) fillRow(s, f, 4, 9, "office");
      setCell(s, -1, 5, "cleaning");
      s.people.residents = 40;
      s.people.workers = 25;
      s.people.stress = 68;
      s.people.visitors = 10;
    },
    objectives: [
      {
        id: "doors-open",
        title: "Doors Open",
        desc: "Build a Lobby on the ground floor — nobody checks into a sealed tower.",
        hint: "The Lobby costs $700 and only goes on floor 0.",
        check: (s) => s.floors[0]?.cells.includes("lobby") ?? false,
        progress: (s) => [(s.floors[0]?.cells.includes("lobby") ?? false) ? 1 : 0, 1],
      },
      {
        id: "calm",
        title: "Cool Heads",
        desc: "Bring tenant stress down to 45% or lower.",
        hint: "Stress falls when needs are met and waits are short. Services help too.",
        check: (s) => s.people.stress <= 45,
        progress: (s) => [Math.round(s.people.stress), 45],
        invert: true,
      },
      {
        id: "reopen",
        title: "Full Reopening",
        desc: "Welcome 90 residents and workers back into the tower.",
        hint: "Growth resumes once a lobby stands and stress drops below 55%.",
        check: (s) => s.people.residents + s.people.workers >= 90,
        progress: (s) => [Math.round(s.people.residents + s.people.workers), 90],
      },
    ],
  },
  {
    id: "bottleneck",
    name: "The Bottleneck",
    tagline: "One elevator. Sixteen floors. Tenants at breaking point.",
    description:
      "The tower runs on a single aging elevator. Waits are brutal, shopping and food " +
      "barely cover the crowd, and the stress gauge is in the red. Reroute the traffic " +
      "and rebuild tenant confidence.",
    difficulty: "normal",
    seed: 20261202,
    constraints: {},
    setup: (s) => {
      s.cash = 22_000;
      s.stars = 2;
      addUnit(s, 3, 0, 15, "standard", 1);
      setCell(s, 0, 2, "lobby");
      setCell(s, 0, 5, "fastfood");
      for (let f = 1; f <= 8; f++) fillRow(s, f, 4, 9, "condo");
      for (let f = 9; f <= 15; f++) fillRow(s, f, 4, 9, "office");
      s.people.residents = 70;
      s.people.workers = 60;
      s.people.stress = 52;
      s.people.visitors = 20;
    },
    objectives: [
      {
        id: "smooth",
        title: "Smooth Sailing",
        desc: "Cut the average elevator wait to 6 hours (6 ticks) or less.",
        hint: "Add cars to the shaft, raise a second elevator, or trim served floors.",
        check: (s) => s.avgWaitEwma > 0 && s.avgWaitEwma <= 6,
        progress: (s) => [Math.round(s.avgWaitEwma), 6],
        invert: true,
      },
      {
        id: "needs",
        title: "Needs Met",
        desc: "Raise demand satisfaction to 55% or better.",
        hint: "Shops, food and services are the cheapest wins. Check Stats for lags.",
        check: (s) => s.demandMet >= 0.55,
        progress: (s) => [Math.round(s.demandMet * 100), 55],
      },
      {
        id: "stable",
        title: "Stable Ground",
        desc: "Get tenant stress down to 35% or lower.",
        hint: "Stress tracks waits, unmet needs and service coverage — fix all three.",
        check: (s) => s.people.stress <= 35,
        progress: (s) => [Math.round(s.people.stress), 35],
        invert: true,
      },
    ],
  },
  {
    id: "broke-back",
    name: "Broke Back",
    tagline: "The money's almost gone and the tower's half-built.",
    description:
      "The previous owner took the deposits and ran, leaving a half-finished tower, a " +
      "ledger in the red and the bank watching. Upkeep is due every single day. Climb out " +
      "of the hole — thirty days in the red and the tower is lost. No surprises from the " +
      "city on this one: just you and the books.",
    difficulty: "normal",
    seed: 20261203,
    constraints: { noEvents: true },
    setup: (s) => {
      s.cash = 2_500;
      s.stars = 1;
      addUnit(s, 3, 0, 7, "standard", 2);
      setCell(s, 0, 2, "lobby");
      setCell(s, 0, 5, "shop");
      // Half-built: condos up to floor 4, one office floor, then bare shaft.
      for (let f = 1; f <= 4; f++) fillRow(s, f, 4, 9, "condo");
      fillRow(s, 5, 4, 9, "office");
      s.people.residents = 40;
      s.people.workers = 30;
      s.people.stress = 30;
      s.people.visitors = 10;
    },
    objectives: [
      {
        id: "needs",
        title: "Needs Met",
        desc: "Raise demand satisfaction to 50% or better.",
        hint: "Food and shopping are the cheap wins — a Fast Food and a Cleaning Closet go a long way.",
        check: (s) => s.demandMet >= 0.5,
        progress: (s) => [Math.round(s.demandMet * 100), 50],
      },
      {
        id: "booming",
        title: "Booming",
        desc: "Grow to 220 residents and workers.",
        hint: "Keep stress under 55% and needs above 40% and tenants keep moving in.",
        check: (s) => s.people.residents + s.people.workers >= 220,
        progress: (s) => [Math.round(s.people.residents + s.people.workers), 220],
      },
      {
        id: "black",
        title: "In the Black",
        desc: "Reach $25,000 in the bank.",
        hint: "Income grows with population; upkeep does not. Fill the tower, not the empty floors.",
        check: (s) => s.cash >= 25_000,
        progress: (s) => [Math.max(0, Math.round(s.cash)), 25_000],
      },
    ],
  },
  {
    id: "low-rise",
    name: "Low Rise",
    tagline: "The council capped the height. Make every floor count.",
    description:
      "A prime downtown plot — with a legal height limit of ten floors and no express " +
      "elevators allowed. Fit a thriving mixed-use tower into a low-rise shell and earn " +
      "your second star.",
    difficulty: "normal",
    seed: 20261204,
    constraints: { maxFloor: 10, forbid: ["express"] },
    setup: (s) => {
      s.cash = 45_000;
      s.stars = 1;
      // An empty plot: the player builds everything from the first brick.
    },
    objectives: [
      {
        id: "homes",
        title: "Home Ground",
        desc: "House 110 residents.",
        hint: "Condos house 6 each — but growth needs a lobby, calm tenants and met needs.",
        check: (s) => s.people.residents >= 110,
        progress: (s) => [Math.round(s.people.residents), 110],
      },
      {
        id: "desks",
        title: "Desk Jockeys",
        desc: "Fill 90 office desks.",
        hint: "Each Office cell holds 10 workers. Offices pay well from day one.",
        check: (s) => s.people.workers >= 90,
        progress: (s) => [Math.round(s.people.workers), 90],
      },
      {
        id: "served",
        title: "Well-Served",
        desc: "Reach 55% demand satisfaction.",
        hint: "Food, shopping and cleaning cover the base categories at 1★.",
        check: (s) => s.demandMet >= 0.55,
        progress: (s) => [Math.round(s.demandMet * 100), 55],
      },
      {
        id: "twostar",
        title: "Two Stars",
        desc: "Earn a second star from a VIP inspection.",
        hint: "250 residents, 4 facility types and 45% needs met will draw a VIP.",
        check: (s) => s.stars >= 2,
      },
    ],
  },
];

export function scenarioById(id: string): ScenarioDef | undefined {
  return SCENARIOS.find((s) => s.id === id);
}

// Called at each day rollover while a scenario run is active: mark satisfied
// objectives and crown the run when the last one lands.
export function checkScenario(state: GameState): void {
  if (!state.scenario) return;
  const def = scenarioById(state.scenario.id);
  if (!def) return;
  for (const o of def.objectives) {
    if (state.scenario.done.includes(o.id)) continue;
    if (o.check(state)) {
      state.scenario.done.push(o.id);
      state.notices.push({ kind: "good", text: `Objective complete — ${o.title}.` });
    }
  }
  if (
    state.scenario.done.length === def.objectives.length &&
    def.objectives.length > 0 &&
    !state.flags.won
  ) {
    state.flags.won = true;
    state.notices.push({ kind: "win", text: `Scenario complete — ${def.name}!` });
  }
}