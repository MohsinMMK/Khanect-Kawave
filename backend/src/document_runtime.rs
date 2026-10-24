//! Explicit renderer/worker configuration. No worker is started by app() tests.
//! Requires the S5 held-source-lock dispatch correction before activation.
use crate::AppState;
use crate::document_delivery::contract::{DeliveryError, DeliveryResult};
use crate::document_delivery::render::{ChromeRenderer, PdfRenderer};
use crate::document_delivery::transport::{DocumentTransport, LocalSpoolTransport};
use crate::http::document_delivery::DocumentDeliveryDependencies;
use std::{path::PathBuf, sync::Arc, time::Duration};

#[path = "document_dispatch_guard.rs"]
pub(crate) mod guard;

#[derive(Clone)]
pub struct DocumentRuntime {
    renderer: Option<Arc<dyn PdfRenderer>>,
    transport: Option<Arc<dyn DocumentTransport>>,
    key: Option<[u8; 32]>,
}
impl DocumentRuntime {
    pub fn from_env(state: &AppState) -> DeliveryResult<Self> {
        Self::from_map(state, &|name| std::env::var(name).ok())
    }
    pub fn from_map(
        state: &AppState,
        lookup: &dyn Fn(&str) -> Option<String>,
    ) -> DeliveryResult<Self> {
        let enabled = match lookup("KHANECT_DOCUMENT_DELIVERY_ENABLED").as_deref() {
            None | Some("false") | Some("0") => false,
            Some("true") | Some("1") => true,
            _ => return Err(DeliveryError::Validation("document delivery enable flag")),
        };
        let renderer: Option<Arc<dyn PdfRenderer>> = lookup("KHANECT_DOCUMENT_RENDERER_EXECUTABLE")
            .filter(|value| !value.trim().is_empty())
            .map(|value| {
                ChromeRenderer::new(PathBuf::from(value), Duration::from_secs(20))
                    .map(|renderer| Arc::new(renderer) as Arc<dyn PdfRenderer>)
            })
            .transpose()?;
        if !enabled {
            return Ok(Self {
                renderer,
                transport: None,
                key: None,
            });
        }
        if renderer.is_none() {
            return Err(DeliveryError::Render);
        }
        let email = &state.lifecycle.email;
        email.validate().map_err(|_| DeliveryError::Transport)?;
        if state.lifecycle.email_error.is_some() || !email.can_send() {
            return Err(DeliveryError::Transport);
        }
        let key = Some(email.require_key().map_err(|_| DeliveryError::Transport)?);
        let transport: Arc<dyn DocumentTransport> = match email.mode {
            crate::email::EmailMode::Resend => Arc::new(
                crate::document_delivery::provider_transport::ResendDocumentTransport::new(
                    crate::db::require_pool(&state.control)
                        .map_err(|_| DeliveryError::Storage)?
                        .clone(),
                    email,
                    crate::auth::lifecycle::lifecycle_quota(),
                    enabled,
                )?,
            ),
            crate::email::EmailMode::Local => {
                if email.cookie_secure || !crate::email::app_url_is_loopback(&email.public_app_url)
                {
                    return Err(DeliveryError::Forbidden);
                }
                Arc::new(LocalSpoolTransport::new(
                    email
                        .spool_dir
                        .clone()
                        .ok_or(DeliveryError::Storage)?
                        .join("documents"),
                    true,
                )?)
            }
            crate::email::EmailMode::Disabled => return Err(DeliveryError::Transport),
        };
        Ok(Self {
            renderer,
            transport: Some(transport),
            key,
        })
    }
    pub(crate) fn dependencies(&self) -> DocumentDeliveryDependencies {
        DocumentDeliveryDependencies {
            snapshot_source: Arc::new(
                crate::document_delivery::snapshot_adapter::LedgerSnapshotSource,
            ),
            renderer: self.renderer.clone(),
        }
    }
    pub fn worker_enabled(&self) -> bool {
        self.renderer.is_some() && self.transport.is_some()
    }
    /// One worker per API process; source/lease work is sequential and bounded.
    pub async fn run_worker(self, state: AppState) {
        let (_shutdown, receiver) = tokio::sync::watch::channel(false);
        self.run_worker_until_shutdown(state, receiver).await;
    }
    /// Stop between bounded units, retaining source locks and durable outcome
    /// acknowledgement for an already active dispatch during graceful shutdown.
    pub async fn run_worker_until_shutdown(
        self,
        state: AppState,
        mut shutdown: tokio::sync::watch::Receiver<bool>,
    ) {
        let Some(renderer) = self.renderer else {
            return;
        };
        let Some(transport) = self.transport else {
            return;
        };
        let owner = format!("document-worker-{}", uuid::Uuid::new_v4().simple());
        let mut timer = tokio::time::interval(Duration::from_secs(2));
        let mut cursor = String::new();
        loop {
            if *shutdown.borrow() {
                return;
            }
            tokio::select! {
                _ = timer.tick() => {}
                changed = shutdown.changed() => {
                    if changed.is_err() || *shutdown.borrow() {
                        return;
                    }
                    continue;
                }
            }
            let crate::DatabaseState::Configured(control) = &state.control else {
                continue;
            };
            // A paused shop's queued documents wait until it reopens.
            let ids:Vec<String>=match sqlx::query_scalar("SELECT business_id FROM (SELECT business_id FROM kawave_control.businesses WHERE status='ready' AND suspended_at IS NULL UNION SELECT business_id FROM kawave_control.legacy_business WHERE schema_name='public') registered WHERE business_id>$1 ORDER BY business_id LIMIT 8").bind(&cursor).fetch_all(control).await {Ok(ids)=>ids,Err(_)=>{tracing::warn!("document worker directory unavailable");continue;}};
            if ids.is_empty() {
                cursor.clear();
                continue;
            }
            for business in ids {
                if *shutdown.borrow() {
                    return;
                }
                cursor = business.clone();
                let lease =
                    match crate::tenancy::resolve_registered_business(&state, &business).await {
                        Ok(lease) => lease,
                        Err(_) => continue,
                    };
                // Crash-after-dispatch recovery never reserves quota or resends.
                if crate::document_delivery::repository::recover_uncertain(lease.pool(), &business)
                    .await
                    .is_err()
                {
                    continue;
                }
                let due:bool=match sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM document_deliveries WHERE business_id=$1 AND attempts<max_attempts AND ((status IN ('queued','retry','ready') AND retry_at<=clock_timestamp() AND (lease_until IS NULL OR lease_until<=clock_timestamp())) OR (status='rendering' AND lease_until<=clock_timestamp())))").bind(&business).fetch_one(lease.pool()).await {Ok(due)=>due,Err(_)=>continue};
                if !due {
                    continue;
                }
                // S5 provider bridge owns the existing shared quota reservation.
                // Admission precedes the fresh guard; source locks and the
                // reserved delivery connection survive bounded send and ack.
                let guard = guard::CanonicalDispatchGuard::from_registered_lease(&lease, self.key);
                if crate::money::with_book(
                    lease.book(),
                    crate::document_delivery::service::process_one(
                        lease.pool(),
                        &business,
                        &owner,
                        renderer.clone(),
                        transport.as_ref(),
                        &guard,
                    ),
                )
                .await
                .is_err()
                {
                    tracing::warn!("document worker unit failed");
                }
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn absent_configuration_is_closed_and_explicit_enable_requires_renderer() {
        let state = AppState::for_tests(crate::DatabaseState::Missing);
        let runtime = DocumentRuntime::from_map(&state, &|_| None).unwrap();
        assert!(!runtime.worker_enabled());
        assert!(runtime.dependencies().renderer.is_none());
        assert!(
            DocumentRuntime::from_map(&state, &|name| (name
                == "KHANECT_DOCUMENT_DELIVERY_ENABLED")
                .then(|| "true".into()))
            .is_err()
        );
        assert!(
            DocumentRuntime::from_map(&state, &|name| (name
                == "KHANECT_DOCUMENT_DELIVERY_ENABLED")
                .then(|| "yes".into()))
            .is_err()
        );
    }
    struct UnusedRenderer;
    impl PdfRenderer for UnusedRenderer {
        fn render(&self, _html: &str) -> DeliveryResult<Vec<u8>> {
            panic!("shutdown fixture must never render");
        }
    }
    #[tokio::test]
    async fn worker_shutdown_wakes_without_database_or_dispatch() {
        let runtime = DocumentRuntime {
            renderer: Some(Arc::new(UnusedRenderer)),
            transport: Some(Arc::new(
                crate::document_delivery::transport::DisabledTransport,
            )),
            key: None,
        };
        let state = AppState::for_tests(crate::DatabaseState::Missing);
        let (sender, receiver) = tokio::sync::watch::channel(false);
        let worker = tokio::spawn(runtime.run_worker_until_shutdown(state, receiver));
        tokio::task::yield_now().await;
        sender.send(true).unwrap();
        tokio::time::timeout(Duration::from_secs(1), worker)
            .await
            .expect("shutdown must wake the worker before its next two-second tick")
            .unwrap();
    }
}
