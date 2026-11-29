# src/engine — the engine interface (TypeScript)

The TypeScript side of the engine: the engine interface the UI depends on, the serializable state type, and the wrapper around the Rust WebAssembly module (`wasm.ts`, `load.ts`).

Rules:
- Nothing else in `src/` touches the WASM module or its exports; everything goes through this folder.
- No DOM, no React, no imports from `src/ui/` or `src/render/`. This code must also run in a Web Worker and in Node. Enforced by `tsconfig.core.json` (Web Worker types, no DOM) and Biome's restricted-imports rule.
- `generated/` holds the built `.wasm` file. It is created by `pnpm build:wasm` and never committed.
