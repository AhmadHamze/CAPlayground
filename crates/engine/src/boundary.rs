//! Boundary conditions: what lies beyond the edge of the grid.
//!
//! This is the only place in the engine that knows about edges. Before every step it fills the
//! grid's halo (see `grid.rs`); the stepper then treats every cell the same way.

use crate::grid::Grid;

/// The supported boundary conditions.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Boundary {
    /// Everything beyond the edge is permanently dead (state 0).
    Dead,
    /// The grid wraps around like a torus: leaving the right edge re-enters on the left, and
    /// leaving the bottom re-enters at the top.
    Wrap,
    /// Each cell beyond the edge copies the nearest visible cell: the cell straight across the
    /// edge, or the corner cell for the diagonal corners. As if the edge rows and columns were
    /// stretched outwards ("clamp to edge" in graphics, "edge"/"replicate" padding in image
    /// processing).
    Clamp,
    // `Reflect` goes here later. With a one-cell halo, a mirror that includes the edge cell is
    // exactly `Clamp`, so `Reflect` should mirror around the edge cell (see DECISIONS.md).
}

/// Every boundary condition, in the order of their WASM codes (see `wasm_api.rs`).
pub const ALL: [Boundary; 3] = [Boundary::Dead, Boundary::Wrap, Boundary::Clamp];

impl Boundary {
    /// Stable identifier used in serialized state and the TypeScript API.
    pub fn id(self) -> &'static str {
        match self {
            Boundary::Dead => "dead",
            Boundary::Wrap => "wrap",
            Boundary::Clamp => "clamp",
        }
    }

    /// The inverse of [`Boundary::id`].
    pub fn from_id(id: &str) -> Option<Boundary> {
        match id {
            "dead" => Some(Boundary::Dead),
            "wrap" => Some(Boundary::Wrap),
            "clamp" => Some(Boundary::Clamp),
            _ => None,
        }
    }

    /// Fills the halo of the grid's current buffer according to this boundary condition.
    pub fn fill_halo(self, grid: &mut Grid) {
        let (width, height, halo, stride) =
            (grid.width(), grid.height(), grid.halo(), grid.stride());
        let buffer = grid.current_mut();
        for_each_halo_cell(width, height, halo, |bx, by| {
            let dst = by * stride + bx;
            buffer[dst] = match self {
                // Written every step, not just once, so switching from Wrap to Dead takes effect.
                Boundary::Dead => 0,
                Boundary::Wrap => {
                    // Buffer coordinates → visible coordinates, wrapped into range. `rem_euclid`
                    // is a modulo that is never negative, unlike `%` (-1 % 5 == -1 in Rust).
                    let x = (bx as isize - halo as isize).rem_euclid(width as isize) as usize;
                    let y = (by as isize - halo as isize).rem_euclid(height as isize) as usize;
                    buffer[(y + halo) * stride + (x + halo)]
                }
                Boundary::Clamp => {
                    // Buffer coordinates → the nearest visible cell: `clamp` pulls a value into
                    // the range, so halo columns left of the grid map to column 0, and so on.
                    let x = (bx as isize - halo as isize).clamp(0, width as isize - 1) as usize;
                    let y = (by as isize - halo as isize).clamp(0, height as isize - 1) as usize;
                    buffer[(y + halo) * stride + (x + halo)]
                }
            };
        });
    }
}

/// Calls `f(bx, by)` with the buffer coordinates of every halo cell (and no visible cell).
fn for_each_halo_cell(width: usize, height: usize, halo: usize, mut f: impl FnMut(usize, usize)) {
    let stride = width + 2 * halo;
    let rows = height + 2 * halo;
    for by in 0..rows {
        if by < halo || by >= halo + height {
            // A full halo row above or below the visible area.
            for bx in 0..stride {
                f(bx, by);
            }
        } else {
            // A visible row: only its left and right halo strips.
            for bx in (0..halo).chain(halo + width..stride) {
                f(bx, by);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// State of the cell at visible coordinates `(x, y)`, which may lie in the halo (e.g. -1).
    fn at(grid: &Grid, x: isize, y: isize) -> u8 {
        let halo = grid.halo() as isize;
        let i = (y + halo) * grid.stride() as isize + (x + halo);
        grid.current()[i as usize]
    }

    /// A 3×3 grid with cells numbered 1..=9 row by row.
    fn numbered_3x3() -> Grid {
        let mut grid = Grid::new(3, 3, 1).unwrap();
        for y in 0..3 {
            for x in 0..3 {
                grid.set(x, y, (y * 3 + x + 1) as u8);
            }
        }
        grid
    }

    #[test]
    fn dead_clears_the_halo() {
        let mut grid = numbered_3x3();
        Boundary::Wrap.fill_halo(&mut grid);
        assert_ne!(at(&grid, -1, -1), 0);
        Boundary::Dead.fill_halo(&mut grid);
        for i in -1..=3 {
            assert_eq!(at(&grid, i, -1), 0);
            assert_eq!(at(&grid, i, 3), 0);
            assert_eq!(at(&grid, -1, i), 0);
            assert_eq!(at(&grid, 3, i), 0);
        }
        assert_eq!(at(&grid, 1, 1), 5, "visible cells are untouched");
    }

    #[test]
    fn wrap_copies_opposite_edges_and_corners() {
        let mut grid = numbered_3x3();
        Boundary::Wrap.fill_halo(&mut grid);
        // Corners: the top-left halo cell is the bottom-right cell, and so on.
        assert_eq!(at(&grid, -1, -1), 9);
        assert_eq!(at(&grid, 3, -1), 7);
        assert_eq!(at(&grid, -1, 3), 3);
        assert_eq!(at(&grid, 3, 3), 1);
        // Edges.
        assert_eq!(at(&grid, 1, -1), 8);
        assert_eq!(at(&grid, 1, 3), 2);
        assert_eq!(at(&grid, -1, 1), 6);
        assert_eq!(at(&grid, 3, 1), 4);
    }

    #[test]
    fn wrap_on_a_single_cell_surrounds_it_with_itself() {
        let mut grid = Grid::new(1, 1, 1).unwrap();
        grid.set(0, 0, 1);
        Boundary::Wrap.fill_halo(&mut grid);
        assert!(grid.current().iter().all(|&s| s == 1));
    }

    #[test]
    fn clamp_copies_the_nearest_edge_cell() {
        let mut grid = numbered_3x3();
        Boundary::Clamp.fill_halo(&mut grid);
        // Corners copy the corner cell.
        assert_eq!(at(&grid, -1, -1), 1);
        assert_eq!(at(&grid, 3, -1), 3);
        assert_eq!(at(&grid, -1, 3), 7);
        assert_eq!(at(&grid, 3, 3), 9);
        // Edges copy the cell straight across.
        for i in 0..3 {
            assert_eq!(at(&grid, i, -1), (i + 1) as u8, "top");
            assert_eq!(at(&grid, i, 3), (i + 7) as u8, "bottom");
            assert_eq!(at(&grid, -1, i), (3 * i + 1) as u8, "left");
            assert_eq!(at(&grid, 3, i), (3 * i + 3) as u8, "right");
        }
        assert_eq!(at(&grid, 1, 1), 5, "visible cells are untouched");
    }

    #[test]
    fn clamp_works_with_a_thick_halo_and_a_single_row() {
        // A 3×1 grid with a two-cell halo: every halo cell takes the value of the nearest
        // visible cell, however far out it is.
        let mut grid = Grid::new(3, 1, 2).unwrap();
        for x in 0..3 {
            grid.set(x, 0, (x + 1) as u8);
        }
        Boundary::Clamp.fill_halo(&mut grid);
        for y in -2..=2 {
            assert_eq!(at(&grid, -2, y), 1);
            assert_eq!(at(&grid, -1, y), 1);
            assert_eq!(at(&grid, 1, y), 2);
            assert_eq!(at(&grid, 4, y), 3);
        }
    }

    #[test]
    fn id_round_trips() {
        for boundary in ALL {
            assert_eq!(Boundary::from_id(boundary.id()), Some(boundary));
        }
        assert_eq!(Boundary::from_id("reflect"), None);
    }
}
