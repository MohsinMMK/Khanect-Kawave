//! Business-scoped advisory locks for constant (non-entity) keys.
//!
//! Advisory locks live in the database, not in a schema. Every business has
//! its own schema inside one database, so a bare constant key such as
//! `card_clearing` would make unrelated businesses wait on each other. The
//! two-key form `(hashtext(current_schema()), hashtext(key))` keeps each
//! business on its own lock while the lock order inside a business is
//! unchanged. Keys that already embed a unique entity id do not need this.

use sqlx::{Postgres, Transaction};

use crate::error::AppError;

/// Take a transaction-scoped advisory lock named `key` for the connection's
/// current business schema.
pub(crate) async fn lock_business_key(
    tx: &mut Transaction<'_, Postgres>,
    key: &str,
) -> Result<(), AppError> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext(current_schema()), hashtext($1))")
        .bind(key)
        .execute(&mut **tx)
        .await?;
    Ok(())
}
