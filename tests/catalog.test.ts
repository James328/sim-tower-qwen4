import { describe, expect, it } from "vitest";
import { FACILITIES, isUnitKind } from "../src/sim/defs";
import { PALETTE } from "../src/render/palette";
import { ART } from "../src/render/spriteart";
import { ROOM_ART } from "../src/render/roomart";
import { newGame } from "../src/sim/game";
import { build } from "../src/sim/tower";
import { computeDemand } from "../src/sim/tenants";

// Catalog-wide invariants (M18): the roster is data the renderer, the HUD and
// the blueprint codec all read, so a new facility must come with a palette
// colour, art for its footprint, and a unique glyph — and must actually build.

describe("facility catalog invariants", () => {
  it("every facility has a palette colour", () => {
    for (const f of FACILITIES)
      expect(PALETTE[f.color], `palette for ${f.id}`).toBeTruthy();
  });

  it("every facility has art matching its footprint", () => {
    for (const f of FACILITIES) {
      if (isUnitKind(f.id)) continue; // elevator cars draw from unit art
      const w = f.w ?? 1;
      const h = f.h ?? 1;
      const art = w * h > 1 ? ROOM_ART[`${f.id}:${w}x${h}`] : ART[f.id];
      expect(art, `art for ${f.id} (${w}x${h})`).toBeTruthy();
    }
  });

  it("glyphs are unique so palette entries stay distinguishable", () => {
    const seen = new Set<string>();
    for (const f of FACILITIES) {
      expect(f.glyph.length, `glyph for ${f.id}`).toBeGreaterThan(0);
      expect(seen.has(f.glyph), `duplicate glyph on ${f.id}`).toBe(false);
      seen.add(f.glyph);
    }
  });

  it("the roster fits the blueprint char space", () => {
    // blueprint.ts maps one base-36 char per roster slot.
    expect(FACILITIES.length).toBeLessThanOrEqual(36);
  });
});

describe("M18 room catalog expansion", () => {
  it("the four new rooms build, register, and respect their star gates", () => {
    const s = newGame(1);
    s.cash = 1_000_000;
    build(s, 0, 0, "lobby");

    // Gates hold: nothing new below its unlock star.
    s.stars = 1;
    expect(build(s, 1, 1, "cafe").ok).toBe(true); // 1★
    expect(build(s, 1, 5, "arcade").ok).toBe(false); // 2★
    expect(build(s, 1, 8, "gym").ok).toBe(false); // 3★
    expect(build(s, 1, 12, "deptstore").ok).toBe(false); // 4★

    s.stars = 5;
    expect(build(s, 1, 5, "arcade").ok).toBe(true);
    expect(build(s, 1, 8, "gym").ok).toBe(true);
    expect(build(s, 1, 12, "deptstore").ok).toBe(true);

    for (const id of ["cafe", "arcade", "gym", "deptstore"]) {
      expect(s.builtTypes, `builtTypes includes ${id}`).toContain(id);
      expect(
        (s.rooms ?? []).some((r) => r.kind === id),
        `room registry has ${id}`,
      ).toBe(true);
    }
  });

  it("new demand rooms feed the demand model", () => {
    // A tower with only cafés should show food supply but no recreation.
    const s = newGame(2);
    s.cash = 1_000_000;
    s.stars = 5;
    build(s, 0, 0, "lobby");
    build(s, 1, 1, "cafe");
    build(s, 1, 4, "cafe");
    const report = computeDemand(s);
    expect(report.byKind.food?.supply ?? 0).toBeGreaterThan(0);
    expect(report.byKind.recreation?.supply ?? 0).toBe(0);
    expect(report.byKind.shopping?.supply ?? 0).toBe(0);
    const rooms = (s.rooms ?? []).filter((r) => r.kind === "cafe");
    expect(rooms.length).toBe(2);
    // wide footprints occupy every cell of their span
    build(s, 2, 1, "deptstore");
    const cells = s.floors[2]!.cells;
    expect([cells[1], cells[2], cells[3]]).toEqual([
      "deptstore",
      "deptstore",
      "deptstore",
    ]);
  });
});
