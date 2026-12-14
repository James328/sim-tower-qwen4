// M17: bespoke full-span art for rooms wider or taller than 1x1. The M16
// renderer repeats a cell's furniture inside a span, which reads fine for
// 1x1 rooms but shows obvious tiling in anything bigger (three chandeliers in
// a ballroom, three screens in a cinema). Each entry here is ONE hand-placed
// composition for a specific `kind:w×h` footprint, drawn in span pixel
// coordinates so furniture flows across the whole room.
//
// Coordinates: x 0..w*34-1, y 0..h*30-1 (y grows DOWN, sprite rows). Storeys
// stack bottom-up: the bottom storey occupies the last 30 rows, so its
// furniture base (top of the floor strip) sits at y = (h-1)*30 + 26; the
// storey above it at y = (h-2)*30 + 26, and so on. Chrome (outline, wall,
// trim, per-storey floor strips) is still drawn by textures.ts around these.
// Anything without an entry here falls back to the M16 per-cell repeat.

import type { Rect } from "./spriteart";

export interface SpanArt {
  wall?: string;
  floor?: string;
  b: Rect[]; // base furniture
  d: Rect[]; // day details drawn over b
  lit?: Rect[]; // night glow pass (transparent overlay texture)
}

// --- generators for repetitive runs ------------------------------------------

// Vertical seat/panel cuts across a row, every `step` px.
const cuts = (x0: number, x1: number, y: number, h: number, step: number, c: string): Rect[] => {
  const out: Rect[] = [];
  for (let x = x0; x + step <= x1; x += step) out.push([x, y, 1, h, c]);
  return out;
};

// A row of small items (duct slats, balusters) every `step` px.
const run = (x0: number, count: number, w: number, step: number, y: number, h: number, c: string): Rect[] => {
  const out: Rect[] = [];
  for (let i = 0; i < count; i++) out.push([x0 + i * step, y, w, h, c]);
  return out;
};

export const ROOM_ART: Record<string, SpanArt> = {
  // ---- 2x1 rooms (68 x 30) ---------------------------------------------------

  "shop:2x1": {
    b: [
      [3, 4, 62, 1, "#8f6a45"], // awning bar, full span
      ...run(3, 15, 4, 4, 5, 3, "#d06050").map(([x, y, w, h], i) => [x, y, w, h, i % 2 ? "#f2f2f2" : "#d06050"] as Rect),
      [6, 12, 26, 1, "#8f6a45"], [6, 18, 26, 1, "#8f6a45"], // shelf planks (left run)
      [34, 10, 8, 16, "#7a5a3a"], [34, 15, 8, 1, "#5a4228"], [34, 20, 8, 1, "#5a4228"], // centre gondola
      [46, 20, 14, 6, "#8f6a45"], [46, 20, 14, 1, "#d8c8a8"], // register counter
      [53, 17, 3, 3, "#444c59"], // register
      [1, 22, 3, 4, "#a0522d"], [1, 17, 5, 5, "#4a8a52"], // plant
    ],
    d: [
      [8, 9, 2, 3, "#e0b34a"], [12, 10, 2, 2, "#5888c8"], [16, 9, 2, 3, "#d06050"],
      [20, 10, 2, 2, "#58a868"], [24, 9, 2, 3, "#c05a8a"], [28, 10, 2, 2, "#e0b34a"],
      [8, 15, 2, 3, "#58a868"], [12, 16, 2, 2, "#e0b34a"], [16, 15, 2, 3, "#5888c8"],
      [20, 16, 2, 2, "#d06050"], [24, 15, 2, 3, "#e0b34a"], [28, 16, 2, 2, "#58a868"],
      [35, 12, 2, 3, "#d06050"], [38, 13, 2, 2, "#5888c8"], [35, 17, 2, 3, "#e0b34a"], [38, 18, 2, 2, "#58a868"],
      [54, 18, 2, 1, "#9fd8ff"], // register screen
    ],
    lit: [
      [9, 7, 18, 1, "#ffe9a8"], [7, 8, 22, 2, "rgba(255,233,168,0.2)"], // awning glow
      [35, 11, 6, 1, "#ffe9a8"], [34, 12, 8, 1, "rgba(255,233,168,0.15)"], // gondola strip light
      [54, 18, 2, 1, "#cff4ff"],
    ],
  },

  "fastfood:2x1": {
    b: [
      [3, 5, 13, 7, "#2b3440"], // menu board
      [55, 5, 10, 2, "#e0a458"], [55, 7, 10, 1, "#7a4a2e"], // burger sign
      [55, 8, 10, 1, "#57c179"], [55, 9, 10, 1, "#e0a458"],
      [20, 17, 28, 2, "#d8c8a8"], [20, 19, 28, 7, "#8f6a45"], // long counter
      [24, 13, 12, 4, "#bcd8ee"], // display case
      [41, 14, 3, 3, "#444c59"], // register
      [4, 20, 6, 1, "#e8e2d8"], [6, 21, 1, 5, "#6a4a32"], // table 1
      [2, 22, 2, 4, "#d06050"], [9, 22, 2, 4, "#d06050"], // stools
      [12, 20, 6, 1, "#e8e2d8"], [14, 21, 1, 5, "#6a4a32"], // table 2
      [11, 22, 2, 4, "#d06050"], [18, 22, 2, 4, "#d06050"],
      [57, 18, 6, 1, "#e8e2d8"], [59, 19, 1, 7, "#6a4a32"], // high table under sign
      [55, 22, 2, 4, "#d06050"], [62, 22, 2, 4, "#d06050"],
    ],
    d: [
      [4, 6, 10, 1, "#e8c156"], [4, 8, 8, 1, "#e8c156"], [4, 10, 9, 1, "#e8c156"], // menu lines
      [25, 14, 2, 2, "#e0b34a"], [28, 14, 2, 2, "#d06050"], [31, 14, 2, 2, "#57c179"], [34, 14, 2, 2, "#e0b34a"],
      [24, 13, 12, 1, "#d8ecf7"], // case sheen
      [20, 22, 28, 1, "#7a5a3a"], // counter panel line
    ],
    lit: [
      [4, 6, 10, 4, "#ffe9a8"], [2, 4, 15, 9, "rgba(255,233,168,0.2)"], // menu glow
      [54, 4, 12, 7, "rgba(224,164,88,0.3)"], [55, 5, 10, 2, "#ffe9a8"], // sign glow
      [24, 13, 12, 1, "#fff4d8"], [24, 14, 12, 3, "rgba(255,244,216,0.3)"], // case sheen
    ],
  },

  "condo:2x1": {
    b: [
      [3, 12, 3, 14, "#6a4a32"], // headboard
      [6, 16, 14, 7, "#f0ead8"], // mattress
      [9, 17, 10, 6, "#c05a4a"], // blanket
      [7, 17, 4, 3, "#ffffff"], // pillow
      [21, 20, 3, 6, "#6a4a32"], [21, 17, 3, 3, "#d8a040"], // nightstand + lamp
      [6, 26, 18, 3, "#7a4a68"], // rug
      [30, 6, 6, 5, "#8a6a48"], // picture frame
      [44, 5, 10, 9, "#6e6459"], // window frame
      [42, 15, 14, 5, "#5888c8"], [42, 20, 14, 6, "#4a6a94"], // sofa under the window
      [58, 7, 5, 19, "#8a6a48"], // book shelf
    ],
    d: [
      [45, 6, 2, 7, "#c05a4a"], [51, 6, 2, 7, "#c05a4a"], // curtains
      [47, 6, 4, 7, "#bcd8ee"], // glass between curtains
      [31, 7, 4, 3, "#58a868"], // picture art
      [44, 18, 4, 2, "#6a9ad2"], [50, 18, 4, 2, "#6a9ad2"], // sofa cushions
      [59, 8, 3, 2, "#c05a4a"], [59, 11, 3, 2, "#5888c8"], [59, 14, 3, 2, "#e0b34a"], [59, 17, 3, 2, "#58a868"], // books
      [9, 17, 10, 1, "#d87a68"], // blanket fold
    ],
    lit: [
      [20, 16, 5, 2, "#ffd76a"], [19, 18, 7, 2, "rgba(255,215,106,0.3)"], // lamp
      [47, 6, 4, 7, "#1a2438"], [48, 8, 1, 1, "#ffd76a"], [50, 10, 1, 1, "#ffd76a"], // night window + city lights
    ],
  },

  "hotel:2x1": {
    b: [
      [3, 10, 3, 16, "#6a4a32"], // headboard
      [6, 15, 16, 8, "#f4f0e4"], // king mattress
      [10, 17, 11, 6, "#b0483f"], // blanket
      [7, 16, 4, 3, "#ffffff"], [12, 16, 4, 3, "#ffffff"], // pillows
      [23, 20, 3, 6, "#6a4a32"], [23, 18, 3, 2, "#444c59"], // nightstand + phone
      [28, 8, 2, 2, "#d8a040"], // sconce
      [6, 26, 16, 3, "#8a5a68"], // rug
      [34, 6, 8, 6, "#8a6a48"], // picture frame
      [48, 8, 10, 18, "#6a4a32"], // wardrobe
      [61, 20, 4, 6, "#a0522d"], [60, 15, 6, 5, "#4a8a52"], // plant
    ],
    d: [
      [10, 17, 11, 1, "#c86858"], // blanket fold
      [35, 7, 6, 4, "#7d9ec8"], // art
      [49, 9, 4, 16, "#7a5a40"], [53, 9, 4, 16, "#7a5a40"], // wardrobe doors
      [52, 16, 1, 2, "#e8c156"], [54, 16, 1, 2, "#e8c156"], // handles
    ],
    lit: [
      [27, 7, 4, 2, "#ffd76a"], [26, 9, 6, 2, "rgba(255,215,106,0.3)"], // sconce
    ],
  },

  "medical:2x1": {
    b: [
      [8, 4, 4, 11, "#f2f2f2"], [4, 7, 12, 4, "#f2f2f2"], // cross
      [9, 5, 2, 9, "#e05a4e"], [5, 8, 10, 2, "#e05a4e"],
      [2, 15, 32, 1, "#8a94a2"], [3, 16, 3, 10, "#a8c8d8"], // curtain rail + curtain
      [6, 19, 14, 3, "#e8e2d8"], [7, 22, 12, 4, "#8a94a2"], [7, 18, 3, 2, "#ffffff"], // exam bed
      [24, 12, 14, 1, "#8a94a2"], // supply shelf
      [30, 21, 3, 5, "#556677"], // stool
      [46, 12, 10, 14, "#8a94a2"], [47, 13, 8, 5, "#2b3440"], // monitor cabinet
    ],
    d: [
      [10, 19, 6, 1, "#d8d2c8"], // sheet fold
      [25, 9, 2, 3, "#e05a4e"], [28, 10, 2, 2, "#5888c8"], [31, 9, 2, 3, "#57c179"], [34, 10, 2, 2, "#e0b34a"], // bottles
      [4, 16, 1, 10, "#8ab0c4"], // curtain fold
      [48, 15, 6, 1, "#7fd88f"], [48, 14, 1, 1, "#7fd88f"], [51, 16, 1, 1, "#7fd88f"], // ecg trace
    ],
    lit: [
      [8, 4, 4, 11, "#fff4d8"], [4, 7, 12, 4, "#fff4d8"], [3, 2, 14, 14, "rgba(255,244,216,0.18)"], // cross glow
      [47, 13, 8, 5, "#123420"], [48, 15, 6, 1, "#7fd88f"], // monitor
    ],
  },

  "parking:2x1": {
    wall: "#3a4450",
    floor: "#2c343e",
    b: [
      [32, 4, 4, 22, "#55606c"], // centre pillar
      [4, 17, 12, 5, "#7a9ab8"], [6, 13, 8, 4, "#9ab8d2"], // car 1
      [5, 22, 3, 2, "#1c242f"], [12, 22, 3, 2, "#1c242f"],
      [50, 17, 12, 5, "#a05a50"], [52, 13, 8, 4, "#b87068"], // car 2
      [51, 22, 3, 2, "#1c242f"], [58, 22, 3, 2, "#1c242f"],
      [3, 5, 24, 3, "#4a545e"], [39, 5, 24, 3, "#4a545e"], // vent ducts
    ],
    d: [
      [32, 12, 4, 3, "#e8c156"], [32, 4, 1, 22, "#66717d"], // pillar stripe + edge
      [7, 14, 2, 2, "#2b3440"], [11, 14, 2, 2, "#2b3440"], // car 1 windows
      [53, 14, 2, 2, "#2b3440"], [57, 14, 2, 2, "#2b3440"], // car 2 windows
      [4, 17, 12, 1, "#9ab8d2"], [50, 17, 12, 1, "#b87068"], // body highlights
      ...run(5, 6, 1, 4, 6, 1, "#2c343e"), ...run(41, 6, 1, 4, 6, 1, "#2c343e"), // duct slats
      [2, 26, 1, 3, "#e8e2d4"], [16, 26, 1, 3, "#e8e2d4"], [48, 26, 1, 3, "#e8e2d4"], [62, 26, 1, 3, "#e8e2d4"], // bay lines
    ],
    lit: [
      [28, 4, 12, 1, "#e8f0f8"], [27, 5, 14, 2, "rgba(232,240,248,0.2)"], // light over the pillar bay
    ],
  },

  "recycling:2x1": {
    b: [
      [4, 14, 9, 2, "#2c7a44"], [4, 16, 9, 10, "#3f9e5f"], // green bin
      [17, 14, 9, 2, "#3a5f8f"], [17, 16, 9, 10, "#4a7db8"], // blue bin
      [30, 14, 9, 2, "#a5842e"], [30, 16, 9, 10, "#c9a23e"], // yellow bin
      [44, 5, 14, 7, "#55606c"], // sign board
      [60, 10, 6, 16, "#55606c"], // chute
    ],
    d: [
      [6, 18, 3, 3, "#dcefdc"], [19, 18, 3, 3, "#dce8f4"], [32, 18, 3, 3, "#f4ecd8"], // glyphs
      [48, 6, 5, 3, "#57c179"], [49, 8, 3, 2, "#3f9e5f"], // leaf
      [60, 10, 6, 2, "#2b3440"], // chute mouth
      [4, 16, 9, 1, "#57b877"], [17, 16, 9, 1, "#5a8fc8"], [30, 16, 9, 1, "#e0b84a"], // rim lights
    ],
    lit: [
      [8, 4, 6, 1, "#ffe9a8"], [6, 5, 10, 2, "rgba(255,233,168,0.2)"],
      [6, 18, 3, 3, "#f4fff4"], [19, 18, 3, 3, "#f4faff"], [32, 18, 3, 3, "#fffcf0"], // glyph glow
    ],
  },

  "arcade:2x1": {
    b: [
      // three cabinets, left run
      ...[4, 18, 32].flatMap((x) => [
        [x, 10, 10, 16, "#3a2a4e"], // cabinet body
        [x + 1, 6, 8, 4, "#241a34"], // marquee
        [x + 2, 11, 6, 5, "#101828"], // screen bezel
        [x + 1, 17, 8, 2, "#55606c"], // control deck
        [x + 2, 16, 1, 1, "#e05a4e"], // joystick
        [x + 5, 16, 1, 1, "#e8c156"], [x + 7, 16, 1, 1, "#57c179"], // buttons
        [x, 24, 10, 2, "#241a34"], // kick plate
      ] as Rect[]),
      [46, 3, 18, 7, "#241a34"], // neon sign board
      [48, 18, 16, 2, "#d8c8a8"], [48, 20, 16, 6, "#6a4a32"], // prize counter
      [49, 14, 3, 4, "#c05a8a"], [53, 13, 4, 5, "#5888c8"], [58, 15, 3, 3, "#e0b34a"], // prizes
    ],
    d: [
      ...[4, 18, 32].flatMap((x, i) => [
        [x + 2, 11, 6, 5, ["#57c1ff", "#ff7ab8", "#7fd88f"][i] ?? "#57c1ff"], // screens
        [x + 2, 7, 6, 1, "#e8c156"], // marquee light strip
      ] as Rect[]),
      [48, 5, 14, 1, "#ff7ab8"], [48, 7, 10, 1, "#57c1ff"], // sign lettering
      [49, 21, 14, 1, "#5a4228"], // counter panel line
      [50, 15, 1, 2, "#e8a0c0"], [54, 14, 2, 2, "#88b0e0"], // prize details
    ],
    lit: [
      ...[4, 18, 32].flatMap((x, i) => [
        [x + 2, 11, 6, 5, ["#9fdcff", "#ffb0d8", "#a8f0b8"][i] ?? "#9fdcff"], // screen glow
        [x + 1, 10, 8, 7, "rgba(150,200,255,0.15)"],
      ] as Rect[]),
      [47, 4, 18, 6, "rgba(255,122,184,0.25)"], // neon halo
      [48, 5, 14, 1, "#ff9ac8"], [48, 7, 10, 1, "#8fd8ff"],
    ],
  },

  "gym:2x1": {
    floor: "#43484f", // rubber matting
    b: [
      [8, 3, 20, 1, "#cfc8ba"], [46, 3, 18, 1, "#cfc8ba"], // ceiling light strips
      [4, 5, 26, 9, "#6e7a86"], [6, 7, 22, 5, "#b8ccd8"], // mirror wall
      [5, 21, 11, 5, "#444c59"], [6, 22, 7, 3, "#2b3440"], // treadmill 1 deck + belt
      [12, 12, 2, 9, "#55606c"], [10, 10, 5, 3, "#2b3440"], // treadmill 1 upright + console
      [21, 21, 11, 5, "#444c59"], [22, 22, 7, 3, "#2b3440"], // treadmill 2
      [28, 12, 2, 9, "#55606c"], [26, 10, 5, 3, "#2b3440"],
      [36, 21, 9, 2, "#8a3a3a"], [37, 23, 1, 3, "#44444c"], [43, 23, 1, 3, "#44444c"], // bench
      [48, 9, 16, 2, "#55606c"], // weight rack bar
      ...run(49, 5, 2, 3, 12, 4, "#3a424e"), // weight plates
      [62, 16, 4, 10, "#8a94a2"], [62, 12, 4, 4, "#9fd8ff"], // water cooler
    ],
    d: [
      [8, 8, 18, 1, "#d8e8f0"], // mirror sheen
      [11, 11, 3, 1, "#7fd88f"], [27, 11, 3, 1, "#7fd88f"], // console readouts
      [6, 22, 7, 1, "#3a424e"], [22, 22, 7, 1, "#3a424e"], // belt lines
      [36, 21, 9, 1, "#a85a5a"], // bench highlight
      [62, 12, 4, 1, "#c8ecff"], // cooler highlight
      [50, 13, 1, 2, "#55606c"], [56, 13, 1, 2, "#55606c"], // plate hubs
    ],
    lit: [
      [8, 3, 20, 1, "#f0f8ff"], [7, 4, 22, 2, "rgba(240,248,255,0.2)"], // strip 1
      [46, 3, 18, 1, "#f0f8ff"], [45, 4, 20, 2, "rgba(240,248,255,0.2)"], // strip 2
      [11, 11, 3, 1, "#b0f0c0"], [27, 11, 3, 1, "#b0f0c0"], // console glow
    ],
  },

  // ---- 3x1 restaurant (102 x 30): bar left, three tables right --------------

  "restaurant:3x1": {
    b: [
      [3, 7, 20, 1, "#8f6a45"], // bar back shelf
      [3, 16, 22, 2, "#d8c8a8"], [3, 18, 22, 8, "#8f6a45"], // bar counter
      [7, 20, 3, 1, "#d06050"], [8, 21, 1, 5, "#44444c"], // stool 1
      [13, 20, 3, 1, "#d06050"], [14, 21, 1, 5, "#44444c"], // stool 2
      [19, 20, 3, 1, "#d06050"], [20, 21, 1, 5, "#44444c"], // stool 3
      ...[13, 38, 62, 86].flatMap((x) => [
        [x, 3, 1, 5, "#44444c"], [x - 2, 8, 5, 3, "#d8a040"], // pendant lamp
        [x - 5, 19, 12, 2, "#e8e2d8"], [x - 1, 21, 2, 5, "#6a4a32"], // table + pedestal
        [x - 8, 20, 2, 2, "#6a4a32"], [x - 8, 16, 1, 6, "#6a4a32"], // chairs
        [x + 6, 20, 2, 2, "#6a4a32"], [x + 7, 16, 1, 6, "#6a4a32"],
        [x - 1, 16, 1, 3, "#f0ead8"], // candle
      ] as Rect[]),
      [49, 5, 8, 6, "#8a6a48"], // wall art
    ],
    d: [
      [5, 4, 2, 3, "#57c179"], [9, 5, 2, 2, "#e0b34a"], [13, 4, 2, 3, "#c05a8a"], [17, 5, 2, 2, "#5888c8"], [20, 4, 2, 3, "#e05a4e"], // bottles
      [3, 22, 22, 1, "#7a5a3a"], // counter panel line
      ...[13, 38, 62, 86].flatMap((x) => [
        [x - 4, 17, 1, 2, "#d8e8f0"], [x + 2, 17, 1, 2, "#d8e8f0"], // glasses
      ] as Rect[]),
      [50, 6, 4, 4, "#b4552d"], // art
    ],
    lit: [
      ...[13, 38, 62, 86].flatMap((x) => [
        [x - 2, 8, 5, 3, "#ffd76a"], [x - 3, 11, 7, 2, "rgba(255,215,106,0.35)"], // lamp + halo
        [x - 1, 15, 1, 1, "#ffd76a"], // candle flame
      ] as Rect[]),
      [4, 8, 18, 1, "#ffe9a8"], [3, 9, 20, 2, "rgba(255,233,168,0.15)"], // under-shelf light
    ],
  },

  // ---- M18: 3x1 department store (102 x 30): clothing racks, gondolas, till --

  "deptstore:3x1": {
    b: [
      [5, 9, 18, 1, "#8a94a2"], // rack 1 rail
      ...run(6, 8, 1, 2, 10, 7, "#c05a8a").map(([x, y, w, h], i) => [x, y, w, h, i % 2 ? "#5888c8" : "#c05a8a"] as Rect),
      [26, 9, 16, 1, "#8a94a2"], // rack 2 rail
      ...run(27, 7, 1, 2, 10, 7, "#5888c8").map(([x, y, w, h], i) => [x, y, w, h, i % 2 ? "#e0b34a" : "#5888c8"] as Rect),
      [46, 12, 22, 1, "#8f6a45"], [46, 17, 22, 1, "#8f6a45"], [46, 22, 22, 1, "#8f6a45"], // gondola shelves
      [46, 12, 1, 14, "#6e5232"], [67, 12, 1, 14, "#6e5232"], // gondola uprights
      [74, 18, 12, 2, "#d8c8a8"], [74, 20, 12, 6, "#8f6a45"], // checkout counter
      [80, 15, 3, 3, "#444c59"], // register
      [76, 3, 22, 6, "#b03a48"], // sale banner
      [1, 22, 3, 4, "#a0522d"], [0, 17, 5, 5, "#4a8a52"], // plant, left
      [92, 21, 3, 5, "#a0522d"], [91, 16, 5, 5, "#4a8a52"], // plant, right
    ],
    d: [
      ...run(48, 4, 2, 3, 13, 3, "#e0b34a"), ...run(61, 3, 2, 3, 13, 3, "#58a868"), // goods, top shelf
      ...run(48, 4, 2, 3, 18, 3, "#5888c8"), ...run(61, 3, 2, 3, 18, 3, "#c05a8a"), // goods, mid shelf
      [78, 4, 14, 1, "#f2f2f2"], [78, 6, 9, 1, "#f2f2f2"], // banner lettering
      [81, 15, 1, 1, "#9fd8ff"], // register screen
      [74, 22, 12, 1, "#7a5a3a"], // counter panel line
      [6, 10, 8, 1, "#d888b0"], [27, 10, 6, 1, "#88b0e0"], // rack rail highlights
    ],
    lit: [
      [76, 3, 22, 6, "rgba(255,170,170,0.18)"], // banner glow
      [78, 4, 14, 1, "#ffd8d8"], [78, 6, 9, 1, "#ffd8d8"],
      [47, 11, 20, 1, "#ffe9a8"], [46, 12, 22, 2, "rgba(255,233,168,0.15)"], // gondola strip light
      [81, 15, 1, 1, "#cff4ff"],
    ],
  },

  // ---- cinema 3x2 (102 x 60): screen upstairs, seats downstairs --------------

  "cinema:3x2": {
    wall: "#2a2430",
    floor: "#3a3040",
    b: [
      [4, 3, 94, 1, "#e8c156"], // marquee strip
      [12, 6, 78, 18, "#1a1620"], [14, 8, 74, 14, "#cfe8ff"], // big screen
      [3, 8, 7, 14, "#1a1620"], [92, 8, 7, 14, "#1a1620"], // speaker stacks
      [12, 44, 78, 4, "#a03a50"], [14, 48, 74, 8, "#802a40"], // seat rows (base y=56)
      [86, 42, 12, 14, "#d06050"], // popcorn cart
      [87, 39, 10, 3, "#f4ecd8"], // popcorn overflow
    ],
    d: [
      [18, 10, 8, 6, "#9fc0e0"], [32, 12, 10, 6, "#7fa8d0"], [48, 10, 8, 6, "#9fc0e0"],
      [62, 12, 10, 6, "#7fa8d0"], [76, 10, 8, 6, "#9fc0e0"], // film on screen
      [14, 8, 74, 1, "#e8f4ff"], // screen sheen
      ...[4, 93].flatMap((x) => [[x + 1, 10, 5, 2, "#2b3440"], [x + 1, 14, 5, 2, "#2b3440"], [x + 1, 18, 5, 2, "#2b3440"]] as Rect[]), // speaker grilles
      ...cuts(16, 90, 44, 4, 6, "#802a40"), ...cuts(18, 88, 48, 8, 6, "#6a2030"), // seat divisions
      [49, 44, 4, 12, "#3a3040"], [50, 54, 2, 1, "#ffd76a"], // centre aisle + step light
      [10, 32, 8, 10, "#8a6a48"], [30, 32, 8, 10, "#8a6a48"], [64, 32, 8, 10, "#8a6a48"], // wall posters
      [46, 32, 10, 3, "#3f9e5f"], // exit sign over the aisle
      [88, 43, 2, 13, "#f2f2f2"], [92, 43, 2, 13, "#f2f2f2"], // cart stripes
      [86, 42, 12, 2, "#e8c156"], // cart counter top
    ],
    lit: [
      [10, 4, 82, 22, "rgba(200,235,255,0.16)"], // screen glow
      [14, 8, 74, 14, "#e8f6ff"],
      [18, 10, 8, 6, "#bfe0ff"], [32, 12, 10, 6, "#9fc8e8"], [48, 10, 8, 6, "#bfe0ff"],
      [62, 12, 10, 6, "#9fc8e8"], [76, 10, 8, 6, "#bfe0ff"],
      [4, 3, 94, 1, "#ffe9a8"], // marquee
      [86, 38, 12, 4, "rgba(255,233,168,0.3)"], // cart lamp
    ],
  },

  // ---- ballroom 3x2 (102 x 60): balcony upstairs, hall downstairs ------------

  "ballroom:3x2": {
    wall: "#3a2838",
    floor: "#6a4530",
    b: [
      [2, 3, 98, 1, "#e8c156"], // gold cornice
      [5, 4, 3, 52, "#8a6a7a"], [94, 4, 3, 52, "#8a6a7a"], // mirrored columns, both floors
      [9, 18, 84, 1, "#c8a13a"], // balcony rail
      ...run(11, 21, 1, 4, 19, 6, "#8a6a7a"), // balusters
      [9, 25, 84, 1, "#8a6a7a"], // rail base
      [50, 4, 2, 5, "#c8a13a"], [44, 9, 14, 3, "#e8c156"], // upper chandelier
      [20, 8, 2, 3, "#d8a040"], [80, 8, 2, 3, "#d8a040"], // upper sconces
      [50, 29, 2, 5, "#c8a13a"], [44, 34, 14, 3, "#e8c156"], // lower chandelier
      [30, 32, 2, 3, "#d8a040"], [70, 32, 2, 3, "#d8a040"], // lower sconces
      [10, 47, 14, 6, "#23232c"], [10, 47, 14, 1, "#3a3a46"], // grand piano
      [26, 44, 66, 12, "#9a6a40"], // parquet dance floor (base y=56)
    ],
    d: [
      ...[45, 47, 49, 51, 53, 55].map((x) => [x, 12, 1, 2, "#ffe9a8"] as Rect), // upper crystals
      ...[45, 47, 49, 51, 53, 55].map((x) => [x, 37, 1, 2, "#ffe9a8"] as Rect), // lower crystals
      [6, 6, 1, 48, "#a88a9a"], [95, 6, 1, 48, "#a88a9a"], // column sheen
      [26, 47, 66, 1, "#b8865a"], [26, 51, 66, 1, "#b8865a"], // parquet planks
      [26, 49, 66, 1, "#7a5230"], [26, 53, 66, 1, "#7a5230"],
      ...cuts(30, 92, 44, 12, 8, "#8a5a34"), // floorboard seams
      [11, 50, 12, 1, "#e8e2d8"], // piano keys
      [19, 7, 4, 1, "#ffd76a"], [79, 7, 4, 1, "#ffd76a"], [29, 31, 4, 1, "#ffd76a"], [69, 31, 4, 1, "#ffd76a"], // sconce flames
    ],
    lit: [
      [40, 6, 22, 10, "rgba(255,220,140,0.18)"], [44, 9, 14, 3, "#ffdf8a"], // upper chandelier
      ...[45, 47, 49, 51, 53, 55].map((x) => [x, 12, 1, 2, "#fff3c0"] as Rect),
      [40, 31, 22, 10, "rgba(255,220,140,0.18)"], [44, 34, 14, 3, "#ffdf8a"], // lower chandelier
      ...[45, 47, 49, 51, 53, 55].map((x) => [x, 37, 1, 2, "#fff3c0"] as Rect),
      [2, 3, 98, 1, "#ffe9a8"], // cornice glint
      [18, 6, 6, 6, "rgba(255,215,106,0.25)"], [78, 6, 6, 6, "rgba(255,215,106,0.25)"], // upper sconce halos
      [28, 30, 6, 6, "rgba(255,215,106,0.25)"], [68, 30, 6, 6, "rgba(255,215,106,0.25)"], // lower sconce halos
      [26, 44, 66, 12, "rgba(255,215,130,0.12)"], // floor bounce
    ],
  },
};