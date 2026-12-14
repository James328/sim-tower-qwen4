// M23 demo mode: a scripted "attract tour" behind the #demo URL flag. It is
// purely a showman — it drives only the UI hooks main.ts exposes (blueprint
// load, speed, view toggles, camera) so the sim stays a pure function and no
// game rule ever runs here. Any click or keypress hands control back to the
// player; the caption fades out shortly after.

export interface DemoHooks {
  loadDemoTower(): void; // fresh state with the demo blueprint applied
  setSpeed(s: number): void;
  setViews(v: { heatmap: boolean; evalOverlay: boolean; cad: boolean }): void;
  setCamera(zoom: number, scrollY: number): void;
}

// "First High-Rise": lobby + cafe/fast food/shop/medical/cleaning/parking on
// the ground, an office/condo mix above, one two-car standard shaft. The code
// is encoded from the live facility roster, so a roster change trips the
// checksum/parse test rather than silently breaking the demo.
export const DEMO_BLUEPRINT_CODE =
  "SB1.eyJ2IjoxLCJuYW1lIjoiRmlyc3QgSGlnaC1SaXNlIiwic3RhcnMiOjMsImNhc2giOjMwMDAwLCJmbG9vcnMiOltbMCwiOC5PLjMuMi4uLi4uQS5ELkIuLi4iXSxbMSwiMDAuMTEuMDAuMTEuMDAuMTEuLi4iXSxbMiwiMTEuMDAuMTEuMDAuMTEuMDAuLi4iXSxbMywiMDAuMTEuMDAuMU8uUC4wMC4uLi4iXSxbNCwiMDAuMTEuMDAuMTEuMDAuMTEuLi4iXSxbNSwiMDAuMTEuMDAuMTEuLi4uLkguLi4iXV0sInVuaXRzIjpbWzE4LDAsNSwic3RhbmRhcmQiLDJdXX0.cuhx";

interface Step {
  at: number; // ms from demo start
  caption?: string;
  act?: (h: DemoHooks) => void;
}

const SCRIPT: Step[] = [
  {
    at: 0,
    caption: "SKYRISE — demo tour. Sit back; any click or key takes over.",
    act: (h) => {
      h.loadDemoTower();
      h.setCamera(1.15, -330);
    },
  },
  {
    at: 3000,
    caption:
      "First High-Rise: a lobby on the ground floor — nobody moves in without one.",
  },
  {
    at: 6500,
    caption: "Running at 4× — tenants arrive and the elevator cars dispatch.",
    act: (h) => h.setSpeed(4),
  },
  {
    at: 13000,
    caption: "Eval overlay (V): every room tinted by tenant satisfaction.",
    act: (h) => h.setViews({ heatmap: false, evalOverlay: true, cad: false }),
  },
  {
    at: 19500,
    caption: "Wait-time heatmap (H): where the tower chokes — waits pile up.",
    act: (h) => h.setViews({ heatmap: true, evalOverlay: false, cad: false }),
  },
  {
    at: 26000,
    caption: "CAD view (C): the whole tower as a blueprint elevation.",
    act: (h) => h.setViews({ heatmap: false, evalOverlay: false, cad: true }),
  },
  {
    at: 32500,
    caption: "Photo mode (P) snapshots any view — that's the whole tour.",
    act: (h) => h.setViews({ heatmap: false, evalOverlay: false, cad: false }),
  },
  {
    at: 38000,
    caption: "Your tower awaits — click or press a key to take over.",
  },
];

export interface DemoHandle {
  stop(): void;
}

export function startDemo(hooks: DemoHooks, onEnd?: () => void): DemoHandle {
  const cap = document.createElement("div");
  cap.className = "demo-caption";
  cap.hidden = true;
  document.body.appendChild(cap);

  let elapsed = 0;
  let last = performance.now();
  let idx = 0;
  let stopped = false;

  const finish = (): void => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    window.removeEventListener("pointerdown", takeOver, true);
    window.removeEventListener("keydown", takeOver, true);
    onEnd?.();
    setTimeout(() => {
      cap.style.opacity = "0";
    }, 2500);
    setTimeout(() => cap.remove(), 3200);
  };

  const takeOver = (e: Event): void => {
    // The takeover input is for taking over, not for playing: swallow it
    // (capture phase, before the canvas and HUD handlers) so the first click
    // or keypress doesn't also build a room or toggle a pause.
    e.stopPropagation();
    finish();
  };

  const timer = setInterval(() => {
    const now = performance.now();
    elapsed += now - last;
    last = now;
    while (idx < SCRIPT.length && elapsed >= SCRIPT[idx]!.at) {
      const step = SCRIPT[idx]!;
      if (step.caption) {
        cap.textContent = step.caption;
        cap.hidden = false;
      }
      step.act?.(hooks);
      idx++;
    }
    if (idx >= SCRIPT.length) clearInterval(timer);
  }, 100);

  window.addEventListener("pointerdown", takeOver, true);
  window.addEventListener("keydown", takeOver, true);
  return { stop: finish };
}
