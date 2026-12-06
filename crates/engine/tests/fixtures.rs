//! Runs every pattern in `/fixtures` natively and checks its `#C test:` expectations.
//! The format is described in `fixtures/README.md`.

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

use ca_engine::boundary::Boundary;
use ca_engine::formats::rle::{self, Rle};
use ca_engine::pattern::{Pattern, Transform};
use ca_engine::simulation::Simulation;
use ca_engine::topology::Topology;

/// One `#C test:` line.
#[derive(Debug)]
enum Expectation {
    Still,
    Oscillator { period: u32 },
    Spaceship { period: u32, dx: i64, dy: i64 },
    Population { after: u32, count: usize },
    Evolve { after: u32, expect: String },
}

impl Expectation {
    /// Dead margin needed around an unbounded pattern so the edges can't affect the result:
    /// activity spreads at most one cell per generation.
    fn margin(&self) -> usize {
        let generations = match self {
            Expectation::Still => 1,
            Expectation::Oscillator { period } | Expectation::Spaceship { period, .. } => *period,
            Expectation::Population { after, .. } | Expectation::Evolve { after, .. } => *after,
        };
        generations as usize + 2
    }
}

fn parse_expectation(line: &str) -> Result<Expectation, String> {
    let mut words = line.split_whitespace();
    let kind = words.next().ok_or("empty test line")?;
    let args: HashMap<&str, &str> = words
        .map(|word| {
            word.split_once('=')
                .ok_or(format!("expected key=value, got \"{word}\""))
        })
        .collect::<Result<_, _>>()?;
    // A small closure that looks up and parses one argument.
    let number = |key: &str| -> Result<i64, String> {
        let value = args.get(key).ok_or(format!("{kind} needs {key}="))?;
        value
            .parse()
            .map_err(|_| format!("{key}={value} is not a number"))
    };
    Ok(match kind {
        "still" => Expectation::Still,
        "oscillator" => Expectation::Oscillator {
            period: number("period")? as u32,
        },
        "spaceship" => Expectation::Spaceship {
            period: number("period")? as u32,
            dx: number("dx")?,
            dy: number("dy")?,
        },
        "population" => Expectation::Population {
            after: number("after")? as u32,
            count: number("count")? as usize,
        },
        "evolve" => Expectation::Evolve {
            after: number("after")? as u32,
            expect: args
                .get("expect")
                .ok_or("evolve needs expect=")?
                .to_string(),
        },
        other => return Err(format!("unknown expectation \"{other}\"")),
    })
}

/// A simulation with the fixture's pattern placed on it, and where the pattern's top-left went.
fn setup(rle: &Rle, margin: usize) -> Result<(Simulation, (usize, usize)), String> {
    let rule = rle.rule.as_deref().unwrap_or("B3/S23");
    let pattern = &rle.pattern;
    let (width, height, boundary, origin) = match rle.bounded_grid {
        Some(grid) => (grid.width, grid.height, grid.boundary, (0, 0)),
        None => (
            pattern.width() + 2 * margin,
            pattern.height() + 2 * margin,
            Boundary::Dead,
            (margin, margin),
        ),
    };
    let mut sim = Simulation::new(width, height, Topology::SquareMoore, boundary, rule)
        .map_err(|e| e.to_string())?;
    sim.stamp(pattern, origin.0, origin.1, Transform::default())
        .map_err(|e| e.to_string())?;
    Ok((sim, origin))
}

fn cells(sim: &Simulation) -> Vec<u8> {
    sim.grid().cells().collect()
}

fn live_cells(sim: &Simulation) -> Vec<(i64, i64)> {
    let mut live = Vec::new();
    for y in 0..sim.height() {
        for x in 0..sim.width() {
            if sim.get(x, y).unwrap() != 0 {
                live.push((x as i64, y as i64));
            }
        }
    }
    live
}

/// Checks one expectation; `Err` explains the failure.
fn check(rle: &Rle, expectation: &Expectation) -> Result<(), String> {
    let (mut sim, origin) = setup(rle, expectation.margin())?;
    let start = cells(&sim);
    match expectation {
        Expectation::Still => {
            sim.step(1);
            if cells(&sim) != start {
                return Err("changed after one generation".into());
            }
        }
        Expectation::Oscillator { period } => {
            for generation in 1..=*period {
                sim.step(1);
                let same = cells(&sim) == start;
                if same && generation < *period {
                    return Err(format!(
                        "returned to its start already at generation {generation}"
                    ));
                }
                if !same && generation == *period {
                    return Err(format!(
                        "is not back at its start after {period} generations"
                    ));
                }
            }
        }
        Expectation::Spaceship { period, dx, dy } => {
            let shifted: Vec<(i64, i64)> = live_cells(&sim)
                .iter()
                .map(|&(x, y)| (x + dx, y + dy))
                .collect();
            sim.step(*period);
            let mut actual = live_cells(&sim);
            let mut expected = shifted;
            actual.sort_unstable();
            expected.sort_unstable();
            if actual != expected {
                return Err(format!(
                    "after {period} generations it is not shifted by ({dx}, {dy})"
                ));
            }
        }
        Expectation::Population { after, count } => {
            sim.step(*after);
            let actual = sim.population();
            if actual != *count {
                return Err(format!(
                    "population after {after} generations is {actual}, expected {count}"
                ));
            }
        }
        Expectation::Evolve { after, expect } => {
            sim.step(*after);
            // Lay the expected body out on an identical empty grid at the same origin.
            let text = format!(
                "x = {}, y = {}\n{expect}",
                sim.width() - origin.0,
                sim.height() - origin.1
            );
            let expected_pattern = rle::parse(&text).map_err(|e| format!("bad expect=: {e}"))?;
            let mut expected = sim.clone();
            expected.clear();
            expected
                .stamp(
                    &expected_pattern.pattern,
                    origin.0,
                    origin.1,
                    Transform::default(),
                )
                .map_err(|e| e.to_string())?;
            if cells(&sim) != cells(&expected) {
                return Err(format!(
                    "after {after} generations the grid differs from expect={expect}"
                ));
            }
        }
    }
    Ok(())
}

fn fixtures_dir() -> PathBuf {
    // CARGO_MANIFEST_DIR is crates/engine, set by cargo when it builds the tests.
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../fixtures")
}

/// Every `.rle` file in the fixtures folder, parsed, with its file name.
fn load_fixtures() -> Vec<(String, Rle)> {
    let mut fixtures: Vec<(String, Rle)> = fs::read_dir(fixtures_dir())
        .expect("fixtures folder exists")
        .map(|entry| entry.expect("readable directory entry").path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "rle"))
        .map(|path| {
            let name = path.file_name().unwrap().to_string_lossy().into_owned();
            let text = fs::read_to_string(&path).expect("readable fixture");
            let rle = rle::parse(&text).unwrap_or_else(|e| panic!("{name}: {e}"));
            (name, rle)
        })
        .collect();
    fixtures.sort_by(|a, b| a.0.cmp(&b.0));
    fixtures
}

#[test]
fn every_fixture_behaves_as_described() {
    let fixtures = load_fixtures();
    assert!(
        fixtures.len() >= 10,
        "expected the fixtures folder to hold at least 10 patterns"
    );

    let mut failures = Vec::new();
    let mut checked = 0;
    for (name, rle) in &fixtures {
        let lines: Vec<&str> = rle
            .comments
            .iter()
            .filter_map(|c| c.strip_prefix("C test:"))
            .collect();
        if lines.is_empty() {
            failures.push(format!("{name}: has no #C test: line"));
        }
        for line in lines {
            checked += 1;
            let result = parse_expectation(line).and_then(|e| check(rle, &e));
            if let Err(message) = result {
                failures.push(format!("{name} [{}]: {message}", line.trim()));
            }
        }
    }
    // Report every failure at once rather than stopping at the first.
    assert!(
        failures.is_empty(),
        "{} of {checked} checks failed:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

#[test]
fn a_stamped_glider_flies_in_its_transformed_direction() {
    let glider: Pattern = load_fixtures()
        .into_iter()
        .find(|(name, _)| name == "glider.rle")
        .expect("glider fixture")
        .1
        .pattern;

    for rotation in 0..4 {
        for flip in [false, true] {
            // The untransformed glider flies (1, 1). Mirroring negates dx; each clockwise
            // quarter turn maps (dx, dy) to (-dy, dx) (y grows downwards).
            let (mut dx, mut dy) = if flip { (-1i64, 1i64) } else { (1, 1) };
            for _ in 0..rotation {
                (dx, dy) = (-dy, dx);
            }
            let mut sim =
                Simulation::new(16, 16, Topology::SquareMoore, Boundary::Dead, "B3/S23").unwrap();
            sim.stamp(&glider, 6, 6, Transform { rotation, flip })
                .unwrap();
            let start = live_cells(&sim);
            sim.step(4);
            let mut actual = live_cells(&sim);
            let mut expected: Vec<(i64, i64)> =
                start.iter().map(|&(x, y)| (x + dx, y + dy)).collect();
            actual.sort_unstable();
            expected.sort_unstable();
            assert_eq!(
                actual, expected,
                "rotation {rotation}, flip {flip}: expected to move ({dx}, {dy})"
            );
        }
    }
}
