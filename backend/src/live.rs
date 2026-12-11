//! Live updates: one stream per open screen that says "the orders changed",
//! so a kitchen or a second waiter sees a send within a moment.
//!
//! A message carries no data, not even an id: the screen reads again through
//! the ordinary, authorized routes. Streams hold no database connection. Each
//! ends by itself after `STREAM_LIFE` and the screen opens another, which
//! checks the session and permissions again, so access taken away stops
//! within that time; signing out, switching shop and a deploy end it at once.
use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use tokio::sync::broadcast;

use crate::auth::extract::AuthUser;

/// How long one stream lasts before the screen must ask again.
pub const STREAM_LIFE: Duration = Duration::from_secs(55);
/// Streams one shop may hold open.
const MAX_SHOP_STREAMS: usize = 200;
/// A slow screen only needs to know that something changed, so few are kept.
const BACKLOG: usize = 8;

#[derive(Clone)]
enum Ended {
    Session(String),
    All,
}

pub struct LiveHub {
    shops: Mutex<HashMap<String, broadcast::Sender<()>>>,
    ended: broadcast::Sender<Ended>,
}

pub struct LiveStream {
    changes: broadcast::Receiver<()>,
    ended: broadcast::Receiver<Ended>,
    session_id: String,
    until: tokio::time::Instant,
}

fn shop_key(user: &AuthUser) -> &str {
    // A legacy installation has one shop and no business id.
    user.business_id.as_deref().unwrap_or("")
}

impl LiveHub {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            shops: Mutex::new(HashMap::new()),
            ended: broadcast::channel(64).0,
        })
    }

    /// Tells every open screen of this person's shop to read its orders again.
    pub fn orders_changed(&self, user: &AuthUser) {
        self.tell(shop_key(user));
    }

    fn tell(&self, key: &str) {
        let mut shops = self.shops.lock().unwrap_or_else(PoisonError::into_inner);
        // A send fails only when nobody listens any more.
        if shops.get(key).is_some_and(|shop| shop.send(()).is_err()) {
            shops.remove(key);
        }
    }

    /// `None` when the shop already holds as many streams as it may.
    pub fn listen(&self, user: &AuthUser) -> Option<LiveStream> {
        self.open(shop_key(user), &user.session_id)
    }

    fn open(&self, key: &str, session_id: &str) -> Option<LiveStream> {
        let mut shops = self.shops.lock().unwrap_or_else(PoisonError::into_inner);
        let shop = shops
            .entry(key.to_owned())
            .or_insert_with(|| broadcast::channel(BACKLOG).0);
        if shop.receiver_count() >= MAX_SHOP_STREAMS {
            return None;
        }
        Some(LiveStream {
            changes: shop.subscribe(),
            ended: self.ended.subscribe(),
            session_id: session_id.to_owned(),
            until: tokio::time::Instant::now() + STREAM_LIFE,
        })
    }

    pub fn end_session(&self, session_id: &str) {
        let _ = self.ended.send(Ended::Session(session_id.to_owned()));
    }

    /// Ends every stream so a restart never waits for one.
    pub fn end_all(&self) {
        let _ = self.ended.send(Ended::All);
    }
}

impl LiveStream {
    /// The next change, or `None` when the stream is over.
    pub async fn next(&mut self) -> Option<()> {
        loop {
            tokio::select! {
                biased;
                () = tokio::time::sleep_until(self.until) => return None,
                ended = self.ended.recv() => match ended {
                    Ok(Ended::Session(id)) if id != self.session_id => {}
                    _ => return None,
                },
                change = self.changes.recv() => return match change {
                    Err(broadcast::error::RecvError::Closed) => None,
                    // Missed some: they all mean the same thing.
                    _ => Some(()),
                },
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn soon(stream: &mut LiveStream) -> Result<Option<()>, tokio::time::error::Elapsed> {
        tokio::time::timeout(Duration::from_millis(50), stream.next()).await
    }

    #[tokio::test]
    async fn a_change_reaches_its_own_shop_only() {
        let hub = LiveHub::new();
        let mut here = hub.open("shop-a", "one").unwrap();
        let mut there = hub.open("shop-b", "two").unwrap();
        hub.tell("shop-a");
        assert_eq!(soon(&mut here).await, Ok(Some(())));
        assert!(soon(&mut there).await.is_err(), "crossed shops");
    }

    #[tokio::test]
    async fn a_session_ends_its_own_streams_and_a_restart_ends_all() {
        let hub = LiveHub::new();
        let mut gone = hub.open("shop-a", "one").unwrap();
        let mut stays = hub.open("shop-a", "two").unwrap();
        hub.end_session("one");
        assert_eq!(soon(&mut gone).await, Ok(None));
        assert!(soon(&mut stays).await.is_err());
        hub.end_all();
        assert_eq!(soon(&mut stays).await, Ok(None));
    }

    #[tokio::test]
    async fn a_shop_holds_so_many_streams() {
        let hub = LiveHub::new();
        let mut streams: Vec<_> = (0..MAX_SHOP_STREAMS)
            .map(|_| hub.open("shop-a", "one").unwrap())
            .collect();
        assert!(hub.open("shop-a", "one").is_none());
        assert!(hub.open("shop-b", "one").is_some());
        streams.pop();
        assert!(hub.open("shop-a", "one").is_some());
    }
}
