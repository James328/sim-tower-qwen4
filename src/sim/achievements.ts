import { computeGreen, ecoTier } from "./green";
import { maxBuiltFloor } from "./tower";
import { dayOf } from "./tenants";
import type { GameState } from "./types";

// M7 achievements: lightweight milestones checked at each day rollover.
// Pure predicates over GameState; unlocking pushes an id into
// state.achievements and posts a notice. No RNG, no side effects beyond that.

export interface AchievementDef {
  id: string;
  name: string;
  desc: string;
  check(s: GameState): boolean;
}

export const ACHIEVEMENTS: AchievementDef[] = [
  {
    id: "opening-night",
    name: "Opening Night",
    desc: "Welcome your first tenant.",
    check: (s) => s.people.residents + s.people.workers >= 1,
  },
  {
    id: "high-rise",
    name: "High Rise",
    desc: "Reach floor 20.",
    check: (s) => maxBuiltFloor(s) >= 20,
  },
  {
    id: "skyline",
    name: "Skyline",
    desc: "Reach floor 50.",
    check: (s) => maxBuiltFloor(s) >= 50,
  },
  {
    id: "crowded-streets",
    name: "Crowded Streets",
    desc: "Host 500 tenants at once.",
    check: (s) => s.people.residents + s.people.workers >= 500,
  },
  {
    id: "tycoon",
    name: "Tycoon",
    desc: "Hold $250,000 at once.",
    check: (s) => s.cash >= 250_000,
  },
  {
    id: "express-line",
    name: "Express Line",
    desc: "Run an express elevator.",
    check: (s) => s.units.some((u) => u.kind === "express"),
  },
  {
    id: "green-pioneer",
    name: "Green Pioneer",
    desc: "Reach a pioneering eco rating.",
    check: (s) => ecoTier(computeGreen(s).eco) === "Pioneering",
  },
  {
    id: "century",
    name: "Century",
    desc: "Keep the tower running for 100 days.",
    check: (s) => dayOf(s) >= 100,
  },
];

// Returns the ids unlocked by this call (also appended to state.achievements).
export function checkAchievements(s: GameState): string[] {
  const out: string[] = [];
  for (const a of ACHIEVEMENTS) {
    if (s.achievements.includes(a.id)) continue;
    if (!a.check(s)) continue;
    s.achievements.push(a.id);
    out.push(a.id);
    s.notices.push({ kind: "good", text: `Achievement — ${a.name}: ${a.desc}` });
  }
  return out;
}