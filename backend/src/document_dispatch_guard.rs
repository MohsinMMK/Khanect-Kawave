//! Registered lease and current authority guard for S5's bounded dispatcher.
//! S5 must retain these source locks through the provider call (separate
//! durable delivery-marker transaction), not commit them before dispatch.
use crate::auth::capabilities::Capability;
use crate::auth::extract::Role;
use crate::document_delivery::contract::{DeliveryError, DeliveryResult};
use crate::document_delivery::repository::Claim;
use crate::document_delivery::service::{DispatchGuard, GuardDecision, PreparedMessage};
use sqlx::{Postgres, Transaction};
use std::{future::Future, pin::Pin};

pub struct CanonicalDispatchGuard {
    business_id: String,
    schema: String,
    quote: Option<crate::http::quote_approval::QuoteDispatchGuard>,
}
impl CanonicalDispatchGuard {
    pub fn from_registered_lease(
        lease: &crate::tenancy::RegisteredBusinessLease,
        key: Option<[u8; 32]>,
    ) -> Self {
        Self {
            business_id: lease.business_id().to_owned(),
            schema: lease.schema().to_owned(),
            quote: key.map(crate::http::quote_approval::QuoteDispatchGuard::new),
        }
    }
    async fn prepare_inner(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        claim: &Claim,
    ) -> DeliveryResult<GuardDecision> {
        if claim.business_id != self.business_id
            || claim.snapshot.business_id != self.business_id
            || claim.snapshot.document_id != claim.delivery.document_id
        {
            return Ok(GuardDecision::Suppress("business_scope_mismatch"));
        }
        let schema: String = sqlx::query_scalar("SELECT current_schema()")
            .fetch_one(&mut **tx)
            .await?;
        if schema != self.schema {
            return Ok(GuardDecision::Suppress("business_scope_mismatch"));
        }
        let legacy = self.business_id == crate::tenancy::LEGACY_BUSINESS_ID;
        // Same credential -> business order as member/password commands.
        if legacy {
            sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
                .bind(format!("user-auth:{}", claim.actor_id))
                .execute(&mut **tx)
                .await?;
        } else {
            crate::auth::credentials::acquire_credential_lock_tx(tx, &claim.actor_id)
                .await
                .map_err(|_| DeliveryError::Storage)?;
        }
        if legacy {
            // Legacy uses its separately registered public row, never the
            // managed businesses table or a fabricated suspension status.
            let registered: Option<String> = sqlx::query_scalar("SELECT schema_name FROM kawave_control.legacy_business WHERE business_id=$1 FOR SHARE")
                .bind(&self.business_id).fetch_optional(&mut **tx).await?;
            if registered.as_deref() != Some(self.schema.as_str()) || self.schema != "public" {
                return Ok(GuardDecision::Suppress("business_unavailable"));
            }
        } else {
            let registered: Option<(String,String)> = sqlx::query_as("SELECT status,schema_name FROM kawave_control.businesses WHERE business_id=$1 FOR UPDATE")
                .bind(&self.business_id).fetch_optional(&mut **tx).await?;
            if registered
                .as_ref()
                .is_none_or(|(status, schema)| status != "ready" || schema != &self.schema)
            {
                return Ok(GuardDecision::Suppress("business_unavailable"));
            }
        }
        let projected: Option<(String, bool)> =
            sqlx::query_as("SELECT role,is_active FROM users WHERE id=$1 FOR SHARE")
                .bind(&claim.actor_id)
                .fetch_optional(&mut **tx)
                .await?;
        let Some((role, true)) = projected else {
            return Ok(GuardDecision::Suppress("sender_authority_lost"));
        };
        let role = Role::parse(&role).map_err(|_| DeliveryError::Forbidden)?;
        if !legacy {
            let canonical: Option<String> = sqlx::query_scalar(concat!("SELECT m.canonical_role FROM kawave_control.memberships m JOIN kawave_control.identities i ON i.identity_id=m.identity_id WHERE m.business_id=$1 AND m.actor_user_id=$2 AND m.identity_id=$2 AND m.status='active' AND i.is_active AND ", crate::credential_ready_sql!("i.")))
                .bind(&self.business_id).bind(&claim.actor_id).fetch_optional(&mut **tx).await?;
            let Some(canonical) = canonical else {
                return Ok(GuardDecision::Suppress("sender_authority_lost"));
            };
            let canonical = crate::tenancy::CanonicalRole::parse(&canonical)
                .map_err(|_| DeliveryError::Forbidden)?;
            if canonical.domain_alias() != role.as_str() {
                return Ok(GuardDecision::Suppress("sender_authority_lost"));
            }
        }
        // Effective permission at send time: an owner who narrows the sender's
        // `delivery_request` (migration 0083) suppresses queued sends too.
        let override_rows: Vec<(String, bool)> = sqlx::query_as(
            "SELECT permission, allowed FROM staff_permission_overrides WHERE user_id=$1 ORDER BY permission",
        )
        .bind(&claim.actor_id)
        .fetch_all(&mut **tx)
        .await?;
        let (keys, allowed) = override_rows.into_iter().unzip();
        let overrides = crate::auth::capabilities::parse_overrides(keys, allowed);
        if !Capability::DeliveryRequest.effective(role, &overrides) {
            return Ok(GuardDecision::Suppress("sender_authority_lost"));
        }
        match claim.purpose.as_str() {
            "quote_approval" => {
                let Some(quote) = &self.quote else {
                    return Ok(GuardDecision::Suppress("quote_delivery_not_configured"));
                };
                return quote.prepare(tx, claim).await;
            }
            "document" | "reminder" => {}
            _ => return Ok(GuardDecision::Suppress("unsupported_delivery_purpose")),
        }
        if claim.grant_id.is_some()
            || claim.quote_revision.is_some()
            || claim.sealed_notification.is_some()
        {
            return Ok(GuardDecision::Suppress("document_binding_mismatch"));
        }
        // A reversal is its own posted document pointing back at the original;
        // `reversed_by_document_id` is never written, so it cannot tell.
        let document: Option<(String, String, bool)> = sqlx::query_as(
            "SELECT d.doc_type, d.status,
                    EXISTS (SELECT 1 FROM documents rev
                            WHERE rev.originating_document_id = d.id
                              AND rev.doc_type = 'reversal' AND rev.status = 'posted')
             FROM documents d WHERE d.id=$1 FOR SHARE OF d",
        )
        .bind(&claim.delivery.document_id)
        .fetch_optional(&mut **tx)
        .await?;
        let Some((kind, status, reversed)) = document else {
            return Ok(GuardDecision::Suppress("document_unavailable"));
        };
        if status != "posted"
            || reversed
            || !crate::document_delivery::snapshot_adapter::supported_document_type(&kind)
        {
            return Ok(GuardDecision::Suppress("document_no_longer_eligible"));
        }
        if role == Role::Cashier && !crate::http::business::cashier_may_view_doc(&kind) {
            return Ok(GuardDecision::Suppress("sender_authority_lost"));
        }
        let canonical = crate::domain::ledger::document_snapshot::load_render_document(
            tx,
            &claim.delivery.document_id,
        )
        .await
        .map_err(|_| DeliveryError::Storage)?;
        let snapshot = crate::document_delivery::snapshot_adapter::from_render_document(
            &self.business_id,
            &canonical,
        )?;
        // Compare the full display projection as well as canonical identity;
        // never accept request-supplied rendering or mutable master contacts.
        if snapshot != claim.snapshot
            || snapshot.snapshot_version != claim.delivery.snapshot_version
            || snapshot.snapshot_checksum != claim.delivery.snapshot_checksum
        {
            return Ok(GuardDecision::Suppress("document_snapshot_changed"));
        }
        if claim.purpose == "reminder" {
            if kind != "sale" {
                return Ok(GuardDecision::Suppress("document_no_longer_eligible"));
            }
            return crate::domain::invoice_reminders::prepare_reminder_dispatch(tx, claim).await;
        }
        Ok(GuardDecision::Send(PreparedMessage {
            subject: format!("{} {}", snapshot.document_label, snapshot.document_number),
            text: format!(
                "Please find the {} attached as a PDF. Amounts are in {}. This is a non-tax document.",
                snapshot.document_label, snapshot.currency
            ),
        }))
    }
}
impl DispatchGuard for CanonicalDispatchGuard {
    fn prepare<'a>(
        &'a self,
        tx: &'a mut Transaction<'_, Postgres>,
        claim: &'a Claim,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<GuardDecision>> + Send + 'a>> {
        Box::pin(async move { self.prepare_inner(tx, claim).await })
    }
}
