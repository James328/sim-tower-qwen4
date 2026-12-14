import { MAX_FLOOR, MIN_FLOOR, TOWER_WIDTH } from "../sim/types";

// View maths shared by the Pixi stage (stage.ts) and the input code in
// main.ts. M8 moved all drawing into stage.ts; this module keeps only the
// coordinate conventions and camera helpers, so input maths never changes.
//
// Coordinates: worldY(floor) = -floor * CELL_H (floor 0 top edge at 0,
// up is negative). screenY = (worldY - camera.scrollY) * camera.zoom.

export const CELL_W = 34;
export const CELL_H = 30;
export const TOWER_PX_W = TOWER_WIDTH * CELL_W;
export const LABEL_W = 46; // left gutter for floor numbers

export interface Camera {
  scrollY: number; // pixels; world y at the top of the viewport
  zoom: number; // M7: scale factor (touch pinch / ctrl+wheel)
}

export interface HoverInfo {
  floor: number;
  col: number;
}

export interface DragPreview {
  col: number;
  bottom: number;
  top: number;
  ekind: "standard" | "express";
}

export interface ViewOptions {
  hover: HoverInfo | null;
  hoverValid: boolean;
  // M15: footprint of the hovered facility tool (anchor = hover cell, room
  // grows right and up). Null for non-facility tools: single-cell outline.
  hoverSize: { w: number; h: number } | null;
  drag: DragPreview | null;
  selectedUnit: number | null;
  alpha: number; // sub-tick interpolation 0..1 for car positions
  showRequests: boolean;
  heatmap: boolean; // M2 diagnostic: per-floor wait-time overlay
  evalOverlay: boolean; // M19 diagnostic: per-room tenant-satisfaction tint
  iso: boolean; // M20: isometric prototype renderer (replaces the 2D scene)
  // M11: floor band shaded when a coverage service (or maintenance hub) is
  // selected, plus the selected room cell outline.
  coverage: { lo: number; hi: number } | null;
  selectedCell: { floor: number; col: number } | null;
}

export function worldY(floor: number): number {
  return -floor * CELL_H;
}

export function screenY(camera: Camera, floor: number): number {
  return (worldY(floor) - camera.scrollY) * camera.zoom;
}

export function towerX(): number {
  return LABEL_W;
}

// Wait-heatmap colors (M2): green → yellow → red, normalized against 30 ticks
// (the same wait level that maxes out the stress term).
const HEAT_GREEN = [63, 191, 111];
const HEAT_YELLOW = [232, 193, 86];
const HEAT_RED = [224, 108, 90];

export function heatRGB(t: number): number[] {
  const mix = (a: number[], b: number[], k: number) =>
    a.map((v, i) => Math.round(v + (b[i] - v) * k));
  return t < 0.5 ? mix(HEAT_GREEN, HEAT_YELLOW, t * 2) : mix(HEAT_YELLOW, HEAT_RED, (t - 0.5) * 2);
}

// Tenant-satisfaction colors (M19): red → amber → green against the 0..100
// eval score, so 1 = fully satisfied and 0 = fully dissatisfied.
const EVAL_RED = [224, 108, 90];
const EVAL_AMBER = [232, 193, 86];
const EVAL_GREEN = [63, 191, 111];

export function evalRGB(t: number): number[] {
  const mix = (a: number[], b: number[], k: number) =>
    a.map((v, i) => Math.round(v + (b[i] - v) * k));
  return t < 0.5 ? mix(EVAL_RED, EVAL_AMBER, t * 2) : mix(EVAL_AMBER, EVAL_GREEN, (t - 0.5) * 2);
}

export function fmtWait(ticks: number): string {
  const mins = Math.round(ticks * 30);
  return mins >= 60 ? `${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, "0")}` : `${mins}m`;
}

export function clampCamera(camera: Camera, canvasH: number): void {
  const topWorld = worldY(MAX_FLOOR + 3);
  const bottomWorld = worldY(MIN_FLOOR) + CELL_H; // below deepest basement
  const minScroll = topWorld;
  const maxScroll = Math.max(minScroll, bottomWorld - canvasH / camera.zoom);
  camera.scrollY = Math.max(minScroll, Math.min(maxScroll, camera.scrollY));
}
