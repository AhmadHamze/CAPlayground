// Browser entry point for loading the engine. Vite turns the `?url` import into the URL of the
// built .wasm file, with a content hash in its name so browsers can cache it forever.
import wasmUrl from "./generated/ca_engine.wasm?url";
import type { EngineModule } from "./types";
import { wrapInstance } from "./wasm";

let loading: Promise<EngineModule> | undefined;

/** Fetches and instantiates the engine once; later calls share the same module. */
export function loadEngine(): Promise<EngineModule> {
  loading ??= instantiateFromUrl(wasmUrl);
  return loading;
}

async function instantiateFromUrl(url: string): Promise<EngineModule> {
  // Streaming compilation starts while the file is still downloading.
  const { instance } = await WebAssembly.instantiateStreaming(fetch(url), {});
  return wrapInstance(instance);
}
