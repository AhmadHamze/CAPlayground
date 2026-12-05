# Dev log

Notable findings, newest at the bottom: benchmarks with numbers, bugs that taught something, surprising CA behavior, Rust lessons. Raw material for blog posts.

---

## 2026-11-29 — Phase 0: an empty site with a Rust engine in it

**Dependency footprint.** The whole JS toolchain (React, React Router, Vite, TypeScript, Vitest, Biome and type packages) installs as **51 packages** in `node_modules/.pnpm`, counting platform-specific native binaries (Rolldown, the TypeScript 7 native compiler, Biome). A comparable ESLint + Prettier + `@vitejs/plugin-react` setup typically lands in the hundreds. None of the 51 needed an install script, so pnpm's block on dependency build scripts cost nothing. The Rust engine has **zero** crates.

**The engine, as shipped.** The hello-world module (one export, `engine_abi_version`, returning a constant) is **350 bytes** of WebAssembly, built with plain `cargo build --target wasm32-unknown-unknown` (release profile with LTO and `panic = "abort"`). No wasm-pack, no wasm-bindgen, no JS glue beyond a 50-line hand-written wrapper.

**Build times** (this machine, after the toolchain is installed):

| Step | Time |
|---|---|
| WASM build, cold (`cargo clean` first) | 0.42 s |
| WASM build, warm | 0.17 s |
| `vite build` (Vite 8 / Rolldown) | 0.66 s |
| `pnpm check` (3× typecheck, Biome, clippy, rustfmt, cargo test, WASM build, Vitest) | 2.9 s |

**Gotchas worth writing up:**
- **Vite inlines tiny WASM.** At 350 bytes the `.wasm` was under Vite's 4 KiB `assetsInlineLimit`, so `?url` silently produced a base64 `data:` URL inside the JS bundle instead of a file. It still worked, but it was a different loading path from the one production will use once the engine grows. Fixed by excluding `.wasm` from inlining.
- **Pinning an exact Rust version duplicates the toolchain.** `rust-toolchain.toml` with `channel = "1.100.1"` makes rustup install a separate toolchain even when `stable` is the same 1.100.1, which means a second ~150 MB download. On a slow connection, with interruptions, this left half-installed toolchains and over 1 GB of temp files behind. We kept the exact pin anyway: local and Cloudflare builds must use identical compilers and lints.
- **TypeScript project references vs tests.** Splitting type checking into per-environment projects with `tsc -b` failed as soon as a test imported engine source ("file is not listed within the file list of project"). Three independent `tsc -p` runs do the same job without that constraint.
- **Leaving out the DOM types is a good layer check.** Type-checking `src/engine` with the Web Worker library instead of the DOM one makes `document` a compile error ("Cannot find name 'document'"), stricter than any lint rule.
- **Rust 2024 marks `no_mangle` as unsafe.** An export is now written `#[unsafe(no_mangle)]`, because two exports with the same symbol name would be undefined behavior the compiler can't rule out. Combined with clippy's `undocumented_unsafe_blocks` (set to deny), every `unsafe` block now has to carry a `// SAFETY:` comment or the build fails.
