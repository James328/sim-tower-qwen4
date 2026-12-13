import { dayOf } from "./tenants";
import { SEASONS, SEASON_DAYS, seasonOf, type Season } from "./seasons";
import { difficultyDef } from "./difficulty";
import { type GameState } from "./types";

// M14 weather: a daily state derived from a (seed, day) hash — like the
// market, never the RNG stream, so the schedule is replay-stable and the
// forecast can honestly look ahead. Weather bends footfall (who wanders in),
// the energy load (heat and cold run the HVAC), and tenant mood.

export type Weather = "clear" | "cloudy" | "rain" | "storm" | "heat" | "snow";

export interface WeatherInfo {
  weather: Weather;
  label: string;
  footfall: number; // visitor-draw multiplier
  energy: number; // facility energy-load multiplier
  stress: number; // flat daily stress pressure (scaled by difficulty)
  precip: "none" | "rain" | "snow"; // stage overlay kind
  tint: number | null; // full-screen tint colour, if any
  tintAlpha: number;
}

export const WEATHERS: Record<Weather, WeatherInfo> = {
  clear: { weather: "clear", label: "Clear", footfall: 1, energy: 1, stress: 0, precip: "none", tint: null, tintAlpha: 0 },
  cloudy: { weather: "cloudy", label: "Cloudy", footfall: 1, energy: 1, stress: 0, precip: "none", tint: null, tintAlpha: 0 },
  rain: { weather: "rain", label: "Rain", footfall: 0.9, energy: 1, stress: 2, precip: "rain", tint: 0x2a3a52, tintAlpha: 0.12 },
  storm: { weather: "storm", label: "Storm", footfall: 0.75, energy: 1.05, stress: 5, precip: "rain", tint: 0x141d2e, tintAlpha: 0.24 },
  heat: { weather: "heat", label: "Heatwave", footfall: 0.85, energy: 1.25, stress: 6, precip: "none", tint: 0xff9a3c, tintAlpha: 0.07 },
  snow: { weather: "snow", label: "Snow", footfall: 0.8, energy: 1.15, stress: 4, precip: "snow", tint: 0xdfe9f5, tintAlpha: 0.08 },
};

// Per-season odds over a 100-point roll. Heatwaves only bite in summer and
// snow only in winter; the rest of the year rolls from the shared pool.
const ODDS: Record<Season, [Weather, number][]> = {
  Spring: [["clear", 35], ["cloudy", 30], ["rain", 27], ["storm", 8]],
  Summer: [["clear", 38], ["heat", 27], ["cloudy", 17], ["rain", 12], ["storm", 6]],
  Autumn: [["cloudy", 30], ["rain", 30], ["clear", 22], ["storm", 13]],
  Winter: [["snow", 32], ["cloudy", 26], ["clear", 20], ["rain", 14], ["storm", 8]],
};

function hash(seed: number, day: number): number {
  let h = (seed ^ Math.imul(day + 1, 0x9e3779b9)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0x85ebca6b) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

// Today's weather for a (seed, day) pair. The season comes from the same
// calendar the tower already uses, so winter never sees a heatwave.
export function weatherAt(seed: number, day: number, season: Season): WeatherInfo {
  const roll = hash(seed, day) % 100;
  let acc = 0;
  for (const [w, weight] of ODDS[season]) {
    acc += weight;
    if (roll < acc) return WEATHERS[w];
  }
  return WEATHERS.clear; // unreachable: weights sum to 100
}

export function weatherOf(state: GameState): WeatherInfo {
  return weatherAt(state.seed, dayOf(state), seasonOf(state).name);
}

// The honest forecast: the next `n` days, since the schedule is a hash.
export function forecast(state: GameState, n = 3): WeatherInfo[] {
  const day = dayOf(state);
  const out: WeatherInfo[] = [];
  for (let i = 1; i <= n; i++) {
    const d = day + i;
    const season = SEASONS[Math.floor((d - 1) / SEASON_DAYS) % 4];
    out.push(weatherAt(state.seed, d, season));
  }
  return out;
}

// ---- effect hooks (called from the sim; all pure) ----

export function weatherFootfallMult(state: GameState): number {
  return weatherOf(state).footfall;
}

export function weatherEnergyMult(state: GameState): number {
  return weatherOf(state).energy;
}

// Flat stress pressure from the weather, scaled by difficulty like the other
// stress terms. Exported so tests can pin the term without a full run.
export function weatherStressTerm(state: GameState): number {
  return weatherOf(state).stress * difficultyDef(state).stressMult;
}