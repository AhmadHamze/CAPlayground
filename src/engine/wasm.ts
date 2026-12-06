// Instantiates the Rust engine's WebAssembly module and returns the app-facing EngineModule.

import { toRawExports } from "./raw";
import type { EngineModule } from "./types";
import { createEngineModule } from "./wasm-engine";

/** Wraps an already instantiated module. Throws if exports are missing or the version differs. */
export function wrapInstance(instance: WebAssembly.Instance): EngineModule {
  return createEngineModule(toRawExports(instance.exports));
}

/** Instantiates the engine from the raw bytes of the `.wasm` file. */
export async function instantiateEngine(bytes: BufferSource): Promise<EngineModule> {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return wrapInstance(instance);
}
