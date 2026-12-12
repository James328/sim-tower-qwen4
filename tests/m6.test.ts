import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  applyBlueprint,
  captureBlueprint,
  encodeBlueprint,
  parseBlueprint,
} from "../src/sim/blueprint";
import { fnv4 } from "../src/sim/daily";
import {
  GALLERY_KEY,
  loadGallery,
  removeFromGallery,
  saveToGallery,
} from "../src/sim/gallery";
import { advance, newGame } from "../src/sim/game";
import { build, placeElevator, setCars } from "../src/sim/tower";
import { TOWER_WIDTH, type GameState } from "../src/sim/types";

// M6 blueprints: capture -> encode -> parse -> apply must round-trip a tower
// (rooms, shafts, cars, cash, stars); tampered or malformed codes must be
// rejected; the local gallery keeps entries newest-first and trims.

class MemStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.has(k) ? this.map.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

beforeEach(() => {
  (globalThis as { localStorage?: unknown }).localStorage = new MemStorage();
});
afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

function tower(seed = 777): GameState {
  const s = newGame(seed);
  s.stars = 3;
  s.cash = 100_000;
  return s;
}

function builtTower(): GameState {
  const s = tower();
  // Ground floor: lobby + a shop; upper floors: offices and a condo.
  build(s, 0, 0, "lobby");
  build(s, 0, 1, "shop");
  build(s, 1, 0, "office");
  build(s, 1, 1, "office");
  build(s, 2, 0, "condo");
  build(s, 2, 1, "office");
  // Two shafts, one of them express with three cars.
  placeElevator(s, 5, 0, 2, "standard");
  placeElevator(s, 12, 0, 2, "express");
  const express = s.units.find((u) => u.kind === "express")!;
  setCars(s, express.id, 3);
  s.cash = 42_000; // the blueprint carries its own starting cash
  return s;
}

describe("blueprint round trip", () => {
  it("captures, encodes and re-applies a tower", () => {
    const src = builtTower();
    const bp = captureBlueprint(src, "Test Tower");
    const parsed = parseBlueprint(encodeBlueprint(bp));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const dst = newGame(99);
    const res = applyBlueprint(dst, parsed.bp);
    expect(res.ok).toBe(true);

    // Rooms match exactly.
    expect(Object.keys(dst.floors).sort()).toEqual(Object.keys(src.floors).sort());
    for (const floor of [0, 1, 2]) {
      expect(dst.floors[floor]!.cells).toEqual(src.floors[floor]!.cells);
    }
    // Shafts match on position, kind and car count.
    expect(dst.units.length).toBe(2);
    for (const u of src.units) {
      const d = dst.units.find((x) => x.col === u.col)!;
      expect(d.kind).toBe(u.kind);
      expect(d.carCount).toBe(u.carCount);
      expect(d.bottom).toBe(u.bottom);
      expect(d.top).toBe(u.top);
    }
    // Cash and stars carry over; built types are registered.
    expect(dst.cash).toBe(42_000);
    expect(dst.stars).toBe(3);
    expect(dst.builtTypes).toContain("office");
    expect(dst.builtTypes).toContain("express");
  });

  it("encodes compactly with the SB1 checksum form", () => {
    const code = encodeBlueprint(captureBlueprint(builtTower(), "T"));
    expect(code.startsWith("SB1.")).toBe(true);
    const [, payload, hash] = code.split(".");
    expect(fnv4(payload)).toBe(hash);
  });

  it("runs the applied tower deterministically", () => {
    const src = builtTower();
    const bp = captureBlueprint(src, "Det");
    const a = newGame(99);
    applyBlueprint(a, parseBlueprintOk(bp));
    const b = newGame(99);
    applyBlueprint(b, parseBlueprintOk(bp));
    for (let i = 0; i < 200; i++) {
      // advance mutates rng state; both sides see identical inputs, so the
      // states must stay identical after each tick.
      advance(a);
      advance(b);
    }
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

function parseBlueprintOk(bp: ReturnType<typeof captureBlueprint>) {
  const parsed = parseBlueprint(encodeBlueprint(bp));
  if (!parsed.ok) throw new Error(parsed.msg);
  return parsed.bp;
}

describe("blueprint rejection", () => {
  it("rejects a non-blueprint string", () => {
    const r = parseBlueprint("hello world");
    expect(r.ok).toBe(false);
  });

  it("rejects a tampered payload (checksum mismatch)", () => {
    const code = encodeBlueprint(captureBlueprint(builtTower(), "T"));
    const [head, payload, hash] = code.split(".");
    // Flip one character inside the payload without fixing the checksum.
    const mutated =
      payload[0] === "A" ? `B${payload.slice(1)}` : `A${payload.slice(1)}`;
    const r = parseBlueprint(`${head}.${mutated}.${hash}`);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.msg).toMatch(/checksum/i);
  });

  it("rejects a well-formed code with an out-of-spec payload", () => {
    const bad = {
      v: 1,
      name: "Bad",
      stars: 1,
      cash: 0,
      floors: [[0, "offic"] as [number, string]], // too short
      units: [],
    };
    const payload = JSON.stringify(bad);
    const b64 = btoa(unescape(encodeURIComponent(payload)))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
    const r = parseBlueprint(`SB1.${b64}.${fnv4(b64)}`);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.msg).toMatch(/columns/i);
  });

  it("rejects a full-width row of unknown characters", () => {
    const row = "~".repeat(TOWER_WIDTH);
    const bad = { v: 1, name: "X", stars: 1, cash: 0, floors: [[0, row]], units: [] };
    const payload = JSON.stringify(bad);
    const b64 = btoa(unescape(encodeURIComponent(payload)))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
    const r = parseBlueprint(`SB1.${b64}.${fnv4(b64)}`);
    expect(r.ok).toBe(false);
  });
});

describe("blueprint gallery", () => {
  it("saves newest-first, de-duplicates by code and trims", () => {
    const mk = (name: string, code: string) => ({ name, date: "2026-12-12", code });
    saveToGallery(mk("one", "SB1.a.aaa"));
    saveToGallery(mk("two", "SB1.b.bbb"));
    saveToGallery(mk("two-updated", "SB1.b.bbb"));
    let list = loadGallery();
    expect(list.map((e) => e.name)).toEqual(["two-updated", "one"]);

    for (let i = 0; i < 20; i++) saveToGallery(mk(`g${i}`, `SB1.g${i}.zzz`));
    list = loadGallery();
    expect(list.length).toBe(12); // GALLERY_MAX
    expect(list[0]!.name).toBe("g19");
  });

  it("removes an entry by code", () => {
    saveToGallery({ name: "keep", date: "2026-01-01", code: "SB1.k.kkk" });
    saveToGallery({ name: "drop", date: "2026-01-02", code: "SB1.d.ddd" });
    const list = removeFromGallery("SB1.d.ddd");
    expect(list.map((e) => e.name)).toEqual(["keep"]);
    expect(loadGallery().map((e) => e.code)).toEqual(["SB1.k.kkk"]);
  });

  it("ignores corrupt gallery storage", () => {
    localStorage.setItem(GALLERY_KEY, "{not json");
    expect(loadGallery()).toEqual([]);
    localStorage.setItem(GALLERY_KEY, JSON.stringify([{ nope: true }, null, 5]));
    expect(loadGallery()).toEqual([]);
  });
});