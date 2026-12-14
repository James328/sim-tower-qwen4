import { computeDemand } from "./tenants";
import { type DemandKind, type GameState } from "./types";

// Tenant complaints (M2): the original SimTower's biggest criticism was never
// telling you *why* tenants were unhappy. These are pure derivations from the
// same numbers the sim uses (demand report, wait EWMA, stress, cash), each
// paired with an actionable hint. Nothing is stored in GameState.

export interface Complaint {
  id: string; // stable key, so the UI only rebuilds when the set changes
  severity: "bad" | "warn" | "info";
  text: string;
  hint: string;
}

const KIND_LABELS: Record<DemandKind, string> = {
  food: "Food",
  shopping: "Shopping",
  recreation: "Recreation",
  health: "Healthcare",
  clean: "Cleaning",
  waste: "Waste handling",
  parking: "Parking",
};

const KIND_HINTS: Record<DemandKind, string> = {
  food: "Build Cafés, Fast Food or Restaurants — Escalators next to them boost food and shopping capacity.",
  shopping: "Add Shop cells, or a Department Store once you hit 4★ — ideally on the same floors as food.",
  recreation: "An Arcade or Cinema gives tenants somewhere to unwind; a Fitness Club pays off at 3★.",
  health: "Tenants need a Medical Center.",
  clean: "Add Cleaning Closets — basements work well for services.",
  waste: "Add a Recycling Center underground.",
  parking: "Build a Parking garage — basements are ideal.",
};

function waitText(ticks: number): string {
  const mins = Math.round(ticks * 30);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function computeComplaints(state: GameState): Complaint[] {
  const out: Complaint[] = [];
  const report = computeDemand(state);
  const pop = state.people.residents + state.people.workers;

  // 1. No lobby: the most fundamental complaint of all.
  const hasLobby = state.floors[0]?.cells.includes("lobby") ?? false;
  const builtAnything = Object.keys(state.floors).some((k) =>
    state.floors[Number(k)].cells.some((c) => c !== null),
  );
  if (!hasLobby && builtAnything) {
    out.push({
      id: "no-lobby",
      severity: "bad",
      text: "There is no lobby — nobody can move into the tower.",
      hint: "Build a Lobby on the ground floor.",
    });
  }

  // 2. Unmet demand categories (worst three only, to keep the list readable).
  const lags = (Object.keys(report.byKind) as DemandKind[])
    .map((kind) => ({ kind, ...report.byKind[kind] }))
    .filter((r) => r.demand > 0 && r.met < 0.6)
    .sort((a, b) => a.met - b.met)
    .slice(0, 3);
  for (const r of lags) {
    out.push({
      id: `demand-${r.kind}`,
      severity: r.met < 0.35 ? "bad" : "warn",
      text: `${KIND_LABELS[r.kind]} demand is only ${Math.round(r.met * 100)}% met (${Math.round(r.supply)}/${Math.round(r.demand)} per day).`,
      hint: KIND_HINTS[r.kind],
    });
  }

  // 3. Long elevator waits on specific floors (top two offenders).
  const worst = Object.entries(state.waitByFloor)
    .map(([f, w]) => ({ floor: Number(f), wait: w }))
    .filter((x) => x.wait > 15)
    .sort((a, b) => b.wait - a.wait)
    .slice(0, 2);
  for (const w of worst) {
    out.push({
      id: `wait-${w.floor}`,
      severity: w.wait > 25 ? "bad" : "warn",
      text: `Floor ${w.floor} waits are long — ${waitText(w.wait)} on average.`,
      hint: "Add cars to its shaft, raise a second shaft nearby, or trim served floors with custom stops.",
    });
  }

  // 4. Tower-wide stress.
  if (state.people.stress > 55 && pop > 0) {
    out.push({
      id: "stress",
      severity: state.people.stress > 70 ? "bad" : "warn",
      text: `Tenant stress is high (${Math.round(state.people.stress)}%). Unhappy tenants move out.`,
      hint: "Fix the worst complaints above — stress falls when waits drop and needs are met.",
    });
  }

  // 5. Thin service coverage.
  if (report.serviceMet < 0.6 && pop > 20) {
    out.push({
      id: "services",
      severity: "warn",
      text: `Cleaning and security coverage is thin (${Math.round(report.serviceMet * 100)}%).`,
      hint: "Add Cleaning Closets and Security Offices.",
    });
  }

  // 6. Money trouble.
  if (state.cash < 0) {
    out.push({
      id: "cash",
      severity: "bad",
      text: `The tower is in the red — ${30 - state.bankruptDays} days before the bank steps in.`,
      hint: "Demolish unused facilities, or grow ticket revenue with popular food and shops.",
    });
  }

  const rank = { bad: 0, warn: 1, info: 2 } as const;
  out.sort((a, b) => rank[a.severity] - rank[b.severity]);
  return out;
}
