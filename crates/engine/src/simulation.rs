//! `Simulation`: the engine's public Rust API. It owns the grid, the topology, the boundary
//! condition, the rule and the generation counter, and performs every edit.

use std::fmt;

use crate::boundary::Boundary;
use crate::grid::{Grid, GridError};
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
}

impl fmt::Display for SimulationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SimulationError::Grid(e) => e.fmt(f),
            SimulationError::Rule(e) => e.fmt(f),
            SimulationError::OutOfBounds { x, y } => {
                write!(f, "cell ({x}, {y}) is outside the grid")
            }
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
    topology: Topology,
    boundary: Boundary,
    rule: CompiledRule,
    generation: u64,
}

impl Simulation {
    /// Creates an all-dead simulation at generation 0.
    pub fn new(
        width: usize,
        height: usize,
        topology: Topology,
        boundary: Boundary,
        rule: &str,
    ) -> Result<Simulation, SimulationError> {
        // `?` returns early with the error if the call failed, converting it via `From`.
        let rule = parse_rule(rule, topology)?;
        let grid = Grid::new(width, height, topology.halo())?;
        Ok(Simulation {
            grid,
            topology,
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

    pub fn topology(&self) -> Topology {
        self.topology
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
            stepper::step(&mut self.grid, self.topology, self.boundary, &self.rule);
        }
        self.generation += u64::from(n);
    }

    /// Replaces the rule. On error the current rule stays.
    pub fn set_rule(&mut self, text: &str) -> Result<(), RuleError> {
        self.rule = parse_rule(text, self.topology)?;
        Ok(())
    }

    /// Replaces the rule with an already compiled one (e.g. from a raw table).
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
        let mut s =
            Simulation::new(width, height, Topology::SquareMoore, boundary, "B3/S23").unwrap();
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
    fn coordinates_outside_the_grid_are_errors() {
        let mut s = sim(3, 3, Boundary::Dead, &[]);
        assert_eq!(
            s.get(3, 0),
            Err(SimulationError::OutOfBounds { x: 3, y: 0 })
        );
        assert!(s.set(0, 3, 1).is_err());
    }

    #[test]
    fn a_failed_rule_change_keeps_the_old_rule() {
        let mut s = sim(3, 3, Boundary::Dead, &[]);
        assert!(s.set_rule("B9/S").is_err());
        assert_eq!(s.rule().name(), "B3/S23");
        s.set_rule("23/36").unwrap();
        assert_eq!(s.rule().name(), "B36/S23");
    }
}
