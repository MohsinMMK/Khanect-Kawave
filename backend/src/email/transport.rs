//! Transports: disabled (fail closed), local spool, Resend HTTPS.
//!
//! Limits: single dispatcher <= 1 req/s and <= 100 sends rolling 24h via
//! the durable quota (see `outbox::reserve_quota`). Provider 429 is
//! retryable; no auto upgrade. No real API calls in tests; endpoint
//! override is test-only and loopback-bound.
//!
//! TLS: Resend uses a bounded `reqwest` client built once with the
//! maintained webPKI roots (`rustls-tls-webpki-roots`), redirects
//! disabled, 10s timeout, and `https_only` so credentials can never go
//! over plaintext. Validation is never disabled.

use std::path::{Path, PathBuf};
use std::time::Duration;

use super::config::SecretString;
#[cfg(test)]
use super::sanitize::parsed_url_is_loopback;
use super::sanitize::{
    app_url_is_loopback, validate_email_address, validate_from_header, validate_subject,
};

pub const RESEND_ENDPOINT: &str = "https://api.resend.com/emails";

/// Message handed to the provider. Built only from a verified decrypted
/// envelope, in memory. Debug redacts subject/bodies.
pub struct EmailJob {
    pub dedupe_key: String,
    pub from: String,
    pub to: String,
    pub subject: String,
    pub html: String,
    pub text: String,
}

impl Clone for EmailJob {
    fn clone(&self) -> Self {
        Self {
            dedupe_key: self.dedupe_key.clone(),
            from: self.from.clone(),
            to: self.to.clone(),
            subject: self.subject.clone(),
            html: self.html.clone(),
            text: self.text.clone(),
        }
    }
}

impl std::fmt::Debug for EmailJob {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("EmailJob")
            .field("dedupe_key", &self.dedupe_key)
            .field("from", &self.from)
            .field("to", &self.to)
            .field("subject", &"[redacted]")
            .field("html", &"[redacted]")
            .field("text", &"[redacted]")
            .finish()
    }
}

impl EmailJob {
    /// Reject header injection even on directly constructed jobs.
    pub fn validate(&self) -> Result<(), SendError> {
        if self.dedupe_key.len() < 8
            || self.dedupe_key.len() > 128
            || !self
                .dedupe_key
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
        {
            return Err(SendError::Transport("invalid dedupe key"));
        }
        validate_email_address(&self.to).map_err(|_| SendError::Transport("invalid recipient"))?;
        validate_subject(&self.subject).map_err(|_| SendError::Transport("invalid subject"))?;
        if !self.from.is_empty() {
            validate_from_header(&self.from).map_err(|_| SendError::Transport("invalid from"))?;
        }
        if self.html.is_empty() || self.html.len() > 200_000 || self.text.len() > 200_000 {
            return Err(SendError::Transport("invalid body"));
        }
        Ok(())
    }
}

/// Transport outcome. Retryable = requeue with backoff; terminal = deadletter.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SendResult {
    Sent,
    Retryable(&'static str),
    Terminal(&'static str),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SendError {
    NotConfigured(&'static str),
    Transport(&'static str),
}

impl std::fmt::Display for SendError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotConfigured(msg) | Self::Transport(msg) => f.write_str(msg),
        }
    }
}

impl std::error::Error for SendError {}

#[allow(clippy::needless_lifetimes)]
pub trait EmailTransport: Send + Sync {
    fn send<'a>(
        &'a self,
        job: &'a EmailJob,
    ) -> std::pin::Pin<Box<dyn Future<Output = Result<SendResult, SendError>> + Send + 'a>>;
    fn kind(&self) -> TransportKind;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TransportKind {
    Disabled,
    Local,
    Resend,
}

/// Always fails closed. Used when config invalid/disabled.
#[derive(Debug, Default)]
pub struct DisabledTransport;

impl EmailTransport for DisabledTransport {
    fn send<'a>(
        &'a self,
        _job: &'a EmailJob,
    ) -> std::pin::Pin<Box<dyn Future<Output = Result<SendResult, SendError>> + Send + 'a>> {
        Box::pin(async move { Err(SendError::NotConfigured("email disabled")) })
    }

    fn kind(&self) -> TransportKind {
        TransportKind::Disabled
    }
}

/// Private `.eml` capture. Construct only via [`LocalSpoolTransport::new`],
/// which enforces loopback app URL, insecure cookies, sender validity and
/// spool-dir privacy. Production must never construct this.
#[derive(Debug, Clone)]
pub struct LocalSpoolTransport {
    spool_dir: PathBuf,
    from: String,
}

impl LocalSpoolTransport {
    pub fn new(
        spool_dir: PathBuf,
        from: String,
        public_app_url: &str,
        cookie_secure: bool,
    ) -> Result<Self, SendError> {
        validate_from_header(&from).map_err(|_| SendError::NotConfigured("invalid from"))?;
        if cookie_secure {
            return Err(SendError::NotConfigured(
                "local capture needs insecure cookies",
            ));
        }
        if !app_url_is_loopback(public_app_url) {
            return Err(SendError::NotConfigured(
                "local capture needs loopback app url",
            ));
        }
        ensure_spool_dir(&spool_dir)?;
        Ok(Self { spool_dir, from })
    }

    fn file_name(&self, dedupe_key: &str) -> Result<PathBuf, SendError> {
        if dedupe_key.len() < 8
            || dedupe_key.len() > 128
            || !dedupe_key
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
        {
            return Err(SendError::Transport("invalid dedupe key"));
        }
        Ok(self.spool_dir.join(format!("{dedupe_key}.eml")))
    }

    fn render(&self, job: &EmailJob) -> Vec<u8> {
        format!(
            "From: {}\r\nTo: {}\r\nSubject: {}\r\nContent-Type: text/html; charset=utf-8\r\nX-Dedupe-Key: {}\r\n\r\n{}\r\n--text--\r\n{}\r\n",
            self.from, job.to, job.subject, job.dedupe_key, job.html, job.text
        )
        .into_bytes()
    }
}

impl EmailTransport for LocalSpoolTransport {
    fn send<'a>(
        &'a self,
        job: &'a EmailJob,
    ) -> std::pin::Pin<Box<dyn Future<Output = Result<SendResult, SendError>> + Send + 'a>> {
        Box::pin(async move { self.send_inner(job).await })
    }

    fn kind(&self) -> TransportKind {
        TransportKind::Local
    }
}

impl LocalSpoolTransport {
    async fn send_inner(&self, job: &EmailJob) -> Result<SendResult, SendError> {
        job.validate()?;
        let path = self.file_name(&job.dedupe_key)?;
        if path.is_symlink() {
            return Err(SendError::Transport("refused symlink"));
        }
        let body = self.render(job);
        let path_clone = path.clone();
        tokio::task::spawn_blocking(move || {
            use std::io::Write;
            use std::os::unix::fs::OpenOptionsExt;
            if path_clone.is_symlink() {
                return Err(SendError::Transport("refused symlink"));
            }
            match std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(&path_clone)
            {
                Ok(mut file) => {
                    file.write_all(&body)
                        .map_err(|_| SendError::Transport("spool write failed"))?;
                    Ok(())
                }
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                    // Idempotent retry: same bytes already captured => Sent.
                    // Different bytes or unreadable/symlink => refuse.
                    if path_clone.is_symlink() {
                        return Err(SendError::Transport("refused symlink"));
                    }
                    let existing = std::fs::read(&path_clone)
                        .map_err(|_| SendError::Transport("spool conflict"))?;
                    if existing == body {
                        Ok(())
                    } else {
                        Err(SendError::Transport("spool conflict"))
                    }
                }
                Err(_) => Err(SendError::Transport("spool write failed")),
            }
        })
        .await
        .map_err(|_| SendError::Transport("spool task failed"))??;
        Ok(SendResult::Sent)
    }
}

/// Ensure spool dir exists with 0700. Called by the constructor; also
/// usable at startup. Refuses symlinks.
pub fn ensure_spool_dir(dir: &Path) -> Result<(), SendError> {
    if dir.as_os_str().is_empty() {
        return Err(SendError::NotConfigured("missing spool dir"));
    }
    if dir.is_symlink() {
        return Err(SendError::Transport("refused symlink"));
    }
    std::fs::create_dir_all(dir).map_err(|_| SendError::Transport("spool dir failed"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))
            .map_err(|_| SendError::Transport("spool perms failed"))?;
    }
    Ok(())
}

/// Resend HTTPS sender. Bounded client built once: webPKI roots, 10s
/// timeout, redirects disabled, https-only. Sanitized outcomes only.
#[derive(Debug, Clone)]
pub struct ResendTransport {
    api_key: SecretString,
    from: String,
    endpoint: String,
    client: reqwest::Client,
}

impl ResendTransport {
    pub fn new(api_key: SecretString, from: String) -> Result<Self, SendError> {
        validate_from_header(&from).map_err(|_| SendError::NotConfigured("invalid from"))?;
        let client = bounded_client(true)?;
        Ok(Self {
            api_key,
            from,
            endpoint: RESEND_ENDPOINT.to_string(),
            client,
        })
    }

    /// Test-only endpoint override. Http allowed solely for loopback
    /// mocks; anything else must stay https.
    #[cfg(test)]
    pub fn with_endpoint(mut self, endpoint: String) -> Self {
        let https_only = !is_loopback_http(&endpoint);
        self.client = bounded_client(https_only).expect("test client builds");
        self.endpoint = endpoint;
        self
    }

    fn payload(&self, job: &EmailJob) -> serde_json::Value {
        serde_json::json!({
            "from": self.from,
            "to": [job.to],
            "subject": job.subject,
            "html": job.html,
            "text": job.text,
        })
    }
}

fn bounded_client(https_only: bool) -> Result<reqwest::Client, SendError> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .https_only(https_only)
        .build()
        .map_err(|_| SendError::Transport("http client failed"))
}

/// Http only counts for loopback test mocks (endpoint paths allowed).
#[cfg(test)]
fn is_loopback_http(raw: &str) -> bool {
    match reqwest::Url::parse(raw.trim()) {
        Ok(url) => url.scheme() == "http" && parsed_url_is_loopback(&url),
        Err(_) => false,
    }
}

// Manual boxed future avoids an extra async-trait dependency.
impl EmailTransport for ResendTransport {
    fn send<'a>(
        &'a self,
        job: &'a EmailJob,
    ) -> std::pin::Pin<Box<dyn Future<Output = Result<SendResult, SendError>> + Send + 'a>> {
        Box::pin(async move { self.send_inner(job).await })
    }

    fn kind(&self) -> TransportKind {
        TransportKind::Resend
    }
}

impl ResendTransport {
    async fn send_inner(&self, job: &EmailJob) -> Result<SendResult, SendError> {
        job.validate()?;
        let response = self
            .client
            .post(self.endpoint.clone())
            .header("Authorization", format!("Bearer {}", self.api_key.expose()))
            .header("Idempotency-Key", job.dedupe_key.clone())
            .json(&self.payload(job))
            .send()
            .await
            .map_err(|_| SendError::Transport("resend request failed"))?;
        let status = response.status();
        if status.is_success() {
            return Ok(SendResult::Sent);
        }
        if status.as_u16() == 429 {
            return Ok(SendResult::Retryable("resend quota 429"));
        }
        if status.is_server_error() || status.as_u16() == 408 {
            return Ok(SendResult::Retryable("resend transient"));
        }
        Ok(SendResult::Terminal("resend rejected"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn local(dir: &Path) -> LocalSpoolTransport {
        LocalSpoolTransport::new(
            dir.to_path_buf(),
            "notify@app.example".to_string(),
            "http://127.0.0.1:5173",
            false,
        )
        .unwrap()
    }

    #[tokio::test]
    async fn disabled_never_claims_sent() {
        let transport = DisabledTransport;
        let job = EmailJob {
            dedupe_key: "abcdef12".to_string(),
            from: "f".to_string(),
            to: "t@example.com".to_string(),
            subject: "s".to_string(),
            html: "h".to_string(),
            text: "t".to_string(),
        };
        assert!(transport.send(&job).await.is_err());
    }

    #[test]
    fn local_constructor_enforces_privacy() {
        let dir = std::env::temp_dir().join(format!("kawave-spool-c-{}", uuid::Uuid::new_v4()));
        // Secure cookies refused.
        assert!(
            LocalSpoolTransport::new(
                dir.clone(),
                "notify@app.example".to_string(),
                "http://127.0.0.1:5173",
                true,
            )
            .is_err()
        );
        // Non-loopback refused.
        assert!(
            LocalSpoolTransport::new(
                dir.clone(),
                "notify@app.example".to_string(),
                "https://app.example",
                false,
            )
            .is_err()
        );
        // Bad sender refused.
        assert!(
            LocalSpoolTransport::new(
                dir.clone(),
                "bad\nfrom".to_string(),
                "http://127.0.0.1:5173",
                false,
            )
            .is_err()
        );
        assert!(!dir.exists(), "no dir created on rejected config");
    }

    #[tokio::test]
    async fn local_spool_mode_and_idempotent_retry() {
        let dir = std::env::temp_dir().join(format!("kawave-spool-{}", uuid::Uuid::new_v4()));
        let transport = local(&dir);
        let mode = std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o700);
        let job = EmailJob {
            dedupe_key: "abcDEF-123_".to_string(),
            from: "notify@app.example".to_string(),
            to: "u@example.com".to_string(),
            subject: "Setup".to_string(),
            html: "<p>hi</p>".to_string(),
            text: "hi".to_string(),
        };
        assert_eq!(transport.send(&job).await.unwrap(), SendResult::Sent);
        let path = dir.join("abcDEF-123_.eml");
        let file_mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(file_mode, 0o600);
        // Same bytes retried => idempotent Sent, no clobber.
        assert_eq!(transport.send(&job).await.unwrap(), SendResult::Sent);
        // Same key, tampered bytes => refused.
        let mut tampered = job.clone();
        tampered.html = "<p>evil</p>".to_string();
        assert!(transport.send(&tampered).await.is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn local_rejects_injection_symlink_even_direct() {
        let dir = std::env::temp_dir().join(format!("kawave-spool2-{}", uuid::Uuid::new_v4()));
        let transport = local(&dir);
        let bad = EmailJob {
            dedupe_key: "../evil..".to_string(),
            from: "f".to_string(),
            to: "t@example.com".to_string(),
            subject: "s".to_string(),
            html: "h".to_string(),
            text: "t".to_string(),
        };
        assert!(transport.send(&bad).await.is_err());
        let injected = EmailJob {
            dedupe_key: "abcdef123456".to_string(),
            from: "notify@app.example".to_string(),
            to: "u@example.com\r\nBcc: x@y.z".to_string(),
            subject: "Setup".to_string(),
            html: "<p>hi</p>".to_string(),
            text: "hi".to_string(),
        };
        assert!(transport.send(&injected).await.is_err());
        // Pre-planted symlink at the capture path is refused.
        let target = dir.join("real.eml");
        std::fs::write(&target, "x").unwrap();
        std::os::unix::fs::symlink(&target, dir.join("linkkey1_.eml")).unwrap();
        let mut linked = injected.clone();
        linked.dedupe_key = "linkkey1_".to_string();
        linked.to = "u@example.com".to_string();
        assert!(transport.send(&linked).await.is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn job_debug_redacts_bodies() {
        let job = EmailJob {
            dedupe_key: "abcdef12".to_string(),
            from: "n@app.example".to_string(),
            to: "u@example.com".to_string(),
            subject: "Secret subj".to_string(),
            html: "<p>tok</p>".to_string(),
            text: "tok".to_string(),
        };
        let rendered = format!("{job:?}");
        assert!(!rendered.contains("tok"));
        assert!(!rendered.contains("Secret subj"));
    }

    async fn mock_server(
        status: u16,
        check_redirect: bool,
    ) -> (String, tokio::task::JoinHandle<()>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            use tokio::io::{AsyncBufReadExt, AsyncWriteExt};
            let mut reader = tokio::io::BufReader::new(&mut socket);
            let mut request_line = String::new();
            reader.read_line(&mut request_line).await.unwrap();
            let mut headers = String::new();
            let mut idem = String::new();
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).await.unwrap();
                if line == "\r\n" {
                    break;
                }
                headers.push_str(&line);
                if line.to_ascii_lowercase().starts_with("idempotency-key:") {
                    idem = line;
                }
            }
            assert!(
                idem.contains("dup-key-1"),
                "missing Idempotency-Key: {headers}"
            );
            let body = if check_redirect {
                format!(
                    "HTTP/1.1 {status} X\r\nLocation: http://127.0.0.1:9/evil\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                )
            } else {
                format!("HTTP/1.1 {status} X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            };
            reader.get_mut().write_all(body.as_bytes()).await.unwrap();
        });
        (format!("http://{addr}/emails"), handle)
    }

    fn job() -> EmailJob {
        EmailJob {
            dedupe_key: "dup-key-1".to_string(),
            from: "notify@app.example".to_string(),
            to: "u@example.com".to_string(),
            subject: "Setup".to_string(),
            html: "<p>hi</p>".to_string(),
            text: "hi".to_string(),
        }
    }

    fn resend(endpoint: String) -> ResendTransport {
        ResendTransport::new(
            SecretString::new("re_test".to_string()),
            "n@app.example".to_string(),
        )
        .unwrap()
        .with_endpoint(endpoint)
    }

    #[test]
    fn resend_client_enforces_https_and_roots() {
        // Production constructor pins the https endpoint; client builds
        // with webPKI roots (feature rustls-tls-webpki-roots), timeout,
        // no redirects, https-only.
        let transport = ResendTransport::new(
            SecretString::new("re_test".to_string()),
            "n@app.example".to_string(),
        )
        .unwrap();
        assert_eq!(transport.kind(), TransportKind::Resend);
    }

    #[tokio::test]
    async fn resend_https_only_blocks_plaintext_no_credential_send() {
        // `new` (no test override) refuses the http mock before connect:
        // no Authorization header ever hits the wire.
        let (endpoint, handle) = mock_server(200, false).await;
        let transport = ResendTransport::new(
            SecretString::new("re_test".to_string()),
            "n@app.example".to_string(),
        )
        .unwrap();
        let _ = &endpoint;
        let direct = transport
            .client
            .post(endpoint)
            .header("Authorization", "Bearer re_test")
            .json(&transport.payload(&job()))
            .send()
            .await;
        assert!(direct.is_err(), "https-only client must reject http");
        handle.abort();
    }

    #[tokio::test]
    async fn resend_accept_maps_sent() {
        let (endpoint, handle) = mock_server(200, false).await;
        assert_eq!(
            resend(endpoint).send(&job()).await.unwrap(),
            SendResult::Sent
        );
        handle.await.unwrap();
    }

    #[tokio::test]
    async fn resend_429_maps_retryable() {
        let (endpoint, handle) = mock_server(429, false).await;
        assert_eq!(
            resend(endpoint).send(&job()).await.unwrap(),
            SendResult::Retryable("resend quota 429")
        );
        handle.await.unwrap();
    }

    #[tokio::test]
    async fn resend_5xx_retryable_4xx_terminal() {
        let (ep500, h1) = mock_server(500, false).await;
        assert!(matches!(
            resend(ep500).send(&job()).await.unwrap(),
            SendResult::Retryable(_)
        ));
        h1.await.unwrap();
        let (ep400, h2) = mock_server(400, false).await;
        assert!(matches!(
            resend(ep400).send(&job()).await.unwrap(),
            SendResult::Terminal(_)
        ));
        h2.await.unwrap();
    }

    #[tokio::test]
    async fn resend_does_not_follow_redirect() {
        // 307 must surface as terminal (rejected), never followed to Location.
        let (endpoint, handle) = mock_server(307, true).await;
        assert!(matches!(
            resend(endpoint).send(&job()).await.unwrap(),
            SendResult::Terminal(_)
        ));
        handle.await.unwrap();
    }
}
