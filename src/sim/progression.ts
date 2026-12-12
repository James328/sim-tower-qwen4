import { computeGreen } from "./green";
import type { GameState } from "./types";

// Star rating 1→5. Each step needs population, facility variety and tenant
// satisfaction — and a favorable VIP visit (see events.ts) to confirm it.
// From 4★ up, the eco rating gates the step: the city stops rewarding towers
// that burn grid power and mains water (M4).

export interface StarThreshold {
  pop: number;
  types: number;
  demandMet: number;
  eco?: number; // minimum eco rating (4★+ only)
}

// Index = target star (thresholds[2] is what it takes to reach 2★, …).
export const STAR_THRESHOLDS: (StarThreshold | null)[] = [
  null,
  null,
  { pop: 250, types: 4, demandMet: 0.45 },
  { pop: 800, types: 7, demandMet: 0.5 },
  { pop: 2000, types: 10, demandMet: 0.55, eco: 35 },
  { pop: 5000, types: 13, demandMet: 0.6, eco: 55 },
];

export function starReady(state: GameState): boolean {
  const next = state.stars + 1;
  if (next > 5) return false;
  const t = STAR_THRESHOLDS[next];
  if (!t) return false;
  if (
    state.people.residents < t.pop ||
    state.builtTypes.length < t.types ||
    state.demandMet < t.demandMet
  )
    return false;
  if (t.eco !== undefined && computeGreen(state).eco < t.eco) return false;
  return true;
}

export function checkWin(state: GameState): void {
  if (!state.flags.won && state.stars >= 5 && state.beaconBuilt) {
    state.flags.won = true;
    state.notices.push({
      kind: "win",
      text: "The Beacon crowns your tower. Skyrise is complete — the city will never look at its skyline the same way.",
    });
  }
}