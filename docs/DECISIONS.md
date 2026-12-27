# Decisions

One short entry per significant decision: date, decision, alternatives considered, why. Newest at the bottom.

---

### 2026-11-29 — Stack

**Decision:** React + React Router + Vite + TypeScript (strict) for the site; Canvas 2D for rendering (Three.js later for 3D); Cloudflare Workers with Static Assets for hosting; Cloudflare Web Analytics.
**Alternatives:** a framework with server rendering (Next.js, Remix/React Router framework mode); Svelte or plain DOM.
**Why:** the site is a client-side tool with no backend, so server rendering adds nothing. React is limited to controls, layout and routing; everything performance-sensitive bypasses it. Cloudflare's free tier covers hosting, builds and cookie-less analytics.

### 2026-11-29 — Rust engine from day one

**Decision:** the simulation engine is written in Rust and compiled to WebAssembly from phase 1. A deliberately naive TypeScript stepper exists only in tests, to check the Rust engine against and as a benchmark baseline.
**Alternatives:** a TypeScript engine first, with a Rust/WASM engine added later only if profiling showed TypeScript was too slow (the original plan).
**Why:** learning Rust, and showing that an unfamiliar, demanding language is workable with AI, is a project goal. Writing the engine once avoids maintaining two implementations. The engine's design (flat byte buffers, lookup tables, a small interface) suits WASM well: one call per frame, cells read from WASM memory without copying.

### 2026-11-29 — No wasm-pack, no wasm-bindgen

**Decision:** build with plain `cargo build --target wasm32-unknown-unknown`, export `extern "C"` functions, and write the small TypeScript wrapper by hand.
**Alternatives:** wasm-pack + wasm-bindgen (the classic toolchain).
**Why:** the engine interface takes and returns numbers and buffer pointers, which raw exports handle directly. The working group behind wasm-pack was wound down in 2025. Fewer tools means fewer dependencies and nothing hidden between the Rust code and the JS that calls it.

### 2026-11-29 — pnpm over npm

**Decision:** pnpm, pinned via `packageManager`, with a 7-day `minimumReleaseAge`, `saveExact`, and dependency build scripts blocked (`strictDepBuilds`, the default, fails the install on any unreviewed build script).
**Alternatives:** npm with `ignore-scripts=true` and `--before`.
**Why:** pnpm has the safer defaults built in and a first-class release-age cooldown; most malicious package versions are caught and pulled within days.

### 2026-11-29 — Biome over ESLint + Prettier

**Decision:** Biome for TypeScript linting and formatting; `cargo clippy` and `rustfmt` for Rust. Markdown is excluded from Biome so doc diffs stay readable.
**Alternatives:** ESLint + Prettier.
**Why:** Biome is a single package with no dependency tree, versus hundreds of transitive packages. It has a restricted-imports rule for the layer boundaries.

### 2026-11-29 — No state library

**Decision:** UI settings live in a small store built on React's `useSyncExternalStore`.
**Alternatives:** Zustand.
**Why:** our settings store is a few dozen lines; the built-in hook does what Zustand would do for us here, with one dependency fewer.

### 2026-11-29 — No GitHub Actions; Cloudflare Workers Builds deploys

**Decision:** Cloudflare's Git integration builds and deploys on push to `main`. Its build command runs `pnpm check` before `pnpm build`, so a failing check blocks the deploy. Checks run locally before each commit.
**Alternatives:** GitHub Actions CI plus a deploy step with a Cloudflare API token as a GitHub secret.
**Why:** a single developer gains little from separate CI. This keeps the setup to one service and no API token in GitHub. Preview builds on non-production branches give the same checks on every pushed branch.

### 2026-11-29 — Development on the host, no container

**Decision:** develop directly on the host machine, relying on the dependency measures above.
**Alternatives:** a Docker/Podman dev container to isolate `pnpm install`.
**Why:** containers don't fully isolate (shared kernel; malware can write files in the mounted project that later run on the host, such as git hooks). More importantly, the same machine already installs npm and Ruby packages for other work, so hardening only this project barely changes the overall risk. Not worth the friction.

### 2026-11-29 — Three tsconfigs, one per environment

**Decision:** `tsconfig.core.json` (`src/engine`, `src/formats`: Web Worker types, no DOM), `tsconfig.app.json` (the rest of `src`: DOM), `tsconfig.node.json` (config, scripts, tests: Node). `pnpm typecheck` runs all three; `tsconfig.json` is a permissive editor-only config.
**Alternatives:** a single tsconfig with an ESLint/Biome rule against DOM globals; TypeScript project references (`tsc -b`).
**Why:** leaving the DOM types out turns any use of `document` or `window` in engine code into a type error, which is stricter than a lint rule. Project references require each project to list every file it touches, which breaks as soon as a test imports engine source.

### 2026-11-29 — No @vitejs/plugin-react

**Decision:** Vite compiles JSX itself; we don't use the React plugin.
**Alternatives:** `@vitejs/plugin-react` for React Fast Refresh.
**Why:** without it, editing a component reloads the page instead of patching it in place, which is acceptable for this app. The plugin brings Babel and its dependency tree. Revisit if reloads get annoying.

### 2026-11-29 — Rust in the Cloudflare build: install rustup in the build command

**Decision:** `scripts/cloudflare-build.sh` installs a minimal rustup when `cargo` is missing; `rust-toolchain.toml` then fetches the pinned toolchain and the WASM target.
**Alternatives:** commit the built `.wasm` file, with a check that it's up to date.
**Why:** the Workers Builds image has no Rust (it does have `curl` and `build-essential`). Generated files in git drift out of date and bloat history. The cost is a toolchain download on every build (Cloudflare's build cache covers package-manager stores, not rustup), well within the 20-minute build limit and 3,000 free build minutes a month.

### 2026-11-29 — Wrangler only on Cloudflare's side

**Decision:** `wrangler` is not a project dependency; Cloudflare's default deploy command (`npx wrangler deploy`) fetches it during the build.
**Alternatives:** pin `wrangler` as a dev dependency.
**Why:** wrangler is large and pulls in many packages, and we never deploy from this machine. If we need it locally (e.g. to test the config), we'll revisit.

### 2026-12-06 — Pattern text formats (RLE, CSV) in Rust

**Decision:** RLE (and later CSV) is parsed and written in the Rust crate (`crates/engine/src/formats/`), exposed to TypeScript through WASM. `src/formats/` keeps only format code that needs browser APIs (URL encoding with `CompressionStream`).
**Alternatives:** parsers in TypeScript (`src/formats/`), as originally planned.
**Why:** the shared test fixtures are RLE files, so the Rust tests need an RLE reader anyway; a TypeScript one as well would mean two parsers that can disagree. With one parser, native tests, WASM tests and the UI read patterns identically. String parsing is also a low-risk way to learn Rust's iterators, `Result` and error types.

### 2026-12-06 — Stamp semantics

**Decision:** stamping a pattern overwrites the whole rectangle it covers (dead pattern cells clear the grid cells under them), and always wraps around the grid edges, even when the boundary condition is `dead`. A pattern larger than the grid in either dimension is rejected. Transforms are quarter turns clockwise with an optional left-right mirror applied first (the 8 symmetries of the square).
**Alternatives:** "or" mode (only set live cells, Golly's default paste mode); clipping at dead edges.
**Why:** overwriting makes a stamp predictable: what you see in the placement preview is exactly what the area will contain. Wrapping everywhere keeps one rule and leaves edge placement to the user. Easy to revisit; stamp logic lives in one engine function.

### 2026-12-06 — Engine API details (phase 1)

**Decision:**
- `clear` and `randomize` reset the generation counter to 0; single-cell edits and stamps don't.
- `resize` keeps content centered; when the size difference is odd, the extra cell is added on the right/bottom when growing and removed from the left/top when shrinking.
- Only state 1 counts as a live neighbor (ready for Generations rules, where dying states don't count); a cell in a state the current rule doesn't know dies.
- The generation counter crosses the boundary as an `f64` (exact to 2^53) rather than a 64-bit integer, which JavaScript would receive as a `BigInt`.
- Several engines can exist at once: each is a handle; JS must call `dispose()`.
- `SimulationState` (version 1) is a plain object with the cells as a `Uint8Array`, defined in TypeScript; encoding it into bytes or a URL is phase 3.
**Alternatives:** a single global engine in the module; `BigInt` generations; keeping generation on clear.
**Why:** each choice keeps the API predictable for the UI (a cleared or randomized grid is a fresh start) and avoids JS friction (`BigInt` doesn't mix with ordinary numbers), while leaving room for multiple simulations on one page (e.g. landing-page demos).

### 2026-12-06 — Fixture format: RLE with `#C test:` lines

**Decision:** shared test fixtures are ordinary RLE files with expectations in `#C test:` comment lines (`still`, `oscillator`, `spaceship`, `population`, `evolve`); bounded grids use Golly's `:T`/`:P` rule suffixes. Documented in `fixtures/README.md`.
**Alternatives:** JSON or TOML manifests next to the patterns.
**Why:** the Rust crate has no dependencies, so it couldn't parse JSON/TOML without writing a parser; it already parses RLE. The files stay valid RLE that Golly can open, and the expectations are readable without knowing Rust.

### 2026-12-12 — Playground architecture and behavior (phase 2)

**Decision:**
- The playground controller (`src/ui/playground/controller.ts`) is plain TypeScript in the UI layer: it owns the engine, the `requestAnimationFrame` loop and the edits, and publishes to two stores: saved **settings** and unsaved **live state** (running, generation, population, measured steps/s). React components only read stores and call controller methods.
- Live counters are published at most every 100 ms while running, so React doesn't re-render every frame and population isn't counted every frame.
- The rule field validates while typing through a new `EngineModule.checkRule` (ABI v3) and applies on Enter, blur or preset choice, so half-typed rules (e.g. `B36/S2` on the way to `B36/S23`) never run.
- First visit: 128² torus, Life, a random 30% soup, paused. Only settings are saved; grid contents are not (sharing comes in phase 3).
- Grid sides are capped at 2048 until zoom and pan exist (phase 5).
- Pointer Events for mouse and touch alike; the canvas has `touch-action: none`, so on a phone dragging on the grid draws instead of scrolling.
- The shortcut help uses the browser's native `popover` attribute.
**Alternatives:** the controller subscribing to the settings store instead of being called; applying rules as you type; a popover or dialog library.
**Why:** explicit method calls are easier to follow and test than reactions to store changes; the rest avoids surprises and dependencies.

### 2026-12-20 — A `clamp` boundary condition

**Decision:** a third boundary, `clamp`: each halo cell copies the visible cell nearest to it, found by clamping its coordinates into the grid (so the corners copy the corner cell). WASM code 2; ABI version 4. When `reflect` is added, it mirrors *around* the edge cell (the halo cell next to the edge copies the cell one step inside), because with a one-cell halo a mirror that *includes* the edge cell gives exactly the same halo as `clamp`.
**Alternatives:** the names `extend`, `edge` (numpy) or `replicate` (OpenCV); calling this `reflect`.
**Why:** "clamp to edge" is the name most web developers know (WebGL textures), and it describes the computation exactly. Keeping it apart from `reflect` means the two boundaries stay different, and stay correct, once neighborhoods are wider than one cell.

### 2026-12-26 — Zoom and pan, ahead of phase 5

**Decision:** the view is a zoom factor (1 = whole grid) plus the cell at the center of the canvas, owned by the renderer, with the geometry as pure functions in `src/render/layout.ts`. The canvas now always fills the stage; the renderer centers the grid inside it, outlines it, and draws only the visible cells (`drawImage` with a whole-cell source rectangle). Zoom goes from "whole grid" to 96 CSS px per cell; the center is kept in range so the grid can't be dragged out of view. Wheel and trackpad pinch zoom around the pointer; `+`/`−` and the buttons zoom 2× around the center. A drag pans when it uses the middle button, holds Shift, or happens while running (when it can't edit); otherwise it draws. Resizing the grid resets the view.
**Alternatives:** keeping the canvas the size of the grid and moving it with CSS transforms; storing the view as a pixel offset; a modifier-free "pan tool" toggle.
**Why:** one canvas the size of the stage keeps the cost of a frame independent of zoom (a 2048² grid at 96 px per cell would otherwise need an enormous canvas), and a center in cells survives window resizes and moves between screens unchanged. Pure functions keep the pointer-to-cell mapping (which every edit depends on) unit-testable in Node.

### 2026-12-27 — The rule text decides the topology

**Decision:** B/S rules accept Golly's `V` suffix for the 4-cell von Neumann neighborhood (`B13/S13V`, the parity rule). A compiled rule carries its topology, and the simulation reads it from there; `engine_create` and `rule_parse` no longer take a topology (ABI version 5). `SimulationState` still records the topology, and restoring rejects a state whose topology contradicts its rule.
**Alternatives:** keeping the topology as a separate setting next to the rule, with its own selector; a dedicated parser for a rule named "parity".
**Why:** in the community notation the neighborhood is part of the rule, so a separate setting could only repeat it or contradict it. It also lets saved settings, RLE headers and the rule field work unchanged, and makes every 4-neighbor B/S rule available, not just parity. Changing the rule keeps the grid as it is, which relies on all topologies needing the same halo (1); a test guards that.
