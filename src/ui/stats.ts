import { computeAllocation, computeDemand } from "../sim/tenants";
import { TICKS_PER_DAY, type GameState } from "../sim/types";

// Stats dashboard (M2): income breakdown, occupancy, demand coverage per
// category, and history sparklines. Rendered into a modal; the DOM rebuilds
// only when the underlying numbers change (signature check), so it is cheap
// enough to call refresh() every frame.

const KIND_LABELS: Record<string, string> = {
  food: "Food",
  shopping: "Shopping",
  recreation: "Recreation",
  health: "Healthcare",
  clean: "Cleaning",
  waste: "Waste",
  parking: "Parking",
};

let open = false;
let sig = "";

export function statsIsOpen(): boolean {
  return open;
}

export function closeStats(): void {
  if (!open) return;
  open = false;
  sig = "";
  document.getElementById("stats-modal")!.classList.add("hidden");
}

export function toggleStats(state: GameState): void {
  if (open) closeStats();
  else {
    open = true;
    document.getElementById("stats-modal")!.classList.remove("hidden");
    refreshStats(state);
  }
}

export function refreshStats(state: GameState): void {
  if (!open) return;
  const day = Math.floor(state.tick / TICKS_PER_DAY);
  const next = [
    day,
    Math.round(state.cash),
    Math.round(state.people.residents),
    Math.round(state.people.workers),
    Math.round(state.people.stress),
    Math.round(state.demandMet * 100),
    state.history.length,
  ].join("|");
  if (next === sig) return;
  sig = next;
  document.getElementById("stats-body")!.innerHTML = "";
  build(document.getElementById("stats-body")!, state);
}

// ---- building ----

function build(root: HTMLElement, state: GameState): void {
  const s = state.dayStats;
  const net =
    s.rent + s.office + s.hotel + s.tickets - s.upkeep - (s.green ?? 0) - (s.interest ?? 0) - (s.tax ?? 0);

  root.appendChild(moneySection(net, s));
  root.appendChild(lifetimeSection(state));
  root.appendChild(occupancySection(state));
  root.appendChild(demandSection(state));
  root.appendChild(historySection(state));
}

function h3(text: string): HTMLHeadingElement {
  const h = document.createElement("h3");
  h.textContent = text;
  return h;
}

function moneySection(net: number, s: GameState["dayStats"]): HTMLElement {
  const sec = document.createElement("div");
  sec.className = "stats-sec";
  sec.appendChild(h3("Today"));
  const rows: [string, number][] = [
    ["Rent", s.rent],
    ["Office income", s.office],
    ["Hotel", s.hotel],
    ["Tickets", s.tickets],
    ["Upkeep", -s.upkeep],
    ["of which elevators", -s.elevatorUpkeep],
    ["Grid & water premium", -(s.green ?? 0)],
    ["Loan interest", -(s.interest ?? 0)],
    ["Property tax", -(s.tax ?? 0)],
    ["Moved in / out", 0],
  ];
  const table = document.createElement("table");
  table.className = "stats-table";
  for (const [label, v] of rows) {
    const tr = table.insertRow();
    const td1 = tr.insertCell();
    const sub = label === "of which elevators";
    td1.textContent = sub ? "· " + label : label;
    if (sub) td1.className = "sub";
    const td2 = tr.insertCell();
    td2.className = "num";
    td2.textContent = label === "Moved in / out" ? `+${s.movedIn} / −${s.movedOut}` : money(v);
    if (v < 0) td2.style.color = "var(--bad)";
  }
  const tr = table.insertRow();
  const td1 = tr.insertCell();
  td1.innerHTML = "<b>Net</b>";
  const td2 = tr.insertCell();
  td2.className = "num";
  td2.innerHTML = `<b>${money(net)}</b>`;
  td2.style.color = net >= 0 ? "var(--good)" : "var(--bad)";
  sec.appendChild(table);
  return sec;
}

function money(v: number): string {
  const sign = v < 0 ? "−" : "";
  return `${sign}$${Math.abs(Math.round(v)).toLocaleString()}`;
}

function lifetimeSection(state: GameState): HTMLElement {
  const sec = document.createElement("div");
  sec.className = "stats-sec";
  sec.appendChild(h3("Lifetime"));
  const l = state.lifetime;
  sec.appendChild(
    kv([
      ["Earned", money(l.earned)],
      ["Visits served", Math.round(l.served).toLocaleString()],
      ["Moved in", Math.round(l.movedIn).toLocaleString()],
      ["Lost to frustration", Math.round(l.frustrated).toLocaleString()],
    ]),
  );
  return sec;
}

function kv(items: [string, string][]): HTMLElement {
  const d = document.createElement("div");
  d.className = "stats-kv";
  for (const [k, v] of items) {
    const row = document.createElement("div");
    const a = document.createElement("span");
    a.className = "dim";
    a.textContent = k;
    const b = document.createElement("span");
    b.className = "num";
    b.textContent = v;
    row.append(a, b);
    d.appendChild(row);
  }
  return d;
}

function occupancySection(state: GameState): HTMLElement {
  const sec = document.createElement("div");
  sec.className = "stats-sec";
  sec.appendChild(h3("Occupancy"));
  const alloc = computeAllocation(state);
  const pct = (have: number, cap: number) => (cap > 0 ? Math.round((have / cap) * 100) : 0);
  sec.appendChild(
    kv([
      ["Residents", `${Math.round(state.people.residents)} / ${alloc.resCap} (${pct(state.people.residents, alloc.resCap)}%)`],
      ["Workers", `${Math.round(state.people.workers)} / ${alloc.workCap} (${pct(state.people.workers, alloc.workCap)}%)`],
      ["Hotel guests", `${Math.round(state.people.guests)} / ${alloc.guestCap}`],
      ["Visitors in tower", String(Math.round(state.people.visitors))],
    ]),
  );
  return sec;
}

function demandSection(state: GameState): HTMLElement {
  const sec = document.createElement("div");
  sec.className = "stats-sec";
  sec.appendChild(h3("Demand coverage"));
  const report = computeDemand(state);
  for (const kind of Object.keys(report.byKind)) {
    const r = report.byKind[kind];
    if (r.demand <= 0 && r.supply <= 0) continue;
    const row = document.createElement("div");
    row.className = "demand-row";
    const label = document.createElement("span");
    label.className = "demand-label";
    label.textContent = KIND_LABELS[kind] ?? kind;
    const bar = document.createElement("span");
    bar.className = "demand-bar";
    const fill = document.createElement("span");
    const p = Math.round(r.met * 100);
    fill.style.width = `${p}%`;
    fill.style.background = p >= 80 ? "var(--good)" : p >= 50 ? "var(--warn)" : "var(--bad)";
    bar.appendChild(fill);
    const val = document.createElement("span");
    val.className = "num dim";
    val.textContent = `${p}%`;
    row.append(label, bar, val);
    sec.appendChild(row);
  }
  return sec;
}

function historySection(state: GameState): HTMLElement {
  const sec = document.createElement("div");
  sec.className = "stats-sec";
  sec.appendChild(h3("Over time"));
  const hist = state.history;
  if (hist.length < 2) {
    const p = document.createElement("p");
    p.className = "dim";
    p.textContent = "Not enough history yet — check back tomorrow.";
    sec.appendChild(p);
    return sec;
  }
  const stress = hist.map((r) => r.stress);
  const demand = hist.map((r) => r.demandMet * 100);
  const res = hist.map((r) => r.residents);
  const work = hist.map((r) => r.workers);
  const cash = hist.map((r) => r.cash);

  sec.appendChild(chartBlock("Stress % & needs met %", [
    spark(stress, "var(--bad)", 100),
    spark(demand, "var(--good)", 100),
  ]));
  sec.appendChild(chartBlock("Residents & workers", [
    spark(res, "var(--accent)"),
    spark(work, "var(--warn)"),
  ]));
  sec.appendChild(chartBlock("Cash", [spark(cash, cash[cash.length - 1] >= 0 ? "var(--good)" : "var(--bad)")]));
  return sec;
}

function chartBlock(title: string, svgs: string[]): HTMLElement {
  const d = document.createElement("div");
  d.className = "chart-block";
  const h = document.createElement("div");
  h.className = "dim chart-title";
  h.textContent = title;
  d.appendChild(h);
  for (const s of svgs) d.appendChild(rawSvg(s));
  return d;
}

function rawSvg(inner: string): HTMLElement {
  const d = document.createElement("div");
  d.className = "chart";
  d.innerHTML = inner;
  return d;
}

const W = 260;
const H = 56;

function spark(values: number[], color: string, fixedMax?: number): string {
  const hasNeg = values.some((v) => v < 0);
  const max = fixedMax !== undefined ? fixedMax : Math.max(1, ...values);
  const min = hasNeg ? Math.min(0, ...values) : 0;
  const span = max - min || 1;
  const n = values.length;
  const pts = values
    .map((v, i) => {
      const x = n === 1 ? 0 : (i / (n - 1)) * W;
      const y = H - ((v - min) / span) * (H - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const zero =
    hasNeg && min < 0
      ? (() => {
          const zy = (H - ((0 - min) / span) * (H - 4) - 2).toFixed(1);
          return `<line x1="0" y1="${zy}" x2="${W}" y2="${zy}" stroke="#3a4a5e" stroke-dasharray="3,3"/>`;
        })()
      : "";
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${zero}<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.5"/></svg>`;
}
