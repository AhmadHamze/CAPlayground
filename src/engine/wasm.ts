// Instantiates the Rust engine's WebAssembly module and wraps its raw exports.
// This is the only file that knows the export names; everything else goes through it.

/** The WASM interface version this wrapper was written for. Must equal `ABI_VERSION` in
 * `crates/engine/src/lib.rs`. */
export const EXPECTED_ABI_VERSION = 2;

/** The engine module after loading. Grows into the full engine interface in phase 1. */
export interface EngineModule {
  readonly abiVersion: number;
}

/** Throws unless the module's interface version matches this wrapper's. */
export function checkAbiVersion(actual: number): void {
  if (actual !== EXPECTED_ABI_VERSION) {
    throw new Error(
      `Engine WASM interface version ${actual} does not match the expected version ` +
        `${EXPECTED_ABI_VERSION}. Rebuild it with \`pnpm build:wasm\`.`,
    );
  }
}

function getFunction(exports: WebAssembly.Exports, name: string): () => number {
  const value = exports[name];
  if (typeof value !== "function") {
    throw new Error(`Engine WASM module has no exported function "${name}"`);
  }
  return value as () => number;
}

/** Wraps an already instantiated module. */
export function wrapInstance(instance: WebAssembly.Instance): EngineModule {
  const abiVersion = getFunction(instance.exports, "engine_abi_version")();
  checkAbiVersion(abiVersion);
  return { abiVersion };
}

/** Instantiates the engine from the raw bytes of the `.wasm` file. */
export async function instantiateEngine(bytes: BufferSource): Promise<EngineModule> {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return wrapInstance(instance);
}
