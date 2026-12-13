import { def } from "./defs";
import { addEffect, nowDay } from "./effects";
import { difficultyDef } from "./difficulty";
import { computeGreen } from "./green";
import { checkIncidents } from "./incidents";
import { countCells, maxBuiltFloor } from "./tower";
import { removeRoom, roomCells, roomList } from "./rooms";
import { makeRng, nextChance, nextInt, nextRange } from "./rng";
import { starReady } from "./progression";
import { seasonOf } from "./seasons";
import { dayOf } from "./tenants";
import { type GameState } from "./types";

// Random events: VIP visits (they gate star advancement) and bomb threats.
// Treasure hunts live in tower.build(). Everything rolls from the seeded RNG.

export function checkDayEvents(state: GameState): void {
  // Sandbox (eventMult 0) mutes the whole pool: bombs and VIPs already read
  // the multiplier, but the M5 cooldown events fire on schedule alone.
  if (difficultyDef(state).eventMult === 0) return;
  const day = dayOf(state);
  const rng = makeRng(state.rngS);

  checkVip(state, day, rng);
  checkBomb(state, day, rng);
  checkGreenEvent(state, rng);
  checkFestival(state);
  checkInspection(state, rng);
  checkStrike(state, rng);
  checkBoom(state, rng);
  checkBust(state, rng);
  checkViral(state, rng);
  checkCelebrity(state, rng);
  checkIncidents(state, rng);

  state.rngS = rng.s;
}

// ---- VIP ----

function checkVip(state: GameState, day: number, rng: ReturnType<typeof makeRng>): void {
  if (state.vip && state.vip.phase === "scheduled" && day >= state.vip.visitDay) {
    evaluateVip(state, rng);
    return;
  }
  if (!state.vip && state.stars < 5 && day >= state.vipCooldownUntilDay && starReady(state)) {
    const visitDay = day + nextRange(rng, 3, 7);
    state.vip = { announceDay: day, visitDay, phase: "scheduled" };
    state.notices.push({
      kind: "info",
      text: `A VIP will inspect the tower on day ${visitDay}. Make a good impression.`,
    });
  }
}

function evaluateVip(state: GameState, rng: ReturnType<typeof makeRng>): void {
  const day = dayOf(state);
  const failures: string[] = [];
  if (state.avgWaitEwma > 25) failures.push("the elevator waits were far too long");
  if (state.demandMet < 0.45) failures.push("tenants' needs went unmet");
  if (state.people.stress > 55) failures.push("the tower felt tense and unhappy");
  if (state.stars + 1 >= 3 && countCells(state, "hotel") === 0)
    failures.push("there was no hotel for the VIP to stay in");
  if (failures.length === 0) {
    state.stars++;
    state.vip = { announceDay: day, visitDay: day, phase: "done", result: "pass" };
    // Higher difficulty = VIPs circle more often (shorter cooldown).
    state.vipCooldownUntilDay = day + Math.max(2, Math.round(8 / difficultyDef(state).eventMult));
    state.notices.push({
      kind: "star",
      text: `The VIP was impressed! Your tower is now ${state.stars}★ — new facilities unlocked.`,
    });
  } else {
    const hint = failures[nextInt(rng, failures.length)];
    state.vip = {
      announceDay: day - nextRange(rng, 3, 7),
      visitDay: day,
      phase: "done",
      result: "fail",
      hint,
    };
    state.vipCooldownUntilDay = day + Math.max(2, Math.round(4 / difficultyDef(state).eventMult));
    state.notices.push({ kind: "bad", text: `The VIP left unimpressed: ${hint}. Fix it and try again.` });
  }
}

// ---- Bomb threat ----

function checkBomb(state: GameState, day: number, rng: ReturnType<typeof makeRng>): void {
  // Scheduled? Resolve (or explode) on the resolve day.
  if (state.bomb && state.bomb.phase !== "gone") {
    if (day >= state.bomb.resolveDay) resolveBomb(state, rng);
    return;
  }
  // New threat: only once the tower is established, at most one at a time.
  // Difficulty scales how often threats roll.
  if (!state.bomb && maxBuiltFloor(state) >= 5 && nextChance(rng, Math.min(0.4, 0.015 * difficultyDef(state).eventMult))) {
    const top = maxBuiltFloor(state);
    const floor = nextRange(rng, 1, top);
    const payCost = 12000 + 800 * countBuiltCells(state);
    state.bomb = {
      phase: "call",
      floor,
      startedDay: day,
      resolveDay: day + 3,
      payCost,
      securityChoice: countCells(state, "security") > 0,
    };
    state.notices.push({
      kind: "bad",
      text: `A bomb threat on floor ${floor}! Pay $${payCost.toLocaleString()} or trust security before day ${day + 3}.`,
    });
  }
}

// ---- Green grants & awards (M4) ----
// Towers with an eco rating of 30+ occasionally hear from the city: a cash
// grant, or an award that also settles tenants' nerves.

function checkGreenEvent(state: GameState, rng: ReturnType<typeof makeRng>): void {
  const eco = computeGreen(state).eco;
  if (eco < 30) return;
  if (!nextChance(rng, Math.min(0.25, 0.03 * difficultyDef(state).eventMult))) return;
  if (nextChance(rng, 0.5)) {
    const grant = 800 + eco * 40;
    state.cash += grant;
    state.notices.push({
      kind: "good",
      text: `Green grant: +$${grant.toLocaleString()} — the city rewards towers that run clean.`,
    });
  } else {
    const prize = 500 + eco * 25;
    state.cash += prize;
    state.people.stress = Math.max(0, state.people.stress - 8);
    state.notices.push({
      kind: "good",
      text: `Eco award: +$${prize.toLocaleString()} and a city-wide cheer (stress −8).`,
    });
  }
}

// ---- M5: the wider pool — festival days, inspections, strikes, booms,
// busts, viral moments and celebrity spots. Each kind has its own cooldown
// (state.eventNext, an additive field) so the tower hears from the city at a
// human pace; all rolls come from the seeded RNG.

type Rng = ReturnType<typeof makeRng>;

function dueNow(state: GameState, kind: string, base: number, jitter: number, rng: Rng): boolean {
  const day = nowDay(state);
  if (day < (state.eventNext[kind] ?? 0)) return false;
  state.eventNext[kind] = day + base + nextInt(rng, jitter);
  return true;
}

function checkFestival(state: GameState): void {
  if (seasonOf(state).festival) {
    state.notices.push({
      kind: "info",
      text: "Festival day — the whole city is out walking. Footfall surges for today.",
    });
  }
}

function checkInspection(state: GameState, rng: Rng): void {
  if (!dueNow(state, "inspection", 40, 20, rng)) return;
  if (countCells(state, "security") > 0 || state.people.stress < 45) {
    state.notices.push({ kind: "good", text: "City inspection passed — safety paperwork in order." });
  } else {
    const fine = 1500;
    state.cash -= fine;
    state.people.stress = Math.min(100, state.people.stress + 5);
    state.notices.push({
      kind: "bad",
      text: `City inspection failed: no security office and tense tenants. Fine $${fine.toLocaleString()}.`,
    });
  }
}

function checkStrike(state: GameState, rng: Rng): void {
  if (!dueNow(state, "strike", 55, 20, rng)) return;
  addEffect(state, "strike", 6);
  state.notices.push({
    kind: "bad",
    text: "Elevator technicians on strike — cars crawl at 60% speed for 6 days.",
  });
}

function checkBoom(state: GameState, rng: Rng): void {
  if (!dueNow(state, "boom", 50, 20, rng)) return;
  addEffect(state, "boom", 12);
  state.notices.push({
    kind: "good",
    text: "Construction boom — build costs 25% off for the next 12 days.",
  });
}

function checkBust(state: GameState, rng: Rng): void {
  if (!dueNow(state, "bust", 55, 20, rng)) return;
  addEffect(state, "bust", 10);
  state.notices.push({
    kind: "bad",
    text: "Market bust — upkeep bills run +25% for 10 days.",
  });
}

function checkViral(state: GameState, rng: Rng): void {
  // Only towers with something to go viral about: green clout or a real attraction.
  const eco = computeGreen(state).eco;
  if (eco < 40 && countCells(state, "cinema") === 0 && countCells(state, "skylobby") === 0) return;
  if (!dueNow(state, "viral", 45, 20, rng)) return;
  addEffect(state, "viral", 6);
  state.notices.push({
    kind: "good",
    text: "Viral moment — your tower is all over the feeds. Visitors surge for 6 days.",
  });
}

function checkCelebrity(state: GameState, rng: Rng): void {
  if (!dueNow(state, "celebrity", 35, 15, rng)) return;
  const boost = 60 + state.stars * 20;
  state.people.visitors += boost;
  if (countCells(state, "hotel") > 0 || countCells(state, "restaurant") > 0) {
    state.cash += 700;
    state.notices.push({
      kind: "good",
      text: `A celebrity spotted your tower! +${boost} visitors and a $700 tip from the entourage.`,
    });
  } else {
    state.notices.push({
      kind: "good",
      text: `A celebrity spotted your tower! +${boost} visitors — they couldn't find anywhere to stay.`,
    });
  }
}

function countBuiltCells(state: GameState): number {
  let n = 0;
  for (const key of Object.keys(state.floors)) {
    for (const c of state.floors[Number(key)].cells) if (c) n++;
  }
  return n;
}

// Player action: pay the ransom now (phase -> gone, no explosion ever).
export function payRansom(state: GameState): { ok: boolean; msg?: string } {
  const b = state.bomb;
  if (!b || b.phase === "gone") return { ok: false, msg: "No bomb threat" };
  if (state.cash < b.payCost) return { ok: false, msg: "Not enough cash" };
  state.cash -= b.payCost;
  state.bomb = null;
  state.notices.push({ kind: "info", text: "Ransom paid. The threat quietly goes away." });
  return { ok: true };
}

// Player action: trust security (chance scales with security offices).
export function trustSecurity(state: GameState): { ok: boolean; msg?: string } {
  const b = state.bomb;
  if (!b || b.phase === "gone") return { ok: false, msg: "No bomb threat" };
  if (!b.securityChoice) return { ok: false, msg: "You have no security office" };
  b.phase = "defusing";
  b.resolveDay = dayOf(state) + 1;
  return { ok: true };
}

function resolveBomb(state: GameState, rng: ReturnType<typeof makeRng>): void {
  const b = state.bomb!;
  const defuseChance = b.phase === "defusing" ? 0.85 : 0.25 * countCells(state, "security");
  if (nextChance(rng, Math.min(0.9, defuseChance))) {
    state.bomb = null;
    state.notices.push({ kind: "good", text: "Security defused the device. Crisis averted." });
    return;
  }
  // Explosion: wipe every room touching the floor (M15: whole rooms, including
  // multi-floor ones that span it); the shaft itself survives.
  const f = state.floors[b.floor];
  if (f) {
    let lost = 0;
    const doomed = roomList(state).filter((r) => r.floor <= b.floor && r.floor + r.h - 1 >= b.floor);
    for (const r of doomed) {
      lost += def(r.kind).cost;
      for (const cell of roomCells(r)) {
        const cf = state.floors[cell.floor];
        if (cf) cf.cells[cell.col] = null;
      }
      removeRoom(state, r.id);
    }
    state.notices.push({
      kind: "bad",
      text: `The bomb exploded on floor ${b.floor}, destroying ${lost > 0 ? `$${lost.toLocaleString()} of facilities` : "an empty floor"}.`,
    });
  }
  state.bomb = null;
  state.people.stress = Math.min(100, state.people.stress + 15);
}
