import type { ElevatorUnit, GameState, RoomRec } from "./types";

// M7 construction undo. Simulation time cannot be rewound, so undo only
// covers build actions: a snapshot of the build-related slice of GameState
// (floors, elevator units, cash, stars, built types) taken before each
// placement/removal op. Restore swaps the slice back; everything else
// (day, people, history) keeps running forward.

export interface BuildSnapshot {
  cash: number;
  stars: number;
  builtTypes: string[];
  beaconBuilt: boolean;
  nextUnitId: number;
  floors: [number, (string | null)[]][];
  units: ElevatorUnit[];
  rooms: RoomRec[]; // M15: the room registry goes with the floors
  nextRoomId: number;
}

export function takeBuildSnapshot(s: GameState): BuildSnapshot {
  return {
    cash: s.cash,
    stars: s.stars,
    builtTypes: [...s.builtTypes],
    beaconBuilt: s.beaconBuilt,
    nextUnitId: s.nextUnitId,
    floors: Object.keys(s.floors)
      .map(Number)
      .sort((a, b) => a - b)
      .map((f) => [f, [...s.floors[f]!.cells]] as [number, (string | null)[]]),
    units: structuredClone(s.units),
    rooms: structuredClone(s.rooms ?? []),
    nextRoomId: s.nextRoomId ?? 1,
  };
}

export function restoreBuildSnapshot(s: GameState, snap: BuildSnapshot): void {
  s.cash = snap.cash;
  s.stars = snap.stars;
  s.builtTypes = [...snap.builtTypes];
  s.beaconBuilt = snap.beaconBuilt;
  s.nextUnitId = snap.nextUnitId;
  s.floors = {};
  for (const [floor, cells] of snap.floors) {
    s.floors[floor] = { cells: [...cells] };
  }
  s.units = structuredClone(snap.units);
  s.rooms = structuredClone(snap.rooms);
  s.nextRoomId = snap.nextRoomId;
}

// Bounded LIFO of build snapshots (newest last).
export class UndoStack {
  private stack: BuildSnapshot[] = [];
  readonly limit: number;

  constructor(limit = 25) {
    this.limit = limit;
  }

  push(s: GameState): void {
    this.stack.push(takeBuildSnapshot(s));
    if (this.stack.length > this.limit) this.stack.shift();
  }

  pop(): BuildSnapshot | undefined {
    return this.stack.pop();
  }

  get size(): number {
    return this.stack.length;
  }

  clear(): void {
    this.stack = [];
  }
}