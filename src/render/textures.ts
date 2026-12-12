// M8: procedural pixel-art textures for the Pixi stage. Everything is drawn
// at boot on small offscreen canvases (no image files, no runtime assets) and
// wrapped as Pixi textures with nearest-neighbour scaling so the pixels stay
// crisp under zoom. All art is original; the skyline uses a local seeded RNG
// so the silhouette is identical on every load.

import { Texture } from "pixi.js";
import { makeRng, nextInt, nextRange } from "../sim/rng";
import { facilityColor, isColorBlind, shade } from "./palette";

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

// ---- shared tile chrome ----------------------------------------------------

// Wall + top trim + floor slab: the base every facility tile sits on.
function roomBase(ctx: Ctx, color: string): void {
  px(ctx, 0, 0, CELL_W, CELL_H, "#141b24"); // outline gap
  px(ctx, 1, 1, CELL_W - 2, CELL_H - 2, shade(color, 0.82));
  px(ctx, 1, 1, CELL_W - 2, 3, shade(color, 1.18)); // trim
  px(ctx, 1, CELL_H - 4, CELL_W - 2, 3, shade(color, 0.6)); // floor
}

function windows(ctx: Ctx, color: string, cols: number): void {
  // A row of pale window panes along the upper wall.
  const w = 5;
  const gap = Math.floor((CELL_W - 6 - cols * w) / (cols + 1));
  for (let i = 0; i < cols; i++) {
    const x = 3 + gap + i * (w + gap);
    px(ctx, x, 7, w, 7, shade(color, 1.45));
    px(ctx, x, 7, w, 2, "#e9f2fa");
  }
}

function desk(ctx: Ctx, x: number, y: number): void {
  px(ctx, x, y + 3, 10, 2, "#3b4a5e"); // desk top
  px(ctx, x + 1, y + 5, 2, 4, "#2c3947"); // leg
  px(ctx, x + 7, y + 5, 2, 4, "#2c3947");
  px(ctx, x + 3, y, 5, 4, "#9fc4e8"); // monitor
  px(ctx, x + 3, y, 5, 1, "#dcecfb");
}

function bed(ctx: Ctx, x: number, y: number, blanket: string): void {
  px(ctx, x, y, 3, 9, "#6b4f3a"); // headboard
  px(ctx, x + 1, y + 2, 11, 6, "#e8e2d4"); // mattress
  px(ctx, x + 1, y + 2, 4, 6, "#f6f2e8"); // pillow side
  px(ctx, x + 5, y + 3, 7, 5, blanket); // blanket
}

function plant(ctx: Ctx, x: number, y: number): void {
  px(ctx, x + 1, y + 5, 4, 4, "#7a5236"); // pot
  px(ctx, x, y + 1, 6, 4, "#3f9e5f"); // foliage
  px(ctx, x + 1, y, 4, 2, "#57c179");
}

// ---- facility tiles --------------------------------------------------------

type TileFn = (ctx: Ctx, color: string) => void;

const TILE_DRAW: Record<string, TileFn> = {
  office: (c, col) => {
    roomBase(c, col);
    windows(c, col, 3);
    desk(c, 4, 15);
    desk(c, 19, 15);
  },
  condo: (c, col) => {
    roomBase(c, col);
    windows(c, col, 2);
    bed(c, 5, 16, shade(col, 1.2));
    px(c, 24, 17, 4, 1, "#e8c156"); // lamp glow
    px(c, 25, 18, 2, 7, "#5a4632");
  },
  shop: (c, col) => {
    roomBase(c, col);
    // striped awning
    for (let i = 0; i < 6; i++) px(c, 2 + i * 5, 5, 5, 4, i % 2 ? "#f2f2f2" : shade(col, 1.3));
    px(c, 4, 12, 10, 12, shade(col, 1.35)); // display window
    px(c, 5, 13, 8, 10, "#cfe4f2");
    px(c, 18, 12, 6, 8, "#8a6a4a"); // crates
    px(c, 19, 10, 6, 4, "#a5825c");
    px(c, 26, 14, 4, 10, shade(col, 0.65)); // door
  },
  fastfood: (c, col) => {
    roomBase(c, col);
    for (let i = 0; i < 6; i++) px(c, 2 + i * 5, 5, 5, 4, i % 2 ? "#e05a4e" : "#f2f2f2");
    px(c, 6, 13, 8, 3, "#e8c156"); // burger bun
    px(c, 6, 16, 8, 2, "#7a4a2e");
    px(c, 6, 18, 8, 2, "#57c179");
    px(c, 18, 12, 10, 12, shade(col, 1.3)); // counter
    px(c, 19, 13, 8, 3, "#cfe4f2");
  },
  restaurant: (c, col) => {
    roomBase(c, col);
    windows(c, col, 2);
    px(c, 6, 15, 8, 6, "#6b4f3a"); // table
    px(c, 9, 12, 2, 3, "#f2d38a"); // candle
    px(c, 19, 15, 8, 6, "#6b4f3a");
    px(c, 22, 12, 2, 3, "#f2d38a");
    px(c, 4, 22, 26, 2, shade(col, 0.7));
  },
  hotel: (c, col) => {
    roomBase(c, col);
    windows(c, col, 3);
    bed(c, 4, 16, "#8a4a5a");
    px(c, 22, 12, 8, 10, shade(col, 1.25)); // wardrobe
    px(c, 23, 13, 6, 2, "#e8c156"); // sconce
    plant(c, 26, 16);
  },
  cinema: (c) => {
    roomBase(c, "#3a2e4a");
    px(c, 2, 5, 30, 5, "#e05a8a"); // marquee
    px(c, 4, 6, 26, 3, "#2a2138");
    px(c, 6, 13, 22, 11, "#191424"); // screen wall
    px(c, 8, 15, 18, 7, "#4a5f8a"); // screen glow
    px(c, 4, 25, 26, 2, "#5a4a6e"); // seat row
  },
  lobby: (c, col) => {
    roomBase(c, col);
    px(c, 4, 6, 26, 3, shade(col, 1.2)); // cornice
    px(c, 10, 10, 6, 16, "#cfe4f2"); // door leaves
    px(c, 18, 10, 6, 16, "#cfe4f2");
    px(c, 12, 12, 2, 12, shade(col, 0.7));
    px(c, 20, 12, 2, 12, shade(col, 0.7));
    plant(c, 3, 16);
    plant(c, 27, 16);
  },
  skylobby: (c, col) => {
    roomBase(c, col);
    px(c, 3, 8, 28, 10, "#a8cbe8"); // panoramic glass
    px(c, 3, 8, 28, 2, "#dcecfb");
    px(c, 11, 8, 2, 10, shade(col, 0.7));
    px(c, 21, 8, 2, 10, shade(col, 0.7));
    plant(c, 5, 19);
    plant(c, 26, 19);
  },
  medical: (c, col) => {
    roomBase(c, col);
    px(c, 13, 7, 8, 18, "#f2f2f2"); // cross
    px(c, 8, 12, 18, 8, "#f2f2f2");
    px(c, 15, 9, 4, 14, "#e05a4e");
    px(c, 10, 14, 14, 4, "#e05a4e");
  },
  parking: (c) => {
    roomBase(c, "#3a4450");
    px(c, 4, 14, 12, 6, "#7a9ab8"); // car body
    px(c, 6, 11, 8, 4, "#9ab8d2");
    px(c, 6, 20, 3, 2, "#1c242f"); // wheels
    px(c, 12, 20, 3, 2, "#1c242f");
    px(c, 20, 12, 2, 12, "#e8c156"); // pillar
    px(c, 26, 8, 4, 4, "#e8e2d4"); // sign
  },
  security: (c, col) => {
    roomBase(c, col);
    px(c, 4, 14, 14, 8, "#3b4a5e"); // desk
    px(c, 6, 10, 6, 4, "#9fc4e8"); // monitor
    px(c, 22, 8, 6, 4, "#e05a4e"); // alarm light
    px(c, 24, 12, 2, 10, "#5a6a7e");
    px(c, 20, 20, 8, 3, "#2c3947");
  },
  cleaning: (c, col) => {
    roomBase(c, col);
    px(c, 8, 16, 8, 8, "#e8c156"); // bucket
    px(c, 9, 14, 6, 2, "#c9a23e");
    px(c, 20, 8, 2, 14, "#8a6a4a"); // mop handle
    px(c, 18, 22, 6, 4, "#b8c4cc");
    px(c, 24, 12, 4, 10, shade(col, 1.2)); // shelf
  },
  recycling: (c, col) => {
    roomBase(c, col);
    const bins = ["#57c179", "#6fb3e8", "#e8c156"];
    for (let i = 0; i < 3; i++) {
      px(c, 5 + i * 9, 12, 7, 12, bins[i]);
      px(c, 5 + i * 9, 12, 7, 3, shade(bins[i], 0.7));
    }
  },
  solar: (c) => {
    roomBase(c, "#2e3947");
    for (let r = 0; r < 2; r++)
      for (let i = 0; i < 4; i++) {
        const x = 3 + i * 8;
        const y = 8 + r * 9;
        px(c, x, y, 7, 7, "#1c3a6e");
        px(c, x, y, 7, 1, "#4a7ac9");
        px(c, x + 3, y, 1, 7, "#3a5a9a");
      }
  },
  vgarden: (c, col) => {
    roomBase(c, col);
    px(c, 2, 20, 30, 4, "#5a4632"); // planter
    for (let i = 0; i < 5; i++) {
      const x = 3 + i * 6;
      px(c, x, 12, 5, 8, i % 2 ? "#3f9e5f" : "#57c179");
      px(c, x + 1, 10, 3, 3, "#6fd88f");
    }
    px(c, 2, 5, 30, 3, "#a8cbe8"); // glass roof
  },
  waterrec: (c, col) => {
    roomBase(c, col);
    px(c, 8, 8, 12, 16, "#6fb3e8"); // tank
    px(c, 8, 8, 12, 3, "#9fd2f2");
    px(c, 10, 12, 8, 2, "#3a7ab8");
    px(c, 22, 14, 6, 2, "#5a6a7e"); // pipe
    px(c, 26, 10, 2, 6, "#5a6a7e");
  },
  wasteproc: (c) => {
    roomBase(c, "#4a4a52");
    px(c, 6, 8, 14, 8, "#6e6e78"); // hopper
    px(c, 8, 16, 10, 8, "#5a5a64");
    px(c, 10, 18, 6, 4, "#2c2c34");
    px(c, 22, 12, 6, 12, "#8a8a94"); // chute
    px(c, 24, 8, 2, 4, "#9fd2a8"); // exhaust
  },
  escalator: (c) => {
    roomBase(c, "#3a4450");
    for (let i = 0; i < 6; i++) px(c, 4 + i * 4, 22 - i * 2, 4, 2, "#8a94a2");
    px(c, 4, 8, 26, 2, "#c9a23e"); // handrail
    px(c, 4, 10, 2, 14, "#5a6472");
    px(c, 28, 4, 2, 8, "#5a6472");
  },
  beacon: (c) => {
    roomBase(c, "#3a3a52");
    px(c, 15, 2, 4, 22, "#8a8ab8"); // spire
    px(c, 12, 24, 10, 4, "#6e6e94");
    px(c, 14, 0, 6, 4, "#ffe9a8"); // glow crown
    px(c, 16, 6, 2, 16, "#c9c9f2");
  },
};

// Fallback for anything without a bespoke tile: paneled room.
function genericTile(ctx: Ctx, color: string): void {
  roomBase(ctx, color);
  windows(ctx, color, 3);
  px(ctx, 4, 18, 26, 6, shade(color, 0.9));
}

// ---- cars, agents, sky -----------------------------------------------------

function carTexture(body: string, open: boolean): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(26, 22);
  px(ctx, 0, 0, 26, 22, "#10151d");
  px(ctx, 1, 1, 24, 20, shade(body, 0.75));
  px(ctx, 2, 2, 22, 18, body);
  px(ctx, 2, 2, 22, 2, shade(body, 1.25));
  if (open) {
    px(ctx, 3, 5, 9, 14, "#1c242f"); // doorway
    px(ctx, 14, 5, 9, 14, "#1c242f");
    px(ctx, 3, 5, 2, 14, shade(body, 1.15));
    px(ctx, 21, 5, 2, 14, shade(body, 1.15));
  } else {
    px(ctx, 4, 5, 18, 6, "#26313f"); // window strip
    px(ctx, 4, 5, 18, 2, "#4a5a6e");
    px(ctx, 12, 5, 2, 14, shade(body, 0.8)); // door seam
  }
  return c;
}

function agentTexture(color: string, frame: number): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(6, 9);
  px(ctx, 2, 0, 2, 2, "#e8d2b8"); // head
  px(ctx, 1, 2, 4, 4, color); // torso
  if (frame === 0) {
    px(ctx, 1, 6, 2, 3, "#2c3947");
    px(ctx, 3, 6, 2, 3, "#2c3947");
  } else {
    px(ctx, 0, 6, 2, 3, "#2c3947");
    px(ctx, 4, 6, 2, 3, "#2c3947");
  }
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
  generic: Texture; // fallback for ids without a bespoke tile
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
  for (const id of Object.keys(TILE_DRAW)) {
    const [c, ctx] = makeCanvas(CELL_W, CELL_H);
    TILE_DRAW[id]!(ctx, facilityColor(id));
    tiles[id] = tex(c);
  }
  // Window-light overlay for any room (drawn over the tile at night).
  const [lc, lctx] = makeCanvas(CELL_W, CELL_H);
  px(lctx, 6, 8, 6, 7, "#ffd98a");
  px(lctx, 20, 8, 6, 7, "#ffca6e");
  const windowLit = tex(lc);

  const [gc, gctx] = makeCanvas(CELL_W, CELL_H);
  genericTile(gctx, "#8a94a2");

  const agents: Texture[] = [];
  for (const color of ["#7fd88f", "#6fb3e8", "#e8c156"])
    for (let f = 0; f < 2; f++) agents.push(tex(agentTexture(color, f)));

  const far = skylineTextures(0x51ed, 320, "#232f42", "#ffd98a", 0.5);
  const near = skylineTextures(0x9a31, 420, "#1a2333", "#ffca6e", 1);

  cached = {
    tiles,
    generic: tex(gc),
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