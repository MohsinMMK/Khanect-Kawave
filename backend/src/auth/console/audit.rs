//! The Console audit trail (`kawave_control.console_audit`, append-only).
//! Every Console write and every command adds one row in the same
//! transaction as the change. `before`, `after` and `response` are safe
//! summaries: never a secret, hash, token or link.

use std::net::IpAddr;

use serde_json::Value;
use sqlx::{Postgres, Transaction};

use crate::auth::console::session::ConsoleSession;
use crate::error::AppError;

/// Who made a change.
#[derive(Debug, Clone, Copy)]
pub enum Actor<'a> {
    Operator(&'a str),
    Command,
    System,
}

impl Actor<'_> {
    fn kind(&self) -> &'static str {
        match self {
            Actor::Operator(_) => "operator",
            Actor::Command => "command",
            Actor::System => "system",
        }
    }

    fn id(&self) -> Option<&str> {
        match self {
            Actor::Operator(id) => Some(id),
            Actor::Command | Actor::System => None,
        }
    }
}

/// One audit row. Build with `Entry::new` and the setters, then `write_tx`.
#[derive(Debug, Clone)]
pub struct Entry<'a> {
    pub actor: Actor<'a>,
    pub action: &'static str,
    pub target_kind: Option<&'static str>,
    pub target_id: Option<&'a str>,
    pub business_id: Option<&'a str>,
    pub reason: Option<&'a str>,
    pub before: Option<Value>,
    pub after: Option<Value>,
    pub response: Option<Value>,
    pub session_id: Option<&'a str>,
    pub device: Option<&'a str>,
    pub ip: Option<IpAddr>,
    pub idempotency_key: Option<&'a str>,
    /// The request's fingerprint (`ConsoleSession::request_hash`), kept with
    /// a keyed change so a replay can be checked against it.
    pub request_hash: Option<&'a str>,
}

impl<'a> Entry<'a> {
    pub fn new(actor: Actor<'a>, action: &'static str) -> Self {
        Self {
            actor,
            action,
            target_kind: None,
            target_id: None,
            business_id: None,
            reason: None,
            before: None,
            after: None,
            response: None,
            session_id: None,
            device: None,
            ip: None,
            idempotency_key: None,
            request_hash: None,
        }
    }

    /// A change the signed-in operator made, with the session's request
    /// facts.
    pub fn by(session: &'a ConsoleSession, action: &'static str) -> Self {
        let mut entry = Self::new(Actor::Operator(&session.operator.operator_id), action);
        entry.session_id = Some(&session.session_id);
        entry.device = session.device.as_deref();
        entry.ip = session.ip;
        entry.request_hash = session.request_hash.as_deref();
        entry
    }

    pub fn target(mut self, kind: &'static str, id: &'a str) -> Self {
        self.target_kind = Some(kind);
        self.target_id = Some(id);
        self
    }

    pub fn business(mut self, business_id: &'a str) -> Self {
        self.business_id = Some(business_id);
        self
    }

    pub fn reason(mut self, reason: &'a str) -> Self {
        self.reason = Some(reason);
        self
    }

    pub fn before(mut self, value: Value) -> Self {
        self.before = Some(value);
        self
    }

    pub fn after(mut self, value: Value) -> Self {
        self.after = Some(value);
        self
    }

    pub fn response(mut self, value: Value) -> Self {
        self.response = Some(value);
        self
    }

    pub fn idempotency_key(mut self, key: &'a str) -> Self {
        self.idempotency_key = Some(key);
        self
    }

    pub fn request(mut self, device: Option<&'a str>, ip: Option<IpAddr>) -> Self {
        self.device = device;
        self.ip = ip;
        self
    }

    pub async fn write_tx(&self, tx: &mut Transaction<'_, Postgres>) -> Result<(), AppError> {
        // A device name past the column limit is cut, never refused: the
        // audit row must not fail the change it records.
        let device = self
            .device
            .map(|name| name.chars().take(512).collect::<String>())
            .filter(|name| !name.is_empty());
        // A keyed change keeps its request fingerprint beside the answer it
        // replays (`REQUEST_HASH_FIELD`); `replay_tx` strips it again.
        let response = match (&self.response, self.idempotency_key, self.request_hash) {
            (Some(Value::Object(fields)), Some(_), Some(hash)) => {
                let mut fields = fields.clone();
                fields.insert(REQUEST_HASH_FIELD.into(), Value::String(hash.into()));
                Some(Value::Object(fields))
            }
            (response, _, _) => response.clone(),
        };
        sqlx::query(
            "INSERT INTO kawave_control.console_audit
                 (audit_id, actor_kind, actor_id, action, target_kind, target_id, business_id,
                  reason, before, after, response, session_id, device_name, client_ip,
                  idempotency_key)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::text::inet,
                     $15)",
        )
        .bind(crate::ids::new_id())
        .bind(self.actor.kind())
        .bind(self.actor.id())
        .bind(self.action)
        .bind(self.target_kind)
        .bind(self.target_id)
        .bind(self.business_id)
        .bind(self.reason)
        .bind(&self.before)
        .bind(&self.after)
        .bind(&response)
        .bind(self.session_id)
        .bind(device)
        .bind(self.ip.map(|ip| ip.to_string()))
        .bind(self.idempotency_key)
        .execute(&mut **tx)
        .await?;
        Ok(())
    }
}

/// A table action's reason and idempotency key, checked before any work.
#[derive(Debug, Clone)]
pub struct TableAction {
    pub reason: String,
    pub idempotency_key: String,
}

impl TableAction {
    pub fn parse(reason: &str, idempotency_key: &str) -> Result<Self, AppError> {
        let reason = reason.trim();
        let reason_chars = reason.chars().count();
        if reason_chars == 0 {
            return Err(AppError::validation("Say why."));
        }
        if reason_chars > 500 || reason.chars().any(|c| c.is_control() && c != '\n') {
            return Err(AppError::validation(
                "Keep the reason to one short paragraph.",
            ));
        }
        Ok(Self {
            reason: reason.to_string(),
            idempotency_key: parse_idempotency_key(idempotency_key)?,
        })
    }
}

/// An idempotency key alone, for a change that needs no reason.
pub fn parse_idempotency_key(raw: &str) -> Result<String, AppError> {
    let key_chars = raw.chars().count();
    if !(8..=128).contains(&key_chars)
        || !raw
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':'))
    {
        return Err(AppError::validation("The request key is not valid."));
    }
    Ok(raw.to_string())
}

/// Key under which a keyed change's stored `response` keeps the request
/// fingerprint. Only `replay_tx` reads `response`, and it removes this key.
const REQUEST_HASH_FIELD: &str = "_request_hash";

/// The stored outcome of an earlier change with this operator's key, if
/// any. Read inside the change's transaction, after the operator lock, so a
/// replay racing the first request waits for it and then sees its row.
/// A key reused for a different action is a conflict.
pub async fn replay_tx(
    tx: &mut Transaction<'_, Postgres>,
    operator_id: &str,
    request_hash: Option<&str>,
    idempotency_key: &str,
    action: &str,
    target_id: &str,
) -> Result<Option<Value>, AppError> {
    let row: Option<(String, Option<String>, Option<Value>)> = sqlx::query_as(
        "SELECT action, target_id, response FROM kawave_control.console_audit
         WHERE actor_id = $1 AND idempotency_key = $2",
    )
    .bind(operator_id)
    .bind(idempotency_key)
    .fetch_optional(&mut **tx)
    .await?;
    match row {
        None => Ok(None),
        Some((stored_action, stored_target, response))
            if stored_action == action && stored_target.as_deref() == Some(target_id) =>
        {
            let mut response = response.unwrap_or(Value::Null);
            let stored_hash = match &mut response {
                Value::Object(fields) => fields.remove(REQUEST_HASH_FIELD),
                _ => None,
            };
            // Rows written before fingerprints, and writes without a JSON
            // body, keep the action-and-target check alone.
            if let (Some(Value::String(stored)), Some(given)) = (&stored_hash, request_hash)
                && stored != given
            {
                return Err(AppError::idempotency_mismatch());
            }
            Ok(Some(response))
        }
        Some(_) => Err(AppError::conflict(
            "This request key was already used for something else.",
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn table_actions_need_a_reason_and_a_sound_key() {
        let ok = TableAction::parse("  Checked the shop's papers ", "key-1234").expect("valid");
        assert_eq!(ok.reason, "Checked the shop's papers");
        assert!(TableAction::parse("   ", "key-1234").is_err());
        assert!(TableAction::parse(&"x".repeat(501), "key-1234").is_err());
        assert!(TableAction::parse(&"x".repeat(500), "key-1234").is_ok());
        assert!(TableAction::parse("ok", "short").is_err());
        assert!(TableAction::parse("ok", &"k".repeat(129)).is_err());
        assert!(TableAction::parse("ok", "has space 1").is_err());
        assert!(TableAction::parse("bell\u{7}", "key-1234").is_err());
    }
}
