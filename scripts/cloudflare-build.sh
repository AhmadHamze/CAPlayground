#!/usr/bin/env bash
# Build command for Cloudflare Workers Builds (see docs/DEPLOY.md).
# Cloudflare has already run `pnpm install`. Its build image has no Rust, so install rustup
# first; rust-toolchain.toml then makes cargo fetch the pinned toolchain and WASM target.
set -euo pipefail

if ! command -v cargo >/dev/null 2>&1; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \
    | sh -s -- -y --profile minimal --default-toolchain none
  # shellcheck source=/dev/null
  source "$HOME/.cargo/env"
fi

# A failing check stops the build, so nothing is deployed.
pnpm check
pnpm build
