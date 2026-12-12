// The raw WebAssembly exports (see crates/engine/src/wasm_api.rs) and helpers for passing
// strings and bytes across the boundary. Only this folder uses these.

import { EngineError } from "./types";

/** Must equal `ABI_VERSION` in crates/engine/src/lib.rs. */
export const EXPECTED_ABI_VERSION = 3;

type Ptr = number;
type Handle = number;
type Status = number;

export interface RawExports {
  memory: WebAssembly.Memory;
  engine_abi_version(): number;
  engine_last_error_ptr(): Ptr;
  engine_last_error_len(): number;
  engine_alloc(len: number): Ptr;
  engine_dealloc(ptr: Ptr, len: number): void;
  engine_create(
    topology: number,
    boundary: number,
    width: number,
    height: number,
    rulePtr: Ptr,
    ruleLen: number,
  ): Handle;
  engine_destroy(handle: Handle): void;
  engine_width(handle: Handle): number;
  engine_height(handle: Handle): number;
  engine_topology(handle: Handle): number;
  engine_boundary(handle: Handle): number;
  engine_generation(handle: Handle): number;
  engine_rule_ptr(handle: Handle): Ptr;
  engine_rule_len(handle: Handle): number;
  engine_population(handle: Handle): number;
  engine_get(handle: Handle, x: number, y: number): number;
  engine_cells_ptr(handle: Handle): Ptr;
  engine_stride(handle: Handle): number;
  engine_halo(handle: Handle): number;
  engine_step(handle: Handle, n: number): Status;
  engine_set_rule(handle: Handle, ptr: Ptr, len: number): Status;
  engine_set_boundary(handle: Handle, code: number): Status;
  engine_set_generation(handle: Handle, generation: number): Status;
  engine_set(handle: Handle, x: number, y: number, state: number): Status;
  engine_toggle(handle: Handle, x: number, y: number): Status;
  engine_clear(handle: Handle): Status;
  engine_randomize(handle: Handle, density: number, seed: number): Status;
  engine_resize(handle: Handle, width: number, height: number): Status;
  engine_set_cells(handle: Handle, ptr: Ptr, len: number): Status;
  engine_stamp(
    handle: Handle,
    ptr: Ptr,
    len: number,
    width: number,
    height: number,
    x: number,
    y: number,
    rotation: number,
    flip: number,
  ): Status;
  rule_parse(topology: number, ptr: Ptr, len: number): Handle;
  rule_destroy(handle: Handle): void;
  rule_name_ptr(handle: Handle): Ptr;
  rule_name_len(handle: Handle): number;
  rle_parse(ptr: Ptr, len: number): Handle;
  rle_destroy(handle: Handle): void;
  rle_width(handle: Handle): number;
  rle_height(handle: Handle): number;
  rle_cells_ptr(handle: Handle): Ptr;
  rle_has_rule(handle: Handle): number;
  rle_rule_ptr(handle: Handle): Ptr;
  rle_rule_len(handle: Handle): number;
  rle_has_bounded_grid(handle: Handle): number;
  rle_bounded_boundary(handle: Handle): number;
  rle_bounded_width(handle: Handle): number;
  rle_bounded_height(handle: Handle): number;
  rle_comment_count(handle: Handle): number;
  rle_comment_ptr(handle: Handle, index: number): Ptr;
  rle_comment_len(handle: Handle, index: number): number;
}

const FUNCTION_NAMES = [
  "engine_abi_version",
  "engine_last_error_ptr",
  "engine_last_error_len",
  "engine_alloc",
  "engine_dealloc",
  "engine_create",
  "engine_destroy",
  "engine_width",
  "engine_height",
  "engine_topology",
  "engine_boundary",
  "engine_generation",
  "engine_rule_ptr",
  "engine_rule_len",
  "engine_population",
  "engine_get",
  "engine_cells_ptr",
  "engine_stride",
  "engine_halo",
  "engine_step",
  "engine_set_rule",
  "engine_set_boundary",
  "engine_set_generation",
  "engine_set",
  "engine_toggle",
  "engine_clear",
  "engine_randomize",
  "engine_resize",
  "engine_set_cells",
  "engine_stamp",
  "rule_parse",
  "rule_destroy",
  "rule_name_ptr",
  "rule_name_len",
  "rle_parse",
  "rle_destroy",
  "rle_width",
  "rle_height",
  "rle_cells_ptr",
  "rle_has_rule",
  "rle_rule_ptr",
  "rle_rule_len",
  "rle_has_bounded_grid",
  "rle_bounded_boundary",
  "rle_bounded_width",
  "rle_bounded_height",
  "rle_comment_count",
  "rle_comment_ptr",
  "rle_comment_len",
] as const satisfies readonly (keyof RawExports)[];

// Compile-time check that FUNCTION_NAMES lists every function in RawExports.
type Unlisted = Exclude<keyof RawExports, (typeof FUNCTION_NAMES)[number] | "memory">;
const everyFunctionListed: [Unlisted] extends [never] ? true : Unlisted = true;
void everyFunctionListed;

/** Checks that the module has every export this wrapper uses, with the right version. */
export function toRawExports(exports: WebAssembly.Exports): RawExports {
  if (!(exports.memory instanceof WebAssembly.Memory)) {
    throw new EngineError("Engine WASM module exports no memory");
  }
  for (const name of FUNCTION_NAMES) {
    if (typeof exports[name] !== "function") {
      throw new EngineError(`Engine WASM module has no exported function "${name}"`);
    }
  }
  // Every name was checked above; TypeScript can't follow that, hence the cast.
  const raw = exports as unknown as RawExports;
  checkAbiVersion(raw.engine_abi_version());
  return raw;
}

/** Throws unless the module's interface version matches this wrapper's. */
export function checkAbiVersion(actual: number): void {
  if (actual !== EXPECTED_ABI_VERSION) {
    throw new EngineError(
      `Engine WASM interface version ${actual} does not match the expected version ` +
        `${EXPECTED_ABI_VERSION}. Rebuild it with \`pnpm build:wasm\`.`,
    );
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Decodes UTF-8 bytes from WASM memory. */
export function readString(raw: RawExports, ptr: Ptr, len: number): string {
  if (len === 0) return "";
  // `>>> 0` reads the pointer as unsigned: WebAssembly returns it as a signed 32-bit number.
  return decoder.decode(new Uint8Array(raw.memory.buffer, ptr >>> 0, len));
}

/** The message of the engine's most recent error. */
export function lastError(raw: RawExports): string {
  return readString(raw, raw.engine_last_error_ptr(), raw.engine_last_error_len());
}

/** Throws the engine's error message unless `status` is OK (0). */
export function check(raw: RawExports, status: Status): void {
  if (status !== 0) throw new EngineError(lastError(raw));
}

/** Copies `bytes` into WASM memory for the duration of `use(ptr, len)`, then frees them. */
export function withBytes<T>(
  raw: RawExports,
  bytes: Uint8Array,
  use: (ptr: Ptr, len: number) => T,
): T {
  const ptr = raw.engine_alloc(bytes.length) >>> 0;
  try {
    // Fetch `memory.buffer` after allocating: the allocation may have grown memory, which
    // replaces the old buffer.
    new Uint8Array(raw.memory.buffer, ptr, bytes.length).set(bytes);
    return use(ptr, bytes.length);
  } finally {
    raw.engine_dealloc(ptr, bytes.length);
  }
}

/** Like `withBytes`, for a string encoded as UTF-8. */
export function withString<T>(raw: RawExports, text: string, use: (ptr: Ptr, len: number) => T): T {
  return withBytes(raw, encoder.encode(text), use);
}
