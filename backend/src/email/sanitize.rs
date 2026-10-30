//! HTML/header guards + trusted fragment-link builder.
//!
//! Rules: escape user-controlled HTML via [`escape_html`]; reject
//! CR/LF header injection in recipient/subject/from; fragment links
//! carry tokens after `#` (never query strings); base URL must be
//! loopback-http or https.

/// Escape `&<>"'` for HTML bodies. Use for every user-controlled value.
pub fn escape_html(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

fn has_header_injection(raw: &str) -> bool {
    raw.contains('\r') || raw.contains('\n')
}

/// Validate recipient address. Minimal RFC shape + injection guard.
pub fn validate_email_address(raw: &str) -> Result<(), &'static str> {
    let addr = raw.trim();
    if addr.is_empty() || addr.len() > 320 || has_header_injection(raw) {
        return Err("invalid recipient");
    }
    let (local, domain) = addr.split_once('@').ok_or("invalid recipient")?;
    if local.is_empty() || domain.is_empty() || !domain.contains('.') {
        return Err("invalid recipient");
    }
    if addr.contains(' ') || addr.contains(',') || addr.contains(';') {
        return Err("invalid recipient");
    }
    Ok(())
}

/// Validate `From`: bare addr or `Name <addr>`. Rejects CR/LF.
pub fn validate_from_header(raw: &str) -> Result<(), &'static str> {
    if has_header_injection(raw) {
        return Err("invalid from");
    }
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 320 {
        return Err("invalid from");
    }
    if let Some((_, rest)) = trimmed.split_once('<') {
        let addr = rest.strip_suffix('>').ok_or("invalid from")?.trim();
        return validate_email_address(addr);
    }
    validate_email_address(trimmed)
}

/// Validate subject: no CR/LF, bounded length.
pub fn validate_subject(raw: &str) -> Result<(), &'static str> {
    if has_header_injection(raw) {
        return Err("invalid subject");
    }
    if raw.is_empty() || raw.len() > 200 {
        return Err("invalid subject");
    }
    Ok(())
}

/// One-line subject that always passes [`validate_subject`]'s length bound:
/// line breaks become spaces and the text is cut on a character boundary, so
/// long Arabic or other multi-byte names never push it over 200 bytes.
pub fn fit_subject(raw: &str) -> String {
    let line = raw.replace(['\r', '\n'], " ");
    let mut end = line.len().min(200);
    while !line.is_char_boundary(end) {
        end -= 1;
    }
    line[..end].to_string()
}

/// Trusted app URL: `http` only on loopback hosts, else `https`.
/// Parsed with a real URL parser (never string splits): userinfo,
/// query, fragment and non-root paths are rejected.
pub fn validate_trusted_app_url(raw: &str) -> Result<(), &'static str> {
    parse_trusted_app_url(raw).map(|_| ())
}

/// Parse + validate the configured app origin. Rejects userinfo /
/// passwords (including percent-encoded), query strings, fragments,
/// non-root paths, non-http(s) schemes, remote `http`, and lookalike
/// hosts (`localhost.evil.example` is a plain domain, not loopback).
/// Returns the parsed URL; use [`canonical_origin`] for link building.
pub fn parse_trusted_app_url(raw: &str) -> Result<reqwest::Url, &'static str> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 500 {
        return Err("invalid app url");
    }
    if trimmed.chars().any(|ch| ch.is_control() || ch == ' ') {
        return Err("invalid app url");
    }
    let url = reqwest::Url::parse(trimmed).map_err(|_| "invalid app url")?;
    if !url.username().is_empty() || url.password().is_some() {
        return Err("invalid app url");
    }
    if url.query().is_some() || url.fragment().is_some() {
        return Err("invalid app url");
    }
    if url.path() != "/" {
        return Err("invalid app url");
    }
    match url.scheme() {
        "https" => {
            if url.host().is_none() {
                return Err("invalid app url");
            }
        }
        "http" => {
            if !url_host_is_loopback(url.host()) {
                return Err("invalid app url");
            }
        }
        _ => return Err("invalid app url"),
    }
    Ok(url)
}

fn url_host_is_loopback(host: Option<url::Host<&str>>) -> bool {
    match host {
        Some(url::Host::Domain(domain)) => domain == "localhost",
        Some(url::Host::Ipv4(addr)) => addr.is_loopback(),
        Some(url::Host::Ipv6(addr)) => addr.is_loopback(),
        None => false,
    }
}

/// Canonical `scheme://host[:port]` for link building. Parsing (not
/// string concat) fixes the origin, so configured paths, case drift or
/// deceptive authorities can never leak into capability links.
pub fn canonical_origin(raw: &str) -> Result<String, &'static str> {
    Ok(parse_trusted_app_url(raw)?.origin().ascii_serialization())
}

/// True when the URL parses trusted AND its host is loopback.
/// Used for the local-capture gate (loopback https counts too).
pub fn app_url_is_loopback(raw: &str) -> bool {
    parse_trusted_app_url(raw)
        .map(|url| parsed_url_is_loopback(&url))
        .unwrap_or(false)
}

/// Host-only loopback check on an already-parsed URL. Test mocks use
/// this with endpoint paths; configured origins always go through the
/// strict [`parse_trusted_app_url`] instead.
pub fn parsed_url_is_loopback(url: &reqwest::Url) -> bool {
    url.username().is_empty() && url.password().is_none() && url_host_is_loopback(url.host())
}

/// Future credential-page targets. Fixed paths; no caller-supplied paths.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CredentialPage {
    Setup,
    Invite,
    Reset,
    ConfirmEmail,
}

impl CredentialPage {
    fn path(self) -> &'static str {
        match self {
            Self::Setup => "/setup",
            Self::Invite => "/invite",
            Self::Reset => "/reset",
            Self::ConfirmEmail => "/confirm-email",
        }
    }
}

/// Build `base + path + #token=...`. Token in fragment keeps it out of
/// access logs; caller clears fragment after capture and POSTs token.
pub fn build_fragment_link(
    base_url: &str,
    page: CredentialPage,
    sealed_token: &str,
) -> Result<String, &'static str> {
    let origin = canonical_origin(base_url)?;
    if sealed_token.is_empty() || sealed_token.len() > 2048 {
        return Err("invalid token");
    }
    if sealed_token
        .chars()
        .any(|ch| !(ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' || ch == '.'))
    {
        // Sealed payloads are base64url; reject anything else.
        return Err("invalid token");
    }
    let base = origin.trim_end_matches('/');
    Ok(format!("{base}{}#t={sealed_token}", page.path()))
}

/// Safe link block: escaped anchor + plain-text fallback URL.
pub fn link_block_html(label: &str, url: &str) -> String {
    format!(
        "<p>{}</p><p><a href=\"{}\">{}</a></p><p>If button fails, copy link: {}</p>",
        escape_html(label),
        escape_html(url),
        escape_html(label),
        escape_html(url)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escapes_user_html() {
        assert_eq!(
            escape_html("<script>alert(\"x\")</script>&'"),
            "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#39;"
        );
    }

    #[test]
    fn rejects_header_injection() {
        assert!(validate_email_address("a@b.com\r\nBcc: x@y.z").is_err());
        assert!(validate_subject("hi\r\nInject: 1").is_err());
        assert!(validate_from_header("N\nX <a@b.com>").is_err());
        assert!(validate_email_address("a@b.com").is_ok());
        assert!(validate_subject("Setup your account").is_ok());
        let arabic = format!("{}: {}", "متجر".repeat(40), "فاتورة\r\nمتأخرة");
        let fitted = fit_subject(&arabic);
        assert!(validate_subject(&fitted).is_ok());
        assert!(fitted.len() <= 200 && arabic.starts_with(&fitted));
        assert_eq!(fit_subject("Shop: paid\r\nnow"), "Shop: paid  now");
    }

    #[test]
    fn trusted_url_guards() {
        assert!(validate_trusted_app_url("https://app.example").is_ok());
        assert!(validate_trusted_app_url("http://127.0.0.1:5173").is_ok());
        assert!(validate_trusted_app_url("http://app.example").is_err());
        assert!(validate_trusted_app_url("https://app.example\nx").is_err());
    }

    #[test]
    fn deceptive_authorities_rejected_everywhere() {
        // The P1 repro: userinfo authority smuggling remote host.
        for evil in [
            "http://localhost:5173@evil.example",
            "http://localhost:5173@evil.example/",
            "http://127.0.0.1:5173@evil.example/",
            "http://localhost%3A5173@evil.example/",
            "http://user:pass@127.0.0.1:5173/",
            "https://user:pass@app.example/",
            "http://localhost.evil.example/",
            "http://evil-localhost.com/",
            "http://localhost@evil.example/",
        ] {
            assert!(validate_trusted_app_url(evil).is_err(), "{evil}");
            assert!(!app_url_is_loopback(evil), "{evil}");
            assert!(
                build_fragment_link(evil, CredentialPage::Setup, "abc").is_err(),
                "{evil}"
            );
        }
        // Query/fragment/path never accepted in configured origin.
        for bad in [
            "https://app.example/?x=1",
            "https://app.example/#frag",
            "https://app.example/evil-path",
            "ftp://app.example/",
            "https://app.example\nSETUP",
        ] {
            assert!(validate_trusted_app_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn loopback_forms_accepted_and_canonicalized() {
        assert!(validate_trusted_app_url("http://localhost:5173").is_ok());
        assert!(validate_trusted_app_url("http://127.0.0.1:5173").is_ok());
        assert!(validate_trusted_app_url("http://[::1]:5173").is_ok());
        assert!(app_url_is_loopback("http://[::1]:5173"));
        assert!(!app_url_is_loopback("https://app.example"));
        // Builder pins the canonical origin: configured path/query
        // cannot drift into capability links.
        assert_eq!(
            canonical_origin("HTTPS://APP.EXAMPLE:443/").unwrap(),
            "https://app.example"
        );
        let link =
            build_fragment_link("https://app.example/", CredentialPage::Invite, "tok-1").unwrap();
        assert_eq!(link, "https://app.example/invite#t=tok-1");
    }

    #[test]
    fn fragment_link_uses_hash_not_query() {
        let link =
            build_fragment_link("https://app.example", CredentialPage::Setup, "abc_DEF-1").unwrap();
        assert!(link.starts_with("https://app.example/setup#t="));
        assert!(!link.contains('?'));
        assert!(build_fragment_link("http://evil.example", CredentialPage::Reset, "abc").is_err());
        assert!(build_fragment_link("https://app.example", CredentialPage::Reset, "a b").is_err());
    }
}
