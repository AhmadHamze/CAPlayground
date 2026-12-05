# crates/engine — the simulation (Rust)

The cellular automata engine, compiled to WebAssembly for the site and run natively for tests and benchmarks.

Rules:
- No I/O, no browser APIs, no dependencies (no crates). Pure computation on flat byte buffers.
- All `unsafe` code lives in `src/wasm_api.rs` (the boundary with JavaScript); every `unsafe` block has a `// SAFETY:` comment, enforced by clippy.
- Test-first, using the shared fixtures in `/fixtures`.
- When an export is added, removed or changes meaning, bump `ABI_VERSION` here and `EXPECTED_ABI_VERSION` in `src/engine/wasm.ts`.

Commands: `cargo test`, `pnpm build:wasm` (compile to `src/engine/generated/ca_engine.wasm`).
