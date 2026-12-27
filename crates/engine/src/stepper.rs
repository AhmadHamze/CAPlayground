//! The stepper: advances a grid by one generation. This is the engine's hot loop.
//!
//! For each cell it counts live neighbors through precomputed buffer offsets, then looks up
//! the next state in the rule's table. Thanks to the halo there are no edge checks, and thanks
//! to the table there is no rule logic in the loop.

use crate::boundary::Boundary;
use crate::grid::Grid;
use crate::rule::CompiledRule;

/// Advances `grid` by one generation. The rule decides which cells are neighbors.
pub fn step(grid: &mut Grid, boundary: Boundary, rule: &CompiledRule) {
    let topology = rule.topology();
    debug_assert!(grid.halo() >= topology.halo(), "the halo is too thin");
    boundary.fill_halo(grid);

    let (width, height, halo, stride) = (grid.width(), grid.height(), grid.halo(), grid.stride());
    // A neighbor at (dx, dy) is `dy * stride + dx` positions away in the flat buffer.
    let deltas: Vec<isize> = topology
        .neighbor_offsets()
        .iter()
        .map(|&(dx, dy)| dy as isize * stride as isize + dx as isize)
        .collect();
    let (table, counts) = rule.table();
    let states = rule.states();

    let (current, next) = grid.buffers();
    for y in 0..height {
        let row_start = (y + halo) * stride + halo;
        for i in row_start..row_start + width {
            // Only state 1 counts as "live" for neighbor counts. That matches B/S rules now and
            // Generations rules later, where dying cells (states 2+) don't count.
            let live: usize = deltas
                .iter()
                .map(|&d| usize::from(current[i.wrapping_add_signed(d)] == 1))
                .sum();
            let state = current[i];
            next[i] = if state < states {
                table[usize::from(state) * counts + live]
            } else {
                0 // a state this rule doesn't know (e.g. left over from another rule) dies
            };
        }
    }
    grid.swap();
}
