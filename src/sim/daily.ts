import { makeRng, nextInt, nextRange } from "./rng";
import { TOWER_WIDTH, type ElevatorUnit, type GameState } from "./types";

// Daily challenge (M3): a date-seeded deterministic run. Everyone who plays
// the same UTC date gets the identical starting tower, plays the same 30 days
// and is scored by the same pure function. Results travel as a short string
// in the URL hash — an honor system, inherent to the no-backend design; the
// embedded checksum catches typos and casual tampering, not cheaters.

export const DAILY_DAYS = 30;

// FNV-1a over the date string → uint32 seed.
export function dailySeed(date: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < date.length; i++) {
    h ^= date.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// Today's date as YYYY-MM-DD (UTC). Wall-clock reads live here in the app
// layer; the sim only ever sees the string it is handed.
export function todayUTC(): string {
  return new Date().toISOString().slice(0, 10);
}

export function isDateStr(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

// ---- deterministic starting tower ----

function addUnit(
  s: GameState,
  col: number,
  bottom: number,
  top: number,
  kind: "standard" | "express",
  carCount: number,
): void {
  const unit: ElevatorUnit = {
    id: s.nextUnitId++,
    col,
    bottom,
    top,
    kind,
    carCount,
    cars: Array.from({ length: carCount }, () => ({
      pos: bottom,
      prevPos: bottom,
      dir: 0 as const,
      load: 0,
      dests: {},
      target: null,
      dwell: 0,
    })),
    stops: [],
    customStops: false,
    invested: 6000 + carCount * 1800,
    trafficEwma: 0,
  };
  for (let n = bottom; n <= top; n++) unit.stops.push(n);
  s.units.push(unit);
  if (!s.builtTypes.includes("elevator")) s.builtTypes.push("elevator");
  s.builtTypes.sort();
}

function setCell(s: GameState, floor: number, col: number, id: string): void {
  if (!s.floors[floor]) s.floors[floor] = { cells: new Array(TOWER_WIDTH).fill(null) };
  s.floors[floor].cells[col] = id;
  if (!s.builtTypes.includes(id)) {
    s.builtTypes.push(id);
    s.builtTypes.sort();
  }
}

// Builds the shared starting tower from the state's seed. Pure apart from
// mutating the state it is given: same seed → byte-identical result.
export function generateDailyTower(s: GameState): void {
  const rng = makeRng((s.seed ^ 0x5bf03635) >>> 0);
  const shaftCol = 2 + nextInt(rng, 16); // 2..17
  const top = 9 + nextInt(rng, 6); // 9..14
  addUnit(s, shaftCol, 0, top, "standard", 1);

  // Ground floor: lobby beside the shaft, one food and one shopping cell.
  const lobbyCol = Math.min(TOWER_WIDTH - 2, shaftCol + 1);
  setCell(s, 0, lobbyCol, "lobby");
  setCell(s, 0, Math.max(0, lobbyCol - 1), "lobby");
  setCell(s, 0, 5, "fastfood");
  setCell(s, 0, 7, "shop");

  // Tenant floors: alternating condo/office blocks, occasional side shops.
  for (let f = 1; f <= top; f++) {
    const id = (f + (s.seed % 2)) % 3 === 0 ? "office" : "condo";
    for (let c = 4; c <= 9; c++) {
      if (c === shaftCol) continue;
      setCell(s, f, c, id);
    }
    if (nextInt(rng, 10) < 3) {
      const side = nextInt(rng, 2) === 0 ? 2 : shaftCol - 1;
      if (side >= 0 && side !== shaftCol) setCell(s, f, side, nextInt(rng, 2) === 0 ? "shop" : "fastfood");
    }
  }

  s.people.residents = 25 + nextInt(rng, 25); // 25..49
  s.people.workers = 15 + nextInt(rng, 20); // 15..34
  s.people.stress = 18;
  s.people.visitors = 10;
  s.cash = 18_000 + nextRange(rng, 0, 7) * 1000; // 18k..25k
  s.vipCooldownUntilDay = 4;
}

// ---- scoring ----

// One pure number: cash and population reward growth, stars and demand
// reward quality, served visits reward throughput, stress and debt punish
// neglect. Deterministic — the same final state always scores the same.
export function dailyScore(s: GameState): number {
  const pop = s.people.residents + s.people.workers;
  const raw =
    s.cash / 50 +
    pop * 8 +
    s.stars * 400 +
    s.demandMet * 250 +
    s.lifetime.served / 8 -
    s.people.stress * 4;
  return Math.max(0, Math.round(raw));
}

// ---- share codes ----

// Exported for the blueprint codes (M6): same tamper-evident checksum.
export function fnv4(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36).slice(0, 4);
}

// SD1.<yyyymmdd>.<score>.<checksum> — compact, human-readable, tamper-evident.
export function encodeShareCode(date: string, score: number): string {
  const d = date.replaceAll("-", "");
  return `SD1.${d}.${score}.${fnv4(`${d}:${score}`)}`;
}

export function decodeShareCode(code: string): { date: string; score: number } | null {
  const m = /^SD1\.(\d{8})\.(\d+)\.([0-9a-z]{1,7})$/.exec(code);
  if (!m) return null;
  const [, d, scoreStr, hash] = m;
  const score = Number(scoreStr);
  if (!Number.isFinite(score) || fnv4(`${d}:${scoreStr}`) !== hash) return null;
  return { date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, score };
}

// The URL-hash form used for invites and results: #d=<code> where <code> is
// either a full share code (a result to beat) or a bare date (an invitation).
export function parseDailyHash(hash: string): { date: string; score?: number } | null {
  const m = /^#d=(.+)$/.exec(hash);
  if (!m) return null;
  const raw = decodeURIComponent(m[1]);
  if (isDateStr(raw)) return { date: raw };
  const decoded = decodeShareCode(raw);
  if (decoded) return decoded;
  return null;
}

export function isTamperedCode(raw: string): boolean {
  return raw.startsWith("SD1.") && decodeShareCode(raw) === null;
}