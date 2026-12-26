# CLAUDE.md — Cellular Automata Playground

This file is the standing brief for Claude Code. Read it fully at the start of every session, then read `docs/ROADMAP.md` to find the current phase.

## What we are building

A website where people experiment with cellular automata (CA). The core experience is a single "playground" page: a grid the user can edit, run, pause, speed up, resize, and configure (rule, boundary condition, later cell shape), plus import/export of patterns. Over time the site grows into several pages (2D, 1D, 3D, unbounded/infinite, etc.).

It is a non-commercial side project that will grow in small steps and feed a technical blog (published elsewhere — the blog is **not** part of this site). Correctness, clear architecture, and measurable performance matter more than feature count.

**There is no backend.** The site is static files served by Cloudflare. All simulation runs client-side, in the visitor's browser: the engine is Rust compiled to WebAssembly, called from the page (main thread first, a Web Worker later). Node and the native Rust toolchain are used only on the developer's machine and in the Cloudflare build, for building, testing and benchmarking.

The owner (Ahmad) is a full-stack developer with a math background. Development is AI-first: you write most of the code; he reviews. Explain non-obvious decisions briefly, in plain terms.

**Learning Rust is an explicit project goal.** Ahmad does not know Rust yet; the project is partly a demonstration that an unfamiliar, demanding language is workable with AI. So:
- Write idiomatic, safe Rust. Every `unsafe` block needs a `// SAFETY:` comment explaining why it is sound, and should be kept as small as possible (ideally confined to the WASM boundary).
- When a Rust concept first appears in a change (ownership/borrowing, lifetimes, traits, `Result`/`?`, slices, `unsafe`, the WASM memory model…), explain it in two or three plain sentences in your summary. Don't re-explain it every time.
- Prefer clear code over clever code; this is code someone is learning from.

## Tech stack (decided)

| Concern | Choice | Notes |
|---|---|---|
| Engine | Rust (stable), compiled to `wasm32-unknown-unknown` | Built with plain `cargo`. No wasm-pack. No wasm-bindgen unless a plan justifies it. Zero crates by default. |
| Other code | TypeScript (strict mode) | UI, render, formats, the engine interface and its WASM wrapper. No `any` without a comment explaining why. |
| Build/dev | Vite | Loads the `.wasm` file produced by cargo. |
| UI | React + React Router | React is for controls, layout and routing **only**. |
| UI state | A tiny store on React's built-in `useSyncExternalStore` | Settings such as rule, speed, dimensions. Never per-cell data. No state library. |
| Styling | Plain CSS / CSS Modules | No CSS framework unless we agree to add one. |
| 2D rendering | Canvas 2D (WebGL later if profiling demands it) | |
| 3D rendering | Three.js, added in the 3D phase | |
| Tests | `cargo test` (engine), Vitest (TS) | Engine code must be covered by tests. |
| Lint/format | Biome (TS), `cargo clippy` + `rustfmt` (Rust) | Biome is a single dependency-free package replacing ESLint + Prettier. |
| Package manager | pnpm | Chosen for its supply-chain defaults; see below. |
| Hosting | Cloudflare Workers with Static Assets (free tier), SPA mode | Built and deployed by Cloudflare's Git integration (Workers Builds). No GitHub Actions. |
| Analytics | Cloudflare Web Analytics (cookie-less, free) | Production builds only. |

### Dependencies and supply chain

Development happens directly on the host (no container — decided, see `docs/DECISIONS.md`). We keep the dependency surface small with measures that cost nothing:

- **Do not add a dependency** (npm package or Rust crate) without stating in your plan what it is for and why the platform or existing code can't do it. The engine crate should stay at zero dependencies.
- Exact versions only (`saveExact` in `pnpm-workspace.yaml`), and the lockfile is always committed. Use `pnpm install --frozen-lockfile` when nothing is meant to change.
- pnpm's default of **not running dependency install scripts** stays on. If a package truly needs its build script, allowlist it explicitly and record why.
- A **release-age cooldown** (`minimumReleaseAge`, 7 days) so freshly published — and possibly compromised — versions are never installed.
- Never upgrade dependencies as a side effect of another task. Upgrades are their own commit, and the lockfile diff is worth a look.

## Architecture rules (the important part)

The codebase has these layers. Dependencies point **downward only**.

```
crates/
  engine/      Rust crate: the simulation, plus pattern text formats (RLE, later CSV) in its `formats` module. No I/O, no browser APIs. Compiled to WASM for the site and run natively for tests and benchmarks.
src/
  engine/      TypeScript: the Engine interface, its serializable state type, and the WASM-backed implementation (loads the module, wraps its exports). Nothing else in src/ touches the WASM module.
  formats/     TypeScript format code that needs browser APIs, e.g. URL encoding with CompressionStream. Pattern text formats (RLE, CSV) live in Rust. May depend on engine types.
  render/      Draws engine state to a canvas (2D now, Three.js later). Knows nothing about React.
  ui/          React components, pages, routing, stores. Talks to the engine through a controller, never touches cells in render loops.
  patterns/    Built-in pattern library (RLE text + metadata).
fixtures/      Language-neutral test fixtures (RLE patterns plus expected outcomes), shared by Rust and TS tests.
```

Layer rules are enforced by tooling, not just by convention: `src/engine/` and `src/formats/` are type-checked with their own `tsconfig` that excludes the DOM type library, and Biome's restricted-imports rule stops them from importing React or `src/ui/`.

Pattern text formats (RLE, CSV) are parsed and written in Rust (`crates/engine/src/formats/`), so native tests, WASM tests and the UI share one parser; see `docs/DECISIONS.md`. Inside the crate, the simulation modules never depend on `formats`.

### Engine design constraints

These exist so that later phases (multi-state, hex cells, custom rules, Web Workers, unbounded grids, 3D) do not force a rewrite. Respect them even when a phase does not need them yet.

1. **Cell storage:** flat byte buffers (`Vec<u8>` in Rust), row-major, with **double buffering** (read from current, write to next, swap). One byte per cell so up to 256 states are possible from day one, even though phase 1 only uses 0/1.
2. **States are integers.** 0 is always "dead/empty". Never encode state as booleans anywhere in the engine API.
3. **Separate concepts, separate modules.** Each of these is its own abstraction (Rust module) with its own tests:
   - **Grid** — dimensions and the cell buffers.
   - **Topology** — the cell shape and the neighbor list each cell has (square-Moore first; von Neumann, hexagonal and others later). A topology describes neighbors as offsets; the rule never hard-codes "8 neighbors".
   - **Boundary condition** — what lies beyond the edge: `dead` (fixed 0) and `wrap` (torus) in phase 1, `clamp` (copy the nearest edge cell) since; `reflect` and possibly `alive`/fixed later. Boundary logic lives in **one** place. The preferred technique is a **halo (ghost-cell) border**: allocate the buffer with a margin, fill the margin from the boundary rule before each step, and keep the inner loop branch-free.
   - **Rule** — maps (current state, neighborhood) → next state. Rules are parsed from strings by a rule parser registry, so new rule families plug in without touching the stepper.
4. **Rules compile to lookup tables where possible.** An outer-totalistic rule becomes a table indexed by (state, live-neighbor count). Later, a fully general 2-state Moore rule becomes a 512-entry table indexed by the 9-bit neighborhood. The stepper's hot loop does table lookups, not string or branch logic. The engine also accepts a **raw lookup table** directly, so tables built outside the engine (e.g. phase 6's user-written code rules) need no special path.
5. **The engine owns edits.** Toggling a cell, setting a cell, randomizing, clearing and **stamping a pattern at (x, y)** (with optional rotation/flip) are engine operations, so the UI, the importer, and the future pattern sidebar all share one code path. A stamp overwrites the whole rectangle it covers (dead cells included) and always wraps around the grid edges, whatever the boundary condition.
6. **Simulation state is serializable.** Grid size, topology, boundary, rule string, generation count and cells can be fully captured and restored. This underpins import/export, URL sharing, and moving the engine into a Worker.
7. **One engine interface.** A TypeScript interface in `src/engine/` (create/resize, `step(n)`, edit operations, read cells, serialize). The WASM-backed implementation is the first; a Worker-backed proxy will implement the same interface later. The UI depends only on the interface.
8. **A naive TypeScript reference stepper exists for tests only.** It is deliberately simple and obviously correct, never optimized, and never shipped to users. Tests compare it with the Rust engine on random grids (differential testing), and benchmarks use it as the TS baseline.

### The WASM boundary

- Use plain `extern "C"` exports (`#[unsafe(no_mangle)] pub extern "C" fn …`) taking and returning numbers and pointers. Strings (rule text, error messages) cross as UTF-8 bytes in WASM memory, encoded and decoded by the TS wrapper.
- **No per-step copying.** JS calls `step(n)` once per frame and reads cells through a `Uint8Array` view over WASM memory at the pointer the engine reports.
- WASM memory can grow (e.g. on resize), and growing it invalidates existing `Uint8Array` views over it. The wrapper must re-create views after any call that can allocate. Never cache a view across such calls.
- All `unsafe` code lives in the boundary module of the crate; the simulation modules are safe Rust.
- The release build uses `panic = "abort"`, so a Rust panic kills the whole WASM instance. Exports validate every input and report errors as return codes; engine code returns `Result` for anything a user can get wrong and never panics on user input.

### Rendering notes

- For large grids, write cells into an `ImageData` buffer at one pixel per cell on an offscreen canvas, then `drawImage` it scaled up with image smoothing turned off. Draw grid lines only when zoomed in far enough for them to be visible.
- The run loop uses `requestAnimationFrame` with a time accumulator to honor "steps per second". At high speeds, run several steps per frame and render once.
- Mouse/touch coordinates map to cells through a single function owned by the renderer (this will matter for hexagonal cells).

### UI notes

- Desktop-first. The 2D playground should be usable on a phone (layout doesn't break; tapping toggles a cell), but we make no promises about advanced mobile interactions. The 3D pages are desktop-only, with a polite notice on small screens.
- Editing with the mouse is allowed while paused. Pattern placement is only allowed while paused.

## File formats

- **RLE** is the primary pattern format (the Life community standard used by Golly and LifeWiki). Support the header `x = <w>, y = <h>, rule = <rule>`, `#` comment lines, and multi-state RLE (`.`, `A`–`X`, `pA`…) for later phases. Golly's bounded-grid suffix on the rule maps to our boundary conditions: `:T<w>,<h>` = wrap (torus), `:P<w>,<h>` = dead edges. Anything RLE cannot express (e.g. clamp or reflective boundaries) goes in a `#C` comment line with a clear app-specific prefix, and import must tolerate those lines being missing.
- **CSV** of state integers (one row per line) as a simple raw export. Dimensions come from the row and column counts.
- **URL sharing**: the full simulation state, compressed and encoded into the URL hash, so a blog post can link to an exact configuration.

## Working agreement

1. **One phase at a time.** Work only on the phase or task Ahmad asks for. If you spot something for a later phase, note it in `docs/ROADMAP.md` under that phase instead of building it.
2. **Plan before coding** for any task larger than a small fix: list the files you'll touch, the interfaces you'll add or change, and how you'll test it. Then implement.
3. **Engine work is test-first.** Use known CA behavior as fixtures: a blinker has period 2; a block is still; a glider moves (1, 1) every 4 generations; a Gosper glider gun has period 30; wrap-around keeps population counts that dead edges don't. Put pattern fixtures in `fixtures/` as data (RLE plus expected result) so they are readable without knowing Rust and shared by both test suites.
4. **Before each commit**, run `pnpm check` (typecheck, lint and all tests, Rust and TS). It must pass. There is no CI; the Cloudflare build runs the same checks and refuses to deploy if they fail, but that is the last line of defense, not the first.
5. **Small commits** with conventional-commit style messages (`feat(engine): …`, `fix(render): …`, `test: …`, `docs: …`).
   - **Branch workflow:** never commit to `main`. Each task gets its own branch off an up-to-date `main` (e.g. `phase-1/engine-core`, `docs/...`), which is pushed to GitHub and merged there by Ahmad, so every change has an online record. Commit or push only when asked; never merge.
6. **Keep docs current.**
   - Tick items off in `docs/ROADMAP.md` as they are completed.
   - Record significant decisions in `docs/DECISIONS.md` (date, decision, alternatives considered, why). One short entry each.
   - Append notable findings to `docs/DEVLOG.md`: benchmarks with numbers, bugs that taught something, surprising CA behavior, Rust lessons learned. This file is raw material for blog posts, so include concrete numbers and before/after comparisons.
7. **Don't deviate from this architecture silently.** If a constraint above seems wrong for the task at hand, stop and explain the trade-off before changing course.
8. Don't commit secrets. The analytics token is read from an environment variable at build time.

## Commands

These are set up in phase 0. Keep this list accurate if scripts change.

- `pnpm dev` — build the WASM engine, then start the local dev server
- `pnpm build` — production build (WASM + site) to `dist/`
- `pnpm build:wasm` — compile `crates/engine` to WASM only
- `pnpm preview` — serve the production build locally
- `pnpm test` — `cargo test` plus Vitest, once; `pnpm test:watch` for Vitest watch mode
- `pnpm typecheck` — `tsc` over the three environment tsconfigs (core, app, node)
- `pnpm lint` — Biome check, `cargo clippy`, `cargo fmt --check`; `pnpm format` to fix formatting
- `pnpm check` — typecheck + lint + test; run before every commit
- `pnpm bench` — engine benchmarks: native Rust, then WASM vs. the TS reference stepper in Node
- Deployment is automatic: pushing to `main` triggers a Cloudflare Workers Build.
