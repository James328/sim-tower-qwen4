import { advance, newGame, startDaily, startScenario } from "./sim/game";
import { encodeShareCode, isTamperedCode, parseDailyHash, dailyScore, todayUTC } from "./sim/daily";
import {
  build,
  canBuild,
  cellAt,
  demolish,
  placeElevator,
  removeElevator,
  repairCars,
  setCars,
  setController,
  setScheduleMode,
  setStandby,
  shaftAt,
  toggleStop,
  upgradeCarSize,
  upgradeSpeed,
} from "./sim/tower";
import { buyExtra } from "./sim/extras";
import { borrow, repayLoan, setRentTier } from "./sim/finance";
import { fixIncident } from "./sim/incidents";
import { def } from "./sim/defs";
import { loadGame, saveGame } from "./sim/save";
import { applyBlueprint, captureBlueprint, encodeBlueprint, parseBlueprint } from "./sim/blueprint";
import { saveToGallery } from "./sim/gallery";
import { createAgentLayer, updateAgents, type Agent, type AgentLayer } from "./sim/agents";
import { UndoStack, restoreBuildSnapshot } from "./sim/undo";
import { MAX_FLOOR, MIN_FLOOR, TICKS_PER_DAY, dayOf, type GameState } from "./sim/types";
import {
  CELL_H,
  CELL_W,
  LABEL_W,
  TOWER_PX_W,
  clampCamera,
  type Camera,
  type DragPreview,
  type HoverInfo,
} from "./render/renderer";
import { Stage } from "./render/stage";
import { ClipRecorder, downloadBlob } from "./render/capture";
import { Hud, type NewGameAction, type Tool } from "./ui/hud";
import { startDemo, DEMO_BLUEPRINT_CODE, type DemoHandle } from "./demo";
import { closeStats, statsIsOpen } from "./ui/stats";
import { closePaper, paperIsOpen } from "./ui/paper";

// Entry point: owns the rAF loop, input handling and camera. The simulation
// itself only ever sees advance(state) — deterministic and side-effect free.

const wrap = document.getElementById("canvas-wrap")!;
// M8: the canvas2d renderer is replaced by a Pixi stage. The placeholder
// canvas is dropped; the stage inserts its own (id="game") into the wrap.
document.getElementById("game")?.remove();
const stage = new Stage();
let stageReady = false;
stage
  .init(wrap, wrap.clientWidth || 800, wrap.clientHeight || 600, window.devicePixelRatio || 1)
  .then(() => {
    stageReady = true;
  })
  .catch((err) => {
    console.error("Pixi init failed:", err);
    hud.toast("Graphics failed to start — this browser may lack WebGL.", "bad");
  });

const TICK_MS = 250; // real ms per sim tick at 1x speed

function randomSeed(): number {
  return (Date.now() % 2147483647) >>> 0;
}

let state: GameState = loadGame() ?? newGame(randomSeed());
let speed = 1;
let tool: Tool = { kind: "facility", id: "office" };
let selectedUnit: number | null = null;
let selectedCell: { floor: number; col: number } | null = null; // M11 room select
let selectedPerson: Agent | null = null; // M13 tapped agent
let hover: HoverInfo | null = null;
let drag: DragPreview | null = null;
const camera: Camera = { scrollY: -300, zoom: 1 };
let accum = 0;
let lastTime = performance.now();
let lastAutoSaveDay = Math.floor(state.tick / TICKS_PER_DAY);
let dailyUrlSet = false;
// M7: visible tenant agents (visualisation only) and construction undo.
let agentLayer: AgentLayer = createAgentLayer(state.seed);
const undoStack = new UndoStack();
let reducedMotion = false;
let demo: DemoHandle | null = null; // M23: #demo attract tour, null once taken over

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
  selectedCell = null;
  selectedPerson = null;
  camera.scrollY = -300;
  lastAutoSaveDay = 0;
  dailyUrlSet = false;
  speed = 1;
  agentLayer = createAgentLayer(state.seed);
  undoStack.clear();
  syncSpeedButtons();
}

// M7 undo: snapshot before each construction op; drop the snapshot if the op
// fails so the stack never holds a no-op.
function pushUndo(): void {
  undoStack.push(state);
}

function undoBuild(): void {
  const snap = undoStack.pop();
  if (!snap) {
    hud.toast("Nothing to undo.", "info");
    return;
  }
  restoreBuildSnapshot(state, snap);
  selectedUnit = null;
  selectedCell = null;
  selectedPerson = null;
  drag = null;
  hud.toast("Undid last construction action.", "info");
}

// M22 photo mode: PNG snapshots and webm clips of the live canvas. The
// recorder finishes asynchronously, so the HUD button state resets in onDone.
const clipRecorder = new ClipRecorder((blob) => {
  hud.setClipState(false);
  if (blob.size === 0) {
    hud.toast("The clip came out empty — nothing was recorded.", "bad");
    return;
  }
  downloadBlob(blob, `skyrise-day${dayOf(state)}-clip.webm`);
  hud.toast("Clip saved.", "good");
});

function takeSnapshot(): void {
  const cv = stage.canvasEl();
  if (!cv) return;
  cv.toBlob((blob) => {
    if (!blob) {
      hud.toast("Snapshot failed — the browser refused the canvas.", "bad");
      return;
    }
    const mins = (state.tick % 48) * 30;
    const hh = String(Math.floor((6 + mins / 60) % 24)).padStart(2, "0");
    const mm = String(mins % 60).padStart(2, "0");
    downloadBlob(blob, `skyrise-day${dayOf(state)}-${hh}${mm}.png`);
    hud.toast("Snapshot saved.", "good");
  }, "image/png");
}

const hud = new Hud({
  onPhoto: () => takeSnapshot(),
  onClip: (want) => {
    const cv = stage.canvasEl();
    if (!cv) return;
    if (want) {
      const err = clipRecorder.start(cv);
      if (err) {
        hud.setClipState(false);
        hud.toast(err, "bad");
        return;
      }
      hud.toast("Recording — press L (or Stop) to end the clip.", "good");
    } else {
      clipRecorder.stop();
    }
  },
  onTool: (t) => {
    tool = t;
    if (t.kind !== "select") {
      selectedUnit = null;
      selectedCell = null;
      selectedPerson = null;
    }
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
    pushUndo();
    const r = removeElevator(state, id);
    if (!r.ok) {
      undoStack.pop();
      return;
    }
    selectedUnit = null;
    if (r.msg) hud.toast(r.msg, "info");
  },
  // M10 elevator management. Upgrades cost cash but aren't undoable (like
  // build spend they only roll back via the construction undo snapshot if the
  // op fails, which it can't here once cash is committed).
  onUpgradeSpeed: (id) => {
    const r = upgradeSpeed(state, id);
    hud.toast(r.ok ? r.msg! : r.msg!, r.ok ? "good" : "bad");
  },
  onUpgradeCarSize: (id) => {
    const r = upgradeCarSize(state, id);
    hud.toast(r.ok ? r.msg! : r.msg!, r.ok ? "good" : "bad");
  },
  onSetController: (id, tier) => {
    const r = setController(state, id, tier);
    hud.toast(r.ok ? r.msg! : r.msg!, r.ok ? "good" : "bad");
  },
  onSetSchedule: (id, slot, mode) => {
    const r = setScheduleMode(state, id, slot, mode);
    if (!r.ok && r.msg) hud.toast(r.msg, "bad");
  },
  onSetStandby: (id, floor) => {
    const r = setStandby(state, id, floor);
    if (!r.ok && r.msg) hud.toast(r.msg, "bad");
  },
  onRepairCars: (id) => {
    const r = repairCars(state, id);
    hud.toast(r.ok ? r.msg! : r.msg!, r.ok ? "good" : "bad");
  },
  // M11 room extras: one-off purchase, not undoable (same rule as upgrades).
  onBuyExtra: (floor, col, extraId) => {
    const r = buyExtra(state, floor, col, extraId);
    hud.toast(r.ok ? r.msg! : r.msg!, r.ok ? "good" : "bad");
  },
  // M12 money & tenants.
  onSetRentTier: (kind, tier) => {
    setRentTier(state, kind, tier);
  },
  onBorrow: () => {
    const r = borrow(state);
    hud.toast(r.ok ? r.msg! : r.msg!, r.ok ? "good" : "bad");
  },
  onRepayLoan: () => {
    const r = repayLoan(state);
    hud.toast(r.ok ? r.msg! : r.msg!, r.ok ? "good" : "bad");
  },
  onFixIncident: (id) => {
    const r = fixIncident(state, id);
    hud.toast(r.ok ? r.msg! : r.msg!, r.ok ? "good" : "bad");
  },
  onReduceMotion: (on) => {
    reducedMotion = on;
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
  get: () => ({ state, camera, hover, tool, agentLayer, undoStack }),
});

// Stats modal close wiring (button + backdrop click).
document.getElementById("stats-close")!.addEventListener("click", closeStats);
document.getElementById("stats-modal")!.addEventListener("click", (e) => {
  if (e.target === document.getElementById("stats-modal")) closeStats();
});

// M13: the weekly paper modal closes the same way.
document.getElementById("paper-close")!.addEventListener("click", closePaper);
document.getElementById("paper-modal")!.addEventListener("click", (e) => {
  if (e.target === document.getElementById("paper-modal")) closePaper();
});

function resize(): void {
  stage.resize(wrap.clientWidth, wrap.clientHeight, window.devicePixelRatio || 1);
  clampCamera(camera, wrap.clientHeight);
}
new ResizeObserver(resize).observe(wrap);
resize();
// Frame the ground floor on first layout.
camera.scrollY = -(wrap.clientHeight - 3 * CELL_H);
clampCamera(camera, wrap.clientHeight);

// ---- coordinate helpers ----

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

// ---- input (pointer events: mouse, touch and pen) ----

const pointers = new Map<number, { x: number; y: number }>();
let pinchDist = 0;
let panY: number | null = null;
let panMoved = 0;
let pendingSelect: HoverInfo | null = null;

function cellFromEvent(e: { clientX: number; clientY: number }): HoverInfo | null {
  const rect = wrap.getBoundingClientRect();
  const x = (e.clientX - rect.left) / camera.zoom;
  const y = (e.clientY - rect.top) / camera.zoom;
  const col = Math.floor((x - LABEL_W) / CELL_W);
  const floor = Math.ceil(-(y + camera.scrollY) / CELL_H);
  if (col < 0 || col >= TOWER_PX_W / CELL_W) return null;
  if (floor < -9 || floor > 100) return null;
  return { floor, col };
}

wrap.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse" && e.button !== 0) return;
  wrap.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    // Second finger: pinch zoom cancels any build drag or pan.
    const [a, b] = [...pointers.values()];
    pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    drag = null;
    panY = null;
    pendingSelect = null;
    return;
  }
  // M21: the CAD view is view-only — dragging pans, nothing else mutates.
  if (hud.cad) {
    panY = e.clientY;
    panMoved = 0;
    return;
  }
  const h = cellFromEvent(e);
  if (!h) return;
  if (tool.kind === "elevator") {
    drag = { col: h.col, bottom: h.floor, top: h.floor, ekind: tool.ekind };
    return;
  }
  if (tool.kind === "select") {
    panY = e.clientY;
    panMoved = 0;
    pendingSelect = h;
    return;
  }
  if (tool.kind === "demolish") {
    pushUndo();
    const r = demolish(state, h.floor, h.col);
    if (!r.ok) undoStack.pop();
    else if (r.msg) hud.toast(r.msg, "bad");
    return;
  }
  // facility
  pushUndo();
  const r = build(state, h.floor, h.col, tool.id);
  if (!r.ok) undoStack.pop();
  else if (r.msg) hud.toast(r.msg, "bad");
});

wrap.addEventListener("pointermove", (e) => {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2 && pinchDist > 0) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (d > 0 && pinchDist > 0) {
      camera.zoom = Math.max(0.6, Math.min(1.8, (camera.zoom * d) / pinchDist));
      pinchDist = d;
      clampCamera(camera, wrap.clientHeight);
    }
    return;
  }
  if (panY !== null) {
    const dy = e.clientY - panY;
    panY = e.clientY;
    panMoved += Math.abs(dy);
    camera.scrollY -= dy / camera.zoom;
    clampCamera(camera, wrap.clientHeight);
    return;
  }
  hover = cellFromEvent(e);
  if (drag && hover) drag.top = Math.max(-9, Math.min(100, hover.floor));
});

// M13: the agent occupying the tapped cell, if any (riding agents are not
// standable, so they are skipped). Ties break on proximity to the cell centre.
function agentAt(layer: AgentLayer, col: number, floor: number): Agent | null {
  let best: Agent | null = null;
  let bestDist = 0.8; // reach into the neighbouring cell, but no further
  for (const a of layer.agents) {
    if (a.mode === "ride") continue;
    if (Math.floor(a.floor) !== floor) continue;
    const dx = Math.abs(a.x - (col + 0.5));
    if (dx <= bestDist) {
      bestDist = dx;
      best = a;
    }
  }
  return best;
}

function endPointer(e: PointerEvent): void {
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinchDist = 0;
  // A tap with the select tool (little or no movement) inspects a person
  // (M13), a shaft, or (M11) the room cell under the cursor.
  if (pendingSelect && panMoved < 6 && pointers.size === 0) {
    const person = agentAt(agentLayer, pendingSelect.col, pendingSelect.floor);
    const u = person ? null : shaftAt(state, pendingSelect.col, pendingSelect.floor);
    if (person) {
      selectedPerson = person;
      selectedUnit = null;
      selectedCell = null;
    } else if (u) {
      selectedUnit = u.id;
      selectedPerson = null;
      selectedCell = null;
    } else {
      selectedUnit = null;
      selectedPerson = null;
      const cellId = cellAt(state, pendingSelect.floor, pendingSelect.col);
      selectedCell = cellId ? { floor: pendingSelect.floor, col: pendingSelect.col } : null;
    }
    pendingSelect = null;
    panY = null;
    return;
  }
  if (pointers.size === 0) {
    panY = null;
    pendingSelect = null;
  }
  if (!drag || pointers.size > 0) return;
  const bottom = Math.min(drag.bottom, drag.top);
  const top = Math.max(drag.bottom, drag.top);
  pushUndo();
  const r = placeElevator(state, drag.col, bottom, top, drag.ekind);
  if (!r.ok) {
    undoStack.pop();
    if (r.msg) hud.toast(r.msg, "bad");
  }
  drag = null;
}
wrap.addEventListener("pointerup", endPointer);
wrap.addEventListener("pointercancel", endPointer);
wrap.addEventListener("pointerleave", () => {
  if (pointers.size === 0) hover = null;
});

wrap.addEventListener("wheel", (e) => {
  e.preventDefault();
  if (e.ctrlKey) {
    // ctrl+wheel (or trackpad pinch) zooms.
    camera.zoom = Math.max(0.6, Math.min(1.8, camera.zoom * (1 - e.deltaY / 400)));
    clampCamera(camera, wrap.clientHeight);
    return;
  }
  camera.scrollY += e.deltaY / camera.zoom;
  clampCamera(camera, wrap.clientHeight);
}, { passive: false });
window.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    undoBuild();
  } else if (e.code === "Space") {
    e.preventDefault();
    speed = speed === 0 ? 1 : 0;
    syncSpeedButtons();
  } else if (e.key === "h" || e.key === "H") {
    hud.toggleHeatmap();
  } else if (e.key === "v" || e.key === "V") {
    hud.toggleEvalOverlay();
  } else if (e.key === "c" || e.key === "C") {
    hud.toggleCad();
  } else if (e.key === "p" || e.key === "P") {
    takeSnapshot();
  } else if (e.key === "l" || e.key === "L") {
    hud.toggleClip();
  } else if (e.key === "z" || e.key === "Z") {
    undoBuild();
  } else if (e.key === "Escape") {
    if (statsIsOpen()) closeStats();
    else if (paperIsOpen()) closePaper();
    else {
      document.getElementById("new-dialog")!.classList.add("hidden");
      document.getElementById("daily-dialog")!.classList.add("hidden");
    }
    selectedUnit = null;
    selectedCell = null;
    selectedPerson = null;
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

  // autosave every 5 in-game days (never during the demo tour)
  const day = Math.floor(state.tick / TICKS_PER_DAY);
  if (!demo && day - lastAutoSaveDay >= 5) {
    lastAutoSaveDay = day;
    saveGame(state);
  }

  // Once a daily run ends, make the URL itself shareable: #d=<share code>.
  if (state.daily && state.flags.over && !dailyUrlSet) {
    dailyUrlSet = true;
    const code = encodeShareCode(state.daily.date, dailyScore(state));
    history.replaceState(null, "", `#d=${code}`);
  }

  const alpha = reducedMotion || speed === 0 ? 1 : Math.min(1, accum / TICK_MS);
  if (speed > 0 && !state.flags.over && !reducedMotion) {
    updateAgents(agentLayer, state, (dt / 1000) * speed);
  }
  // The inspected person may have left the pool; drop the selection with them.
  if (selectedPerson && !agentLayer.agents.includes(selectedPerson)) {
    selectedPerson = null;
  }
  // M11: shade the coverage band of a selected service room.
  let coverage: { lo: number; hi: number } | null = null;
  if (selectedCell) {
    const selId = cellAt(state, selectedCell.floor, selectedCell.col);
    const selDef = selId ? def(selId) : null;
    if (selDef?.radius) {
      coverage = {
        lo: Math.max(MIN_FLOOR, selectedCell.floor - selDef.radius),
        hi: Math.min(MAX_FLOOR, selectedCell.floor + selDef.radius),
      };
    }
  }
  if (stageReady) {
    stage.render({
      state,
      camera,
      view: {
        hover,
        hoverValid: hoverValid(hover),
        hoverSize:
          tool.kind === "facility"
            ? { w: def(tool.id).w ?? 1, h: def(tool.id).h ?? 1 }
            : null,
        drag,
        selectedUnit,
        alpha,
        showRequests: true,
        heatmap: hud.heatmap,
        evalOverlay: hud.evalOverlay,
        cad: hud.cad,
        coverage,
        selectedCell,
      },
      agents: agentLayer,
      dtSec: dt / 1000,
      motion: !reducedMotion,
      w: wrap.clientWidth,
      h: wrap.clientHeight,
    });
  }

  hud.update(state, selectedUnit, selectedCell, selectedPerson);
  hud.expireToasts();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// M23 demo mode: #demo runs a scripted attract tour; any click or keypress
// hands control back. The demo never autosaves (see the frame loop), so the
// player's own save is untouched.
if (/#demo\b/.test(location.hash)) {
  demo = startDemo(
    {
      loadDemoTower: () => startRun({ mode: "blueprint", code: DEMO_BLUEPRINT_CODE }),
      setSpeed: (s) => {
        speed = s;
        syncSpeedButtons();
      },
      setViews: (v) => {
        if (hud.heatmap !== v.heatmap) hud.toggleHeatmap();
        if (hud.evalOverlay !== v.evalOverlay) hud.toggleEvalOverlay();
        if (hud.cad !== v.cad) hud.toggleCad();
      },
      setCamera: (zoom, scrollY) => {
        camera.zoom = zoom;
        camera.scrollY = scrollY;
        clampCamera(camera, wrap.clientHeight);
      },
    },
    () => {
      demo = null;
    },
  );
}

// keep the save fresh when the tab goes away
window.addEventListener("beforeunload", () => {
  if (!demo) saveGame(state);
});
