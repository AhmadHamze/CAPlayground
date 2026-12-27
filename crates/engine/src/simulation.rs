//! `Simulation`: the engine's public Rust API. It owns the grid, the boundary condition, the rule
//! (which brings its topology) and the generation counter, and performs every edit.

use std::fmt;

use crate::boundary::Boundary;
use crate::grid::{Grid, GridError};
use crate::pattern::{Pattern, Transform};
use crate::rng::{DEFAULT_STREAM, Pcg32};
use crate::rule::{CompiledRule, RuleError, parse_rule};
use crate::stepper;
use crate::topology::Topology;

/// Everything that can go wrong when using a [`Simulation`]. Each variant is a mistake in the
/// input (a user's or the UI's), never an internal failure, and the engine never panics on them.
#[derive(Debug, Clone, PartialEq)]
pub enum SimulationError {
    Grid(GridError),
    Rule(RuleError),
    /// A cell coordinate outside the grid.
    OutOfBounds {
        x: usize,
        y: usize,
    },
    /// A random density outside 0..=1 (or not a number).
    InvalidDensity(f64),
    /// A cell array whose length doesn't match the grid.
    CellCount {
        expected: usize,
        actual: usize,
    },
    /// A pattern wider or taller than the grid; wrapping would overlap it with itself.
    PatternTooLarge {
        pattern: (usize, usize),
        grid: (usize, usize),
    },
}

impl fmt::Display for SimulationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SimulationError::Grid(e) => e.fmt(f),
            SimulationError::Rule(e) => e.fmt(f),
            SimulationError::OutOfBounds { x, y } => {
                write!(f, "cell ({x}, {y}) is outside the grid")
            }
            SimulationError::InvalidDensity(d) => {
                write!(f, "density {d} is invalid: it must be between 0 and 1")
            }
            SimulationError::CellCount { expected, actual } => {
                write!(f, "expected {expected} cells, got {actual}")
            }
            SimulationError::PatternTooLarge { pattern, grid } => write!(
                f,
                "the {}×{} pattern doesn't fit on the {}×{} grid",
                pattern.0, pattern.1, grid.0, grid.1
            ),
        }
    }
}

// `From` conversions let the `?` operator turn a GridError or RuleError into a SimulationError.
impl From<GridError> for SimulationError {
    fn from(e: GridError) -> Self {
        SimulationError::Grid(e)
    }
}

impl From<RuleError> for SimulationError {
    fn from(e: RuleError) -> Self {
        SimulationError::Rule(e)
    }
}

/// A bounded cellular automaton.
#[derive(Debug, Clone)]
pub struct Simulation {
    grid: Grid,
    boundary: Boundary,
    rule: CompiledRule,
    generation: u64,
}

impl Simulation {
    /// Creates an all-dead simulation at generation 0.
    pub fn new(
        width: usize,
        height: usize,
        boundary: Boundary,
        rule: &str,
    ) -> Result<Simulation, SimulationError> {
        // `?` returns early with the error if the call failed, converting it via `From`.
        let rule = parse_rule(rule)?;
        let grid = Grid::new(width, height, rule.topology().halo())?;
        Ok(Simulation {
            grid,
            boundary,
            rule,
            generation: 0,
        })
    }

    pub fn width(&self) -> usize {
        self.grid.width()
    }

    pub fn height(&self) -> usize {
        self.grid.height()
    }

    /// Which cells are neighbors; decided by the rule.
    pub fn topology(&self) -> Topology {
        self.rule.topology()
    }

    pub fn boundary(&self) -> Boundary {
        self.boundary
    }

    pub fn rule(&self) -> &CompiledRule {
        &self.rule
    }

    pub fn generation(&self) -> u64 {
        self.generation
    }

    /// Read access to the grid (cells, stride, halo), e.g. for the WASM boundary and tests.
    pub fn grid(&self) -> &Grid {
        &self.grid
    }

    /// Advances `n` generations.
    pub fn step(&mut self, n: u32) {
        for _ in 0..n {
            stepper::step(&mut self.grid, self.boundary, &self.rule);
        }
        self.generation += u64::from(n);
    }

    /// Replaces the rule, and with it the topology. On error the current rule stays.
    pub fn set_rule(&mut self, text: &str) -> Result<(), RuleError> {
        self.set_compiled_rule(parse_rule(text)?);
        Ok(())
    }

    /// Replaces the rule with an already compiled one (e.g. from a raw table).
    ///
    /// The grid keeps its halo, which works because every topology needs the same one (a test
    /// in `topology` checks this). A wider neighborhood would have to rebuild the grid here.
    pub fn set_compiled_rule(&mut self, rule: CompiledRule) {
        self.rule = rule;
    }

    pub fn set_boundary(&mut self, boundary: Boundary) {
        self.boundary = boundary;
    }

    /// Sets the generation counter, e.g. when restoring serialized state.
    pub fn set_generation(&mut self, generation: u64) {
        self.generation = generation;
    }

    /// State of cell `(x, y)`.
    pub fn get(&self, x: usize, y: usize) -> Result<u8, SimulationError> {
        self.check(x, y)?;
        Ok(self.grid.get(x, y))
    }

    /// Sets cell `(x, y)` to `state`.
    pub fn set(&mut self, x: usize, y: usize, state: u8) -> Result<(), SimulationError> {
        self.check(x, y)?;
        self.grid.set(x, y, state);
        Ok(())
    }

    /// Toggles cell `(x, y)`: dead becomes 1, any other state becomes dead.
    pub fn toggle(&mut self, x: usize, y: usize) -> Result<(), SimulationError> {
        let state = self.get(x, y)?;
        self.grid.set(x, y, if state == 0 { 1 } else { 0 });
        Ok(())
    }

    /// Kills every cell and resets the generation counter.
    pub fn clear(&mut self) {
        self.grid.clear();
        self.generation = 0;
    }

    /// Fills the grid at random: each cell becomes 1 with probability `density`, else dead.
    /// The same seed always gives the same grid. Resets the generation counter.
    pub fn randomize(&mut self, density: f64, seed: u32) -> Result<(), SimulationError> {
        if !(0.0..=1.0).contains(&density) {
            // Also catches NaN: NaN is not contained in any range.
            return Err(SimulationError::InvalidDensity(density));
        }
        let mut rng = Pcg32::new(u64::from(seed), DEFAULT_STREAM);
        for y in 0..self.height() {
            for x in 0..self.width() {
                self.grid.set(x, y, u8::from(rng.chance(density)));
            }
        }
        self.generation = 0;
        Ok(())
    }

    /// Changes the grid size, keeping the content centered: growing adds equal margins (the
    /// extra cell, if odd, goes right/bottom); shrinking crops equally (the extra cell, if odd,
    /// comes off the left/top). Rule, boundary and generation are kept.
    pub fn resize(&mut self, width: usize, height: usize) -> Result<(), SimulationError> {
        let mut grid = Grid::new(width, height, self.topology().halo())?;
        let offset_x = (width as isize - self.width() as isize).div_euclid(2);
        let offset_y = (height as isize - self.height() as isize).div_euclid(2);
        for y in 0..self.height() {
            for x in 0..self.width() {
                let (nx, ny) = (x as isize + offset_x, y as isize + offset_y);
                if nx >= 0 && ny >= 0 && grid.contains(nx as usize, ny as usize) {
                    grid.set(nx as usize, ny as usize, self.grid.get(x, y));
                }
            }
        }
        self.grid = grid;
        Ok(())
    }

    /// Stamps `pattern`, transformed, with its top-left corner at `(x, y)`. Overwrites the whole
    /// rectangle it covers (dead pattern cells clear the grid) and wraps around the grid edges
    /// whatever the boundary condition.
    pub fn stamp(
        &mut self,
        pattern: &Pattern,
        x: usize,
        y: usize,
        transform: Transform,
    ) -> Result<(), SimulationError> {
        self.check(x, y)?;
        let pattern = pattern.transformed(transform);
        let (width, height) = (self.width(), self.height());
        if pattern.width() > width || pattern.height() > height {
            return Err(SimulationError::PatternTooLarge {
                pattern: (pattern.width(), pattern.height()),
                grid: (width, height),
            });
        }
        for py in 0..pattern.height() {
            for px in 0..pattern.width() {
                self.grid
                    .set((x + px) % width, (y + py) % height, pattern.get(px, py));
            }
        }
        Ok(())
    }

    /// Replaces every visible cell from `cells`, row-major (`width × height` states), e.g. when
    /// restoring serialized state.
    pub fn set_cells(&mut self, cells: &[u8]) -> Result<(), SimulationError> {
        let (width, height) = (self.width(), self.height());
        if cells.len() != width * height {
            return Err(SimulationError::CellCount {
                expected: width * height,
                actual: cells.len(),
            });
        }
        // `chunks_exact(width)` splits the slice into rows of exactly `width` cells.
        for (y, row) in cells.chunks_exact(width).enumerate() {
            for (x, &state) in row.iter().enumerate() {
                self.grid.set(x, y, state);
            }
        }
        Ok(())
    }

    /// Number of non-dead cells.
    pub fn population(&self) -> usize {
        self.grid.cells().filter(|&s| s != 0).count()
    }

    fn check(&self, x: usize, y: usize) -> Result<(), SimulationError> {
        if self.grid.contains(x, y) {
            Ok(())
        } else {
            Err(SimulationError::OutOfBounds { x, y })
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A simulation with the given live cells.
    pub(crate) fn sim(
        width: usize,
        height: usize,
        boundary: Boundary,
        live: &[(usize, usize)],
    ) -> Simulation {
        let mut s = Simulation::new(width, height, boundary, "B3/S23").unwrap();
        for &(x, y) in live {
            s.set(x, y, 1).unwrap();
        }
        s
    }

    /// Live cells, sorted, for comparisons.
    pub(crate) fn live(s: &Simulation) -> Vec<(usize, usize)> {
        let mut cells = Vec::new();
        for y in 0..s.height() {
            for x in 0..s.width() {
                if s.get(x, y).unwrap() != 0 {
                    cells.push((x, y));
                }
            }
        }
        cells
    }

    #[test]
    fn blinker_alternates_with_period_2() {
        let mut s = sim(5, 5, Boundary::Dead, &[(1, 2), (2, 2), (3, 2)]);
        s.step(1);
        assert_eq!(live(&s), vec![(2, 1), (2, 2), (2, 3)]);
        s.step(1);
        assert_eq!(live(&s), vec![(1, 2), (2, 2), (3, 2)]);
        assert_eq!(s.generation(), 2);
    }

    #[test]
    fn block_is_still() {
        let block = [(1, 1), (2, 1), (1, 2), (2, 2)];
        let mut s = sim(4, 4, Boundary::Dead, &block);
        s.step(5);
        assert_eq!(live(&s), block.to_vec());
    }

    #[test]
    fn blinker_across_the_wrap_edge_still_oscillates() {
        // Horizontal blinker centered on column 0 of a torus: its cells are at x = 4, 0, 1.
        let mut s = sim(5, 5, Boundary::Wrap, &[(4, 2), (0, 2), (1, 2)]);
        s.step(1);
        assert_eq!(live(&s), vec![(0, 1), (0, 2), (0, 3)]);
        s.step(1);
        assert_eq!(live(&s), vec![(0, 2), (1, 2), (4, 2)]);
    }

    #[test]
    fn the_same_blinker_at_a_dead_edge_dies_differently() {
        let mut s = sim(5, 5, Boundary::Dead, &[(4, 2), (0, 2), (1, 2)]);
        s.step(1);
        // (0, 2) has 1 live neighbor (1, 2) → dies; (1, 2) has 1 → dies; (4, 2) has 0 → dies.
        // Births: (0, 1) and (0, 3) have only 2 live neighbors → no births.
        assert_eq!(s.population(), 0);
    }

    #[test]
    fn a_lone_corner_cell_is_still_under_clamp_but_dies_at_a_dead_edge() {
        // With clamp, the three halo cells around the corner all copy the corner cell, so it
        // sees 3 live neighbors (itself, three times) and survives under B3/S23. Its visible
        // neighbors see at most 2 and stay dead.
        let mut s = sim(5, 5, Boundary::Clamp, &[(0, 0)]);
        s.step(4);
        assert_eq!(live(&s), vec![(0, 0)]);

        let mut s = sim(5, 5, Boundary::Dead, &[(0, 0)]);
        s.step(1);
        assert_eq!(s.population(), 0);
    }

    #[test]
    fn a_domino_on_the_clamp_edge_is_a_still_life() {
        // Two live cells on the top edge: each sees its partner, its own mirror copy and the
        // partner's mirror copy (3 → survives). Below them, cells see at most 2 → no births.
        let mut s = sim(6, 6, Boundary::Clamp, &[(2, 0), (3, 0)]);
        s.step(3);
        assert_eq!(live(&s), vec![(2, 0), (3, 0)]);
    }

    #[test]
    fn coordinates_outside_the_grid_are_errors() {
        let mut s = sim(3, 3, Boundary::Dead, &[]);
        assert_eq!(
            s.get(3, 0),
            Err(SimulationError::OutOfBounds { x: 3, y: 0 })
        );
        assert!(s.set(0, 3, 1).is_err());
    }

    #[test]
    fn toggle_flips_between_dead_and_alive() {
        let mut s = sim(3, 3, Boundary::Dead, &[]);
        s.toggle(1, 1).unwrap();
        assert_eq!(s.get(1, 1), Ok(1));
        s.set(0, 0, 3).unwrap();
        s.toggle(0, 0).unwrap();
        s.toggle(1, 1).unwrap();
        assert_eq!(s.population(), 0);
        assert!(s.toggle(3, 3).is_err());
    }

    #[test]
    fn clear_kills_everything_and_resets_the_generation() {
        let mut s = sim(4, 4, Boundary::Dead, &[(1, 1), (2, 1), (1, 2), (2, 2)]);
        s.step(3);
        s.clear();
        assert_eq!((s.population(), s.generation()), (0, 0));
    }

    #[test]
    fn randomize_is_reproducible() {
        let mut a = sim(32, 32, Boundary::Dead, &[]);
        let mut b = sim(32, 32, Boundary::Dead, &[]);
        a.randomize(0.4, 99).unwrap();
        b.randomize(0.4, 99).unwrap();
        assert_eq!(live(&a), live(&b));
        b.randomize(0.4, 100).unwrap();
        assert_ne!(live(&a), live(&b));
        let fraction = a.population() as f64 / 1024.0;
        assert!((0.3..0.5).contains(&fraction), "{fraction}");
    }

    #[test]
    fn randomize_extremes_and_invalid_densities() {
        let mut s = sim(8, 8, Boundary::Dead, &[]);
        s.randomize(1.0, 1).unwrap();
        assert_eq!(s.population(), 64);
        s.randomize(0.0, 1).unwrap();
        assert_eq!(s.population(), 0);
        for bad in [-0.1, 1.5, f64::NAN] {
            assert!(matches!(
                s.randomize(bad, 1),
                Err(SimulationError::InvalidDensity(_))
            ));
        }
    }

    #[test]
    fn resize_keeps_content_centered() {
        // A blinker in the middle of 5×5 stays in the middle of 7×7 and of 3×3.
        let mut s = sim(5, 5, Boundary::Wrap, &[(1, 2), (2, 2), (3, 2)]);
        s.step(1);
        s.resize(7, 7).unwrap();
        assert_eq!(live(&s), vec![(3, 2), (3, 3), (3, 4)]);
        s.resize(3, 3).unwrap();
        assert_eq!(live(&s), vec![(1, 0), (1, 1), (1, 2)]);
        assert_eq!((s.generation(), s.boundary()), (1, Boundary::Wrap));
        assert!(s.resize(0, 3).is_err());
        assert_eq!(
            (s.width(), s.height()),
            (3, 3),
            "a failed resize changes nothing"
        );
    }

    #[test]
    fn resize_with_odd_differences() {
        let mut s = sim(4, 1, Boundary::Dead, &[(0, 0), (3, 0)]);
        s.resize(5, 1).unwrap(); // grows by 1: the extra column goes right
        assert_eq!(live(&s), vec![(0, 0), (3, 0)]);
        s.resize(4, 1).unwrap(); // shrinks by 1: the extra column comes off the left
        assert_eq!(live(&s), vec![(2, 0)]);
    }

    fn glider() -> Pattern {
        // .o.
        // ..o
        // ooo
        Pattern::new(3, 3, vec![0, 1, 0, 0, 0, 1, 1, 1, 1]).unwrap()
    }

    #[test]
    fn stamp_overwrites_the_whole_rectangle() {
        let mut s = sim(5, 5, Boundary::Dead, &[]);
        s.randomize(1.0, 0).unwrap();
        s.stamp(&glider(), 1, 1, Transform::default()).unwrap();
        // Inside the rectangle: exactly the glider. Outside: still all alive.
        assert_eq!(s.get(1, 1), Ok(0));
        assert_eq!(s.get(2, 1), Ok(1));
        assert_eq!(s.get(0, 0), Ok(1));
        assert_eq!(s.population(), 25 - 9 + 5);
    }

    #[test]
    fn stamp_wraps_around_edges_even_with_dead_boundary() {
        let mut s = sim(5, 5, Boundary::Dead, &[]);
        s.stamp(&glider(), 4, 4, Transform::default()).unwrap();
        // Glider cells (1,0) (2,1) (0,2) (1,2) (2,2), shifted by (4, 4) modulo 5, land at
        // (0,4) (1,0) (4,1) (0,1) (1,1). `live` lists them row by row.
        assert_eq!(live(&s), vec![(1, 0), (0, 1), (1, 1), (4, 1), (0, 4)]);
    }

    #[test]
    fn stamp_rejects_bad_placements() {
        let mut s = sim(3, 3, Boundary::Dead, &[]);
        assert!(matches!(
            s.stamp(
                &Pattern::new(4, 1, vec![1; 4]).unwrap(),
                0,
                0,
                Transform::default()
            ),
            Err(SimulationError::PatternTooLarge { .. })
        ));
        assert!(s.stamp(&glider(), 3, 0, Transform::default()).is_err());
        // A 3×1 pattern turned a quarter is 1×3; on a 3×2 grid it is too tall.
        let mut wide = sim(3, 2, Boundary::Dead, &[]);
        let bar = Pattern::new(3, 1, vec![1; 3]).unwrap();
        assert!(wide.stamp(&bar, 0, 0, Transform::default()).is_ok());
        assert!(
            wide.stamp(
                &bar,
                0,
                0,
                Transform {
                    rotation: 1,
                    flip: false
                }
            )
            .is_err()
        );
    }

    #[test]
    fn set_cells_replaces_the_grid_row_by_row() {
        let mut s = sim(3, 2, Boundary::Dead, &[(0, 0)]);
        s.set_cells(&[0, 1, 0, 0, 0, 2]).unwrap();
        assert_eq!(live(&s), vec![(1, 0), (2, 1)]);
        assert_eq!(s.get(2, 1), Ok(2));
        assert_eq!(
            s.set_cells(&[0; 5]),
            Err(SimulationError::CellCount {
                expected: 6,
                actual: 5
            })
        );
    }

    #[test]
    fn a_failed_rule_change_keeps_the_old_rule() {
        let mut s = sim(3, 3, Boundary::Dead, &[]);
        assert!(s.set_rule("B9/S").is_err());
        assert_eq!(s.rule().name(), "B3/S23");
        s.set_rule("23/36").unwrap();
        assert_eq!(s.rule().name(), "B36/S23");
    }

    #[test]
    fn parity_ignores_diagonals_and_the_cell_itself() {
        // Three live cells in an L. New state = (up + down + left + right) mod 2.
        let mut s = sim(5, 5, Boundary::Dead, &[(2, 1), (2, 2), (3, 2)]);
        s.set_rule("B13/S13V").unwrap();
        s.step(1);
        let mut expected = Vec::new();
        let start = [(2i32, 1i32), (2, 2), (3, 2)];
        for y in 0..5i32 {
            for x in 0..5i32 {
                let sum = start
                    .iter()
                    .filter(|&&(cx, cy)| (cx - x).abs() + (cy - y).abs() == 1)
                    .count();
                if sum % 2 == 1 {
                    expected.push((x as usize, y as usize));
                }
            }
        }
        let mut actual = live(&s);
        actual.sort_unstable();
        expected.sort_unstable();
        assert_eq!(actual, expected);
    }

    #[test]
    fn changing_the_rule_changes_the_topology_and_keeps_the_cells() {
        let mut s = sim(5, 5, Boundary::Dead, &[(2, 2)]);
        assert_eq!(s.topology(), Topology::SquareMoore);
        s.set_rule("B13/S13V").unwrap();
        assert_eq!(s.topology(), Topology::SquareVonNeumann);
        assert_eq!(live(&s), [(2, 2)]);
        assert!(s.set_rule("B5/SV").is_err());
        assert_eq!(s.topology(), Topology::SquareVonNeumann);
        s.set_rule("B3/S23").unwrap();
        assert_eq!(s.topology(), Topology::SquareMoore);
    }
}
