//! The grid: dimensions plus two flat cell buffers (double buffering).
//!
//! Each buffer is a `Vec<u8>`, one byte per cell, stored row by row. Around the visible
//! `width × height` area sits a halo: a border of extra cells, `halo` cells thick, that the
//! boundary condition fills before every step. Thanks to the halo, the stepper can read the
//! neighbors of an edge cell exactly like those of any other cell, with no special cases.
//!
//! ```text
//!   halo = 1, width = 4, height = 2, stride = 6
//!   h h h h h h
//!   h c c c c h      c = cell, h = halo
//!   h c c c c h
//!   h h h h h h
//! ```

use std::fmt;

/// Largest supported width or height. Two buffers of 8192 × 8192 bytes are 128 MiB.
pub const MAX_SIDE: usize = 8192;

/// Errors creating a grid.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GridError {
    /// Width or height is zero or larger than [`MAX_SIDE`].
    InvalidSize { width: usize, height: usize },
}

impl fmt::Display for GridError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            GridError::InvalidSize { width, height } => write!(
                f,
                "grid size {width}×{height} is invalid: each side must be between 1 and {MAX_SIDE}"
            ),
        }
    }
}

/// Dimensions and the two cell buffers.
#[derive(Debug, Clone)]
pub struct Grid {
    width: usize,
    height: usize,
    halo: usize,
    /// Length of one buffer row, halo included: `width + 2 * halo`.
    stride: usize,
    /// The buffer the stepper reads from, and the one edits and readers see.
    current: Vec<u8>,
    /// The buffer the stepper writes into. Swapped with `current` after each step.
    next: Vec<u8>,
}

impl Grid {
    /// Creates an all-dead grid with a halo of the given thickness.
    pub fn new(width: usize, height: usize, halo: usize) -> Result<Grid, GridError> {
        if !(1..=MAX_SIDE).contains(&width) || !(1..=MAX_SIDE).contains(&height) {
            return Err(GridError::InvalidSize { width, height });
        }
        let stride = width + 2 * halo;
        let len = stride * (height + 2 * halo);
        Ok(Grid {
            width,
            height,
            halo,
            stride,
            current: vec![0; len],
            next: vec![0; len],
        })
    }

    pub fn width(&self) -> usize {
        self.width
    }

    pub fn height(&self) -> usize {
        self.height
    }

    pub fn halo(&self) -> usize {
        self.halo
    }

    pub fn stride(&self) -> usize {
        self.stride
    }

    /// Whether `(x, y)` lies inside the visible area.
    pub fn contains(&self, x: usize, y: usize) -> bool {
        x < self.width && y < self.height
    }

    /// Buffer index of the visible cell `(x, y)`.
    pub fn index(&self, x: usize, y: usize) -> usize {
        debug_assert!(self.contains(x, y), "({x}, {y}) is outside the grid");
        (y + self.halo) * self.stride + (x + self.halo)
    }

    /// State of the visible cell `(x, y)`. Panics if it is outside the grid; callers that take
    /// user input check [`Grid::contains`] first.
    pub fn get(&self, x: usize, y: usize) -> u8 {
        self.current[self.index(x, y)]
    }

    /// Sets the visible cell `(x, y)`. Panics if it is outside the grid.
    pub fn set(&mut self, x: usize, y: usize, state: u8) {
        let i = self.index(x, y);
        self.current[i] = state;
    }

    /// The whole current buffer, halo included.
    pub fn current(&self) -> &[u8] {
        &self.current
    }

    /// The whole current buffer, halo included, for writing (used by the boundary to fill the halo).
    pub fn current_mut(&mut self) -> &mut [u8] {
        &mut self.current
    }

    /// The current buffer to read from and the next buffer to write into, at the same time.
    ///
    /// Rust allows only one mutable borrow of `self` at a time, so `grid.current()` and a
    /// mutable `grid.next` can't be borrowed through two separate method calls. Borrowing two
    /// different fields inside one method is fine, because the compiler can see they don't overlap.
    pub fn buffers(&mut self) -> (&[u8], &mut [u8]) {
        (&self.current, &mut self.next)
    }

    /// Makes the buffer the stepper just wrote the current one. Swapping two `Vec`s only swaps
    /// their pointers; no cells are copied.
    pub fn swap(&mut self) {
        std::mem::swap(&mut self.current, &mut self.next);
    }

    /// One visible row of the current buffer, without the halo.
    pub fn row(&self, y: usize) -> &[u8] {
        let start = self.index(0, y);
        &self.current[start..start + self.width]
    }

    /// Sets every cell, visible and halo, to 0 in both buffers.
    pub fn clear(&mut self) {
        self.current.fill(0);
        self.next.fill(0);
    }

    /// Visible cells in row-major order, without the halo.
    pub fn cells(&self) -> impl Iterator<Item = u8> + '_ {
        (0..self.height).flat_map(move |y| self.row(y).iter().copied())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_invalid_sizes() {
        assert!(Grid::new(0, 5, 1).is_err());
        assert!(Grid::new(5, 0, 1).is_err());
        assert!(Grid::new(MAX_SIDE + 1, 5, 1).is_err());
        assert!(Grid::new(1, 1, 1).is_ok());
        assert!(Grid::new(MAX_SIDE, 1, 1).is_ok());
    }

    #[test]
    fn layout_includes_the_halo() {
        let grid = Grid::new(4, 2, 1).unwrap();
        assert_eq!(grid.stride(), 6);
        assert_eq!(grid.current().len(), 6 * 4);
        assert_eq!(grid.index(0, 0), 7);
        assert_eq!(grid.index(3, 1), 2 * 6 + 4);
    }

    #[test]
    fn set_and_get_touch_only_the_visible_cell() {
        let mut grid = Grid::new(4, 3, 1).unwrap();
        grid.set(2, 1, 1);
        assert_eq!(grid.get(2, 1), 1);
        let live: Vec<usize> = grid
            .current()
            .iter()
            .enumerate()
            .filter(|&(_, &s)| s != 0)
            .map(|(i, _)| i)
            .collect();
        assert_eq!(live, vec![grid.index(2, 1)]);
    }

    #[test]
    fn swap_exchanges_buffers() {
        let mut grid = Grid::new(3, 3, 1).unwrap();
        let i = grid.index(1, 1);
        let (_, next) = grid.buffers();
        next[i] = 5;
        assert_eq!(grid.get(1, 1), 0);
        grid.swap();
        assert_eq!(grid.get(1, 1), 5);
    }

    #[test]
    fn cells_and_rows_skip_the_halo() {
        let mut grid = Grid::new(3, 2, 1).unwrap();
        grid.set(0, 0, 1);
        grid.set(2, 1, 2);
        assert_eq!(grid.row(1), &[0, 0, 2]);
        assert_eq!(grid.cells().collect::<Vec<_>>(), vec![1, 0, 0, 0, 0, 2]);
    }
}
