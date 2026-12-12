import { countCells } from "./tower";
import type { GameState } from "./types";

// The goal ladder (M2): scripted objectives from first brick to the Beacon.
// Each goal teaches one system and pairs with the diagnostics (heatmap,
// complaints, dashboard) so players can see why a goal is not met yet.
//
// Goals are pure checks against GameState — no state needed to evaluate them.
// Only completions are recorded (goalsDone) so the UI can celebrate each one.

export interface Goal {
  id: string;
  title: string;
  desc: string;
  hint: string;
  check(state: GameState): boolean;
  // Optional progress readout for the tracking UI: [have, need].
  progress?(state: GameState): [number, number];
  // True when the goal is "at or below need" (stress, waits): the bar then
  // shows how far over the limit we are instead of how much we have.
  invert?: boolean;
}

function unitWithTopAtLeast(state: GameState, floor: number): boolean {
  return state.units.some((u) => u.top >= floor);
}

export const GOALS: Goal[] = [
  {
    id: "lobby",
    title: "Ground Floor",
    desc: "Build a Lobby on the ground floor — nobody moves into a tower they cannot enter.",
    hint: "Pick the Lobby in the Build palette and click a ground-floor cell.",
    check: (s) => (s.floors[0]?.cells.includes("lobby") ?? false),
  },
  {
    id: "shaft",
    title: "Vertical Village",
    desc: "Raise an elevator shaft to floor 5 and fit out 5 Condos.",
    hint: "Choose the Elevator tool and drag up an empty column; then build Condos on the floors it serves.",
    check: (s) => unitWithTopAtLeast(s, 5) && countCells(s, "condo") >= 5,
    progress: (s) => [Math.min(countCells(s, "condo"), 5), 5],
  },
  {
    id: "paychecks",
    title: "First Paychecks",
    desc: "Welcome 25 residents and 10 office workers.",
    hint: "Workers need Offices; residents need Condos. Watch the Residents and Workers readouts fill.",
    check: (s) => s.people.residents >= 25 && s.people.workers >= 10,
    progress: (s) => [Math.min(Math.round(s.people.residents), 25), 25],
  },
  {
    id: "needs",
    title: "Needs Met",
    desc: "With a real population, bring demand satisfaction to 50% or better.",
    hint: "Tenants want food, shopping and recreation. Open the Stats dashboard to see which categories lag.",
    check: (s) =>
      s.people.residents + s.people.workers >= 30 && s.demandMet >= 0.5,
    progress: (s) => [Math.round(s.demandMet * 100), 50],
  },
  {
    id: "smooth",
    title: "Smooth Traffic",
    desc: "Cut the average elevator wait to under 4 hours.",
    hint: "Add cars, a second shaft, or trim served floors. The wait-time heatmap (🌡 in Tools) shows the worst floors.",
    check: (s) => s.avgWaitEwma > 0 && s.avgWaitEwma <= 8,
    progress: (s) => [Math.round(s.avgWaitEwma), 8],
    invert: true,
  },
  {
    id: "calm",
    title: "A Calm Tower",
    desc: "With 50+ people in the tower, keep tenant stress at 35% or lower.",
    hint: "Stress falls when waits are short and needs are met; Cleaning Closets and Security Offices help too.",
    check: (s) => s.people.residents + s.people.workers >= 50 && s.people.stress <= 35,
    progress: (s) => [Math.round(s.people.stress), 35],
    invert: true,
  },
  {
    id: "twostar",
    title: "Two Stars",
    desc: "Earn a second star from a favorable VIP inspection.",
    hint: "When a VIP is scheduled, keep waits short, needs met and stress low — the banner tells you the inspection day.",
    check: (s) => s.stars >= 2,
  },
  {
    id: "variety",
    title: "Mixed Use",
    desc: "Build 8 different kinds of facility.",
    hint: "Higher star ratings unlock new facilities; each type counts once toward variety.",
    check: (s) => s.builtTypes.length >= 8,
    progress: (s) => [s.builtTypes.length, 8],
  },
  {
    id: "threestar",
    title: "Three Stars",
    desc: "Earn a third star.",
    hint: "Bigger population, more variety and better demand coverage — then impress the next VIP.",
    check: (s) => s.stars >= 3,
  },
  {
    id: "fourstar",
    title: "Four Stars",
    desc: "Earn a fourth star.",
    hint: "A 2000-person tower with 10 facility types and 55% needs met will draw a favorable VIP.",
    check: (s) => s.stars >= 4,
  },
  {
    id: "beacon",
    title: "Crown the Skyline",
    desc: "Reach 5★ and build The Beacon.",
    hint: "The Beacon unlocks at 5★. Build it anywhere and Skyrise is complete.",
    check: (s) => s.stars >= 5 && s.beaconBuilt,
  },
];

export function goalById(id: string): Goal | undefined {
  return GOALS.find((g) => g.id === id);
}

// The active goal: the first one not yet completed. Null when all are done.
export function currentGoal(state: GameState): Goal | null {
  for (const g of GOALS) {
    if (!state.goalsDone.includes(g.id)) return g;
  }
  return null;
}

// Called at each day rollover: record newly satisfied goals and announce them.
export function checkGoals(state: GameState): void {
  for (const g of GOALS) {
    if (state.goalsDone.includes(g.id)) continue;
    if (g.check(state)) {
      state.goalsDone.push(g.id);
      state.notices.push({ kind: "good", text: `Goal complete — ${g.title}.` });
    }
  }
}
