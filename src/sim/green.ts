import { def } from "./defs";
import { energySeasonMult, seasonOf } from "./seasons";
import { weatherEnergyMult } from "./weather";
import type { GameState } from "./types";

// M4 green systems: energy and water flow through the tower as capacity vs.
// load. Everything here is a pure derivation from GameState — no stored state,
// so old saves need no migration and the sim stays deterministic.
//
// Energy: the grid connection includes a free allowance; beyond it (or beyond
// self-generation) every unit costs the grid premium and makes tenants tense.
// Water: the municipal mains supply a fixed capacity; recyclers add to it and
// population/gardens/processors draw from it.

export const GRID_ALLOWANCE = 30; // free energy units per day before premium
export const WATER_MAINS = 40; // fixed municipal water capacity
export const ENERGY_PRICE = 1.0; // $ per shortfall unit per day
export const WATER_PRICE = 1.5; // $ per shortfall unit per day

// Facilities that count toward the eco rating's green-share component.
export const GREEN_IDS = new Set(["solar", "vgarden", "waterrec", "wasteproc", "recycling"]);

export interface GreenReport {
  energyGen: number; // raw self-generation (solar, waste-to-energy)
  energySupply: number; // self-generation + the free grid allowance
  energyLoad: number;
  energyShort: number; // units bought from the grid at a premium
  energyCost: number; // $/day
  waterCap: number; // mains + recyclers
  waterLoad: number;
  waterShort: number;
  waterCost: number; // $/day
  eco: number; // 0..100 rating
  greenCells: number;
  totalCells: number;
}

export function computeGreen(state: GameState): GreenReport {
  let energyGen = 0;
  let energyLoad = 0;
  let waterGen = WATER_MAINS;
  let waterLoad = 0;
  let greenCells = 0;
  let totalCells = 0;
  let gardens = 0;

  for (const key of Object.keys(state.floors)) {
    for (const id of state.floors[Number(key)].cells) {
      if (!id) continue;
      totalCells++;
      const d = def(id);
      energyGen += d.energyGen ?? 0;
      energyLoad += d.energyUse ?? 0;
      waterGen += d.waterGen ?? 0;
      waterLoad += d.waterUse ?? 0;
      if (GREEN_IDS.has(id)) greenCells++;
      if (id === "vgarden") gardens++;
    }
  }

  // Population draws water: homes, workplaces, hotels and shoppers.
  const p = state.people;
  waterLoad += p.residents * 0.05 + p.workers * 0.04 + p.guests * 0.1 + p.visitors * 0.02;

  // M5: winter heating and summer cooling push the facility load up.
  // M14: weather stacks on top (heatwaves and cold snaps run the HVAC).
  energyLoad *= energySeasonMult(seasonOf(state).name) * weatherEnergyMult(state);

  const energyShort = Math.max(0, energyLoad - GRID_ALLOWANCE - energyGen);
  const waterShort = Math.max(0, waterLoad - waterGen);
  const energyCost = energyShort * ENERGY_PRICE;
  const waterCost = waterShort * WATER_PRICE;

  // Eco rating: green share of the build, energy/water self-sufficiency and
  // garden coverage. Each component 0..1, weighted, scaled to 0..100.
  // Self-sufficiency only counts when there is a load to cover — an empty
  // tower earns nothing by supplying nobody.
  const greenShare = totalCells > 0 ? Math.min(1, (greenCells / totalCells) * 8) : 0;
  const energySelf = energyLoad > 0 ? Math.min(1, (GRID_ALLOWANCE + energyGen) / energyLoad) : 0;
  const waterSelf = waterLoad > 0 ? Math.min(1, waterGen / waterLoad) : 0;
  const gardenCoverage = Math.min(1, gardens / Math.max(2, (p.residents + p.workers) / 60));
  const eco = Math.round(
    100 * (0.35 * greenShare + 0.25 * energySelf + 0.2 * waterSelf + 0.2 * gardenCoverage),
  );

  return {
    energyGen,
    energySupply: GRID_ALLOWANCE + energyGen,
    energyLoad,
    energyShort,
    energyCost,
    waterCap: waterGen,
    waterLoad,
    waterShort,
    waterCost,
    eco,
    greenCells,
    totalCells,
  };
}

// Eco-rating tiers, shown in the sidebar panel.
export function ecoTier(eco: number): string {
  if (eco >= 70) return "Pioneering";
  if (eco >= 50) return "Green";
  if (eco >= 30) return "Certified";
  return "Grey";
}