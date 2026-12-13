// M15: room footprints. A built room owns a w×h rectangle of cells; the
// anchor (bottom-left) cell is where the player clicked. FloorState.cells
// keeps holding the kind id in every covered cell so occupancy checks,
// rendering and hover keep working unchanged, but room-level properties
// (caps, income, demand, relief) are counted once per room from state.rooms.
//
// Legacy saves (and any state whose rooms registry is missing) are migrated
// by synthesizeRooms(): every occupied cell becomes its own 1×1 room, which
// reproduces the old one-facility-per-cell behaviour exactly.

import { def } from "./defs";
import { MAX_FLOOR, MIN_FLOOR, TOWER_WIDTH, type GameState, type RoomRec } from "./types";

export function footW(kind: string): number {
  return def(kind).w ?? 1;
}

export function footH(kind: string): number {
  return def(kind).h ?? 1;
}

export function roomList(state: GameState): RoomRec[] {
  if (!state.rooms) state.rooms = [];
  return state.rooms;
}

export function roomContains(r: RoomRec, floor: number, col: number): boolean {
  return (
    floor >= r.floor &&
    floor < r.floor + r.h &&
    col >= r.col &&
    col < r.col + r.w
  );
}

// The room covering a cell, if any.
export function roomAt(state: GameState, floor: number, col: number): RoomRec | null {
  for (const r of roomList(state)) {
    if (roomContains(r, floor, col)) return r;
  }
  return null;
}

export function addRoom(state: GameState, kind: string, floor: number, col: number): RoomRec {
  const id = state.nextRoomId ?? 1;
  state.nextRoomId = id + 1;
  const r: RoomRec = { id, kind, floor, col, w: footW(kind), h: footH(kind) };
  roomList(state).push(r);
  return r;
}

export function removeRoom(state: GameState, id: number): void {
  const list = roomList(state);
  const i = list.findIndex((r) => r.id === id);
  if (i >= 0) list.splice(i, 1);
}

// Every {floor, col} a room covers, anchor row first.
export function roomCells(r: RoomRec): { floor: number; col: number }[] {
  const out: { floor: number; col: number }[] = [];
  for (let dy = 0; dy < r.h; dy++) {
    for (let dx = 0; dx < r.w; dx++) out.push({ floor: r.floor + dy, col: r.col + dx });
  }
  return out;
}

// True when the w×h rectangle anchored at (floor, col) is inside the tower,
// every covered cell is empty, and no elevator shaft crosses it.
export function footprintFree(state: GameState, kind: string, floor: number, col: number): boolean {
  const w = footW(kind);
  const h = footH(kind);
  if (col < 0 || col + w > TOWER_WIDTH) return false;
  if (floor < MIN_FLOOR || floor + h - 1 > MAX_FLOOR) return false;
  for (let dy = 0; dy < h; dy++) {
    const f = state.floors[floor + dy];
    for (let dx = 0; dx < w; dx++) {
      const c = col + dx;
      if (f && f.cells[c] !== null) return false;
    }
  }
  return true;
}

// Scale factor for def totals on a room: 1 for normally built rooms (their
// footprint matches the def), < 1 for legacy 1×1 rooms of wide facilities so
// old saves keep their exact per-cell capacities after migration.
export function roomScale(r: RoomRec): number {
  const base = footW(r.kind) * footH(r.kind);
  return (r.w * r.h) / base;
}

// Migrate a state without (or with an incomplete) room registry: every
// occupied cell that no room covers becomes its own 1×1 room, reproducing
// the old one-facility-per-cell behaviour exactly. Idempotent.
export function synthesizeRooms(state: GameState): void {
  for (const key of Object.keys(state.floors)) {
    const n = Number(key);
    const cells = state.floors[n].cells;
    for (let col = 0; col < TOWER_WIDTH; col++) {
      const id = cells[col];
      if (id && !roomAt(state, n, col)) addRoom(state, id, n, col);
    }
  }
}