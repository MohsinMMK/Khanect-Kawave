//! A request assertion binds UI state to server-authenticated business/session.
//! It never grants authority and never selects a pool, schema or business.
use crate::auth::extract::{AuthUser, Role};
use crate::error::AppError;
use crate::tenancy::{ManagedSessionMeta, TenantSelection};
use serde::Serialize;
use sha2::{Digest, Sha256};

pub const CONTEXT_HEADER: &str = "x-kawave-business-context";
#[derive(Debug, Clone, Serialize)]
pub struct BusinessContext {
    pub business_id: String,
    pub identity_id: Option<String>,
    pub credential_version: Option<i32>,
    pub membership_version: Option<i32>,
    pub context_key: String,
}
impl BusinessContext {
    pub fn legacy(actor: &str, session_id: &str, role: Role) -> Self {
        let business = crate::tenancy::LEGACY_BUSINESS_ID;
        let context_key = digest(serde_json::json!([
            "kawave-context-v1",
            "legacy",
            business,
            actor,
            session_id,
            role.as_str()
        ]));
        Self {
            business_id: business.into(),
            identity_id: None,
            credential_version: None,
            membership_version: None,
            context_key,
        }
    }
    pub fn managed(meta: &ManagedSessionMeta) -> Self {
        let context_key = digest(serde_json::json!([
            "kawave-context-v1",
            "managed",
            meta.business_id,
            meta.identity_id,
            meta.actor_user_id,
            meta.session_id,
            meta.canonical_role.as_str(),
            meta.credential_version,
            meta.membership_version
        ]));
        Self {
            business_id: meta.business_id.clone(),
            identity_id: Some(meta.identity_id.clone()),
            credential_version: Some(meta.credential_version),
            membership_version: Some(meta.membership_version),
            context_key,
        }
    }
    pub fn from_user(user: &AuthUser) -> Result<Self, AppError> {
        match &user.tenant {
            TenantSelection::Legacy if user.identity_id.is_none() && user.business_id.is_none() => {
                Ok(Self::legacy(&user.id, &user.session_id, user.role))
            }
            TenantSelection::Managed(context) => {
                let meta = context
                    .session
                    .as_ref()
                    .ok_or_else(AppError::unauthenticated)?;
                if user.identity_id.as_deref() != Some(meta.identity_id.as_str())
                    || user.business_id.as_deref() != Some(meta.business_id.as_str())
                    || user.id != meta.actor_user_id
                    || user.session_id != meta.session_id
                    || user.role.as_str() != meta.canonical_role.domain_alias()
                {
                    return Err(AppError::unauthenticated());
                }
                Ok(Self::managed(meta))
            }
            _ => Err(AppError::unauthenticated()),
        }
    }
    pub fn require_expected(&self, headers: &axum::http::HeaderMap) -> Result<(), AppError> {
        // Absence preserves the established API; S6 always supplies this in
        // its authenticated wrapper. Duplicate/malformed assertions fail closed.
        let mut values = headers.get_all(CONTEXT_HEADER).iter();
        let Some(value) = values.next() else {
            return Ok(());
        };
        if values.next().is_some()
            || value.to_str().ok().is_none_or(|expected| {
                !crate::auth::session::tokens_match(expected, &self.context_key)
            })
        {
            return Err(AppError::new(
                axum::http::StatusCode::CONFLICT,
                "business_context_changed",
                "Your shop changed. Reload the page and try again.",
            ));
        }
        Ok(())
    }
}
fn digest(value: serde_json::Value) -> String {
    // Canonical scalar array, serialization is infallible. No credentials,
    // capability bearer, schema or provider identifiers are exposed.
    hex::encode(Sha256::digest(value.to_string().as_bytes()))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn context_assertions_are_exact_optional_and_reject_duplicates() {
        let a = BusinessContext::legacy("actor", "session-one", Role::Owner);
        assert_ne!(
            a.context_key,
            BusinessContext::legacy("actor", "session-two", Role::Owner).context_key
        );
        assert_ne!(
            a.context_key,
            BusinessContext::legacy("actor", "session-one", Role::Cashier).context_key
        );
        let mut headers = axum::http::HeaderMap::new();
        assert!(a.require_expected(&headers).is_ok());
        headers.insert(CONTEXT_HEADER, a.context_key.parse().unwrap());
        assert!(a.require_expected(&headers).is_ok());
        headers.append(CONTEXT_HEADER, a.context_key.parse().unwrap());
        assert_eq!(
            a.require_expected(&headers).unwrap_err().code,
            "business_context_changed"
        );
        headers.clear();
        headers.insert(CONTEXT_HEADER, "schema_business_other".parse().unwrap());
        assert_eq!(
            a.require_expected(&headers).unwrap_err().status,
            axum::http::StatusCode::CONFLICT
        );
    }
    #[test]
    fn managed_context_changes_for_all_authority_and_session_boundaries() {
        let meta = ManagedSessionMeta {
            session_id: "session".into(),
            identity_id: "identity".into(),
            business_id: "business".into(),
            actor_user_id: "identity".into(),
            canonical_role: crate::tenancy::CanonicalRole::Admin,
            credential_version: 1,
            membership_version: 1,
        };
        let baseline = BusinessContext::managed(&meta);
        assert_eq!(baseline.context_key.len(), 64);
        for field in 0..7 {
            let mut changed = meta.clone();
            match field {
                0 => changed.business_id = "other".into(),
                1 => changed.identity_id = "other".into(),
                2 => changed.actor_user_id = "other".into(),
                3 => changed.session_id = "other".into(),
                4 => changed.canonical_role = crate::tenancy::CanonicalRole::Cashier,
                5 => changed.credential_version += 1,
                _ => changed.membership_version += 1,
            };
            assert_ne!(
                baseline.context_key,
                BusinessContext::managed(&changed).context_key
            );
        }
        let json = serde_json::to_string(&baseline).unwrap();
        assert!(!json.contains("session"));
        assert!(!json.contains("schema"));
    }
}
