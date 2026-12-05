import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  checkAbiVersion,
  EXPECTED_ABI_VERSION,
  instantiateEngine,
} from "./wasm";

// Built by `pnpm build:wasm`, which `pnpm test` runs first.
const wasmPath = new URL("./generated/ca_engine.wasm", import.meta.url);

describe("engine WASM module", () => {
  it("loads and reports the ABI version this wrapper expects", async () => {
    const engine = await instantiateEngine(await readFile(wasmPath));
    expect(engine.abiVersion).toBe(3);
  });

  it("rejects a module built for a different ABI version", () => {
    expect(() => checkAbiVersion(EXPECTED_ABI_VERSION + 1)).toThrow(
      /pnpm build:wasm/,
    );
  });
});
