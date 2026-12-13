import { makePaper } from "../sim/paper";
import { TICKS_PER_DAY, type GameState, type Review } from "../sim/types";

// M13 "The Paper": the letters (review) feed in the sidebar and the weekly
// newspaper modal. Same pattern as the stats dashboard — the DOM rebuilds
// only when the signature changes, so it is cheap to call every frame.

const FEED_SHOW = 4; // letters shown in the sidebar feed

let open = false;
let sig = "";
let feedSig = "";

export function paperIsOpen(): boolean {
  return open;
}

export function closePaper(): void {
  if (!open) return;
  open = false;
  sig = "";
  document.getElementById("paper-modal")!.classList.add("hidden");
}

export function togglePaper(state: GameState): void {
  if (open) closePaper();
  else {
    open = true;
    document.getElementById("paper-modal")!.classList.remove("hidden");
    refreshPaper(state);
  }
}

export function refreshPaper(state: GameState): void {
  if (!open) return;
  const day = Math.floor(state.tick / TICKS_PER_DAY);
  const next = [day, state.reviews?.length ?? 0, Math.round(state.cash)].join("|");
  if (next === sig) return;
  sig = next;
  const paper = makePaper(state);
  document.getElementById("paper-title")!.textContent = `The Weekly Skyrise — Week ${paper.week}`;
  const body = document.getElementById("paper-modal-body")!;
  body.innerHTML = "";

  const h = document.createElement("h3");
  h.className = "paper-headline";
  h.textContent = paper.headline;
  body.appendChild(h);

  const lede = document.createElement("p");
  lede.textContent = paper.lede;
  body.appendChild(lede);

  const market = document.createElement("p");
  market.className = "dim";
  market.textContent = paper.marketLine;
  body.appendChild(market);

  const outlook = document.createElement("p");
  outlook.className = "dim";
  outlook.textContent = paper.outlook;
  body.appendChild(outlook);

  if (paper.letters.length > 0) {
    const h2 = document.createElement("h4");
    h2.textContent =
      `Letters (${paper.letters.length})` +
      (paper.avgStars !== null ? ` — avg ${paper.avgStars.toFixed(1)} stars` : "");
    body.appendChild(h2);
    for (const r of [...paper.letters].reverse()) body.appendChild(letterEl(r));
  } else {
    const p = document.createElement("p");
    p.className = "dim";
    p.textContent = "No letters this week. The tower is either too new or too quiet.";
    body.appendChild(p);
  }
}

function starText(n: number): string {
  return "★".repeat(n) + "☆".repeat(5 - n);
}

function letterEl(r: Review): HTMLElement {
  const el = document.createElement("div");
  el.className = `paper-letter${r.stars >= 4 ? " good" : r.stars <= 2 ? " bad" : ""}`;
  const head = document.createElement("div");
  head.className = "paper-letter-head";
  const stars = document.createElement("span");
  stars.className = "paper-stars";
  stars.textContent = starText(r.stars);
  const who = document.createElement("span");
  who.className = "dim";
  who.textContent = `${r.name} · day ${r.day}`;
  head.append(stars, who);
  const text = document.createElement("div");
  text.textContent = `“${r.text}”`;
  el.append(head, text);
  return el;
}

// Sidebar feed: the latest letters plus a button to open this week's paper.
export function renderPaperFeed(s: GameState): void {
  const body = document.getElementById("paper-body");
  if (!body) return;
  const letters = s.reviews ?? [];
  const shown = letters.slice(-FEED_SHOW).reverse();
  const sig2 = shown.map((r) => `${r.day}:${r.name}:${r.stars}`).join("|");
  if (sig2 === feedSig) return;
  feedSig = sig2;
  body.innerHTML = "";

  const week = Math.floor(Math.floor(s.tick / TICKS_PER_DAY) / 7) + 1;
  const btn = document.createElement("button");
  btn.className = "paper-open";
  btn.textContent = `Read week ${week}'s paper`;
  btn.addEventListener("click", () => togglePaper(s));
  body.appendChild(btn);

  if (shown.length === 0) {
    const p = document.createElement("p");
    p.className = "dim";
    p.textContent = "No letters yet — the first arrives on day 8.";
    body.appendChild(p);
    return;
  }
  for (const r of shown) body.appendChild(letterEl(r));
}