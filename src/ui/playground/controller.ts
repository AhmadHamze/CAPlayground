// The playground controller: owns the engine, runs the animation loop, applies settings and
// edits, and publishes what the UI shows. Plain TypeScript, no React, so it is tested in Node
// with the real WASM engine, a fake renderer and a hand-driven clock.

import type {
  BoundaryKind,
  CellView,
  Engine,
  EngineModule,
  RuleCheck,
  RuleResult,
} from "../../engine/types";
import type { Store } from "../store";
import { lineCells } from "./line";
import { DEFAULT_SETTINGS, isValidSide, type PlaygroundSettings, type Speed } from "./settings";

/** Anything that can draw cells and be zoomed and panned; the real one is `CanvasRenderer`.
 * View changes take effect on the next `draw`. */
export interface CellRenderer {
  draw(view: CellView): void;
  /** How much bigger cells are than when the whole grid fits (1 = fit). */
  readonly zoom: number;
  /** Zooms by `factor` around a pointer position, or around the center. */
  zoomBy(factor: number, clientX?: number, clientY?: number): void;
  /** Moves the grid by `(dx, dy)` CSS pixels. */
  panBy(dx: number, dy: number): void;
  /** Shows the whole grid. */
  fitView(): void;
}

/** Frame timing, so tests can drive the loop by hand. */
export interface FrameScheduler {
  requestFrame(callback: (time: number) => void): number;
  cancelFrame(id: number): void;
  /** Milliseconds, as `performance.now()`. */
  now(): number;
}

export const browserScheduler: FrameScheduler = {
  requestFrame: (callback) => requestAnimationFrame(callback),
  cancelFrame: (id) => cancelAnimationFrame(id),
  now: () => performance.now(),
};

/** What changes while the simulation runs: shown by the UI, never saved. */
export interface LiveState {
  running: boolean;
  generation: number;
  population: number;
  /** Measured over the last second while running; null when paused or not measured yet. */
  stepsPerSecond: number | null;
  /** How much bigger cells are drawn than when the whole grid fits (1 = fit). */
  zoom: number;
}

export const INITIAL_LIVE_STATE: LiveState = {
  running: false,
  generation: 0,
  population: 0,
  stepsPerSecond: null,
  zoom: 1,
};

/** Zoom factor of one zoom-in or zoom-out button press or key press. */
export const ZOOM_STEP = 2;

/** Longest frame gap the loop catches up on. After a long pause (a background tab, a
 * debugger) it continues from where it was instead of running hundreds of steps at once. */
export const MAX_FRAME_GAP_MS = 250;
/** At "Max" speed, the time per frame spent stepping; the rest is left for drawing and input. */
export const MAX_SPEED_BUDGET_MS = 10;
/** How often generation and population are published while running. */
export const STATS_INTERVAL_MS = 100;
const SPEED_WINDOW_MS = 1000;
const MAX_BATCH = 1 << 20;

export interface PlaygroundControllerOptions {
  module: EngineModule;
  renderer: CellRenderer;
  settings: Store<PlaygroundSettings>;
  live: Store<LiveState>;
  scheduler?: FrameScheduler;
  /** Seed for each Randomize; random by default. */
  randomSeed?: () => number;
}

function cryptoSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
}

export class PlaygroundController {
  readonly #module: EngineModule;
  readonly #engine: Engine;
  readonly #renderer: CellRenderer;
  readonly #settings: Store<PlaygroundSettings>;
  readonly #live: Store<LiveState>;
  readonly #scheduler: FrameScheduler;
  readonly #randomSeed: () => number;

  #frameId: number | undefined;
  #disposed = false;
  /** Cells changed since the last draw. */
  #dirty = true;
  #lastFrameTime: number | undefined;
  /** Fractional steps owed at a fixed speed (e.g. 0.5 per frame at 30 steps/s on 60 Hz). */
  #accumulator = 0;
  /** Steps per frame at "Max" speed, adapted to the machine. */
  #maxBatch = 1;
  #lastStatsTime = Number.NEGATIVE_INFINITY;
  #speedWindowStart: number | undefined;
  #speedWindowSteps = 0;
  /** The state being painted by the current drag, and the last cell it reached. */
  #stroke: { state: number; x: number; y: number } | undefined;

  constructor(options: PlaygroundControllerOptions) {
    this.#module = options.module;
    this.#renderer = options.renderer;
    this.#settings = options.settings;
    this.#live = options.live;
    this.#scheduler = options.scheduler ?? browserScheduler;
    this.#randomSeed = options.randomSeed ?? cryptoSeed;

    const settings = this.#settings.get();
    // A saved rule that no longer parses (e.g. edited by hand) falls back to the default.
    const check = this.#module.checkRule(settings.rule);
    const rule = check.ok ? check.rule : DEFAULT_SETTINGS.rule;
    this.#settings.set({ rule });
    this.#engine = this.#module.createEngine({
      width: settings.width,
      height: settings.height,
      boundary: settings.boundary,
      rule,
    });
    this.#engine.randomize(settings.density, this.#randomSeed());
    this.#live.set({ ...INITIAL_LIVE_STATE });
    this.#changed();
  }

  // ----- Playback -----

  play(): void {
    if (this.#live.get().running) return;
    this.#live.set({ running: true, stepsPerSecond: null });
    this.#lastFrameTime = undefined;
    this.#accumulator = 0;
    this.#speedWindowStart = undefined;
    this.#stroke = undefined;
    this.#requestFrame();
  }

  pause(): void {
    if (!this.#live.get().running) return;
    this.#live.set({ running: false, stepsPerSecond: null });
    this.#changed(); // publishes exact final stats
  }

  toggleRunning(): void {
    if (this.#live.get().running) this.pause();
    else this.play();
  }

  /** Advances one generation; pauses first if running. */
  step(): void {
    this.pause();
    this.#engine.step(1);
    this.#changed();
  }

  setSpeed(speed: Speed): void {
    this.#settings.set({ speed });
    this.#accumulator = 0;
    this.#maxBatch = 1;
    this.#speedWindowStart = undefined;
  }

  // ----- Settings that change the simulation -----

  /** Resizes, keeping the content centered. Throws a RangeError for invalid sizes. */
  resize(width: number, height: number): void {
    if (!isValidSide(width) || !isValidSide(height)) {
      throw new RangeError(`grid sides must be whole numbers from 1 to the maximum`);
    }
    this.#stroke = undefined;
    this.#engine.resize(width, height);
    this.#settings.set({ width, height });
    this.#changed();
  }

  setBoundary(boundary: BoundaryKind): void {
    this.#engine.setBoundary(boundary);
    this.#settings.set({ boundary });
  }

  /** Validates a rule without applying it. */
  checkRule(text: string): RuleCheck {
    return this.#module.checkRule(text);
  }

  /** Applies a rule; on error the current rule stays. */
  setRule(text: string): RuleResult {
    const result = this.#engine.setRule(text);
    if (result.ok) this.#settings.set({ rule: this.#engine.rule });
    return result;
  }

  setDensity(density: number): void {
    this.#settings.set({ density: Math.min(1, Math.max(0, density)) });
  }

  // ----- Whole-grid edits (allowed while running) -----

  randomize(): void {
    this.#engine.randomize(this.#settings.get().density, this.#randomSeed());
    this.#changed();
  }

  clear(): void {
    this.#engine.clear();
    this.#changed();
  }

  // ----- Painting with the pointer (only while paused) -----

  /** Starts a stroke at a cell: it flips that cell, and the rest of the drag paints the state
   * it flipped to (so starting on a dead cell draws, starting on a live one erases). Returns
   * false, doing nothing, while running. */
  beginStroke(x: number, y: number): boolean {
    if (this.#live.get().running || !this.#inGrid(x, y)) return false;
    const state = this.#engine.getCell(x, y) === 0 ? 1 : 0;
    this.#engine.setCell(x, y, state);
    this.#stroke = { state, x, y };
    this.#changed();
    return true;
  }

  /** Continues the stroke to a cell, painting every cell on the straight line in between. */
  continueStroke(x: number, y: number): void {
    const stroke = this.#stroke;
    if (!stroke || this.#live.get().running) return;
    for (const cell of lineCells(stroke, { x, y })) {
      if (this.#inGrid(cell.x, cell.y)) this.#engine.setCell(cell.x, cell.y, stroke.state);
    }
    this.#stroke = { state: stroke.state, x, y };
    this.#changed();
  }

  endStroke(): void {
    this.#stroke = undefined;
  }

  // ----- Zoom and pan (allowed while running) -----

  /** Zooms by `factor` (2 = cells twice as big) around a pointer position (`clientX` /
   * `clientY`), or around the center of the view. Zoom stays between "whole grid" and a
   * maximum cell size. */
  zoomBy(factor: number, clientX?: number, clientY?: number): void {
    if (!(factor > 0) || !Number.isFinite(factor)) return;
    this.#renderer.zoomBy(factor, clientX, clientY);
    this.requestDraw();
  }

  zoomIn(): void {
    this.zoomBy(ZOOM_STEP);
  }

  zoomOut(): void {
    this.zoomBy(1 / ZOOM_STEP);
  }

  /** Moves the view so the grid follows a drag of `(dx, dy)` CSS pixels. */
  panBy(dx: number, dy: number): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    this.#renderer.panBy(dx, dy);
    this.requestDraw();
  }

  /** Shows the whole grid. */
  fitView(): void {
    this.#renderer.fitView();
    this.requestDraw();
  }

  // ----- Drawing and lifetime -----

  /** Redraws on the next frame, e.g. after the canvas was resized or the colors changed. */
  requestDraw(): void {
    this.#dirty = true;
    this.#requestFrame();
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    if (this.#frameId !== undefined) this.#scheduler.cancelFrame(this.#frameId);
    this.#frameId = undefined;
    this.#engine.dispose();
  }

  #inGrid(x: number, y: number): boolean {
    return (
      Number.isInteger(x) &&
      Number.isInteger(y) &&
      x >= 0 &&
      y >= 0 &&
      x < this.#engine.width &&
      y < this.#engine.height
    );
  }

  /** Cells or counters changed: draw and publish them on the next frame. */
  #changed(): void {
    this.#dirty = true;
    this.#lastStatsTime = Number.NEGATIVE_INFINITY; // publish on the next frame, unthrottled
    this.#requestFrame();
  }

  #requestFrame(): void {
    if (this.#frameId !== undefined || this.#disposed) return;
    this.#frameId = this.#scheduler.requestFrame(this.#onFrame);
  }

  // An arrow function property, so `this` stays the controller when the browser calls it.
  #onFrame = (time: number): void => {
    this.#frameId = undefined;
    if (this.#disposed) return;
    const running = this.#live.get().running;
    if (running) {
      this.#advance(time);
      this.#requestFrame(); // keep the loop going; while paused, frames are only on demand
    }
    if (this.#dirty) {
      this.#dirty = false;
      this.#renderer.draw(this.#engine.cells());
      // After drawing, the zoom is exact: it includes window resizes and grid resizes (which
      // reset the view), not only zoom commands.
      this.#live.set({ zoom: this.#renderer.zoom });
    }
    this.#publishStats(time, running);
  };

  /** Runs the steps owed for the time since the previous frame. */
  #advance(time: number): void {
    const gap = this.#lastFrameTime === undefined ? 0 : time - this.#lastFrameTime;
    this.#lastFrameTime = time;
    const elapsed = Math.min(Math.max(gap, 0), MAX_FRAME_GAP_MS);

    const speed = this.#settings.get().speed;
    let steps: number;
    if (speed === "max") {
      steps = this.#stepAsFastAsPossible();
    } else {
      this.#accumulator += (elapsed / 1000) * speed;
      steps = Math.floor(this.#accumulator);
      this.#accumulator -= steps;
      if (steps > 0) this.#engine.step(steps);
    }
    if (steps > 0) this.#dirty = true;

    this.#speedWindowStart ??= time;
    this.#speedWindowSteps += steps;
  }

  /** Steps one batch and sizes the next so that a frame spends about MAX_SPEED_BUDGET_MS
   * stepping. Batches at most double per frame (a cautious ramp-up when the measured time is
   * too short to trust) and shrink at once if a batch took too long. */
  #stepAsFastAsPossible(): number {
    const batch = this.#maxBatch;
    const start = this.#scheduler.now();
    this.#engine.step(batch);
    const took = this.#scheduler.now() - start;
    const ideal = took > 0 ? Math.floor((MAX_SPEED_BUDGET_MS * batch) / took) : batch * 2;
    this.#maxBatch = Math.min(Math.max(ideal, 1), batch * 2, MAX_BATCH);
    return batch;
  }

  #publishStats(time: number, running: boolean): void {
    const changes: Partial<LiveState> = {};
    if (time - this.#lastStatsTime >= STATS_INTERVAL_MS) {
      this.#lastStatsTime = time;
      changes.generation = this.#engine.generation;
      changes.population = this.#engine.population();
    }
    const windowStart = this.#speedWindowStart;
    if (running && windowStart !== undefined && time - windowStart >= SPEED_WINDOW_MS) {
      changes.stepsPerSecond = (this.#speedWindowSteps * 1000) / (time - windowStart);
      this.#speedWindowStart = time;
      this.#speedWindowSteps = 0;
    }
    this.#live.set(changes);
  }
}
