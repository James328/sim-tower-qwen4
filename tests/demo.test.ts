// M23: the demo tower's blueprint code is embedded in src/demo.ts and travels
// with the bundle; if the facility roster ever changes, the checksum/parse
// must fail loudly here rather than breaking the #demo tour in someone's tab.
import { describe, expect, it } from "vitest";
import { DEMO_BLUEPRINT_CODE } from "../src/demo";
import { applyBlueprint, parseBlueprint } from "../src/sim/blueprint";
import { newGame } from "../src/sim/game";

describe("demo blueprint", () => {
  it("parses, checksums and applies cleanly", () => {
    const parsed = parseBlueprint(DEMO_BLUEPRINT_CODE);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.bp.name).toBe("First High-Rise");
    const s = newGame(1);
    const res = applyBlueprint(s, parsed.bp);
    expect(res.ok).toBe(true);
    expect(s.units.length).toBe(1); // the standard shaft, two cars
    expect(s.floors[0]!.cells[0]).toBe("lobby");
  });
});
