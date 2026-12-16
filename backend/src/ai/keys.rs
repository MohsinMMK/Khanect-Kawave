//! A shop's own AI key: sealed with AES-256-GCM and bound to the shop and
//! the provider, so a copied row opens nowhere else. Nothing here returns a
//! key to a route; only `open` gives it back, to ask the provider.

use chrono::{DateTime, Utc};
use sqlx::PgConnection;

use super::{AiConfig, Payer, Provider, SecretKey, StopCode, ledger};
use crate::auth::console::factor::{open_secret, seal_secret};
use crate::error::AppError;

#[derive(sqlx::FromRow)]
pub(crate) struct SavedKey {
    pub(crate) key_id: String,
    pub(crate) provider: String,
    sealed_key: String,
    pub(crate) last_four: String,
    pub(crate) added_by: String,
    pub(crate) added_at: DateTime<Utc>,
    pub(crate) checked_at: DateTime<Utc>,
    pub(crate) status: String,
}

fn bound_to(business_id: &str, provider: Provider) -> String {
    format!("business:{business_id}:ai:{}", provider.as_str())
}

/// The sealed form, or `None` when this server keeps no own keys for the
/// provider.
pub(crate) fn seal(
    config: &AiConfig,
    business_id: &str,
    provider: Provider,
    key: &SecretKey,
) -> Result<Option<String>, AppError> {
    config
        .own_key_seal(provider)
        .map(|seal| seal_secret(seal, &bound_to(business_id, provider), key.expose()))
        .transpose()
}

pub(crate) async fn saved(
    conn: &mut PgConnection,
    business_id: &str,
) -> Result<Option<SavedKey>, AppError> {
    Ok(sqlx::query_as(
        "SELECT key_id, provider, sealed_key, last_four, added_by, added_at, checked_at, status
         FROM kawave_control.ai_keys WHERE business_id = $1",
    )
    .bind(business_id)
    .fetch_optional(conn)
    .await?)
}

/// The key itself, or `None` when it does not open on this server.
pub(crate) fn open(
    config: &AiConfig,
    business_id: &str,
    saved: &SavedKey,
) -> Option<(Provider, SecretKey)> {
    let provider = Provider::parse(&saved.provider)?;
    let seal = config.own_key_seal(provider)?;
    let plain = open_secret(seal, &bound_to(business_id, provider), &saved.sealed_key);
    let Some(key) = plain.ok().as_deref().and_then(SecretKey::parse) else {
        tracing::error!("a shop's AI key does not open; KHANECT_AI_SEAL_KEY may have changed");
        return None;
    };
    Some((provider, key))
}

/// Save a key that was just tried, in place of any earlier one. The caller
/// holds the shop's settings row.
pub(crate) async fn store(
    conn: &mut PgConnection,
    business_id: &str,
    provider: Provider,
    sealed: &str,
    last_four: &str,
    added_by: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO kawave_control.ai_keys
             (business_id, key_id, provider, sealed_key, last_four, added_by, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'ok')
         ON CONFLICT (business_id) DO UPDATE SET
             key_id = EXCLUDED.key_id, provider = EXCLUDED.provider,
             sealed_key = EXCLUDED.sealed_key, last_four = EXCLUDED.last_four,
             added_by = EXCLUDED.added_by, added_at = clock_timestamp(),
             checked_at = clock_timestamp(), status = 'ok', failing_since = NULL",
    )
    .bind(business_id)
    .bind(crate::ids::new_id())
    .bind(provider.as_str())
    .bind(sealed)
    .bind(last_four)
    .bind(added_by)
    .execute(conn)
    .await?;
    Ok(())
}

/// What a stop says about the saved key; `None` when it says nothing.
pub(crate) fn status_of(stop: StopCode) -> Option<&'static str> {
    match stop {
        StopCode::KeyRefused => Some("refused"),
        StopCode::KeyNoCredit => Some("no_credit"),
        _ => None,
    }
}

/// Note what the provider said about this key. A key replaced meanwhile has
/// another id and is left alone.
pub(crate) async fn mark(
    conn: &mut PgConnection,
    key_id: &str,
    status: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE kawave_control.ai_keys
         SET status = $2, checked_at = clock_timestamp(),
             failing_since = CASE WHEN $2 = 'ok' THEN NULL
                                  ELSE COALESCE(failing_since, clock_timestamp()) END
         WHERE key_id = $1",
    )
    .bind(key_id)
    .bind(status)
    .execute(conn)
    .await?;
    Ok(())
}

/// Delete the shop's key and turn `own_key` off with it. `false` when there
/// was none. The caller holds the shop's settings row.
pub(crate) async fn remove(
    conn: &mut PgConnection,
    business_id: &str,
    by: Option<&str>,
) -> Result<bool, AppError> {
    let removed = sqlx::query("DELETE FROM kawave_control.ai_keys WHERE business_id = $1")
        .bind(business_id)
        .execute(&mut *conn)
        .await?
        .rows_affected()
        == 1;
    sqlx::query(
        "UPDATE kawave_control.ai_settings
         SET payer = 'off', version = version + 1, updated_by = $2,
             updated_at = clock_timestamp()
         WHERE business_id = $1 AND payer = $3",
    )
    .bind(business_id)
    .bind(by)
    .bind(Payer::OwnKey.as_str())
    .execute(conn)
    .await?;
    Ok(removed)
}

/// A closed shop keeps no key and waits for no payment.
pub(crate) async fn forget_closed_shop(
    conn: &mut PgConnection,
    business_id: &str,
) -> Result<(), AppError> {
    ledger::lock_settings(conn, business_id).await?;
    super::plans::cancel_open_request(conn, business_id).await?;
    remove(conn, business_id, None).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(provider: &str, sealed: String) -> SavedKey {
        SavedKey {
            key_id: "key".into(),
            provider: provider.into(),
            sealed_key: sealed,
            last_four: "0000".into(),
            added_by: "owner".into(),
            added_at: Utc::now(),
            checked_at: Utc::now(),
            status: "ok".into(),
        }
    }

    #[test]
    fn a_sealed_key_opens_only_for_its_shop_and_provider() {
        let config = AiConfig::for_tests("http://127.0.0.1:1", None, true);
        let key = SecretKey::parse("test-key-not-real-0000").unwrap();
        let sealed = seal(&config, "shop-a", Provider::OpenAi, &key)
            .unwrap()
            .unwrap();
        assert!(!sealed.contains("test-key"));
        let (provider, opened) = open(&config, "shop-a", &row("openai", sealed.clone())).unwrap();
        assert_eq!(provider, Provider::OpenAi);
        assert_eq!(opened.expose(), key.expose());
        assert!(open(&config, "shop-b", &row("openai", sealed.clone())).is_none());
        assert!(open(&config, "shop-a", &row("deepseek", sealed.clone())).is_none());

        let no_seal = AiConfig::for_tests("http://127.0.0.1:1", None, false);
        assert!(open(&no_seal, "shop-a", &row("openai", sealed)).is_none());
        assert!(
            seal(&no_seal, "shop-a", Provider::OpenAi, &key)
                .unwrap()
                .is_none()
        );
    }
}
