// M8: PixiJS stage. Replaces the flat canvas2d renderer with a sprite scene:
// procedural pixel-art tiles, parallax skyline, day/night cycle with lit
// windows, drifting clouds, animated elevator doors and sprite agents.
//
// The sim is untouched: this module only reads GameState and the agent layer.
// World coordinates keep the old convention — worldY(floor) = -floor*CELL_H —
// and the world container applies scroll + zoom, so input maths in main.ts is
// unchanged. Sky, skyline and clouds live in screen space and are repositioned
// from the camera every frame.

import { Application, Container, Graphics, Sprite, Text } from "pixi.js";
import type { AgentLayer } from "../sim/agents";
import { roomEval } from "../sim/eval";
import { roomAt } from "../sim/rooms";
import { computeDemand, type DemandReport } from "../sim/tenants";
import { weatherOf } from "../sim/weather";
import { MAX_FLOOR, MIN_FLOOR, dayOf, type GameState } from "../sim/types";
import { def } from "../sim/defs";
import { CAD, STRUCT, shade } from "./palette";
import { buildTextures, type Textures } from "./textures";
import {
  CELL_H,
  CELL_W,
  LABEL_W,
  TOWER_PX_W,
  fmtWait,
  heatRGB,
  evalRGB,
  worldY,
  type Camera,
  type ViewOptions,
} from "./renderer";

export interface StageFrame {
  state: GameState;
  camera: Camera;
  view: ViewOptions;
  agents: AgentLayer;
  dtSec: number;
  motion: boolean; // false when reduced-motion: freeze clouds and agent frames
  w: number; // viewport CSS px
  h: number;
}

interface FloorRec {
  root: Container; // tiles, slab, shafts (floorsC, below the night tint)
  top: Container; // labels, lit windows, heatmap, requests (aboveC)
  slab: Graphics; // visible only on built floors — empty air gets no slab
  rooms: Sprite[]; // room-span sprites anchored on this floor (growing pool)
  roomLits: Sprite[]; // night-glow overlays, same indexing as rooms
  shaftG: Graphics;
  label: Text;
  labelLight: boolean | null; // dark labels by day, pale at night
  heatG: Graphics;
  heatText: Text;
  evalG: Graphics; // M19: per-room satisfaction tint spans
  reqUp: Text;
  reqDown: Text;
  hash: string;
}

const hex = (s: string): number => parseInt(s.slice(1), 16);

const shadeNum = (color: number, factor: number): number =>
  parseInt(shade(`#${color.toString(16).padStart(6, "0")}`, factor).slice(1), 16);

// Night factor from the in-game hour: full dark 21:00–05:00, ramps at dusk
// (19→21) and dawn (05→07). The clock starts at 06:00, 30 min per tick.
export function nightFactor(state: GameState): number {
  const mins = (state.tick % 48) * 30;
  const h = (6 + mins / 60) % 24;
  if (h >= 21 || h < 5) return 1;
  if (h >= 19) return (h - 19) / 2;
  if (h < 7) return 1 - (h - 5) / 2;
  return 0;
}

// Deterministic per-cell "is this window lit at night" hash (visual only).
function litHash(seed: number, floor: number, col: number): number {
  let h = (seed >>> 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (floor + 128), 2654435761) >>> 0;
  h = Math.imul(h ^ (col + 7), 1597334677) >>> 0;
  return (h ^ (h >>> 13)) >>> 0;
}

const CLOUDS = [
  { x: 80, y: 42, s: 1.0, v: 7 },
  { x: 430, y: 96, s: 0.7, v: 11 },
  { x: 770, y: 30, s: 1.3, v: 5 },
  { x: 1120, y: 124, s: 0.85, v: 9 },
];

const MONO = { fontFamily: "monospace" } as const;

export class Stage {
  private app: Application | null = null;

  // M22: the live canvas, for photo-mode snapshots and clip recording.
  canvasEl(): HTMLCanvasElement | null {
    return this.app ? (this.app.canvas as HTMLCanvasElement) : null;
  }
  private tex: Textures | null = null;
  ready = false;

  // Screen-space backdrop (sky, stars, clouds, skyline, ground) — under world.
  private skyC = new Container();
  private skyDay = new Sprite();
  private skyNight = new Sprite();
  private stars = new Sprite();
  private cloudSprites: Sprite[] = [];
  private cloudT = 0;
  private skyFar: [Sprite, Sprite][] = []; // [body, windows] pairs, two copies
  private skyNear: [Sprite, Sprite][] = [];
  private soil = new Sprite(); // street soil under the horizon
  private groundG = new Graphics();

  // World container: scale = zoom, position.y = -scrollY * zoom.
  private world = new Container();
  private floorsC = new Container();
  private tintG = new Graphics();
  private aboveC = new Container();
  private carsC = new Container();
  private agentsC = new Container();
  private overlayC = new Container();
  // M21 CAD view: screen-space paper plus world-space line art that shares the
  // 2D world transform, so pan/zoom maths stay identical between views.
  private cadPaperG = new Graphics();
  private cadC = new Container();
  private cadG = new Graphics();
  private cadPool: Text[] = [];
  private cadTitle: Text | null = null;

  private floorRecs = new Map<number, FloorRec>();
  private carPools = new Map<number, Sprite[]>();
  private agentSprites: Sprite[] = [];
  private selUnitG = new Graphics();

  // M14 weather overlay (screen space, above the tower): tint, rain/snow,
  // storm flashes. Positions are deterministic functions of index + time.
  private wxG = new Graphics();
  private wxT = 0;

  // Heatmap legend (screen space).
  private legendC = new Container();

  async init(wrap: HTMLElement, w: number, h: number, dpr: number): Promise<void> {
    const app = new Application();
    await app.init({
      width: w,
      height: h,
      resolution: dpr,
      autoDensity: true,
      antialias: false, // pixel art stays crisp
      // M22: keep the framebuffer so canvas.toBlob (photo mode) and
      // captureStream clips always see the last drawn frame.
      preserveDrawingBuffer: true,
      background: hex(STRUCT.skyTop),
      preference: "webgl",
    });
    this.app = app;
    this.tex = buildTextures();
    const cv = app.canvas;
    cv.id = "game";
    cv.style.cssText = "position:absolute;inset:0;display:block;touch-action:none;cursor:crosshair";
    wrap.appendChild(cv);

    // Backdrop, painted back to front.
    this.skyDay.texture = this.tex.skyDay;
    this.skyNight.texture = this.tex.skyNight;
    this.stars.texture = this.tex.stars;
    this.skyC.addChild(this.skyDay, this.skyNight, this.stars);
    for (const c of CLOUDS) {
      const s = new Sprite(this.tex.cloud);
      s.scale.set(c.s);
      this.cloudSprites.push(s);
      this.skyC.addChild(s);
    }
    for (let i = 0; i < 2; i++) {
      const fb = new Sprite(this.tex.skylineFar.body);
      const fw = new Sprite(this.tex.skylineFar.win);
      const nb = new Sprite(this.tex.skylineNear.body);
      const nw = new Sprite(this.tex.skylineNear.win);
      this.skyFar.push([fb, fw]);
      this.skyNear.push([nb, nw]);
      this.skyC.addChild(fb, fw, nb, nw);
    }
    this.soil.texture = this.tex.soil;
    this.skyC.addChild(this.soil, this.groundG);

    // World layers, bottom to bottom→top: floors, night tint, above-tint
    // details, cars, agents, interaction overlays.
    this.world.addChild(this.floorsC, this.tintG, this.aboveC, this.carsC, this.agentsC, this.overlayC);
    this.overlayC.addChild(this.selUnitG);
    this.cadC.addChild(this.cadG);
    this.cadC.visible = false;
    this.cadTitle = new Text({ text: "", style: { ...MONO, fontSize: 11, fill: hex(CAD.dim) } });
    this.cadTitle.anchor.set(1, 1);
    this.cadTitle.visible = false;
    app.stage.addChild(
      this.skyC,
      this.cadPaperG,
      this.world,
      this.cadC,
      this.cadTitle,
      this.wxG,
      this.legendC,
    );
    this.ready = true;
  }

  resize(w: number, h: number, dpr: number): void {
    if (!this.app) return;
    this.app.renderer.resize(w, h, dpr);
  }

  // Colour-blind toggle swapped the texture set: floor recs hold baked
  // sprites, so drop them; everything else re-reads this.tex next frame.
  private retexture(): void {
    for (const rec of this.floorRecs.values()) {
      rec.root.destroy({ children: true });
      rec.top.destroy({ children: true });
    }
    this.floorRecs.clear();
    this.tex = buildTextures();
    if (!this.tex) return;
    this.skyDay.texture = this.tex.skyDay;
    this.skyNight.texture = this.tex.skyNight;
    this.stars.texture = this.tex.stars;
    this.soil.texture = this.tex.soil;
    for (const s of this.cloudSprites) s.texture = this.tex.cloud;
    for (const [fb, fw] of this.skyFar) {
      fb.texture = this.tex.skylineFar.body;
      fw.texture = this.tex.skylineFar.win;
    }
    for (const [nb, nw] of this.skyNear) {
      nb.texture = this.tex.skylineNear.body;
      nw.texture = this.tex.skylineNear.win;
    }
  }

  render(f: StageFrame): void {
    if (!this.app || !this.tex) return;
    if (buildTextures() !== this.tex) this.retexture();
    const tex = this.tex!;
    const { state, camera } = f;
    const nf = nightFactor(state);

    this.updateSky(f, nf);

    // M21: the CAD view swaps the whole 2D scene for blueprint line art.
    this.cadC.visible = f.view.cad;
    this.world.visible = !f.view.cad;
    if (this.cadTitle) this.cadTitle.visible = f.view.cad;
    this.cadPaperG.clear();
    if (f.view.cad) {
      this.updateCad(f);
      this.updateWeather(f);
      this.updateLegend(f);
      return;
    }

    // World transform: screen = (worldY - scrollY) * zoom.
    this.world.scale.set(camera.zoom);
    this.world.position.set(0, -camera.scrollY * camera.zoom);

    // Visible floor range (world coords, zoom-independent).
    const worldTop = camera.scrollY;
    const worldBottom = camera.scrollY + f.h / camera.zoom;
    const first = Math.min(MAX_FLOOR + 3, Math.ceil(-worldTop / CELL_H) + 1);
    const last = Math.max(MIN_FLOOR - 1, Math.floor(-worldBottom / CELL_H) - 1);

    // M19: the eval overlay needs one demand report shared across floors.
    const demand = f.view.evalOverlay ? computeDemand(state) : null;

    const seen = new Set<number>();
    for (let n = first; n >= last; n--) {
      const rec = this.floorRec(n);
      this.updateFloor(rec, f, n, nf, tex, demand);
      rec.root.visible = true;
      rec.top.visible = true;
      seen.add(n);
    }
    for (const [n, rec] of this.floorRecs) {
      if (!seen.has(n)) {
        rec.root.visible = false;
        rec.top.visible = false;
      }
    }

    // Night tint across the built tower block (lit windows draw above it).
    // Clamped to the built floors so open sky never shows a hard tint edge.
    this.tintG.clear();
    if (nf > 0.01) {
      let maxBuilt = MIN_FLOOR - 1;
      let minBuilt = MAX_FLOOR + 1;
      for (let n = MIN_FLOOR; n <= MAX_FLOOR; n++) {
        if (state.floors[n]) {
          if (n > maxBuilt) maxBuilt = n;
          if (n < minBuilt) minBuilt = n;
        }
      }
      if (maxBuilt >= minBuilt) {
        this.tintG
          .rect(LABEL_W, worldY(maxBuilt + 1), TOWER_PX_W, (maxBuilt - minBuilt + 1) * CELL_H)
          .fill({ color: 0x0a1220, alpha: nf * 0.42 });
      }
    }

    this.updateCars(f, tex);
    this.updateAgents(f);
    this.updateWeather(f);
    this.updateOverlay(f);
    this.updateLegend(f);
  }

  // M21 CAD view: a line-art elevation on blueprint paper. Everything derives
  // from state (floors, room spans, shafts, car positions) — no new sim data —
  // and the world transform matches the 2D scene so pan/zoom behave the same.
  private updateCad(f: StageFrame): void {
    const { state, camera } = f;
    const g = this.cadG;
    g.clear();
    this.cadPaperG.rect(0, 0, f.w, f.h).fill({ color: hex(CAD.paper) });

    this.cadC.scale.set(camera.zoom);
    this.cadC.position.set(0, -camera.scrollY * camera.zoom);

    let maxBuilt = MIN_FLOOR - 1;
    let minBuilt = MAX_FLOOR + 1;
    for (let n = MIN_FLOOR; n <= MAX_FLOOR; n++) {
      if (state.floors[n]) {
        if (n > maxBuilt) maxBuilt = n;
        if (n < minBuilt) minBuilt = n;
      }
    }

    // Faint one-cell reference grid over the visible floor range.
    const worldTop = camera.scrollY;
    const worldBottom = camera.scrollY + f.h / camera.zoom;
    const first = Math.min(MAX_FLOOR + 3, Math.ceil(-worldTop / CELL_H) + 1);
    const last = Math.max(MIN_FLOOR - 1, Math.floor(-worldBottom / CELL_H) - 1);
    for (let n = last; n <= first; n++) {
      g.moveTo(LABEL_W, worldY(n)).lineTo(LABEL_W + TOWER_PX_W, worldY(n));
    }
    for (let c = 0; c <= TOWER_PX_W / CELL_W; c += 5) {
      g.moveTo(LABEL_W + c * CELL_W, worldY(first)).lineTo(LABEL_W + c * CELL_W, worldY(last));
    }
    g.stroke({ width: 1, color: hex(CAD.grid), alpha: 0.5 });

    if (maxBuilt >= minBuilt) {
      // Tower envelope and floor boundary lines.
      g.rect(LABEL_W, worldY(maxBuilt + 1), TOWER_PX_W, (maxBuilt - minBuilt + 1) * CELL_H);
      g.stroke({ width: 1.5, color: hex(CAD.line) });
      for (let n = minBuilt; n <= maxBuilt; n++) {
        g.moveTo(LABEL_W, worldY(n)).lineTo(LABEL_W + TOWER_PX_W, worldY(n));
      }
      g.stroke({ width: 1, color: hex(CAD.dim), alpha: 0.7 });

      // Shafts as outlined cores with live car positions as filled blocks.
      for (const u of state.units) {
        const x = LABEL_W + u.col * CELL_W;
        g.rect(x, worldY(u.top + 1), CELL_W, (u.top - u.bottom + 1) * CELL_H);
        g.stroke({ width: 1, color: hex(CAD.accent), alpha: 0.8 });
        for (const car of u.cars) {
          g.rect(x + 3, worldY(car.pos + 0.5) - 5, CELL_W - 6, 10).fill({
            color: hex(CAD.accent),
            alpha: 0.85,
          });
        }
      }

      // Room spans: one outline per span (the 2D continuous-span reading) with
      // the facility glyph centred, like the letters on 2D cells.
      let ti = 0;
      for (const r of state.rooms ?? []) {
        const x = LABEL_W + r.col * CELL_W;
        const y = worldY(r.floor + 1);
        g.rect(x, y, r.w * CELL_W, CELL_H);
        g.stroke({ width: 1.25, color: hex(CAD.line) });
        this.cadText(ti++, def(r.kind).glyph, x + (r.w * CELL_W) / 2, y + CELL_H / 2, CAD.text, 10, 0.5, 0.5);
      }
      for (let n = minBuilt; n <= maxBuilt; n++) {
        this.cadText(ti++, String(n), LABEL_W - 6, worldY(n) - CELL_H / 2, CAD.dim, 9, 1, 0.5);
      }
      // Dimension line under the tower, ticks every five cells.
      const y = worldY(minBuilt) + 12;
      g.moveTo(LABEL_W, y).lineTo(LABEL_W + TOWER_PX_W, y);
      for (let c = 0; c <= TOWER_PX_W / CELL_W; c += 5) {
        g.moveTo(LABEL_W + c * CELL_W, y - 3).lineTo(LABEL_W + c * CELL_W, y + 3);
      }
      g.stroke({ width: 1, color: hex(CAD.dim) });
      this.cadText(
        ti++,
        `${TOWER_PX_W / CELL_W} CELLS`,
        LABEL_W + TOWER_PX_W / 2,
        y + 7,
        CAD.dim,
        9,
        0.5,
        0,
      );
      for (let i = ti; i < this.cadPool.length; i++) this.cadPool[i]!.visible = false;
    }

    // Title block, screen space, bottom-right corner.
    if (this.cadTitle) {
      const mins = (state.tick % 48) * 30;
      const hh = Math.floor((6 + mins / 60) % 24);
      this.cadTitle.text =
        `SKYRISE — CAD ELEVATION\n` +
        `DAY ${dayOf(state)}  ${String(hh).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}` +
        `  SCALE 1 CELL = 1 UNIT`;
      this.cadTitle.position.set(f.w - 16, f.h - 12);
    }
  }

  // Pooled monospace label: room glyphs, floor numbers, the dimension note.
  private cadText(
    i: number,
    text: string,
    x: number,
    y: number,
    color: string,
    size: number,
    ax: number,
    ay: number,
  ): void {
    let t = this.cadPool[i];
    if (!t) {
      t = new Text({ text: "", style: { ...MONO } });
      this.cadPool.push(t);
      this.cadC.addChild(t);
    }
    t.text = text;
    t.style.fill = hex(color);
    t.style.fontSize = size;
    t.anchor.set(ax, ay);
    t.position.set(x, y);
    t.visible = true;
  }

  private updateWeather(f: StageFrame): void {
    this.wxG.clear();
    if (f.motion) this.wxT += f.dtSec;
    const wx = weatherOf(f.state);
    const { w, h } = f;
    if (wx.tint !== null && wx.tintAlpha > 0) {
      this.wxG.rect(0, 0, w, h).fill({ color: wx.tint, alpha: wx.tintAlpha });
    }
    if (wx.precip === "rain") {
      for (let i = 0; i < 90; i++) {
        const sx = ((i * 97) % 997) / 997;
        const x = ((sx * (w + 60) + this.wxT * (300 + (i % 3) * 60)) % (w + 60)) - 30;
        const y =
          ((((i * 173) % 991) / 991) * (h + 80) + this.wxT * (560 + (i % 4) * 60)) % (h + 80) - 40;
        this.wxG.moveTo(x, y).lineTo(x - 3, y + 11).stroke({ width: 1, color: 0x9fc4e8, alpha: 0.45 });
      }
    } else if (wx.precip === "snow") {
      for (let i = 0; i < 60; i++) {
        const sx = ((i * 89) % 991) / 991;
        const x =
          ((sx * (w + 40) + Math.sin(this.wxT * 0.8 + i * 1.7) * 16 + this.wxT * 22) % (w + 40)) - 20;
        const y = ((((i * 211) % 983) / 983) * (h + 60) + this.wxT * 52) % (h + 60) - 30;
        this.wxG.circle(x, y, 1.6).fill({ color: 0xf2f7fd, alpha: 0.85 });
      }
    }
    // Storm flash: a brief white-out every ~6 seconds of layer time.
    if (wx.weather === "storm") {
      const ft = this.wxT % 6.3;
      if (ft < 0.12) {
        this.wxG.rect(0, 0, w, h).fill({ color: 0xeef4ff, alpha: 0.16 * (1 - ft / 0.12) });
      }
    }
  }

  private updateSky(f: StageFrame, nf: number): void {
    const { camera } = f;
    const { w, h } = f;
    this.skyDay.width = w;
    this.skyDay.height = h;
    this.skyNight.width = w;
    this.skyNight.height = h;
    this.skyNight.alpha = nf;
    this.stars.width = w;
    this.stars.height = 256;
    this.stars.alpha = nf * 0.9;
    this.stars.visible = nf > 0.05;

    // Clouds drift; frozen when reduced motion.
    if (f.motion) this.cloudT += f.dtSec;
    const span = w + 260;
    for (let i = 0; i < this.cloudSprites.length; i++) {
      const s = this.cloudSprites[i];
      const c = CLOUDS[i];
      const x = (((c.x + this.cloudT * c.v) % span) + span) % span - 130;
      s.position.set(x, c.y);
      s.alpha = 0.55 * (1 - nf * 0.65);
    }

    // Skyline sits on the horizon (street level), sinking slightly less than
    // the ground as you scroll up — cheap vertical parallax. Two copies tile
    // the strip horizontally.
    const horizonY = (CELL_H - camera.scrollY) * camera.zoom;
    const depth = Math.max(0, -camera.scrollY);
    const farH = 320;
    const nearH = 420;
    const farY = horizonY - farH - depth * 0.02;
    const nearY = horizonY - nearH - depth * 0.05;
    for (let i = 0; i < 2; i++) {
      const [fb, fw] = this.skyFar[i];
      const [nb, nw] = this.skyNear[i];
      const offFar = (((-camera.scrollY * 0.03) % 2048) + 2048) % 2048;
      const offNear = (((-camera.scrollY * 0.06) % 2048) + 2048) % 2048;
      for (const [sp, y, off] of [
        [fb, farY, offFar],
        [fw, farY, offFar],
        [nb, nearY, offNear],
        [nw, nearY, offNear],
      ] as [Sprite, number, number][]) {
        sp.width = 2048;
        sp.height = sp === fb || sp === fw ? farH : nearH;
        sp.position.set(off - 2048 + i * 2048, y);
      }
      // Day: buildings read as hazy silhouettes against the bright sky;
      // night: full dark with their lit-window overlay on top.
      fb.alpha = 0.5 + nf * 0.5;
      nb.alpha = 0.65 + nf * 0.35;
      fw.alpha = nf;
      nw.alpha = nf;
    }

    // Ground: soil gradient from the horizon down to the basement line,
    // then the darker basement fill below it.
    this.groundG.clear();
    const baseY = (worldY(MIN_FLOOR - 1) - camera.scrollY) * camera.zoom;
    const soilBottom = Math.min(h, baseY);
    this.soil.visible = soilBottom > horizonY;
    this.soil.width = w;
    this.soil.height = Math.max(0, soilBottom - horizonY);
    this.soil.position.set(0, horizonY);
    if (baseY < h) {
      this.groundG.rect(0, Math.max(0, baseY), w, h).fill({ color: hex(STRUCT.basement) });
    }
    this.groundG.alpha = 1 - nf * 0.4;
    this.soil.alpha = 1 - nf * 0.4;
  }

  private floorRec(n: number): FloorRec {
    let rec = this.floorRecs.get(n);
    if (rec) return rec;
    const root = new Container();
    const top = new Container();
    root.position.y = top.position.y = worldY(n);

    // Static slab (drawn once; darker below ground).
    const slab = new Graphics();
    slab
      .rect(LABEL_W, CELL_H - 3, TOWER_PX_W, 3)
      .fill({ color: n < 0 ? shadeNum(hex(STRUCT.slab), 0.75) : hex(STRUCT.slab) });
    slab.visible = false;
    root.addChild(slab);

    // M16: rooms draw as continuous spans, one sprite per room anchored on
    // this floor. Pools grow on demand in updateFloor.
    const rooms: Sprite[] = [];
    const roomLits: Sprite[] = [];

    const shaftG = new Graphics();
    root.addChild(shaftG);

    const label = new Text({
      text: String(n),
      style: { ...MONO, fontSize: 11, fill: hex(STRUCT.textDim) },
    });
    label.anchor.set(1, 0.5);
    label.position.set(LABEL_W - 8, CELL_H / 2);
    top.addChild(label);

    const heatG = new Graphics();
    const evalG = new Graphics();
    const heatText = new Text({ text: "", style: { ...MONO, fontSize: 9, fill: 0xffffff } });
    heatText.anchor.set(1, 0.5);
    heatText.position.set(LABEL_W + TOWER_PX_W - 5, CELL_H / 2);
    heatText.visible = false;
    const reqUp = new Text({ text: "", style: { ...MONO, fontSize: 10, fill: 0x7fd88f } });
    reqUp.anchor.set(0, 0.5);
    reqUp.position.set(LABEL_W + TOWER_PX_W + 6, CELL_H / 2 - 6);
    reqUp.visible = false;
    const reqDown = new Text({ text: "", style: { ...MONO, fontSize: 10, fill: 0xe8a15a } });
    reqDown.anchor.set(0, 0.5);
    reqDown.position.set(LABEL_W + TOWER_PX_W + 40, CELL_H / 2 + 6);
    reqDown.visible = false;
    top.addChild(heatG, evalG, heatText, reqUp, reqDown);

    this.floorsC.addChild(root);
    this.aboveC.addChild(top);
    rec = { root, top, slab, rooms, roomLits, shaftG, label, labelLight: null, heatG, evalG, heatText, reqUp, reqDown, hash: "" };
    this.floorRecs.set(n, rec);
    return rec;
  }

  private updateFloor(
    rec: FloorRec,
    f: StageFrame,
    n: number,
    nf: number,
    tex: Textures,
    demand: DemandReport | null,
  ): void {
    const { state, view } = f;
    const floor = state.floors[n];
    const cells = floor ? floor.cells : [];
    rec.slab.visible = !!floor; // unbuilt floors are open sky, not a slab

    // Floor numbers live in the left gutter: dark slate against the bright
    // day sky, pale against the night sky. Re-rasterise only on the flip.
    const light = nf < 0.45;
    if (rec.labelLight !== light) {
      rec.labelLight = light;
      rec.label.style.fill = light ? 0x3d4c5c : hex(STRUCT.textDim);
    }

    // Rebuild tiles + shafts only when the floor's contents change.
    let shaftSig = "";
    for (const u of state.units) {
      if (n >= u.bottom && n <= u.top) shaftSig += `${u.col}:${u.kind};`;
    }
    // M16: the room geometry belongs in the hash too — two adjacent 2×1 rooms
    // and one wide room of the same kind must not share a rendering.
    const rooms = state.rooms ?? [];
    let roomSig = "";
    for (const r of rooms) {
      if (r.floor === n) roomSig += `${r.kind}@${r.col}:${r.w}x${r.h};`;
    }
    const hash = cells.join(",") + "|" + roomSig + "|" + shaftSig;
    if (hash !== rec.hash) {
      rec.hash = hash;
      let i = 0;
      for (const r of rooms) {
        if (r.floor !== n) continue;
        let s = rec.rooms[i];
        if (!s) {
          s = new Sprite();
          rec.root.addChild(s);
          rec.rooms[i] = s;
        }
        s.texture = tex.roomTile(r.kind, r.w, r.h);
        s.position.set(LABEL_W + r.col * CELL_W, -(r.h - 1) * CELL_H);
        s.visible = true;
        i++;
      }
      for (; i < rec.rooms.length; i++) rec.rooms[i]!.visible = false;
      let li = 0;
      for (const r of rooms) {
        if (r.floor !== n) continue;
        let s = rec.roomLits[li];
        if (!s) {
          s = new Sprite();
          rec.top.addChild(s);
          rec.roomLits[li] = s;
        }
        s.texture = tex.roomLit(r.kind, r.w, r.h);
        s.position.set(LABEL_W + r.col * CELL_W, -(r.h - 1) * CELL_H);
        li++;
      }
      for (; li < rec.roomLits.length; li++) rec.roomLits[li]!.visible = false;
      rec.shaftG.clear();
      for (const u of state.units) {
        if (n >= u.bottom && n <= u.top) {
          const sx = LABEL_W + u.col * CELL_W;
          rec.shaftG.rect(sx + 2, 0, CELL_W - 4, CELL_H).fill({ color: hex(STRUCT.shaft) });
          rec.shaftG
            .moveTo(sx + CELL_W / 2, 0)
            .lineTo(sx + CELL_W / 2, CELL_H)
            .stroke({ width: 1, color: hex(STRUCT.shaftLine) });
        }
      }
    }

    // Night-lit windows: one hash per room (anchor cell), so a room's lights
    // are all on or all off together, drawn above the tint.
    const litOn = nf > 0.15;
    let li = 0;
    for (const r of rooms) {
      if (r.floor !== n) continue;
      const l = rec.roomLits[li++]!;
      const on = litOn && litHash(state.seed, n, r.col) % 100 < 55;
      l.visible = on;
      if (on) l.alpha = nf;
    }

    // Wait-time heatmap (M2 diagnostic).
    const wait = state.waitByFloor[n];
    if (view.heatmap && wait !== undefined && wait > 0.5) {
      const t = Math.min(1, wait / 30);
      const [r, g, b] = heatRGB(t);
      const col = (r << 16) | (g << 8) | b;
      rec.heatG.clear();
      rec.heatG.rect(LABEL_W, 0, TOWER_PX_W, CELL_H).fill({ color: col, alpha: 0.26 });
      rec.heatG.rect(LABEL_W, 0, 4, CELL_H).fill({ color: col, alpha: 0.95 });
      rec.heatText.text = fmtWait(wait);
      rec.heatText.visible = true;
    } else {
      rec.heatG.clear();
      rec.heatText.visible = false;
    }

    // Eval overlay (M19 diagnostic): tint each room span by tenant
    // satisfaction, with a solid cap line so adjacent rooms stay readable.
    rec.evalG.clear();
    if (demand) {
      for (const r of rooms) {
        if (r.floor !== n) continue;
        const ev = roomEval(state, r, demand);
        const [cr, cg, cb] = evalRGB(ev.score / 100);
        const col = (cr << 16) | (cg << 8) | cb;
        const x = LABEL_W + r.col * CELL_W;
        const y = -(r.h - 1) * CELL_H;
        rec.evalG.rect(x + 1, y + 1, r.w * CELL_W - 2, r.h * CELL_H - 2).fill({ color: col, alpha: 0.42 });
        rec.evalG.rect(x + 1, y + 1, r.w * CELL_W - 2, 3).fill({ color: col, alpha: 0.95 });
      }
    }

    // Waiting-passenger indicators.
    const req = view.showRequests ? state.requests[n] : undefined;
    if (req) {
      const upCount = req.up.reduce((a, t) => a + t.count, 0);
      const downCount = req.down.reduce((a, t) => a + t.count, 0);
      rec.reqUp.visible = upCount > 0;
      rec.reqUp.text = `▲${upCount}`;
      rec.reqDown.visible = downCount > 0;
      rec.reqDown.text = `▼${downCount}`;
    } else {
      rec.reqUp.visible = false;
      rec.reqDown.visible = false;
    }
  }

  private legendG: Graphics | null = null;
  private legendTitle: Text | null = null;
  private legendShort: Text | null = null;
  private legendLong: Text | null = null;
  private legendEvalG: Graphics | null = null;
  private legendEvalTitle: Text | null = null;
  private legendEvalShort: Text | null = null;
  private legendEvalLong: Text | null = null;

  private updateLegend(f: StageFrame): void {
    // The 2D legends describe 2D pixels; keep them out of the CAD view.
    const heatOn = f.view.heatmap && !f.view.cad;
    const evalOn = f.view.evalOverlay && !f.view.cad;

    if (heatOn && !this.legendG) {
      this.legendG = new Graphics();
      this.legendTitle = new Text({ text: "elevator wait", style: { ...MONO, fontSize: 10, fill: hex(STRUCT.textDim) } });
      this.legendShort = new Text({ text: "short", style: { ...MONO, fontSize: 10, fill: hex(STRUCT.textDim) } });
      this.legendLong = new Text({ text: "long", style: { ...MONO, fontSize: 10, fill: hex(STRUCT.textDim) } });
      this.legendLong.anchor.set(1, 0);
      this.legendC.addChild(this.legendG, this.legendTitle, this.legendShort, this.legendLong);
      // Gradient bar: 30 samples of heatRGB.
      for (let i = 0; i < 30; i++) {
        const [r, g, b] = heatRGB(i / 29);
        this.legendG.rect(i * 4, 0, 4, 8).fill({ color: (r << 16) | (g << 8) | b });
      }
    }
    if (evalOn && !this.legendEvalG) {
      this.legendEvalG = new Graphics();
      this.legendEvalTitle = new Text({ text: "tenant satisfaction", style: { ...MONO, fontSize: 10, fill: hex(STRUCT.textDim) } });
      this.legendEvalShort = new Text({ text: "poor", style: { ...MONO, fontSize: 10, fill: hex(STRUCT.textDim) } });
      this.legendEvalLong = new Text({ text: "great", style: { ...MONO, fontSize: 10, fill: hex(STRUCT.textDim) } });
      this.legendEvalLong.anchor.set(1, 0);
      this.legendC.addChild(this.legendEvalG, this.legendEvalTitle, this.legendEvalShort, this.legendEvalLong);
      // Gradient bar: 30 samples of evalRGB.
      for (let i = 0; i < 30; i++) {
        const [r, g, b] = evalRGB(i / 29);
        this.legendEvalG.rect(i * 4, 0, 4, 8).fill({ color: (r << 16) | (g << 8) | b });
      }
    }

    const place = (
      g: Graphics | null,
      title: Text | null,
      short: Text | null,
      long: Text | null,
      on: boolean,
      ly: number,
    ): void => {
      if (!g || !title || !short || !long) return;
      for (const o of [g, title, short, long]) o.visible = on;
      if (!on) return;
      title.position.set(10, ly - 16);
      g.position.set(10, ly);
      short.position.set(10 + 124, ly);
      long.position.set(10 + 180, ly);
    };
    // Stack the two legends: with both overlays on, eval sits above heat.
    place(this.legendEvalG, this.legendEvalTitle, this.legendEvalShort, this.legendEvalLong, evalOn, heatOn ? f.h - 52 : f.h - 26);
    place(this.legendG, this.legendTitle, this.legendShort, this.legendLong, heatOn, f.h - 26);
  }

  private updateCars(f: StageFrame, tex: Textures): void {
    const { state, view } = f;
    const seenUnits = new Set<number>();
    for (const u of state.units) {
      seenUnits.add(u.id);
      let pool = this.carPools.get(u.id);
      if (!pool) {
        pool = [];
        this.carPools.set(u.id, pool);
      }
      while (pool.length < u.cars.length) {
        const s = new Sprite(tex.carClosed);
        this.carsC.addChild(s);
        pool.push(s);
      }
      for (let i = 0; i < pool.length; i++) {
        const s = pool[i];
        const car = u.cars[i];
        if (!car) {
          s.visible = false;
          continue;
        }
        // Doors swing open while the car dwells at a floor.
        const open = car.dwell > 0;
        s.texture =
          u.kind === "express"
            ? open
              ? tex.carExpressOpen
              : tex.carExpress
            : open
              ? tex.carOpen
              : tex.carClosed;
        // M10: a car out of service sits dark and still.
        const down = (car.outFor ?? 0) > 0;
        s.tint = down ? 0x555560 : 0xffffff;
        const p = down ? car.pos : car.prevPos + (car.pos - car.prevPos) * view.alpha;
        s.position.set(LABEL_W + u.col * CELL_W + (CELL_W - 26) / 2, worldY(p) + (CELL_H - 22) / 2);
        s.visible = true;
      }
    }
    for (const [id, pool] of this.carPools) {
      if (!seenUnits.has(id)) {
        for (const s of pool) s.destroy();
        this.carPools.delete(id);
      }
    }
  }

  // M7 agents as little pixel people: green residents, blue workers, amber
  // visitors. Walkers animate two frames; everyone else stands still.
  private updateAgents(f: StageFrame): void {
    const tex = this.tex!;
    const { state, agents: layer } = f;
    const list = layer.agents;
    while (this.agentSprites.length < list.length) {
      const s = new Sprite(tex.agents[0]);
      this.agentsC.addChild(s);
      this.agentSprites.push(s);
    }
    const walkFrame = f.motion ? Math.floor(layer.t * 8) % 2 : 0;
    for (let i = 0; i < this.agentSprites.length; i++) {
      const s = this.agentSprites[i];
      const a = list[i];
      if (!a) {
        s.visible = false;
        continue;
      }
      let col = a.x;
      if (a.mode === "ride" && a.unitId !== null) {
        col = state.units.find((u) => u.id === a.unitId)?.col ?? a.x;
      }
      s.texture = tex.agents[a.purpose * 2 + (a.mode === "walk" ? walkFrame : 0)];
      s.position.set(LABEL_W + (col + 0.5) * CELL_W - 4, worldY(a.floor) + CELL_H * 0.55 - 4);
      s.visible = true;
    }
  }

  private ovG = new Graphics();

  private updateOverlay(f: StageFrame): void {
    const { view } = f;
    if (!this.ovG.parent) this.overlayC.addChild(this.ovG);
    this.ovG.clear();
    if (view.drag) {
      const sx = LABEL_W + view.drag.col * CELL_W;
      const top = Math.min(view.drag.bottom, view.drag.top);
      const bot = Math.max(view.drag.bottom, view.drag.top);
      this.ovG
        .rect(sx, worldY(bot), CELL_W, (bot - top + 1) * CELL_H)
        .fill({ color: view.drag.ekind === "express" ? 0xe8c156 : 0x6fb3e8, alpha: 0.35 })
        .stroke({ width: 1.5, color: hex(STRUCT.preview) });
    }
    if (view.hover) {
      const sx = LABEL_W + view.hover.col * CELL_W;
      // M15: the ghost outline spans the facility footprint (anchor at the
      // hover cell, growing right and up); single cell for other tools.
      const w = (view.hoverSize?.w ?? 1) * CELL_W;
      const h = (view.hoverSize?.h ?? 1) * CELL_H;
      const sy = worldY(view.hover.floor + (view.hoverSize?.h ?? 1) - 1);
      this.ovG
        .rect(sx + 1, sy + 1, w - 2, h - 2)
        .stroke({ width: 2, color: view.hoverValid ? hex(STRUCT.hoverOk) : hex(STRUCT.hoverBad) });
    }
    // Selected shaft highlight.
    this.selUnitG.clear();
    if (view.selectedUnit !== null) {
      const u = f.state.units.find((x) => x.id === view.selectedUnit);
      if (u) {
        this.selUnitG
          .rect(LABEL_W + u.col * CELL_W - 1, worldY(u.top) - 1, CELL_W + 2, (u.top - u.bottom + 1) * CELL_H + 2)
          .stroke({ width: 2, color: hex(STRUCT.preview) });
      }
    }
    // M11: coverage band for the selected service room + room cell outline.
    if (view.coverage) {
      const { lo, hi } = view.coverage;
      this.ovG
        .rect(LABEL_W, worldY(hi), TOWER_PX_W, (hi - lo + 1) * CELL_H)
        .fill({ color: 0x6fb3e8, alpha: 0.12 })
        .stroke({ width: 1, color: hex(STRUCT.preview), alpha: 0.5 });
    }
    if (view.selectedCell) {
      const { floor, col } = view.selectedCell;
      // M15: outline the whole room, not just the clicked cell.
      const room = roomAt(f.state, floor, col);
      const rw = (room?.w ?? 1) * CELL_W;
      const rh = (room?.h ?? 1) * CELL_H;
      const rx = room ? LABEL_W + room.col * CELL_W : LABEL_W + col * CELL_W;
      const ry = room ? worldY(room.floor + room.h - 1) : worldY(floor);
      this.ovG
        .rect(rx + 1, ry + 1, rw - 2, rh - 2)
        .stroke({ width: 2, color: hex(STRUCT.preview) });
    }
  }

  destroy(): void {
    this.app?.destroy({ removeView: true });
    this.app = null;
    this.ready = false;
  }
}
