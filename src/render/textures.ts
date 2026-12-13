// M8/M9: procedural pixel-art textures for the Pixi stage. Everything is drawn
// at boot on small offscreen canvases (no image files, no runtime assets) and
// wrapped as Pixi textures with nearest-neighbour scaling so the pixels stay
// crisp under zoom. Room art lives in spriteart.ts as hand-placed rect tables
// (M9: super-detailed furniture per facility + per-room night-lit overlays).
// All art is original; the skyline uses a local seeded RNG so the silhouette
// is identical on every load.

import { Texture } from "pixi.js";
import { makeRng, nextInt, nextRange } from "../sim/rng";
import { facilityColor, isColorBlind, shade } from "./palette";
import { ART, GENERIC_ART, type Rect, type TileArt } from "./spriteart";
import { ROOM_ART, type SpanArt } from "./roomart";

export const CELL_W = 34;
export const CELL_H = 30;

type Ctx = CanvasRenderingContext2D;

function makeCanvas(w: number, h: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  return [c, ctx];
}

function tex(c: HTMLCanvasElement): Texture {
  const t = Texture.from(c);
  t.source.scaleMode = "nearest";
  return t;
}

const px = (ctx: Ctx, x: number, y: number, w: number, h: number, color: string) => {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
};

// ---- tile chrome + table-driven rooms ---------------------------------------

// Wall + top trim + floor slab: the base every facility tile sits on. Rooms
// with a wall/floor override in their art table ignore the facility hue.
function drawChrome(ctx: Ctx, art: TileArt, color: string): void {
  const wall = art.wall ?? shade(color, 0.82);
  px(ctx, 0, 0, CELL_W, CELL_H, "#141b24"); // outline gap
  px(ctx, 1, 1, CELL_W - 2, CELL_H - 2, wall);
  px(ctx, 1, 1, CELL_W - 2, 3, shade(wall, 1.22)); // trim
  px(ctx, 1, CELL_H - 4, CELL_W - 2, 3, art.floor ?? shade(color, 0.6)); // floor
}

function drawRects(ctx: Ctx, rects: Rect[]): void {
  for (const [x, y, w, h, c] of rects) px(ctx, x, y, w, h, c);
}

function tileCanvas(art: TileArt, color: string): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(CELL_W, CELL_H);
  drawChrome(ctx, art, color);
  drawRects(ctx, art.b);
  drawRects(ctx, art.d);
  return c;
}

function litCanvas(art: TileArt): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(CELL_W, CELL_H);
  if (art.lit) drawRects(ctx, art.lit);
  return c;
}

// ---- room-span textures (M16) ------------------------------------------------

// A room is drawn as ONE continuous interior across its whole footprint, not
// as a row of self-bordered square tiles: chrome (outline, trim, floor) sits
// only on the room's outer edge. Footprints with a bespoke full-span table in
// roomart.ts get one hand-placed composition; everything else repeats the
// cell's furniture inside the span with a floor strip under every storey, so
// a 3×1 restaurant still reads as one wide room instead of three separate ones.
function roomChrome(ctx: Ctx, art: { wall?: string; floor?: string }, color: string, w: number, h: number): void {
  const W = w * CELL_W;
  const H = h * CELL_H;
  const wall = art.wall ?? shade(color, 0.82);
  const floor = art.floor ?? shade(color, 0.6);
  px(ctx, 0, 0, W, H, "#141b24"); // outline gap around the whole room
  px(ctx, 1, 1, W - 2, H - 2, wall);
  px(ctx, 1, 1, W - 2, 3, shade(wall, 1.22)); // top trim, once across the span
  // Floor strip under every storey so furniture never floats mid-room; the
  // bottom one doubles as the room's exterior floor edge.
  for (let s = 0; s < h; s++) px(ctx, 1, H - s * CELL_H - 4, W - 2, 3, floor);
}

const drawRectsAt = (ctx: Ctx, rects: Rect[], dx: number, dy: number): void => {
  for (const [x, y, w, h, c] of rects) px(ctx, dx + x, dy + y, w, h, c);
};

function roomCanvas(art: TileArt, color: string, w: number, h: number): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(w * CELL_W, h * CELL_H);
  roomChrome(ctx, art, color, w, h);
  for (let s = 0; s < h; s++) {
    const y0 = (h - 1 - s) * CELL_H; // storey s, 0 = bottom; sprite rows grow down
    for (let d = 0; d < w; d++) {
      drawRectsAt(ctx, art.b, d * CELL_W, y0);
      drawRectsAt(ctx, art.d, d * CELL_W, y0);
    }
  }
  return c;
}

function roomLitCanvas(art: TileArt, w: number, h: number): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(w * CELL_W, h * CELL_H);
  if (art.lit) {
    for (let s = 0; s < h; s++) {
      const y0 = (h - 1 - s) * CELL_H;
      for (let d = 0; d < w; d++) drawRectsAt(ctx, art.lit, d * CELL_W, y0);
    }
  }
  return c;
}

// M17: bespoke full-span compositions (roomart.ts). Chrome is the same as the
// repeated path; the rect tables are drawn once, in span coordinates.
function roomSpanCanvas(art: SpanArt, color: string, w: number, h: number): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(w * CELL_W, h * CELL_H);
  roomChrome(ctx, art, color, w, h);
  drawRects(ctx, art.b);
  drawRects(ctx, art.d);
  return c;
}

function roomSpanLitCanvas(art: SpanArt, w: number, h: number): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(w * CELL_W, h * CELL_H);
  if (art.lit) drawRects(ctx, art.lit);
  return c;
}

// ---- cars, agents, sky -----------------------------------------------------

// Car with visible interior: doors open reveal a lit cabin with two passengers;
// closed cars show silhouettes through the window strip.
function carTexture(body: string, open: boolean): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(26, 22);
  px(ctx, 0, 0, 26, 22, "#10151d");
  px(ctx, 1, 1, 24, 20, shade(body, 0.75));
  px(ctx, 2, 2, 22, 18, body);
  px(ctx, 2, 2, 22, 2, shade(body, 1.25));
  px(ctx, 2, 18, 22, 2, shade(body, 0.8)); // kick panel
  if (open) {
    px(ctx, 3, 5, 20, 13, "#3a3324"); // dark cabin
    px(ctx, 3, 5, 20, 12, "#f4e8c8"); // lit interior
    px(ctx, 3, 5, 20, 2, "#fff4d8"); // ceiling light
    px(ctx, 6, 8, 3, 3, "#e8b890"); px(ctx, 6, 11, 3, 7, "#5888c8"); // passenger 1
    px(ctx, 15, 9, 3, 3, "#c89070"); px(ctx, 15, 12, 3, 6, "#a05a68"); // passenger 2
    px(ctx, 3, 5, 2, 13, shade(body, 1.15)); // door edges pulled aside
    px(ctx, 21, 5, 2, 13, shade(body, 1.15));
  } else {
    px(ctx, 4, 5, 18, 7, "#26313f"); // window strip
    px(ctx, 4, 5, 18, 2, "#4a5a6e");
    px(ctx, 7, 7, 3, 5, "#33404f"); // silhouettes
    px(ctx, 15, 7, 3, 5, "#33404f");
    px(ctx, 12, 5, 2, 13, shade(body, 0.8)); // door seam
    px(ctx, 4, 14, 18, 1, shade(body, 0.85)); // panel line
    px(ctx, 12, 3, 2, 1, "#7fd88f"); // floor indicator
  }
  return c;
}

// M9 tenants: 8x14 pixel people with hair, face, purpose-coloured shirt,
// arms, trousers and shoes. Two walk steps; frame is chosen per agent.
const AGENT_LOOKS = [
  { shirt: "#4a8a52", hair: "#3a2a1a" }, // resident — green
  { shirt: "#5888c8", hair: "#20242c" }, // worker — blue
  { shirt: "#e0b34a", hair: "#d8d2c8" }, // visitor — amber, grey hair
];

function agentTexture(look: { shirt: string; hair: string }, frame: number): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(8, 14);
  px(ctx, 2, 0, 4, 2, look.hair); // hair
  px(ctx, 2, 2, 4, 3, "#e8b890"); // face
  px(ctx, 1, 5, 6, 5, look.shirt); // torso
  px(ctx, 0, 5, 1, 4, look.shirt); // arms
  px(ctx, 7, 5, 1, 4, look.shirt);
  if (frame === 0) {
    px(ctx, 2, 10, 2, 3, "#3a4048");
    px(ctx, 4, 10, 2, 3, "#3a4048");
  } else {
    px(ctx, 1, 10, 2, 3, "#3a4048");
    px(ctx, 5, 10, 2, 3, "#3a4048");
  }
  px(ctx, 2, 13, 2, 1, "#20242c"); // shoes
  px(ctx, 4, 13, 2, 1, "#20242c");
  return c;
}

// Skyline silhouette strips + their lit-window overlay, built from a seeded
// RNG so the city never changes between loads.
function skylineTextures(seed: number, height: number, base: string, lit: string, density: number) {
  const W = 2048;
  const [body, bctx] = makeCanvas(W, height);
  const [win, wctx] = makeCanvas(W, height);
  const rng = makeRng(seed);
  let x = 0;
  while (x < W) {
    const bw = nextRange(rng, 40, 110);
    const bh = nextRange(rng, Math.floor(height * 0.25), Math.floor(height * 0.95));
    const y = height - bh;
    px(bctx, x, y, bw, bh, base);
    // roof details
    if (density > 0.5 && nextInt(rng, 3) === 0) px(bctx, x + Math.floor(bw / 2) - 1, y - 8, 2, 8, base);
    // windows
    for (let wy = y + 6; wy < height - 6; wy += 10) {
      for (let wx = x + 5; wx < x + bw - 6; wx += 9) {
        if (nextInt(rng, 100) < 28 * density) {
          px(wctx, wx, wy, 4, 5, lit);
        } else if (nextInt(rng, 100) < 40) {
          px(bctx, wx, wy, 4, 5, shade(base, 1.35));
        }
      }
    }
    x += bw + nextRange(rng, 6, 26);
  }
  return { body, win };
}

function cloudTexture(): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(120, 40);
  const blob = (x: number, y: number, w: number, h: number) => px(ctx, x, y, w, h, "#ffffff");
  blob(10, 18, 100, 14);
  blob(24, 10, 60, 12);
  blob(40, 4, 32, 10);
  blob(70, 12, 30, 8);
  return c;
}

function starTexture(): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(512, 256);
  const rng = makeRng(0x5eed);
  for (let i = 0; i < 140; i++) {
    const x = nextRange(rng, 0, 511);
    const y = nextRange(rng, 0, 200);
    const b = nextInt(rng, 3);
    px(ctx, x, y, 1, 1, b === 0 ? "#ffffff" : b === 1 ? "#cdd8e8" : "#8a9ab8");
  }
  return c;
}

function gradientTexture(top: string, bottom: string): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(2, 256);
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 2, 256);
  return c;
}

// ---- registry ---------------------------------------------------------------

export interface Textures {
  tiles: Record<string, Texture>;
  lit: Record<string, Texture>; // per-facility night glow overlays
  generic: Texture; // fallback for ids without a bespoke tile
  genericLit: Texture;
  // M16: room-span textures, built lazily per (id, w, h) footprint combo.
  roomTile(id: string, w: number, h: number): Texture;
  roomLit(id: string, w: number, h: number): Texture;
  carClosed: Texture;
  carOpen: Texture;
  carExpress: Texture;
  carExpressOpen: Texture;
  agents: Texture[]; // [purpose][frame] flattened: 6
  skylineFar: { body: Texture; win: Texture };
  skylineNear: { body: Texture; win: Texture };
  cloud: Texture;
  stars: Texture;
  skyDay: Texture;
  skyNight: Texture;
  soil: Texture; // vertical ground gradient (street soil → deep earth)
  windowLit: Texture;
}

let cached: Textures | null = null;
let cachedCb = false;

export function buildTextures(): Textures {
  // The colour-blind palette changes facility colours, so a toggle rebuilds
  // the whole set. Returning a fresh object lets the stage detect the swap.
  if (cached && cachedCb === isColorBlind()) return cached;
  cachedCb = isColorBlind();
  const tiles: Record<string, Texture> = {};
  const lit: Record<string, Texture> = {};
  for (const id of Object.keys(ART)) {
    tiles[id] = tex(tileCanvas(ART[id], facilityColor(id)));
    lit[id] = tex(litCanvas(ART[id]));
  }
  // Fallback window-light overlay for any room without a bespoke lit pass.
  const [lc, lctx] = makeCanvas(CELL_W, CELL_H);
  px(lctx, 6, 8, 6, 7, "#ffd98a");
  px(lctx, 20, 8, 6, 7, "#ffca6e");
  const windowLit = tex(lc);

  const [gc, gctx] = makeCanvas(CELL_W, CELL_H);
  drawChrome(gctx, GENERIC_ART, "#8a94a2");
  drawRects(gctx, GENERIC_ART.b);
  drawRects(gctx, GENERIC_ART.d);

  // Room-span cache: the footprint combos are few (1x1, 2x1, 3x1, 3x2), so
  // baking on first use is cheaper than pre-rendering every combination.
  // Footprints with a bespoke full-span table (roomart.ts) win over the
  // per-cell repeat.
  const roomTexCache = new Map<string, Texture>();
  const roomLitCache = new Map<string, Texture>();
  const roomTile = (id: string, w: number, h: number): Texture => {
    const key = `${id}:${w}x${h}`;
    let t = roomTexCache.get(key);
    if (!t) {
      const span = ROOM_ART[key];
      const art = ART[id];
      t = tex(
        span
          ? roomSpanCanvas(span, facilityColor(id), w, h)
          : art
            ? roomCanvas(art, facilityColor(id), w, h)
            : roomCanvas(GENERIC_ART, "#8a94a2", w, h),
      );
      roomTexCache.set(key, t);
    }
    return t;
  };
  const roomLit = (id: string, w: number, h: number): Texture => {
    const key = `${id}:${w}x${h}`;
    let t = roomLitCache.get(key);
    if (!t) {
      const span = ROOM_ART[key];
      t = tex(span ? roomSpanLitCanvas(span, w, h) : roomLitCanvas(ART[id] ?? GENERIC_ART, w, h));
      roomLitCache.set(key, t);
    }
    return t;
  };

  const agents: Texture[] = [];
  for (const look of AGENT_LOOKS)
    for (let f = 0; f < 2; f++) agents.push(tex(agentTexture(look, f)));

  const far = skylineTextures(0x51ed, 320, "#232f42", "#ffd98a", 0.5);
  const near = skylineTextures(0x9a31, 420, "#1a2333", "#ffca6e", 1);

  cached = {
    tiles,
    lit,
    generic: tex(gc),
    genericLit: windowLit,
    roomTile,
    roomLit,
    carClosed: tex(carTexture("#d8dee6", false)),
    carOpen: tex(carTexture("#d8dee6", true)),
    carExpress: tex(carTexture("#e8c156", false)),
    carExpressOpen: tex(carTexture("#e8c156", true)),
    agents,
    skylineFar: { body: tex(far.body), win: tex(far.win) },
    skylineNear: { body: tex(near.body), win: tex(near.win) },
    cloud: tex(cloudTexture()),
    stars: tex(starTexture()),
    skyDay: tex(gradientTexture("#7fb2e0", "#d8ecf7")),
    skyNight: tex(gradientTexture("#101828", "#2a3a52")),
    soil: tex(gradientTexture("#3a4436", "#20261f")),
    windowLit,
  };
  return cached;
}