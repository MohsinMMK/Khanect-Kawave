//! Shared outbound HTTP client for calls to third-party services (mail
//! delivery, Google sign-in, product look-ups). Bounded time, no proxy,
//! never follows redirects, https only outside loopback test mocks.

use std::time::Duration;

pub(crate) const OUTBOUND_TIMEOUT: Duration = Duration::from_secs(10);
const OUTBOUND_CONNECT_TIMEOUT: Duration = Duration::from_secs(3);

pub(crate) fn bounded_client(https_only: bool) -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder()
        .connect_timeout(OUTBOUND_CONNECT_TIMEOUT)
        .timeout(OUTBOUND_TIMEOUT)
        // Credentials (mail key, Google client secret) never pass through
        // a proxy picked up from the environment.
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .https_only(https_only)
        .build()
}

#[cfg(test)]
mod tests {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    use super::bounded_client;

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
}
