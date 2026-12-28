//! The server's log: what `RUST_LOG` asks for, without the lines of the
//! libraries that carry a shop's records to an AI or an assistant.

use tracing::Subscriber;
use tracing_subscriber::filter::filter_fn;
use tracing_subscriber::fmt::MakeWriter;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::{EnvFilter, Layer, fmt, registry};

/// Log to standard output for the rest of the process.
pub fn start() {
    subscriber(EnvFilter::from_default_env(), std::io::stdout).init();
}

/// The AI library logs what providers answer, and at `trace` every request
/// and answer whole. `docs/specs/ai.md` keeps that out of every log, so its
/// events and spans are off whatever the filter says; our own lines give
/// the provider, the status and the stable code. The assistant library
/// (`rmcp`) does the same with what a connected assistant asks and is told.
pub(crate) fn subscriber<W>(filter: EnvFilter, writer: W) -> impl Subscriber + Send + Sync
where
    W: for<'a> MakeWriter<'a> + Send + Sync + 'static,
{
    let lines = fmt::layer().with_writer(writer);
    registry()
        .with(filter_fn(|metadata| !carries_records(metadata.target())))
        .with(filter)
        .with(lines.boxed())
}

/// Rig's crates are `rig`, `rig_core`, `rig_agent` and so on; some of its
/// targets are written by hand, as `rig::completions` and `gemini.cache`.
fn carries_records(target: &str) -> bool {
    ["rig", "gemini", "rmcp"].into_iter().any(|name| {
        target
            .strip_prefix(name)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with(['_', ':', '.']))
    })
}

#[cfg(test)]
mod tests {
    use std::io::Write;
    use std::sync::{Arc, Mutex};

    use super::*;

    #[derive(Clone, Default)]
    struct Kept(Arc<Mutex<Vec<u8>>>);

    impl Write for Kept {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(bytes);
            Ok(bytes.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn a_library_that_carries_records_is_silent_even_when_asked_for_by_name() {
        let kept = Kept::default();
        let writer = kept.clone();
        let filter = EnvFilter::new("trace,rig=trace,rig_core::providers=trace");
        let subscriber = subscriber(filter, move || writer.clone());
        tracing::subscriber::with_default(subscriber, || {
            tracing::error!(target: "rig", "hidden");
            tracing::warn!(target: "rig_core::providers::openai", "hidden");
            tracing::trace!(target: "rig::completions", "hidden");
            tracing::warn!(target: "gemini.cache", "hidden");
            tracing::debug!(target: "rmcp::service", "hidden");
            let span = tracing::info_span!(target: "rig::agent_chat", "chat", said = "hidden");
            span.in_scope(|| tracing::info!("ours"));
            tracing::info!(target: "rigging", "not the library");
        });
        let text = String::from_utf8(kept.0.lock().unwrap().clone()).unwrap();
        assert!(!text.contains("hidden"), "{text}");
        assert!(text.contains("ours") && text.contains("not the library"));
    }
}
