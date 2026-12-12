import { TICKS_PER_DAY, type GameState } from "./types";

// M5 in-game calendar: a 30-day season, four seasons to the year. Purely
// derived from the day number — no stored state, fully deterministic.
//
// Seasons bend the tower's economics:
//  - winter heating and summer cooling raise facility energy load;
//  - footfall (who wanders into shops and restaurants) follows the weather;
//  - the mid-season festival day (day 15) spikes footfall for everyone.

export const SEASON_DAYS = 30;
export const SEASONS = ["Spring", "Summer", "Autumn", "Winter"] as const;
export type Season = (typeof SEASONS)[number];

export const FESTIVAL_DAY = 15; // day-in-season of the festival rush

export interface SeasonInfo {
  name: Season;
  dayInSeason: number; // 1..SEASON_DAYS
  festival: boolean;
}

export function seasonOf(state: GameState): SeasonInfo {
  const day = Math.floor(state.tick / TICKS_PER_DAY) + 1;
  const dayInSeason = ((day - 1) % SEASON_DAYS) + 1;
  const name = SEASONS[Math.floor((day - 1) / SEASON_DAYS) % 4];
  return { name, dayInSeason, festival: dayInSeason === FESTIVAL_DAY };
}

// Heating (winter) and cooling (summer) push the grid load up.
export function energySeasonMult(name: Season): number {
  return name === "Winter" ? 1.25 : name === "Summer" ? 1.2 : 1;
}

// Footfall multiplier for visitor draw: warm seasons stroll, winter stays in,
// and the festival day lifts whatever the season allows.
export function footfallMult(info: SeasonInfo): number {
  const base = info.name === "Summer" ? 1.15 : info.name === "Winter" ? 0.85 : 1;
  return info.festival ? base * 1.3 : base;
}