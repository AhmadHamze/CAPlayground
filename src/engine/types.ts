// The engine interface the rest of the app depends on. The WASM-backed implementation is in
// wasm-engine.ts; a Web Worker proxy will implement the same interface later.

/** Which cells are neighbors: all 8 touching cells, or only the 4 sharing an edge. */
export type TopologyId = "square-moore" | "square-von-neumann";
/** What lies beyond the edge: dead cells, the opposite edge (a torus), or a copy of the nearest
 * edge cell. */
export type BoundaryKind = "dead" | "wrap" | "clamp";

/** One of the 8 symmetries of the square: mirror left-right first (if `flip`), then turn
 * `rotation` quarter turns clockwise. */
export interface Transform {
  rotation: 0 | 1 | 2 | 3;
  flip: boolean;
}

/** A rectangle of cell states, row-major. Dead cells are part of it: a stamp writes them too. */
export interface Pattern {
  width: number;
  height: number;
  cells: Uint8Array;
}

export interface EngineConfig {
  width: number;
  height: number;
  rule: string;
  boundary: BoundaryKind;
}

/** Everything needed to restore a simulation exactly. Plain data, safe to serialize. */
export interface SimulationState {
  version: 1;
  width: number;
  height: number;
  /** Implied by the rule; restoring checks that the two agree. */
  topology: TopologyId;
  boundary: BoundaryKind;
  rule: string;
  generation: number;
  /** Row-major, `width × height` states, no halo. */
  cells: Uint8Array;
}

/** A zero-copy window onto the engine's cells. Cell `(x, y)` is
 * `data[offset + y * stride + x]`. Valid only until the next engine call: fetch a fresh one
 * with `cells()` each time (e.g. each frame). */
export interface CellView {
  data: Uint8Array;
  offset: number;
  stride: number;
  width: number;
  height: number;
}

export type RuleResult = { ok: true } | { ok: false; error: string };

/** The outcome of checking a rule: its canonical form (e.g. "B3/S23"), or why it is invalid. */
export type RuleCheck = { ok: true; rule: string } | { ok: false; error: string };

export interface Engine {
  readonly width: number;
  readonly height: number;
  readonly generation: number;
  /** The canonical form of the current rule, e.g. "B3/S23". */
  readonly rule: string;
  readonly boundary: BoundaryKind;
  /** Decided by the rule: a final "V", as in "B13/S13V", means 4 neighbors. */
  readonly topology: TopologyId;

  /** Advances `n` generations (default 1). */
  step(n?: number): void;
  /** Changes the size, keeping the content centered. */
  resize(width: number, height: number): void;
  /** Replaces the rule. On error the old rule stays and the message explains why. */
  setRule(rule: string): RuleResult;
  setBoundary(boundary: BoundaryKind): void;

  getCell(x: number, y: number): number;
  setCell(x: number, y: number, state: number): void;
  /** Dead becomes 1; any other state becomes dead. */
  toggleCell(x: number, y: number): void;
  /** Kills every cell and resets the generation counter. */
  clear(): void;
  /** Each cell becomes 1 with probability `density`; the same seed gives the same grid.
   * Resets the generation counter. */
  randomize(density: number, seed: number): void;
  /** Writes `pattern` (transformed) with its top-left corner at `(x, y)`, overwriting the
   * rectangle it covers and wrapping around the edges. */
  stamp(pattern: Pattern, x: number, y: number, transform?: Transform): void;

  population(): number;
  cells(): CellView;
  serialize(): SimulationState;
  /** Frees the engine's memory. Any later call throws. */
  dispose(): void;
}

/** A parsed RLE file. */
export interface ParsedRle {
  pattern: Pattern;
  /** The header's rule without its bounded-grid suffix, or null if there is none. */
  rule: string | null;
  /** From a `:T<w>,<h>` (wrap) or `:P<w>,<h>` (dead) rule suffix. */
  boundedGrid: { width: number; height: number; boundary: BoundaryKind } | null;
  /** Comment lines without the leading '#', e.g. "N Glider". */
  comments: string[];
}

/** The loaded WebAssembly module: a factory for engines, plus format parsing. */
export interface EngineModule {
  readonly abiVersion: number;
  createEngine(config: EngineConfig): Engine;
  restoreEngine(state: SimulationState): Engine;
  parseRle(text: string): ParsedRle;
  /** Validates a rule without applying it anywhere, e.g. while the user is still typing. */
  checkRule(text: string): RuleCheck;
}

/** An error reported by the engine, such as an invalid rule or a pattern that doesn't fit. */
export class EngineError extends Error {
  override name = "EngineError";
}
