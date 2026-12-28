//! Connected applications (`docs/specs/integrations.md`): API keys, client
//! ID and secret, the public API, webhooks both ways and assistants.
//!
//! An outside app is never a person. It arrives through [`caller::ApiCaller`],
//! which staff routes do not know, and holds only the access the owner chose.
use std::fmt;
use std::sync::Arc;

use crate::auth::console::factor::{named_key_from_value, open_secret, seal_secret};
use crate::error::AppError;

pub(crate) mod address;
pub(crate) mod api;
pub(crate) mod apps;
pub(crate) mod caller;
pub(crate) mod credentials;
pub(crate) mod events;
pub(crate) mod incoming;
pub(crate) mod limits;
pub(crate) mod mail;
pub(crate) mod mcp;
pub(crate) mod oauth;
pub(crate) mod records;
pub(crate) mod sender;
pub(crate) mod signing;
pub(crate) mod webhooks;

/// Whether the shop with this id may be served: listed, ready and approved in
/// the Console, or the original shop, which has no row there. `b` is its
/// `businesses` row from a LEFT JOIN. Suspension is asked apart.
macro_rules! shop_open_sql {
    ($id:literal) => {
        concat!(
            "(b.business_id IS NULL AND ",
            $id,
            " = 'legacy-public')
             OR COALESCE(b.status = 'ready' AND b.access_status = 'approved', false)"
        )
    };
}
pub(crate) use shop_open_sql;

/// Whether the address `e` may be sent an event of this type: the shop's own
/// always, an app's while the app is live and may read that record. `$opening`
/// is bound to `Event::opening()`.
macro_rules! may_have_sql {
    ($event:literal, $opening:literal) => {
        concat!(
            "(e.app_id IS NULL OR EXISTS (
                 SELECT 1 FROM kawave_control.integration_apps a, unnest(a.scopes) held
                  WHERE a.app_id = e.app_id AND a.revoked_at IS NULL
                    AND (a.expires_at IS NULL OR a.expires_at > clock_timestamp())
                    AND ",
            $event,
            " || ' ' || held = ANY (",
            $opening,
            ")))"
        )
    };
}
pub(crate) use may_have_sql;

/// Where this Kawave is reached, for the addresses it hands out.
const PUBLIC_URL_ENV: &str = "KHANECT_PUBLIC_APP_URL";
const SEAL_KEY_ENV: &str = "KHANECT_INTEGRATIONS_SEAL_KEY";
/// `on` once the web server sends the two `/.well-known/oauth-*` addresses
/// here. Before that a tool looking there would read the app's own page.
const DISCOVERY_ENV: &str = "KHANECT_INTEGRATIONS_DISCOVERY";
/// The signing secret Resend shows for the webhook that tells whether an
/// email arrived.
const MAIL_SECRET_ENV: &str = "KHANECT_MAIL_WEBHOOK_SECRET";
/// Tests only: the one receiver on this computer that may be used.
const TEST_RECEIVER_ENV: &str = "KHANECT_WEBHOOK_TEST_RECEIVER";

/// What an outside app may do. Everything else does not exist for it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum Scope {
    SalesRead,
    StockRead,
    CustomersRead,
    CustomersWrite,
    PaymentsRead,
    PurchasesRead,
    WebhooksManage,
    IncomingRead,
}

impl Scope {
    pub(crate) const ALL: [Self; 8] = [
        Self::SalesRead,
        Self::StockRead,
        Self::CustomersRead,
        Self::CustomersWrite,
        Self::PaymentsRead,
        Self::PurchasesRead,
        Self::WebhooksManage,
        Self::IncomingRead,
    ];

    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::SalesRead => "sales.read",
            Self::StockRead => "stock.read",
            Self::CustomersRead => "customers.read",
            Self::CustomersWrite => "customers.write",
            Self::PaymentsRead => "payments.read",
            Self::PurchasesRead => "purchases.read",
            Self::WebhooksManage => "webhooks.manage",
            Self::IncomingRead => "incoming.read",
        }
    }

    pub(crate) fn parse(value: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|scope| scope.as_str() == value)
    }

    /// Whether holding `self` opens what needs `needed`.
    pub(crate) fn opens(self, needed: Self) -> bool {
        self == needed || (self == Self::CustomersWrite && needed == Self::CustomersRead)
    }
}

/// The chosen access, each once and in the fixed order; refuses an empty or
/// unknown choice.
pub(crate) fn checked_scopes(chosen: &[String]) -> Result<Vec<String>, AppError> {
    if chosen.iter().any(|value| Scope::parse(value).is_none()) {
        return Err(AppError::validation("Choose access from the list."));
    }
    let scopes: Vec<String> = Scope::ALL
        .into_iter()
        .map(Scope::as_str)
        .filter(|name| chosen.iter().any(|value| value == name))
        .map(str::to_string)
        .collect();
    if scopes.is_empty() {
        return Err(AppError::validation(
            "Choose at least one thing this app may do.",
        ));
    }
    Ok(scopes)
}

/// The server's settings for connected apps and what it keeps in memory.
pub(crate) struct Integrations {
    seal_key: Option<[u8; 32]>,
    origin: Option<String>,
    discovery: bool,
    warnings: Vec<String>,
    reach: address::Reach,
    pub(crate) known: caller::KnownApps,
    /// Requests of each app in a minute.
    pub(crate) requests: limits::Window,
    /// Refused keys from each network address in a minute.
    pub(crate) refusals: limits::Window,
    /// Requests to each incoming address in a minute.
    pub(crate) arrivals: limits::Window,
    /// What Resend signs its delivery news with.
    mail_secret: Option<String>,
}

impl fmt::Debug for Integrations {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Integrations")
            .field("seal_key_set", &self.seal_key.is_some())
            .finish_non_exhaustive()
    }
}

impl Integrations {
    pub(crate) fn from_env() -> Arc<Self> {
        Self::from_lookup(|name| std::env::var(name).ok())
    }

    pub(crate) fn disabled() -> Arc<Self> {
        Self::from_lookup(|_| None)
    }

    pub(crate) fn from_lookup(read: impl Fn(&str) -> Option<String>) -> Arc<Self> {
        let mut warnings = Vec::new();
        let seal_key = named_key_from_value(SEAL_KEY_ENV, read(SEAL_KEY_ENV).as_deref())
            .unwrap_or_else(|error| {
                warnings.push(format!("webhooks are off: {error}"));
                None
            });
        let origin = read(PUBLIC_URL_ENV).and_then(|url| crate::email::canonical_origin(&url).ok());
        let own_host = origin
            .as_deref()
            .and_then(|origin| url::Url::parse(origin).ok()?.host_str().map(str::to_string));
        let test_receiver = read(TEST_RECEIVER_ENV).and_then(|raw| address::test_receiver(&raw));
        if let Some(receiver) = &test_receiver {
            warnings.push(format!(
                "webhooks may also go to the test receiver {receiver}"
            ));
        }
        let mail_secret = read(MAIL_SECRET_ENV).filter(|secret| !secret.trim().is_empty());
        if mail_secret
            .as_deref()
            .is_some_and(|secret| signing::key_of(secret.trim()).is_none())
        {
            warnings.push(format!("{MAIL_SECRET_ENV} is not a signing secret"));
        }
        Arc::new(Self {
            seal_key,
            discovery: origin.is_some() && read(DISCOVERY_ENV).as_deref() == Some("on"),
            origin,
            warnings,
            reach: address::Reach {
                own_host,
                test_receiver,
            },
            known: caller::KnownApps::default(),
            requests: limits::Window::new(limits::REQUESTS_A_MINUTE),
            refusals: limits::Window::new(limits::REFUSALS_A_MINUTE),
            arrivals: limits::Window::new(limits::ARRIVALS_A_MINUTE),
            mail_secret,
        })
    }

    pub(crate) fn log(&self) {
        for warning in &self.warnings {
            tracing::warn!("{warning}");
        }
        if self.seal_key.is_none() {
            tracing::info!("webhooks are off: {SEAL_KEY_ENV} is not set");
        }
    }

    /// The public origin, or nothing: an address then starts at its path.
    pub(crate) fn origin(&self) -> &str {
        self.origin.as_deref().unwrap_or_default()
    }

    /// Whether a tool can find the sign-in by itself.
    pub(crate) fn discovery(&self) -> bool {
        self.discovery
    }

    pub(crate) fn mail_secret(&self) -> Option<&str> {
        self.mail_secret.as_deref().map(str::trim)
    }

    /// Where webhooks may be sent.
    pub(crate) fn reach(&self) -> &address::Reach {
        &self.reach
    }

    fn sealing_key(&self) -> Result<&[u8; 32], AppError> {
        self.seal_key.as_ref().ok_or_else(|| {
            AppError::new(
                axum::http::StatusCode::SERVICE_UNAVAILABLE,
                "integration_not_ready",
                "Webhooks are not set up on this Kawave yet. Contact Kawave.",
            )
        })
    }

    /// Whether webhooks can be used here at all.
    pub(crate) fn can_seal(&self) -> bool {
        self.seal_key.is_some()
    }

    /// Seal something that must be used again, bound to its shop and record.
    pub(crate) fn seal(
        &self,
        business_id: &str,
        record: &str,
        secret: &str,
    ) -> Result<String, AppError> {
        seal_secret(self.sealing_key()?, &bound_to(business_id, record), secret)
    }

    pub(crate) fn open(
        &self,
        business_id: &str,
        record: &str,
        sealed: &str,
    ) -> Result<String, AppError> {
        open_secret(self.sealing_key()?, &bound_to(business_id, record), sealed).inspect_err(|_| {
            tracing::error!("a webhook secret does not open; {SEAL_KEY_ENV} may have changed");
        })
    }
}

fn bound_to(business_id: &str, record: &str) -> String {
    format!("integration:{business_id}:{record}")
}

#[cfg(test)]
mod tests {
    use base64::Engine;

    use super::*;

    #[test]
    fn access_is_named_once_and_writing_includes_reading() {
        for scope in Scope::ALL {
            assert_eq!(Scope::parse(scope.as_str()), Some(scope));
            assert!(scope.opens(scope));
        }
        assert!(Scope::CustomersWrite.opens(Scope::CustomersRead));
        assert!(!Scope::CustomersRead.opens(Scope::CustomersWrite));
        assert!(!Scope::SalesRead.opens(Scope::PaymentsRead));
        let chosen = ["stock.read", "sales.read", "stock.read"].map(str::to_string);
        assert_eq!(
            checked_scopes(&chosen).unwrap(),
            ["sales.read", "stock.read"]
        );
        assert!(checked_scopes(&[]).is_err());
        assert!(checked_scopes(&["everything".to_string()]).is_err());
    }

    #[test]
    fn a_sealed_secret_belongs_to_one_shop_and_record() {
        let key = base64::engine::general_purpose::STANDARD.encode([9u8; 32]);
        let on = Integrations::from_lookup(|_| Some(key.clone()));
        let sealed = on.seal("shop-a", "endpoint-1", "whsec_x").unwrap();
        assert_eq!(on.open("shop-a", "endpoint-1", &sealed).unwrap(), "whsec_x");
        assert!(on.open("shop-b", "endpoint-1", &sealed).is_err());
        assert!(on.open("shop-a", "endpoint-2", &sealed).is_err());
        let off = Integrations::disabled();
        assert_eq!(
            off.seal("shop-a", "endpoint-1", "x").unwrap_err().code,
            "integration_not_ready"
        );
    }
}
