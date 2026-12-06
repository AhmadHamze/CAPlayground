//! A small, seedable random number generator: PCG32 (XSH RR variant) by Melissa O'Neill.
//!
//! The same seed always produces the same sequence, natively and in WebAssembly, because it uses
//! only integer arithmetic. That makes `randomize` reproducible in tests and shared links.
//! Reference: <https://www.pcg-random.org/> (`pcg32_srandom_r` / `pcg32_random_r`).

/// Multiplier of the underlying 64-bit linear congruential generator.
const MULTIPLIER: u64 = 6_364_136_223_846_793_005;

/// The stream the engine uses. Any value works; PCG's demo program uses 54.
pub const DEFAULT_STREAM: u64 = 54;

/// PCG32 generator state.
#[derive(Debug, Clone)]
pub struct Pcg32 {
    state: u64,
    /// Always odd. Selects one of 2^63 independent sequences ("streams").
    increment: u64,
}

impl Pcg32 {
    /// Creates a generator from a seed and a stream number, exactly like `pcg32_srandom_r`.
    pub fn new(seed: u64, stream: u64) -> Self {
        let mut rng = Pcg32 {
            state: 0,
            increment: (stream << 1) | 1,
        };
        rng.advance();
        rng.state = rng.state.wrapping_add(seed);
        rng.advance();
        rng
    }

    /// Steps the internal state once.
    fn advance(&mut self) {
        // `wrapping_*` makes the intended overflow explicit: Rust treats ordinary integer
        // overflow as a bug (a panic in debug builds), but here wrapping is the algorithm.
        self.state = self
            .state
            .wrapping_mul(MULTIPLIER)
            .wrapping_add(self.increment);
    }

    /// Returns the next 32 random bits.
    pub fn next_u32(&mut self) -> u32 {
        let old = self.state;
        self.advance();
        // Output permutation: xorshift the high bits down, then rotate by a state-dependent amount.
        let xorshifted = (((old >> 18) ^ old) >> 27) as u32;
        let rotation = (old >> 59) as u32;
        xorshifted.rotate_right(rotation)
    }

    /// Returns `true` with probability `probability` (clamped to 0..=1).
    pub fn chance(&mut self, probability: f64) -> bool {
        // Compare 32 random bits against probability × 2^32. Using u64 lets probability 1.0
        // produce a threshold of exactly 2^32, so it is always true.
        let threshold = (probability.clamp(0.0, 1.0) * 4_294_967_296.0) as u64;
        u64::from(self.next_u32()) < threshold
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_the_reference_implementation() {
        // First outputs of the PCG reference demo (pcg32-demo) seeded with (42, 54).
        let mut rng = Pcg32::new(42, 54);
        let expected = [
            0xa15c_02b7,
            0x7b47_f409,
            0xba1d_3330,
            0x83d2_f293,
            0xbfa4_784b,
            0xcbed_606e,
        ];
        for value in expected {
            assert_eq!(rng.next_u32(), value);
        }
    }

    #[test]
    fn same_seed_gives_same_sequence() {
        let mut a = Pcg32::new(7, DEFAULT_STREAM);
        let mut b = Pcg32::new(7, DEFAULT_STREAM);
        for _ in 0..100 {
            assert_eq!(a.next_u32(), b.next_u32());
        }
    }

    #[test]
    fn chance_extremes_are_exact() {
        let mut rng = Pcg32::new(1, DEFAULT_STREAM);
        assert!((0..1000).all(|_| !rng.chance(0.0)));
        assert!((0..1000).all(|_| rng.chance(1.0)));
    }

    #[test]
    fn chance_is_roughly_fair() {
        let mut rng = Pcg32::new(123, DEFAULT_STREAM);
        let hits = (0..100_000).filter(|_| rng.chance(0.3)).count();
        // Expected 30_000; the standard deviation is about 145, so ±1_000 is a very loose bound.
        assert!((29_000..31_000).contains(&hits), "got {hits}");
    }
}
