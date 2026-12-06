//! RLE ("run length encoded"), the Life community's standard pattern format (Golly, LifeWiki).
//!
//! ```text
//! #N Glider                      comment lines start with '#'
//! x = 3, y = 3, rule = B3/S23    header: width, height, optional rule
//! bob$2bo$3o!                    body: b = dead, o = alive, $ = end of row, ! = end
//! ```
//!
//! A number before a symbol repeats it (`3o` = three live cells, `2$` = end this row and skip
//! one empty row). Trailing dead cells in a row may be left out. Golly's bounded-grid suffix
//! on the rule selects a grid size and boundary: `B3/S23:T8,8` is an 8×8 torus, `:P8,8` is an
//! 8×8 grid with dead edges.
//!
//! Phase 1 reads 2-state RLE. Multi-state symbols (`.`, `A`–`X`, `pA`…) and writing RLE come in
//! phase 3.

use std::fmt;

use crate::boundary::Boundary;
use crate::grid::MAX_SIDE;
use crate::pattern::Pattern;

/// A parsed RLE file.
#[derive(Debug, Clone, PartialEq)]
pub struct Rle {
    pub pattern: Pattern,
    /// The rule from the header, without any bounded-grid suffix.
    pub rule: Option<String>,
    /// The bounded grid from a `:T` or `:P` rule suffix.
    pub bounded_grid: Option<BoundedGrid>,
    /// Comment lines, without the leading `#` (e.g. `"N Glider"`, `"C test: still"`).
    pub comments: Vec<String>,
}

/// A grid size and boundary from Golly's rule suffix.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BoundedGrid {
    pub width: usize,
    pub height: usize,
    pub boundary: Boundary,
}

/// Why RLE text could not be parsed. The message includes the line number.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RleError {
    message: String,
}

impl RleError {
    fn at(line: usize, message: impl fmt::Display) -> RleError {
        RleError {
            message: format!("RLE line {line}: {message}"),
        }
    }

    pub fn message(&self) -> &str {
        &self.message
    }
}

impl fmt::Display for RleError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

/// Parses RLE text.
pub fn parse(text: &str) -> Result<Rle, RleError> {
    let mut comments = Vec::new();
    let mut header: Option<Header> = None;
    // Body text with the line number each character came from, for error messages.
    let mut body: Vec<(usize, char)> = Vec::new();

    for (index, raw_line) in text.lines().enumerate() {
        let line_number = index + 1;
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(comment) = line.strip_prefix('#') {
            comments.push(comment.to_string());
        } else if header.is_none() {
            header = Some(parse_header(line, line_number)?);
        } else {
            body.extend(line.chars().map(|c| (line_number, c)));
        }
    }

    let header = header.ok_or_else(|| {
        RleError::at(
            text.lines().count().max(1),
            "missing header line such as \"x = 3, y = 3, rule = B3/S23\"",
        )
    })?;
    let cells = parse_body(&body, header.width, header.height)?;
    let pattern =
        Pattern::new(header.width, header.height, cells).expect("body fills width × height cells");
    Ok(Rle {
        pattern,
        rule: header.rule,
        bounded_grid: header.bounded_grid,
        comments,
    })
}

struct Header {
    width: usize,
    height: usize,
    rule: Option<String>,
    bounded_grid: Option<BoundedGrid>,
}

/// Parses `x = 3, y = 3, rule = B3/S23:T8,8`. The rule comes last and may itself contain a
/// comma (in the suffix), so everything after `rule =` belongs to it.
fn parse_header(line: &str, line_number: usize) -> Result<Header, RleError> {
    let mut width = None;
    let mut height = None;
    let mut rule = None;
    let mut bounded_grid = None;
    let mut rest = line;

    while !rest.is_empty() {
        let (key, after_key) = rest.split_once('=').ok_or_else(|| {
            RleError::at(
                line_number,
                format!("expected \"key = value\" in the header, found \"{rest}\""),
            )
        })?;
        let key = key.trim().to_ascii_lowercase();
        if key == "rule" {
            let (rule_text, grid) = parse_rule_value(after_key.trim(), line_number)?;
            rule = Some(rule_text);
            bounded_grid = grid;
            break;
        }
        let (value, remaining) = after_key.split_once(',').unwrap_or((after_key, ""));
        let value = value.trim();
        match key.as_str() {
            "x" => width = Some(parse_size(value, "x", line_number)?),
            "y" => height = Some(parse_size(value, "y", line_number)?),
            _ => {} // Other keys some programs write are ignored.
        }
        rest = remaining.trim_start();
    }

    match (width, height) {
        (Some(width), Some(height)) => Ok(Header {
            width,
            height,
            rule,
            bounded_grid,
        }),
        _ => Err(RleError::at(
            line_number,
            "the header must give both the width and height, e.g. \"x = 3, y = 3\"",
        )),
    }
}

fn parse_size(value: &str, key: &str, line_number: usize) -> Result<usize, RleError> {
    let size: usize = value.parse().map_err(|_| {
        RleError::at(
            line_number,
            format!("{key} = \"{value}\" is not a whole number"),
        )
    })?;
    if size > MAX_SIDE {
        return Err(RleError::at(
            line_number,
            format!("{key} = {size} is larger than the maximum of {MAX_SIDE}"),
        ));
    }
    Ok(size)
}

/// Splits `B3/S23:T8,8` into the rule and the bounded grid.
fn parse_rule_value(
    value: &str,
    line_number: usize,
) -> Result<(String, Option<BoundedGrid>), RleError> {
    let Some((rule, suffix)) = value.split_once(':') else {
        return Ok((value.to_string(), None));
    };
    let mut chars = suffix.chars();
    let boundary = match chars.next().map(|c| c.to_ascii_uppercase()) {
        Some('T') => Boundary::Wrap,
        Some('P') => Boundary::Dead,
        _ => {
            return Err(RleError::at(
                line_number,
                format!(
                    "bounded grid \":{suffix}\" is not supported; use :T<w>,<h> (torus) or :P<w>,<h> (dead edges)"
                ),
            ));
        }
    };
    let dimensions = chars.as_str();
    let parsed = dimensions.split_once(',').and_then(|(w, h)| {
        Some((
            w.trim().parse::<usize>().ok()?,
            h.trim().parse::<usize>().ok()?,
        ))
    });
    match parsed {
        Some((width, height))
            if (1..=MAX_SIDE).contains(&width) && (1..=MAX_SIDE).contains(&height) =>
        {
            Ok((
                rule.trim().to_string(),
                Some(BoundedGrid {
                    width,
                    height,
                    boundary,
                }),
            ))
        }
        _ => Err(RleError::at(
            line_number,
            format!(
                "bounded grid size \"{dimensions}\" is invalid: expected two numbers from 1 to {MAX_SIDE}, e.g. :T8,8"
            ),
        )),
    }
}

/// Decodes the run-length body into `width × height` cells.
fn parse_body(body: &[(usize, char)], width: usize, height: usize) -> Result<Vec<u8>, RleError> {
    let mut cells = vec![0u8; width * height];
    let (mut x, mut y) = (0usize, 0usize);
    let mut count: Option<usize> = None;

    for &(line, c) in body {
        match c {
            '0'..='9' => {
                let digit = c.to_digit(10).expect("ASCII digit") as usize;
                // Checked arithmetic: an absurdly long run count is an error, not an overflow.
                let next = count
                    .unwrap_or(0)
                    .checked_mul(10)
                    .and_then(|n| n.checked_add(digit));
                count = Some(next.ok_or_else(|| RleError::at(line, "run count is too large"))?);
            }
            'b' | 'o' => {
                let run = count.take().unwrap_or(1);
                let end = x.checked_add(run).filter(|&end| end <= width && y < height);
                let end = end.ok_or_else(|| {
                    RleError::at(
                        line,
                        format!(
                            "the pattern is larger than the {width}×{height} declared in the header"
                        ),
                    )
                })?;
                if c == 'o' {
                    cells[y * width + x..y * width + end].fill(1);
                }
                x = end;
            }
            '$' => {
                y = y.saturating_add(count.take().unwrap_or(1));
                x = 0;
            }
            '!' => return Ok(cells),
            c if c.is_whitespace() => {}
            'A'..='X' | '.' | 'p'..='y' => {
                return Err(RleError::at(
                    line,
                    format!("multi-state RLE ('{c}') is not supported yet"),
                ));
            }
            _ => {
                return Err(RleError::at(
                    line,
                    format!("unexpected '{c}' in the pattern data"),
                ));
            }
        }
    }
    // A missing '!' is tolerated: the data simply ends.
    Ok(cells)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cells(rle: &Rle) -> Vec<u8> {
        rle.pattern.cells().to_vec()
    }

    #[test]
    fn parses_a_glider_with_comments() {
        let rle =
            parse("#N Glider\n#C test: spaceship\nx = 3, y = 3, rule = B3/S23\nbob$2bo$3o!\n")
                .unwrap();
        assert_eq!((rle.pattern.width(), rle.pattern.height()), (3, 3));
        assert_eq!(cells(&rle), vec![0, 1, 0, 0, 0, 1, 1, 1, 1]);
        assert_eq!(rle.rule.as_deref(), Some("B3/S23"));
        assert_eq!(rle.bounded_grid, None);
        assert_eq!(rle.comments, vec!["N Glider", "C test: spaceship"]);
    }

    #[test]
    fn reads_bounded_grid_suffixes() {
        let torus = parse("x = 1, y = 1, rule = B3/S23:T8,6\no!").unwrap();
        assert_eq!(torus.rule.as_deref(), Some("B3/S23"));
        assert_eq!(
            torus.bounded_grid,
            Some(BoundedGrid {
                width: 8,
                height: 6,
                boundary: Boundary::Wrap
            })
        );
        let plane = parse("x = 1, y = 1, rule = b3/s23:p20,10\no!").unwrap();
        assert_eq!(plane.bounded_grid.map(|g| g.boundary), Some(Boundary::Dead));
    }

    #[test]
    fn handles_run_counts_skipped_rows_and_short_rows() {
        // Row 0: o. Row 1: empty (2$ skips it). Row 2: b then 2 live cells; row 3 omitted.
        let rle = parse("x = 3, y = 4\no2$b2o!").unwrap();
        assert_eq!(cells(&rle), vec![1, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0]);
        assert_eq!(rle.rule, None);
    }

    #[test]
    fn tolerates_whitespace_line_breaks_and_trailing_text() {
        let rle =
            parse("\n  x=3,y=2 ,  rule=B3/S23  \n 3\no$\n\n2b\no ! anything after the bang\n")
                .unwrap();
        assert_eq!(cells(&rle), vec![1, 1, 1, 0, 0, 1]);
        let no_bang = parse("x = 2, y = 1\n2o").unwrap();
        assert_eq!(cells(&no_bang), vec![1, 1]);
    }

    #[test]
    fn errors_name_the_line_and_problem() {
        let error = |text: &str| parse(text).unwrap_err().message().to_string();
        assert!(error("#C only a comment\n").contains("missing header"));
        assert!(error("x = 3\n3o!").contains("both the width and height"));
        assert!(error("x = three, y = 1\n").contains("not a whole number"));
        assert!(error("x = 2, y = 1\n3o!").contains("line 2: the pattern is larger than the 2×1"));
        assert!(error("x = 2, y = 1\no$o!").contains("larger than"));
        assert!(error("x = 2, y = 1\nzo!").contains("unexpected 'z'"));
        assert!(error("x = 2, y = 1\n2A!").contains("multi-state"));
        assert!(error("x = 1, y = 1, rule = B3/S23:K4,4\no!").contains("not supported"));
        assert!(error("x = 1, y = 1, rule = B3/S23:T0,4\no!").contains("invalid"));
        assert!(error("x = 99999, y = 1\n").contains("larger than the maximum"));
        assert!(error("x = 1, y = 1\n99999999999999999999999o!").contains("too large"));
    }
}
