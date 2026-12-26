import { beforeAll, describe, expect, it } from "vitest";
import { loadEngineForTests } from "../../engine/testing/load-node";
import type { CellView, EngineModule } from "../../engine/types";
import { createStore, type Store } from "../store";
import {
  type FrameScheduler,
  INITIAL_LIVE_STATE,
  type LiveState,
  MAX_FRAME_GAP_MS,
  PlaygroundController,
  ZOOM_STEP,
} from "./controller";
import { lineCells } from "./line";
import { DEFAULT_SETTINGS, type PlaygroundSettings } from "./settings";

let module: EngineModule;
beforeAll(async () => {
  module = await loadEngineForTests();
});

/** A clock driven by the test: `frame(ms)` advances time and runs the pending frame. */
class ManualScheduler implements FrameScheduler {
  time = 0;
  #pending: ((time: number) => void) | undefined;
  #id = 0;
  requestFrame(callback: (time: number) => void): number {
    this.#pending = callback;
    return ++this.#id;
  }
  cancelFrame(): void {
    this.#pending = undefined;
  }
  now(): number {
    return this.time;
  }
  get pending(): boolean {
    return this.#pending !== undefined;
  }
  frame(ms = 1000 / 60): void {
    this.time += ms;
    const callback = this.#pending;
    this.#pending = undefined;
    callback?.(this.time);
  }
  frames(count: number, ms?: number): void {
    for (let i = 0; i < count; i++) this.frame(ms);
  }
}

/** Records draws; zoom is a plain number (the real geometry is tested in render.test.ts). */
class FakeRenderer {
  draws = 0;
  last: CellView | undefined;
  zoom = 1;
  zoomCalls: [number, number | undefined, number | undefined][] = [];
  pans: [number, number][] = [];
  draw(view: CellView): void {
    this.draws++;
    this.last = view;
  }
  zoomBy(factor: number, clientX?: number, clientY?: number): void {
    this.zoomCalls.push([factor, clientX, clientY]);
    this.zoom = Math.max(1, this.zoom * factor);
  }
  panBy(dx: number, dy: number): void {
    this.pans.push([dx, dy]);
  }
  fitView(): void {
    this.zoom = 1;
  }
}

interface Setup {
  controller: PlaygroundController;
  scheduler: ManualScheduler;
  renderer: FakeRenderer;
  settings: Store<PlaygroundSettings>;
  live: Store<LiveState>;
}

/** A controller on an empty grid (density 0), so tests place exactly the cells they need. */
function setup(overrides: Partial<PlaygroundSettings> = {}): Setup {
  const scheduler = new ManualScheduler();
  const renderer = new FakeRenderer();
  const settings = createStore({ ...DEFAULT_SETTINGS, density: 0, ...overrides });
  const live = createStore({ ...INITIAL_LIVE_STATE });
  const controller = new PlaygroundController({
    module,
    renderer,
    settings,
    live,
    scheduler,
    randomSeed: () => 7,
  });
  scheduler.frame(); // the initial draw
  return { controller, scheduler, renderer, settings, live };
}

/** A blinker in the middle of the grid, drawn with a one-cell stroke per cell. */
function addBlinker({ controller }: Setup, x: number, y: number): void {
  for (const dx of [-1, 0, 1]) {
    controller.beginStroke(x + dx, y);
    controller.endStroke();
  }
}

describe("starting up", () => {
  it("creates the engine from the settings and draws once", () => {
    const { renderer, live, scheduler } = setup({ width: 40, height: 30 });
    expect(renderer.draws).toBe(1);
    expect([renderer.last?.width, renderer.last?.height]).toEqual([40, 30]);
    expect(live.get()).toEqual({ ...INITIAL_LIVE_STATE, population: 0 });
    expect(scheduler.pending).toBe(false); // paused: no loop running
  });

  it("fills the first grid with a random soup at the saved density", () => {
    const { live } = setup({ density: 0.5, width: 50, height: 50 });
    expect(live.get().population).toBeGreaterThan(1000);
    expect(live.get().population).toBeLessThan(1500);
  });

  it("falls back to the default rule if the saved one is invalid, and canonicalizes valid ones", () => {
    expect(setup({ rule: "B9/S" }).settings.get().rule).toBe("B3/S23");
    expect(setup({ rule: "36/23" }).settings.get().rule).toBe("B23/S36");
  });
});

describe("the run loop", () => {
  it("runs the chosen number of steps per second", () => {
    const { controller, scheduler, live } = setup({ speed: 10 });
    controller.play();
    // 61 gaps of 1/60 s: just over a second, since sixty sums of 1/60 can land just under 1.
    scheduler.frames(62);
    expect(live.get().stepsPerSecond).toBeGreaterThan(9.5);
    expect(live.get().stepsPerSecond).toBeLessThan(10.5);
    // While running, counters are published every 100 ms; pausing publishes the exact ones.
    controller.pause();
    scheduler.frame();
    expect(live.get().generation).toBe(10);
  });

  it("catches up on at most a quarter second after a long gap", () => {
    const { controller, scheduler, live } = setup({ speed: 60 });
    controller.play();
    scheduler.frame();
    scheduler.frame(10_000); // the tab was in the background for 10 s
    expect(live.get().generation).toBe((60 * MAX_FRAME_GAP_MS) / 1000);
  });

  it("at Max speed, doubles the batch while stepping is fast", () => {
    const { controller, scheduler, live } = setup({ speed: "max" });
    controller.play();
    scheduler.frames(4); // the fake clock says each batch took no time: 1 + 2 + 4 + 8
    scheduler.frame(STATS_DELAY);
    expect(live.get().generation).toBe(1 + 2 + 4 + 8 + 16);
  });

  it("stops scheduling frames when paused, and step() pauses first", () => {
    const { controller, scheduler, live } = setup();
    controller.play();
    scheduler.frames(3);
    expect(scheduler.pending).toBe(true);
    controller.step();
    expect(live.get().running).toBe(false);
    scheduler.frame();
    expect(scheduler.pending).toBe(false);
  });

  it("draws only when something changed", () => {
    const { controller, scheduler, renderer } = setup({ speed: 1 });
    const before = renderer.draws;
    controller.play();
    scheduler.frames(30); // half a second at 1 step/s: no step yet, nothing to redraw
    expect(renderer.draws).toBe(before);
    scheduler.frames(32); // just over a second in total: the first step
    expect(renderer.draws).toBe(before + 1);
  });
});

const STATS_DELAY = 200; // longer than STATS_INTERVAL_MS

describe("editing", () => {
  it("paints a stroke with the state opposite to the first cell, without gaps", () => {
    const { controller, scheduler, live } = setup({ width: 10, height: 10 });
    expect(controller.beginStroke(1, 1)).toBe(true);
    controller.continueStroke(7, 4); // a fast jump: the cells in between are filled in
    controller.endStroke();
    scheduler.frame();
    expect(live.get().population).toBe(lineCells({ x: 1, y: 1 }, { x: 7, y: 4 }).length);

    // Starting on a live cell erases along the stroke.
    controller.beginStroke(1, 1);
    controller.continueStroke(7, 4);
    controller.endStroke();
    scheduler.frame();
    expect(live.get().population).toBe(0);
  });

  it("is ignored while running, and outside the grid", () => {
    const { controller, scheduler, live } = setup({ width: 10, height: 10 });
    controller.play();
    expect(controller.beginStroke(1, 1)).toBe(false);
    controller.pause();
    expect(controller.beginStroke(10, 0)).toBe(false);
    scheduler.frame();
    expect(live.get().population).toBe(0);
  });

  it("randomizes with the density setting and clears, resetting the generation", () => {
    const { controller, scheduler, live } = setup({ width: 20, height: 20 });
    controller.setDensity(1);
    controller.randomize();
    controller.step();
    scheduler.frame();
    expect(live.get().generation).toBe(1);
    controller.randomize();
    scheduler.frame();
    expect(live.get()).toMatchObject({ population: 400, generation: 0 });
    controller.clear();
    scheduler.frame();
    expect(live.get()).toMatchObject({ population: 0, generation: 0 });
  });
});

describe("settings", () => {
  it("apply rules only when valid, saving the canonical form", () => {
    const s = setup();
    expect(s.controller.setRule("B3/S2x")).toMatchObject({ ok: false });
    expect(s.settings.get().rule).toBe("B3/S23");
    expect(s.controller.checkRule("b36/s23")).toEqual({ ok: true, rule: "B36/S23" });
    expect(s.settings.get().rule).toBe("B3/S23"); // checking applies nothing
    expect(s.controller.setRule("b36/s23")).toEqual({ ok: true });
    expect(s.settings.get().rule).toBe("B36/S23");
  });

  it("resize keeps the pattern centered and is saved", () => {
    const s = setup({ width: 9, height: 9 });
    addBlinker(s, 4, 4);
    s.controller.resize(15, 11);
    expect(s.settings.get()).toMatchObject({ width: 15, height: 11 });
    s.scheduler.frame();
    const view = s.renderer.last;
    if (!view) throw new Error("nothing drawn");
    expect([view.width, view.height]).toEqual([15, 11]);
    // Centered: (4, 4) moves by ((15 - 9) / 2, (11 - 9) / 2) = (3, 1).
    for (const x of [6, 7, 8]) expect(view.data[view.offset + 5 * view.stride + x]).toBe(1);
    expect(() => s.controller.resize(0, 5)).toThrow(RangeError);
    expect(() => s.controller.resize(5, 4096)).toThrow(RangeError);
  });

  it("boundary and speed are saved", () => {
    const { controller, settings } = setup();
    controller.setBoundary("dead");
    controller.setSpeed("max");
    expect(settings.get()).toMatchObject({ boundary: "dead", speed: "max" });
  });
});

describe("zoom and pan", () => {
  it("zoom in and out by a fixed step around the center, and publish the zoom after drawing", () => {
    const { controller, scheduler, renderer, live } = setup();
    controller.zoomIn();
    expect(renderer.zoomCalls).toEqual([[ZOOM_STEP, undefined, undefined]]);
    expect(live.get().zoom).toBe(1); // not drawn yet
    const before = renderer.draws;
    scheduler.frame();
    expect(renderer.draws).toBe(before + 1);
    expect(live.get().zoom).toBe(ZOOM_STEP);
    controller.zoomOut();
    scheduler.frame();
    expect(live.get().zoom).toBe(1);
  });

  it("zoom around a pointer, ignoring nonsense factors", () => {
    const { controller, renderer } = setup();
    controller.zoomBy(1.5, 100, 200);
    controller.zoomBy(0);
    controller.zoomBy(Number.NaN);
    controller.zoomBy(Number.POSITIVE_INFINITY);
    expect(renderer.zoomCalls).toEqual([[1.5, 100, 200]]);
  });

  it("pan and fit redraw, also while running, without touching the cells", () => {
    const s = setup({ speed: 1 });
    addBlinker(s, 5, 5);
    s.controller.play();
    s.controller.zoomIn();
    s.controller.panBy(10, -4);
    s.controller.panBy(Number.NaN, 0);
    expect(s.renderer.pans).toEqual([[10, -4]]);
    const before = s.renderer.draws;
    s.scheduler.frame();
    expect(s.renderer.draws).toBe(before + 1);
    expect(s.live.get().generation).toBe(0);
    s.controller.fitView();
    s.scheduler.frame();
    expect(s.live.get().zoom).toBe(1);
  });
});

describe("dispose", () => {
  it("stops the loop", () => {
    const { controller, scheduler } = setup();
    controller.play();
    controller.dispose();
    expect(scheduler.pending).toBe(false);
  });
});

describe("lineCells", () => {
  it("includes both ends and leaves no gaps", () => {
    expect(lineCells({ x: 0, y: 0 }, { x: 3, y: 1 })).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 1 },
      { x: 3, y: 1 },
    ]);
    expect(lineCells({ x: 2, y: 2 }, { x: 2, y: 2 })).toEqual([{ x: 2, y: 2 }]);
    const steep = lineCells({ x: 5, y: 9 }, { x: 3, y: 0 });
    expect(steep).toHaveLength(10);
    for (let i = 1; i < steep.length; i++) {
      const [a, b] = [steep[i - 1], steep[i]];
      expect(Math.abs((a?.x ?? 0) - (b?.x ?? 0))).toBeLessThanOrEqual(1);
      expect(Math.abs((a?.y ?? 0) - (b?.y ?? 0))).toBeLessThanOrEqual(1);
    }
  });
});
