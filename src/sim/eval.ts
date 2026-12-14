import { def } from "./defs";
import { extraDef, extrasAt } from "./extras";
import { marketAt, rentTierOf, type RentKind } from "./finance";
import { roomList } from "./rooms";
import { computeDemand, type DemandReport } from "./tenants";
import { dayOf, type GameState, type RoomRec } from "./types";

// M19 evaluation overlay: a per-room tenant-satisfaction score. The M12 lease
// satisfaction is one tower-wide number; this splits the same ingredients back
// out per room, swapping the tower-wide inputs for floor-local ones (service
// coverage and elevator wait on the room's own floor) and adding the things a
// room owns: its rent tier vs the market, amenities on its floor, installed
// extras and the view from its height. Pure derivation over GameState — the
// overlay, the inspector and tests read it, nothing writes it.

export interface EvalPart {
  label: string;
  value: number; // signed contribution, rounded to 0.1
}

export interface RoomEval {
  score: number; // 0..100
  parts: EvalPart[];
}

export const EVAL_BASE = 52; // same starting point as leaseSatOf

// Rooms that house tenants: residents, workers or hotel guests.
export function isTenantRoom(kind: string): boolean {
  return kind === "condo" || kind === "office" || kind === "hotel";
}

// The two room types whose occupants pay rent (and so feel the rent tier).
const RENT_KIND: Record<string, RentKind | undefined> = {
  condo: "condo",
  office: "office",
};

export function roomEval(
  state: GameState,
  room: RoomRec,
  report: DemandReport = computeDemand(state),
): RoomEval {
  const parts: EvalPart[] = [];
  const add = (label: string, value: number): void => {
    const v = Math.round(value * 10) / 10;
    if (v !== 0) parts.push({ label, value: v });
  };

  // Floor-local service coverage (same 18 points as the tower-wide term).
  add("Services on this floor", 18 * (report.coverageByFloor[room.floor] ?? 1));
  // Needs are tower-wide: supply pools are shared across floors.
  add("Tenant needs met", 14 * report.demandMet);
  // Floor-local elevator wait, against the same 30-tick ceiling as the stress term.
  const wait = state.waitByFloor[room.floor] ?? state.avgWaitEwma;
  add("Elevator wait here", 10 * (1 - Math.min(1, wait / 30)));
  // Stress is tower-wide, like the lease metric.
  add("Tower stress", -0.25 * state.people.stress);

  const rent = RENT_KIND[room.kind];
  if (rent) {
    const m = marketAt(state.seed, dayOf(state));
    const tierSens = m.state === "cooling" ? 1.5 : m.state === "steady" ? 1 : 0.4;
    const tier = rentTierOf(state, rent);
    const tierFit = tier === "discount" ? 6 : tier === "premium" ? -8 : 0;
    add("Rent level vs market", tierFit * tierSens);
    add("Market", m.sat);
  }

  // Amenities: demand rooms on the same floor keep tenants inside the tower.
  let amen = 0;
  for (const r of roomList(state))
    if (r.floor === room.floor && def(r.kind).demand) amen++;
  add("Amenities on this floor", 6 * Math.min(1, amen / 3));

  // Extras installed on any cell of the room's span calm it directly.
  let cut = 0;
  for (let c = room.col; c < room.col + room.w; c++)
    for (const id of extrasAt(state, room.floor, c))
      cut += extraDef(id)?.stressCut ?? 0;
  add("Room extras", Math.min(4, 2 * cut));

  // View: higher floors look over the city; basements get nothing.
  add("View", 3 * Math.max(0, Math.min(1, room.floor / 20)));

  const score = Math.max(
    0,
    Math.min(100, Math.round(EVAL_BASE + parts.reduce((s, p) => s + p.value, 0))),
  );
  return { score, parts };
}
