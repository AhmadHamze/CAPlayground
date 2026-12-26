//! The WebAssembly boundary: every function JavaScript can call is defined here.
//!
//! WebAssembly functions can only take and return numbers, so the API is shaped around them:
//! - An engine is a pointer (a "handle") to a heap-allocated [`Simulation`], created by
//!   [`engine_create`] and freed by [`engine_destroy`]. Parsed RLE works the same way.
//! - Text goes in as UTF-8 bytes that JavaScript writes into memory from [`engine_alloc`], and
//!   comes out as a pointer and a length that JavaScript decodes.
//! - Calls that can fail return [`OK`] or [`ERROR`]; after an error, [`engine_last_error_ptr`]
//!   and [`engine_last_error_len`] give the message. Nothing here panics on bad input: with
//!   `panic = "abort"`, a panic would kill the whole WebAssembly instance.
//!
//! # Safety contract
//!
//! Rust can't check pointers that arrive from JavaScript, so every export taking one is an
//! `unsafe fn`, and the caller (the TypeScript wrapper, `src/engine/wasm.ts`) promises:
//! - an engine handle is null or came from `engine_create` and hasn't been passed to
//!   `engine_destroy`; RLE and rule handles likewise for `rle_parse` / `rle_destroy` and
//!   `rule_parse` / `rule_destroy`;
//! - a `(ptr, len)` byte range has `len == 0` or was allocated by `engine_alloc(len)` and is
//!   not freed during the call.
//!
//! Null handles are reported as errors. Any other invalid pointer is undefined behavior.

use std::cell::RefCell;

use crate::boundary::Boundary;
use crate::formats::rle::{self, Rle};
use crate::pattern::{Pattern, Transform};
use crate::rule::{CompiledRule, parse_rule};
use crate::simulation::Simulation;
use crate::topology::Topology;

/// Return value of a call that succeeded.
pub const OK: i32 = 0;
/// Return value of a call that failed; see [`engine_last_error_ptr`].
pub const ERROR: i32 = 1;

thread_local! {
    /// Message of the most recent failed call. WebAssembly here is single-threaded, so this is
    /// effectively a global; `thread_local!` + `RefCell` is how Rust allows a mutable global
    /// without `unsafe`.
    static LAST_ERROR: RefCell<String> = const { RefCell::new(String::new()) };
}

/// Records an error message and returns [`ERROR`].
fn fail(message: impl ToString) -> i32 {
    LAST_ERROR.with(|e| *e.borrow_mut() = message.to_string());
    ERROR
}

// ----- Helpers that turn raw pointers back into Rust references (the only `unsafe` code). -----

/// # Safety
/// `handle` must be null or a live engine handle (see the module's safety contract).
unsafe fn engine<'a>(handle: *const Simulation) -> Option<&'a Simulation> {
    // SAFETY: `as_ref` returns None for null; otherwise the caller guarantees `handle` points
    // to a live Simulation that nothing else is mutating during this call.
    unsafe { handle.as_ref() }
}

/// # Safety
/// `handle` must be null or a live engine handle (see the module's safety contract).
unsafe fn engine_mut<'a>(handle: *mut Simulation) -> Option<&'a mut Simulation> {
    // SAFETY: as in `engine`; JavaScript is single-threaded and makes one call at a time, so
    // this is the only reference to the Simulation while the call runs.
    unsafe { handle.as_mut() }
}

/// # Safety
/// `handle` must be null or a live RLE handle (see the module's safety contract).
unsafe fn parsed<'a>(handle: *const Rle) -> Option<&'a Rle> {
    // SAFETY: `as_ref` returns None for null; otherwise the caller guarantees a live Rle.
    unsafe { handle.as_ref() }
}

/// # Safety
/// `(ptr, len)` must satisfy the module's safety contract.
unsafe fn bytes<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if len == 0 {
        return &[];
    }
    // SAFETY: the caller guarantees `ptr` points to `len` initialized bytes from `engine_alloc`
    // that stay allocated during the call.
    unsafe { std::slice::from_raw_parts(ptr, len) }
}

/// # Safety
/// `(ptr, len)` must satisfy the module's safety contract.
unsafe fn text<'a>(ptr: *const u8, len: usize) -> Result<&'a str, String> {
    // SAFETY: forwarded from this function's contract.
    let raw = unsafe { bytes(ptr, len) };
    std::str::from_utf8(raw).map_err(|_| "text passed to the engine is not valid UTF-8".to_string())
}

fn boundary_from_code(code: u32) -> Option<Boundary> {
    match code {
        0 => Some(Boundary::Dead),
        1 => Some(Boundary::Wrap),
        2 => Some(Boundary::Clamp),
        _ => None,
    }
}

fn boundary_code(boundary: Boundary) -> u32 {
    match boundary {
        Boundary::Dead => 0,
        Boundary::Wrap => 1,
        Boundary::Clamp => 2,
    }
}

fn topology_from_code(code: u32) -> Option<Topology> {
    match code {
        0 => Some(Topology::SquareMoore),
        _ => None,
    }
}

const NO_ENGINE: &str = "invalid engine handle";

// ----- Version, errors and memory. -----

/// Returns [`crate::ABI_VERSION`].
//
// `no_mangle` keeps each export's name exactly as written instead of a compiler-generated one.
// Since Rust 2024 it is written `unsafe(no_mangle)`: two exports with the same name would
// clash, and the compiler can't check that. Every export in this file has a unique name.
#[unsafe(no_mangle)]
pub extern "C" fn engine_abi_version() -> u32 {
    crate::ABI_VERSION
}

/// Pointer to the UTF-8 bytes of the last error message.
#[unsafe(no_mangle)]
pub extern "C" fn engine_last_error_ptr() -> *const u8 {
    LAST_ERROR.with(|e| e.borrow().as_ptr())
}

/// Length in bytes of the last error message.
#[unsafe(no_mangle)]
pub extern "C" fn engine_last_error_len() -> usize {
    LAST_ERROR.with(|e| e.borrow().len())
}

/// Allocates `len` zeroed bytes for JavaScript to write into. Free with [`engine_dealloc`].
#[unsafe(no_mangle)]
pub extern "C" fn engine_alloc(len: usize) -> *mut u8 {
    // A boxed slice has exactly `len` bytes; `into_raw` hands ownership to the caller.
    Box::into_raw(vec![0u8; len].into_boxed_slice()).cast::<u8>()
}

/// Frees memory from [`engine_alloc`].
///
/// # Safety
/// `ptr` must come from `engine_alloc(len)` with the same `len`, and be freed only once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_dealloc(ptr: *mut u8, len: usize) {
    let slice = std::ptr::slice_from_raw_parts_mut(ptr, len);
    // SAFETY: the caller guarantees this is the box `engine_alloc(len)` leaked; taking
    // ownership back and dropping it frees it exactly once.
    drop(unsafe { Box::from_raw(slice) });
}

// ----- Engine lifetime. -----

/// Creates an engine. Returns a handle, or null on error (see [`engine_last_error_ptr`]).
///
/// # Safety
/// `(rule_ptr, rule_len)` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_create(
    topology: u32,
    boundary: u32,
    width: u32,
    height: u32,
    rule_ptr: *const u8,
    rule_len: usize,
) -> *mut Simulation {
    // SAFETY: forwarded from this function's contract.
    let rule = match unsafe { text(rule_ptr, rule_len) } {
        Ok(rule) => rule,
        Err(message) => {
            fail(message);
            return std::ptr::null_mut();
        }
    };
    let (Some(topology), Some(boundary)) =
        (topology_from_code(topology), boundary_from_code(boundary))
    else {
        fail("unknown topology or boundary code");
        return std::ptr::null_mut();
    };
    match Simulation::new(width as usize, height as usize, topology, boundary, rule) {
        // `Box::new` moves the Simulation to the heap; `into_raw` gives JavaScript the pointer
        // and makes it responsible for freeing it via `engine_destroy`.
        Ok(simulation) => Box::into_raw(Box::new(simulation)),
        Err(e) => {
            fail(e);
            std::ptr::null_mut()
        }
    }
}

/// Frees an engine. Null is ignored.
///
/// # Safety
/// `handle` must satisfy the module's safety contract and not be used again afterwards.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_destroy(handle: *mut Simulation) {
    if !handle.is_null() {
        // SAFETY: the caller guarantees a live handle from `engine_create`, destroyed once;
        // `Box::from_raw` takes ownership back, and dropping the box frees the Simulation.
        drop(unsafe { Box::from_raw(handle) });
    }
}

// ----- Reading engine properties. Null handles read as 0. -----

/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_width(handle: *const Simulation) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { engine(handle) }.map_or(0, |s| s.width() as u32)
}

/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_height(handle: *const Simulation) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { engine(handle) }.map_or(0, |s| s.height() as u32)
}

/// Topology code: 0 = square-moore.
///
/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_topology(handle: *const Simulation) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { engine(handle) }.map_or(0, |s| match s.topology() {
        Topology::SquareMoore => 0,
    })
}

/// Boundary code: 0 = dead, 1 = wrap, 2 = clamp.
///
/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_boundary(handle: *const Simulation) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { engine(handle) }.map_or(0, |s| boundary_code(s.boundary()))
}

/// The generation counter as a float: exact up to 2^53, far beyond any bounded run.
///
/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_generation(handle: *const Simulation) -> f64 {
    // SAFETY: forwarded from this function's contract.
    unsafe { engine(handle) }.map_or(0.0, |s| s.generation() as f64)
}

/// Pointer to the canonical rule name's UTF-8 bytes (valid until the rule changes).
///
/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_rule_ptr(handle: *const Simulation) -> *const u8 {
    // SAFETY: forwarded from this function's contract.
    unsafe { engine(handle) }.map_or(std::ptr::null(), |s| s.rule().name().as_ptr())
}

/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_rule_len(handle: *const Simulation) -> usize {
    // SAFETY: forwarded from this function's contract.
    unsafe { engine(handle) }.map_or(0, |s| s.rule().name().len())
}

/// Number of non-dead cells.
///
/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_population(handle: *const Simulation) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { engine(handle) }.map_or(0, |s| s.population() as u32)
}

/// State of cell `(x, y)`, or -1 if it is outside the grid.
///
/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_get(handle: *const Simulation, x: u32, y: u32) -> i32 {
    // SAFETY: forwarded from this function's contract.
    match unsafe { engine(handle) }.map(|s| s.get(x as usize, y as usize)) {
        Some(Ok(state)) => i32::from(state),
        _ => -1,
    }
}

/// Pointer to the start of the current cell buffer, halo included. Cell `(x, y)` is at
/// `(y + halo) * stride + (x + halo)`. The pointer changes after every step (the buffers
/// swap) and after a resize, so read it again each time.
///
/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_cells_ptr(handle: *const Simulation) -> *const u8 {
    // SAFETY: forwarded from this function's contract.
    unsafe { engine(handle) }.map_or(std::ptr::null(), |s| s.grid().current().as_ptr())
}

/// Length of one buffer row, halo included.
///
/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_stride(handle: *const Simulation) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { engine(handle) }.map_or(0, |s| s.grid().stride() as u32)
}

/// Thickness of the halo around the visible cells.
///
/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_halo(handle: *const Simulation) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { engine(handle) }.map_or(0, |s| s.grid().halo() as u32)
}

// ----- Changing the engine. Each returns OK or ERROR. -----

/// Advances `n` generations.
///
/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_step(handle: *mut Simulation, n: u32) -> i32 {
    // SAFETY: forwarded from this function's contract.
    let Some(sim) = (unsafe { engine_mut(handle) }) else {
        return fail(NO_ENGINE);
    };
    sim.step(n);
    OK
}

/// Replaces the rule; on error the old rule stays.
///
/// # Safety
/// `handle` and `(ptr, len)` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_set_rule(
    handle: *mut Simulation,
    ptr: *const u8,
    len: usize,
) -> i32 {
    // SAFETY: forwarded from this function's contract.
    let Some(sim) = (unsafe { engine_mut(handle) }) else {
        return fail(NO_ENGINE);
    };
    // SAFETY: forwarded from this function's contract.
    let rule = match unsafe { text(ptr, len) } {
        Ok(rule) => rule,
        Err(message) => return fail(message),
    };
    match sim.set_rule(rule) {
        Ok(()) => OK,
        Err(e) => fail(e),
    }
}

/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_set_boundary(handle: *mut Simulation, code: u32) -> i32 {
    // SAFETY: forwarded from this function's contract.
    let Some(sim) = (unsafe { engine_mut(handle) }) else {
        return fail(NO_ENGINE);
    };
    match boundary_from_code(code) {
        Some(boundary) => {
            sim.set_boundary(boundary);
            OK
        }
        None => fail(format!("unknown boundary code {code}")),
    }
}

/// Sets the generation counter; it must be a whole number from 0 to 2^53.
///
/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_set_generation(handle: *mut Simulation, generation: f64) -> i32 {
    // SAFETY: forwarded from this function's contract.
    let Some(sim) = (unsafe { engine_mut(handle) }) else {
        return fail(NO_ENGINE);
    };
    const MAX_EXACT: f64 = 9_007_199_254_740_992.0; // 2^53
    if !(0.0..=MAX_EXACT).contains(&generation) || generation.fract() != 0.0 {
        return fail(format!(
            "generation {generation} must be a whole number from 0 to 2^53"
        ));
    }
    sim.set_generation(generation as u64);
    OK
}

/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_set(handle: *mut Simulation, x: u32, y: u32, state: u32) -> i32 {
    // SAFETY: forwarded from this function's contract.
    let Some(sim) = (unsafe { engine_mut(handle) }) else {
        return fail(NO_ENGINE);
    };
    let Ok(state) = u8::try_from(state) else {
        return fail(format!("state {state} is invalid: states go from 0 to 255"));
    };
    match sim.set(x as usize, y as usize, state) {
        Ok(()) => OK,
        Err(e) => fail(e),
    }
}

/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_toggle(handle: *mut Simulation, x: u32, y: u32) -> i32 {
    // SAFETY: forwarded from this function's contract.
    let Some(sim) = (unsafe { engine_mut(handle) }) else {
        return fail(NO_ENGINE);
    };
    match sim.toggle(x as usize, y as usize) {
        Ok(()) => OK,
        Err(e) => fail(e),
    }
}

/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_clear(handle: *mut Simulation) -> i32 {
    // SAFETY: forwarded from this function's contract.
    let Some(sim) = (unsafe { engine_mut(handle) }) else {
        return fail(NO_ENGINE);
    };
    sim.clear();
    OK
}

/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_randomize(handle: *mut Simulation, density: f64, seed: u32) -> i32 {
    // SAFETY: forwarded from this function's contract.
    let Some(sim) = (unsafe { engine_mut(handle) }) else {
        return fail(NO_ENGINE);
    };
    match sim.randomize(density, seed) {
        Ok(()) => OK,
        Err(e) => fail(e),
    }
}

/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_resize(handle: *mut Simulation, width: u32, height: u32) -> i32 {
    // SAFETY: forwarded from this function's contract.
    let Some(sim) = (unsafe { engine_mut(handle) }) else {
        return fail(NO_ENGINE);
    };
    match sim.resize(width as usize, height as usize) {
        Ok(()) => OK,
        Err(e) => fail(e),
    }
}

/// Replaces every visible cell from `width × height` bytes, row-major.
///
/// # Safety
/// `handle` and `(ptr, len)` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn engine_set_cells(
    handle: *mut Simulation,
    ptr: *const u8,
    len: usize,
) -> i32 {
    // SAFETY: forwarded from this function's contract.
    let Some(sim) = (unsafe { engine_mut(handle) }) else {
        return fail(NO_ENGINE);
    };
    // SAFETY: forwarded from this function's contract.
    let cells = unsafe { bytes(ptr, len) };
    match sim.set_cells(cells) {
        Ok(()) => OK,
        Err(e) => fail(e),
    }
}

/// Stamps a `width × height` pattern (row-major bytes at `ptr`) with its top-left corner at
/// `(x, y)`, after mirroring (`flip != 0`) and turning `rotation` quarter turns clockwise.
///
/// # Safety
/// `handle` and `(ptr, len)` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)] // a WebAssembly signature can only take plain numbers
pub unsafe extern "C" fn engine_stamp(
    handle: *mut Simulation,
    ptr: *const u8,
    len: usize,
    width: u32,
    height: u32,
    x: u32,
    y: u32,
    rotation: u32,
    flip: u32,
) -> i32 {
    // SAFETY: forwarded from this function's contract.
    let Some(sim) = (unsafe { engine_mut(handle) }) else {
        return fail(NO_ENGINE);
    };
    if rotation > 3 {
        return fail(format!(
            "rotation {rotation} is invalid: use 0 to 3 quarter turns"
        ));
    }
    // SAFETY: forwarded from this function's contract.
    let cells = unsafe { bytes(ptr, len) }.to_vec();
    let pattern = match Pattern::new(width as usize, height as usize, cells) {
        Ok(pattern) => pattern,
        Err(e) => return fail(e),
    };
    let transform = Transform {
        rotation: rotation as u8,
        flip: flip != 0,
    };
    match sim.stamp(&pattern, x as usize, y as usize, transform) {
        Ok(()) => OK,
        Err(e) => fail(e),
    }
}

// ----- RLE. -----

// ----- Rules on their own, for checking a rule without applying it. -----

/// Parses a rule for the given topology. Returns a handle, or null on error (see
/// [`engine_last_error_ptr`]). Free with [`rule_destroy`].
///
/// # Safety
/// `(ptr, len)` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rule_parse(
    topology: u32,
    ptr: *const u8,
    len: usize,
) -> *mut CompiledRule {
    let Some(topology) = topology_from_code(topology) else {
        fail(format!("unknown topology code {topology}"));
        return std::ptr::null_mut();
    };
    // SAFETY: forwarded from this function's contract.
    let result = unsafe { text(ptr, len) }
        .and_then(|text| parse_rule(text, topology).map_err(|e| e.to_string()));
    match result {
        Ok(rule) => Box::into_raw(Box::new(rule)),
        Err(message) => {
            fail(message);
            std::ptr::null_mut()
        }
    }
}

/// # Safety
/// `handle` must be null or a live handle from [`rule_parse`], and not be used again afterwards.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rule_destroy(handle: *mut CompiledRule) {
    if !handle.is_null() {
        // SAFETY: the caller guarantees a live handle from `rule_parse`, destroyed once.
        drop(unsafe { Box::from_raw(handle) });
    }
}

/// Pointer to the UTF-8 bytes of the rule's canonical name, e.g. `B36/S23`.
///
/// # Safety
/// `handle` must be null or a live handle from [`rule_parse`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rule_name_ptr(handle: *const CompiledRule) -> *const u8 {
    // SAFETY: `as_ref` returns None for null; otherwise the caller guarantees a live rule.
    unsafe { handle.as_ref() }.map_or(std::ptr::null(), |r| r.name().as_ptr())
}

/// Length in bytes of the rule's canonical name.
///
/// # Safety
/// `handle` must be null or a live handle from [`rule_parse`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rule_name_len(handle: *const CompiledRule) -> usize {
    // SAFETY: `as_ref` returns None for null; otherwise the caller guarantees a live rule.
    unsafe { handle.as_ref() }.map_or(0, |r| r.name().len())
}

// ----- RLE. -----

/// Parses RLE text. Returns a handle, or null on error. Free with [`rle_destroy`].
///
/// # Safety
/// `(ptr, len)` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rle_parse(ptr: *const u8, len: usize) -> *mut Rle {
    // SAFETY: forwarded from this function's contract.
    let result =
        unsafe { text(ptr, len) }.and_then(|text| rle::parse(text).map_err(|e| e.to_string()));
    match result {
        Ok(parsed) => Box::into_raw(Box::new(parsed)),
        Err(message) => {
            fail(message);
            std::ptr::null_mut()
        }
    }
}

/// # Safety
/// `handle` must satisfy the module's safety contract and not be used again afterwards.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rle_destroy(handle: *mut Rle) {
    if !handle.is_null() {
        // SAFETY: the caller guarantees a live handle from `rle_parse`, destroyed once.
        drop(unsafe { Box::from_raw(handle) });
    }
}

/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rle_width(handle: *const Rle) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { parsed(handle) }.map_or(0, |r| r.pattern.width() as u32)
}

/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rle_height(handle: *const Rle) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { parsed(handle) }.map_or(0, |r| r.pattern.height() as u32)
}

/// Pointer to the pattern's `width × height` cells, row-major.
///
/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rle_cells_ptr(handle: *const Rle) -> *const u8 {
    // SAFETY: forwarded from this function's contract.
    unsafe { parsed(handle) }.map_or(std::ptr::null(), |r| r.pattern.cells().as_ptr())
}

/// 1 if the header has a rule, else 0.
///
/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rle_has_rule(handle: *const Rle) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { parsed(handle) }.map_or(0, |r| u32::from(r.rule.is_some()))
}

/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rle_rule_ptr(handle: *const Rle) -> *const u8 {
    // SAFETY: forwarded from this function's contract.
    unsafe { parsed(handle) }
        .and_then(|r| r.rule.as_deref())
        .map_or(std::ptr::null(), str::as_ptr)
}

/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rle_rule_len(handle: *const Rle) -> usize {
    // SAFETY: forwarded from this function's contract.
    unsafe { parsed(handle) }
        .and_then(|r| r.rule.as_deref())
        .map_or(0, str::len)
}

/// 1 if the rule has a bounded-grid suffix (`:T` / `:P`), else 0.
///
/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rle_has_bounded_grid(handle: *const Rle) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { parsed(handle) }.map_or(0, |r| u32::from(r.bounded_grid.is_some()))
}

/// Boundary code of the bounded grid (0 = dead, 1 = wrap; Golly has no clamp); 0 if there is none.
///
/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rle_bounded_boundary(handle: *const Rle) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { parsed(handle) }
        .and_then(|r| r.bounded_grid)
        .map_or(0, |g| boundary_code(g.boundary))
}

/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rle_bounded_width(handle: *const Rle) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { parsed(handle) }
        .and_then(|r| r.bounded_grid)
        .map_or(0, |g| g.width as u32)
}

/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rle_bounded_height(handle: *const Rle) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { parsed(handle) }
        .and_then(|r| r.bounded_grid)
        .map_or(0, |g| g.height as u32)
}

/// Number of `#` comment lines.
///
/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rle_comment_count(handle: *const Rle) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { parsed(handle) }.map_or(0, |r| r.comments.len() as u32)
}

/// Pointer to comment `index`'s UTF-8 bytes (null if out of range).
///
/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rle_comment_ptr(handle: *const Rle, index: u32) -> *const u8 {
    // SAFETY: forwarded from this function's contract.
    unsafe { parsed(handle) }
        .and_then(|r| r.comments.get(index as usize))
        .map_or(std::ptr::null(), |c| c.as_ptr())
}

/// # Safety
/// `handle` must satisfy the module's safety contract.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rle_comment_len(handle: *const Rle, index: u32) -> usize {
    // SAFETY: forwarded from this function's contract.
    unsafe { parsed(handle) }
        .and_then(|r| r.comments.get(index as usize))
        .map_or(0, String::len)
}

#[cfg(test)]
mod tests {
    //! These call the exports natively, exactly as JavaScript would, through raw pointers.
    use super::*;

    /// Copies `s` into engine-allocated memory, like the TypeScript wrapper does.
    fn alloc_str(s: &str) -> (*mut u8, usize) {
        let ptr = engine_alloc(s.len());
        // SAFETY: `ptr` has `s.len()` bytes from `engine_alloc`, and `s` doesn't overlap it.
        unsafe { std::ptr::copy_nonoverlapping(s.as_ptr(), ptr, s.len()) };
        (ptr, s.len())
    }

    fn last_error() -> String {
        // SAFETY: the pointer and length describe the live LAST_ERROR string.
        let raw =
            unsafe { std::slice::from_raw_parts(engine_last_error_ptr(), engine_last_error_len()) };
        String::from_utf8(raw.to_vec()).unwrap()
    }

    fn create(width: u32, height: u32, rule: &str) -> *mut Simulation {
        let (ptr, len) = alloc_str(rule);
        // SAFETY: `(ptr, len)` comes from engine_alloc and is freed only after the call.
        let handle = unsafe { engine_create(0, 0, width, height, ptr, len) };
        // SAFETY: same allocation, freed once.
        unsafe { engine_dealloc(ptr, len) };
        handle
    }

    #[test]
    fn boundary_codes_round_trip_in_order() {
        // Code = position in `boundary::ALL`; the TypeScript wrapper relies on this order.
        for (code, boundary) in crate::boundary::ALL.into_iter().enumerate() {
            assert_eq!(boundary_code(boundary), code as u32);
            assert_eq!(boundary_from_code(code as u32), Some(boundary));
        }
        assert_eq!(boundary_from_code(crate::boundary::ALL.len() as u32), None);
    }

    #[test]
    fn reports_the_crate_abi_version() {
        assert_eq!(engine_abi_version(), crate::ABI_VERSION);
    }

    #[test]
    fn create_reports_errors_through_last_error() {
        assert!(create(4, 4, "B9/S").is_null());
        assert!(
            last_error().contains("not a possible neighbor count"),
            "{}",
            last_error()
        );
        assert!(create(0, 4, "B3/S23").is_null());
        assert!(last_error().contains("invalid"));
    }

    #[test]
    fn edit_step_and_read_cells_through_raw_pointers() {
        let handle = create(5, 5, "B3/S23");
        assert!(!handle.is_null());
        // SAFETY: (whole block) `handle` is live until the engine_destroy at the end.
        unsafe {
            for x in 1..=3 {
                assert_eq!(engine_set(handle, x, 2, 1), OK);
            }
            assert_eq!(engine_step(handle, 1), OK);
            assert_eq!(engine_generation(handle), 1.0);
            assert_eq!(engine_population(handle), 3);
            // Read (2, 1) straight from the buffer, the way the renderer will.
            let (stride, halo) = (engine_stride(handle) as usize, engine_halo(handle) as usize);
            let cells = engine_cells_ptr(handle);
            assert_eq!(*cells.add((1 + halo) * stride + (2 + halo)), 1);
            assert_eq!(engine_get(handle, 2, 1), 1);
            assert_eq!(engine_get(handle, 5, 0), -1);
            assert_eq!(engine_set(handle, 0, 0, 256), ERROR);
            assert!(last_error().contains("0 to 255"));
            engine_destroy(handle);
        }
    }

    #[test]
    fn set_rule_failure_keeps_the_rule_and_explains() {
        let handle = create(3, 3, "B3/S23");
        let (ptr, len) = alloc_str("B3/S2x");
        // SAFETY: (whole block) `handle` and `(ptr, len)` are live until freed at the end.
        unsafe {
            assert_eq!(engine_set_rule(handle, ptr, len), ERROR);
            assert!(last_error().contains("unexpected 'x'"));
            let name = std::slice::from_raw_parts(engine_rule_ptr(handle), engine_rule_len(handle));
            assert_eq!(name, b"B3/S23");
            engine_dealloc(ptr, len);
            engine_destroy(handle);
        }
    }

    #[test]
    fn null_handles_are_errors_not_crashes() {
        // SAFETY: null is explicitly allowed by the safety contract.
        unsafe {
            assert_eq!(engine_step(std::ptr::null_mut(), 1), ERROR);
            assert_eq!(engine_width(std::ptr::null()), 0);
            engine_destroy(std::ptr::null_mut());
        }
    }

    #[test]
    fn rule_parse_gives_the_canonical_name_or_an_error() {
        let (ptr, len) = alloc_str(" b36/s23 ");
        // SAFETY: (whole block) `(ptr, len)` and the rule handle are live until freed below.
        unsafe {
            let handle = rule_parse(0, ptr, len);
            assert!(!handle.is_null());
            let name = std::slice::from_raw_parts(rule_name_ptr(handle), rule_name_len(handle));
            assert_eq!(name, b"B36/S23");
            rule_destroy(handle);
            engine_dealloc(ptr, len);
        }
        let (ptr, len) = alloc_str("B3/S2x");
        // SAFETY: (whole block) as above; a failed parse returns null, which needs no destroy.
        unsafe {
            assert!(rule_parse(0, ptr, len).is_null());
            assert!(last_error().contains("unexpected 'x'"));
            assert!(rule_parse(7, ptr, len).is_null());
            assert!(last_error().contains("topology"), "{}", last_error());
            assert_eq!(rule_name_len(std::ptr::null()), 0);
            rule_destroy(std::ptr::null_mut());
            engine_dealloc(ptr, len);
        }
    }

    #[test]
    fn rle_round_trip_through_raw_pointers() {
        let (ptr, len) = alloc_str("#N Glider\nx = 3, y = 3, rule = B3/S23:T8,8\nbob$2bo$3o!");
        // SAFETY: (whole block) `(ptr, len)` and the RLE handle are live until freed at the end.
        unsafe {
            let handle = rle_parse(ptr, len);
            assert!(!handle.is_null());
            assert_eq!((rle_width(handle), rle_height(handle)), (3, 3));
            let cells = std::slice::from_raw_parts(rle_cells_ptr(handle), 9);
            assert_eq!(cells, &[0, 1, 0, 0, 0, 1, 1, 1, 1]);
            assert_eq!(rle_has_rule(handle), 1);
            let rule = std::slice::from_raw_parts(rle_rule_ptr(handle), rle_rule_len(handle));
            assert_eq!(rule, b"B3/S23");
            assert_eq!(rle_has_bounded_grid(handle), 1);
            assert_eq!(rle_bounded_boundary(handle), 1);
            assert_eq!(
                (rle_bounded_width(handle), rle_bounded_height(handle)),
                (8, 8)
            );
            assert_eq!(rle_comment_count(handle), 1);
            let comment =
                std::slice::from_raw_parts(rle_comment_ptr(handle, 0), rle_comment_len(handle, 0));
            assert_eq!(comment, b"N Glider");
            rle_destroy(handle);
            engine_dealloc(ptr, len);
        }
    }
}
