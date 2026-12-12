import type { GameState } from "./types";

// Star rating 1→5. Each step needs population, facility variety and tenant
// satisfaction — and a favorable VIP visit (see events.ts) to confirm it.

export interface StarThreshold {
  pop: number;
  types: number;
  demandMet: number;
}

// Index = target star (thresholds[2] is what it takes to reach 2★, …).
export const STAR_THRESHOLDS: (StarThreshold | null)[] = [
  null,
  null,
  { pop: 250, types: 4, demandMet: 0.45 },
  { pop: 800, types: 7, demandMet: 0.5 },
  { pop: 2000, types: 10, demandMet: 0.55 },
  { pop: 5000, types: 13, demandMet: 0.6 },
];

export function starReady(state: GameState): boolean {
  const next = state.stars + 1;
  if (next > 5) return false;
  const t = STAR_THRESHOLDS[next];
  if (!t) return false;
  return (
    state.people.residents >= t.pop &&
    state.builtTypes.length >= t.types &&
    state.demandMet >= t.demandMet
  );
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