import { difficultyDef } from "./difficulty";
import { nextChance, nextInt, type Rng } from "./rng";
import { maxBuiltFloor } from "./tower";
import { dayOf, TICKS_PER_DAY, type GameState, type Incident, type IncidentKind } from "./types";

// M14 incidents: small, fixable crises that keep the tower honest between
// the big scripted events (VIPs, strikes, booms). One roll per day at most,
// from the seeded RNG like everything else. Incidents press on tenant mood
// until they expire or a paid crew fixes them early. Fire stays a later
// milestone — these are the mundane ones.

export const INCIDENT_CAP = 2; // simultaneous incidents
export const INCIDENT_START_DAY = 8; // a grace week for the new manager

export const INCIDENT_COST: Record<IncidentKind, number> = {
  burst: 900,
  power: 600,
  elevator: 400,
};

export const INCIDENT_LABEL: Record<IncidentKind, string> = {
  burst: "Pipe burst",
  power: "Power flicker",
  elevator: "Elevator trouble",
};

const ELEVATOR_DOWN_TICKS = TICKS_PER_DAY; // a trouble day out of service

// Daily mood pressure from active incidents, scaled by difficulty like the
// other stress terms. Exported so tests can pin it without a full run.
export function incidentStressTerm(state: GameState): number {
  const day = dayOf(state);
  let t = 0;
  for (const inc of state.incidents ?? []) {
    if (day > inc.endDay) continue;
    t += inc.kind === "burst" ? 6 : inc.kind === "power" ? 5 : 2;
  }
  return t * difficultyDef(state).stressMult;
}

// Called from checkDayEvents (so no-event scenarios skip it too): expire
// finished incidents, then maybe start one.
export function checkIncidents(state: GameState, rng: Rng): void {
  const day = dayOf(state);
  const list = state.incidents ?? [];
  const active: Incident[] = [];
  for (const inc of list) {
    if (day <= inc.endDay) {
      active.push(inc);
      continue;
    }
    state.notices.push({
      kind: "info",
      text:
        inc.kind === "elevator"
          ? `The elevator crew wrapped up (col ${state.units.find((u) => u.id === inc.unitId)?.col ?? "?"}).`
          : `The ${INCIDENT_LABEL[inc.kind].toLowerCase()} crew wrapped up.`,
    });
  }
  state.incidents = active;

  if (day < INCIDENT_START_DAY || active.length >= INCIDENT_CAP) return;
  const pop = Math.round(state.people.residents + state.people.workers);
  // A busy tower breaks things more often; the roll stays gentle either way.
  if (!nextChance(rng, 0.06 + Math.min(0.04, pop / 5000))) return;

  const roll = nextInt(rng, 100);
  const kind: IncidentKind = roll < 45 ? "burst" : roll < 70 ? "power" : "elevator";

  if (kind === "elevator") {
    const units = state.units.filter((u) => u.cars.length > 0);
    if (units.length === 0) return; // nothing to break; the roll is wasted
    const u = units[nextInt(rng, units.length)];
    const carIndex = nextInt(rng, u.cars.length);
    const car = u.cars[carIndex];
    car.outFor = Math.max(car.outFor ?? 0, ELEVATOR_DOWN_TICKS);
    state.incidents = [
      ...active,
      { id: day, kind, floor: null, unitId: u.id, carIndex, startDay: day, endDay: day + 1 },
    ];
    state.notices.push({
      kind: "bad",
      text: `Elevator trouble: a car on col ${u.col} is down for the day.`,
    });
    return;
  }

  if (kind === "burst") {
    const floors: number[] = [];
    const top = maxBuiltFloor(state);
    for (let f = 0; f <= top; f++) {
      if (state.floors[f]?.cells.some((c) => c !== null)) floors.push(f);
    }
    if (floors.length === 0) return;
    const floor = floors[nextInt(rng, floors.length)];
    state.incidents = [
      ...active,
      { id: day, kind, floor, unitId: null, carIndex: -1, startDay: day, endDay: day + 2 },
    ];
    state.notices.push({
      kind: "bad",
      text: `Pipe burst on floor ${floor} — tenants are bucketing.`,
    });
    return;
  }

  // Power flicker: tower-wide, brief.
  state.incidents = [
    ...active,
    { id: day, kind, floor: null, unitId: null, carIndex: -1, startDay: day, endDay: day + 1 },
  ];
  state.notices.push({
    kind: "bad",
    text: "Power flicker across the tower — lights are stuttering.",
  });
}

// Pay to wrap an incident up early (and, for elevators, get the car moving).
export function fixIncident(state: GameState, id: number): { ok: boolean; msg?: string; cost: number } {
  const inc = (state.incidents ?? []).find((i) => i.id === id);
  if (!inc) return { ok: false, msg: "That incident is already over.", cost: 0 };
  const cost = INCIDENT_COST[inc.kind];
  if (state.cash < cost) {
    return { ok: false, msg: `A crew costs $${cost.toLocaleString()} — not enough cash.`, cost };
  }
  state.cash -= cost;
  state.incidents = (state.incidents ?? []).filter((i) => i.id !== id);
  if (inc.kind === "elevator" && inc.unitId !== null) {
    const u = state.units.find((x) => x.id === inc.unitId);
    const car = u?.cars[inc.carIndex];
    if (car) car.outFor = 0;
  }
  state.notices.push({
    kind: "good",
    text: `Crew fixed the ${INCIDENT_LABEL[inc.kind].toLowerCase()} early ($${cost.toLocaleString()}).`,
  });
  return { ok: true, msg: `${INCIDENT_LABEL[inc.kind]} fixed for $${cost.toLocaleString()}.`, cost };
}