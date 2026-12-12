import { def } from "./defs";
import { BUST_UPKEEP_MULT, hasEffect } from "./effects";
import { difficultyDef } from "./difficulty";
import { computeGreen } from "./green";
import { DEMAND_PER_PERSON } from "./tenants";
import { type GameState } from "./types";

// Daily money: rent, office income, hotel, tickets, upkeep. Called at each
// day rollover; reflects the state as it stood during the day just ended.

export function applyDay(state: GameState): void {
  const s = state.dayStats;
  s.rent = 0;
  s.office = 0;
  s.hotel = 0;
  s.tickets = 0;
  s.upkeep = 0;
  s.elevatorUpkeep = 0;
  s.movedIn = 0; // dayTenants() fills these for the day that just rolled over
  s.movedOut = 0;

  // Rent & office income: per-capita rates come from the facility defs.
  s.rent = state.people.residents * (def("condo").rent ?? 0);
  s.office = state.people.workers * (def("office").workerIncome ?? 0);
  s.hotel = state.people.guests * (def("hotel").guestRate ?? 0);

  // Ticket revenue: each demand category serves min(demand, supply); revenue
  // uses the capacity-weighted average ticket of that category's facilities.
  let tickets = 0;
  let servedTotal = 0;
  const base = state.people.residents + state.people.workers;
  const supplyByKind: Record<string, { cap: number; ticketWeighted: number }> = {};
  for (const key of Object.keys(state.floors)) {
    for (const id of state.floors[Number(key)].cells) {
      if (!id) continue;
      const d = def(id);
      if (!d.demand || !d.demandCap || !d.ticket) continue;
      const slot = (supplyByKind[d.demand] ??= { cap: 0, ticketWeighted: 0 });
      slot.cap += d.demandCap;
      slot.ticketWeighted += d.ticket * d.demandCap;
    }
  }
  const demandMult = difficultyDef(state).demandMult;
  for (const kind of Object.keys(supplyByKind)) {
    const sup = supplyByKind[kind];
    const demand = base * (DEMAND_PER_PERSON[kind] ?? 0) * demandMult;
    const served = Math.min(demand, sup.cap);
    const avgTicket = sup.cap > 0 ? sup.ticketWeighted / sup.cap : 0;
    tickets += served * avgTicket;
    servedTotal += served;
  }
  s.tickets = tickets;

  // Upkeep: per cell, plus per elevator car.
  let upkeep = 0;
  for (const key of Object.keys(state.floors)) {
    for (const id of state.floors[Number(key)].cells) {
      if (!id) continue;
      upkeep += def(id).upkeep;
    }
  }
  let elevUpkeep = 0;
  for (const u of state.units) {
    const d = def(u.kind === "standard" ? "elevator" : "express");
    elevUpkeep += u.carCount * (d.carUpkeep ?? 0);
  }
  upkeep += elevUpkeep;
  // M5: a market bust inflates every maintenance bill.
  if (hasEffect(state, "bust")) upkeep = Math.round(upkeep * BUST_UPKEEP_MULT);
  s.upkeep = upkeep;
  s.elevatorUpkeep = elevUpkeep;

  // M4: grid/water premium for any shortfall beyond the free allowance.
  const green = computeGreen(state);
  s.green = green.energyCost + green.waterCost;

  const income = s.rent + s.office + s.hotel + tickets;
  state.cash += income - upkeep - (s.green ?? 0);
  state.lifetime.earned += income;
  state.lifetime.served += servedTotal;

  // Bankruptcy watch: 30 consecutive days in the red ends the run.
  if (state.cash < 0) {
    state.bankruptDays++;
    if (state.bankruptDays >= 30) {
      state.flags.over = true;
      state.notices.push({
        kind: "over",
        text: "The bank called in your debts. The tower is lost.",
      });
    }
  } else {
    state.bankruptDays = 0;
  }
}