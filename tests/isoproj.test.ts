import { describe, expect, it } from "vitest";
import {
  ISO_EX,
  ISO_EZ,
  ISO_FH,
  isoBox,
  isoGround,
  isoProj,
  isoTop,
  type Pt,
} from "../src/render/isoproj";

// M20 iso projection maths: pure grid→screen mapping for the iso view mode.

const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });

describe("isoProj", () => {
  it("steps one column per EX and one floor up per ISO_FH", () => {
    const p = isoProj(3, 5);
    const right = sub(isoProj(4, 5), p);
    const up = sub(isoProj(3, 6), p);
    expect(right.x).toBeCloseTo(ISO_EX.x);
    expect(right.y).toBeCloseTo(ISO_EX.y);
    expect(up.x).toBeCloseTo(0);
    expect(up.y).toBeCloseTo(-ISO_FH);
  });

  it("is linear across the whole grid", () => {
    const a = isoProj(0, 0);
    const b = isoProj(7, 3);
    expect(b.x).toBeCloseTo(7 * ISO_EX.x);
    expect(b.y).toBeCloseTo(7 * ISO_EX.y - 3 * ISO_FH);
    expect(sub(b, a).x).toBeCloseTo(b.x);
  });
});

describe("isoTop", () => {
  it("spans w columns along EX and one depth along EZ", () => {
    const t = isoTop(2, 4, 3);
    expect(t).toHaveLength(4);
    expect(sub(t[1], t[0]).x).toBeCloseTo(3 * ISO_EX.x);
    expect(sub(t[3], t[0]).x).toBeCloseTo(ISO_EZ.x);
    expect(sub(t[3], t[0]).y).toBeCloseTo(ISO_EZ.y);
    expect(sub(t[2], t[1]).x).toBeCloseTo(ISO_EZ.x);
  });

  it("is a convex diamond (same-turn cross products)", () => {
    const t = isoTop(1, 2, 2);
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = t[i]!;
      const b = t[(i + 1) % 4]!;
      const c = t[(i + 2) % 4]!;
      const cross = sub(b, a).x * sub(c, b).y - sub(b, a).y * sub(c, b).x;
      expect(cross).not.toBe(0);
      if (sign === 0) sign = Math.sign(cross);
      expect(Math.sign(cross)).toBe(sign);
    }
  });
});

describe("isoBox", () => {
  it("puts the lid at floor+h and the base at floor", () => {
    const box = isoBox(1, 2, 2, 1);
    const topY = Math.min(...box.top.map((p) => p.y));
    const baseY = Math.max(...box.left.map((p) => p.y), ...box.right.map((p) => p.y));
    expect(topY).toBeCloseTo(isoProj(1, 3).y);
    // Base diamond corner = lid anchor dropped h floors, plus the EX+EZ reach.
    expect(baseY).toBeCloseTo(isoProj(1, 3).y + 2 * ISO_EX.y + ISO_EZ.y + ISO_FH);
  });

  it("side faces hang off the two screen-lower top edges", () => {
    const box = isoBox(0, 0, 3, 2);
    expect(box.left[0]).toEqual(box.top[1]);
    expect(box.left[1]).toEqual(box.top[2]);
    expect(box.right[0]).toEqual(box.top[2]);
    expect(box.right[1]).toEqual(box.top[3]);
    // Vertical sides: each face's top and bottom corners share an x.
    expect(box.left[0].x).toBeCloseTo(box.left[3].x);
    expect(box.left[1].x).toBeCloseTo(box.left[2].x);
    expect(box.right[0].x).toBeCloseTo(box.right[3].x);
    expect(box.right[1].x).toBeCloseTo(box.right[2].x);
    // Bottoms are the tops dropped by exactly h floors.
    expect(box.left[2].y - box.left[0].y).toBeCloseTo(ISO_EZ.y + 2 * ISO_FH);
    expect(box.right[3].y - box.right[0].y).toBeCloseTo(2 * ISO_FH);
  });

  it("stacks boxes flush: the upper base diamond is the lower top diamond", () => {
    const lower = isoBox(4, 3, 2, 1);
    const upper = isoBox(4, 4, 2, 1);
    expect(upper.left[2]).toEqual(lower.top[2]);
    expect(upper.left[3]).toEqual(lower.top[1]);
    expect(upper.right[3]).toEqual(lower.top[2]);
    expect(upper.right[2]).toEqual(lower.top[3]);
  });
});

describe("isoGround", () => {
  it("spans the full 20-column footprint", () => {
    const g = isoGround(0);
    expect(sub(g[1], g[0]).x).toBeCloseTo(20 * ISO_EX.x);
    expect(g).toEqual(isoTop(0, 0, 20));
  });
});