// The Engine interface implemented on top of the Rust WebAssembly module.

import { check, lastError, type RawExports, readString, withBytes, withString } from "./raw";
import {
  type BoundaryKind,
  type CellView,
  type Engine,
  type EngineConfig,
  EngineError,
  type EngineModule,
  type ParsedRle,
  type Pattern,
  type RuleCheck,
  type RuleResult,
  type SimulationState,
  type TopologyId,
  type Transform,
} from "./types";

const BOUNDARIES: readonly BoundaryKind[] = ["dead", "wrap", "clamp"]; // index = boundary code
const TOPOLOGIES: readonly TopologyId[] = ["square-moore"]; // index = topology code

/** Throws a RangeError unless `value` is a whole number from 0 to 2^32 - 1. WebAssembly would
 * otherwise silently truncate 1.5 to 1 and wrap -1 around to 4294967295. */
function assertUint32(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff_ffff) {
    throw new RangeError(`${name} must be a whole number from 0 to 4294967295, got ${value}`);
  }
}

function boundaryCode(boundary: BoundaryKind): number {
  const code = BOUNDARIES.indexOf(boundary);
  if (code < 0) throw new EngineError(`unknown boundary "${boundary}"`);
  return code;
}

function topologyCode(topology: TopologyId): number {
  const code = TOPOLOGIES.indexOf(topology);
  if (code < 0) throw new EngineError(`unknown topology "${topology}"`);
  return code;
}

class WasmEngine implements Engine {
  readonly #raw: RawExports;
  #handle: number;

  constructor(raw: RawExports, handle: number) {
    this.#raw = raw;
    this.#handle = handle;
  }

  /** The live handle; throws after `dispose()`. */
  get #h(): number {
    if (this.#handle === 0) throw new EngineError("this engine has been disposed");
    return this.#handle;
  }

  get width(): number {
    return this.#raw.engine_width(this.#h);
  }

  get height(): number {
    return this.#raw.engine_height(this.#h);
  }

  get generation(): number {
    return this.#raw.engine_generation(this.#h);
  }

  get rule(): string {
    const h = this.#h;
    return readString(this.#raw, this.#raw.engine_rule_ptr(h), this.#raw.engine_rule_len(h));
  }

  get boundary(): BoundaryKind {
    return BOUNDARIES[this.#raw.engine_boundary(this.#h)] ?? "dead";
  }

  get topology(): TopologyId {
    return TOPOLOGIES[this.#raw.engine_topology(this.#h)] ?? "square-moore";
  }

  step(n = 1): void {
    assertUint32("step count", n);
    check(this.#raw, this.#raw.engine_step(this.#h, n));
  }

  resize(width: number, height: number): void {
    assertUint32("width", width);
    assertUint32("height", height);
    check(this.#raw, this.#raw.engine_resize(this.#h, width, height));
  }

  setRule(rule: string): RuleResult {
    const h = this.#h;
    const status = withString(this.#raw, rule, (ptr, len) =>
      this.#raw.engine_set_rule(h, ptr, len),
    );
    return status === 0 ? { ok: true } : { ok: false, error: lastError(this.#raw) };
  }

  setBoundary(boundary: BoundaryKind): void {
    check(this.#raw, this.#raw.engine_set_boundary(this.#h, boundaryCode(boundary)));
  }

  getCell(x: number, y: number): number {
    assertUint32("x", x);
    assertUint32("y", y);
    const state = this.#raw.engine_get(this.#h, x, y);
    if (state < 0) throw new RangeError(`cell (${x}, ${y}) is outside the grid`);
    return state;
  }

  setCell(x: number, y: number, state: number): void {
    assertUint32("x", x);
    assertUint32("y", y);
    assertUint32("state", state);
    check(this.#raw, this.#raw.engine_set(this.#h, x, y, state));
  }

  toggleCell(x: number, y: number): void {
    assertUint32("x", x);
    assertUint32("y", y);
    check(this.#raw, this.#raw.engine_toggle(this.#h, x, y));
  }

  clear(): void {
    check(this.#raw, this.#raw.engine_clear(this.#h));
  }

  randomize(density: number, seed: number): void {
    assertUint32("seed", seed);
    check(this.#raw, this.#raw.engine_randomize(this.#h, density, seed));
  }

  stamp(
    pattern: Pattern,
    x: number,
    y: number,
    transform: Transform = { rotation: 0, flip: false },
  ): void {
    assertUint32("x", x);
    assertUint32("y", y);
    assertUint32("pattern width", pattern.width);
    assertUint32("pattern height", pattern.height);
    const h = this.#h;
    const status = withBytes(this.#raw, pattern.cells, (ptr, len) =>
      this.#raw.engine_stamp(
        h,
        ptr,
        len,
        pattern.width,
        pattern.height,
        x,
        y,
        transform.rotation,
        transform.flip ? 1 : 0,
      ),
    );
    check(this.#raw, status);
  }

  population(): number {
    return this.#raw.engine_population(this.#h);
  }

  cells(): CellView {
    const h = this.#h;
    const raw = this.#raw;
    const stride = raw.engine_stride(h);
    const halo = raw.engine_halo(h);
    const width = raw.engine_width(h);
    const height = raw.engine_height(h);
    // Always a fresh view: the pointer moves after every step (the buffers swap), and the
    // underlying ArrayBuffer is replaced whenever WASM memory grows.
    const data = new Uint8Array(
      raw.memory.buffer,
      raw.engine_cells_ptr(h) >>> 0,
      stride * (height + 2 * halo),
    );
    return { data, offset: halo * stride + halo, stride, width, height };
  }

  serialize(): SimulationState {
    const view = this.cells();
    const cells = new Uint8Array(view.width * view.height);
    for (let y = 0; y < view.height; y++) {
      const start = view.offset + y * view.stride;
      cells.set(view.data.subarray(start, start + view.width), y * view.width);
    }
    return {
      version: 1,
      width: view.width,
      height: view.height,
      topology: this.topology,
      boundary: this.boundary,
      rule: this.rule,
      generation: this.generation,
      cells,
    };
  }

  /** Used by `restoreEngine` only; not part of the Engine interface. */
  restoreCellsAndGeneration(cells: Uint8Array, generation: number): void {
    const h = this.#h;
    check(
      this.#raw,
      withBytes(this.#raw, cells, (ptr, len) => this.#raw.engine_set_cells(h, ptr, len)),
    );
    check(this.#raw, this.#raw.engine_set_generation(h, generation));
  }

  dispose(): void {
    if (this.#handle !== 0) {
      this.#raw.engine_destroy(this.#handle);
      this.#handle = 0;
    }
  }
}

function createEngine(raw: RawExports, config: EngineConfig): WasmEngine {
  assertUint32("width", config.width);
  assertUint32("height", config.height);
  const topology = topologyCode(config.topology ?? "square-moore");
  const boundary = boundaryCode(config.boundary);
  const handle = withString(raw, config.rule, (ptr, len) =>
    raw.engine_create(topology, boundary, config.width, config.height, ptr, len),
  );
  if (handle === 0) throw new EngineError(lastError(raw));
  return new WasmEngine(raw, handle);
}

function restoreEngine(raw: RawExports, state: SimulationState): Engine {
  if (state.version !== 1) {
    throw new EngineError(`unsupported simulation state version ${String(state.version)}`);
  }
  const engine = createEngine(raw, state);
  try {
    engine.restoreCellsAndGeneration(state.cells, state.generation);
    return engine;
  } catch (error) {
    engine.dispose();
    throw error;
  }
}

function parseRle(raw: RawExports, text: string): ParsedRle {
  const handle = withString(raw, text, (ptr, len) => raw.rle_parse(ptr, len));
  if (handle === 0) throw new EngineError(lastError(raw));
  try {
    const width = raw.rle_width(handle);
    const height = raw.rle_height(handle);
    // `slice` copies the cells out of WASM memory, so the result outlives the handle.
    const cells = new Uint8Array(
      raw.memory.buffer,
      raw.rle_cells_ptr(handle) >>> 0,
      width * height,
    ).slice();
    const rule =
      raw.rle_has_rule(handle) === 1
        ? readString(raw, raw.rle_rule_ptr(handle), raw.rle_rule_len(handle))
        : null;
    const boundedGrid =
      raw.rle_has_bounded_grid(handle) === 1
        ? {
            width: raw.rle_bounded_width(handle),
            height: raw.rle_bounded_height(handle),
            boundary: BOUNDARIES[raw.rle_bounded_boundary(handle)] ?? "dead",
          }
        : null;
    const comments: string[] = [];
    const count = raw.rle_comment_count(handle);
    for (let i = 0; i < count; i++) {
      comments.push(
        readString(raw, raw.rle_comment_ptr(handle, i), raw.rle_comment_len(handle, i)),
      );
    }
    return { pattern: { width, height, cells }, rule, boundedGrid, comments };
  } finally {
    raw.rle_destroy(handle);
  }
}

function checkRule(raw: RawExports, text: string, topology: TopologyId): RuleCheck {
  const code = topologyCode(topology);
  const handle = withString(raw, text, (ptr, len) => raw.rule_parse(code, ptr, len));
  if (handle === 0) return { ok: false, error: lastError(raw) };
  try {
    return {
      ok: true,
      rule: readString(raw, raw.rule_name_ptr(handle), raw.rule_name_len(handle)),
    };
  } finally {
    raw.rule_destroy(handle);
  }
}

/** Wraps validated raw exports as the app-facing EngineModule. */
export function createEngineModule(raw: RawExports): EngineModule {
  return {
    abiVersion: raw.engine_abi_version(),
    createEngine: (config) => createEngine(raw, config),
    restoreEngine: (state) => restoreEngine(raw, state),
    parseRle: (text) => parseRle(raw, text),
    checkRule: (text, topology = "square-moore") => checkRule(raw, text, topology),
  };
}
