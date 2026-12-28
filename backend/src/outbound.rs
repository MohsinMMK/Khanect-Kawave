//! Shared outbound HTTP client for calls to third-party services (mail
//! delivery, Google sign-in, product look-ups, AI answers, webhooks). Bounded time, no proxy,
//! never follows redirects, https only outside loopback test mocks.

use std::sync::Arc;
use std::time::Duration;

pub(crate) const OUTBOUND_TIMEOUT: Duration = Duration::from_secs(10);
const OUTBOUND_CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
const AI_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
/// The longest an AI answer may send nothing.
pub(crate) const AI_IDLE_TIMEOUT: Duration = Duration::from_secs(60);
const AI_TIMEOUT: Duration = Duration::from_secs(120);
const WEBHOOK_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
/// The whole of one try, the answer included.
pub(crate) const WEBHOOK_TIMEOUT: Duration = Duration::from_secs(15);

/// The Mozilla roots compiled in by `webpki-roots`, never the host store.
/// `rustls::ClientConfig` does not expose its roots, so tests check this.
fn bundled_roots() -> rustls::RootCertStore {
    rustls::RootCertStore {
        roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
    }
}

/// TLS for every outbound client: rustls on aws-lc-rs with the bundled Mozilla
/// roots, so calls never depend on the host's certificate store. reqwest is
/// built without a crypto provider, so each client must be given this.
pub(crate) fn tls_config() -> rustls::ClientConfig {
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let roots = bundled_roots();
    let mut config = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .expect("aws-lc-rs supports the default TLS versions")
        .with_root_certificates(roots)
        .with_no_client_auth();
    // reqwest is built without HTTP/2.
    config.alpn_protocols = vec![b"http/1.1".to_vec()];
    config
}

// The one file outside provider_transport that builds clients; each always
// passes tls_config() (see clippy.toml).
#[allow(clippy::disallowed_methods)]
pub(crate) fn bounded_client(https_only: bool) -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder()
        .tls_backend_preconfigured(tls_config())
        .connect_timeout(OUTBOUND_CONNECT_TIMEOUT)
        .timeout(OUTBOUND_TIMEOUT)
        // Credentials (mail key, Google client secret) never pass through
        // a proxy picked up from the environment.
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .https_only(https_only)
        .build()
}

/// The client for AI answers, which write for longer than other calls.
#[allow(clippy::disallowed_methods)]
pub(crate) fn ai_client(https_only: bool) -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder()
        .tls_backend_preconfigured(tls_config())
        .connect_timeout(AI_CONNECT_TIMEOUT)
        // Only a backstop: the answer's own idle limit ends it first, as slow.
        .read_timeout(AI_IDLE_TIMEOUT + Duration::from_secs(5))
        .timeout(AI_TIMEOUT)
        // A shop's key never passes through a proxy or follows a redirect.
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .https_only(https_only)
        .build()
}

/// The client for addresses a shop's owner typed. Every name is looked up
/// through `resolver`, which refuses private addresses, and the address it
/// checked is the one connected to. https only, except for a test receiver
/// on this computer.
#[allow(clippy::disallowed_methods)]
pub(crate) fn webhook_client<R: reqwest::dns::Resolve + 'static>(
    resolver: Arc<R>,
    https_only: bool,
) -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder()
        .tls_backend_preconfigured(tls_config())
        .connect_timeout(WEBHOOK_CONNECT_TIMEOUT)
        .timeout(WEBHOOK_TIMEOUT)
        .dns_resolver(resolver)
        // Receivers are many and rarely repeat within a minute.
        .pool_max_idle_per_host(1)
        .pool_idle_timeout(Duration::from_secs(30))
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .https_only(https_only)
        .build()
}

#[cfg(test)]
mod tests {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    use super::{ai_client, bounded_client, bundled_roots, tls_config};

    #[test]
    fn tls_config_uses_exactly_the_bundled_webpki_roots() {
        assert_eq!(bundled_roots().len(), webpki_roots::TLS_SERVER_ROOTS.len());
        assert!(!bundled_roots().is_empty());
        let config = tls_config();
        assert_eq!(config.alpn_protocols, vec![b"http/1.1".to_vec()]);
    }

    #[test]
    fn offers_post_quantum_key_exchange_first() {
        let config = tls_config();
        let groups = &config.crypto_provider().kx_groups;
        assert_eq!(groups[0].name(), rustls::NamedGroup::X25519MLKEM768);
        assert!(
            groups
                .iter()
                .any(|group| group.name() == rustls::NamedGroup::X25519)
        );
    }

    /// One loopback request answered with a redirect elsewhere.
    async fn redirecting_server() -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = [0_u8; 1024];
            let _ = socket.read(&mut request).await;
            let _ = socket
                .write_all(
                    b"HTTP/1.1 302 Found\r\nLocation: http://example.invalid/steal\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                )
                .await;
        });
        format!("http://{address}/token")
    }

    #[tokio::test]
    async fn refuses_plain_http_when_https_only() {
        let client = bounded_client(true).unwrap();
        let error = client.get("http://127.0.0.1:9/").send().await.unwrap_err();
        assert!(error.is_builder() || error.to_string().contains("scheme"));
    }

    #[tokio::test]
    async fn returns_a_redirect_instead_of_following_it() {
        let url = redirecting_server().await;
        let response = bounded_client(false)
            .unwrap()
            .get(url)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), reqwest::StatusCode::FOUND);
    }

    #[tokio::test]
    async fn the_ai_client_refuses_plain_http_and_redirects() {
        let error = ai_client(true)
            .unwrap()
            .get("http://127.0.0.1:9/")
            .send()
            .await
            .unwrap_err();
        assert!(error.is_builder() || error.to_string().contains("scheme"));
        let url = redirecting_server().await;
        let response = ai_client(false).unwrap().get(url).send().await.unwrap();
        assert_eq!(response.status(), reqwest::StatusCode::FOUND);
    }
}
