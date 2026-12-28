//! Requests counted in memory, for limits that must not cost a database
//! write. The server is one process; a restart forgets them.
use std::collections::HashMap;
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

pub(crate) const REQUESTS_A_MINUTE: u32 = 300;
pub(crate) const ARRIVALS_A_MINUTE: u32 = 120;
/// Far above a mistyped key, far below a search for one.
pub(crate) const REFUSALS_A_MINUTE: u32 = 30;
const MINUTE: Duration = Duration::from_secs(60);

/// A count for each key in a minute that starts with its first request.
#[derive(Debug)]
pub(crate) struct Window {
    most: u32,
    counts: Mutex<HashMap<String, (Instant, u32)>>,
}

impl Window {
    pub(crate) fn new(most: u32) -> Self {
        Self {
            most,
            counts: Mutex::default(),
        }
    }

    /// Count one, or answer how many seconds to wait.
    pub(crate) fn count(&self, key: &str, now: Instant) -> Result<(), u64> {
        let mut counts = self.counts.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some((began, count)) = counts.get_mut(key) {
            let passed = now.saturating_duration_since(*began);
            if passed < MINUTE {
                *count = count.saturating_add(1);
                return if *count > self.most {
                    Err(wait(passed))
                } else {
                    Ok(())
                };
            }
        }
        counts.retain(|_, (began, _)| now.saturating_duration_since(*began) < MINUTE);
        counts.insert(key.to_owned(), (now, 1));
        Ok(())
    }

    /// Whether the key is already over, without counting.
    pub(crate) fn full(&self, key: &str, now: Instant) -> Option<u64> {
        let counts = self.counts.lock().unwrap_or_else(PoisonError::into_inner);
        let (began, count) = counts.get(key)?;
        let passed = now.saturating_duration_since(*began);
        (passed < MINUTE && *count >= self.most).then(|| wait(passed))
    }
}

fn wait(passed: Duration) -> u64 {
    MINUTE.saturating_sub(passed).as_secs().max(1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_key_has_its_own_minute() {
        let window = Window::new(2);
        let start = Instant::now();
        assert_eq!(window.count("a", start), Ok(()));
        assert_eq!(window.full("a", start), None);
        assert_eq!(window.count("a", start), Ok(()));
        assert!(window.full("a", start).is_some());
        let later = start + Duration::from_secs(20);
        assert_eq!(window.count("a", later), Err(40));
        assert_eq!(window.count("b", later), Ok(()));
        assert_eq!(window.count("a", start + MINUTE), Ok(()));
    }
}
