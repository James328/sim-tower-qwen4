import { def } from "../sim/defs";
import { MAX_FLOOR, MIN_FLOOR, TOWER_WIDTH, type GameState } from "../sim/types";
import { PALETTE, STRUCT, facilityColor, shade } from "./palette";

// Canvas renderer: flat vector tower view with a vertical camera.
// Coordinates: worldY(floor) = -floor * CELL_H (floor 0 top edge at 0,
// up is negative). screenY = worldY - camera.scrollY.

export const CELL_W = 34;
export const CELL_H = 30;
export const TOWER_PX_W = TOWER_WIDTH * CELL_W;
export const LABEL_W = 46; // left gutter for floor numbers

export interface Camera {
  scrollY: number; // pixels; world y at the top of the viewport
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
  drag: DragPreview | null;
  selectedUnit: number | null;
  alpha: number; // sub-tick interpolation 0..1 for car positions
  showRequests: boolean;
}

export function worldY(floor: number): number {
  return -floor * CELL_H;
}

export function screenY(camera: Camera, floor: number): number {
  return worldY(floor) - camera.scrollY;
}

export function towerX(): number {
  return LABEL_W;
}

export function clampCamera(camera: Camera, canvasH: number): void {
  const topWorld = worldY(MAX_FLOOR + 3);
  const bottomWorld = worldY(MIN_FLOOR) + CELL_H; // below deepest basement
  const minScroll = topWorld;
  const maxScroll = Math.max(minScroll, bottomWorld - canvasH);
  camera.scrollY = Math.max(minScroll, Math.min(maxScroll, camera.scrollY));
}

export function drawTower(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  camera: Camera,
  view: ViewOptions,
  canvasW: number,
  canvasH: number,
): void {
  // Sky.
  const grad = ctx.createLinearGradient(0, 0, 0, canvasH);
  grad.addColorStop(0, STRUCT.skyTop);
  grad.addColorStop(1, STRUCT.skyBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvasW, canvasH);

  const x0 = towerX();
  const groundY = screenY(camera, 0) + CELL_H; // street level
  if (groundY < canvasH) {
    ctx.fillStyle = STRUCT.ground;
    ctx.fillRect(0, groundY, canvasW, canvasH - groundY);
  }
  if (screenY(camera, MIN_FLOOR) > 0) {
    ctx.fillStyle = STRUCT.basement;
    ctx.fillRect(0, Math.max(0, screenY(camera, MIN_FLOOR - 1)), canvasW, canvasH);
  }

  // Floors, top to bottom.
  const firstVisible = Math.min(MAX_FLOOR + 3, Math.ceil(-camera.scrollY / CELL_H) + 1);
  const lastVisible = Math.max(MIN_FLOOR - 1, Math.floor(-(canvasH + camera.scrollY) / CELL_H) - 1);
  for (let n = firstVisible; n >= lastVisible; n--) {
    const y = screenY(camera, n);
    if (y > canvasH || y + CELL_H < 0) continue;
    drawFloor(ctx, state, view, n, y, x0);
  }

  // Elevator cars on top of everything structural.
  for (const u of state.units) {
    const sx = x0 + u.col * CELL_W;
    // shaft highlight when selected
    if (view.selectedUnit === u.id) {
      ctx.strokeStyle = STRUCT.preview;
      ctx.lineWidth = 2;
      ctx.strokeRect(sx - 1, screenY(camera, u.top) - 1, CELL_W + 2, (u.top - u.bottom + 1) * CELL_H + 2);
    }
    for (const car of u.cars) {
      const p = car.prevPos + (car.pos - car.prevPos) * view.alpha;
      const cy = screenY(camera, p);
      if (cy > canvasH || cy + CELL_H < 0) continue;
      drawCar(ctx, sx, cy, car.load > 0, u.kind === "express");
    }
  }

  // Drag preview for elevator placement.
  if (view.drag) {
    const sx = x0 + view.drag.col * CELL_W;
    const top = Math.min(view.drag.bottom, view.drag.top);
    const bot = Math.max(view.drag.bottom, view.drag.top);
    ctx.fillStyle = view.drag.ekind === "express" ? "rgba(232,193,86,0.35)" : "rgba(111,179,232,0.35)";
    ctx.fillRect(sx, screenY(camera, bot), CELL_W, (bot - top + 1) * CELL_H);
    ctx.strokeStyle = STRUCT.preview;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(sx, screenY(camera, bot), CELL_W, (bot - top + 1) * CELL_H);
  }

  // Hover highlight.
  if (view.hover) {
    const sx = x0 + view.hover.col * CELL_W;
    const sy = screenY(camera, view.hover.floor);
    ctx.strokeStyle = view.hoverValid ? STRUCT.hoverOk : STRUCT.hoverBad;
    ctx.lineWidth = 2;
    ctx.strokeRect(sx + 1, sy + 1, CELL_W - 2, CELL_H - 2);
  }
}

function drawFloor(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  view: ViewOptions,
  n: number,
  y: number,
  x0: number,
): void {
  const floor = state.floors[n];
  // Slab.
  ctx.fillStyle = n < 0 ? shade(STRUCT.slab, 0.75) : STRUCT.slab;
  ctx.fillRect(x0, y + CELL_H - 3, TOWER_PX_W, 3);

  // Floor label.
  ctx.fillStyle = STRUCT.textDim;
  ctx.font = "11px monospace";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  ctx.fillText(String(n), x0 - 8, y + CELL_H / 2);

  if (!floor) return;

  for (let c = 0; c < TOWER_WIDTH; c++) {
    const id = floor.cells[c];
    if (!id) continue;
    const d = def(id);
    const sx = x0 + c * CELL_W;
    ctx.fillStyle = facilityColor(id);
    ctx.fillRect(sx + 1, y + 2, CELL_W - 2, CELL_H - 5);
    ctx.fillStyle = shade(facilityColor(id), 1.25);
    ctx.fillRect(sx + 1, y + 2, CELL_W - 2, 3);
    if (d.glyph) {
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.font = "bold 14px monospace";
      ctx.textAlign = "center";
      ctx.fillText(d.glyph, sx + CELL_W / 2, y + CELL_H / 2);
    }
    if (id === "beacon") {
      ctx.fillStyle = STRUCT.glow;
      ctx.fillRect(sx + CELL_W / 2 - 2, y - 6, 4, 8);
    }
  }

  // Shaft columns crossing this floor.
  for (const u of state.units) {
    if (n >= u.bottom && n <= u.top) {
      const sx = x0 + u.col * CELL_W;
      ctx.fillStyle = STRUCT.shaft;
      ctx.fillRect(sx + 2, y, CELL_W - 4, CELL_H);
      ctx.strokeStyle = STRUCT.shaftLine;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx + CELL_W / 2, y);
      ctx.lineTo(sx + CELL_W / 2, y + CELL_H);
      ctx.stroke();
    }
  }

  // Waiting-passenger indicators.
  if (view.showRequests) {
    const req = state.requests[n];
    if (req) {
      let rx = x0 + TOWER_PX_W + 6;
      const upCount = req.up.reduce((a, t) => a + t.count, 0);
      const downCount = req.down.reduce((a, t) => a + t.count, 0);
      ctx.font = "10px monospace";
      ctx.textAlign = "left";
      if (upCount > 0) {
        ctx.fillStyle = "#7fd88f";
        ctx.fillText(`▲${upCount}`, rx, y + CELL_H / 2 - 6);
        rx += 34;
      }
      if (downCount > 0) {
        ctx.fillStyle = "#e8a15a";
        ctx.fillText(`▼${downCount}`, rx, y + CELL_H / 2 + 6);
      }
    }
  }
}

function drawCar(ctx: CanvasRenderingContext2D, sx: number, sy: number, loaded: boolean, express: boolean): void {
  const w = CELL_W - 8;
  const h = CELL_H - 8;
  const x = sx + 4;
  const y = sy + 4;
  ctx.fillStyle = express ? "#e8c156" : loaded ? STRUCT.carLoaded : STRUCT.car;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.fillRect(x + 2, y + 2, w - 4, 2); // window strip
  ctx.strokeStyle = "rgba(0,0,0,0.5)";
  ctx.lineWidth = 1;
  ctx.strokeRect(x, y, w, h);
}

export { PALETTE };
