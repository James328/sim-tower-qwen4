import { FACILITIES } from "./defs";
import { fnv4 } from "./daily";
import { synthesizeRooms } from "./rooms";
import { placeElevator, setCars } from "./tower";
import { TOWER_WIDTH, type GameState } from "./types";

// M6 blueprints: compact, tamper-evident codes capturing a tower layout
// (rooms + elevator shafts + starting money/stars) so designs can be shared
// or remixed as a starting point. No backend: codes travel in a URL fragment
// (#b=...) or a copy-pasted string; the FNV checksum catches typos and casual
// edits - an honor system, like the daily share codes.
//
// Cell chars: one per column, in FACILITIES roster order; "." = empty.
// Code form: SB1.<base64url(payload)>.<fnv4>.

const CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
if (FACILITIES.length > CHARS.length)
  throw new Error("roster overflows blueprint chars");
const ID_TO_CHAR = new Map<string, string>(
  FACILITIES.map((f, i) => [f.id, CHARS[i]!]),
);
const CHAR_TO_ID = new Map<string, string>(
  FACILITIES.map((f, i) => [CHARS[i]!, f.id]),
);

export interface Blueprint {
  v: 1;
  name: string;
  stars: number;
  cash: number;
  // floor number -> cell chars (one per column)
  floors: [number, string][];
  // col, bottom, top, kind, cars
  units: [number, number, number, "standard" | "express", number][];
}

export type ParsedBlueprint =
  | { ok: true; bp: Blueprint }
  | { ok: false; msg: string };

function b64urlEncode(s: string): string {
  return btoa(unescape(encodeURIComponent(s)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

function b64urlDecode(s: string): string {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  return decodeURIComponent(
    escape(atob(s.replaceAll("-", "+").replaceAll("_", "/") + pad)),
  );
}

// ---- capture & encode ----

export function captureBlueprint(state: GameState, name: string): Blueprint {
  const floors: [number, string][] = [];
  const keys = Object.keys(state.floors)
    .map(Number)
    .sort((a, b) => a - b);
  for (const floor of keys) {
    let row = "";
    const cells = state.floors[floor]!.cells;
    for (let col = 0; col < TOWER_WIDTH; col++) {
      const cell = cells[col] ?? null;
      row += cell === null ? "." : (ID_TO_CHAR.get(cell) ?? ".");
    }
    floors.push([floor, row]);
  }
  const units: Blueprint["units"] = state.units.map((u) => [
    u.col,
    u.bottom,
    u.top,
    u.kind,
    u.carCount,
  ]);
  return {
    v: 1,
    name,
    stars: state.stars,
    cash: state.cash,
    floors,
    units,
  };
}

export function encodeBlueprint(bp: Blueprint): string {
  const body = b64urlEncode(JSON.stringify(bp));
  return `SB1.${body}.${fnv4(body)}`;
}

// ---- parse & validate ----

export function parseBlueprint(code: string): ParsedBlueprint {
  const m = /^SB1\.([0-9A-Za-z_-]+)\.([0-9a-z]{1,7})$/.exec(code.trim());
  if (!m) return { ok: false, msg: "Not a blueprint code (expected SB1....)." };
  if (fnv4(m[1]!) !== m[2])
    return { ok: false, msg: "Blueprint checksum mismatch - code was edited." };
  let payload: string;
  try {
    payload = b64urlDecode(m[1]!);
  } catch {
    return { ok: false, msg: "Blueprint code is corrupted." };
  }
  let bp: Blueprint;
  try {
    bp = JSON.parse(payload) as Blueprint;
  } catch {
    return { ok: false, msg: "Blueprint payload is not valid JSON." };
  }
  return validateBlueprint(bp);
}

function validateBlueprint(bp: Blueprint): ParsedBlueprint {
  const bad = (msg: string): ParsedBlueprint => ({ ok: false, msg });
  if (bp.v !== 1 || !Array.isArray(bp.floors) || !Array.isArray(bp.units))
    return bad("Unsupported blueprint version.");
  if (typeof bp.name !== "string" || bp.name.length > 40)
    return bad("Blueprint name missing or too long.");
  if (!Number.isFinite(bp.stars) || bp.stars < 0 || bp.stars > 5)
    return bad("Blueprint stars out of range.");
  if (!Number.isFinite(bp.cash) || bp.cash < 0)
    return bad("Blueprint cash out of range.");
  for (const [floor, row] of bp.floors) {
    if (!Number.isInteger(floor) || floor < 0 || floor > 120)
      return bad("Floor number out of range.");
    if (typeof row !== "string" || row.length !== TOWER_WIDTH)
      return bad(`Floor ${floor} row must be ${TOWER_WIDTH} columns.`);
    for (const c of row) {
      if (c !== "." && !CHAR_TO_ID.has(c))
        return bad("Unknown room character on floor " + floor);
    }
  }
  for (const u of bp.units) {
    const [col, bottom, top, kind, cars] = u;
    if (!Number.isInteger(col) || col < 0 || col >= TOWER_WIDTH)
      return bad("Elevator column out of range.");
    if (!Number.isInteger(bottom) || !Number.isInteger(top) || bottom > top)
      return bad("Elevator span invalid.");
    if (kind !== "standard" && kind !== "express")
      return bad("Unknown elevator kind.");
    if (!Number.isInteger(cars) || cars < 1 || cars > 4)
      return bad("Car count out of range.");
  }
  return { ok: true, bp };
}

// ---- apply (remix) ----

// Load a blueprint into a freshly created state (newGame). Rooms are written
// directly - a blueprint is a design, not a purchase - while shafts go through
// placeElevator/setCars so unit wiring stays consistent. The blueprint's own
// cash and star level become the player's starting position.
export function applyBlueprint(
  state: GameState,
  bp: Blueprint,
): { ok: boolean; msg?: string } {
  for (const [floor, row] of bp.floors) {
    if (!state.floors[floor])
      state.floors[floor] = { cells: new Array(TOWER_WIDTH).fill(null) };
    const cells = state.floors[floor]!.cells;
    for (let col = 0; col < TOWER_WIDTH; col++) {
      const c = row[col]!;
      if (c === ".") continue;
      const id = CHAR_TO_ID.get(c)!;
      cells[col] = id;
      if (!state.builtTypes.includes(id)) state.builtTypes.push(id);
      if (id === "beacon") state.beaconBuilt = true;
    }
  }
  state.builtTypes.sort();
  // M15: blueprints are cell rows, so every written cell becomes its own
  // 1x1 room; roomScale() keeps wide facilities' capacities proportional.
  synthesizeRooms(state);
  state.stars = Math.max(state.stars, bp.stars);
  const keep = state.cash;
  state.cash = 10_000_000; // shafts are part of the design, not a purchase
  for (const [col, bottom, top, kind, cars] of bp.units) {
    const r = placeElevator(state, col, bottom, top, kind);
    if (!r.ok) {
      state.cash = keep;
      return { ok: false, msg: r.msg ?? "Elevator placement failed" };
    }
    const u = state.units[state.units.length - 1]!;
    if (cars > 1) {
      const rc = setCars(state, u.id, cars);
      if (!rc.ok) {
        state.cash = keep;
        return { ok: false, msg: rc.msg ?? "Car setup failed" };
      }
    }
  }
  state.cash = bp.cash;
  return { ok: true, msg: `Loaded "${bp.name}"` };
}
