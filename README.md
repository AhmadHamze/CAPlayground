# Cellular Automata Playground

A website for experimenting with cellular automata: edit a grid, pick a rule, and watch patterns evolve. Everything runs in the browser. The simulation engine is written in Rust and compiled to WebAssembly; the UI is React + TypeScript.

A non-commercial side project, built in small steps. See [the roadmap](docs/ROADMAP.md) for where it's going.

## Prerequisites

- **Node.js 24+** (see `.nvmrc`)
- **pnpm**: run `corepack enable pnpm` once (or `npm install -g pnpm` on Node 25+). The exact version is pinned in `package.json` and selected automatically.
- **Rust** via [rustup](https://rustup.rs). The first `cargo` run in this repo installs the pinned toolchain and the WebAssembly target from `rust-toolchain.toml`.
- **VS Code** (optional): install the recommended extensions (Biome, rust-analyzer). The workspace settings in `.vscode/` format on save with Biome and turn Prettier off for this project.

## Getting started

```sh
pnpm install
pnpm dev        # builds the WASM engine, then starts the dev server
```

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | Build the WASM engine, then start the dev server |
| `pnpm build` | Production build (WASM + site) into `dist/` |
| `pnpm preview` | Serve the production build locally |
| `pnpm build:wasm` | Compile `crates/engine` to WASM only |
| `pnpm test` | Rust tests, then TypeScript tests (`pnpm test:watch` for watch mode) |
| `pnpm typecheck` | Type-check all TypeScript (three environments, see `docs/DECISIONS.md`) |
| `pnpm lint` | Biome, clippy and rustfmt checks (`pnpm format` fixes formatting) |
| `pnpm check` | typecheck + lint + test; run before every commit |

## Project layout

```
crates/engine/   Rust simulation engine (compiled to WASM)
src/engine/      TypeScript engine interface and WASM wrapper
src/formats/     Pattern formats (RLE, CSV, URL)
src/render/      Canvas rendering
src/ui/          React pages and components
src/patterns/    Built-in pattern library
fixtures/        Test fixtures shared by Rust and TypeScript tests
docs/            Roadmap, decisions, dev log, deployment guide
```

Each folder has a README with its rules. Architecture and working rules are in [CLAUDE.md](CLAUDE.md).

## Docs

- [Roadmap](docs/ROADMAP.md)
- [Decisions](docs/DECISIONS.md)
- [Dev log](docs/DEVLOG.md)
- [Deploying to Cloudflare](docs/DEPLOY.md)
