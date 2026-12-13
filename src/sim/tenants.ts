import { def } from "./defs";
import { difficultyDef } from "./difficulty";
import { computeGreen } from "./green";
import { hasEffect } from "./effects";
import { capMultAt, extraEffects } from "./extras";
import { leaseSatOf, rentPullMult } from "./finance";
import { footfallMult, seasonOf } from "./seasons";
import { incidentStressTerm } from "./incidents";
import { weatherFootfallMult, weatherStressTerm } from "./weather";
import { dayOf, type GameState } from "./types";

export { dayOf }; // M12: dayOf moved to types.ts; re-exported for callers.

// Aggregate tenant model (M1): no individual agents yet — population is
// tracked tower-wide and allocated across floors by capacity. This keeps the
// sim fast and deterministic; visible agents (M7) will render on top of it.

export interface Allocation {
  floorRes: Record<number, number>; // residents per floor
  floorWork: Record<number, number>; // office workers per floor
  popByFloor: Record<number, number>; // residents + workers
  resCap: number;
  workCap: number;
  guestCap: number;
  facilityFloors: { floor: number; cap: number }[]; // food/shopping/recreation floors
}

export function computeAllocation(state: GameState): Allocation {
  const floorRes: Record<number, number> = {};
  const floorWork: Record<number, number> = {};
  const facilityFloors: { floor: number; cap: number }[] = [];
  let resCap = 0;
  let workCap = 0;
  let guestCap = 0;

  for (const key of Object.keys(state.floors)) {
    const n = Number(key);
    const floor = state.floors[n];
    let rc = 0;
    let wc = 0;
    let fc = 0;
    for (const id of floor.cells) {
      if (!id) continue;
      const d = def(id);
      if (d.capResidents) {
        rc += d.capResidents;
        resCap += d.capResidents;
      }
      if (d.capWorkers) {
        wc += d.capWorkers;
        workCap += d.capWorkers;
      }
      if (d.capGuests) guestCap += d.capGuests;
      if (d.demandCap && (d.demand === "food" || d.demand === "shopping" || d.demand === "recreation")) {
        fc += d.demandCap;
      }
    }
    if (rc > 0) floorRes[n] = rc;
    if (wc > 0) floorWork[n] = wc;
    if (fc > 0) facilityFloors.push({ floor: n, cap: fc });
  }

  // Allocate the actual population across floors proportionally to capacity.
  const popByFloor: Record<number, number> = {};
  for (const key of new Set([...Object.keys(floorRes), ...Object.keys(floorWork)])) {
    const n = Number(key);
    const r = resCap > 0 ? Math.round((state.people.residents * (floorRes[n] ?? 0)) / resCap) : 0;
    const w = workCap > 0 ? Math.round((state.people.workers * (floorWork[n] ?? 0)) / workCap) : 0;
    floorRes[n] = r;
    floorWork[n] = w;
    if (r + w > 0) popByFloor[n] = r + w;
  }

  return { floorRes, floorWork, popByFloor, resCap, workCap, guestCap, facilityFloors };
}

// Per-capita daily demand by category.
export const DEMAND_PER_PERSON: Record<string, number> = {
  food: 0.9,
  shopping: 0.6,
  recreation: 0.35,
  health: 0.12,
  clean: 0.5,
  waste: 0.3,
  parking: 0.25,
};
const DEMAND_WEIGHTS: Record<string, number> = {
  food: 0.3,
  shopping: 0.25,
  recreation: 0.15,
  health: 0.1,
  clean: 0.075,
  waste: 0.075,
  parking: 0.05,
};

export interface DemandReport {
  demandMet: number;
  serviceMet: number;
  byKind: Record<string, { demand: number; supply: number; met: number }>;
  // M11: per-floor relief coverage 0..1 (floors without people omitted).
  coverageByFloor: Record<number, number>;
}

export function computeDemand(state: GameState): DemandReport {
  const base = state.people.residents + state.people.workers;
  const byKind: DemandReport["byKind"] = {};
  let weightedMet = 0;
  let weightSum = 0;

  // Supply per category, with escalator boosts to food/shopping on the floor
  // and the floors directly above/below.
  const supply: Record<string, number> = {};
  const escalatorsByFloor: Record<number, number> = {};
  for (const key of Object.keys(state.floors)) {
    const n = Number(key);
    for (const id of state.floors[n].cells) {
      if (id === "escalator") escalatorsByFloor[n] = (escalatorsByFloor[n] ?? 0) + 1;
    }
  }
  for (const key of Object.keys(state.floors)) {
    const n = Number(key);
    const boost =
      1 +
      0.25 *
        ((escalatorsByFloor[n] ?? 0) +
          (escalatorsByFloor[n - 1] ?? 0) +
          (escalatorsByFloor[n + 1] ?? 0));
    for (let col = 0; col < state.floors[n].cells.length; col++) {
      const id = state.floors[n].cells[col];
      if (!id) continue;
      const d = def(id);
      if (!d.demand || !d.demandCap) continue;
      // M11: per-room extras (coffee machines, customer restrooms) raise caps.
      const cap = d.demandCap * capMultAt(state, n, col);
      supply[d.demand] = (supply[d.demand] ?? 0) + cap * (d.demand === "food" || d.demand === "shopping" ? boost : 1);
    }
  }

  const demandMult = difficultyDef(state).demandMult;
  for (const kind of Object.keys(DEMAND_PER_PERSON)) {
    const per = DEMAND_PER_PERSON[kind];
    const demand =
      (kind === "health" || kind === "clean" || kind === "waste" || kind === "parking"
        ? base * per + state.people.visitors * per * 0.3
        : base * per) * demandMult;
    const sup = supply[kind] ?? 0;
    const met = demand <= 0 ? 1 : Math.min(1, sup / demand);
    byKind[kind] = { demand, supply: sup, met };
    weightedMet += met * (DEMAND_WEIGHTS[kind] ?? 0);
    weightSum += DEMAND_WEIGHTS[kind] ?? 0;
  }

  // M11 relief coverage is spatial: service rooms with a radius cover the
  // floors near them; radius-less ones (medical, gardens, …) cover everything.
  // Each floor's need follows its share of the population, and serviceMet is
  // the population-weighted coverage.
  const alloc = computeAllocation(state);
  const totalPop = Object.values(alloc.popByFloor).reduce((s, p) => s + p, 0);
  let globalRelief = 0;
  const localByFloor: { floor: number; relief: number; radius: number }[] = [];
  for (const key of Object.keys(state.floors)) {
    const n = Number(key);
    for (const id of state.floors[n].cells) {
      if (!id) continue;
      const d = def(id);
      if (!d.relief) continue;
      if (d.radius) localByFloor.push({ floor: n, relief: d.relief, radius: d.radius });
      else globalRelief += d.relief;
    }
  }
  const reliefNeed = state.people.residents * 0.4 + state.people.guests * 0.25 + state.people.visitors * 0.08;
  const coverageByFloor: DemandReport["coverageByFloor"] = {};
  let serviceMet = 1;
  if (totalPop > 0 && reliefNeed > 0) {
    let covered = 0;
    for (const key of Object.keys(alloc.popByFloor)) {
      const n = Number(key);
      const share = (alloc.popByFloor[n] ?? 0) / totalPop;
      const needF = reliefNeed * share;
      let supplyF = globalRelief;
      for (const st of localByFloor) {
        if (Math.abs(st.floor - n) <= st.radius) supplyF += st.relief;
      }
      const cov = needF <= 0 ? 1 : Math.min(1, supplyF / needF);
      coverageByFloor[n] = cov;
      covered += share * cov;
    }
    serviceMet = covered;
  } else {
    for (const key of Object.keys(alloc.popByFloor)) coverageByFloor[Number(key)] = 1;
  }

  return { demandMet: weightSum > 0 ? weightedMet / weightSum : 1, serviceMet, byKind, coverageByFloor };
}

// M4: running the tower short of energy or water keeps tenants on edge.
// Exported (pure) so tests can pin the term without a full simulation.
export function greenStressTerm(state: GameState): number {
  const g = computeGreen(state);
  const energyFrac = g.energyLoad > 0 ? Math.min(1, g.energyShort / g.energyLoad) : 0;
  const waterFrac = g.waterLoad > 0 ? Math.min(1, g.waterShort / g.waterLoad) : 0;
  return (
    100 *
    difficultyDef(state).stressMult *
    (0.01 * energyFrac + 0.03 * waterFrac)
  );
}

// Per-tick update: stress inertia, visitor and guest flows.
export function updateTenants(state: GameState): void {
  const report = computeDemand(state);
  state.demandMet = report.demandMet;
  state.serviceMet = report.serviceMet;

  const waitFrac = Math.min(1, state.avgWaitEwma / 30);
  const extras = extraEffects(state); // M11: room upgrades calm the tower
  const stressTarget =
    100 *
      difficultyDef(state).stressMult *
      (0.45 * (1 - report.demandMet) + 0.18 * (1 - report.serviceMet) + 0.3 * waitFrac) -
    extras.stressCut +
    greenStressTerm(state) +
    weatherStressTerm(state) +
    incidentStressTerm(state);
  state.people.stress += (stressTarget - state.people.stress) * 0.03;
  state.people.stress = Math.max(0, Math.min(100, state.people.stress));

  // Visitors are drawn by food/shopping/recreation supply and the tower's fame.
  const alloc = computeAllocation(state);
  const funCap = alloc.facilityFloors.reduce((s, f) => s + f.cap, 0);
  // M5: footfall follows the season (and the festival day); a viral moment
  // multiplies whatever the season allows. M11: lobby appeal (pianist) too.
  const visitorTarget = Math.min(
    funCap * 0.9,
    ((state.people.residents + state.people.workers) * 0.6 + 40 * state.stars) *
      footfallMult(seasonOf(state)) *
      weatherFootfallMult(state) *
      (hasEffect(state, "viral") ? 1.4 : 1) *
      extras.appealMult,
  );
  state.people.visitors += (visitorTarget - state.people.visitors) * 0.02;
  state.people.visitors = Math.max(0, state.people.visitors);

  // Hotel guests: a slice of the visitors, bounded by room capacity.
  state.people.guests = Math.min(alloc.guestCap, state.people.visitors * 0.35);
}

// Daily update: growth, move-outs. Called at each day rollover.
export function dayTenants(state: GameState): void {
  const alloc = computeAllocation(state);
  const stress = state.people.stress;
  // M12: lease satisfaction gates move-ins and, when it sags, nudges people
  // out on top of the stress rule; rent levels and the market scale growth.
  const leaseSat = leaseSatOf(state);
  const resPull = rentPullMult(state, "condo");
  const workPull = rentPullMult(state, "office");

  // Move-outs when stress is high.
  if (stress > 70) {
    const out = state.people.residents * 0.015 * ((stress - 70) / 30);
    state.people.residents = Math.max(0, state.people.residents - out);
    state.dayStats.movedOut += Math.round(out);
  }
  // M12: unhappy with their lease terms (bad rent fit, weak services, long
  // waits) — a slower trickle than the stress exodus.
  if (leaseSat < 38) {
    const out = state.people.residents * 0.012 * ((38 - leaseSat) / 38);
    state.people.residents = Math.max(0, state.people.residents - out);
    state.dayStats.movedOut += Math.round(out);
  }

  // Growth requires a lobby, calm tenants, decent demand coverage and a
  // lease people are happy with; rent level and market scale the pace.
  const hasLobby = (state.floors[0]?.cells.some((c) => c === "lobby") ?? false);
  if (hasLobby && stress < 55 && state.demandMet > 0.4 && leaseSat > 45 && state.people.residents < alloc.resCap) {
    const inc = Math.max(3, alloc.resCap * 0.025) * resPull;
    const added = Math.min(inc, alloc.resCap - state.people.residents);
    state.people.residents += added;
    state.dayStats.movedIn += Math.round(added);
    state.lifetime.movedIn += Math.round(added);
  }
  if (hasLobby && stress < 65 && state.people.workers < alloc.workCap) {
    const inc = Math.max(2, alloc.workCap * 0.03) * workPull;
    state.people.workers += Math.min(inc, alloc.workCap - state.people.workers);
  }
}