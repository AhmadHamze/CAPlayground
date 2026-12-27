//! B/S notation for outer-totalistic 2-state rules ("Life-like" rules).
//!
//! `B3/S23` means: a dead cell is **b**orn with exactly 3 live neighbors, and a live cell
//! **s**urvives with 2 or 3; every other cell is dead in the next generation. Accepted spellings:
//! - `B3/S23`, any letter case, sections in either order (`S23/B3`), slash optional (`B3S23`);
//! - the older S/B form without letters, survival first: `23/3`.
//!
//! A final `V` (Golly's notation) selects the 4-cell von Neumann neighborhood instead of the usual
//! 8-cell Moore one: `B13/S13V` is the parity rule, where a cell's next state is the sum of its
//! up, down, left and right neighbors modulo 2.
//!
//! The canonical form is `B<sorted digits>/S<sorted digits>`, e.g. `B2/S` for Seeds, plus the `V`
//! if there is one.

use super::{CompiledRule, RuleError};
use crate::topology::Topology;

/// Claims text that starts like B/S or S/B notation; see the module docs.
pub fn parse(text: &str) -> Option<Result<CompiledRule, RuleError>> {
    let (text, topology) = match text.strip_suffix(['V', 'v']) {
        Some(rest) => (rest, Topology::SquareVonNeumann),
        None => (text, Topology::SquareMoore),
    };
    let first = text.chars().next()?;
    match first {
        'B' | 'b' | 'S' | 's' => Some(parse_lettered(text, topology)),
        '0'..='9' | '/' => Some(parse_legacy(text, topology)),
        _ => None,
    }
}

/// `B3/S23`, `S23/B3`, `b3s23`…
fn parse_lettered(text: &str, topology: Topology) -> Result<CompiledRule, RuleError> {
    // `Option<Vec<usize>>`: `None` until the section's letter has been seen.
    let mut birth: Option<Vec<usize>> = None;
    let mut survival: Option<Vec<usize>> = None;
    // The section digits are currently going into: 'B' or 'S'.
    let mut section = 'B';
    let mut previous = ' ';

    for (index, c) in text.chars().enumerate() {
        let position = index + 1;
        match c {
            'B' | 'b' | 'S' | 's' => {
                section = c.to_ascii_uppercase();
                let slot = if section == 'B' {
                    &mut birth
                } else {
                    &mut survival
                };
                if slot.is_some() {
                    return Err(RuleError::new(format!(
                        "the {section} section appears twice (position {position})"
                    )));
                }
                *slot = Some(Vec::new());
            }
            '0'..='9' => {
                // The first character is always a letter, so the current section exists.
                let slot = if section == 'B' {
                    &mut birth
                } else {
                    &mut survival
                };
                let digits = slot.as_mut().expect("a section letter comes first");
                add_digit(digits, c, position, section, topology)?;
            }
            '/' => {
                if previous == '/' {
                    return Err(RuleError::new(format!(
                        "unexpected second '/' at position {position}"
                    )));
                }
            }
            _ => {
                return Err(RuleError::new(format!(
                    "unexpected '{c}' at position {position}; B/S rules contain only B, S, digits and '/', plus an optional V at the end"
                )));
            }
        }
        previous = c;
    }

    match (birth, survival) {
        (Some(birth), Some(survival)) => Ok(compile(&birth, &survival, topology)),
        (None, _) => Err(RuleError::new(
            "the rule has no B section; write B with no digits if nothing is born, e.g. B/S23",
        )),
        (_, None) => Err(RuleError::new(
            "the rule has no S section; write S with no digits if nothing survives, e.g. B2/S",
        )),
    }
}

/// `23/3`: survival digits, a slash, birth digits.
fn parse_legacy(text: &str, topology: Topology) -> Result<CompiledRule, RuleError> {
    let mut survival = Vec::new();
    let mut birth = Vec::new();
    let mut seen_slash = false;
    for (index, c) in text.chars().enumerate() {
        let position = index + 1;
        match c {
            '/' if seen_slash => {
                return Err(RuleError::new(format!(
                    "unexpected second '/' at position {position}"
                )));
            }
            '/' => seen_slash = true,
            '0'..='9' if seen_slash => add_digit(&mut birth, c, position, 'B', topology)?,
            '0'..='9' => add_digit(&mut survival, c, position, 'S', topology)?,
            _ => {
                return Err(RuleError::new(format!(
                    "unexpected '{c}' at position {position}; S/B rules like 23/3 contain only digits and one '/', plus an optional V at the end"
                )));
            }
        }
    }
    if !seen_slash {
        return Err(RuleError::new(
            "a rule without letters needs a '/' between survival and birth counts, e.g. 23/3",
        ));
    }
    Ok(compile(&birth, &survival, topology))
}

/// Validates one neighbor-count digit and appends it to its section.
fn add_digit(
    digits: &mut Vec<usize>,
    c: char,
    position: usize,
    section: char,
    topology: Topology,
) -> Result<(), RuleError> {
    let count = c.to_digit(10).expect("caller passes an ASCII digit") as usize;
    let max = topology.neighbor_count();
    if count > max {
        return Err(RuleError::new(format!(
            "{count} (position {position}) is not a possible neighbor count: cells in the {} topology have {max} neighbors",
            topology.id()
        )));
    }
    if digits.contains(&count) {
        return Err(RuleError::new(format!(
            "{count} appears twice in the {section} section (position {position})"
        )));
    }
    digits.push(count);
    Ok(())
}

/// Builds the canonical name and the lookup table.
fn compile(birth: &[usize], survival: &[usize], topology: Topology) -> CompiledRule {
    let counts = topology.neighbor_count() + 1;
    let mut table = vec![0u8; 2 * counts];
    for &count in birth {
        table[count] = 1; // state 0 (dead) row
    }
    for &count in survival {
        table[counts + count] = 1; // state 1 (alive) row
    }
    let suffix = match topology {
        Topology::SquareMoore => "",
        Topology::SquareVonNeumann => "V",
    };
    let name = format!(
        "B{}/S{}{suffix}",
        sorted_digits(birth),
        sorted_digits(survival)
    );
    CompiledRule::from_table(name, 2, topology, table).expect("B/S tables are always valid")
}

fn sorted_digits(digits: &[usize]) -> String {
    let mut sorted = digits.to_vec();
    sorted.sort_unstable();
    sorted.iter().map(|d| d.to_string()).collect()
}

#[cfg(test)]
mod tests {
    use crate::rule::parse_rule;
    use crate::topology::Topology;

    fn error(text: &str) -> String {
        parse_rule(text).unwrap_err().message().to_string()
    }

    #[test]
    fn life_follows_b3_s23() {
        let life = parse_rule("B3/S23").unwrap();
        for count in 0..=8 {
            assert_eq!(
                life.next_state(0, count),
                u8::from(count == 3),
                "birth with {count}"
            );
            assert_eq!(
                life.next_state(1, count),
                u8::from(count == 2 || count == 3),
                "survival with {count}"
            );
        }
    }

    #[test]
    fn all_spellings_of_life_are_the_same_rule() {
        let canonical = parse_rule("B3/S23").unwrap();
        for spelling in ["b3/s23", "S23/B3", "B3S23", "s23b3", "23/3", "B3/S32"] {
            let rule = parse_rule(spelling).unwrap();
            assert_eq!(rule, canonical, "{spelling}");
        }
    }

    #[test]
    fn empty_sections_are_allowed() {
        assert_eq!(parse_rule("B2/S").unwrap().name(), "B2/S");
        assert_eq!(parse_rule("/2").unwrap().name(), "B2/S");
        assert_eq!(parse_rule("B/S").unwrap().name(), "B/S");
        assert_eq!(parse_rule("B0/S8").unwrap().name(), "B0/S8");
    }

    #[test]
    fn digits_are_sorted_in_the_canonical_name() {
        assert_eq!(parse_rule("B63/S32").unwrap().name(), "B36/S23");
        assert_eq!(parse_rule("3678/34678").unwrap().name(), "B34678/S3678");
    }

    #[test]
    fn parity_is_b13_s13_with_4_neighbors() {
        let parity = parse_rule("B13/S13V").unwrap();
        assert_eq!(parity.topology(), Topology::SquareVonNeumann);
        for state in 0..=1 {
            for sum in 0..=4 {
                assert_eq!(
                    parity.next_state(state, sum),
                    (sum % 2) as u8,
                    "state {state}, sum {sum}"
                );
            }
        }
    }

    #[test]
    fn the_v_suffix_works_with_every_spelling() {
        let canonical = parse_rule("B13/S13V").unwrap();
        assert_eq!(canonical.name(), "B13/S13V");
        for spelling in ["b31/s13v", "S13/B13V", "B13S13V", "13/13V"] {
            assert_eq!(parse_rule(spelling).unwrap(), canonical, "{spelling}");
        }
        assert_eq!(parse_rule("B2/SV").unwrap().name(), "B2/SV");
        assert_eq!(
            parse_rule("B13/S13").unwrap().topology(),
            Topology::SquareMoore
        );
    }

    #[test]
    fn v_rules_reject_impossible_counts_and_misplaced_suffixes() {
        assert!(error("B5/S13V").contains("5 (position 2) is not a possible neighbor count"));
        assert!(error("B5/S13V").contains("4 neighbors"));
        assert!(error("B13V/S13").contains("unexpected 'V' at position 4"));
        assert!(error("B13/S13VV").contains("unexpected 'V'"));
        assert!(error("V").contains("not a rule notation"));
    }

    #[test]
    fn errors_explain_the_problem() {
        assert!(error("B9/S23").contains("9 (position 2) is not a possible neighbor count"));
        assert!(error("B9/S23").contains("8 neighbors"));
        assert!(error("B3/S2x").contains("unexpected 'x' at position 6"));
        assert!(error("B33/S23").contains("3 appears twice in the B section (position 3)"));
        assert!(error("B3/B4").contains("B section appears twice"));
        assert!(error("B3").contains("no S section"));
        assert!(error("S23").contains("no B section"));
        assert!(error("B3//S23").contains("second '/' at position 4"));
        assert!(error("23").contains("needs a '/'"));
        assert!(error("2/3/4").contains("second '/'"));
        assert!(error("B3 / S23").contains("unexpected ' ' at position 3"));
    }
}
