import { DEFAULT_DIFFICULTY } from "./difficulty";
import { initialEventNext } from "./effects";
import { synthesizeRooms } from "./rooms";
import { SAVE_VERSION, type GameState } from "./types";

// Versioned localStorage saves. GameState is plain JSON-serializable data, so
// serialization is just JSON.stringify — but we guard the version on load so
// future formats can migrate or reject cleanly.

export const SAVE_KEY = "skyrise:save";

export function saveGame(state: GameState): void {
  state.notices = []; // notices are UI ephemera, not save data
  localStorage.setItem(SAVE_KEY, JSON.stringify({ version: SAVE_VERSION, state }));
}

export function loadGame(): GameState | null {
  const raw = localStorage.getItem(SAVE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { version?: number; state?: GameState };
    if (!parsed.state || parsed.version !== SAVE_VERSION) return null;
    const s = parsed.state;
    // Defensive normalization: keys of numeric-keyed Records arrive as strings.
    s.requests = normalizeRequests(s.requests);
    s.waitByFloor = normalizeNumbers(s.waitByFloor);
    s.floors = normalizeFloors(s.floors);
    // M2 additive fields: older saves simply lack them.
    s.difficulty = s.difficulty ?? DEFAULT_DIFFICULTY;
    s.history = Array.isArray(s.history) ? s.history : [];
    s.goalsDone = Array.isArray(s.goalsDone) ? s.goalsDone : [];
    // M7 additive fields.
    s.achievements = Array.isArray(s.achievements) ? s.achievements : [];
    // M3 additive fields: free-build runs predate scenarios/dailies.
    s.scenario = s.scenario ?? null;
    s.daily = s.daily ?? null;
    // M5 additive fields: timed effects and the event cooldown book.
    s.effects = Array.isArray(s.effects) ? s.effects : [];
    s.eventNext = s.eventNext ?? initialEventNext();
    // M15 additive field: the room registry. Legacy saves lack it; every
    // occupied cell becomes its own 1x1 room, matching the old behaviour.
    s.rooms = Array.isArray(s.rooms) ? s.rooms : [];
    s.nextRoomId = s.nextRoomId ?? 1;
    synthesizeRooms(s);
    return s;
  } catch {
    return null;
  }
}

export function clearSave(): void {
  localStorage.removeItem(SAVE_KEY);
}

export function hasSave(): boolean {
  return localStorage.getItem(SAVE_KEY) !== null;
}

function normalizeRequests(rec: GameState["requests"]): GameState["requests"] {
  const out: GameState["requests"] = {};
  for (const key of Object.keys(rec ?? {})) {
    const req = rec[Number(key)];
    out[Number(key)] = {
      up: (req.up ?? []).map((t) => ({ dest: t.dest, count: t.count, age: t.age })),
      down: (req.down ?? []).map((t) => ({ dest: t.dest, count: t.count, age: t.age })),
    };
  }
  return out;
}

function normalizeNumbers(rec: Record<number, number>): Record<number, number> {
  const out: Record<number, number> = {};
  for (const key of Object.keys(rec ?? {})) out[Number(key)] = rec[Number(key)];
  return out;
}

function normalizeFloors(rec: GameState["floors"]): GameState["floors"] {
  const out: GameState["floors"] = {};
  for (const key of Object.keys(rec ?? {})) {
    const src = rec[Number(key)];
    const f: GameState["floors"][number] = { cells: [...src.cells] };
    // M11 extras survive the round trip (they were being dropped before M15).
    if (src.extras) f.extras = src.extras;
    out[Number(key)] = f;
  }
  return out;
}
