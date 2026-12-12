import { advance, newGame, startDaily, startScenario } from "./sim/game";
import { encodeShareCode, isTamperedCode, parseDailyHash, dailyScore, todayUTC } from "./sim/daily";
import {
  build,
  canBuild,
  demolish,
  placeElevator,
  removeElevator,
  setCars,
  shaftAt,
  toggleStop,
} from "./sim/tower";
import { loadGame, saveGame } from "./sim/save";
import { applyBlueprint, captureBlueprint, encodeBlueprint, parseBlueprint } from "./sim/blueprint";
import { saveToGallery } from "./sim/gallery";
import { TICKS_PER_DAY, type GameState } from "./sim/types";
import {
  CELL_H,
  CELL_W,
  LABEL_W,
  TOWER_PX_W,
  clampCamera,
  drawTower,
  type Camera,
  type DragPreview,
  type HoverInfo,
} from "./render/renderer";
import { Hud, type NewGameAction, type Tool } from "./ui/hud";
import { closeStats, statsIsOpen } from "./ui/stats";

// Entry point: owns the rAF loop, input handling and camera. The simulation
// itself only ever sees advance(state) — deterministic and side-effect free.

const canvas = document.getElementById("game") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
const wrap = document.getElementById("canvas-wrap")!;

const TICK_MS = 250; // real ms per sim tick at 1x speed

function randomSeed(): number {
  return (Date.now() % 2147483647) >>> 0;
}

let state: GameState = loadGame() ?? newGame(randomSeed());
let speed = 1;
let tool: Tool = { kind: "facility", id: "office" };
let selectedUnit: number | null = null;
let hover: HoverInfo | null = null;
let drag: DragPreview | null = null;
const camera: Camera = { scrollY: -300 };
let accum = 0;
let lastTime = performance.now();
let lastAutoSaveDay = Math.floor(state.tick / TICKS_PER_DAY);
let dailyUrlSet = false;

function startRun(action: NewGameAction): void {
  if (action.mode === "free") {
    state = newGame(randomSeed(), action.difficulty);
  } else if (action.mode === "scenario") {
    state = startScenario(action.id) ?? state;
  } else if (action.mode === "blueprint") {
    const parsed = parseBlueprint(action.code);
    if (!parsed.ok) {
      hud.toast(parsed.msg, "bad");
      return;
    }
    const s = newGame(randomSeed());
    const applied = applyBlueprint(s, parsed.bp);
    if (!applied.ok) {
      hud.toast(applied.msg ?? "Blueprint could not be loaded.", "bad");
      return;
    }
    state = s;
    hud.toast(applied.msg ?? "Blueprint loaded.", "good");
  } else {
    state = startDaily(action.date);
  }
  selectedUnit = null;
  camera.scrollY = -300;
  lastAutoSaveDay = 0;
  dailyUrlSet = false;
  speed = 1;
  syncSpeedButtons();
}

const hud = new Hud({
  onTool: (t) => {
    tool = t;
    if (t.kind !== "select") selectedUnit = null;
  },
  onSpeed: (s) => {
    speed = s;
  },
  onSave: () => {
    saveGame(state);
    hud.toast("Game saved.", "good");
  },
  onSaveBlueprint: () => {
    // Capture the current design, keep it in the local gallery, and copy the
    // code so it can be shared (honor system, like the daily share codes).
    const name = `Tower ${todayUTC()}`;
    const code = encodeBlueprint(captureBlueprint(state, name));
    saveToGallery({ name, date: todayUTC(), code });
    navigator.clipboard?.writeText(code).catch(() => {});
    hud.toast("Design saved to your gallery — code copied.", "good");
  },
  onNewGame: (action) => startRun(action),
  onPayRansom: () => undefined, // handled inside the HUD via events.ts
  onTrustSecurity: () => undefined,
  onCars: (id, delta) => {
    const u = state.units.find((x) => x.id === id);
    if (!u) return;
    const r = setCars(state, id, u.carCount + delta);
    if (!r.ok && r.msg) hud.toast(r.msg, "bad");
  },
  onToggleStop: (id, floor) => {
    const r = toggleStop(state, id, floor);
    if (!r.ok && r.msg) hud.toast(r.msg, "bad");
  },
  onRemoveElevator: (id) => {
    const r = removeElevator(state, id);
    if (r.ok) {
      selectedUnit = null;
      if (r.msg) hud.toast(r.msg, "info");
    }
  },
});

// Incoming daily challenge/invite from the URL hash (M3, honor system).
function handleDailyHash(): void {
  const parsed = parseDailyHash(location.hash);
  if (!parsed) {
    const m = /^#d=(.+)$/.exec(location.hash);
    if (m && isTamperedCode(decodeURIComponent(m[1]))) {
      hud.toast("That challenge code doesn't check out — it may have been edited.", "bad");
    }
    return;
  }
  hud.showDailyInvite(parsed);
}
handleDailyHash();

// Incoming blueprint from the URL hash (#b=SB1....), M6.
function handleBlueprintHash(): void {
  const m = /^#b=(.+)$/.exec(location.hash);
  if (!m) return;
  const code = decodeURIComponent(m[1]);
  const parsed = parseBlueprint(code);
  if (!parsed.ok) {
    hud.toast("That blueprint code doesn't check out — it may have been edited.", "bad");
    return;
  }
  hud.showBlueprintInvite(parsed.bp.name, code);
}
handleBlueprintHash();

// ---- canvas sizing ----

// Read-only dev hook for headless visual checks: live state + camera refs.
Object.defineProperty(window, "__skyrise", {
  configurable: true,
  get: () => ({ state, camera, hover, tool }),
});

// Stats modal close wiring (button + backdrop click).
document.getElementById("stats-close")!.addEventListener("click", closeStats);
document.getElementById("stats-modal")!.addEventListener("click", (e) => {
  if (e.target === document.getElementById("stats-modal")) closeStats();
});

function resize(): void {
  const dpr = window.devicePixelRatio || 1;
  const w = wrap.clientWidth;
  const h = wrap.clientHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  clampCamera(camera, h);
}
new ResizeObserver(resize).observe(wrap);
resize();
// Frame the ground floor on first layout.
camera.scrollY = -(wrap.clientHeight - 3 * CELL_H);
clampCamera(camera, wrap.clientHeight);

// ---- coordinate helpers ----

function cellFromEvent(e: MouseEvent): HoverInfo | null {
  const rect = canvas.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  const col = Math.floor((x - LABEL_W) / CELL_W);
  const floor = Math.ceil(-(y + camera.scrollY) / CELL_H);
  if (col < 0 || col >= TOWER_PX_W / CELL_W) return null;
  if (floor < -9 || floor > 100) return null;
  return { floor, col };
}

function hoverValid(h: HoverInfo | null): boolean {
  if (!h) return false;
  switch (tool.kind) {
    case "facility":
      return canBuild(state, h.floor, h.col, tool.id).ok;
    case "demolish":
      return state.floors[h.floor]?.cells[h.col] != null;
    case "elevator":
      return !shaftAt(state, h.col, h.floor) && state.floors[h.floor]?.cells[h.col] == null;
    case "select":
      return !!shaftAt(state, h.col, h.floor);
  }
}

// ---- input ----

canvas.addEventListener("mousemove", (e) => {
  hover = cellFromEvent(e);
  if (drag && hover) drag.top = Math.max(-9, Math.min(100, hover.floor));
});
canvas.addEventListener("mouseleave", () => {
  hover = null;
});
canvas.addEventListener("mousedown", (e) => {
  if (e.button !== 0) return;
  const h = cellFromEvent(e);
  if (!h) return;
  if (tool.kind === "elevator") {
    drag = { col: h.col, bottom: h.floor, top: h.floor, ekind: tool.ekind };
    return;
  }
  if (tool.kind === "select") {
    const u = shaftAt(state, h.col, h.floor);
    selectedUnit = u ? u.id : null;
    return;
  }
  if (tool.kind === "demolish") {
    const r = demolish(state, h.floor, h.col);
    if (!r.ok && r.msg) hud.toast(r.msg, "bad");
    return;
  }
  // facility
  const r = build(state, h.floor, h.col, tool.id);
  if (!r.ok && r.msg) hud.toast(r.msg, "bad");
});
window.addEventListener("mouseup", () => {
  if (!drag) return;
  const bottom = Math.min(drag.bottom, drag.top);
  const top = Math.max(drag.bottom, drag.top);
  const r = placeElevator(state, drag.col, bottom, top, drag.ekind);
  if (!r.ok && r.msg) hud.toast(r.msg, "bad");
  drag = null;
});
canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  camera.scrollY += e.deltaY;
  clampCamera(camera, wrap.clientHeight);
}, { passive: false });
window.addEventListener("keydown", (e) => {
  if (e.code === "Space") {
    e.preventDefault();
    speed = speed === 0 ? 1 : 0;
    syncSpeedButtons();
  } else if (e.key === "h" || e.key === "H") {
    hud.toggleHeatmap();
  } else if (e.key === "Escape") {
    if (statsIsOpen()) closeStats();
    else {
      document.getElementById("new-dialog")!.classList.add("hidden");
      document.getElementById("daily-dialog")!.classList.add("hidden");
    }
    selectedUnit = null;
    drag = null;
  }
});

function syncSpeedButtons(): void {
  const map: [string, number][] = [
    ["btn-pause", 0],
    ["btn-1x", 1],
    ["btn-2x", 2],
    ["btn-4x", 4],
  ];
  for (const [id, s] of map) {
    document.getElementById(id)!.classList.toggle("active", s === speed);
  }
}

// ---- main loop ----

function frame(now: number): void {
  const dt = Math.min(100, now - lastTime);
  lastTime = now;

  if (speed > 0 && !state.flags.over && !state.flags.won) {
    accum += dt * speed;
    while (accum >= TICK_MS) {
      advance(state);
      accum -= TICK_MS;
    }
  } else {
    accum = 0;
  }

  // autosave every 5 in-game days
  const day = Math.floor(state.tick / TICKS_PER_DAY);
  if (day - lastAutoSaveDay >= 5) {
    lastAutoSaveDay = day;
    saveGame(state);
  }

  // Once a daily run ends, make the URL itself shareable: #d=<share code>.
  if (state.daily && state.flags.over && !dailyUrlSet) {
    dailyUrlSet = true;
    const code = encodeShareCode(state.daily.date, dailyScore(state));
    history.replaceState(null, "", `#d=${code}`);
  }

  const alpha = speed > 0 ? Math.min(1, accum / TICK_MS) : 1;
  drawTower(ctx, state, camera, {
    hover,
    hoverValid: hoverValid(hover),
    drag,
    selectedUnit,
    alpha,
    showRequests: true,
    heatmap: hud.heatmap,
  }, wrap.clientWidth, wrap.clientHeight);

  hud.update(state, selectedUnit);
  hud.expireToasts();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// keep the save fresh when the tab goes away
window.addEventListener("beforeunload", () => saveGame(state));
