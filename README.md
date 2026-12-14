# Skyrise

A tower-management game for the web, in the spirit of the classic
high-rise simulators: build floors, place rooms, run the elevators, keep
tenants happy, earn stars, survive the seasons — and crown the skyline with
the Beacon.

Everything runs client-side. No accounts, no backend, no tracking: your tower
lives in your browser's `localStorage`.

![Skyrise — a lived-in mid-game tower](docs/screenshots/hero.png)

## The loop

1. **Build** rooms on a 20-column grid, from single-cell offices up to
   two-story cinemas and the Sky Ballroom, and the 5★ Beacon landmark.
2. **Plumb the tower** with standard and express elevator shafts, buy cars,
   customise stops — dispatch is a deterministic, traffic-aware scheduler.
3. **Serve the tenants.** Residents, workers and visitors generate requests;
   waits, unmet needs and missing services (cleaning, security, parking,
   medical…) raise stress. Keep it low and stars climb.
4. **React to the world.** Four seasons with festivals, economic booms and
   busts, strikes, bomb scares and VIP inspections — all on fixed cooldowns.
5. **Progress.** Star-gated facilities, goal checklist, four hand-built
   scenarios, a seeded daily challenge, eight achievements, and a sandbox mode
   with everything unlocked and no events.

## Features

### Rooms take space

Not every facility fits in one cell. Offices stay 1×1, condos, shops, fast
food joints and hotels take 2×1, restaurants stretch 3 wide, and the big
anchors — the Cinema and the Sky Ballroom, the game's highest ticket — eat a
3×2 block across two floors. Bigger rooms carry bigger caps and costs, the
placement ghost shows the full footprint before you commit, and demolition
clears the whole room at once.

### Elevators are the game

Click any shaft to inspect it: car count, live traffic, per-floor stop
customisation, and removal with a 30% refund. From M10 each shaft also takes
speed and car-size upgrades, controller tiers (relay → group → smart) that gate
six dispatch modes — standard, morning/evening rush, lunch spread, zoned
bands and destination — schedulable per part of the day, with standby floors
for idle cars. Cars break down now and then; riders get dumped on the floor
and you can rush-repair for cash. The wait-time heatmap (`H`) shows where the
tower is choking.

![Elevator inspector](docs/screenshots/elevator-inspector.png)

### Services with reach, and room extras

Security Offices and Cleaning Closets don't blanket the tower — they relieve
the floors within a radius (±6 and ±4), so where you place them matters and
tall towers need several. Medical and parking still cover everything. Select
any room (tap it with the select tool) to open its card: service rooms show
their coverage band on the tower, and fit-for-purpose extras — plants, quiet
walls, a gym corner, a pianist in the lobby — can be bought per room for a
one-off fee. A new Maintenance Hub calms elevator breakdowns on nearby floors.

![Room inspector with extras](docs/screenshots/room-extras.png)

![Service coverage band](docs/screenshots/service-coverage.png)

### Money, markets and leases

Rent is a decision, not a constant: set Low / Standard / Premium rent for
condos and offices — premium pays more but pulls move-ins slowly and chafes
in a weak market. The market itself turns each 90-day quarter (Cooling →
Booming, seeded per run), moving rent income and move-in pace. Watch lease
satisfaction, borrow against tower value when you need capital (interest
accrues daily), and keep cash for the quarterly property tax.

![Finances panel: market, lease satisfaction, rent levels, loan and tax](docs/screenshots/finance.png)

### Life, letters and the weekly paper

The little people in the tower have names, homes, jobs and moods — tap one
with the select tool to meet them. Every week, letters arrive: tenants write
about what actually matters (waits, amenities, your rent levels), and
*The Weekly Skyrise* rounds the week up with a headline, the market and the
letters. Read it from the sidebar or the Paper button.

![The Weekly Skyrise: headline, market note and tenant letters](docs/screenshots/paper.png)

### Scenarios and the daily challenge

Four rescue scenarios with fixed seeds and objective checklists, plus a daily
challenge everyone gets the same tower on. Results share as compact codes;
whole towers share as blueprint codes (`SB1.…`) with a local gallery of saved
designs.

![New game dialog: difficulties, scenarios, daily challenge, sandbox, blueprint gallery](docs/screenshots/new-dialog.png)

![Blueprint gallery and paste-a-code loader](docs/screenshots/blueprints.png)

### Seasons and events

30-day seasons change energy draw and footfall, with a festival mid-season.
Booms, busts, strikes and VIP visits land on cooldowns so the tower always has
something to react to.

![Winter in the tower](docs/screenshots/seasons.png)

### Weather and incidents

Every day rolls its weather from the seed — clear, cloudy, rain, storm,
heatwave or snow — and because it's a hash and not the RNG stream, the
forecast is honest: the status bar shows today with tomorrow in its tooltip,
and the weekly paper prints a three-day outlook. Weather bends footfall
(storms keep the tower empty), pushes the energy load (heatwaves and cold
snaps run the HVAC) and presses on tenant mood; rain, snow and storm flashes
play over the stage. Small crises ride the same daily roll — pipe bursts,
power flickers, elevator trouble — listed in the sidebar with a "fix now"
price if you'd rather pay than wait it out.

![Storm over the tower](docs/screenshots/weather.png)

### A tower with a day cycle

The whole tower is drawn in code: every tile, car, tenant sprite, skyline
building and cloud is a pixel texture generated procedurally at boot — there
is not a single image file in the bundle. The in-game clock drives the
atmosphere: dusk tints the sky, windows light up floor by floor, stars fade
in, and the parallax skyline sinks with the horizon. Zooming scales the
sprites nearest-neighbour, so pixels stay pixels at any zoom.

### Reading the tower: eval, CAD and photo modes

Three overlays and views sit on top of the same state. The eval overlay (`V`)
tints every room by tenant satisfaction, with a legend and floor markers, so
you can see at a glance which floors are content and which are quietly fuming.
The CAD view (`C`) redraws the whole tower as a blueprint: line-art floor
spans with facility letters, elevator shafts with live car positions, a
dimension line and a title block — pan and zoom work exactly as in the 2D
scene, and nothing can be built or demolished while it's on. And photo mode
captures the stage itself: `P` downloads a PNG snapshot of whatever view is
on, and the Clip button (`L`) records the running game to a webm clip.

![Eval overlay: rooms tinted by tenant satisfaction](docs/screenshots/eval-overlay.png)

![CAD view: the tower as a blueprint elevation](docs/screenshots/cad.png)

![Photo mode: a snapshot of the current view, toast and all](docs/screenshots/photo.png)

### Visible tenants

Up to 40 tenant sprites walk the floors, queue at shafts and ride the cars — a
pure visualisation layer on its own RNG stream that never feeds back into the
simulation.

![Tenant agents on a sandbox run](docs/screenshots/agents.png)

### Touch, zoom and accessibility

Pointer-event input: drag to pan, pinch or `Ctrl`+wheel to zoom, tap to
inspect. A colour-blind-safe palette (**CB**) and a reduced-motion mode
(**RM**) ship as toolbar toggles, and the layout stacks for narrow screens.

![Narrow-screen layout](docs/screenshots/mobile-layout.png)

## Stack

| Layer | Choice | Why |
| --- | --- | --- |
| Language | TypeScript ~5.6, `strict` | The sim is pure data + functions; types keep `GameState` honest |
| Runtime deps | PixiJS 8 (WebGL) | The one dependency: GPU sprite batching for the tower, cars and skyline |
| Rendering | PixiJS stage + procedurally generated pixel-art textures | Full control over the tower grid, cars and overlays, with no image assets |
| Build / dev | Vite 6 | Fast dev server, one-command production build |
| Tests | Vitest 2 | 216 unit/integration tests over the sim, saves, blueprints and balance |
| Persistence | `localStorage` | Saves, blueprint gallery, settings; versioned with sane defaults |
| Headless QA | playwright-core + Chromium | Screenshot and interaction checks outside the browser |

### Determinism by construction

The simulation is a pure function of *(initial state, seed)*. `src/sim/` never
calls `Math.random()` — all randomness flows through a small seeded RNG
(`rngS`), and `GameState` is plain JSON-serialisable data. That makes runs
replayable, daily challenges identical for everyone, blueprint codes verifiable
by checksum, and the test suite deterministic. Visual layers (tenant agents)
run on their own decorrelated seed and are never read by the sim.

## Running it

Requires Node.js 20+.

```bash
npm install --include=dev   # note: plain install skips devDeps under NODE_ENV=production
npm run dev                 # vite dev server
npm run build               # production bundle in dist/
npm run test                # vitest, 216 tests
```

The production build is a static bundle — `dist/` can be served by any static
file server (or opened from any origin that allows `localStorage`).

## Local hosting & development machine

During development the game was served locally by the Vite dev server:

```bash
npx vite --port 5199 --strictPort   # http://localhost:5199
```

The machine hosting that stack:

| | |
| --- | --- |
| Host | `z2-ai` (Linux workstation) |
| OS | Debian GNU/Linux 13 (trixie), kernel 7.0.0-48-generic, x86_64 |
| CPU | Intel Core i9-14900K — 32 threads |
| Memory | 123 GiB RAM |
| Node.js | v26.14.0 |
| Vite | 6.4.6 |

The app itself needs no server-side anything: the same `dist/` runs unchanged
on any static host.

## Controls

| Input | Action |
| --- | --- |
| Click cell | Build the selected facility |
| Drag up a column | Raise a standard / express shaft |
| `Sel` + tap shaft | Inspect elevator |
| Drag (Sel) / wheel | Pan; pinch or `Ctrl`+wheel to zoom |
| `Space` | Pause / resume |
| Speed slider | Continuous game speed, 0–8× |
| `H` | Wait-time heatmap |
| `V` | Eval overlay (rooms tinted by satisfaction) |
| `C` | CAD blueprint view |
| `P` | Save a PNG snapshot of the view |
| `L` | Start / stop a clip recording |
| URL `#demo` | Scripted demo tour — any click or key takes over |
| `Z` / `Ctrl+Z` | Undo last construction action |
| `Esc` | Close dialogs / deselect |

## Project layout

```
src/
  sim/      pure simulation: game loop, economy, elevators, tenants,
            seasons, events, scenarios, blueprints, undo, agents, achievements
  render/   Pixi stage, procedural textures, camera, palette (incl. CB variant)
  ui/       HUD, dialogs, stats panel
  main.ts   input, game loop, save hooks
tests/      vitest suites, incl. balance regression tests
docs/       screenshots
NOTES.md    design notes and decisions per milestone
```

Built as a personal project; all facility names, art and code are original.