import { computeComplaints } from "./complaints";
import { leaseSatOf, marketAt } from "./finance";
import { forecast } from "./weather";
import { dayOf } from "./tenants";
import { maxBuiltFloor } from "./tower";
import { type GameState, type Review } from "./types";

// M13 "Life & news": names for the visible agents, the letters (review) feed
// and the weekly paper. Everything here is derived from (seed, id/day) hashes
// or from state that already exists — no RNG stream, no new simulation. The
// letters are stored state (optional, so legacy saves load); the paper itself
// is computed on demand and never stored.

export const REVIEWS_CAP = 24; // letters kept in the feed

const FIRST_NAMES = [
  "Ada", "Bo", "Cyd", "Del", "Elio", "Fern", "Gus", "Hana", "Ivo", "Juna",
  "Kofi", "Ludo", "Mira", "Ned", "Oona", "Pim", "Quin", "Rex", "Sana", "Tao",
  "Uma", "Vim", "Wren", "Xu", "Yoli", "Zed", "Bex", "Clem", "Dota", "Eron",
  "Fifi", "Gale", "Hugo", "Ilse", "Joss", "Kira", "Lars", "Mea", "Nils", "Opal",
];

const LAST_NAMES = [
  "Ashford", "Brannock", "Cinders", "Dunmore", "Ellsworth", "Faraday",
  "Glass", "Halloway", "Ibsen", "Jarrow", "Kestrel", "Larkspur", "Moxley",
  "Nightingale", "Oakes", "Pemberton", "Quillon", "Ravensworth", "Starling",
  "Thornebury", "Underhill", "Vantry", "Whitlock", "Yardley", "Zagury",
  "Finch", "Marlowe", "Sable",
];

// A stable 32-bit hash of (seed, salt) — the same mixing the market uses.
function hash(seed: number, salt: number): number {
  let h = (seed ^ Math.imul(salt + 1, 0x9e3779b9)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0x85ebca6b) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

export function personName(seed: number, id: number): string {
  const h = hash(seed, id);
  return `${FIRST_NAMES[h % FIRST_NAMES.length]} ${LAST_NAMES[(h >>> 8) % LAST_NAMES.length]}`;
}

const NOTES = [
  "Writes to the manager every Monday.",
  "Swears by the coffee cart.",
  "Only rides the express, never the local.",
  "Keeps a plant on every floor they visit.",
  "Claims the best view is the stairwell.",
  "Leaves reviews, always in caps.",
  "Rides down just to ride up again.",
  "Knows every janitor by name.",
  "Files noise complaints about the music.",
  "Eats lunch at the lobby, every day.",
];

// A stable persona for a visible agent: name and one quirk. The agent layer
// ids come and go, but the same (seed, id) always yields the same person.
export function agentProfile(seed: number, id: number): { name: string; note: string } {
  const h = hash(seed, id ^ 0x9e37);
  return {
    name: personName(seed, id),
    note: NOTES[(h >>> 5) % NOTES.length],
  };
}

// Mood 0..100: lease satisfaction with a per-person jitter, so a tower can be
// "generally loved, one grump". Static per agent, moves with the tower.
export function agentMood(state: GameState, id: number): number {
  const jitter = (hash(state.seed, id * 2 + 1) % 25) - 12;
  return Math.max(0, Math.min(100, leaseSatOf(state) + jitter));
}

// Which built floor an agent calls home (workers get an office floor too).
// Derived from the tower as it stands, so the card stays honest.
export function agentHomes(
  state: GameState,
  id: number,
  purpose: 0 | 1 | 2,
): { home: number | null; work: number | null } {
  const top = maxBuiltFloor(state);
  const homes: number[] = [];
  const jobs: number[] = [];
  for (let f = 0; f <= top; f++) {
    const cells = state.floors[f]?.cells;
    if (!cells) continue;
    if (cells.includes("condo")) homes.push(f);
    if (cells.includes("office")) jobs.push(f);
  }
  const h = hash(state.seed, id ^ 0x51ab);
  return {
    home: purpose === 2 || homes.length === 0 ? null : homes[h % homes.length],
    work: purpose !== 1 || jobs.length === 0 ? null : jobs[(h >>> 7) % jobs.length],
  };
}

// ---- letters (the review feed) ----

function starsFor(sat: number, h: number): 1 | 2 | 3 | 4 | 5 {
  const base = sat >= 78 ? 5 : sat >= 62 ? 4 : sat >= 48 ? 3 : sat >= 34 ? 2 : 1;
  let stars = base;
  if (h % 5 === 0 && stars > 1) stars--;
  else if (h % 7 === 0 && stars < 5) stars++;
  return stars as 1 | 2 | 3 | 4 | 5;
}

const PRAISE = [
  "Spotless halls, quick lifts, and a lobby worth waiting in. What more could you want?",
  "Everything I need is one floor away. Whoever plans these floors, keep it up.",
  "The views alone are worth every cent. Add a pianist and it's a home.",
  "I renewed without reading the fine print. First time that's happened to me.",
];

const MIXED = [
  "Decent tower, rough edges. The bones are good — finish the job.",
  "Some days fly, some days stall. A few fixes and this place sings.",
  "Better than last month, which counts for something.",
];

function letterFor(state: GameState, stars: number, h: number): string {
  if (stars >= 4) {
    const praise = PRAISE[h % PRAISE.length];
    // Weave in one true detail when there is one.
    if (state.avgWaitEwma < 6 && h % 3 === 0) {
      return `${praise} The elevators actually make it in time, too.`;
    }
    if (state.serviceMet > 0.8 && h % 3 === 1) {
      return `${praise} And whoever keeps this place clean deserves a raise.`;
    }
    return praise;
  }
  if (stars === 3) {
    const mixed = MIXED[h % MIXED.length];
    const complaints = computeComplaints(state).filter((c) => c.severity !== "info");
    if (complaints.length > 0 && h % 2 === 0) {
      return `${mixed} Still waiting on: ${complaints[0].text.toLowerCase()}`;
    }
    return mixed;
  }
  // 1-2 stars: lead with the tower's worst current complaint, if any.
  const complaints = computeComplaints(state).filter((c) => c.severity !== "info");
  const lead =
    complaints.length > 0
      ? complaints[0].text
      : state.avgWaitEwma > 15
        ? "The elevators take longer than a lunch break."
        : "Something about this place just wears you down.";
  const tail =
    state.rentTier?.condo === "premium"
      ? " And we're paying premium rent for it."
      : "";
  return `${lead}${tail} Two stars is being generous.`;
}

// Called from applyDay at the start of each week (day 8, 15, ...): one letter
// arrives, two in a big tower. Pure state mutation on the optional field.
export function maybeAddReview(state: GameState): void {
  const day = dayOf(state);
  const sat = leaseSatOf(state);
  const pop = Math.round(state.people.residents + state.people.workers);
  const count = pop > 400 ? 2 : 1;
  const letters = (state.reviews ??= []);
  for (let i = 0; i < count; i++) {
    const id = (Math.imul(day, 97) + i * 31 + state.seed) >>> 0;
    const h = hash(state.seed, id ^ 0x1d3b);
    const stars = starsFor(sat, h);
    letters.push({ day, name: personName(state.seed, id), stars, text: letterFor(state, stars, h) });
  }
  if (letters.length > REVIEWS_CAP) {
    letters.splice(0, letters.length - REVIEWS_CAP);
  }
}

// ---- the weekly paper ----

export interface Paper {
  week: number;
  headline: string;
  lede: string;
  marketLine: string;
  outlook: string; // the weather forecast for the days ahead
  letters: Review[]; // this week's letters, newest last
  avgStars: number | null;
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function makePaper(state: GameState): Paper {
  const day = dayOf(state);
  const week = Math.floor((day - 1) / 7) + 1;
  const weekStart = (week - 1) * 7 + 1;
  const recent = state.history.filter((r) => r.day >= weekStart - 1);
  const letters = (state.reviews ?? []).filter((r) => r.day >= weekStart && r.day < weekStart + 8);
  const avgStars =
    letters.length > 0
      ? Math.round((letters.reduce((a, r) => a + r.stars, 0) / letters.length) * 10) / 10
      : null;

  // Headline: the most newsworthy thing that happened this week.
  let headline: string;
  const resPeak = recent.reduce((m, r) => Math.max(m, r.residents), 0);
  const incomePeak = recent.reduce((m, r) => Math.max(m, r.income), 0);
  const movedTotal = recent.reduce((a, r) => a + r.movedIn, 0);
  const stressAvg =
    recent.length > 0 ? recent.reduce((a, r) => a + r.stress, 0) / recent.length : 0;
  const priorPeak = state.history
    .filter((r) => r.day < weekStart - 1)
    .reduce((m, r) => Math.max(m, r.residents), 0);

  if (resPeak > priorPeak && resPeak > 0) {
    headline = `Tower passes ${resPeak.toLocaleString()} residents`;
  } else if (movedTotal >= 25) {
    headline = `Moving-in week: ${movedTotal} new residents sign leases`;
  } else if (stressAvg > 65 && recent.length >= 3) {
    headline = `Tensions rise — weekly stress average hits ${Math.round(stressAvg)}`;
  } else if (incomePeak >= 1000 && recent.length >= 3) {
    const dayIdx = recent.find((r) => r.income === incomePeak)?.day ?? 0;
    headline = `Revenue peaks at $${incomePeak.toLocaleString()} on ${WEEKDAYS[dayIdx % 7]}`;
  } else {
    const m = marketAt(state.seed, day);
    headline =
      m.state === "steady"
        ? `A quiet week as the market holds steady`
        : `Week ${week} opens on a ${m.label.toLowerCase()} market`;
  }

  const pop = Math.round(state.people.residents + state.people.workers);
  const sat = leaseSatOf(state);
  const satLine =
    sat >= 70 ? "Tenants are settling in comfortably." : sat >= 45 ? "Tenants are undecided — for now." : "Tenants are talking. Loudly.";
  const lede =
    pop > 0
      ? `${pop.toLocaleString()} people call the tower home. Lease satisfaction stands at ${sat}%. ${satLine}`
      : "The tower stands empty and waiting. Lease satisfaction is a matter of opinion.";

  const m = marketAt(state.seed, day);
  const marketLine =
    m.state === "steady"
      ? "The market holds steady this quarter: rents unchanged, move-ins unhurried."
      : `The ${m.label.toLowerCase()} market pushes rent income ×${m.income} and move-in pull ×${m.pull} for the rest of the quarter.`;

  const days = forecast(state, 3);
  const outlook = `Outlook: tomorrow ${days[0].label.toLowerCase()}, then ${days[1].label.toLowerCase()}, then ${days[2].label.toLowerCase()}.`;

  return { week, headline, lede, marketLine, outlook, letters, avgStars };
}