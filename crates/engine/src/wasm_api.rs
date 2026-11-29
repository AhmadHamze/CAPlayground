//! The WebAssembly boundary: every function JavaScript can call is defined here.
//!
//! Exports use the C calling convention (`extern "C"`) and take and return plain numbers,
//! which is all a WebAssembly function signature can express. Any `unsafe` code the engine
//! needs belongs in this module, never in the simulation modules.

/// Returns [`crate::ABI_VERSION`].
//
// `no_mangle` keeps the export named exactly `engine_abi_version` instead of a compiler-generated
// name. Since Rust 2024 it must be written `unsafe(no_mangle)`: two exports with the same name
// would clash, and the compiler can't check that for us. Every export in this file has a
// unique `engine_` name, so the promise holds.
#[unsafe(no_mangle)]
pub extern "C" fn engine_abi_version() -> u32 {
    crate::ABI_VERSION
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_the_crate_abi_version() {
        assert_eq!(engine_abi_version(), crate::ABI_VERSION);
    }
}
