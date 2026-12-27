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

---

## 2026-12-06 — Phase 1: the engine core, and a first baseline

**Baseline benchmark.** Random 30% soup (seed 42), Life (B3/S23) on a torus, AMD Ryzen 7 PRO 3700U (laptop), Node 24. Native Rust is a plain `std::time::Instant` loop (`cargo run --release --example bench`); WASM and the TypeScript reference run in Node via Vitest 5's benchmark mode. `pnpm bench` runs all three.

| Grid | Native Rust | WASM in Node | Naive TS reference |
|---|---|---|---|
| 256² | ~2,160 gens/s (7.0 ns/cell) | ~2,420 gens/s (6.3 ns/cell) | ~245 gens/s (62 ns/cell) |
| 512² | ~520 gens/s (7.3 ns/cell) | ~606 gens/s (6.3 ns/cell) | ~59 gens/s (65 ns/cell) |
| 1024² | ~128 gens/s (7.5 ns/cell) | ~145 gens/s (6.6 ns/cell) | ~14.6 gens/s (65 ns/cell) |

- **WASM is ~10× faster than the naive TypeScript stepper** at every size. Not a fair fight (the reference is deliberately simple), but it is the baseline the roadmap asked for.
- **Surprise: the WASM build beats native Rust by ~10–15%**, consistently across repeated runs. Same source, same algorithm. Unverified hypothesis: on `wasm32`, `usize` is 32 bits, so index arithmetic is narrower; or V8 eliminates bounds checks that LLVM keeps natively. Worth profiling in phase 5 before optimizing anything.
- **Cost per cell is flat** (~7 ns native) from 256² to 1024²: at 1–2 bytes of buffer per cell, even 1024² (2 MiB for both buffers) is cache-friendly enough that memory isn't the bottleneck yet. The stepper is a generic loop over 8 neighbor offsets with bounds-checked indexing. Plenty of room.
- 2,400 generations/s at 256² is 40× what phase 2's "60 steps/s at 256²" target needs.

**The `.wasm` grew from 350 bytes to 107 KiB** (41 KiB gzipped) once the real engine landed. Most of it is Rust's string formatting machinery (`format!`, `Display`) behind the human-readable error messages, plus the RLE parser. Fine for now; candidates for phase 5: `opt-level = "s"` for non-hot code, `wasm-opt`, or leaner error formatting.

**A glider flying into a dead corner becomes a block.** On an 8×8 grid with dead edges, the glider reaches the bottom-right corner around generation 20 and has settled into a 2×2 block by generation 40. Three independent implementations agree: the Rust engine, the TypeScript reference stepper, and a throwaway Python script used to write the fixture. On an 8×8 torus the same glider just keeps flying: it is back at its exact starting state every 32 generations and has 5 cells forever.

**Lessons from the JS ↔ WASM boundary:**
- **JavaScript numbers are silently coerced.** Passing `1.5` to a WASM `u32` parameter truncates it to 1; passing `-1` wraps it to 4,294,967,295. The TypeScript wrapper validates every integer argument and throws a `RangeError` instead, so bad input never reaches Rust looking valid.
- **Growing memory detaches views.** The test resizes an 8×8 grid to 3000×3000; afterwards the old `Uint8Array` view has `byteLength === 0` (its buffer was detached) while a freshly fetched view reads the centered cell correctly. Hence the rule: fetch `engine.cells()` anew every time.
- **Pointers come back signed.** WASM returns `i32`, so a pointer above 2 GiB would read as negative in JS; the wrapper reads pointers with `>>> 0`.
- **`panic = "abort"` makes input validation mandatory.** A panic would kill the whole instance, so every export validates its input and returns an error code, and Rust code returns `Result` for anything a user can get wrong.

**Rust lessons:**
- Handing a Rust object to JavaScript: `Box::into_raw(Box::new(sim))` gives a raw pointer and gives up ownership; `Box::from_raw` takes it back so it can be dropped. Every export that takes such a pointer is an `unsafe fn` with a written safety contract; clippy's `undocumented_unsafe_blocks` (set to deny) caught three blocks whose comments said `SAFETY (…)` instead of `SAFETY:`.
- Reading one buffer while writing the other: two `&self.current` / `&mut self.next` borrows from one method are fine because the compiler sees they're different fields, while two method calls (`grid.current()`, `grid.next_mut()`) would be rejected.
- `rem_euclid` instead of `%` for wrap-around: in Rust (as in C and JS), `-1 % 5 == -1`.
- Overflow is a bug by default (debug builds panic), so the RNG says what it means with `wrapping_mul` / `wrapping_add`.

**Process note.** Twice a new test failed and the engine was right: the expectations I had worked out by hand were wrong (a period-2 blinker after 4 generations is horizontal, not vertical; a rotated glider's wrapped cells). Independent oracles (fixtures checked by three implementations, the differential test) are what make that easy to tell apart.

**Tooling note.** Vitest 5 redesigned benchmarking: `bench` is no longer a top-level import but a fixture of the test context (`test("…", async ({ bench }) => bench.compare(bench("a", fn), bench("b", fn)))`), and results print with `--reporter=verbose`.

---

## 2026-12-12 — Phase 2: the playground in the browser

**Measured in Chrome** (same laptop as the phase 1 baseline, 1920×937 window, DPR 1, `pnpm dev`; frame times from a `requestAnimationFrame` probe, "actual speed" from the playground's own readout):

| Grid | Speed setting | Actual steps/s | Median frame | 95th percentile frame |
|---|---|---|---|---|
| 256² | 60 steps/s | 60 | 16.7 ms | 16.8 ms |
| 256² | Max | ~1,070 | 16.7 ms | 16.7 ms |
| 512² | Max | ~265 | 16.7 ms | 16.8 ms |
| 2048×1024 | Max | ~46 | 16.7 ms | 33.4 ms |

- **The phase 2 target (256² at 60 steps/s) is met with room to spare**: one step per frame and no dropped frames.
- "Max" deliberately spends only ~10 ms per frame stepping and leaves the rest for drawing and input, so it reaches roughly half of the raw engine speed (Node benchmark: ~2,400 gens/s at 256²). That's the price of a smooth 60 fps; a Web Worker (phase 5) removes the trade-off.
- At 2048×1024, filling two million pixels each frame plus stepping occasionally misses a frame. First thing to measure in phase 5.

**How a frame is drawn:** the engine's cell bytes are read in place through the WASM memory view; each cell becomes one 32-bit write into an `ImageData` (via a 256-entry palette), which goes onto a small offscreen canvas and is scaled up with `drawImage` and smoothing off. No per-cell canvas calls, and no copying of the cell buffer.

**Things learned:**
- **Byte order without detecting it.** Writing pixels as 32-bit integers depends on the machine's byte order (RGBA in memory is `0xAABBGGRR` on little-endian machines). Instead of checking, the palette is built by writing R, G, B, A *bytes* through a `Uint8Array` view of the palette's memory, and then copied as 32-bit values: correct on any machine.
- **Whole-pixel cells, within reason.** A 128-cell grid in 700 px would give 5.47 px cells, drawn as a mix of 5 and 6 px columns: visible stripes. Rounding cell size down to whole device pixels (and centering the slightly smaller grid) removes them. The first version always rounded down, and review caught the cost: in a 940 px tall area, 512² (1.84 px per cell) shrank to a 512 px canvas, smaller than 256² (768 px), before 1024² filled the space again. Now whole pixels are used only if they keep at least 80% of the size; otherwise cells are fractional. That only happens for cells under 4 px, where uneven widths are hard to see and grid lines are never drawn.
- **A canvas sized from its container must not size its container.** The canvas is absolutely positioned inside the stage, so measuring the stage (via `ResizeObserver`) and then resizing the canvas can't feed back into another resize.
- **Space on a focused button.** After clicking Play with the mouse, focus stays on the button, and Space would both trigger the shortcut and "click" the button. The click happens on key *release*, so the shortcut handler also cancels the `keyup` of Space on buttons.
- **Floating-point time.** Sixty frames of 1000/60 ms add up to 999.9999… ms, so "after one second at 10 steps/s" gave 9 steps in a test. The tests now run one extra frame; the accumulator itself carries fractions forward, so nothing is lost in the app.

---

## 2026-12-20 — A third boundary: clamp

Cells beyond the edge now can copy the nearest edge cell (`clamp`), as in "edge" padding for a 2D convolution. Implementing it took one `match` arm in `boundary.rs`; everything else (the stepper, the hot loop) is unchanged, which is what the halo design was for.

**Surprising behavior:** a cell on the edge sees its own mirror copy as a neighbor, and a corner cell sees itself *three* times. So under Life (`B3/S23`):
- a single live cell in a corner is a **still life** (3 live neighbors, all of them itself), where with dead edges it dies at once;
- two live cells side by side on an edge (a domino) are also still: each sees its partner, its own copy and its partner's copy.

Edges stop being walls that kill patterns and start acting like a mirror that keeps them alive.

**Rust lesson: exhaustive `match`.** Adding `Boundary::Clamp` to the enum made the compiler point at every `match` over boundaries that didn't handle the new case yet (halo filling, the id strings, the WASM codes). The wrapper's TypeScript union type `BoundaryKind` did the same for the UI side. Neither could be forgotten silently.

---

## 2026-12-27 — The parity rule and 4-neighbor rules

The parity rule (next state = up + down + left + right, modulo 2) turned out to be ordinary B/S notation: "alive if the sum is odd, whatever the cell was" is born on 1 or 3 and survives on 1 or 3, with 4 neighbors: `B13/S13V` in Golly's notation. Replicator, `B1357/S1357`, is the same rule with 8 neighbors.

**Why it copies patterns:** the rule is addition modulo 2, so the future of a pattern is the sum (XOR) of the futures of its cells. Write one step as the polynomial `x + 1/x + y + 1/y`. Modulo 2, squaring a sum squares each term (the cross terms appear twice and cancel), so after 2^k steps it is `x^(2^k) + x^(-2^k) + y^(2^k) + y^(-2^k)`: exactly 4 copies of the start, 2^k cells away in each direction. `fixtures/parity-replication.rle` checks this with a glider shape after 4 generations. The same argument gives Replicator 8 copies.

**Consequence on a torus:** when the side is a power of two (as in all the size presets), the copies meet and cancel. On an N×N torus with N = 2^k, the left and right copies after N/2 generations land on the same cells, and so do the up and down ones, so *every* starting grid is completely dead after N/2 generations: 64 for the default 128². It looks like a bug and isn't one.

**The stepper's loop didn't change:** a topology is a list of offsets, so 4 neighbors is a shorter list.
