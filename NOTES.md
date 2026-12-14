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
- Starting cash is a difficulty preset (`src/sim/difficulty.ts`): Relaxed
  $60k / Standard $30k / Cutthroat $15k. Autosave every 5 in-game days.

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

## M2 — Insights & goals (2026-12-12)

- **Difficulty presets** (`src/sim/difficulty.ts`): `difficulty` on GameState
  (additive; old saves default to "normal" in `loadGame`). Multipliers:
  startCash, eventMult (bomb chance ×, VIP cooldown ÷), demandMult (demand
  report + ticket revenue), stressMult (stress target). New-game flow is a
  dialog with three preset cards, not a confirm().
- **Wait heatmap** (`renderer.ts`): "Heat" tool button / `H` key. Per-floor
  band tinted green→yellow→red against a 30-tick scale, wait label on the
  right edge, legend bottom-left. Reads `waitByFloor` (already in M1 state).
- **Complaints** (`src/sim/complaints.ts`): pure derivation, no state. Sources:
  missing lobby, worst-3 demand lags (<60% met), worst-2 floor waits (>15
  ticks), stress >55, thin services, cash <0. Each carries an actionable hint.
  Shown in the "Tenant mood" sidebar panel; rebuilds on id+severity signature.
- **Stats dashboard** (`src/ui/stats.ts`): modal with today's money table,
  lifetime, occupancy (computeAllocation), demand-coverage bars, and SVG
  sparklines over `state.history` (stress/demand, residents/workers, cash with
  zero line). Rebuilds on a numeric signature, refreshed every frame while open.
- **History** (`src/sim/history.ts`): `recordDay` at each rollover, capped at
  180 entries, labelled with the day that just ended (`dayOf - 1`).
- **Goal ladder** (`src/sim/goals.ts`): 11 scripted goals, first-unsatisfied =
  current; completions recorded in `goalsDone` (additive) with a toast.
  Population-gated so early trivial states don't auto-complete ("needs" needs
  30+ people, "calm" 50+). Lower-is-better goals (waits, stress) use `invert`
  progress bars that shrink as you go over the limit.
- Verified: 59/59 tests (18 new in `tests/m2.test.ts` incl. M1-save migration),
  `tsc` clean, build ~54 KB js. Headless Chromium: migration of an M1 save,
  heatmap, panels, stats modal, difficulty dialog all exercised, 0 console
  errors (shots 8–12 in /tmp/opencode/skyrise-shots).
- Emoji glyphs avoided in new UI (font-poor environments render tofu): "Heat"
  and "Stats" are text buttons.

## M3 — Scenarios & daily challenge (2026-12-12)

- **Scenarios** (`src/sim/scenarios.ts`): data-driven `ScenarioDef` = {id, name,
  tagline, description, difficulty, seed, constraints, setup(state), objectives}.
  Constraints (`maxFloor`, `forbid`, `noEvents`) are enforced in `tower.ts`
  `canBuild`/`placeElevator` (one-way import: tower → scenarios, never back).
  `checkScenario` runs at day rollover; all objectives done → `flags.won`.
  Four rescue scenarios: **No Way In** (lobby gone, reopen the tower),
  **The Bottleneck** (one shaft, sixteen floors), **Broke Back** (half-built
  tower, ledger in the red), **Low Rise** (council caps height at floor 10,
  express banned; earn 2★ under the cap).
- **Broke Back tuning**: the original setup (cash 2500 over a full 36-cell
  office + 30-cell condo tower) bled −950/day and died to the bankruptcy clock
  every time. Retuned to a half-built tower (condos 1–4, one office floor,
  2-car shaft) with cash 2500: now wins on day ~30 with genuine red-ink days
  (clock ~5 days) before the snowball takes over. Underground treasure loot
  (25% × $20–50k on basement builds) can sweeten a run but is not load-bearing.
- **Low Rise tuning**: a greedy "fill condos above a cash threshold" player
  stalls (income is capped by resCap, so condos trickle and residents freeze).
  The winning line is a reserve-aware state machine: offices + condos on the
  first two floors, then amenity scaling once pop > 200 (VIPs need demandMet
  ≥ 0.45), extra cars for waits (VIPs need avgWait ≤ 25), and a one-cell-a-day
  condo trickle while comfortably above a $2.5k reserve. Wins day ~123.
- **Daily challenge** (`src/sim/daily.ts`): `dailySeed` = FNV-1a of the UTC
  date; `generateDailyTower` builds a seeded starting tower; 30-day scored run
  (`DAILY_DAYS`). Score = max(0, round(cash/50 + pop×8 + stars×400 +
  demandMet×250 + served/8 − stress×4)). Share code `SD1.<yyyymmdd>.<score>.<fnv4>`
  with a tamper check; `parseDailyHash` reads `#d=`. When a daily run ends,
  `main.ts` rewrites the URL to `#d=<code>` so the result itself is shareable;
  an incoming hash opens a challenge dialog ("Play this day" / "Not now").
- **Mode-aware advance()**: `noEvents` scenarios skip `checkDayEvents`;
  scenario/daily runs run `checkScenario` instead of the goal ladder/win check;
  daily runs end at the day limit with a score notice. `types.ts` gains
  additive `scenario` / `daily` fields, defaulted to null in `loadGame`
  (SAVE_VERSION stays 1 — M2 saves migrate silently).
- **UI**: new-game dialog is now three sections (Free build presets /
  Scenarios / Daily) via a `NewGameAction` union replacing `onNewGame(difficulty)`;
  sidebar objectives panel is mode-aware ("Scenario" objectives list or
  "Daily challenge" day bar + live score); status bar shows day X/30 in daily
  mode; scenario-complete and daily-result overlays (score, breakdown table,
  share code + Copy with clipboard fallback); Escape closes both dialogs.
- Verified: 89/89 tests (`tests/m3.test.ts` 24 unit + `tests/m3-balance.test.ts`
  4 scripted competent players — every scenario winnable, no bankruptcy),
  `tsc` clean. Headless Chromium (shots 13–17): new dialog sections, scenario
  start + objectives, daily start + day counter, forced day-31 end → result
  overlay + share URL, incoming `#d=` invite dialog, tampered code rejected
  with a toast, 0 console errors.

## M4 — Green tower (2026-12-12)

- **No new stored state**: the whole green layer is a pure derivation from
  `GameState` in `src/sim/green.ts` (`computeGreen` → `GreenReport`), so old
  saves need no migration and the sim stays deterministic. The only stored
  addition is `DayStats.green` (daily premium), written at every rollover;
  UI coalesces with `?? 0`.
- **Facilities** (`defs.ts`, category `"green"`, all 2★): Solar Array
  ($2,400, +12 energy), Vertical Garden ($1,800, −relief 2, water/energy draw,
  counts for garden coverage), Water Recycler ($2,800, +30 water cap, 3 energy),
  Waste Processor ($2,000, +2 energy from waste, water draw, waste demand).
  Glyphs S/G/W/B — plain Latin chars, no tofu in font-poor environments.
  Existing facilities gained small `energyUse` values (office 2, condo 1, …).
- **Energy**: `GRID_ALLOWANCE` 30 free units/day + solar/waste-to-energy
  generation vs. facility load. **Water**: `WATER_MAINS` 40 + `waterGen` vs.
  `waterUse` + population draw (residents 0.05, workers 0.04, guests 0.1,
  visitors 0.02 per day). Shortfalls bill `ENERGY_PRICE` 1.0 / `WATER_PRICE`
  1.5 per unit per day (`economy.applyDay`, `DayStats.green`).
- **Stress**: gentle term in `greenStressTerm` (exported pure for tests):
  `100·stressMult·(0.01·energyFrac + 0.03·waterFrac)`. Weights tuned down
  from the original 0.05/0.04 because the Bottleneck scenario's legacy tower
  (117+ unit load, no green) sat at stress ~36 against its "stable" objective
  of ≤35; at 0.01 energy it dips to 34.5 and the M3 balance tests pass again.
  Margin is thin (0.5) — re-run `tests/m3-balance.test.ts` if these change.
- **Eco rating** 0–100 = 100×(0.35·greenShare + 0.25·energySelf +
  0.2·waterSelf + 0.2·gardenCoverage); greenShare saturates at 1/8 green
  cells. Self-sufficiency components count only when there is a load to cover
  (an empty tower is Grey, not certified for supplying nobody). Tiers:
  ≥70 Pioneering, ≥50 Green, ≥30 Certified, else Grey (`ecoTier`).
- **Star gate**: 4★ needs eco ≥ 35, 5★ ≥ 55 (`STAR_THRESHOLDS.eco`, checked
  in `starReady`). Because VIP scheduling consults `starReady`, the gate
  propagates: no eco, no VIP, no star.
- **Green events** (`events.ts`): at eco ≥ 30, ~3%/day × eventMult (cap 25%):
  a cash grant ($800 + eco×40) or an eco award ($500 + eco×25, stress −8).
  Good notices; seeded RNG like every other event.
- **UI**: "Green" palette group between Services and Transport; sidebar
  "Tower systems" panel (energy/water load-vs-capacity bars, red when short,
  eco bar + tier, premium hint); "Grid & water premium" row in the stats
  dashboard. Also replaced the pause button glyph (U+23F8 missing from the
  headless font) with `II`.
- Verified: 96/96 tests (`tests/m4.test.ts`: premium arithmetic, solar/waterrec
  coverage, rollover ledger identity, stress term, eco climb + 4★ gate, event
  determinism, pre-M4 save compatibility), `tsc` clean. Headless Chromium
  (shots 18–21): Green group, systems panel bars/tier, S/G/W/B glyphs,
  premium hint, 0 console errors.

## M5 — Seasons & richer events (2026-12-12)

- **Calendar** (`src/sim/seasons.ts`, pure leaf module): 30-day seasons,
  four to the year, derived from the day number (`seasonOf`). Festival day =
  day 15 of each season.
- **Seasonal modifiers**: winter heating +25% / summer cooling +20% on facility
  energy load (applied inside `computeGreen`, so eco and the premium move with
  the weather); footfall multiplier on the visitor draw (summer 1.15, winter
  0.85, festival ×1.3 stacked) in `updateTenants`.
- **Timed effects** (`src/sim/effects.ts`; additive `GameState.effects`,
  pruned at rollover): `strike` (elevator speed ×0.6, 6d), `boom` (build costs
  ×0.75 via `buildCost`, 12d), `bust` (upkeep ×1.25, 10d), `viral` (visitor
  target ×1.4, 6d). Celebrity visits are instant (visitors + tips), not stored.
  Leaf module so tower/economy/elevators/tenants can import it without cycles.
- **Event pool** (`events.ts`): inspections (pass if a security office exists
  or stress < 45; fail = $1,500 fine + stress), strikes, booms, busts, viral
  moments (gated on eco ≥ 40 or cinema/sky lobby), celebrity spots. Each kind
  has its own cooldown in additive `state.eventNext`, seeded by
  `EVENT_START_DAYS` (15–30) so the opening days stay calm; all rolls from the
  seeded RNG. Festival notice once per festival day.
- **UI**: season chip in the status bar ("Winter · festival"); seasonal and
  active-effect notes (days left) in the tower systems panel.
- Verified: 107/107 tests (`tests/m5.test.ts` 11: calendar wrap, seasonal
  load/footfall arithmetic, boom discount 900→675, bust upkeep 538→673, effect
  pruning, a seeded 365-day year producing every event kind, same-seed
  determinism, calm opening, pre-M5 save defaults), `tsc` clean; M3 balance
  tests unaffected by the new pool. Headless Chromium (shot 22): winter
  festival chip, heating/festival/strike/boom notes, 0 console errors.

## M6 — Blueprint sharing (2026-12-12)

- **Layout codes** (`src/sim/blueprint.ts`): capture a tower's rooms, elevator
  shafts (col/span/kind/cars), cash and stars into `SB1.<base64url(payload)>.
  <fnv4>`. Cell chars are one per column in `FACILITIES` roster order, `.` =
  empty; rows pad to `TOWER_WIDTH`. `parseBlueprint` validates the checksum,
  row width, roster chars, floor range, shaft spans and car counts before
  `applyBlueprint` loads it into a fresh run (rooms written directly, shafts
  through `placeElevator`/`setCars` so unit wiring stays consistent). The
  checksum reuses `fnv4` exported from `daily.ts`.
- **Local gallery** (`src/sim/gallery.ts`): up to 12 designs in localStorage,
  newest-first, de-duplicated by code, deletable; corrupt storage reads empty.
- **UI**: a `Design` button in the status bar captures the current tower and
  copies its code; the New dialog gains a Blueprints section (gallery rows with
  Load/Copy/Delete + a paste-a-code loader with inline validation); `#b=<code>`
  links raise a confirm-before-load dialog.
- Verified: 117/117 tests (`tests/m6.test.ts` 10: round trip incl. cars/cash/
  stars, compact checksum form, deterministic post-apply runs, rejection of
  tampered/malformed/out-of-spec codes, gallery trim + corrupt storage),
  `tsc` clean. Headless Chromium (shots 23–24): design save + copy toast,
  gallery row, remix loads as a fresh state carrying the blueprint's cash,
  `#b=` invite dialog, 0 console errors.
- Note: the `🖱` select-tool glyph renders as tofu in headless Chromium (no
  emoji font) — pre-existing, deferred to M7 accessibility pass.

## M7 — Polish (2026-12-12)

- **Sandbox** (`src/sim/difficulty.ts`): 4th difficulty — `eventMult: 0` (so VIP
  cooldown is Infinity and event probabilities are 0), big start cash, and
  `isSandbox()` bypasses the star gates in `canBuild`/`placeElevator`/palette
  locks. New-dialog preset button under a "Sandbox" section.
- **Construction undo** (`src/sim/undo.ts`): `takeBuildSnapshot` deep-copies
  (structuredClone) the build slice — floors, units, nextUnitId, cash,
  builtTypes, beaconBuilt — onto an `UndoStack` (limit 25). `pushUndo` runs
  before build/demolish/shaft place/remove in main.ts and the snapshot is popped
  when the op fails. Time is never rewound: undo is construction-only. Keybinds:
  `z` or `Ctrl/Cmd+Z`.
- **Tenant agents** (`src/sim/agents.ts`): pure visualisation layer — walk /
  wait / ride / idle state machine over the aggregate sim, capped at 40 dots,
  on its own RNG stream (`seed ^ 0x51ed5`), never `state.rngS`; the sim never
  reads agents (tests assert `JSON.stringify(state)` unchanged). Dots drawn in
  main.ts after `drawTower`, inside the zoom transform.
- **Achievements** (`src/sim/achievements.ts`): 8 defs (opening-night,
  high-rise, skyline, crowded-streets, tycoon, express-line, green-pioneer,
  century) checked at day rollover via `checkAchievements`, ids stored in
  `state.achievements` (save default `[]` for pre-M7 saves), notice posted on
  unlock, names recapped on the win/scenario overlays.
- **Input & a11y**: pointer events throughout — select-tool drag pans
  (`scrollY -= dy/zoom`), two-finger pinch and ctrl+wheel zoom (clamped
  0.6–1.8, canvas transform in main.ts only), tap inspects shafts. `touch-action:
  none` on the canvas; `#main` stacks under 820px. Toolbar gains **CB**
  (colour-blind palette, `src/render/palette.ts`) and **RM** (reduced motion:
  freezes agent updates and interpolation alpha) toggles; select tool relabelled
  "Sel" (fixes the tofu glyph).
- Verified: 128/128 tests (`tests/m7.test.ts` 11: sandbox gates/cash/no-events
  over 120 days + save round trip, undo of build/demolish/place/remove incl.
  limit trim and deep-copy isolation, deterministic achievement unlocks +
  legacy-save default, agent layer untouched-sim + seed determinism + empty
  with no demand), `tsc` clean. Headless Chromium (shots 25–28): sandbox run
  with shaft + 31 agent dots, build-then-`z` undo, CB/RM toggles, ctrl+wheel
  zoom 1→1.3, narrow-column layout, 0 console errors.

## M8 — PixiJS renderer & atmosphere (2026-12-12)

- **PixiJS 8** (`pixi.js@8.23.0`, the only runtime dep): `Stage` in
  `src/render/stage.ts` owns all drawing on a WebGL app (`preference:
  "webgl"`, antialias off). `src/render/renderer.ts` shrank to view maths
  (constants, `Camera`, `worldY`/`screenY`, `clampCamera`, `heatRGB`,
  `fmtWait`); pointer input stays in main.ts but attaches to `#canvas-wrap`.
  Pixi canvas gets `id="game"` and replaces the old placeholder canvas.
- **Procedural textures** (`src/render/textures.ts`): every sprite is drawn to
  an offscreen canvas at boot — floor tiles per facility, closed/open car
  frames (standard + express), 2-frame agent walk per purpose, skyline
  bodies + lit-window overlays, clouds, stars, day/night sky gradients, soil
  gradient, `windowLit`. Nearest-neighbour scaling so pixels stay pixels;
  CB-aware cache: `buildTextures()` returns a new set when `isColorBlind()`
  flips and the stage retextures (`stage.retexture()` drops baked floor recs).
- **Atmosphere**: `nightFactor` from the in-game clock (dark 21–05, dusk 19→21,
  dawn 05→07). Night = sky crossfade + stars + lit windows (`litHash(seed,
  floor, col) % 100 < 55`, alpha = nf) + a tint rect clamped to the built
  floor range so open sky never shows a hard seam. Skyline parallaxes
  horizontally with scroll and sinks slightly vertically; day haze via sprite
  alpha (far 0.5+nf*0.5, near 0.65+nf*0.35). Slabs draw on built floors only;
  street soil gradient between horizon and the basement line.
- **Agents as pixel people**: `updateAgents` in stage.ts swaps in the walk
  frame when moving (frozen under RM). Fix in `src/sim/agents.ts`:
  `builtFloors` now requires a real room cell, so a beacon-only crown floor no
  longer spawns agents floating in open sky; strays on a floor that stopped
  being walkable drop back to idle and retarget.
- **Headless WebGL**: chromium needs `--use-gl=angle --use-angle=swiftshader
  --enable-unsafe-swiftshader` (renderer reports "WebKit WebGL"); the old
  `--disable-gpu` flag is gone. Shot harnesses: `/tmp/opencode/vis/m8-check.mjs`
  (day/night/CB regressions) and `m8-readme.mjs` (retakes all 7 README shots).
- Verified: 128/128 tests, `tsc` clean, `vite build` ok. Headless run: 0
  console/page errors across day, night, night-sky scroll and a live CB toggle;
  README screenshots retaken on the Pixi build (hero at dusk with beacon crown,
  agents scattered mid-floor, mobile at 700×900).

## Art decision — adopt detailed sprites (2026-12-13, superseded same day)

- A "super-detailed" 32×32-per-room sprite mockup (furniture/screens/plants per
  facility, day+night passes, walk-cycle tenant sprites) was proposed. First
  decision was "keep current art"; the user reversed it the same day:
  **adopt the detailed sprite style as M9**.
- Mockup source: `/tmp/opencode/vis/mockup-sprites.mjs` (pixel tables per
  facility: base `b`, day `d`, night `n` rect lists; 3× zoom render).

## M9 — super-detailed sprites (2026-12-13)

- Room art moved from procedural `TILE_DRAW` fns to hand-placed rect tables in
  `src/render/spriteart.ts`: per facility a base pass `b`, day-detail pass `d`
  and night `lit` pass (warm glow rects: monitors, lamps, screens, grow lights).
  Dark-room facilities (cinema, parking, solar, wasteproc, escalator, beacon)
  override wall/floor colours via `TileArt.wall`/`.floor`.
- `textures.ts` draws chrome + tables onto 34×30 canvases; new `Textures.lit`
  map gives every facility its own night overlay (`stage.ts` picks
  `tex.lit[id]` per cell). Cars got lit cabins with two passengers when doors
  open; agents are 8×14 with hair/face/shirt/pants/shoes per purpose.
- Verified: 128/128 tests, tsc clean, build ok; day/night/CB gallery shots
  (`/tmp/opencode/vis/m9-check.mjs`), all 7 README screenshots retaken.

## Ideas from Building to the Sky (deep dive, 2026-12-13)

Source: buildingtotheskygame.com (features/rooms pages) + full Player's Guide PDF
(text extracted to /tmp/opencode/pdfx/guide.txt, 165 pages). Inspiration only —
keep original names, art and mechanics per project rules. Guide structure:
ch.1-4 intro/UI, 5 building, 6 elevators, 7 people, 8 tenants/rent, 9 hotels/
venues/events, 10 money, 11 systems/services, 12 five stars, 13 view styles,
14 3D tower, 15 disasters/holidays, 16 scenarios, 17 graphs/photos, 18 settings,
19 mods, 20 tenant catalog (276 rooms).

### Already have equivalents in Skyrise
- Core build loop, star rating w/ VIP gates + inspections, goal ladder,
  scenarios + dailies, seasons/festivals + timed effects, complaint panel,
  wait heatmap, stats dashboard, blueprint sharing codes, sandbox/undo/
  achievements, CB/RM accessibility, day/night + detailed sprites, agents.

### Candidate ideas, grouped (★ = high value-for-effort for a 2D web app)
**Elevators (ch.6)** — the game's biggest lever, currently our shallowest:
- ★ Dispatch modes: Standard / Morning rush / Evening rush / Lunch (group) /
  Zoned / Destination; mode gated by controller tier (relay/group/smart).
- ★ Car upgrades per shaft: speed steps, car size, controller; "for all" bulk.
- ★ Floor-skipping stops (express idea), standby floors per car.
- Schedules: per-part-of-day dispatch + weekday/weekend presets.
- ★ Breakdowns & repairs (cars out of service; inspection fails if one is down).
- More types: observation, service/firefighter, sky-lobby shuttle (we have the
  skylobby room; zoning + shuttles would make tall towers a real puzzle).
- Wait-per-hour chart in the shaft inspector (today bars vs yesterday line).

**People (ch.7)** — biggest depth unlock, also the riskiest:
- ★ Individual patience (1–5) → give up on queues; stress from over-waiting.
- Needs (hunger/fun/restroom…) rising through the day; people choose rooms by
  quality vs distance vs price, queue at full rooms, give up if wait too long.
- ★ Person inspector: click an agent → where they live/work, needs bars, day.
- Staff: guards/janitors/maintenance as visible patrolling agents with
  coverage ranges (see Services below). 62-persona catalog is a stretch goal.

**Services & systems (ch.11)**:
- ★ Coverage-range services: security/janitor/maintenance/sprinkler stations
  cover floors within N → replace flat "serviceMet" with spatial coverage.
- Telecom as a third system; AC/HVAC as mid-rise→chiller plant tiers.
- Service-room upgrade levels (relay L1→L3, pumps, compactors…).

**Rooms & upgrades (ch.7 extras, ch.20 catalog)**:
- ★ Per-room "Extras": one-off purchases in the inspector (elevator mirrors,
  lobby pianist, plants/daylight, coffee machine, blackout blinds, customer
  restroom, quiet walls…) each with price + star gate + small stress/appeal effect.
- ★ Room variety: offices in 4 sizes (cells-spanning), apartment/resort tiers
  unlocked by star — new sprites via the existing spriteart table pipeline.
- Rooms-close-up gaps / adjacency appeal (food & shops near offices).

**Economy & tenants (ch.8, 10)**:
- ★ Three rent levels (discount/standard/premium) per residential/office type.
- ★ Markets: quarterly demand/rent state cycling through 4 states.
- Loans against tower value; quarterly property tax; tower value itself.
- Lease model per tenant: satisfaction factors (commute, quiet, cleanliness,
  security, rent, view, amenities) → renew/negotiate/leave; tenant requests.
- Shop economics: staff wages + supplies vs ticket revenue (busy = profit).

**Hotels, venues, events (ch.9)**:
- Hotel guest cycle + reviews + housekeeping; venue bookings (ballroom events).
- ★ "Tower Talk"-style review feed from a seeded generator — cheap, flavourful.
- ★ Weekly newspaper digest from history (Skyview Times): headlines, best/
  worst business, upcoming — pure derivation, very on-brand.

**Incidents & disasters (ch.15)** — optional toggle like their disasters setting:
- ★ Small incidents first: power cut, water leak, break-in/theft, security
  scare — each with "what helps" (ties into coverage services).
- Fire with spread + crews later; damaged room stays until rebuilt.

**Views & graphics upgrades (ch.13, 17)**:
- ★ Evaluation overlay: colour every room by tenant satisfaction (we have heat).
- ★ CAD style as a third view (rendered/blueprint/CAD); we have neither render
  modes yet — blueprint-on-blue-paper is cheap from our sprite tables.
- ★ Weather visuals: rain/snow/fog particles + 3-day forecast (sim side:
  footfall/energy modifiers like seasons).
- ★ Holiday cosmetics: agent costumes, festival lights, midnight fireworks
  (deterministic, render-only).
- Photo mode (PNG export of the Pixi stage) + simple time-lapse.
- More graphs: hourly + daily series with event markers.
- Exterior/facade styles, lobby dressing, animated props (fountains, screens).
- Custom game settings panel: any sim constant as a slider (keeps determinism:
  seed + config → same run).

**3D isometric (ch.14) — long-term**:
- Path: keep sim 2D-grid and pure; add an isometric *renderer* (Pixi can do it:
  diamond-projected tiles, per-floor slice/explode as a view mode). The
  spriteart rect tables port to iso faces with modest rework. Floor-slice view
  and section cut are the signature 3D ideas worth borrowing first.

### Session goal decision (2026-12-13)
The user adopted this list as the session goal, with one hard stop:
**do NOT start the 3D isometric renderer** (or any 3D work) until explicitly
asked. Everything else proceeds in milestone-shaped PRs, in the order below.

### Milestone shape (agreed order)
- [x] M10 "Elevator depth": dispatch modes + car upgrades + breakdowns (done).
- [x] M11 "Extras & services": per-room extras + coverage-range services (done).
- [x] M12 "Money & tenants": rent levels, markets, loans/tax, lease satisfaction (done).
- [x] M13 "Life & news": needs-lite agents, person inspector, review feed, weekly paper (done).
- [x] M14 "Weather & incidents": forecast + visuals, small incidents (done; fire later).
- [x] M15 "Room footprints": multi-cell facility sizes (done).
- [x] M16 "Room-span rendering": rooms draw as one continuous interior (done).
- [x] M17 "Bespoke wide-room art": one hand-placed composition per multi-cell
      footprint (done).
- [x] M18 "Room catalog expansion": four new room kinds on existing demand
      kinds (done).
- [x] M19 "Eval overlay": colour every room by tenant satisfaction (done).
- [~] M20 "Iso view mode": built, then rolled back 2026-12-14 at the user's
      request; branch `milestone/m20-isometric` kept for reference, not on main.
- [x] M21 "CAD view": blueprint line-art elevation as a third view (done).
- [x] M22 "Photo mode": PNG snapshot + webm clip of the game canvas (done).
- [x] M23 "Demo mode": #demo URL flag runs a scripted attract tour (done).
- [x] M24 "Speed slider": continuous 0–8x speed control in the status bar (done).
- Later: iso interaction pass only if iso is ever revived.

## M10 notes (elevator depth, 2026-12-13)

What shipped, and the choices behind it:

- **Per-shaft upgrades** (inspector buttons): speed level 1–3 (×1.35 per
  level, cost `(300+20·span)·carCount`), car class 1–3 (capacity ×1.4/×1.8,
  cost `carCost·carCount`), controller relay → group ($10k) → smart ($25k),
  no downgrades. All spend counts towards `invested`.
- **Dispatch modes** gated by controller tier: standard + morningRush +
  eveningRush on relay; lunch + zoned on group; destination on smart. Chosen
  per part of day (`daySlot`: night/morning/afternoon/evening from the
  in-game clock), stored as `schedule?` on the unit. Runtime falls back to
  standard if the controller can't run the stored mode, so a downgrade never
  bricks a save. Rush modes bias far calls; lunch spreads cars; zoned tiles
  the span into per-car bands (lobby always served); destination = nearest
  call when idle, no mid-run pickups.
- **Standby floors**: `standby?` overrides the mode's default parking floor
  (rush → lobby / mid-span, lunch → spread, standard → nowhere).
- **Breakdowns**: rare (`BREAK_RATE 0.001`/car/tick), seeded by the game RNG;
  a broken car sits still for `BREAK_TICKS 6` and dumps its riders as fresh
  lobby-bound calls on its floor. Self-heals; rush-repair is `carCost/2` per
  car. Rate tuned down from 0.002/8 because the 60-day balance test crossed
  the frustrated-tenant threshold (1020 vs <1000) at the original values.
- **Compat**: every new field is optional and defaulted via `??`/fallback, so
  M9 saves load unchanged and behave byte-identically; SAVE_VERSION stays 1.
  New tests: `tests/m10.test.ts` (16 cases incl. legacy-shape round trip and
  a seeded 2000-tick determinism check). Suite: 144/144.
- Deliberately skipped for now: schedule presets ("save as preset"), which
  only pays off with many shafts — follow-up if M12 money work makes
  per-shaft tuning common.

## M11 notes (extras & services, 2026-12-13)

- **Spatial coverage services**: `FacilityDef.radius` (security ±6, cleaning
  ±4; medical/parking/gardens stay global, radius undefined). `computeDemand`
  now weights each floor's need by its population share and returns
  `coverageByFloor` + per-floor relief, so a station at the bottom genuinely
  stops serving floor 20. `serviceMet` is population-weighted coverage of all
  relief-bearing kinds. Balance test still green (<1000 frustrated over 60
  days) with no retuning.
- **Maintenance Hub** (service, $2200, upkeep 48, energy 2, 2★, radius 4,
  relief 1, `maintMult: 0.6`): `maintAt(state, floor)` multiplies car
  breakdown rate by 0.6 per hub in range, floored at 0.4. Lives in
  elevators.ts next to the breakdown code.
- **Per-room extras** (`src/sim/extras.ts`): 7 one-off purchases — plants
  $500, blinds $450, walls $800, coffee $900 (capMult 1.15), restroom $700
  (capMult 1.2), pianist $1600 (lobby, appeal 1.06), gym $2500 (3★, cut 0.8).
  Effects aggregate tower-wide: stressCut capped 6, appeal cap 1.3; capMult is
  per-cell on that room's demand supply. Star-gated per facility def.
- **Storage**: `FloorState.extras?: Record<col, extraId[]>` — optional field,
  legacy saves load unchanged, SAVE_VERSION stays 1. Demolish deletes the
  cell's extras, no refund (same rule as M10 upgrades); extras not undoable,
  and not in blueprints (follow-up if asked).
- **UI**: select-tool tap on a facility cell opens a room card reusing
  `#inspector` (dynamic "Room"/"Elevator" heading) with stats + buy buttons;
  `selectedCell` cleared on tool change/new game/undo/Escape. Service rooms
  draw their coverage band + the selected cell outline (`ViewOptions.coverage`
  / `selectedCell`). New `maintenance` sprite in spriteart.ts.
- Tests: `tests/m11.test.ts` (13 cases: radius band edges, population
  weighting, maintAt stacking, extras gating/caps, demolish cleanup, legacy
  save, determinism). Suite: 157/157.

## M12 notes (money & tenants, 2026-12-13)

New module `src/sim/finance.ts`; everything pure, all new state fields
optional (`rentTier?`, `loan?`, `DayStats.interest?/tax?`), SAVE_VERSION
stays 1, legacy saves load unchanged.

- **Rent levels**: Low/Standard/Premium per rent-charging type (condo,
  office) via `state.rentTier`. Tier = income ×0.8/1.0/1.3 and move-in pull
  ×1.4/1.0/0.55. UI: Finances sidebar panel segmented buttons.
- **Quarterly market**: 90-day quarters; state from a seed+quarter hash
  (never the RNG stream), weighted cooling 25% / steady 40% / heating 25% /
  booming 10%; Q1 always Steady. Market moves rent income (×0.9–1.18) and
  move-in pull (×0.85–1.35); quarter turns announce via notice. Chosen over
  an RNG-driven market so the schedule is inspectable and replay-stable.
- **Tower value / loan / tax**: value = 0.75×(cell build costs + shaft
  invested) + $4k/star. Single loan line: borrow $5k steps up to 50% of
  value, 0.04%/day interest (compounds into the balance daily), repay as
  cash allows. Property tax 1.25% of value on day 91/181/… with a notice;
  feeds the existing bankruptDays counter (no new game-over rule).
- **Lease satisfaction**: aggregate 0–100 (no per-tenant agents — that's
  M13): services 18pts + needs 14pts + short waits 10pts − stress/4 −
  rent-tier fit (premium −8, discounted +6, scaled by market weakness) +
  market ±4. Gates move-ins (>45) and leaks residents below 38, on top of
  the existing stress>70 exodus.
- **UI**: Finances sidebar section (market + renewal day, lease bar, rent
  tiers, tower value, borrow/repay, tax estimate); stats modal daily
  breakdown gains loan-interest and property-tax rows (net includes them).
- `dayOf` moved to types.ts (finance ↔ tenants would otherwise cycle);
  tenants.ts re-exports it.
- Tests: `tests/m12.test.ts` (15 cases: market determinism & boundaries,
  tier income/pull, lease reactions & leak, value/headroom/interest/repay,
  tax day + notices, legacy save, seeded determinism). Suite: 172/172;
  balance tests untouched and green.

## M13 notes (life & news, 2026-12-13)

New module `src/sim/paper.ts` (pure) + `src/ui/paper.ts` (feed/modal).
Everything is hash-derived from (seed, id/day) or read from existing state —
no RNG stream, no new simulation, SAVE_VERSION stays 1 (`reviews?` optional,
legacy saves load; the field is created lazily on the first letter).

- **Names & personas**: `personName(seed, id)` from a 40×28 name pool via
  the same final-mix hash the market uses. `agentProfile` adds a quirk note;
  `agentMood` = lease satisfaction ±12 jitter per person; `agentHomes`
  points residents/workers at real condo/office floors (visitors get none —
  a test caught visitors initially getting workplaces).
- **Letters feed**: `maybeAddReview` runs from `applyDay` on day 8, 15, …
  (one letter, two over 400 pop). Stars band off lease satisfaction with
  hash jitter; 1–2★ letters lead with the top current complaint from
  `computeComplaints` (so they cite real problems), premium-rent towers get
  the extra chafe line. Stored in `state.reviews`, capped at 24, newest last.
- **Weekly paper**: `makePaper` is derived on demand, never stored: week
  number, headline (residents record → moving-in week → stress warning →
  revenue peak → market fallback, first match wins), lede with pop + lease
  sat, market line, and this week's letters with an average. Modal opens
  from the status-bar Paper button or the sidebar feed button; Esc/backdrop
  closes like the stats modal.
- **Person inspector**: select-tap now checks agents first (same cell, not
  riding, ≤0.8 col reach), then shaft, then room. Card: name, role, mood
  bar, home/work floors, current activity, quirk. Selection drops when the
  agent leaves the pool. Fixed a stale-signature bug while here: switching
  inspector card types now invalidates all cached sigs (`lastCard`).
- Tests: `tests/m13.test.ts` (13 cases: name/profile determinism, mood vs
  lease sat, homes, letter timing & volume, good/bad letter content, cap,
  seeded-run equality, paper weeks/headlines/empty tower, legacy save).
  Suite: 185/185; balance tests untouched.
- Headless check: feed renders letters + "Read week N's paper", agent tap
  opens the person card, modal shows headline/market/letters, no console
  errors.

## M14 notes (weather & incidents, 2026-12-13)

Two new pure modules, both optional state so legacy saves load
(SAVE_VERSION stays 1; `incidents?` is created lazily).

- **Weather** (`src/sim/weather.ts`): daily kind from a (seed, day) hash —
  the same mixing the market uses, never the RNG stream, so the forecast can
  honestly look ahead. Six kinds (clear/cloudy/rain/storm/heat/snow) with
  per-season 100-point odds; heat only in summer, snow only in winter. Each
  kind carries footfall (0.75–1.0), energy (1–1.25), flat stress (0–6), a
  precip kind and a tint for the stage. Effects hook in where the season
  hooks already were: `weatherFootfallMult` into `visitorTarget`,
  `weatherEnergyMult` stacked on `energySeasonMult` in green.ts,
  `weatherStressTerm` (difficulty-scaled) into `stressTarget`. Clear days are
  deliberately neutral (footfall 1.0, stress 0) so fair weather changes
  nothing.
- **Incidents** (`src/sim/incidents.ts`): mundane fixable crises only —
  burst ($900, one floor, 2 days), power ($600, tower-wide, 1 day),
  elevator ($400, parks one car for a full day via `car.outFor`). Rides
  `checkDayEvents` (so `noEvents` scenarios skip them), grace week until day
  8, roll `0.06 + min(0.04, pop/5000)`, cap 2 active, id = start day (max one
  per day). `fixIncident` pays cash and clears the car early; expired
  incidents emit a wrap-up notice. `incidentStressTerm` (2–6 × stressMult).
- **UI**: status-bar Weather stat (storm red, heat/snow warn; tooltip = today's
  effects + tomorrow's label), sidebar `#incidents` panel with Fix buttons
  (hidden when empty), paper gains a 3-day `outlook` line, stage gets a
  screen-space rain/snow particle layer + tint + storm flash driven by
  `weatherOf` (frozen under reduced motion).
- **Balance**: the new stress terms pushed The Bottleneck's scripted-plan dip
  from 34.5 to ~36 — the "Stable Ground ≤35" check was one storm away from
  being unwinnable for the fixed test plan. Per the balance-test header's own
  rule, the objective moved to ≤40 (still a real drop from the 52 start).
  Everything else in the suite was untouched and green.
- Tests: `tests/m14.test.ts` (15 cases: weather determinism, season gating,
  forecast honesty, storm-vs-clear footfall, stress terms, incident grace/cap/
  determinism, elevator outFor + early fix, expiry, legacy save).
  Suite: 200/200.
- Headless check: parked on a storm day — status bar shows Storm in red with
  the tooltip, all three incident kinds list with working Fix buttons and
  toasts, rain renders on stage, paper shows the outlook line, no console
  errors.

## M15 notes (room footprints, 2026-12-13)

Rooms now occupy w×h cells instead of every facility being a single cell.
Data model: `cells` stay as occupancy (the kind id sits in every covered
cell, so all per-cell consumers keep working), and a new room registry
`state.rooms: RoomRec[]` ({id, kind, floor, col, w, h}, anchor = bottom-left)
becomes the source for room-level stats — caps, income, upkeep, demand,
relief, tower value. `roomScale(r) = (w·h)/(footW·footH)` prorates defs, so
legacy 1×1 rooms (`synthesizeRooms()`, one room per occupied cell) reproduce
the old per-cell values exactly. SAVE_VERSION stays 1; scenario setups, daily
tower generation and blueprint apply all call `synthesizeRooms()` after
writing cells directly. `countCells()` now counts rooms; bomb explosions wipe
whole intersecting rooms; elevator shafts, escalators and maintenance hubs
stay column/cell-based (their defs are 1×1 or shaft-shaped).

Approved footprint/balance table (user: "Ship this table as proposed"):

| Facility | Size | Cost | Upkeep | Cap |
| --- | --- | --- | --- | --- |
| Office | 1×1 | 900 | 26 | — |
| Condo | 2×1 | 1,900 | 40 | 12 residents |
| Shop | 2×1 | 2,200 | 54 | 130 |
| Fast Food | 2×1 | 1,900 | 50 | 180 |
| Restaurant | 3×1 | 3,000 | 62 | 60 |
| Hotel | 2×1 | 4,200 | 95 | 18 guests |
| Cinema | 3×2 | 9,000 | 120 | 260 |
| Sky Ballroom (new) | 3×2 | 12,000 | 140 | 300, ticket 6.0, 4★ |
| Medical Center | 2×1 | 4,800 | 100 | 200 |
| Parking | 2×1 | 2,800 | 60 | 350 |
| Recycling Center | 2×1 | 3,000 | 66 | 200 |

Per-cell things (energyUse/energyGen/water) and the cell-based counts stay
as they were; the ballroom is the only new facility (palette + sprite art
added, glyph ◈).

- **Pre-existing bug found & fixed**: the visitor-trip guard loop in
  `generateRequests` (src/sim/elevators.ts) never decremented `left`, so it
  always ran `count + floors.length` iterations. M15's per-room
  `facilityFloors` doubled the excess and lobby→facility trip generation
  ballooned (frustration 4769 vs 522 by day 60 in the balance test). One-line
  fix: `left--` in the visitor loop, matching the res loop. This is the
  intended semantics — the guard is only a runaway safeguard.
- **Sandbox event gate**: `checkDayEvents` now early-returns when
  `difficultyDef(state).eventMult === 0` (sandbox), muting the whole
  city-event pool; the M5 cooldown events previously ignored eventMult and
  fired on schedule alone. Incidents are muted in sandbox too (consistent
  with the "no random events" blurb); the m14 test tower moved to "normal"
  difficulty accordingly.
- Tests: scenario plans in m3-balance re-columned so 2×1/3×1 builds don't
  overlap (the greedy `playScenario` queue blocks forever on a failed op, so
  overlapping placements silently stalled plans); m13/m12 "bad tower" setups
  now demolish rooms instead of clearing cells directly (direct cell clearing
  left the registry stale and kept satisfaction high). Suite: 200/200, tsc
  clean, vite build clean.
- Renderer: stage draws per-cell tiles (covered cells carry the kind, so
  footprints render for free); the hover ghost and selection outline are
  footprint-aware (`hoverSize` in ViewOptions; `roomAt` for the selection).
  Headless check: all footprint kinds render, 3×2 ballroom ghost outline
  correct, no console errors.

## M16 notes (room-span rendering, 2026-12-13)

M15 made rooms wide in the sim but the stage still blitted the same 34×30
tile per cell, and every tile carried its own border/trim/floor chrome — so a
3×1 restaurant rendered as three self-bordered squares (the "square grid"
look the user flagged against the SimTower reference, where one room is one
continuous interior and its horizontal span reads as one shape).

- **Render per room, not per cell**: `state.rooms` drives drawing. The stage
  keeps a growing sprite pool per floor for rooms anchored there; a room's
  sprite spans `w·CELL_W × h·CELL_H` at its anchor (root sits at
  `worldY(r.floor)`, sprite offset `-(h-1)·CELL_H` upward).
- **Room-span textures** (`textures.ts`): `roomCanvas(art, color, w, h)` draws
  chrome once around the whole room (outline ring, top trim across the span,
  a floor strip under *every* storey so furniture never floats) and repeats
  the cell's furniture rects inside. Same for the night-glow overlay. Textures
  are lazily baked per `id:w×h` combo (few combos exist) and live inside the
  cached `Textures` object, so the colour-blind rebuild picks them up too.
- **Night lights are per room now**: one `litHash(seed, floor, anchorCol)` per
  room → the whole room's windows go on or off together, instead of a random
  sprinkle per cell.
- **Rebuild hash** includes a room signature (`kind@col:w×h` for rooms
  anchored on the floor) on top of the cells hash — two adjacent 2×1 rooms and
  one wide room of the same kind must not share a rendering.
- Known compromise: furniture repeats per cell inside a span (cinema shows
  three screens per storey, ballroom three chandeliers), matching the
  reference's repeated table/car/seat settings rather than bespoke wide art.
  Bespoke per-footprint art tables are a possible follow-up.
- Untouched: hover ghost + selection outline were already footprint-aware in
  M15; blueprints are data-only. Suite 200/200, tsc clean; all README
  screenshots retaken on the new rendering.

## M17 notes (bespoke wide-room art, 2026-12-13)

M16's span renderer repeated each cell's furniture inside a room, which made
every multi-cell footprint tile visibly (three chandeliers in a ballroom,
three screens per storey in a cinema). M17 replaces that with one hand-placed
composition per footprint.

- **`src/render/roomart.ts`**: `ROOM_ART` keyed `kind:w×h` (e.g. `"cinema:3x2"`),
  each entry a `SpanArt` — wall/floor overrides plus `b`/`d`/`lit` rect tables
  in *span* pixel coordinates (y down; each storey's furniture base at
  `bandY + 26`, bottom storey last). Small `cuts()`/`run()` generators build
  repetitive runs (seat divisions, balusters, duct slats) instead of listing
  them by hand.
- **Coverage**: all ten non-1×1 footprints — the seven 2×1 (shop, fastfood,
  condo, hotel, medical, parking, recycling), the 3×1 restaurant (bar left,
  three tables right), and the two 3×2 landmarks: cinema is screen-upstairs /
  seats-downstairs with posters and an exit sign on the mid band; ballroom is
  a balcony upstairs and a hall downstairs with one chandelier per floor,
  mirrored columns, parquet and a grand piano. Night passes glow per room.
- **Lookup** (`textures.ts`): `roomTile`/`roomLit` check `ROOM_ART[key]`
  first and bake `roomSpanCanvas`/`roomSpanLitCanvas` (chrome + one draw);
  anything without an entry keeps the M16 per-cell repeat, so 1×1 rooms and
  future footprints are unaffected. Cache keys and the colour-blind rebuild
  are unchanged.
- Verified headlessly: zoom-3 shots of all ten footprints + night passes for
  the landmarks (`/tmp/opencode/skyrise-rooms/wide-sheet.png`), tsc clean,
  suite 200/200, all README screenshots retaken.

## M18 notes (room catalog expansion, 2026-12-14)

Four new room kinds, all mapped onto the existing seven `DemandKind`s — no
demand-model changes, no save-version bump (rooms are pure data).

- **The rooms** (`src/sim/defs.ts`): Café 1×1 food 1★ ($1,200, cap 70, ticket
  1.5) — the cheap early food slot; Arcade 2×1 recreation 2★ ($3,400, cap 130)
  — mid-tier between shops and Cinema; Fitness Club 2×1 recreation 3★ ($5,200,
  cap 170, ticket 3.4) — best cap-per-cell recreation, space is the trade-off;
  Department Store 3×1 shopping 4★ ($8,200, cap 320) — biggest cap in the game,
  rides the same escalator footfall boost as Shop/Fast Food.
- **Roster append rule**: new defs go at the END of `FACILITIES`, never
  inserted mid-array — blueprint codes map one base-36 char per roster index
  (`blueprint.ts`), so inserting would silently remap every existing SB1 code.
  The HUD palette groups by category, so display order is unaffected.
- **Art**: Café is a 1×1 `ART` tile (menu board, pendant lamps, pastry case,
  espresso bar); Arcade, Fitness Club and Department Store get bespoke
  `ROOM_ART` span compositions (cabinet run + neon sign + prize counter;
  mirror wall + treadmills + rack + cooler, rubber-mat floor override; clothing
  racks + gondolas + till + sale banner). Palette gains cafe/arcade/gym/
  deptstore hues. Night passes: neon and screen glow, cool strip lights,
  banner/strip glow.
- **Wiring**: Coffee Machine extra now fits Cafés; Customer Restroom fits the
  Department Store. Complaint hints for food/shopping/recreation mention the
  new rooms. `tests/catalog.test.ts` locks the invariants: palette colour per
  facility, art matching each footprint, unique glyphs, roster ≤ 36 blueprint
  chars, plus build/star-gate/demand-supply checks for the four new rooms.
- Verified: tsc clean, suite 206/206; zoom-3 day+night shots of all four on two
  floors (`/tmp/opencode/skyrise-rooms/m18-sheet.png`); README `hero.png` and
  `mobile-layout.png` retaken (they show the build palette, which now lists the
  new rooms).

## M19 notes (eval overlay, 2026-12-14)

Per-room tenant-satisfaction diagnostic, the sibling of the M2 wait heatmap.
Pure derivation only: no sim change, no save bump — `src/sim/eval.ts` reads
GameState and nothing writes it.

- **Score**: `roomEval(state, room, report?)` → 0..100 plus a labelled parts
  breakdown. Same ingredients as the tower-wide `leaseSatOf`, but with
  floor-local inputs where a room can own them: service coverage on the room's
  own floor (`coverageByFloor`), elevator wait on that floor (`waitByFloor`,
  falling back to the tower EWMA), amenities on the same floor, extras
  installed on any cell of the span, and the view from its height. Tower-wide
  inputs stay tower-wide: needs met, stress, market, and rent tier vs market
  for condos/offices. Base 52, clamped 0..100; zero-valued parts are dropped so
  the breakdown only lists what actually moves the score.
- **Render**: `evalRGB` red→amber→green beside `heatRGB` in renderer.ts; a
  per-room tint span (alpha 0.42) plus a solid cap line so adjacent rooms stay
  readable, drawn in the existing overlay layer above the night tint. The
  demand report is computed once per frame and shared across floors.
- **UI**: "Eval" toolbar button (V key) beside Heat; the two legends stack in
  the bottom-left when both overlays are on. The room inspector gains a live
  "Satisfaction n/100" line, refreshed in place — the card DOM still only
  rebuilds on structural change.
- **Known quirk**: `coverageByFloor` omits floors without people and the
  overlay credits them full coverage, so a floor nobody lives on reads green.
  Fine for a diagnostic; revisit if it ever misleads.
- Verified: tsc clean, suite 215/215 (9 new eval tests: range, determinism,
  purity, parts rounding, floor-local amenity/view/extras effects, rent-market
  terms); shots in `/tmp/opencode/skyrise-rooms/m19/` (tower tint, heat+eval
  stacked legends, zoom, inspector card).

## M21 notes (CAD view, 2026-12-14)

A third view mode behind the "CAD" toolbar button / C key:

- **Blueprint look**: cyanotype paper + neutral line palette (`CAD` in
  `palette.ts` — paper/grid/line/dim/accent/text). Line art only, so the
  colour-blind palette stays irrelevant here.
- **Everything derives from state**, no new sim data: tower envelope and floor
  boundary lines, a faint one-cell drafting grid over the visible range, room
  spans outlined as continuous rectangles (the 2D span reading) with
  `FacilityDef.glyph` centred, shafts outlined with live car blocks from
  `Car.pos`, floor numbers on the left margin, a dimension line with 5-cell
  ticks and a "20 CELLS" note, and a screen-space title block (day, clock,
  scale note).
- **Shared transform**: the CAD container uses the same world maths as the 2D
  scene (screen = (world − scrollY) × zoom), so pan and zoom behave identically
  and the geometry needs no separate projection (unlike the iso experiment).
- **View-only**: pointerdown in CAD only pans — no build, demolish, elevator
  drag or selection. Asserted headlessly (rooms/cash unchanged, no selection).
  Heat/Eval legends are suppressed while CAD is on.
- Verified: tsc clean, suite 215/215 (render code stays untested by design);
  shots in `/tmp/opencode/skyrise-rooms/m21/` (tower, zoom, view-only check,
  back-to-2D).

## M22 notes (photo mode, 2026-12-14)

Captures of the live Pixi canvas, all local — nothing leaves the machine:

- **Photo** (Photo button / P key): `canvas.toBlob` → PNG download named
  `skyrise-day<N>-<HHMM>.png` (game clock). Captures whatever view is on —
  2D, CAD, any zoom/pan. The canvas DOM HUD is not included, only the stage.
- **Clip** (Clip button / L key): `canvas.captureStream(30)` + MediaRecorder
  (vp9 → vp8 → plain webm fallback) → webm download
  `skyrise-day<N>-clip.webm` when stopped. Button flips to "Stop" + active
  while recording; unsupported browsers get a toast, not a crash.
- `src/render/capture.ts` holds `downloadBlob` + `ClipRecorder`; the stage
  gained `preserveDrawingBuffer: true` (snapshots/clips always see the last
  drawn frame) and a `canvasEl()` accessor.
- Verified headlessly (playwright download events): PNG 2400×1608 valid,
  webm valid EBML ~99 KB from a 2.5 s recording, CAD-view PNG captured,
  button state resets on stop; tsc clean, suite 215/215. Shots/downloads in
  `/tmp/opencode/skyrise-rooms/m22/`.

## M23 notes (demo mode, 2026-12-14)

`#demo` in the URL runs a scripted "attract tour" for watching the game play
itself (built so an agent could demo it in a display-only browser panel):

- **Script** (`src/demo.ts`): loads the embedded "First High-Rise" blueprint
  (lobby/cafe/fast food/shop/medical/cleaning/parking ground floor, office/
  condo mix, one two-car shaft), then a timed caption tour: lobby note → 4×
  speed → eval overlay → wait heatmap → CAD view → photo-mode mention →
  "your turn". Captions are a fixed `.demo-caption` box, bottom-centre.
- **Hooks only**: the demo drives `loadDemoTower / setSpeed / setViews /
  setCamera` callbacks from main.ts — the sim stays pure and no game rule runs
  in the demo module. Autosave and beforeunload-save are skipped while the
  demo owns the state, so the player's save is never overwritten.
- **Takeover**: any pointerdown/keydown (capture phase) ends the tour and is
  swallowed, so the first click doesn't also build a room or pause the game;
  the caption fades ~2.5 s later.
- **Guard test**: `tests/demo.test.ts` parses + applies the embedded code, so
  a facility-roster change fails the suite instead of silently breaking the
  tour (the first draft caught exactly that: CHARS uses digits for indices
  0–9, so "L" is the elevator char, not the lobby's).
- Verified headlessly: captions + view steps fire on schedule, takeover click
  leaves cash/rooms untouched, caption removes itself. tsc clean, 216/216.

## M24 notes (speed slider, 2026-12-14)

User picked the slider option from the earlier speed-control question. The sim
engine already takes a continuous multiplier (`accum += dt * speed`), so this
was pure UI:

- Status-bar speed buttons (0/1/2/4x) replaced by a range slider, 0–8 in 0.5
  steps, with a tabular-nums label ("1x", "2.5x", "Paused" at 0).
- `Hud.setSpeed(s)` moves the slider without bouncing `onSpeed` back out, so
  main.ts (`syncSpeedUI`), the Space toggle and the demo tour's `setSpeed`
  hook all stay in sync with one code path.
- Space still toggles pause; resuming returns to 1x (unchanged behaviour).
- Verified headlessly: default 1x, setting 2.5 updates label + slider, Space
  pauses (slider 0, "Paused") and resumes. tsc clean, 216/216.
- README screenshot top bars still show the old buttons; retake with the next
  docs pass.

## To-do

- [ ] README screenshot retake: top bar changed in M24 (speed slider) — fold
      into the next docs milestone rather than a solo retake.
- [ ] No other queued milestones; iso interaction pass only if iso is revived.
- [ ] Re-verify balance if any sim constant above changes (run balance test).
- [ ] Status bar wraps to 2 rows at narrow widths (cosmetic, 1280px tested ok
      except Save/New land on row 2 — acceptable for now).
- [ ] Daily leaderboard is honor-system only (share codes, no backend). Fine
      for now; a real ladder needs a server, which the project rules exclude.