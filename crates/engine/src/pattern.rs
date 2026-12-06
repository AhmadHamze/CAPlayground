//! Patterns (small rectangles of cells to stamp onto the grid) and their transforms.

use std::fmt;

/// A rectangle of cell states, row-major. Dead cells (0) are part of the pattern: stamping
/// writes the whole rectangle.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pattern {
    width: usize,
    height: usize,
    cells: Vec<u8>,
}

/// Why a pattern could not be built.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PatternError {
    message: String,
}

impl fmt::Display for PatternError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl Pattern {
    /// Builds a pattern; `cells` must hold exactly `width × height` states.
    pub fn new(width: usize, height: usize, cells: Vec<u8>) -> Result<Pattern, PatternError> {
        if cells.len() != width * height {
            return Err(PatternError {
                message: format!(
                    "a {width}×{height} pattern needs {} cells, got {}",
                    width * height,
                    cells.len()
                ),
            });
        }
        Ok(Pattern {
            width,
            height,
            cells,
        })
    }

    pub fn width(&self) -> usize {
        self.width
    }

    pub fn height(&self) -> usize {
        self.height
    }

    pub fn cells(&self) -> &[u8] {
        &self.cells
    }

    /// State at `(x, y)`. Panics outside the pattern (internal use only).
    pub fn get(&self, x: usize, y: usize) -> u8 {
        self.cells[y * self.width + x]
    }

    /// A new pattern: mirrored left-right if `transform.flip`, then turned clockwise
    /// `transform.rotation` quarter turns.
    pub fn transformed(&self, transform: Transform) -> Pattern {
        let mut result = if transform.flip {
            self.mirrored()
        } else {
            self.clone()
        };
        for _ in 0..transform.rotation % 4 {
            result = result.rotated_clockwise();
        }
        result
    }

    fn mirrored(&self) -> Pattern {
        let mut cells = Vec::with_capacity(self.cells.len());
        for y in 0..self.height {
            cells.extend((0..self.width).rev().map(|x| self.get(x, y)));
        }
        Pattern { cells, ..*self }
    }

    /// One quarter turn clockwise: a `w × h` pattern becomes `h × w`, and the cell at `(x, y)`
    /// moves to `(h - 1 - y, x)` (the top-left corner goes to the top-right).
    fn rotated_clockwise(&self) -> Pattern {
        let (w, h) = (self.height, self.width);
        let mut cells = vec![0; self.cells.len()];
        for y in 0..self.height {
            for x in 0..self.width {
                cells[x * w + (self.height - 1 - y)] = self.get(x, y);
            }
        }
        Pattern {
            width: w,
            height: h,
            cells,
        }
    }
}

/// One of the 8 symmetries of the square: an optional left-right mirror, applied first, then
/// `rotation` quarter turns clockwise (taken modulo 4).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Transform {
    pub rotation: u8,
    pub flip: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An asymmetric 3×2 shape, so all 8 transforms differ:
    /// ```text
    /// 1 2 3
    /// 4 0 0
    /// ```
    fn shape() -> Pattern {
        Pattern::new(3, 2, vec![1, 2, 3, 4, 0, 0]).unwrap()
    }

    fn all_transforms() -> Vec<Transform> {
        (0..4)
            .flat_map(|rotation| [false, true].map(|flip| Transform { rotation, flip }))
            .collect()
    }

    #[test]
    fn new_checks_the_cell_count() {
        assert!(Pattern::new(2, 2, vec![0; 3]).is_err());
        assert!(Pattern::new(0, 0, vec![]).is_ok());
    }

    #[test]
    fn quarter_turn_clockwise() {
        // 1 2 3        4 1
        // 4 0 0   →    0 2
        //              0 3
        let turned = shape().transformed(Transform {
            rotation: 1,
            flip: false,
        });
        assert_eq!((turned.width(), turned.height()), (2, 3));
        assert_eq!(turned.cells(), &[4, 1, 0, 2, 0, 3]);
    }

    #[test]
    fn flip_mirrors_left_right_before_rotating() {
        let flipped = shape().transformed(Transform {
            rotation: 0,
            flip: true,
        });
        assert_eq!(flipped.cells(), &[3, 2, 1, 0, 0, 4]);
        // Mirror, then turn: 3 2 1 / 0 0 4 becomes 0 3 / 0 2 / 4 1.
        let both = shape().transformed(Transform {
            rotation: 1,
            flip: true,
        });
        assert_eq!(both.cells(), &[0, 3, 0, 2, 4, 1]);
    }

    #[test]
    fn four_quarter_turns_and_two_flips_are_the_identity() {
        let once = shape().transformed(Transform {
            rotation: 1,
            flip: false,
        });
        let four = (0..3).fold(once, |p, _| {
            p.transformed(Transform {
                rotation: 1,
                flip: false,
            })
        });
        assert_eq!(four, shape());
        let flip = Transform {
            rotation: 0,
            flip: true,
        };
        assert_eq!(shape().transformed(flip).transformed(flip), shape());
        assert_eq!(
            shape().transformed(Transform {
                rotation: 4,
                flip: false
            }),
            shape()
        );
    }

    #[test]
    fn the_eight_transforms_of_an_asymmetric_shape_are_distinct() {
        let images: Vec<Pattern> = all_transforms()
            .into_iter()
            .map(|t| shape().transformed(t))
            .collect();
        for (i, a) in images.iter().enumerate() {
            for b in &images[i + 1..] {
                assert_ne!(a, b);
            }
        }
    }
}
