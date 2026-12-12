# sim-tower-qwen4 notes

## Design

**Skyrise** — a web-app tower-management game inspired by SimTower's core loop
(build floors → place rooms → manage elevators → tenant stress → star rating →
events) but not a copy: original facility names, own flat-vector procedural art,
no Maxis/EA IP.

- Static client-side app only: no backend; saves in `localStorage` (key
  `skyrise:save`).
- TypeScript + Vite + vanilla canvas. Sim = pure deterministic TS modules:
  `advance(state, ticks)` must be a pure function of (state, seed). Never
  `Math.random()` inside `src/sim/`; `GameState` is plain JSON-serializable data.
- Art: modern flat vector drawn procedurally on canvas. Tenants are aggregate
  flow + flow dots; visible walking agents deferred to M7.
- One polished classic mixed-use theme now; theme system for later.

### Chosen feature directions (all 8)
insights/diagnostics, scenarios/dailies, green tower, pacing/goals,
seasons/events, blueprint sharing, campaign themes, QoL/polish.

### Win condition — "The Beacon"
Crown a fully-developed 5★ tower. VIP visits gate star advancement; bomb
threats resolve by deadline (pay ransom / trust security / let it explode).

## Decisions

- **Git repo** initialized 2026-12-12 (branch `main`, identity set repo-locally).
  `.z2-noindex` is tracked but harmless; `node_modules/` and `dist/` ignored.
- **Elevator dispatch**: deterministic scan algorithm. Idle cars consider both
  queues (combined), and cars service doors at their current floor BEFORE
  choosing a target (fixes lobby up-call starvation).
- **HUD** rebuilds DOM (inspector, overlay, banners) only on change-signature
  to keep button focus. Sim runs at 250 ms/tick at 1x; speeds 0/1/2/4; autosave
  every 5 in-game days.
- **VIP demand gate relaxed** to 0.45 (matches the 2★ star threshold) so a VIP
  isn't guaranteed to fail the moment it's scheduled.
- **Star thresholds** (`progression.ts`): 2★ = pop 250 / 4 types / demandMet
  0.45; 3★ = 800/7/0.5; 4★ = 2000/10/0.55; 5★ = 5000/13/0.6.
- **Growth rules**: residents need lobby + stress<55 + demandMet>0.4 (~+3/day);
  workers need stress<65.
- **Stress formula** (`tenants.ts`): `100 * (0.45*(1-demandMet) +
  0.18*(1-serviceMet) + 0.3*waitFrac)`, `waitFrac = min(1, avgWaitEwma/30)`,
  eased 3%/tick. Service weight lowered 0.25 → 0.18 so early 1★ towers aren't
  permanently locked out of growth.
- **Relief need** (`tenants.ts`): `residents*0.4 + guests*0.25 + visitors*0.08`.
- **Dev hook**: `main.ts` exposes a read-only `window.__skyrise` getter
  (`{state, camera, hover, tool}`) for headless-browser checks. Kept on purpose.

## Tuning (M1 first pass, 2026-12-12)

Target: a scripted competent tower reaches 2★ (via VIP pass) in ~40 days,
solvent, stress < 50, waits ~6 ticks, frustration a trickle not a flood.

### Elevators (`src/sim/elevators.ts`)
- `TICKS_PER_DAY = 48` (1 tick = 30 game-min).
- standard: speed 2.5 floors/tick, cap 20. express: speed 5.0, cap 30.
- `DWELL_TICKS = 1`; `FRUSTRATION_AGE = 96` ticks (2 days).
- `TRIP_RATE = 0.003` trips/person/tick at full peak.
- `VISITOR_TRIP_RATE = 0.008` (was 0.02 — visitor trips alone overflowed a
  2-car shaft → mass frustration). Rest-linger probability 0.7 → 0.5.

### Facilities (`src/sim/defs.ts`)
- fastfood: demandCap 100 (was 70), ticket 1.8.
- shop: demandCap 70 (was 45), ticket 2.4.
- cleaning: demandCap 120 (was 80), relief 3 (was 2).
- security: relief 3 (was 2).
- 1★ unlockable roster is only office/condo/shop/fastfood/lobby/security/
  cleaning/elevator; restaurant/hotel/medical/parking arrive with 2★.

### Economy / pacing
- `START_CASH = 30000`. Autosave every 5 in-game days.

### Verified outcome (balance test, seed 11)
2★ reached day ~41, VIP pass day ~36, residents ~324, waits ~6 ticks,
lifetime frustration < 1000 over 60 days. Full test suite 41/41, `tsc` clean,
`npm run build` ok (~37 KB js).

## Visual pass (2026-12-12)

Verified with headless Chromium (playwright-core in /tmp/opencode/vis) against
the dev server: full click-through of build/elevator/inspect/save-load, 0
console errors. Two real bugs found and fixed:

1. **CSS**: `#overlay` (ID specificity) overrode `.hidden{display:none}`, so the
   hidden overlay covered the viewport and ate every click. Fixed in
   `styles.css` with `#inspector.hidden, #overlay.hidden, .hidden { display:none }`.
2. **Inspector below the fold**: it opens under the scrollable palette, out of
   view. Now `scrollIntoView({block:"nearest", behavior:"smooth"})` runs after
   the body is rebuilt (`hud.ts`).

Note: `main.ts` saves on `beforeunload`, so save-injection tests must not
reload the running game page (inject via a same-origin non-game page first).

## To-do

- [ ] M2+: visible walking agents (M7), themes, scenarios/dailies, green tower,
      blueprint sharing, campaign themes.
- [ ] Re-verify balance if any sim constant above changes (run balance test).
- [ ] Status bar wraps to 2 rows at narrow widths (cosmetic, 1280px tested ok
      except Save/New land on row 2 — acceptable for now).