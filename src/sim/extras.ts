import { def } from "./defs";
import type { OpResult } from "./tower";
import { TOWER_WIDTH, type GameState } from "./types";

// M11 per-room extras: one-off purchases shown in the room inspector. Each
// extra is data — an id, a price, a star gate, the facility ids it fits, and
// one or two small deterministic effects the sim reads back every tick:
//   stressCut  — points shaved off the tower stress target (capped in total)
//   capMult    — multiplies that cell's demandCap (footfall amenities)
//   appeal     — multiplies visitor draw (lobby pianist)
// Effects aggregate tower-wide; nothing here mutates state except buyExtra,
// so saves stay plain JSON (extras live on FloorState.extras, optional).

export interface ExtraDef {
  id: string;
  name: string;
  desc: string;
  cost: number;
  unlockStars: number;
  rooms: string[]; // facility ids this fits; "*" = any tenant/service room
  stressCut?: number;
  capMult?: number;
  appeal?: number;
}

export const EXTRAS: readonly ExtraDef[] = [
  {
    id: "plants",
    name: "Plants & Daylight",
    desc: "Greenery and better light keep the room calmer.",
    cost: 500,
    unlockStars: 0,
    rooms: ["office", "condo", "hotel"],
    stressCut: 0.4,
  },
  {
    id: "blinds",
    name: "Blackout Blinds",
    desc: "Cooler at noon, darker at night. Sleep better.",
    cost: 450,
    unlockStars: 1,
    rooms: ["condo", "hotel"],
    stressCut: 0.4,
  },
  {
    id: "walls",
    name: "Quiet Walls",
    desc: "Soundproofing hushes the floor above.",
    cost: 800,
    unlockStars: 1,
    rooms: ["office", "condo"],
    stressCut: 0.5,
  },
  {
    id: "coffee",
    name: "Coffee Machine",
    desc: "The queue out the door starts with the smell.",
    cost: 900,
    unlockStars: 1,
    rooms: ["fastfood", "restaurant", "cinema", "shop", "cafe"],
    capMult: 1.15,
  },
  {
    id: "restroom",
    name: "Customer Restroom",
    desc: "Visitors stay longer when the loo is nearby.",
    cost: 700,
    unlockStars: 1,
    rooms: ["cinema", "restaurant", "shop", "deptstore"],
    capMult: 1.2,
  },
  {
    id: "pianist",
    name: "Lobby Pianist",
    desc: "Word travels: this lobby has a soundtrack.",
    cost: 1600,
    unlockStars: 2,
    rooms: ["lobby"],
    stressCut: 0.5,
    appeal: 1.06,
  },
  {
    id: "gym",
    name: "Gym Corner",
    desc: "Treadmills between the mailboxes.",
    cost: 2500,
    unlockStars: 3,
    rooms: ["condo", "hotel", "office"],
    stressCut: 0.8,
  },
];

const byId = new Map(EXTRAS.map((e) => [e.id, e]));

export function extraDef(id: string): ExtraDef | undefined {
  return byId.get(id);
}

function fits(extra: ExtraDef, facilityId: string): boolean {
  return extra.rooms.includes("*") || extra.rooms.includes(facilityId);
}

export function extrasFor(facilityId: string): ExtraDef[] {
  return EXTRAS.filter((e) => fits(e, facilityId));
}

export function extrasAt(state: GameState, floor: number, col: number): string[] {
  return state.floors[floor]?.extras?.[col] ?? [];
}

export function buyExtra(state: GameState, floor: number, col: number, extraId: string): OpResult {
  const f = state.floors[floor];
  const facilityId = f?.cells[col];
  if (!f || !facilityId) return { ok: false, msg: "No room here" };
  const extra = extraDef(extraId);
  if (!extra) return { ok: false, msg: "Unknown extra" };
  if (!fits(extra, facilityId)) return { ok: false, msg: `${extra.name} doesn't fit a ${def(facilityId).name}` };
  if (extrasAt(state, floor, col).includes(extraId)) return { ok: false, msg: "Already installed" };
  if (extra.unlockStars > state.stars) return { ok: false, msg: `${extra.name} unlocks at ${extra.unlockStars}★` };
  if (state.cash < extra.cost) return { ok: false, msg: "Not enough cash" };
  state.cash -= extra.cost;
  if (!f.extras) f.extras = {};
  (f.extras[col] ??= []).push(extraId);
  return { ok: true, msg: `${extra.name} installed (−$${extra.cost.toLocaleString()})` };
}

export interface ExtraEffects {
  stressCut: number; // capped total, points off the stress target
  appealMult: number; // visitor draw multiplier
}

const STRESS_CAP = 6;

// Aggregate every installed extra. capMult is applied per cell where the
// demand is computed (see tenants.ts), so only tower-wide effects live here.
export function extraEffects(state: GameState): ExtraEffects {
  let cut = 0;
  let appeal = 1;
  for (const key of Object.keys(state.floors)) {
    const n = Number(key);
    const ex = state.floors[n].extras;
    if (!ex) continue;
    for (let col = 0; col < TOWER_WIDTH; col++) {
      const ids = ex[col];
      if (!ids) continue;
      const facilityId = state.floors[n].cells[col];
      if (!facilityId) continue; // demolished under an extra: inert
      for (const id of ids) {
        const e = extraDef(id);
        if (!e) continue;
        cut += e.stressCut ?? 0;
        if (e.appeal) appeal *= e.appeal;
      }
    }
  }
  return { stressCut: Math.min(STRESS_CAP, cut), appealMult: Math.min(1.3, appeal) };
}

// Per-cell demandCap multiplier from installed extras (1 when none apply).
export function capMultAt(state: GameState, floor: number, col: number): number {
  const ids = state.floors[floor]?.extras?.[col];
  if (!ids) return 1;
  let m = 1;
  for (const id of ids) {
    const e = extraDef(id);
    if (e?.capMult) m *= e.capMult;
  }
  return m;
}