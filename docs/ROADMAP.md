# Roadmap — Cellular Automata Playground

How to use this file:
- Work through phases in order. Within a phase, tasks can be done in the listed order.
- A phase is finished only when every **Done when** check passes.
- Each phase ends with a **Blog angle**: what is worth writing about once it ships. Log the evidence (numbers, screenshots, surprises) in `docs/DEVLOG.md` as you go.
- Phases 0–4 are the first release. Everything after that is the growth path, and its order can be changed.

Suggested prompt to start a phase in Claude Code:
> Read CLAUDE.md and docs/ROADMAP.md. We're starting Phase N. Propose a plan (files, interfaces, tests) before writing code.

---

## Phase 0 — Project setup and deployment pipeline

**Goal:** an empty but real site, deployed, with the TS and Rust toolchains, local checks and analytics working, and a trivial WASM function running in production. Deploying before there are features means deployment never becomes a last-minute problem, and proving the Rust → WASM → Cloudflare path on day one means it can't surprise us in phase 1.

- [x] pnpm setup: pin the version via the `packageManager` field; project config with exact versions, `minimumReleaseAge` of 7 days, and dependency install scripts left disabled (see CLAUDE.md, "Dependencies and supply chain").
- [x] Scaffold Vite + React + TypeScript (strict). Add React Router with placeholder routes: `/` (landing), `/2d` (playground), `/about`.
- [x] Add Biome and Vitest, plus the scripts listed in CLAUDE.md (including `pnpm check`).
- [x] Rust workspace with `crates/engine` (zero dependencies), a `rust-toolchain.toml` pinning stable plus the `wasm32-unknown-unknown` target, and clippy/rustfmt config. A hello-world export (e.g. `engine_version()` or `add(a, b)`) built by `pnpm build:wasm`, loaded by a minimal TS wrapper in `src/engine/`, and shown on the `/about` page. One `cargo test` and one Vitest test that calls the WASM build.
- [x] Create the folder layout from CLAUDE.md (`crates/engine/`, `src/engine/`, `src/formats/`, `src/render/`, `src/ui/`, `src/patterns/`, `fixtures/`), each with a short README stating its rules.
- [x] Layer enforcement: a separate `tsconfig` for `src/engine/` and `src/formats/` without the DOM library, and a Biome restricted-imports rule stopping them from importing React or `src/ui/`.
- [x] Create `docs/DECISIONS.md` and `docs/DEVLOG.md`. First DECISIONS entries: the stack overall; Rust engine from day one (instead of TS first, WASM later) and why; no wasm-pack/wasm-bindgen; pnpm over npm; Biome over ESLint + Prettier; no state library; no GitHub Actions; development on the host without a container (considered and rejected: the risk is the same from other projects on the same machine, so the effort isn't worth it).
- [x] Cloudflare deployment using **Workers with Static Assets** (`wrangler.jsonc`, `assets.directory = "./dist"`, `not_found_handling = "single-page-application"` so deep links like `/2d` work), built and deployed by **Cloudflare's Git integration (Workers Builds)** on push to `main`. The build command runs `pnpm check` before `pnpm build`, so a failing test blocks the deploy. Wrangler is only needed on Cloudflare's side; don't add it locally unless the plan justifies it.
- [x] Find out whether the Workers Builds image has a Rust toolchain. If not, pick a fallback (install a minimal rustup profile in the build command, or commit the built `.wasm` with a check that it's up to date), and record the choice in DECISIONS.md.
- [x] Write the manual dashboard setup steps Ahmad has to do in `docs/DEPLOY.md`.
- [x] Cloudflare Web Analytics: inject the JS beacon only in production builds, with the token from a build-time env var (`VITE_CF_BEACON_TOKEN`). Document how to get the token in `docs/DEPLOY.md`.
- [x] Basic `README.md`: what the project is, the prerequisites (Node, pnpm, rustup), how to run it, and links to the docs.

**Done when:** the site is live on a `*.workers.dev` URL; refreshing on `/2d` doesn't 404; the `/about` page shows a value computed by the WASM engine in production; `pnpm check` passes locally; a deliberately failing test makes the Cloudflare build fail and nothing is deployed; a visit shows up in Cloudflare Web Analytics; the layer check fails if you deliberately import React or use `document` in `src/engine/`.

**Blog angle:** "Free hosting and privacy-friendly analytics for a side project in 2026", or "Rust → WebAssembly with nothing but cargo: no wasm-pack, no bindgen."

---

## Phase 1 — Engine core (2 states, built to grow)

**Goal:** a pure, tested Rust simulation engine for Life-like rules on a bounded square grid, usable from TypeScript through the engine interface. No UI yet.

- [x] Decide where the RLE/CSV parsers live (TS in `src/formats/` or Rust) and record it in DECISIONS.md. Phase 1 tests need a minimal RLE reader for `fixtures/` either way.
- [x] Define the TS engine interface in `src/engine/` (create/resize, `step(n)`, edit operations, read access, serialize/deserialize, generation counter, population count) and the serializable state type.
- [x] Rust grid: flat `Vec<u8>` double buffer with a halo border.
- [x] Topology abstraction, implemented for **square / Moore** (8 neighbors). Write it so von Neumann and hexagonal can be added later as data (offset lists), not as new stepping code.
- [x] Boundary conditions: `dead` and `wrap`, applied by filling the halo before each step. Leave a clear spot for `reflect` later.
- [x] Rule parser registry with a first parser for **B/S notation** (`B3/S23`; also accept `23/3` S/B legacy notation). Validate input and return helpful error messages (shown in the UI in phase 2). Compile to a (state, count) lookup table. Also accept a raw lookup table.
- [x] Edit operations: set/toggle cell, clear, randomize(density, seed), stamp(pattern, x, y, rotation, flip). A small seedable RNG written in the crate (e.g. a PCG or xorshift variant, no crate) so tests and shared links are reproducible.
- [x] WASM boundary module: `extern "C"` exports, UTF-8 string passing for rules and errors, a pointer to the current cell buffer. All `unsafe` stays here.
- [x] TS `WasmEngine` implementing the engine interface: loads the module, wraps the exports, re-creates memory views after calls that can allocate (see CLAUDE.md, "The WASM boundary").
- [x] Serialization of full state (dimensions, topology id, boundary, rule string, generation, cells).
- [x] Naive TS reference stepper (tests and benchmarks only, see CLAUDE.md engine constraint 8).
- [x] Tests:
  - [x] Rust (`cargo test`), driven by `fixtures/` where possible: still lifes, oscillators (blinker period 2, pulsar period 3), glider displacement, wrap-around vs dead-edge behavior at corners, rule parsing (valid/invalid cases), a few non-Life rules (HighLife `B36/S23`, Seeds `B2/S`), stamp with rotation/flip.
  - [x] TS (Vitest) against the WASM build: the interface contract, string/error passing, memory views staying valid across resize, serialize → deserialize round-trip.
  - [x] Differential test: the WASM engine and the TS reference stepper agree on random grids under both boundary conditions over many generations.
- [x] Benchmarks (`pnpm bench`) timing N generations on 256², 512² and 1024² random grids for (a) native Rust, (b) WASM in Node, (c) the TS reference stepper. Use a plain timing binary with `std::time::Instant`, not a benchmark crate. Record the baseline in DEVLOG.md.

**Done when:** all tests pass; the engine crate has zero dependencies and `unsafe` exists only in the boundary module; `src/engine/` passes the no-DOM type check; the benchmark baseline is recorded.

**Blog angle:** "Designing a CA engine that won't need a rewrite: halos, lookup tables and flat buffers", and "Writing my first Rust as a TypeScript developer, with an AI pair."

---

## Phase 2 — 2D playground page

**Goal:** the core user experience from the original spec.

- [x] Canvas renderer (ImageData + scaled `drawImage`), plus grid lines when zoomed in. Uses theme colors for alive/dead cells.
- [x] Engine controller connecting engine ↔ renderer ↔ UI store, with a rAF loop and a steps-per-second accumulator. The renderer reads cells straight from the WASM memory view (no copying).
- [x] Controls:
  - [x] Start/stop and single step
  - [x] Speed dropdown (e.g. 1, 5, 10, 30, 60 steps/s, Max)
  - [x] Dimensions dropdown (e.g. 32², 64², 128², 256², 512², plus custom W×H). Resizing keeps the existing pattern centered.
  - [x] Boundary condition dropdown (dead / wrap)
  - [x] A third boundary, `clamp`: cells beyond the edge copy the nearest edge cell (added after the phase, on request)
  - [x] Rule input: a text field with a presets dropdown (Life, HighLife, Seeds, Day & Night `B3678/S34678`, Maze `B3/S12345`, Replicator `B1357/S1357`) and inline validation errors
  - [x] Randomize (with density slider) and Clear
  - [x] Live readout: generation and population
- [x] Mouse: click to toggle a cell; click-and-drag to paint (the drag sets cells to the state of the first cell's opposite, so you can paint or erase). Editing only while paused.
- [ ] Touch: tap toggles a cell. Layout stacks the controls under the grid on narrow screens. (Implemented with Pointer Events and checked in a narrow Chrome frame; still needs a check on a real phone.)
- [x] Keyboard shortcuts: Space (play/pause), N/→ (step), R (randomize), C (clear). List them in a small help popover.
- [x] Settings persist in `localStorage` (wrapped in try/catch).

**Done when:** everything in the original spec items 1–6 works on desktop Chrome/Firefox/Safari; a 256² grid runs smoothly at 60 steps/s; the page loads and toggling works on a phone.

**Blog angle:** "Rendering a million cells at 60 fps in Canvas 2D."

---

## Phase 3 — Import, export and sharing

**Goal:** patterns move in and out of the site easily, including links into blog posts.

- [ ] RLE in Rust (`crates/engine/src/formats/rle.rs`; decided in phase 1). Phase 1 already reads the header, `#` comments, 2-state run lengths and Golly `:T`/`:P` bounded-grid suffixes. Still to do: the **writer** (line wrapping at 70 chars, app-specific `#C` lines for anything RLE can't express) and **multi-state** symbols (`.`, `A`–`X`, `pA`…), parsed now even though only 2 states render, so phase 6 has them ready. Golly has no equivalent of the `clamp` boundary: the writer records it in an app-specific `#C` line (with a `:P` suffix, the closest thing Golly can open), and the reader restores it from that line. The TS side already gets parsed RLE through `EngineModule.parseRle`.
- [ ] Round-trip tests: parse → write → parse gives identical state. Include real-world RLE samples with comments and odd whitespace.
- [ ] CSV export and import (integers, rows = lines), in Rust next to RLE.
- [ ] UI: "Download" menu (RLE, CSV, PNG snapshot); "Import" via file picker, drag-and-drop onto the grid, and pasting RLE text into a dialog. Importing a pattern larger than the grid asks whether to resize.
- [ ] Shareable URL: the serialized state compressed (e.g. with the browser's built-in `CompressionStream`, or a tiny well-known library if needed) and base64url-encoded in the hash. "Copy link" button. Opening the link restores the exact configuration, paused.
- [ ] Optional `?embed=1` mode: a minimal UI (grid + play/pause) for embedding in an iframe on the personal blog.

**Done when:** a Gosper glider gun pasted as RLE from LifeWiki loads and runs correctly; exported RLE re-imports identically; Golly can open our exported RLE; a copied link restores state in a fresh browser.

**Blog angle:** "The RLE format: how the Life community has shared patterns for decades."

---

## Phase 4 — Pattern library and placement

**Goal:** the sidebar from the original spec (item 7).

- [ ] Pattern library in `patterns/`: RLE text plus metadata (name, category such as still life / oscillator / spaceship / gun / methuselah, period, rule it belongs to, source/attribution). Start with roughly 20 classics: block, beehive, loaf, blinker, toad, beacon, pulsar, pentadecathlon, glider, LWSS/MWSS/HWSS, R-pentomino, acorn, diehard, Gosper glider gun, Simkin glider gun.
- [ ] A test for every library pattern verifying its claimed behavior (still lifes don't change; oscillators return after their period; spaceships reappear shifted after their period). This catches mistyped RLE.
- [ ] Sidebar UI: categories, search, small preview thumbnail per pattern. Patterns for a different rule than the current one are labeled as such.
- [ ] Placement mode (paused only): selecting a pattern shows a translucent ghost under the cursor; R rotates, F flips, click stamps it, Esc cancels. On touch, tap places it at the tapped cell.
- [ ] Record pattern sources and licenses in `patterns/README.md`.

**Done when:** every library pattern passes its behavior test; placing, rotating and flipping work; placement is disabled while running.

**Blog angle:** "Testing a pattern library with the patterns' own physics."

**🎉 First public release after this phase.**

---

## Phase 5 — Performance pass I

**Goal:** bigger grids, smooth UI, and measurements to justify later work.

- [ ] Profile at 1024² and 2048². Record results in DEVLOG.md.
- [ ] Drawing large grids: at 2048×1024 on Max speed, 5% of frames take 33 ms (stepping plus filling 2 million pixels on the main thread). The Worker move and/or a cheaper fill should fix it; measure before and after.
- [ ] Scaled-down grids (more cells than pixels) are drawn with image smoothing, which averages cells into grey. Revisit once zoom and pan exist.
- [ ] Find out why the WASM build runs ~10–15% faster than native Rust in the phase 1 baseline (see DEVLOG) before optimizing; the answer may point at the real bottleneck.
- [ ] Population is counted on demand (a full scan). If profiling shows it matters, keep a running count in the stepper and edits instead.
- [ ] Shrink the `.wasm` (107 KiB, 41 KiB gzipped after phase 1, mostly string formatting for error messages): try `opt-level = "s"` outside the hot loop, `wasm-opt`, or leaner error formatting. Measure load time before and after.
- [ ] Move the engine (the WASM instance) into a **Web Worker** behind the same engine interface (a proxy implementation). Transfer frames with transferable buffers or a `SharedArrayBuffer` (the latter needs COOP/COEP headers, so document what that requires on Cloudflare before choosing it).
- [ ] Optimize the Rust stepper based on the profile (e.g. running neighbor sums, skipping inactive regions). Keep every optimization behind the tests, including the differential test against the TS reference stepper.
- [ ] Measure the JS ↔ WASM boundary cost per frame (calls, view re-creation, `ImageData` fill) separately from stepping time; at small grids it may dominate.
- [x] Zoom (wheel, trackpad pinch, `+`/`−`/`0`, panel buttons) and pan (middle-button drag, Shift+drag, or any drag while running). Done early, after phase 2, to explore Replicator patterns at readable sizes.
- [ ] Two-finger pinch zoom and pan on touch screens (phones can use the zoom buttons and one-finger drag while running for now).
- [ ] Optional `/bench` page that runs the benchmark in the browser and shows generations per second.

**Done when:** a 1024² grid runs without UI jank; before/after numbers are in DEVLOG.md.

**Blog angle:** "Profiling a cellular automaton: what actually made it faster."

---

## Phase 6 — Rule system expansion (multi-state and custom rules)

**Goal:** go beyond B/S, up to letting the user define essentially any rule. Ordered from simplest to most general. Each step is a new parser in the registry, not a stepper rewrite.

- [ ] **Neighborhood suffixes** on B/S rules: `V` for von Neumann (needs the von Neumann topology; check whether phase 7 should come first for this item).
- [ ] **Generations rules** (multi-state, `B2/S/C3` style, e.g. Brian's Brain): renderer palettes for N states; multi-state RLE fully wired.
- [ ] **Isotropic non-totalistic rules** (Hensel notation, e.g. `B2-a/S12`): the rule depends on the *shape* of the live neighbors, not just how many there are. Compile to a 512-entry table.
- [ ] **MAP rules** (the Golly/LifeViewer format: a base64-encoded 512-bit table). This is fully general for 2-state Moore rules. Every rule above can also be exported as a MAP string.
- [ ] **Visual rule editor**: shows the neighborhood configurations (grouped by symmetry so there are 102 classes instead of 512 cases) and lets the user click which ones produce a live cell. It outputs a MAP or Hensel string, so rules created in the editor are shareable like any other rule.
- [ ] **Code rules**: the user writes a small JavaScript function `(cellState, neighborStates) → nextState`. It runs in a sandboxed Worker. Where the state space is small enough (2-state Moore = 512 inputs; multi-state totalistic = states × counts), the app enumerates every input once and compiles the function into a lookup table, so it runs as fast as a built-in rule. Code from a shared link or imported file never runs without an explicit "Run this code?" confirmation.
- [ ] Expose raw lookup-table rules to TypeScript (Rust already has `CompiledRule::from_table` and `Simulation::set_compiled_rule` since phase 1). Decide how a table rule is serialized, since `SimulationState.rule` is a string today (probably as its MAP string).

**Done when:** each rule family has parser tests plus at least one known-pattern behavior test; a rule made in the editor round-trips through a shared URL.

**Blog angle:** "Every 2-state cellular automaton is a 512-bit number" — plus a separate post on rule notations.

---

## Phase 7 — Cell topologies (hexagonal and more)

**Goal:** choose the shape of the cell.

- [ ] **Hexagonal grid**: store it in the same rectangular array using **axial coordinates** (the approach Golly uses), so the hex neighborhood is just a fixed set of 6 offsets. The renderer skews or offsets rows to draw real hexagons. Support the `H` rule suffix (e.g. `B2/S34H`).
- [ ] Hex-aware hit-testing (pointer → cell) and hex rendering for both zoomed-in (polygons) and zoomed-out (pixels) views.
- [ ] Decide how each boundary condition works on a hex grid; record it in DECISIONS.md.
- [ ] **von Neumann** square topology (if not already done in phase 6).
- [ ] Optional: **triangular** cells (neighbors depend on whether the triangle points up or down — the first topology with per-cell neighbor lists).
- [ ] Topology selector in the UI. Patterns and rules declare which topology they need; the app warns about mismatches.

**Done when:** known hex patterns behave correctly under hex rules in tests; clicking hexes hits the correct cell at all zoom levels.

**Blog angle:** "Life on a honeycomb."

---

## Phase 8 — Performance pass II: low-level Rust/WASM experiments

**Goal:** push the Rust engine further with techniques that need low-level control, and measure each one. (The engine has been Rust since phase 1; this phase is about squeezing it.)

- [ ] **SIMD**: build with the WASM `simd128` target feature and vectorize the stepper (portable `core::arch::wasm32` intrinsics or auto-vectorization-friendly loops). Check browser support and keep a non-SIMD build as a fallback if needed.
- [ ] **Bit-packed stepper** for 2-state rules (64 cells per `u64`, neighbor counts with bitwise adders, "SWAR"), as a separate stepper chosen automatically when the rule allows it. Must pass the same fixtures and differential tests.
- [ ] **Multi-threading** investigation: WASM threads need `SharedArrayBuffer` (COOP/COEP headers) and currently a more complex Rust toolchain setup. Write up the cost and decide whether it's worth it; record in DECISIONS.md.
- [ ] Benchmark every variant against the phase 1 baseline and the TS reference stepper across grid sizes, natively and in the browser. Record everything in DEVLOG.md.
- [ ] Debug toggle (e.g. on `/bench`) to force a specific stepper variant.

**Done when:** every variant passes the full test suite; benchmark results are documented; variants are enabled only where they're actually faster.

**Blog angle:** "Same automaton, three steppers: naive TypeScript vs Rust/WASM vs SIMD and bit-packing, measured."

---

## Phase 9 — Unbounded ("infinite") grids

**Goal:** patterns that grow forever.

- [ ] Chunked sparse grid (in the Rust engine): a hash map of fixed-size tiles that are allocated when activity reaches them and freed when they die out. Implements the engine interface; the boundary concept doesn't apply to it.
- [ ] Viewport rendering for an unbounded plane (pan/zoom without limits, "fit pattern" button).
- [ ] **HashLife** (memoized quadtree, in Rust) as a separate engine for huge generation jumps (step 2ⁿ generations at once). Show the generation count in a large-number format.
- [ ] A new route `/infinite` (or a mode toggle on `/2d`; decide and record why).

**Done when:** a glider gun runs for 10⁶+ generations in HashLife with correct population counts versus known values; memory use stays bounded while the gun's output streams away.

**Blog angle:** "HashLife explained: computing the far future by remembering the past."

---

## Phase 10 — 3D automata

**Goal:** a `/3d` page.

- [ ] 3D grid in the engine (same principles: flat array, halo, topology = 26-neighbor Moore / 6-neighbor von Neumann, lookup-table rules). 3D rule notation (e.g. `B5/S45` style and the common "survive/born/states/neighborhood" 3D notation); research and record in DECISIONS.md which notation to adopt.
- [ ] Three.js renderer using `InstancedMesh` (one draw call for all live cells), orbit controls, and optionally coloring by state or age.
- [ ] Editing in 3D: a movable slice plane where the user edits a 2D layer with the existing 2D tools; pattern stamping onto the active slice.
- [ ] 3D import/export format (decide and document; probably a simple JSON or a layered RLE).
- [ ] Performance: the engine runs in a Worker from the start; decide whether rendering needs only the surface cells.
- [ ] Small-screen notice: 3D is desktop-only.

**Done when:** a 64³ grid runs and renders smoothly on a mid-range laptop; slice editing works.

**Blog angle:** "Cellular automata in three dimensions: rendering and editing a voxel world."

---

## Floating tasks (can slot in after Phase 4)

- [ ] `/1d` page: elementary cellular automata (Wolfram rules 0–255), drawn as a space-time diagram, plus totalistic 1D rules. A quick, very visual page and an easy blog post (Rule 30, Rule 110).
- [ ] Landing page with live mini-demos linking to each page.
- [ ] Event analytics (e.g. "pattern placed", "link shared") if Cloudflare Web Analytics proves too coarse. Candidates: GoatCounter or Umami; record the choice in DECISIONS.md.
- [ ] Custom domain.
- [ ] Accessibility pass (keyboard-operable controls, labels, reduced-motion setting).
