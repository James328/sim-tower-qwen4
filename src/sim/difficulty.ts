// Difficulty presets. Pure data: the sim reads these multipliers, the UI
// shows the blurbs when starting a new tower. Nothing here may touch the RNG
// or wall-clock time — presets only shift numbers, never randomness.

export type Difficulty = "easy" | "normal" | "hard" | "sandbox";

export interface DifficultyDef {
  id: Difficulty;
  name: string;
  startCash: number;
  eventMult: number; // >1 = more frequent bombs, shorter VIP cooldowns
  demandMult: number; // >1 = tenants demand more per capita
  stressMult: number; // >1 = stress rises faster toward its target
  blurb: string;
}

export const DIFFICULTIES: Record<Difficulty, DifficultyDef> = {
  easy: {
    id: "easy",
    name: "Relaxed",
    startCash: 60_000,
    eventMult: 0.5,
    demandMult: 0.8,
    stressMult: 0.8,
    blurb: "More starting cash, rarer events, gentler tenants.",
  },
  normal: {
    id: "normal",
    name: "Standard",
    startCash: 30_000,
    eventMult: 1,
    demandMult: 1,
    stressMult: 1,
    blurb: "The classic Skyrise experience.",
  },
  hard: {
    id: "hard",
    name: "Cutthroat",
    startCash: 15_000,
    eventMult: 1.6,
    demandMult: 1.25,
    stressMult: 1.2,
    blurb: "Thin funds, frequent crises, demanding tenants.",
  },
  sandbox: {
    id: "sandbox",
    name: "Sandbox",
    startCash: 10_000_000,
    eventMult: 0,
    demandMult: 1,
    stressMult: 0.6,
    blurb: "Deep pockets, every facility unlocked, no random events. Build freely.",
  },
};

export const DEFAULT_DIFFICULTY: Difficulty = "normal";

// Sandbox runs unlock every facility regardless of stars (M7).
export function isSandbox(state: { difficulty?: Difficulty }): boolean {
  return state.difficulty === "sandbox";
}

// Tolerant lookup: saves from older versions may lack the field.
export function difficultyDef(state: { difficulty?: Difficulty }): DifficultyDef {
  return DIFFICULTIES[state.difficulty ?? DEFAULT_DIFFICULTY] ?? DIFFICULTIES[DEFAULT_DIFFICULTY];
}
