import { FACILITIES, def } from "../sim/defs";
import { computeComplaints } from "../sim/complaints";
import { roomEval } from "../sim/eval";
import { DAILY_DAYS, dailyScore, encodeShareCode, todayUTC } from "../sim/daily";
import { DIFFICULTIES, type Difficulty } from "../sim/difficulty";
import { payRansom, trustSecurity } from "../sim/events";
import { EFFECT_LABEL, nowDay } from "../sim/effects";
import { computeGreen, ecoTier } from "../sim/green";
import { GOALS, currentGoal, type Goal } from "../sim/goals";
import { SCENARIOS, scenarioById } from "../sim/scenarios";
import { seasonOf } from "../sim/seasons";
import { parseBlueprint } from "../sim/blueprint";
import { loadGallery, removeFromGallery } from "../sim/gallery";
import { ACHIEVEMENTS } from "../sim/achievements";
import { isSandbox } from "../sim/difficulty";
import { cellAt } from "../sim/tower";
import { extrasAt, extrasFor } from "../sim/extras";
import {
  CAR_LEVELS,
  CONTROLLER_COST,
  CONTROLLER_ORDER,
  MODE_LABEL,
  SPEED_LEVELS,
  carSizeUpgradeCost,
  modeAllowed,
  repairCost,
  speedUpgradeCost,
} from "../sim/elevators";
import { setColorBlind, isColorBlind } from "../render/palette";
import { dayOf } from "../sim/tenants";
import {
  LOAN_RATE,
  LOAN_STEP,
  QUARTER_DAYS,
  RENT_TIERS,
  TAX_RATE,
  leaseSatOf,
  loanHeadroom,
  marketAt,
  propertyTaxDue,
  rentTierOf,
  towerValue,
  type RentKind,
} from "../sim/finance";
import type { RentTier } from "../sim/types";
import {
  TICKS_PER_DAY,
  type ControllerTier,
  type DaySlot,
  type DispatchMode,
  type GameState,
} from "../sim/types";
import { facilityColor } from "../render/palette";
import { refreshStats, toggleStats } from "./stats";
import { refreshPaper, renderPaperFeed, togglePaper } from "./paper";
import { agentHomes, agentMood, agentProfile } from "../sim/paper";
import { INCIDENT_COST, INCIDENT_LABEL } from "../sim/incidents";
import { weatherOf, forecast } from "../sim/weather";
import type { Agent } from "../sim/agents";

// DOM heads-up display: status bar, tool/palette buttons, elevator inspector,
// event banners, toasts and the win/lose overlay. All simulation actions go
// through callbacks supplied by main.ts.

export type Tool =
  | { kind: "select" }
  | { kind: "demolish" }
  | { kind: "facility"; id: string }
  | { kind: "elevator"; ekind: "standard" | "express" };

// What "New" resolves to: a free-build run, a scenario, a daily challenge,
// or a blueprint remix (M6).
export type NewGameAction =
  | { mode: "free"; difficulty: Difficulty }
  | { mode: "scenario"; id: string }
  | { mode: "daily"; date: string }
  | { mode: "blueprint"; code: string };

export interface HudCallbacks {
  onTool(tool: Tool): void;
  onSpeed(speed: number): void; // 0 = paused
  onSave(): void;
  onSaveBlueprint(): void; // capture the current design into the gallery
  onPhoto(): void; // M22: download a PNG snapshot of the current view
  onClip(want: boolean): void; // M22: start/stop a webm clip recording
  onNewGame(action: NewGameAction): void;
  onPayRansom(): void;
  onTrustSecurity(): void;
  onCars(id: number, delta: number): void;
  onToggleStop(id: number, floor: number): void;
  onRemoveElevator(id: number): void;
  // M10 elevator upgrades & management:
  onUpgradeSpeed(id: number): void;
  onUpgradeCarSize(id: number): void;
  onSetController(id: number, tier: ControllerTier): void;
  onSetSchedule(id: number, slot: DaySlot, mode: DispatchMode): void;
  onSetStandby(id: number, floor: number | null): void;
  onRepairCars(id: number): void;
  onBuyExtra(floor: number, col: number, extraId: string): void; // M11
  // M12 money & tenants:
  onSetRentTier(kind: RentKind, tier: RentTier): void;
  onBorrow(): void;
  onRepayLoan(): void;
  onFixIncident(id: number): void; // M14
  onReduceMotion(on: boolean): void; // M7 accessibility
}

function trafficText(u: { trafficEwma: number }): string {
  return `traffic ${u.trafficEwma.toFixed(1)}`;
}

// M19: the room card's live satisfaction line. The room covering a cell is
// the span record, so multi-cell rooms report once per cell they cover.
function roomEvalLine(s: GameState, floor: number, col: number): string {
  const room = (s.rooms ?? []).find(
    (r) => r.floor === floor && col >= r.col && col < r.col + r.w,
  );
  if (!room) return "";
  return `Satisfaction ${roomEval(s, room).score}/100`;
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

export class Hud {
  private tool: Tool = { kind: "facility", id: "office" };
  private speed = 1;
  private cb: HudCallbacks;
  private facButtons = new Map<string, HTMLButtonElement>();
  private toolButtons = new Map<string, HTMLButtonElement>();
  private toasts: { el: HTMLDivElement; until: number }[] = [];
  private bannerKey = "";
  private heatmapOn = false;
  private heatBtn: HTMLButtonElement | null = null;
  private evalOn = false;
  private evalBtn: HTMLButtonElement | null = null;
  private cadOn = false;
  private cadBtn: HTMLButtonElement | null = null;
  private clipOn = false; // M22: clip recording state, mirrored on the button
  private lastState: GameState | null = null;

  constructor(cb: HudCallbacks) {
    this.cb = cb;
    this.buildTools();
    this.buildPalette();
    this.bindStatusButtons();
    this.buildNewDialog();
  }

  get currentTool(): Tool {
    return this.tool;
  }
  get currentSpeed(): number {
    return this.speed;
  }
  // M24: external code (Space toggle, demo tour, new-game reset) moves the
  // slider without bouncing an onSpeed callback back out.
  setSpeed(s: number): void {
    this.setSpeedLocal(s);
  }
  private setSpeedLocal(s: number): void {
    this.speed = s;
    const slider = $<HTMLInputElement>("speed-slider");
    slider.value = String(s);
    this.syncSpeedLabel();
  }
  private syncSpeedLabel(): void {
    $("speed-label").textContent = this.speed === 0 ? "Paused" : `${this.speed}\u00d7`;
  }
  get heatmap(): boolean {
    return this.heatmapOn;
  }
  get evalOverlay(): boolean {
    return this.evalOn;
  }
  get cad(): boolean {
    return this.cadOn;
  }

  // M22 photo mode: the Clip button toggles recording; setClipState lets the
  // recorder (or a failed start) reset the button without bouncing callbacks.
  toggleClip(): void {
    this.setClipState(!this.clipOn);
    this.cb.onClip(this.clipOn);
  }

  setClipState(on: boolean): void {
    this.clipOn = on;
    const b = document.getElementById("btn-clip");
    b?.classList.toggle("active", on);
    if (b) b.textContent = on ? "Stop" : "Clip";
  }

  toggleCad(): void {
    this.cadOn = !this.cadOn;
    this.cadBtn?.classList.toggle("active", this.cadOn);
  }

  toggleHeatmap(): void {
    this.heatmapOn = !this.heatmapOn;
    this.heatBtn?.classList.toggle("active", this.heatmapOn);
  }

  toggleEvalOverlay(): void {
    this.evalOn = !this.evalOn;
    this.evalBtn?.classList.toggle("active", this.evalOn);
  }

  private setTool(tool: Tool): void {
    this.tool = tool;
    this.cb.onTool(tool);
    this.refreshToolButtons();
  }

  private buildTools(): void {
    const wrap = $("tool-buttons");
    const defs: { key: string; label: string; tool: Tool; title: string }[] = [
      { key: "select", label: "Sel", tool: { kind: "select" }, title: "Select / inspect elevators (drag to pan)" },
      { key: "demolish", label: "✕", tool: { kind: "demolish", }, title: "Demolish (30% refund)" },
      { key: "elevator", label: "E", tool: { kind: "elevator", ekind: "standard" }, title: "Elevator: drag up a column" },
      { key: "express", label: "X", tool: { kind: "elevator", ekind: "express" }, title: "Express: drag up a column" },
    ];
    for (const d of defs) {
      const b = document.createElement("button");
      b.textContent = d.label;
      b.title = d.title;
      b.addEventListener("click", () => this.setTool(d.tool));
      wrap.appendChild(b);
      this.toolButtons.set(d.key, b);
    }
    // View toggle (not a build tool): per-floor wait-time heatmap.
    this.heatBtn = document.createElement("button");
    this.heatBtn.textContent = "Heat";
    this.heatBtn.title = "Wait-time heatmap (H)";
    this.heatBtn.addEventListener("click", () => this.toggleHeatmap());
    wrap.appendChild(this.heatBtn);
    // M19: sibling view toggle — per-room tenant-satisfaction eval overlay.
    this.evalBtn = document.createElement("button");
    this.evalBtn.textContent = "Eval";
    this.evalBtn.title = "Tenant-satisfaction eval overlay (V)";
    this.evalBtn.addEventListener("click", () => this.toggleEvalOverlay());
    wrap.appendChild(this.evalBtn);
    // M21: third view mode — blueprint/CAD line-art elevation.
    this.cadBtn = document.createElement("button");
    this.cadBtn.textContent = "CAD";
    this.cadBtn.title = "CAD-style blueprint view (C)";
    this.cadBtn.addEventListener("click", () => this.toggleCad());
    wrap.appendChild(this.cadBtn);
    // M7 accessibility toggles: colour-blind palette and reduced motion.
    const cbBtn = document.createElement("button");
    cbBtn.textContent = "CB";
    cbBtn.title = "Colour-blind-safe palette";
    cbBtn.addEventListener("click", () => {
      setColorBlind(!isColorBlind());
      cbBtn.classList.toggle("active", isColorBlind());
    });
    wrap.appendChild(cbBtn);
    const rmBtn = document.createElement("button");
    rmBtn.textContent = "RM";
    rmBtn.title = "Reduce motion: freeze car interpolation and agent dots";
    rmBtn.addEventListener("click", () => {
      const on = !rmBtn.classList.contains("active");
      rmBtn.classList.toggle("active", on);
      this.cb.onReduceMotion(on);
    });
    wrap.appendChild(rmBtn);
    this.refreshToolButtons();
  }

  private refreshToolButtons(): void {
    const t = this.tool;
    this.toolButtons.get("select")!.classList.toggle("active", t.kind === "select");
    this.toolButtons.get("demolish")!.classList.toggle("active", t.kind === "demolish");
    this.toolButtons.get("elevator")!.classList.toggle("active", t.kind === "elevator" && t.ekind === "standard");
    this.toolButtons.get("express")!.classList.toggle("active", t.kind === "elevator" && t.ekind === "express");
    for (const [id, b] of this.facButtons) {
      b.classList.toggle("selected", t.kind === "facility" && t.id === id);
    }
  }

  private buildPalette(): void {
    const wrap = $("palette-groups");
    const groups: { title: string; ids: string[] }[] = [
      { title: "Rooms", ids: FACILITIES.filter((f) => f.category === "room").map((f) => f.id) },
      { title: "Services", ids: FACILITIES.filter((f) => f.category === "service").map((f) => f.id) },
      { title: "Green", ids: FACILITIES.filter((f) => f.category === "green").map((f) => f.id) },
      { title: "Transport", ids: FACILITIES.filter((f) => f.category === "transport" && !["elevator", "express"].includes(f.id)).map((f) => f.id) },
      { title: "Landmark", ids: FACILITIES.filter((f) => f.category === "landmark").map((f) => f.id) },
    ];
    for (const g of groups) {
      if (g.ids.length === 0) continue;
      const sec = document.createElement("div");
      sec.className = "palette-group";
      const h = document.createElement("h3");
      h.textContent = g.title;
      sec.appendChild(h);
      const items = document.createElement("div");
      items.className = "palette-items";
      for (const id of g.ids) {
        const d = def(id);
        const b = document.createElement("button");
        b.className = "fac-btn";
        b.innerHTML =
          `<span><span class="glyph" style="background:${facilityColor(id)}">${d.glyph}</span>${d.name}</span>` +
          `<span class="cost">$${d.cost.toLocaleString()} · ${d.upkeep}/day</span>`;
        b.addEventListener("click", () => this.setTool({ kind: "facility", id }));
        items.appendChild(b);
        this.facButtons.set(id, b);
      }
      sec.appendChild(items);
      wrap.appendChild(sec);
    }
  }

  private bindStatusButtons(): void {
    // M24: continuous speed slider (0 = paused) replaces the old 0/1/2/4x
    // buttons; the sim engine already takes any multiplier.
    const slider = $<HTMLInputElement>("speed-slider");
    slider.addEventListener("input", () => {
      this.setSpeedLocal(Number(slider.value));
      this.cb.onSpeed(this.speed);
    });
    this.syncSpeedLabel();
    $("btn-save").addEventListener("click", () => this.cb.onSave());
    $("btn-blueprint").addEventListener("click", () => this.cb.onSaveBlueprint());
    $("btn-photo").addEventListener("click", () => this.cb.onPhoto());
    $("btn-clip").addEventListener("click", () => this.toggleClip());
    $("btn-new").addEventListener("click", () => this.showNewDialog());
    $("btn-stats").addEventListener("click", () => {
      if (this.lastState) toggleStats(this.lastState);
    });
    $("btn-paper").addEventListener("click", () => {
      if (this.lastState) togglePaper(this.lastState);
    });
  }

  // ---- new-game dialog (M2 difficulties, M3 scenarios + daily) ----

  private buildNewDialog(): void {
    const wrap = $("new-presets");
    for (const d of Object.values(DIFFICULTIES)) {
      const b = document.createElement("button");
      b.className = "preset-btn";
      b.innerHTML =
        `<b>${d.name}</b>` +
        `<span class="dim">${d.blurb}</span>` +
        `<span class="preset-meta">Start $${d.startCash.toLocaleString()} · events ×${d.eventMult} · demand ×${d.demandMult}</span>`;
      b.addEventListener("click", () => {
        this.hideNewDialog();
        this.cb.onNewGame({ mode: "free", difficulty: d.id });
      });
      wrap.appendChild(b);
    }

    const scWrap = $("new-scenarios");
    for (const sc of SCENARIOS) {
      const b = document.createElement("button");
      b.className = "preset-btn";
      b.innerHTML =
        `<b>${sc.name}</b>` +
        `<span class="dim">${sc.tagline}</span>` +
        `<span class="preset-meta">${sc.objectives.length} objectives · ${DIFFICULTIES[sc.difficulty].name}</span>`;
      b.title = sc.description;
      b.addEventListener("click", () => {
        this.hideNewDialog();
        this.cb.onNewGame({ mode: "scenario", id: sc.id });
      });
      scWrap.appendChild(b);
    }

    const dailyWrap = $("new-daily");
    const date = todayUTC();
    const b = document.createElement("button");
    b.className = "preset-btn";
    b.innerHTML =
      `<b>Today — ${date}</b>` +
      `<span class="dim">Everyone gets the same tower. ${DAILY_DAYS} days, one score.</span>` +
      `<span class="preset-meta">Seeded run · share your result</span>`;
    b.addEventListener("click", () => {
      this.hideNewDialog();
      this.cb.onNewGame({ mode: "daily", date });
    });
    dailyWrap.appendChild(b);

    // M7 sandbox: deep pockets, everything unlocked, no events.
    const sbWrap = $("new-sandbox");
    const sb = document.createElement("button");
    sb.className = "preset-btn";
    sb.innerHTML =
      `<b>Sandbox</b>` +
      `<span class="dim">${DIFFICULTIES.sandbox.blurb}</span>` +
      `<span class="preset-meta">Deep pockets · no events · everything unlocked</span>`;
    sb.addEventListener("click", () => {
      this.hideNewDialog();
      this.cb.onNewGame({ mode: "free", difficulty: "sandbox" });
    });
    sbWrap.appendChild(sb);

    // M6: blueprint gallery + paste-a-code loader.
    this.renderBlueprintGallery();
    $("bp-load").addEventListener("click", () => this.loadBlueprintFromInput());
    $("bp-dismiss").addEventListener("click", () => this.hideBlueprintDialog());
    $("bp-dialog").addEventListener("click", (e) => {
      if (e.target === $("bp-dialog")) this.hideBlueprintDialog();
    });

    $("new-cancel").addEventListener("click", () => this.hideNewDialog());
    $("new-dialog").addEventListener("click", (e) => {
      if (e.target === $("new-dialog")) this.hideNewDialog();
    });
    $("daily-dismiss").addEventListener("click", () => this.hideDailyDialog());
    $("daily-dialog").addEventListener("click", (e) => {
      if (e.target === $("daily-dialog")) this.hideDailyDialog();
    });
  }

  private showNewDialog(): void {
    this.renderBlueprintGallery();
    $("new-dialog").classList.remove("hidden");
  }

  private hideNewDialog(): void {
    $("new-dialog").classList.add("hidden");
  }

  // ---- blueprints (M6): local gallery + code loader ----

  private renderBlueprintGallery(): void {
    const wrap = $("new-blueprints");
    wrap.innerHTML = "";
    for (const e of loadGallery()) {
      const row = document.createElement("div");
      row.className = "bp-row";
      const name = document.createElement("span");
      name.className = "bp-name";
      name.textContent = e.name;
      name.title = e.code;
      const date = document.createElement("span");
      date.className = "bp-date";
      date.textContent = e.date;
      const load = document.createElement("button");
      load.textContent = "Load";
      load.addEventListener("click", () => {
        this.hideNewDialog();
        this.cb.onNewGame({ mode: "blueprint", code: e.code });
      });
      const copy = document.createElement("button");
      copy.textContent = "Copy";
      copy.addEventListener("click", () => {
        void navigator.clipboard?.writeText(e.code);
        this.toast("Blueprint code copied.", "good");
      });
      const del = document.createElement("button");
      del.textContent = "Delete";
      del.addEventListener("click", () => {
        removeFromGallery(e.code);
        this.renderBlueprintGallery();
      });
      row.append(name, date, load, copy, del);
      wrap.appendChild(row);
    }
  }

  private loadBlueprintFromInput(): void {
    const input = $("bp-code") as HTMLInputElement;
    const code = input.value.trim();
    if (!code) return;
    const parsed = parseBlueprint(code);
    if (!parsed.ok) {
      this.toast(parsed.msg, "bad");
      return;
    }
    input.value = "";
    this.hideNewDialog();
    this.cb.onNewGame({ mode: "blueprint", code });
  }

  // Confirm-before-load dialog for blueprint links (#b=SB1....).
  showBlueprintInvite(name: string, code: string): void {
    const body = $("bp-dialog-body");
    body.innerHTML = "";
    const p = document.createElement("p");
    p.append("Blueprint \"");
    const b = document.createElement("b");
    b.textContent = name;
    p.append(b, "\" — load it as a fresh tower? Your current save stays until the new run is saved over it.");
    body.appendChild(p);
    const row = document.createElement("div");
    row.className = "dlg-actions";
    const load = document.createElement("button");
    load.textContent = "Load blueprint";
    load.className = "primary";
    load.addEventListener("click", () => {
      this.hideBlueprintDialog();
      this.cb.onNewGame({ mode: "blueprint", code });
    });
    const no = document.createElement("button");
    no.textContent = "Not now";
    no.addEventListener("click", () => this.hideBlueprintDialog());
    row.append(load, no);
    body.appendChild(row);
    $("bp-dialog").classList.remove("hidden");
  }

  private hideBlueprintDialog(): void {
    $("bp-dialog").classList.add("hidden");
  }

  // Incoming challenge from a URL hash (#d=SD1.… or #d=YYYY-MM-DD).
  showDailyInvite(opts: { date: string; score?: number }): void {
    const body = $("daily-dialog-body");
    body.innerHTML = "";
    const p = document.createElement("p");
    if (opts.score !== undefined) {
      p.innerHTML =
        `A daily result for <b>${opts.date}</b>: <b>${opts.score.toLocaleString()} points</b> (checksum OK). ` +
        `Same tower for everyone — think you can beat it?`;
    } else {
      p.innerHTML =
        `You're invited to the <b>${opts.date}</b> daily challenge. ` +
        `Same tower for everyone — ${DAILY_DAYS} days, one score.`;
    }
    body.appendChild(p);
    const row = document.createElement("div");
    row.className = "dlg-actions";
    const play = document.createElement("button");
    play.textContent = "Play this day";
    play.className = "primary";
    play.addEventListener("click", () => {
      this.hideDailyDialog();
      this.cb.onNewGame({ mode: "daily", date: opts.date });
    });
    const no = document.createElement("button");
    no.textContent = "Not now";
    no.addEventListener("click", () => this.hideDailyDialog());
    row.append(play, no);
    body.appendChild(row);
    $("daily-dialog").classList.remove("hidden");
  }

  private hideDailyDialog(): void {
    $("daily-dialog").classList.add("hidden");
  }

  // ---- per-frame update ----

  update(
    state: GameState,
    selectedUnit: number | null,
    selectedCell: { floor: number; col: number } | null = null,
    selectedPerson: Agent | null = null,
  ): void {
    this.lastState = state;
    this.updateStatus(state);
    this.updatePaletteLocks(state);
    this.updateBanners(state);
    this.updateComplaints(state);
    this.updateIncidents(state);
    this.updateSystems(state);
    this.updateFinance(state);
    renderPaperFeed(state);
    this.updateGoals(state);
    this.updateInspector(state, selectedUnit, selectedCell, selectedPerson);
    this.drainNotices(state);
    this.updateOverlay(state);
    refreshStats(state);
    refreshPaper(state);
  }

  // ---- tenant mood panel (M2) ----

  private complaintsSig = "";

  private updateComplaints(s: GameState): void {
    const list = computeComplaints(s);
    const sig = list.map((c) => c.id + c.severity).join("|");
    if (sig === this.complaintsSig) return;
    this.complaintsSig = sig;
    const body = $("complaints-body");
    body.innerHTML = "";
    if (list.length === 0) {
      const p = document.createElement("p");
      p.className = "dim";
      p.textContent = "All quiet — for now.";
      body.appendChild(p);
      return;
    }
    for (const c of list) {
      const el = document.createElement("div");
      el.className = `complaint ${c.severity}`;
      const icon = document.createElement("span");
      icon.className = "complaint-icon";
      icon.textContent = c.severity === "bad" ? "✖" : "⚠";
      const txt = document.createElement("div");
      const main = document.createElement("div");
      main.textContent = c.text;
      const hint = document.createElement("div");
      hint.className = "dim complaint-hint";
      hint.textContent = c.hint;
      txt.append(main, hint);
      el.append(icon, txt);
      body.appendChild(el);
    }
  }

  // ---- M14 incidents panel: active crises with an early-fix button ----

  private incidentsSig = "";

  private updateIncidents(s: GameState): void {
    const sec = $("incidents");
    const list = s.incidents ?? [];
    if (list.length === 0) {
      sec.classList.add("hidden");
      this.incidentsSig = "";
      return;
    }
    sec.classList.remove("hidden");
    const day = dayOf(s);
    const sig = list
      .map((i) => `${i.id}:${i.kind}:${i.floor ?? i.unitId ?? -1}:${day <= i.endDay}`)
      .join("|");
    if (sig === this.incidentsSig) return;
    this.incidentsSig = sig;
    const body = $("incidents-body");
    body.innerHTML = "";
    for (const inc of list) {
      const el = document.createElement("div");
      el.className = "complaint bad";
      const txt = document.createElement("div");
      const where =
        inc.kind === "burst" ? ` on floor ${inc.floor}` :
        inc.kind === "elevator" ? ` (col ${s.units.find((u) => u.id === inc.unitId)?.col ?? "?"})` :
        " across the tower";
      const left = Math.max(0, inc.endDay - day + 1);
      const main = document.createElement("div");
      main.textContent = `${INCIDENT_LABEL[inc.kind]}${where} — ${left} day${left === 1 ? "" : "s"} left.`;
      txt.appendChild(main);
      const btn = document.createElement("button");
      btn.className = "fin-btns-fix";
      btn.textContent = `Fix now ($${INCIDENT_COST[inc.kind].toLocaleString()})`;
      btn.disabled = s.cash < INCIDENT_COST[inc.kind];
      btn.addEventListener("click", () => this.cb.onFixIncident(inc.id));
      txt.appendChild(btn);
      el.appendChild(txt);
      body.appendChild(el);
    }
  }

  // ---- tower systems panel (M4): energy, water, eco rating ----

  private systemsSig = "";

  private updateSystems(s: GameState): void {
    const g = computeGreen(s);
    const ePct = g.energyLoad > 0 ? Math.min(100, Math.round((g.energyLoad / g.energySupply) * 100)) : 0;
    const wPct = g.waterLoad > 0 ? Math.min(100, Math.round((g.waterLoad / g.waterCap) * 100)) : 0;
    const sig =
      `${Math.round(g.energySupply)}/${Math.round(g.energyLoad)}|${Math.round(g.waterCap)}/${Math.round(g.waterLoad)}|${g.eco}` +
      `|${s.effects.map((e) => `${e.kind}${e.untilDay}`).join(",")}`;
    if (sig === this.systemsSig) return;
    this.systemsSig = sig;

    const body = $("systems-body");
    body.innerHTML = "";

    const row = (label: string, value: string, pct: number, bad: boolean): HTMLElement => {
      const wrap = document.createElement("div");
      wrap.className = "sys-row";
      const head = document.createElement("div");
      head.className = "sys-head";
      head.innerHTML = `<b>${label}</b> <span class="dim">${value}</span>`;
      const bar = document.createElement("div");
      bar.className = "bar sys-bar";
      const fill = document.createElement("span");
      fill.style.width = `${pct}%`;
      fill.style.background = bad ? "var(--bad)" : pct >= 85 ? "var(--warn)" : "var(--accent)";
      bar.appendChild(fill);
      wrap.append(head, bar);
      return wrap;
    };

    body.appendChild(
      row(
        "Energy",
        `${Math.round(g.energySupply)} / ${Math.round(g.energyLoad)} units`,
        ePct,
        g.energyShort > 0,
      ),
    );
    body.appendChild(
      row(
        "Water",
        `${Math.round(g.waterCap)} / ${Math.round(g.waterLoad)} units`,
        wPct,
        g.waterShort > 0,
      ),
    );

    const ecoWrap = document.createElement("div");
    ecoWrap.className = "sys-row";
    const ecoHead = document.createElement("div");
    ecoHead.className = "sys-head";
    ecoHead.innerHTML = `<b>Eco rating</b> <span class="dim">${g.eco} · ${ecoTier(g.eco)}</span>`;
    const ecoBar = document.createElement("div");
    ecoBar.className = "bar sys-bar";
    const ecoFill = document.createElement("span");
    ecoFill.style.width = `${g.eco}%`;
    ecoFill.style.background = "var(--good)";
    ecoBar.appendChild(ecoFill);
    ecoWrap.append(ecoHead, ecoBar);
    body.appendChild(ecoWrap);

    // M5: season notes and active timed effects.
    const info = seasonOf(s);
    const today = nowDay(s);
    const bits: string[] = [];
    if (info.name === "Winter") bits.push("Winter heating: +25% energy load.");
    if (info.name === "Summer") bits.push("Summer cooling: +20% energy load.");
    if (info.festival) bits.push("Festival day: footfall +30% today.");
    for (const e of s.effects) {
      if (e.untilDay < today) continue;
      bits.push(`${EFFECT_LABEL[e.kind]}: ${e.untilDay - today + 1}d left.`);
    }
    if (bits.length > 0) {
      const note = document.createElement("div");
      note.className = "dim complaint-hint";
      note.textContent = bits.join(" ");
      body.appendChild(note);
    }

    const hint = document.createElement("div");
    hint.className = "dim complaint-hint";
    const premium = Math.round(g.energyCost + g.waterCost);
    hint.textContent =
      premium > 0
        ? `Grid & water premium $${premium.toLocaleString()}/day. Solar arrays, water recyclers and gardens cut it — and lift the eco rating that gates 4★+.`
        : `Self-sufficient on energy and water. Green grants arrive at eco 30+.`;
    body.appendChild(hint);
  }

  // ---- finances panel (M12): market, rent levels, lease sat, loan, tax ----

  private financeSig = "";

  private updateFinance(s: GameState): void {
    const day = dayOf(s);
    const m = marketAt(s.seed, day);
    const value = towerValue(s);
    const loan = s.loan ?? 0;
    const head = loanHeadroom(s);
    const lease = leaseSatOf(s);
    const sig =
      `${m.state}|${rentTierOf(s, "condo")}|${rentTierOf(s, "office")}|${loan}|${value}|${lease}|${day}`;
    if (sig === this.financeSig) return;
    this.financeSig = sig;

    const body = $("finance-body");
    body.innerHTML = "";

    // Market of the current quarter.
    const nextReview = (m.quarter + 1) * QUARTER_DAYS + 1;
    const mkt = document.createElement("div");
    mkt.className = "fin-row";
    mkt.innerHTML =
      `<div class="fin-head"><b>Market — ${m.label}</b><span class="dim">renews day ${nextReview}</span></div>` +
      `<div class="fin-note">Rent income ×${m.income} · move-ins ×${m.pull}. The market turns each quarter (${QUARTER_DAYS} days).</div>`;
    body.appendChild(mkt);

    // Lease satisfaction bar.
    const leaseRow = document.createElement("div");
    leaseRow.className = "fin-row";
    const leaseHead = document.createElement("div");
    leaseHead.className = "fin-head";
    leaseHead.innerHTML = `<b>Lease satisfaction</b><span class="dim">${lease}%</span>`;
    const leaseBar = document.createElement("div");
    leaseBar.className = "bar fin-bar";
    const leaseFill = document.createElement("span");
    leaseFill.style.width = `${lease}%`;
    leaseFill.style.background = lease >= 60 ? "var(--good)" : lease >= 40 ? "var(--warn)" : "var(--bad)";
    leaseBar.appendChild(leaseFill);
    leaseRow.append(leaseHead, leaseBar);
    body.appendChild(leaseRow);

    // Rent levels per rent-charging room type.
    for (const kind of ["condo", "office"] as const) {
      const row = document.createElement("div");
      row.className = "fin-row";
      const cur = rentTierOf(s, kind);
      const head = document.createElement("div");
      head.className = "fin-head";
      const t = RENT_TIERS[cur];
      head.innerHTML =
        `<b>${kind === "condo" ? "Condo" : "Office"} rent</b><span class="dim">income ×${(t.income * m.income).toFixed(2)} · pull ×${(t.pull * m.pull).toFixed(2)}</span>`;
      const seg = document.createElement("div");
      seg.className = "fin-seg";
      for (const tier of Object.keys(RENT_TIERS) as RentTier[]) {
        const b = document.createElement("button");
        b.textContent = RENT_TIERS[tier].label;
        b.title =
          tier === "discount"
            ? "Cheaper rent: slower income, faster move-ins"
            : tier === "premium"
              ? "Pricey rent: more income, slower move-ins, grumbles in a weak market"
              : "The balanced default";
        if (tier === cur) b.classList.add("active");
        b.addEventListener("click", () => this.cb.onSetRentTier(kind, tier));
        seg.appendChild(b);
      }
      row.append(head, seg);
      body.appendChild(row);
    }

    // Tower value + loan line.
    const valRow = document.createElement("div");
    valRow.className = "fin-row";
    const valHead = document.createElement("div");
    valHead.className = "fin-head";
    valHead.innerHTML = `<b>Tower value</b><span class="dim">$${value.toLocaleString()}</span>`;
    valRow.appendChild(valHead);
    if (loan > 0) {
      const loanNote = document.createElement("div");
      loanNote.className = "fin-note";
      loanNote.textContent = `Loan $${loan.toLocaleString()} · interest $${Math.round(loan * LOAN_RATE).toLocaleString()}/day.`;
      valRow.appendChild(loanNote);
    }
    const btns = document.createElement("div");
    btns.className = "fin-btns";
    const borrowBtn = document.createElement("button");
    borrowBtn.textContent = `Borrow $${(LOAN_STEP / 1000).toFixed(0)}k`;
    borrowBtn.disabled = head <= 0;
    borrowBtn.title = head > 0 ? `Headroom: $${head.toLocaleString()} (50% of tower value)` : "No headroom — grow the tower";
    borrowBtn.addEventListener("click", () => this.cb.onBorrow());
    const repayBtn = document.createElement("button");
    repayBtn.textContent = loan > 0 ? "Repay" : "No loan";
    repayBtn.disabled = loan <= 0 || s.cash <= 0;
    repayBtn.title = "Repay as much of the loan as your cash allows";
    repayBtn.addEventListener("click", () => this.cb.onRepayLoan());
    btns.append(borrowBtn, repayBtn);
    valRow.appendChild(btns);
    body.appendChild(valRow);

    // Next property tax.
    const taxRow = document.createElement("div");
    taxRow.className = "fin-note";
    // Next property tax: days 91, 181, 271, … (the day a quarter ends).
    const dueDay = day + ((((90 - day) % 90) + 90) % 90) + 1;
    taxRow.textContent =
      loan > 0
        ? `Property tax ≈ $${propertyTaxDue(s).toLocaleString()} due day ${dueDay}.`
        : `Property tax (${(TAX_RATE * 100).toFixed(2)}% of value, ≈$${propertyTaxDue(s).toLocaleString()}) lands day ${dueDay}.`;
    body.appendChild(taxRow);
  }

  // ---- objectives panel (M2 goal ladder; M3 scenario/daily modes) ----

  private goalsSig = "";

  private updateGoals(s: GameState): void {
    const title = $("goals-title");
    const body = $("goals-body");

    if (s.scenario) {
      const def = scenarioById(s.scenario.id);
      if (!def) return;
      title.textContent = "Scenario";
      const sig = `scen:${def.id}|${s.scenario.done.join(",")}`;
      if (sig === this.goalsSig) return;
      this.goalsSig = sig;
      body.innerHTML = "";
      this.renderObjectives(body, def.objectives, s.scenario.done, s);
      return;
    }

    if (s.daily) {
      title.textContent = "Daily challenge";
      const day = Math.min(dayOf(s), s.daily.days);
      const score = dailyScore(s);
      const sig = `daily:${s.daily.date}|${day}|${Math.round(score / 25)}`;
      if (sig === this.goalsSig) return;
      this.goalsSig = sig;
      body.innerHTML = "";
      const head = document.createElement("div");
      head.className = "goal current";
      const headTxt = document.createElement("div");
      headTxt.className = "goal-head";
      headTxt.innerHTML = `<b>${s.daily.date}</b>&nbsp;· day ${day} of ${s.daily.days}`;
      head.appendChild(headTxt);
      const bar = document.createElement("div");
      bar.className = "bar goal-bar";
      const fill = document.createElement("span");
      fill.style.width = `${Math.round((day / s.daily.days) * 100)}%`;
      fill.style.background = "var(--accent)";
      bar.appendChild(fill);
      const scoreLine = document.createElement("div");
      scoreLine.className = "dim goal-progress";
      scoreLine.textContent = `Score so far: ${score.toLocaleString()}`;
      const hint = document.createElement("div");
      hint.className = "dim complaint-hint";
      hint.textContent =
        "Bank, population, stars and needs build the score; stress drags it down. " +
        "The run ends automatically on the final day.";
      head.append(bar, scoreLine, hint);
      body.appendChild(head);
      return;
    }

    title.textContent = "Goals";
    const cur = currentGoal(s);
    const sig = s.goalsDone.join(",") + "|" + (cur?.id ?? "");
    if (sig === this.goalsSig) return;
    this.goalsSig = sig;
    body.innerHTML = "";
    this.renderObjectives(body, GOALS, s.goalsDone, s);
  }

  // Shared renderer for the goal ladder and scenario objectives: done entries
  // collapse, the first unsatisfied one expands with progress + hint.
  private renderObjectives(
    body: HTMLElement,
    objectives: Goal[],
    doneIds: string[],
    s: GameState,
  ): void {
    const cur = objectives.find((o) => !doneIds.includes(o.id));
    for (const g of objectives) {
      const done = doneIds.includes(g.id);
      const isCur = cur?.id === g.id;
      const el = document.createElement("div");
      el.className = "goal" + (done ? " done" : isCur ? " current" : "");
      const head = document.createElement("div");
      head.className = "goal-head";
      const mark = document.createElement("span");
      mark.className = "goal-mark";
      mark.textContent = done ? "✓" : isCur ? "▶" : "·";
      const title = document.createElement("span");
      title.textContent = g.title;
      head.append(mark, title);
      el.appendChild(head);
      if (isCur) {
        const desc = document.createElement("div");
        desc.className = "goal-desc";
        desc.textContent = g.desc;
        el.appendChild(desc);
        if (g.progress) {
          const [have, need] = g.progress(s);
          const frac = g.invert
            ? have <= need
              ? 1
              : Math.max(0, 1 - (have - need) / need)
            : Math.min(1, have / need);
          const bar = document.createElement("div");
          bar.className = "bar goal-bar";
          const fill = document.createElement("span");
          fill.style.width = `${Math.round(frac * 100)}%`;
          fill.style.background = frac >= 0.999 ? "var(--good)" : frac >= 0.5 ? "var(--warn)" : "var(--bad)";
          bar.appendChild(fill);
          const lbl = document.createElement("div");
          lbl.className = "dim goal-progress";
          lbl.textContent = `${have.toLocaleString()} / ${need.toLocaleString()}`;
          el.append(bar, lbl);
        }
        const hint = document.createElement("div");
        hint.className = "dim complaint-hint";
        hint.textContent = g.hint;
        el.appendChild(hint);
      }
      body.appendChild(el);
    }
  }

  private updateStatus(s: GameState): void {
    const day = Math.floor(s.tick / TICKS_PER_DAY) + 1;
    $("st-day").textContent = s.daily ? `${Math.min(day, s.daily.days)}/${s.daily.days}` : String(day);
    const info = seasonOf(s);
    $("st-season").textContent = info.festival ? `${info.name} · festival` : info.name;
    // M14: today's weather, with the honest forecast in the tooltip.
    const wx = weatherOf(s);
    const wxEl = $("st-weather");
    const tomorrow = forecast(s, 1)[0];
    wxEl.textContent = wx.label;
    wxEl.title = `Today: footfall ×${wx.footfall}, energy ×${wx.energy} · Tomorrow: ${tomorrow.label}`;
    wxEl.style.color =
      wx.weather === "storm" ? "var(--bad)" : wx.weather === "heat" || wx.weather === "snow" ? "var(--warn)" : "";
    const mins = (s.tick % TICKS_PER_DAY) * 30;
    const hh = String(Math.floor((6 + mins / 60) % 24)).padStart(2, "0");
    const mm = String(mins % 60).padStart(2, "0");
    $("st-clock").textContent = `${hh}:${mm}`;
    $("st-cash").textContent = `$${Math.round(s.cash).toLocaleString()}`;
    $("st-cash").style.color = s.cash < 0 ? "var(--bad)" : "";
    $("st-stars").textContent = "★".repeat(s.stars) + "☆".repeat(5 - s.stars);
    $("st-res").textContent = String(Math.round(s.people.residents));
    $("st-work").textContent = String(Math.round(s.people.workers));
    $("st-vis").textContent = String(Math.round(s.people.visitors + s.people.guests));
    const fill = $("st-stressfill");
    fill.style.width = `${Math.round(s.people.stress)}%`;
    fill.style.background = s.people.stress > 60 ? "var(--bad)" : s.people.stress > 35 ? "var(--warn)" : "var(--good)";
    $("st-demand").textContent = `${Math.round(s.demandMet * 100)}%`;
    $("st-wait").textContent = `${Math.round(s.avgWaitEwma * 30)}m`;
  }

  private updatePaletteLocks(s: GameState): void {
    for (const [id, b] of this.facButtons) {
      const locked = !isSandbox(s) && def(id).unlockStars > s.stars;
      b.classList.toggle("locked", locked);
      b.disabled = locked;
      b.title = locked ? `Unlocks at ${def(id).unlockStars}★` : def(id).name;
    }
  }

  private updateBanners(s: GameState): void {
    const wrap = $("banners");
    let key = "";
    if (s.vip && s.vip.phase === "scheduled") key = `vip${s.vip.visitDay}`;
    if (s.bomb && s.bomb.phase !== "gone") key += `|bomb${s.bomb.floor}${s.bomb.phase}`;
    if (key === this.bannerKey) return;
    this.bannerKey = key;
    wrap.innerHTML = "";

    if (s.vip && s.vip.phase === "scheduled") {
      const b = document.createElement("div");
      b.className = "banner info";
      b.textContent = `A VIP inspects the tower on day ${s.vip.visitDay}. Keep waits short, needs met and stress low.`;
      wrap.appendChild(b);
    }
    if (s.bomb && s.bomb.phase !== "gone") {
      const b = document.createElement("div");
      b.className = "banner bad";
      const txt = document.createElement("span");
      txt.textContent =
        s.bomb.phase === "call"
          ? `Bomb threat on floor ${s.bomb.floor}! Resolves day ${s.bomb.resolveDay}.`
          : `Security is defusing the device on floor ${s.bomb.floor}…`;
      b.appendChild(txt);
      if (s.bomb.phase === "call") {
        const pay = document.createElement("button");
        pay.textContent = `Pay $${s.bomb.payCost.toLocaleString()}`;
        pay.addEventListener("click", () => {
          const r = payRansom(s);
          if (!r.ok && r.msg) this.toast(r.msg, "bad");
        });
        b.appendChild(pay);
        if (s.bomb.securityChoice) {
          const tr = document.createElement("button");
          tr.textContent = "Trust security";
          tr.addEventListener("click", () => {
            const r = trustSecurity(s);
            if (!r.ok && r.msg) this.toast(r.msg, "bad");
          });
          b.appendChild(tr);
        }
      }
      wrap.appendChild(b);
    }
  }

  private inspectorSig = "";
  private lastCard = "none";
  private trafficEl: HTMLSpanElement | null = null;
  private roomEvalEl: HTMLDivElement | null = null;

  private updateInspector(
    s: GameState,
    selectedUnit: number | null,
    selectedCell: { floor: number; col: number } | null,
    selectedPerson: Agent | null = null,
  ): void {
    const sec = $("inspector");
    const body = $("inspector-body");
    const h2 = sec.querySelector("h2")!;
    const u = selectedUnit !== null ? s.units.find((x) => x.id === selectedUnit) : undefined;
    // Switching card type must invalidate every cached signature, or a
    // re-selection could early-return over another card's DOM.
    const card = u ? "unit" : selectedPerson ? "person" : selectedCell ? "room" : "none";
    if (card !== this.lastCard) {
      this.lastCard = card;
      this.inspectorSig = "";
      this.roomSig = "";
      this.personSig = "";
      this.roomEvalEl = null;
    }
    if (!u) {
      // M13: a tapped person sits above rooms and shafts.
      if (selectedPerson) {
        this.updatePersonInspector(s, body, h2, selectedPerson);
        return;
      }
      // M11: with no shaft selected, a room cell gets its own card.
      const cellId = selectedCell ? cellAt(s, selectedCell.floor, selectedCell.col) : null;
      if (selectedCell && cellId) {
        this.updateRoomInspector(s, body, h2, selectedCell.floor, selectedCell.col, cellId);
        return;
      }
      sec.classList.add("hidden");
      this.inspectorSig = "";
      this.roomSig = "";
      this.personSig = "";
      this.trafficEl = null;
      this.roomEvalEl = null;
      return;
    }
    h2.textContent = "Elevator";
    const wasHidden = sec.classList.contains("hidden");
    sec.classList.remove("hidden");

    // Only rebuild the DOM when something structural changes; traffic updates
    // in place so buttons keep focus.
    const broken = u.cars.filter((c) => (c.outFor ?? 0) > 0).length;
    const sig =
      `${u.id}|${u.carCount}|${u.customStops}|${u.stops.join(",")}|${u.bottom}|${u.top}` +
      `|${u.speedLevel ?? 0}|${u.carLevel ?? 0}|${u.controller ?? "relay"}` +
      `|${JSON.stringify(u.schedule ?? null)}|${u.standby ?? ""}|${broken}`;
    if (sig === this.inspectorSig) {
      if (this.trafficEl) this.trafficEl.textContent = trafficText(u);
      return;
    }
    this.inspectorSig = sig;
    body.innerHTML = "";
    this.trafficEl = null;

    const kindName = u.kind === "standard" ? "Elevator" : "Express Elevator";
    const row1 = document.createElement("div");
    row1.innerHTML = `<b>${kindName}</b> · col ${u.col} · floors ${u.bottom}–${u.top}`;
    body.appendChild(row1);

    const cars = document.createElement("div");
    cars.className = "insp-row";
    const dec = document.createElement("button");
    dec.textContent = "−";
    dec.disabled = u.carCount <= 1;
    dec.addEventListener("click", () => this.cb.onCars(u.id, -1));
    const lbl = document.createElement("span");
    lbl.className = "grow";
    this.trafficEl = document.createElement("span");
    this.trafficEl.textContent = trafficText(u);
    lbl.textContent = `${u.carCount} car${u.carCount > 1 ? "s" : ""} · `;
    lbl.appendChild(this.trafficEl);
    const inc = document.createElement("button");
    inc.textContent = "+";
    inc.disabled = u.carCount >= 4;
    inc.addEventListener("click", () => this.cb.onCars(u.id, +1));
    cars.append(dec, lbl, inc);
    body.appendChild(cars);

    // M10: breakdown banner + rush repair.
    if (broken > 0) {
      const bd = document.createElement("div");
      bd.className = "insp-row";
      const warn = document.createElement("span");
      warn.className = "grow";
      warn.textContent = `${broken} car${broken > 1 ? "s" : ""} out of service`;
      const fix = document.createElement("button");
      const fee = repairCost(u) * broken;
      fix.textContent = `Repair now ($${fee.toLocaleString()})`;
      fix.addEventListener("click", () => this.cb.onRepairCars(u.id));
      bd.append(warn, fix);
      body.appendChild(bd);
    }

    // M10: speed / car-size upgrades.
    const speedLvl = u.speedLevel ?? 0;
    const speedRow = document.createElement("div");
    speedRow.className = "insp-row";
    const speedLbl = document.createElement("span");
    speedLbl.className = "grow";
    speedLbl.textContent = `Speed level ${speedLvl + 1}/${SPEED_LEVELS}`;
    const speedBtn = document.createElement("button");
    if (speedLvl >= SPEED_LEVELS - 1) {
      speedBtn.textContent = "Max";
      speedBtn.disabled = true;
    } else {
      const sc = speedUpgradeCost(u);
      speedBtn.textContent = `Upgrade ($${sc.toLocaleString()})`;
      speedBtn.addEventListener("click", () => this.cb.onUpgradeSpeed(u.id));
    }
    speedRow.append(speedLbl, speedBtn);
    body.appendChild(speedRow);

    const sizeLvl = u.carLevel ?? 0;
    const sizeRow = document.createElement("div");
    sizeRow.className = "insp-row";
    const sizeLbl = document.createElement("span");
    sizeLbl.className = "grow";
    sizeLbl.textContent = `Car class ${sizeLvl + 1}/${CAR_LEVELS}`;
    const sizeBtn = document.createElement("button");
    if (sizeLvl >= CAR_LEVELS - 1) {
      sizeBtn.textContent = "Max";
      sizeBtn.disabled = true;
    } else {
      const cc = carSizeUpgradeCost(u);
      sizeBtn.textContent = `Enlarge ($${cc.toLocaleString()})`;
      sizeBtn.addEventListener("click", () => this.cb.onUpgradeCarSize(u.id));
    }
    sizeRow.append(sizeLbl, sizeBtn);
    body.appendChild(sizeRow);

    // M10: controller tier.
    const ctrl = u.controller ?? "relay";
    const ctrlRow = document.createElement("div");
    ctrlRow.className = "insp-row";
    const ctrlLbl = document.createElement("span");
    ctrlLbl.className = "grow";
    ctrlLbl.textContent = `Controller: ${ctrl}`;
    ctrlRow.appendChild(ctrlLbl);
    const nextTier = CONTROLLER_ORDER[CONTROLLER_ORDER.indexOf(ctrl) + 1] as ControllerTier | undefined;
    if (nextTier) {
      const cbtn = document.createElement("button");
      cbtn.textContent = `${nextTier === "group" ? "Group" : "Smart"} ($${CONTROLLER_COST[nextTier].toLocaleString()})`;
      cbtn.addEventListener("click", () => this.cb.onSetController(u.id, nextTier));
      ctrlRow.appendChild(cbtn);
    }
    body.appendChild(ctrlRow);

    // M10: dispatch schedule (mode per part of the day).
    const schedTitle = document.createElement("div");
    schedTitle.className = "dim";
    schedTitle.style.fontSize = "12px";
    schedTitle.textContent = "Dispatch by time of day:";
    body.appendChild(schedTitle);
    const slots: DaySlot[] = ["night", "morning", "afternoon", "evening"];
    const slotNames: Record<DaySlot, string> = { night: "Night", morning: "Morning", afternoon: "Afternoon", evening: "Evening" };
    const modes: DispatchMode[] = ["standard", "morningRush", "eveningRush", "lunch", "zoned", "destination"];
    for (const slot of slots) {
      const row = document.createElement("div");
      row.className = "insp-row";
      const sl = document.createElement("span");
      sl.className = "grow";
      sl.textContent = slotNames[slot];
      const sel = document.createElement("select");
      sel.className = "sched-sel";
      const cur = u.schedule?.[slot] ?? "standard";
      for (const m of modes) {
        const opt = document.createElement("option");
        opt.value = m;
        opt.textContent = MODE_LABEL[m];
        if (!modeAllowed(m, ctrl)) opt.disabled = true;
        sel.appendChild(opt);
      }
      sel.value = cur;
      sel.addEventListener("change", () => this.cb.onSetSchedule(u.id, slot, sel.value as DispatchMode));
      row.append(sl, sel);
      body.appendChild(row);
    }

    // M10: standby floor for idle cars.
    const sbRow = document.createElement("div");
    sbRow.className = "insp-row";
    const sbLbl = document.createElement("span");
    sbLbl.className = "grow";
    sbLbl.textContent = "Idle cars park at";
    const sbSel = document.createElement("select");
    sbSel.className = "sched-sel";
    const auto = document.createElement("option");
    auto.value = "";
    auto.textContent = "Auto (mode default)";
    sbSel.appendChild(auto);
    for (let f = u.bottom; f <= u.top; f++) {
      const opt = document.createElement("option");
      opt.value = String(f);
      opt.textContent = `Floor ${f}`;
      sbSel.appendChild(opt);
    }
    sbSel.value = u.standby != null ? String(u.standby) : "";
    sbSel.addEventListener("change", () =>
      this.cb.onSetStandby(u.id, sbSel.value === "" ? null : Number(sbSel.value)),
    );
    sbRow.append(sbLbl, sbSel);
    body.appendChild(sbRow);

    const stopsTitle = document.createElement("div");
    stopsTitle.className = "dim";
    stopsTitle.style.fontSize = "12px";
    stopsTitle.textContent = u.customStops ? "Served floors (click to toggle):" : "Serves every floor in span. Click a floor to customize:";
    body.appendChild(stopsTitle);
    const grid = document.createElement("div");
    grid.className = "stops";
    for (let f = u.top; f >= u.bottom; f--) {
      const b = document.createElement("button");
      b.className = "stop-btn" + (u.stops.includes(f) ? " on" : "");
      b.textContent = String(f);
      b.addEventListener("click", () => this.cb.onToggleStop(u.id, f));
      grid.appendChild(b);
    }
    body.appendChild(grid);

    const rm = document.createElement("button");
    rm.textContent = "Remove elevator (30% refund)";
    rm.style.marginTop = "6px";
    rm.addEventListener("click", () => this.cb.onRemoveElevator(u.id));
    body.appendChild(rm);

    // The inspector sits below the (scrollable) palette: bring it into view
    // when it opens — after the body is built, so the scroll target has its
    // final height.
    if (wasHidden) sec.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  // M13 person card: who the tapped agent is, how they feel, what bugs them.
  private personSig = "";

  private updatePersonInspector(
    s: GameState,
    body: HTMLElement,
    h2: HTMLElement,
    person: Agent,
  ): void {
    const sec = $("inspector");
    const wasHidden = sec.classList.contains("hidden");
    sec.classList.remove("hidden");
    h2.textContent = "Person";
    const profile = agentProfile(s.seed, person.id);
    const mood = agentMood(s, person.id);
    const moodR = Math.round(mood);
    const { home, work } = agentHomes(s, person.id, person.purpose);
    const role = ["Resident", "Worker", "Visitor"][person.purpose];
    const doing =
      person.mode === "walk"
        ? `Walking to floor ${person.target}`
        : person.mode === "wait"
          ? "Waiting for a car"
          : person.mode === "ride"
            ? `Riding shaft col ${s.units.find((u) => u.id === person.unitId)?.col ?? "?"}`
            : "Taking in the view";
    const sig =
      `${person.id}|${moodR}|${person.floor}|${person.mode}|${person.target}|${home}|${work}`;
    if (sig === this.personSig) return; // mood moves slowly; rebuild on change
    this.personSig = sig;
    body.innerHTML = "";

    const head = document.createElement("div");
    head.innerHTML = `<b>${profile.name}</b> · ${role}`;
    body.appendChild(head);

    const moodRow = document.createElement("div");
    moodRow.className = "fin-row";
    const moodHead = document.createElement("div");
    moodHead.className = "fin-head";
    moodHead.innerHTML = `<b>Mood</b><span class="dim">${moodR}%</span>`;
    const moodBar = document.createElement("div");
    moodBar.className = "bar fin-bar";
    const moodFill = document.createElement("span");
    moodFill.style.width = `${moodR}%`;
    moodFill.style.background =
      moodR >= 60 ? "var(--good)" : moodR >= 40 ? "var(--warn)" : "var(--bad)";
    moodBar.appendChild(moodFill);
    moodRow.append(moodHead, moodBar);
    body.appendChild(moodRow);

    const facts = document.createElement("div");
    facts.className = "fin-note";
    const where = [
      home !== null ? `home on floor ${home}` : null,
      work !== null ? `works on floor ${work}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    facts.textContent = `${doing}${where ? ` · ${where}` : ""}. ${profile.note}`;
    body.appendChild(facts);
    if (wasHidden) sec.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  // M11 room card: stats + one-off extras for the selected cell.
  private roomSig = "";

  private updateRoomInspector(
    s: GameState,
    body: HTMLElement,
    h2: HTMLElement,
    floor: number,
    col: number,
    facilityId: string,
  ): void {
    const sec = $("inspector");
    const d = def(facilityId);
    const owned = extrasAt(s, floor, col);
    const sig = `${floor}|${col}|${facilityId}|${owned.join(",")}`;
    h2.textContent = "Room";
    const wasHidden = sec.classList.contains("hidden");
    sec.classList.remove("hidden");
    if (sig === this.roomSig) {
      // Live field: satisfaction drifts with wait and coverage, so refresh
      // the score in place instead of rebuilding the card.
      if (this.roomEvalEl) this.roomEvalEl.textContent = roomEvalLine(s, floor, col);
      return;
    } // only rebuild on structural change
    this.roomSig = sig;
    body.innerHTML = "";

    const row1 = document.createElement("div");
    row1.innerHTML = `<b>${d.name}</b> · floor ${floor} · col ${col}`;
    body.appendChild(row1);
    this.roomEvalEl = document.createElement("div");
    this.roomEvalEl.className = "insp-row";
    this.roomEvalEl.textContent = roomEvalLine(s, floor, col);
    body.appendChild(this.roomEvalEl);

    // Stats line: capacities, demand and relief/coverage.
    const bits: string[] = [];
    if (d.capResidents) bits.push(`${d.capResidents} residents`);
    if (d.capWorkers) bits.push(`${d.capWorkers} workers`);
    if (d.capGuests) bits.push(`${d.capGuests} hotel rooms`);
    if (d.demand && d.demandCap) bits.push(`serves ${d.demandCap} ${d.demand}/day`);
    if (d.relief) bits.push(d.radius ? `relief, covers ±${d.radius} floors` : "relief, whole tower");
    if (d.maintMult) bits.push("calms nearby elevator breakdowns");
    if (bits.length > 0) {
      const st = document.createElement("div");
      st.className = "dim";
      st.style.fontSize = "12px";
      st.textContent = bits.join(" · ");
      body.appendChild(st);
    }

    const exTitle = document.createElement("div");
    exTitle.className = "dim";
    exTitle.style.fontSize = "12px";
    exTitle.textContent = "Extras (one-off):";
    body.appendChild(exTitle);

    for (const e of extrasFor(facilityId)) {
      const row = document.createElement("div");
      row.className = "insp-row";
      const lbl = document.createElement("span");
      lbl.className = "grow";
      const has = owned.includes(e.id);
      lbl.textContent = has ? `✓ ${e.name}` : e.name;
      if (has) lbl.style.color = "var(--good, #6c6)";
      lbl.title = e.desc;
      row.appendChild(lbl);
      const btn = document.createElement("button");
      if (has) {
        btn.textContent = "Installed";
        btn.disabled = true;
      } else if (e.unlockStars > s.stars && !isSandbox(s)) {
        btn.textContent = `Locked ${e.unlockStars}★`;
        btn.disabled = true;
      } else {
        btn.textContent = `$${e.cost.toLocaleString()}`;
        btn.addEventListener("click", () => this.cb.onBuyExtra(floor, col, e.id));
      }
      row.appendChild(btn);
      body.appendChild(row);
    }
    if (wasHidden) sec.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  private drainNotices(s: GameState): void {
    if (s.notices.length === 0) return;
    const wrap = $("toasts");
    for (const n of s.notices) {
      const el = document.createElement("div");
      el.className = `toast ${n.kind}`;
      el.textContent = n.text;
      wrap.appendChild(el);
      this.toasts.push({ el, until: performance.now() + 7000 });
    }
    s.notices = [];
    while (this.toasts.length > 6) {
      const t = this.toasts.shift()!;
      t.el.remove();
    }
  }

  private overlayKey = "";

  // M7 post-win recap: unlocked achievements, names joined inline.
  private achievementLine(s: GameState): string {
    const got = ACHIEVEMENTS.filter((a) => s.achievements.includes(a.id));
    if (got.length === 0) return "";
    return `<p class="dim">Achievements ${got.length}/${ACHIEVEMENTS.length}: ${got.map((a) => a.name).join(" · ")}</p>`;
  }

  private updateOverlay(s: GameState): void {
    const ov = $("overlay");
    const card = $("overlay-card");
    let key = "";
    if (s.daily && s.flags.over) key = "daily";
    else if (s.flags.won) key = s.scenario ? `scenario:${s.scenario.id}` : "won";
    else if (s.flags.over) key = "over";
    if (key === this.overlayKey) return; // don't rebuild while shown
    this.overlayKey = key;

    if (key === "daily") {
      ov.classList.remove("hidden");
      this.buildDailyResult(card, s);
    } else if (key.startsWith("scenario:")) {
      const def = scenarioById(key.slice("scenario:".length));
      ov.classList.remove("hidden");
      card.innerHTML =
        `<h1>Scenario complete</h1><p><b>${def?.name ?? "Scenario"}</b> — every objective met. ` +
        `Final cash $${Math.round(s.cash).toLocaleString()} · ${Math.round(s.people.residents + s.people.workers).toLocaleString()} tenants · ${s.stars}★.</p>` +
        this.achievementLine(s);
      const b = document.createElement("button");
      b.textContent = "Start a new run";
      b.addEventListener("click", () => this.showNewDialog());
      card.appendChild(b);
    } else if (key === "won") {
      ov.classList.remove("hidden");
      card.innerHTML =
        "<h1>★ The Beacon shines</h1><p>Your 5★ tower crowns the skyline. Skyrise is complete — " +
        `you served ${Math.round(s.lifetime.served).toLocaleString()} visits and earned $${Math.round(s.lifetime.earned).toLocaleString()}.</p>` +
        this.achievementLine(s);
      const b = document.createElement("button");
      b.textContent = "Build a new tower";
      b.addEventListener("click", () => this.showNewDialog());
      card.appendChild(b);
    } else if (key === "over") {
      ov.classList.remove("hidden");
      card.innerHTML =
        "<h1>Bankrupt</h1><p>Thirty days in the red and the bank took the tower. " +
        "Watch upkeep — empty facilities still cost money every day.</p>";
      const b = document.createElement("button");
      b.textContent = "Try again";
      b.addEventListener("click", () => this.showNewDialog());
      card.appendChild(b);
    } else {
      ov.classList.add("hidden");
    }
  }

  // Daily-challenge result card: score, breakdown, share code (M3).
  private buildDailyResult(card: HTMLElement, s: GameState): void {
    const date = s.daily?.date ?? "";
    const bankrupt = s.bankruptDays >= 30;
    card.innerHTML = "";
    const h1 = document.createElement("h1");
    h1.textContent = bankrupt ? `Bankrupt — ${date}` : `Challenge complete — ${date}`;
    card.appendChild(h1);
    const blurb = document.createElement("p");
    blurb.textContent = bankrupt
      ? "The run ended early: thirty days in the red. Here's what the tower was worth anyway."
      : "Thirty days up. Here's the final tally.";
    card.appendChild(blurb);

    const score = dailyScore(s);
    const big = document.createElement("div");
    big.className = "daily-score";
    big.textContent = score.toLocaleString();
    card.appendChild(big);
    const cap = document.createElement("div");
    cap.className = "dim daily-score-cap";
    cap.textContent = "points";
    card.appendChild(cap);

    const pop = Math.round(s.people.residents + s.people.workers);
    const rows: [string, number][] = [
      ["Cash", Math.round(s.cash / 50)],
      [`Population (${pop.toLocaleString()})`, pop * 8],
      [`Stars (${s.stars})`, s.stars * 400],
      [`Needs met (${Math.round(s.demandMet * 100)}%)`, Math.round(s.demandMet * 250)],
      [`Visits served (${Math.round(s.lifetime.served).toLocaleString()})`, Math.round(s.lifetime.served / 8)],
      [`Stress (${Math.round(s.people.stress)})`, -Math.round(s.people.stress * 4)],
    ];
    const table = document.createElement("table");
    table.className = "stats-table daily-breakdown";
    for (const [label, v] of rows) {
      const tr = table.insertRow();
      const td1 = tr.insertCell();
      td1.textContent = label;
      const td2 = tr.insertCell();
      td2.className = "num";
      td2.textContent = (v >= 0 ? "+" : "−") + Math.abs(v).toLocaleString();
      if (v < 0) td2.style.color = "var(--bad)";
    }
    card.appendChild(table);

    const code = encodeShareCode(date, score);
    const codeWrap = document.createElement("div");
    codeWrap.className = "daily-share";
    const codeEl = document.createElement("code");
    codeEl.textContent = code;
    codeWrap.appendChild(codeEl);
    const copy = document.createElement("button");
    copy.textContent = "Copy share link";
    copy.addEventListener("click", () => {
      const url = `${location.origin}${location.pathname}#d=${code}`;
      this.copyText(url, `Challenge link for ${date} copied.`);
    });
    codeWrap.appendChild(copy);
    card.appendChild(codeWrap);

    const actions = document.createElement("div");
    actions.className = "dlg-actions";
    const again = document.createElement("button");
    again.textContent = "Play this day again";
    again.addEventListener("click", () => this.cb.onNewGame({ mode: "daily", date }));
    const menu = document.createElement("button");
    menu.textContent = "New run";
    menu.addEventListener("click", () => this.showNewDialog());
    actions.append(again, menu);
    card.appendChild(actions);
  }

  private copyText(text: string, okMsg: string): void {
    const done = () => this.toast(okMsg, "good");
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(done, () => this.fallbackCopy(text, okMsg));
    } else {
      this.fallbackCopy(text, okMsg);
    }
  }

  private fallbackCopy(text: string, okMsg: string): void {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      this.toast(okMsg, "good");
    } catch {
      this.toast("Copy failed — select the code manually.", "bad");
    }
    ta.remove();
  }

  toast(text: string, kind: "info" | "good" | "bad" = "info"): void {
    const el = document.createElement("div");
    el.className = `toast ${kind}`;
    el.textContent = text;
    $("toasts").appendChild(el);
    this.toasts.push({ el, until: performance.now() + 5000 });
  }

  expireToasts(): void {
    const now = performance.now();
    this.toasts = this.toasts.filter((t) => {
      if (now > t.until) {
        t.el.remove();
        return false;
      }
      return true;
    });
  }
}
