//! Rules: how a cell's next state follows from its current state and its neighbors.
//!
//! Rules are written as text (e.g. `B3/S23`) and compiled into a lookup table, so the stepper's
//! hot loop does one table lookup per cell instead of interpreting the rule. Parsing goes
//! through a registry: each rule family has a parser, and adding a family (Generations,
//! Hensel notation, MAP strings…) means adding a parser to `PARSERS`, not touching the stepper.
//!
//! The rule text also says which cells are neighbors (`B3/S23` means 8, `B13/S13V` means 4), so a
//! compiled rule carries its topology.

mod bs;

use std::fmt;

use crate::topology::Topology;

/// A rule compiled to a lookup table indexed by `(state, live-neighbor count)`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CompiledRule {
    /// Canonical text form, e.g. `B3/S23` for any of its accepted spellings.
    name: String,
    /// Number of cell states the rule uses (2 for B/S rules: dead and alive).
    states: u8,
    /// Which cells count as neighbors.
    topology: Topology,
    /// Entries per state: neighbor counts 0..=neighbor_count.
    counts: usize,
    /// `table[state * counts + live_neighbors]` is the next state.
    table: Vec<u8>,
}

impl CompiledRule {
    /// Builds a rule from a raw table, for rules defined outside the parsers (e.g. user code in
    /// phase 6). `table` must have `states × (neighbor_count + 1)` entries, each below `states`.
    pub fn from_table(
        name: impl Into<String>,
        states: u8,
        topology: Topology,
        table: Vec<u8>,
    ) -> Result<CompiledRule, RuleError> {
        let counts = topology.neighbor_count() + 1;
        if states < 2 {
            return Err(RuleError::new("a rule needs at least 2 states"));
        }
        if table.len() != usize::from(states) * counts {
            return Err(RuleError::new(format!(
                "a {states}-state rule table for the {} topology needs {} entries, got {}",
                topology.id(),
                usize::from(states) * counts,
                table.len()
            )));
        }
        if let Some(&bad) = table.iter().find(|&&next| next >= states) {
            return Err(RuleError::new(format!(
                "rule table entry {bad} is not a valid state (the rule has {states} states)"
            )));
        }
        Ok(CompiledRule {
            name: name.into(),
            states,
            topology,
            counts,
            table,
        })
    }

    /// The canonical text form of the rule.
    pub fn name(&self) -> &str {
        &self.name
    }

    /// Number of states the rule uses.
    pub fn states(&self) -> u8 {
        self.states
    }

    /// Which cells count as neighbors.
    pub fn topology(&self) -> Topology {
        self.topology
    }

    /// The lookup table and its row length (entries per state), for the stepper.
    pub fn table(&self) -> (&[u8], usize) {
        (&self.table, self.counts)
    }

    /// Next state of a cell in `state` with `live_neighbors` live neighbors.
    /// States the rule doesn't know (e.g. 7 in a 2-state rule) die.
    pub fn next_state(&self, state: u8, live_neighbors: usize) -> u8 {
        if state >= self.states {
            return 0;
        }
        self.table[usize::from(state) * self.counts + live_neighbors]
    }
}

/// Why a rule string could not be parsed. The message is written for end users.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RuleError {
    message: String,
}

impl RuleError {
    fn new(message: impl Into<String>) -> RuleError {
        RuleError {
            message: message.into(),
        }
    }

    pub fn message(&self) -> &str {
        &self.message
    }
}

impl fmt::Display for RuleError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

/// A rule family's parser. Returns `None` if the text isn't written in this family's notation
/// at all (so the next parser gets a try), or `Some(result)` if it is.
type Parser = fn(&str) -> Option<Result<CompiledRule, RuleError>>;

/// The registry: parsers are tried in order.
const PARSERS: &[Parser] = &[bs::parse];

/// Parses a rule string.
pub fn parse_rule(text: &str) -> Result<CompiledRule, RuleError> {
    let text = text.trim();
    if text.is_empty() {
        return Err(RuleError::new("the rule is empty"));
    }
    PARSERS
        .iter()
        .find_map(|parse| parse(text))
        .unwrap_or_else(|| {
            Err(RuleError::new(format!(
                "\"{text}\" is not a rule notation this app knows; try B/S notation such as B3/S23"
            )))
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    const MOORE: Topology = Topology::SquareMoore;

    #[test]
    fn empty_and_unknown_rules_are_rejected() {
        assert_eq!(parse_rule("  ").unwrap_err().message(), "the rule is empty");
        let err = parse_rule("hello").unwrap_err();
        assert!(err.message().contains("B3/S23"), "{err}");
    }

    #[test]
    fn surrounding_whitespace_is_ignored() {
        assert_eq!(parse_rule("  B3/S23\n").unwrap().name(), "B3/S23");
    }

    #[test]
    fn from_table_validates_shape_and_entries() {
        let ok = CompiledRule::from_table("custom", 2, MOORE, vec![0; 18]).unwrap();
        assert_eq!(ok.name(), "custom");
        assert!(CompiledRule::from_table("x", 2, MOORE, vec![0; 17]).is_err());
        assert!(CompiledRule::from_table("x", 2, MOORE, vec![2; 18]).is_err());
        assert!(CompiledRule::from_table("x", 1, MOORE, vec![0; 9]).is_err());
    }

    #[test]
    fn unknown_states_die() {
        let life = parse_rule("B3/S23").unwrap();
        assert_eq!(life.next_state(7, 3), 0);
    }
}
