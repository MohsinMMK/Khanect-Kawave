//! Dedicated required-PDF transport. Uses S1 configuration/secrets and durable
//! quota; never adapts lifecycle `Sent` into a provider acceptance claim.
//! Construct only after explicit external-delivery authorization/config review.
use super::contract::{DeliveryError, DeliveryResult};
use super::transport::{
    AdmissionDecision, DocumentMessage, DocumentTransport, TransportAdmission, TransportOutcome,
};
use crate::email::{EmailConfig, EmailMode, QuotaConfig, QuotaDecision, reserve_quota_live};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use sqlx::PgPool;
use std::future::Future;
use std::pin::Pin;
use std::time::Duration;

const ENDPOINT: &str = "https://api.resend.com/emails";
const MAX_RESPONSE_BYTES: usize = 16_384;

pub struct ResendDocumentTransport {
    control_pool: PgPool,
    quota: QuotaConfig,
    authorization: reqwest::header::HeaderValue,
    from: String,
    client: reqwest::Client,
    endpoint: String,
    admission_owner: String,
}
impl std::fmt::Debug for ResendDocumentTransport {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("ResendDocumentTransport([redacted])")
    }
}
impl ResendDocumentTransport {
    /// S1 owns configuration/mounting and passes the SAME quota service and
    /// limits used by lifecycle mail. No key lookup, sender/domain provisioning,
    /// paid-service setup or provider call is performed by construction.
    pub fn new(
        control_pool: PgPool,
        config: &EmailConfig,
        quota: QuotaConfig,
        externally_authorized: bool,
    ) -> DeliveryResult<Self> {
        if !externally_authorized || config.mode != EmailMode::Resend || !config.can_send() {
            return Err(DeliveryError::Forbidden);
        }
        config
            .validate()
            .map_err(|_| DeliveryError::Validation("shared mail configuration"))?;
        if quota.service.is_empty()
            || quota.service.len() > 128
            || quota.max_per_24h < 1
            || !(1..=3600).contains(&quota.pace_secs)
        {
            return Err(DeliveryError::Validation("shared mail quota"));
        }
        let key = config
            .resend_api_key
            .as_ref()
            .ok_or(DeliveryError::Forbidden)?;
        let mut authorization =
            reqwest::header::HeaderValue::from_str(&format!("Bearer {}", key.expose()))
                .map_err(|_| DeliveryError::Validation("shared mail credential"))?;
        authorization.set_sensitive(true);
        // Built here rather than by outbound::bounded_client because of its
        // own timeouts; it still takes tls_config() (see clippy.toml).
        #[allow(clippy::disallowed_methods)]
        let client = reqwest::Client::builder()
            .tls_backend_preconfigured(crate::outbound::tls_config())
            .https_only(true)
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(10))
            .build()
            .map_err(|_| DeliveryError::Transport)?;
        Ok(Self {
            control_pool,
            quota,
            authorization,
            from: config.from.clone(),
            client,
            endpoint: ENDPOINT.into(),
            admission_owner: uuid::Uuid::new_v4().to_string(),
        })
    }
    fn payload(&self, message: &DocumentMessage) -> DeliveryResult<serde_json::Value> {
        message.validate()?;
        Ok(
            serde_json::json!({"from":self.from,"to":[message.recipient.email],"subject":message.subject,"text":message.text,
            "attachments":[{"filename":message.attachment.filename,"content":STANDARD.encode(&message.attachment.pdf)}],
            // Sent back with "delivered" and "bounced" (integrations/mail.rs).
            "tags":[{"name":"shop","value":message.business_id},{"name":"delivery","value":message.dedupe_key}]}),
        )
    }
    async fn send_inner(&self, message: &DocumentMessage) -> DeliveryResult<TransportOutcome> {
        let payload = self.payload(message)?;
        let response = self
            .client
            .post(&self.endpoint)
            .header(reqwest::header::AUTHORIZATION, self.authorization.clone())
            .header(
                "Idempotency-Key",
                format!("kawave-document/{}", message.dedupe_key),
            )
            .json(&payload)
            .send()
            .await;
        let mut response = match response {
            Ok(response) => response,
            // Connection establishment failed: no provider request could be
            // accepted. Every other send/read timeout/disconnect is ambiguous.
            Err(error) if error.is_connect() => {
                return Ok(TransportOutcome::RetryableBeforeAcceptance {
                    code: "provider_connect_failed",
                });
            }
            Err(_) => {
                return Ok(TransportOutcome::Uncertain {
                    code: "provider_request_uncertain",
                });
            }
        };
        let status = response.status().as_u16();
        if response
            .content_length()
            .is_some_and(|length| length > MAX_RESPONSE_BYTES as u64)
        {
            return Ok(TransportOutcome::Uncertain {
                code: "provider_response_unbounded",
            });
        }
        let mut bytes = Vec::new();
        loop {
            match response.chunk().await {
                Ok(Some(chunk)) if bytes.len() + chunk.len() <= MAX_RESPONSE_BYTES => {
                    bytes.extend_from_slice(&chunk)
                }
                Ok(Some(_)) => {
                    return Ok(TransportOutcome::Uncertain {
                        code: "provider_response_unbounded",
                    });
                }
                Ok(None) => break,
                Err(_) => {
                    return Ok(TransportOutcome::Uncertain {
                        code: "provider_response_uncertain",
                    });
                }
            }
        }
        Ok(classify_response(status, &bytes))
    }
}
impl DocumentTransport for ResendDocumentTransport {
    fn admit(
        &self,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<AdmissionDecision>> + Send + '_>> {
        Box::pin(async move {
            // Same lifecycle quota, before claim/render and the final authority
            // check. Rendering/suppression failures still count fail-safe.
            match reserve_quota_live(&self.control_pool, &self.quota).await {
                Ok(QuotaDecision::Reserved) => Ok(AdmissionDecision::Granted(
                    TransportAdmission::external(self.admission_owner.clone()),
                )),
                Ok(QuotaDecision::RetryAfter(_)) | Ok(QuotaDecision::Spent) => {
                    Ok(AdmissionDecision::Deferred)
                }
                Err(_) => Err(DeliveryError::Transport),
            }
        })
    }
    fn send<'a>(
        &'a self,
        _message: &'a DocumentMessage,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<TransportOutcome>> + Send + 'a>> {
        // No bypass through the ordinary transport API.
        Box::pin(async { Err(DeliveryError::Forbidden) })
    }
    fn send_admitted<'a>(
        &'a self,
        message: &'a DocumentMessage,
        admission: TransportAdmission,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<TransportOutcome>> + Send + 'a>> {
        Box::pin(async move {
            if !admission.permits(&self.admission_owner) {
                return Err(DeliveryError::Forbidden);
            }
            self.send_inner(message).await
        })
    }
}
pub(crate) fn classify_response(status: u16, bytes: &[u8]) -> TransportOutcome {
    if bytes.len() > MAX_RESPONSE_BYTES {
        return TransportOutcome::Uncertain {
            code: "provider_response_unbounded",
        };
    }
    if (200..300).contains(&status) {
        let id = serde_json::from_slice::<serde_json::Value>(bytes)
            .ok()
            .and_then(|value| {
                value
                    .get("id")
                    .and_then(|id| id.as_str())
                    .map(str::to_owned)
            });
        return match id {
            Some(id) if !id.is_empty() && id.len() <= 256 && !id.chars().any(char::is_control) => {
                TransportOutcome::Accepted {
                    provider_message_id: id,
                }
            }
            _ => TransportOutcome::Uncertain {
                code: "provider_acceptance_unidentified",
            },
        };
    }
    match status {
        // A complete explicit rate-limit rejection is a known non-acceptance.
        429 => TransportOutcome::RetryableBeforeAcceptance {
            code: "provider_rate_limited",
        },
        400 | 401 | 403 | 404 | 413 | 422 => TransportOutcome::Rejected {
            code: "provider_rejected",
        },
        // 408/409/5xx, redirects and unknown results may follow emission or
        // concurrent idempotent acceptance. Never blindly retry them.
        _ => TransportOutcome::Uncertain {
            code: "provider_response_uncertain",
        },
    }
}

#[cfg(test)]
mod live_tests {
    use super::*;
    use crate::test_support::{LIVE_DB, OwnedTestPostgres};
    use std::io::{Read, Write};
    use std::net::{SocketAddr, TcpListener};
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };
    use std::thread::JoinHandle;

    // Generous waits for the loopback stub and the test's own wrappers so a
    // loaded machine (parallel suites, cold builds) does not fail them. They
    // bound only fixture I/O; the client timeouts in `local_transport` and the
    // production timeouts in `ResendDocumentTransport::new` are unchanged.
    const FIXTURE_WAIT: Duration = Duration::from_secs(20);

    struct Stub {
        address: SocketAddr,
        calls: Arc<AtomicUsize>,
        thread: JoinHandle<Vec<u8>>,
    }
    fn stub(response: Vec<u8>, delay: Duration) -> Stub {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        listener.set_nonblocking(true).unwrap();
        let calls = Arc::new(AtomicUsize::new(0));
        let count = calls.clone();
        let thread = std::thread::spawn(move || {
            let started = std::time::Instant::now();
            let mut socket = loop {
                match listener.accept() {
                    Ok((socket, _)) => break socket,
                    Err(error)
                        if error.kind() == std::io::ErrorKind::WouldBlock
                            && started.elapsed() < FIXTURE_WAIT =>
                    {
                        std::thread::sleep(Duration::from_millis(10))
                    }
                    Err(_) => panic!("loopback provider stub did not receive expected request"),
                }
            };
            // BSD and macOS sockets inherit non-blocking from the listener.
            socket.set_nonblocking(false).unwrap();
            socket.set_read_timeout(Some(FIXTURE_WAIT)).unwrap();
            socket.set_write_timeout(Some(FIXTURE_WAIT)).unwrap();
            let mut bytes = Vec::new();
            let mut block = [0; 4096];
            let (header_end, length) = loop {
                let received = socket.read(&mut block).unwrap();
                assert!(received > 0);
                bytes.extend_from_slice(&block[..received]);
                assert!(bytes.len() < 1_000_000);
                if let Some(offset) = bytes.windows(4).position(|window| window == b"\r\n\r\n") {
                    let headers = String::from_utf8_lossy(&bytes[..offset]).to_ascii_lowercase();
                    let length = headers
                        .lines()
                        .find_map(|line| line.strip_prefix("content-length:"))
                        .unwrap()
                        .trim()
                        .parse::<usize>()
                        .unwrap();
                    assert!(length < 1_000_000);
                    break (offset + 4, length);
                }
            };
            while bytes.len() < header_end + length {
                let received = socket.read(&mut block).unwrap();
                assert!(received > 0);
                bytes.extend_from_slice(&block[..received]);
            }
            count.fetch_add(1, Ordering::SeqCst);
            std::thread::sleep(delay);
            // After a simulated provider timeout the peer may have disconnected.
            let _ = socket.write_all(&response);
            bytes
        });
        Stub {
            address,
            calls,
            thread,
        }
    }
    fn config() -> EmailConfig {
        EmailConfig {
            mode: EmailMode::Resend,
            public_app_url: "https://fixture.example.invalid".into(),
            from: "fixture@example.invalid".into(),
            resend_api_key: Some(crate::email::SecretString::new(
                "fixture-key-never-used-at-real-provider".into(),
            )),
            outbox_key: Some([7; 32]),
            spool_dir: None,
            cookie_secure: true,
        }
    }
    // Shorter timeouts than production; still takes tls_config().
    #[allow(clippy::disallowed_methods)]
    fn local_transport(
        pool: &PgPool,
        address: SocketAddr,
        service: &str,
        max: i32,
    ) -> ResendDocumentTransport {
        assert!(address.ip().is_loopback());
        let mut transport = ResendDocumentTransport::new(
            pool.clone(),
            &config(),
            QuotaConfig {
                service: service.into(),
                max_per_24h: max,
                pace_secs: 1,
            },
            true,
        )
        .unwrap();
        transport.client = reqwest::Client::builder()
            .tls_backend_preconfigured(crate::outbound::tls_config())
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_millis(250))
            .timeout(Duration::from_millis(500))
            .build()
            .unwrap();
        // Only compiled into this owned fixture; production endpoint is fixed
        // HTTPS and cannot be selected via an API request/config parameter.
        transport.endpoint = format!("http://{address}/emails");
        transport
    }
    async fn admitted_send(
        transport: &ResendDocumentTransport,
        message: &DocumentMessage,
    ) -> DeliveryResult<TransportOutcome> {
        match transport.admit().await? {
            AdmissionDecision::Granted(admission) => {
                transport.send_admitted(message, admission).await
            }
            AdmissionDecision::Deferred => Ok(TransportOutcome::RetryableBeforeAcceptance {
                code: "shared_mail_deferred",
            }),
        }
    }
    fn response(status: u16, body: &str) -> Vec<u8> {
        format!("HTTP/1.1 {status} Fixture\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).into_bytes()
    }
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "coordinator slot; owned PostgreSQL and loopback HTTP fixture only"]
    async fn required_pdf_shared_quota_and_provider_timeout_boundaries() {
        let _slot = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let message = crate::document_delivery::tests::message();
        assert!(
            ResendDocumentTransport::new(pool.clone(), &config(), QuotaConfig::default(), false)
                .is_err()
        );
        let accepted = stub(
            response(200, r#"{"id":"provider-fixture-id"}"#),
            Duration::ZERO,
        );
        let transport = local_transport(&pool, accepted.address, "shared-mail-fixture", 1);
        assert!(!format!("{transport:?}").contains("fixture-key"));
        assert_eq!(
            admitted_send(&transport, &message).await.unwrap(),
            TransportOutcome::Accepted {
                provider_message_id: "provider-fixture-id".into()
            }
        );
        let request = accepted.thread.join().unwrap();
        assert_eq!(accepted.calls.load(Ordering::SeqCst), 1);
        let split = request
            .windows(4)
            .position(|window| window == b"\r\n\r\n")
            .unwrap()
            + 4;
        let headers = String::from_utf8_lossy(&request[..split]).to_ascii_lowercase();
        assert!(headers.contains("idempotency-key: kawave-document/delivery_key_123"));
        let body: serde_json::Value = serde_json::from_slice(&request[split..]).unwrap();
        assert_eq!(body["to"][0], "customer@example.invalid");
        assert_eq!(body["attachments"][0]["filename"], "invoice.pdf");
        assert_eq!(
            body["tags"],
            serde_json::json!([{"name": "shop", "value": "shop-1"}, {"name": "delivery", "value": "delivery_key_123"}])
        );
        let pdf = STANDARD
            .decode(body["attachments"][0]["content"].as_str().unwrap())
            .unwrap();
        assert_eq!(pdf, message.attachment.pdf);
        // Shared quota refusal happens before a second request (stub is closed).
        assert!(matches!(
            admitted_send(&transport, &message).await.unwrap(),
            TransportOutcome::RetryableBeforeAcceptance { .. }
        ));
        let reservations:i64=sqlx::query_scalar("SELECT count(*) FROM kawave_control.email_send_events WHERE service='shared-mail-fixture'").fetch_one(&pool).await.unwrap();
        assert_eq!(reservations, 1);

        for (name,raw,delay) in [
            ("truncated",b"HTTP/1.1 200 Fixture\r\nContent-Length: 999\r\nConnection: close\r\n\r\n{\"id\":\"accepted\"}".to_vec(),Duration::ZERO),
            ("accepted-timeout",response(200,r#"{"id":"fixture-already-accepted"}"#),Duration::from_millis(800)),
            ("unknown-response",response(503,"unavailable"),Duration::ZERO),
        ] {
            let server=stub(raw,delay);let transport=local_transport(&pool,server.address,name,100);
            assert!(matches!(admitted_send(&transport, &message).await.unwrap(),TransportOutcome::Uncertain {..}));
            let _=server.thread.join().unwrap();assert_eq!(server.calls.load(Ordering::SeqCst),1);
        }
        // A refused TCP connection is established evidence of no acceptance.
        let unused = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = unused.local_addr().unwrap();
        drop(unused);
        let transport = local_transport(&pool, address, "before-acceptance", 100);
        assert_eq!(
            admitted_send(&transport, &message).await.unwrap(),
            TransportOutcome::RetryableBeforeAcceptance {
                code: "provider_connect_failed"
            }
        );
        pool.close().await;
    }
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "coordinator slot; owned PostgreSQL bridge quota live-clock contention, no provider call"]
    async fn document_bridge_admission_samples_live_clock_after_quota_lock_wait() {
        let _slot = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let observer = postgres.migrated_pool().await;
        let service = "document-bridge-live-clock";
        sqlx::query("INSERT INTO kawave_control.email_quota(service,window_start,sent_count,last_send_at) VALUES($1,clock_timestamp(),0,NULL)")
            .bind(service).execute(&observer).await.unwrap();
        let mut blocker = observer.begin().await.unwrap();
        sqlx::query("SELECT service FROM kawave_control.email_quota WHERE service=$1 FOR UPDATE")
            .bind(service)
            .fetch_one(&mut *blocker)
            .await
            .unwrap();
        let quota_pool = sqlx::postgres::PgPoolOptions::new()
            .max_connections(1)
            .connect(&postgres.url)
            .await
            .unwrap();
        let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()")
            .fetch_one(&quota_pool)
            .await
            .unwrap();
        let transport = ResendDocumentTransport::new(
            quota_pool.clone(),
            &config(),
            QuotaConfig {
                service: service.into(),
                max_per_24h: 1,
                pace_secs: 1,
            },
            true,
        )
        .unwrap();
        let worker = tokio::spawn(async move { transport.admit().await });
        tokio::time::timeout(FIXTURE_WAIT, async {
            loop {
                let blocked: bool =
                    sqlx::query_scalar("SELECT cardinality(pg_blocking_pids($1))>0")
                        .bind(pid)
                        .fetch_one(&observer)
                        .await
                        .unwrap();
                if blocked {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        assert!(!worker.is_finished());
        let release_clock: chrono::DateTime<chrono::Utc> =
            sqlx::query_scalar("SELECT clock_timestamp()")
                .fetch_one(&mut *blocker)
                .await
                .unwrap();
        blocker.commit().await.unwrap();
        assert!(matches!(
            tokio::time::timeout(FIXTURE_WAIT, worker)
                .await
                .unwrap()
                .unwrap()
                .unwrap(),
            AdmissionDecision::Granted(_)
        ));
        let (last,event,count):(chrono::DateTime<chrono::Utc>,chrono::DateTime<chrono::Utc>,i64)=sqlx::query_as("SELECT q.last_send_at,max(e.sent_at),count(*) FROM kawave_control.email_quota q JOIN kawave_control.email_send_events e USING(service) WHERE q.service=$1 GROUP BY q.last_send_at")
            .bind(service).fetch_one(&observer).await.unwrap();
        assert!(
            last >= release_clock,
            "document provider must use post-lock DB clock"
        );
        assert_eq!(last, event);
        assert_eq!(count, 1);
        quota_pool.close().await;
        observer.close().await;
    }
}
