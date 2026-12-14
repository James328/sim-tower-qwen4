// Flat-vector palette for the tower view. One entry per FacilityDef.color key
// plus structural colors. Kept deliberately simple: solid fills, no gradients.

export const PALETTE: Record<string, string> = {
  office: "#5b8dbe",
  condo: "#e0a458",
  shop: "#c96f9e",
  fastfood: "#d96a4a",
  restaurant: "#b4552d",
  hotel: "#7d6bb5",
  cinema: "#4a7d6b",
  ballroom: "#c9a24a",
  lobby: "#8fa6b8",
  skylobby: "#6f8ca8",
  medical: "#4a9e8e",
  parking: "#7a8a99",
  security: "#556677",
  cleaning: "#9aa88f",
  maintenance: "#8a7a5a",
  recycling: "#5e9e5e",
  solar: "#d4a72c",
  vgarden: "#71c171",
  waterrec: "#58a6d6",
  wasteproc: "#96a84a",
  cafe: "#7a4a32",
  arcade: "#a04fc4",
  gym: "#2f9aa8",
  deptstore: "#b03a48",
  escalator: "#a8935e",
  elevator: "#3d4a5c",
  express: "#2d3a4c",
  beacon: "#e8c156",
};

export const STRUCT = {
  skyTop: "#16202e",
  skyBottom: "#2a3a52",
  ground: "#3a4436",
  basement: "#242a33",
  slab: "#2e3947",
  slabEdge: "#232d3a",
  shaft: "#1c242f",
  shaftLine: "#39485c",
  car: "#d8dee6",
  carLoaded: "#f0c860",
  text: "#e8edf2",
  textDim: "#9fb0c0",
  hoverOk: "#7fd88f",
  hoverBad: "#e06c5a",
  preview: "#6fb3e8",
  glow: "#ffe9a8",
};

// M21 CAD view: line art on cyanotype paper. Neutral hues keep it readable
// with the colour-blind palette too (the view is strokes, not fills).
export const CAD = {
  paper: "#0e2f4e",
  grid: "#174066",
  line: "#bfe3ff",
  dim: "#5d87ab",
  accent: "#7fd8ff",
  text: "#d9f0ff",
};

export function facilityColor(id: string): string {
  return (colorBlind ? PALETTE_CB : PALETTE)[id] ?? "#888888";
}

// M7 accessibility: colour-blind-safe variant (Okabe-Ito hues). Cells also
// carry letter glyphs, so colour is a secondary cue either way.
const PALETTE_CB: Record<string, string> = {
  office: "#0072B2",
  condo: "#E69F00",
  shop: "#CC79A7",
  fastfood: "#D55E00",
  restaurant: "#882255",
  hotel: "#56B4E9",
  cinema: "#009E73",
  ballroom: "#F0E442",
  lobby: "#999999",
  skylobby: "#6699CC",
  medical: "#009E73",
  parking: "#777777",
  security: "#555555",
  cleaning: "#AA9955",
  maintenance: "#B66700",
  recycling: "#009E73",
  solar: "#F0E442",
  vgarden: "#009E73",
  waterrec: "#56B4E9",
  wasteproc: "#AA9955",
  escalator: "#CC79A7",
  elevator: "#3D4A5C",
  express: "#2D3A4C",
  beacon: "#F0E442",
};

let colorBlind = false;

export function setColorBlind(on: boolean): void {
  colorBlind = on;
}

export function isColorBlind(): boolean {
  return colorBlind;
}

// Darken/lighten a hex color by a factor (used for cell shading).
export function shade(hex: string, factor: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.max(0, Math.round(((n >> 16) & 255) * factor)));
  const g = Math.min(255, Math.max(0, Math.round(((n >> 8) & 255) * factor)));
  const b = Math.min(255, Math.max(0, Math.round((n & 255) * factor)));
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}
