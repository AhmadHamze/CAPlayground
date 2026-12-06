// Loads the built engine in Node for tests and benchmarks. `pnpm test` builds it first.
import { readFile } from "node:fs/promises";
import type { EngineModule } from "../types";
import { instantiateEngine } from "../wasm";

let loading: Promise<EngineModule> | undefined;

export function loadEngineForTests(): Promise<EngineModule> {
  loading ??= readFile(new URL("../generated/ca_engine.wasm", import.meta.url)).then(
    instantiateEngine,
  );
  return loading;
}
