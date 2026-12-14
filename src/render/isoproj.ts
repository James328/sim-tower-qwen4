// M20 isometric prototype: pure projection maths for the iso view mode. The
// sim stays 2D-grid and pure; this module only maps (col, floor) grid cells to
// screen points so the stage can draw diamond-projected boxes. No Pixi import,
// fully unit-testable.
//
// Axes (2:1 diamond):
//   EX — one column step: down-right
//   EZ — one depth step:  down-left (the tower is one cell deep, so EZ only
//        shapes the diamond top faces)
//   Floors rise on screen by ISO_FH per floor.

export interface Pt {
  x: number;
  y: number;
}

export const ISO_TW = 36; // diamond tile width
export const ISO_TH = 18; // diamond tile height (2:1)
export const ISO_FH = 24; // one floor of height in screen px

export const ISO_EX: Pt = { x: ISO_TW / 2, y: ISO_TH / 2 };
export const ISO_EZ: Pt = { x: -ISO_TW / 2, y: ISO_TH / 2 };
export const ISO_DOWN: Pt = { x: 0, y: ISO_FH };

// Anchor corner (the back-top corner of the cell's top face) in world px.
export function isoProj(col: number, floor: number): Pt {
  return { x: col * ISO_EX.x, y: col * ISO_EX.y - floor * ISO_FH };
}

const add = (p: Pt, q: Pt): Pt => ({ x: p.x + q.x, y: p.y + q.y });
const scale = (p: Pt, k: number): Pt => ({ x: p.x * k, y: p.y * k });
const down = (p: Pt, h: number): Pt => ({ x: p.x, y: p.y + h * ISO_FH });

// Top face of a w-column span sitting on `floor` (its lid at floor + 1 by
// default; pass the lid height via floor param as floor + h when stacking).
export function isoTop(col: number, lid: number, w: number): Pt[] {
  const p = isoProj(col, lid);
  const e = scale(ISO_EX, w);
  return [p, add(p, e), add(add(p, e), ISO_EZ), add(p, ISO_EZ)];
}

export interface IsoBox {
  top: Pt[];
  left: Pt[]; // screen-left face (EZ edge), lit
  right: Pt[]; // screen-right face (EX edge), shaded
}

// Full box for a room span: cols [col, col+w), floors [floor, floor+h).
export function isoBox(col: number, floor: number, w: number, h: number): IsoBox {
  const top = isoTop(col, floor + h, w);
  const b = top.map((p) => down(p, h));
  // top[1]-top[2] is the EZ edge -> left face; top[2]-top[3] the EX edge -> right.
  return {
    top,
    left: [top[1], top[2], b[2], b[1]],
    right: [top[2], top[3], b[3], b[2]],
  };
}

// Flat ground diamond spanning the whole tower footprint at the given floor.
export function isoGround(floor: number): Pt[] {
  return isoTop(0, floor, 20);
}