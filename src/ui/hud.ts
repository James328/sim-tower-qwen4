import { FACILITIES, def } from "../sim/defs";
import { computeComplaints } from "../sim/complaints";
import { DIFFICULTIES, type Difficulty } from "../sim/difficulty";
import { payRansom, trustSecurity } from "../sim/events";
import { GOALS, currentGoal } from "../sim/goals";
import { TICKS_PER_DAY, type GameState } from "../sim/types";
import { facilityColor } from "../render/palette";
import { refreshStats, toggleStats } from "./stats";

// DOM heads-up display: status bar, tool/palette buttons, elevator inspector,
// event banners, toasts and the win/lose overlay. All simulation actions go
// through callbacks supplied by main.ts.

export type Tool =
  | { kind: "select" }
  | { kind: "demolish" }
  | { kind: "facility"; id: string }
  | { kind: "elevator"; ekind: "standard" | "express" };

export interface HudCallbacks {
  onTool(tool: Tool): void;
  onSpeed(speed: number): void; // 0 = paused
  onSave(): void;
  onNewGame(difficulty: Difficulty): void;
  onPayRansom(): void;
  onTrustSecurity(): void;
  onCars(id: number, delta: number): void;
  onToggleStop(id: number, floor: number): void;
  onRemoveElevator(id: number): void;
}

function trafficText(u: { trafficEwma: number }): string {
  return `traffic ${u.trafficEwma.toFixed(1)}`;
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
  get heatmap(): boolean {
    return this.heatmapOn;
  }

  toggleHeatmap(): void {
    this.heatmapOn = !this.heatmapOn;
    this.heatBtn?.classList.toggle("active", this.heatmapOn);
  }

  private setTool(tool: Tool): void {
    this.tool = tool;
    this.cb.onTool(tool);
    this.refreshToolButtons();
  }

  private buildTools(): void {
    const wrap = $("tool-buttons");
    const defs: { key: string; label: string; tool: Tool; title: string }[] = [
      { key: "select", label: "🖱", tool: { kind: "select" }, title: "Select / inspect elevators" },
      { key: "demolish", label: "✕", tool: { kind: "demolish" }, title: "Demolish (30% refund)" },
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
    const speeds: [string, number][] = [
      ["btn-pause", 0],
      ["btn-1x", 1],
      ["btn-2x", 2],
      ["btn-4x", 4],
    ];
    for (const [id, s] of speeds) {
      $(id).addEventListener("click", () => {
        this.speed = s;
        this.cb.onSpeed(s);
        for (const [sid] of speeds) $(sid).classList.toggle("active", sid === id);
      });
    }
    $("btn-save").addEventListener("click", () => this.cb.onSave());
    $("btn-new").addEventListener("click", () => this.showNewDialog());
    $("btn-stats").addEventListener("click", () => {
      if (this.lastState) toggleStats(this.lastState);
    });
  }

  // ---- new-game difficulty dialog (M2) ----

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
        this.cb.onNewGame(d.id);
      });
      wrap.appendChild(b);
    }
    $("new-cancel").addEventListener("click", () => this.hideNewDialog());
    $("new-dialog").addEventListener("click", (e) => {
      if (e.target === $("new-dialog")) this.hideNewDialog();
    });
  }

  private showNewDialog(): void {
    $("new-dialog").classList.remove("hidden");
  }

  private hideNewDialog(): void {
    $("new-dialog").classList.add("hidden");
  }

  // ---- per-frame update ----

  update(state: GameState, selectedUnit: number | null): void {
    this.lastState = state;
    this.updateStatus(state);
    this.updatePaletteLocks(state);
    this.updateBanners(state);
    this.updateComplaints(state);
    this.updateGoals(state);
    this.updateInspector(state, selectedUnit);
    this.drainNotices(state);
    this.updateOverlay(state);
    refreshStats(state);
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

  // ---- goal ladder panel (M2) ----

  private goalsSig = "";

  private updateGoals(s: GameState): void {
    const cur = currentGoal(s);
    const sig = s.goalsDone.join(",") + "|" + (cur?.id ?? "");
    if (sig === this.goalsSig) return;
    this.goalsSig = sig;
    const body = $("goals-body");
    body.innerHTML = "";
    for (const g of GOALS) {
      const done = s.goalsDone.includes(g.id);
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
    $("st-day").textContent = String(day);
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
      const locked = def(id).unlockStars > s.stars;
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
  private trafficEl: HTMLSpanElement | null = null;

  private updateInspector(s: GameState, selectedUnit: number | null): void {
    const sec = $("inspector");
    const body = $("inspector-body");
    const u = selectedUnit !== null ? s.units.find((x) => x.id === selectedUnit) : undefined;
    if (!u) {
      sec.classList.add("hidden");
      this.inspectorSig = "";
      this.trafficEl = null;
      return;
    }
    const wasHidden = sec.classList.contains("hidden");
    sec.classList.remove("hidden");

    // Only rebuild the DOM when something structural changes; traffic updates
    // in place so buttons keep focus.
    const sig = `${u.id}|${u.carCount}|${u.customStops}|${u.stops.join(",")}|${u.bottom}|${u.top}`;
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

  private updateOverlay(s: GameState): void {
    const ov = $("overlay");
    const card = $("overlay-card");
    const key = s.flags.won ? "won" : s.flags.over ? "over" : "";
    if (key === this.overlayKey) return; // don't rebuild while shown
    this.overlayKey = key;
    if (key === "won") {
      ov.classList.remove("hidden");
      card.innerHTML =
        "<h1>🏆 The Beacon shines</h1><p>Your 5★ tower crowns the skyline. Skyrise is complete — " +
        `you served ${Math.round(s.lifetime.served).toLocaleString()} visits and earned $${Math.round(s.lifetime.earned).toLocaleString()}.</p>`;
      const b = document.createElement("button");
      b.textContent = "Build a new tower";
      b.addEventListener("click", () => this.cb.onNewGame(s.difficulty));
      card.appendChild(b);
    } else if (s.flags.over) {
      ov.classList.remove("hidden");
      card.innerHTML =
        "<h1>Bankrupt</h1><p>Thirty days in the red and the bank took the tower. " +
        "Watch upkeep — empty facilities still cost money every day.</p>";
      const b = document.createElement("button");
      b.textContent = "Try again";
      b.addEventListener("click", () => this.cb.onNewGame(s.difficulty));
      card.appendChild(b);
    } else {
      ov.classList.add("hidden");
    }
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
