//! Cell topologies: the shape of a cell and which cells count as its neighbors.
//!
//! A topology describes neighbors as `(dx, dy)` offsets, so rules and the stepper never assume
//! "8 neighbors". Adding hexagonal cells later means adding an offset list here, not new stepping
//! code. Which topology a simulation uses is decided by its rule (see `rule`).

/// The supported topologies.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Topology {
    /// Square cells; neighbors are the 8 cells touching an edge or a corner (Moore neighborhood).
    SquareMoore,
    /// Square cells; neighbors are the 4 cells sharing an edge: up, left, right and down (von
    /// Neumann neighborhood).
    SquareVonNeumann,
}

/// Every topology, in the order of their WASM codes.
pub const ALL: [Topology; 2] = [Topology::SquareMoore, Topology::SquareVonNeumann];

/// The 8 Moore neighbors, in row-major order starting top-left. `dy` grows downwards.
const SQUARE_MOORE_OFFSETS: [(i32, i32); 8] = [
    (-1, -1),
    (0, -1),
    (1, -1),
    (-1, 0),
    (1, 0),
    (-1, 1),
    (0, 1),
    (1, 1),
];

/// The 4 von Neumann neighbors, in row-major order.
const SQUARE_VON_NEUMANN_OFFSETS: [(i32, i32); 4] = [(0, -1), (-1, 0), (1, 0), (0, 1)];

impl Topology {
    /// Stable identifier used in serialized state, e.g. `"square-moore"`.
    pub fn id(self) -> &'static str {
        match self {
            Topology::SquareMoore => "square-moore",
            Topology::SquareVonNeumann => "square-von-neumann",
        }
    }

    /// The inverse of [`Topology::id`].
    pub fn from_id(id: &str) -> Option<Topology> {
        match id {
            "square-moore" => Some(Topology::SquareMoore),
            "square-von-neumann" => Some(Topology::SquareVonNeumann),
            _ => None,
        }
    }

    /// Neighbor offsets `(dx, dy)` relative to a cell.
    pub fn neighbor_offsets(self) -> &'static [(i32, i32)] {
        match self {
            Topology::SquareMoore => &SQUARE_MOORE_OFFSETS,
            Topology::SquareVonNeumann => &SQUARE_VON_NEUMANN_OFFSETS,
        }
    }

    /// How many neighbors each cell has. Rules use this to reject impossible counts.
    pub fn neighbor_count(self) -> usize {
        self.neighbor_offsets().len()
    }

    /// The width of the halo (ghost-cell border) the grid needs: the largest distance any
    /// neighbor offset reaches.
    pub fn halo(self) -> usize {
        self.neighbor_offsets()
            .iter()
            .map(|&(dx, dy)| dx.unsigned_abs().max(dy.unsigned_abs()) as usize)
            .max()
            .unwrap_or(0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn neighbors_are_distinct_and_exclude_the_cell_itself() {
        for topology in ALL {
            let offsets = topology.neighbor_offsets();
            assert!(!offsets.contains(&(0, 0)), "a cell is not its own neighbor");
            for (i, a) in offsets.iter().enumerate() {
                assert!(!offsets[i + 1..].contains(a), "duplicate offset {a:?}");
            }
        }
    }

    #[test]
    fn square_topologies_have_8_and_4_neighbors() {
        assert_eq!(Topology::SquareMoore.neighbor_count(), 8);
        assert_eq!(Topology::SquareVonNeumann.neighbor_count(), 4);
        for (dx, dy) in Topology::SquareVonNeumann.neighbor_offsets() {
            assert_eq!(
                dx.abs() + dy.abs(),
                1,
                "von Neumann neighbors share an edge"
            );
        }
    }

    #[test]
    fn every_topology_needs_a_halo_of_1() {
        // Changing the rule can change the topology without rebuilding the grid. That is only
        // sound while all halos are equal; see `Simulation::set_compiled_rule`.
        for topology in ALL {
            assert_eq!(topology.halo(), 1, "{topology:?}");
        }
    }

    #[test]
    fn id_round_trips() {
        for topology in ALL {
            assert_eq!(Topology::from_id(topology.id()), Some(topology));
        }
        assert_eq!(Topology::from_id("hexagonal"), None);
    }
}
