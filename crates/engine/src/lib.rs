//! Cellular automata simulation engine.
//!
//! Pure simulation code: no I/O and no browser APIs. The same source is built two ways:
//! as a WebAssembly module for the website, and as a normal Rust library for native tests
//! and benchmarks.

pub mod boundary;
pub mod formats;
pub mod grid;
pub mod pattern;
pub mod rng;
pub mod rule;
pub mod simulation;
pub mod stepper;
pub mod topology;
pub mod wasm_api;

/// Version of the interface between this crate and its TypeScript wrapper
/// (`src/engine/wasm.ts`).
///
/// Bump it whenever an exported function is added, removed or changes meaning. The wrapper
/// refuses to run against a module whose version differs from the one it was written for,
/// so a stale `.wasm` file fails loudly instead of misbehaving.
pub const ABI_VERSION: u32 = 2;
