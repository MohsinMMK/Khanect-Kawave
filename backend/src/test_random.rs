//! Seeded random values for the randomised ("always true") tests.
//!
//! A run is fully decided by its seed, so a failure names the seed and the
//! same run can be replayed with `KAWAVE_RANDOM_SEED=<seed>`.

use rust_decimal::Decimal;

/// SplitMix64: tiny, fast and the same on every machine.
pub struct Dice {
    state: u64,
}

impl Dice {
    pub fn new(seed: u64) -> Self {
        Self { state: seed }
    }

    pub fn next(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut value = self.state;
        value = (value ^ (value >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        value = (value ^ (value >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        value ^ (value >> 31)
    }

    /// A whole number from `low` to `high`, both included.
    pub fn between(&mut self, low: i64, high: i64) -> i64 {
        assert!(low <= high);
        let span = (high - low) as u64 + 1;
        low + (self.next() % span) as i64
    }

    pub fn chance(&mut self, percent: i64) -> bool {
        self.between(1, 100) <= percent
    }

    pub fn pick<'a, T>(&mut self, items: &'a [T]) -> &'a T {
        &items[self.between(0, items.len() as i64 - 1) as usize]
    }

    /// A decimal of `units` smallest steps at `scale` decimal places.
    pub fn decimal(&mut self, low_units: i64, high_units: i64, scale: u32) -> Decimal {
        Decimal::new(self.between(low_units, high_units), scale)
    }
}

/// The seeds a randomised test runs: the fixed ones, or only the one named in
/// `KAWAVE_RANDOM_SEED` when a failure is being replayed.
pub fn seeds(fixed: &[u64]) -> Vec<u64> {
    match std::env::var("KAWAVE_RANDOM_SEED") {
        Ok(text) => vec![
            text.trim()
                .parse()
                .expect("KAWAVE_RANDOM_SEED is a whole number"),
        ],
        Err(_) => fixed.to_vec(),
    }
}
