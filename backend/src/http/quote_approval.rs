//! S1 mounts these routes after its tenant/capability and S5 delivery commits.
//! The public router wraps *all* responses in no-store/no-referrer headers.
use axum::extract::{DefaultBodyLimit, Path, State};
use axum::http::{HeaderMap, header};
use axum::middleware::{self, Next};
use axum::response::Response;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::AuthUser;
use crate::domain::sales_work::quote_approval::{self as quotes, *};
use crate::error::AppError;
use crate::tenancy::resolve_registered_business;

pub fn staff_routes() -> Router<AppState> {
    Router::new()
        .route("/api/sales-work/{id}/quote-revision", get(current))
        .route("/api/sales-work/{id}/quote-revisions", post(issue))
        .route(
            "/api/sales-work/{id}/quote-revisions/{revision}/send",
            post(send),
        )
        .route(
            "/api/sales-work/{id}/quote-revisions/{revision}/accept",
            post(staff_approve),
        )
        .route(
            "/api/sales-work/{id}/quote-revisions/{revision}/revise",
            post(revise),
        )
        .route(
            "/api/sales-work/{id}/quote-grants/{grant}/revoke",
            post(revoke),
        )
}

const PUBLIC_QUOTE_COMMAND_MAX_BYTES: usize = 16 * 1024;

pub fn public_routes() -> Router<AppState> {
    Router::new()
        .route(
            "/api/public/businesses/{business}/quotes/{id}",
            get(customer_view),
        )
        .route(
            "/api/public/businesses/{business}/quotes/{id}/approve",
            post(customer_approve),
        )
        .layer(DefaultBodyLimit::max(PUBLIC_QUOTE_COMMAND_MAX_BYTES))
        .layer(middleware::from_fn(private_quote_headers))
}

async fn private_quote_headers(request: axum::extract::Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        "private, no-store".parse().expect("static header"),
    );
    response.headers_mut().insert(
        "referrer-policy",
        "no-referrer".parse().expect("static header"),
    );
    response.headers_mut().insert(
        "x-content-type-options",
        "nosniff".parse().expect("static header"),
    );
    response
}

fn bearer(headers: &HeaderMap) -> Result<&str, AppError> {
    if headers.get_all(header::AUTHORIZATION).iter().count() != 1 {
        return Err(quotes::link_unavailable());
    }
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .ok_or_else(quotes::link_unavailable)?;
    quotes::quote_token_hash(token)?;
    Ok(token)
}

fn public_resolution_error(error: AppError) -> AppError {
    if error.status == axum::http::StatusCode::SERVICE_UNAVAILABLE {
        error
    } else {
        quotes::link_unavailable()
    }
}

fn business_id(user: &AuthUser) -> &str {
    user.business_id.as_deref().unwrap_or("legacy-public")
}
fn revision_path(revision: &str, requested: &str) -> Result<(), AppError> {
    if revision != requested {
        return Err(AppError::validation("revision path and command must match"));
    }
    Ok(())
}

pub async fn current(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<QuoteRevisionView>, AppError> {
    user.require_capability(Capability::SalesDocumentRead)?;
    let pool = user.tenant_pool(&state)?;
    let scope = QuoteBusinessScope {
        business_id: business_id(&user),
        pool: &pool,
    };
    Ok(Json(quotes::get_current_quote_revision(&scope, &id).await?))
}

pub async fn issue(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<QuoteIssueRequest>,
) -> Result<Json<QuoteRevisionView>, AppError> {
    user.require_capability(Capability::SalesDocumentIssue)?;
    let pool = user.tenant_pool(&state)?;
    let scope = QuoteBusinessScope {
        business_id: business_id(&user),
        pool: &pool,
    };
    Ok(Json(
        quotes::issue_quote_revision(&scope, &user.id, &id, request).await?,
    ))
}

pub async fn staff_approve(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, revision)): Path<(String, String)>,
    Json(request): Json<StaffQuoteApprove>,
) -> Result<Json<QuoteApprovalReceipt>, AppError> {
    user.require_capability(Capability::SalesDocumentIssue)?;
    revision_path(&revision, &request.revision_id)?;
    let pool = user.tenant_pool(&state)?;
    let scope = QuoteBusinessScope {
        business_id: business_id(&user),
        pool: &pool,
    };
    Ok(Json(
        quotes::approve_staff_quote(&scope, &user.id, &id, request).await?,
    ))
}

pub async fn revise(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, revision)): Path<(String, String)>,
    Json(request): Json<QuoteRevisionMutation>,
) -> Result<Json<QuoteRevisionMutationResult>, AppError> {
    user.require_capability(Capability::SalesDocumentIssue)?;
    revision_path(&revision, &request.revision_id)?;
    let pool = user.tenant_pool(&state)?;
    let scope = QuoteBusinessScope {
        business_id: business_id(&user),
        pool: &pool,
    };
    Ok(Json(
        quotes::revise_quote(&scope, &user.id, &id, request).await?,
    ))
}

pub async fn revoke(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, grant)): Path<(String, String)>,
    Json(request): Json<QuoteRevisionMutation>,
) -> Result<Json<QuoteRevisionMutationResult>, AppError> {
    user.require_capability(Capability::SalesDocumentIssue)?;
    let pool = user.tenant_pool(&state)?;
    let scope = QuoteBusinessScope {
        business_id: business_id(&user),
        pool: &pool,
    };
    Ok(Json(
        quotes::revoke_quote_grant(&scope, &user.id, &id, &grant, request).await?,
    ))
}

pub async fn customer_view(
    State(state): State<AppState>,
    Path((business, id)): Path<(String, String)>,
    headers: HeaderMap,
) -> Result<Json<CustomerQuoteView>, AppError> {
    let token = bearer(&headers)?;
    let lease = resolve_registered_business(&state, &business)
        .await
        .map_err(public_resolution_error)?;
    let scope = QuoteBusinessScope {
        business_id: lease.business_id(),
        pool: lease.pool(),
    };
    Ok(Json(quotes::view_customer_quote(&scope, &id, token).await?))
}

pub async fn customer_approve(
    State(state): State<AppState>,
    Path((business, id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(request): Json<CustomerQuoteApprove>,
) -> Result<Json<QuoteApprovalReceipt>, AppError> {
    let token = bearer(&headers)?;
    let lease = resolve_registered_business(&state, &business)
        .await
        .map_err(public_resolution_error)?;
    let scope = QuoteBusinessScope {
        business_id: lease.business_id(),
        pool: lease.pool(),
    };
    let agent = headers
        .get(header::USER_AGENT)
        .and_then(|value| value.to_str().ok());
    Ok(Json(
        quotes::approve_customer_quote(&scope, &id, token, request, agent).await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct QuoteSendRequest {
    pub idempotency_key: String,
    pub expected_version: i32,
    pub snapshot_hash: String,
    pub recipient_email: String,
    pub recipient_name: Option<String>,
    pub expires_at: DateTime<Utc>,
    pub selection: crate::document_delivery::contract::ArtifactSelection,
}

#[derive(Serialize, Deserialize)]
pub struct QuoteSendResult {
    pub quote_id: String,
    pub revision_id: String,
    pub grant_id: String,
    pub delivery_id: String,
    pub delivery_status: String,
    pub version: i32,
}

/// Queues only; S5's required PDF gate and registered worker decide dispatch.
/// No SMTP/provider call happens in a quote request.
pub async fn send(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, revision)): Path<(String, String)>,
    Json(request): Json<QuoteSendRequest>,
) -> Result<Json<QuoteSendResult>, AppError> {
    use crate::document_delivery::contract::{
        DeliveryRequest, RecipientSnapshot, SealedNotification,
    };
    use crate::document_delivery::repository::{DeliveryAccess, enqueue};
    user.require_capability(Capability::DeliveryRequest)?;
    user.require_capability(Capability::SalesDocumentIssue)?;
    let pool = user.tenant_pool(&state)?;
    let scope = QuoteBusinessScope {
        business_id: business_id(&user),
        pool: &pool,
    };
    let command_hash = crate::domain::ledger::hash_payload(
        &serde_json::json!({"operation":"send_quote","business_id":scope.business_id,"actor_id":user.id,"quote_id":id,"revision_id":revision,"expected_version":request.expected_version,"snapshot_hash":request.snapshot_hash,"recipient_email":normalize_recipient(&request.recipient_email)?,"recipient_name":request.recipient_name,"expires_at":request.expires_at,"selection":request.selection}),
    );
    let mut tx = pool.begin().await?;
    quotes::lock_staff_send_tx(&mut tx, &scope, &user.id, &request.idempotency_key).await?;
    if let Some(result) = quotes::replay_staff_send_tx::<QuoteSendResult>(
        &mut tx,
        &user.id,
        &request.idempotency_key,
        &command_hash,
    )
    .await?
    {
        tx.commit().await?;
        return Ok(Json(result));
    }
    // Current staff authority gates replay; a later mail-disable switch cannot
    // invalidate the receipt of an already committed queued request.
    let config = crate::email::EmailConfig::from_env().map_err(|_| AppError::unavailable())?;
    config.validate().map_err(|_| AppError::unavailable())?;
    if !config.can_send() {
        return Err(AppError::unavailable());
    }
    let key = config.require_key().map_err(|_| AppError::unavailable())?;
    let frozen = quotes::get_current_quote_revision_tx(&mut tx, &scope, &id).await?;
    if frozen.revision_id != revision
        || frozen.snapshot_hash != request.snapshot_hash
        || frozen.version != request.expected_version
    {
        return Err(AppError::conflict("quotation changed; reload and retry"));
    }
    let grant = prepare_quote_grant_tx(
        &mut tx,
        &scope,
        &user.id,
        &id,
        &QuoteGrantRequest {
            expected_version: request.expected_version,
            revision_id: revision.clone(),
            snapshot_hash: request.snapshot_hash.clone(),
            recipient_email: request.recipient_email.clone(),
            scope: QuoteGrantScope::Approve,
            expires_at: request.expires_at,
        },
    )
    .await?;
    let delivery_id = crate::ids::new_id();
    let binding = crate::email::QuoteNotificationBinding {
        business_id: scope.business_id.into(),
        document_id: id.clone(),
        revision: frozen.revision_number,
        snapshot_sha256: frozen.snapshot_hash.clone(),
        grant_id: grant.grant_id.clone(),
        delivery_id: delivery_id.clone(),
        recipient_email: grant.recipient_email.clone(),
        expires_unix: grant.expires_at.timestamp(),
    };
    // Trusted startup URL, server business/resource IDs and fragment-only secret.
    let link = format!(
        "{}/quotes/{}/{}#token={}",
        config.public_app_url.trim_end_matches('/'),
        scope.business_id,
        id,
        grant.secret.delivery_secret()
    );
    let content = crate::email::QuoteNotificationContent {
        subject: format!(
            "Quotation {} ready for review",
            frozen.snapshot.quote_number
        ),
        text: format!(
            "Review your quotation and displayed terms: {link}\nApproval does not reserve stock."
        ),
    };
    let envelope = crate::email::seal_quote_notification(&key, &binding, &content)
        .map_err(|_| AppError::internal())?;
    let render = render_quote_snapshot(scope.business_id, &frozen)?;
    let delivery = enqueue(
        &mut tx,
        &DeliveryAccess {
            business_id: scope.business_id.into(),
            actor_id: user.id.clone(),
        },
        &render,
        &DeliveryRequest {
            expected_snapshot_version: frozen.revision_number,
            selection: request.selection,
            recipient: RecipientSnapshot {
                email: grant.recipient_email,
                display_name: request.recipient_name,
            },
            idempotency_key: request.idempotency_key.clone(),
        },
        Some(&SealedNotification {
            delivery_id,
            envelope,
            grant_id: grant.grant_id.clone(),
            revision: frozen.revision_number,
        }),
    )
    .await
    .map_err(delivery_error)?;
    let result = QuoteSendResult {
        quote_id: id.clone(),
        revision_id: revision,
        grant_id: grant.grant_id,
        delivery_id: delivery.id,
        delivery_status: "queued".into(),
        version: frozen.version,
    };
    quotes::record_staff_send_tx(
        &mut tx,
        &user.id,
        &request.idempotency_key,
        &command_hash,
        &id,
        &result,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(result))
}

fn delivery_error(error: crate::document_delivery::contract::DeliveryError) -> AppError {
    use crate::document_delivery::contract::DeliveryError;
    match error {
        DeliveryError::Validation(message) => AppError::validation(message),
        DeliveryError::IdempotencyMismatch => AppError::idempotency_mismatch(),
        DeliveryError::Forbidden => AppError::forbidden(),
        DeliveryError::NotFound => AppError::not_found("quotation delivery not found"),
        DeliveryError::VersionConflict | DeliveryError::StaleLease => {
            AppError::conflict("quotation delivery changed; reload and retry")
        }
        _ => AppError::unavailable(),
    }
}

fn render_quote_snapshot(
    business_id: &str,
    revision: &QuoteRevisionView,
) -> Result<crate::document_delivery::contract::RenderSnapshot, AppError> {
    use crate::document_delivery::contract::{DisplayFact, RenderLine, RenderSnapshot};
    use crate::domain::ledger::document_snapshot::{DocumentIdentity, render_document_sha256};
    let document = &revision.render_document;
    if document.contract_version != 1
        || document.document_type != "quotation"
        || document.currency != "QAR"
        || document.tax_applied
        || document.document_id != revision.quote_id
        || document.snapshot_version != revision.revision_number
        || render_document_sha256(document)? != revision.render_document_sha256
    {
        return Err(AppError::internal());
    }
    let identity = |party: &DocumentIdentity| {
        [
            party.address.clone(),
            party.phone.clone(),
            party.email.clone(),
        ]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
    };
    let snapshot = &revision.snapshot;
    let mut terms = Vec::new();
    if let Some(days) = document.terms.payment_terms_days {
        terms.push(DisplayFact {
            label: "Payment terms (days)".into(),
            value: days.to_string(),
        });
    }
    if let Some(text) = &snapshot.terms {
        terms.push(DisplayFact {
            label: "Terms".into(),
            value: text.clone(),
        });
    }
    terms.push(DisplayFact {
        label: "Valid until".into(),
        value: revision.expires_at.clone(),
    });
    let render = RenderSnapshot {
        business_id: business_id.into(),
        document_id: document.document_id.clone(),
        snapshot_version: document.snapshot_version,
        // Quote identity covers the shared DTO's immutable public facts plus
        // exact offered text/reference and revision/business binding. The S2
        // DTO's own official digest is separately exposed in the quote envelope.
        snapshot_checksum: revision.snapshot_hash.clone(),
        identity_provenance: "recorded_at_issue".into(),
        document_number: document.document_number.clone(),
        document_label: "Quotation".into(),
        counterparty_label: "Customer".into(),
        document_state: "issued".into(),
        issued_on: document.issued_at.clone().ok_or_else(AppError::internal)?,
        currency: document.currency.clone(),
        business_name: document
            .issuer
            .name
            .clone()
            .ok_or_else(AppError::internal)?,
        business_identity: identity(&document.issuer),
        customer_name: document
            .customer
            .as_ref()
            .and_then(|customer| customer.name.clone()),
        customer_identity: document.customer.as_ref().map(identity).unwrap_or_default(),
        references: snapshot
            .customer_reference
            .as_ref()
            .map(|reference| {
                vec![DisplayFact {
                    label: "Customer reference".into(),
                    value: reference.clone(),
                }]
            })
            .unwrap_or_default(),
        terms,
        lines: document
            .lines
            .iter()
            .map(|line| {
                let identity = &line.identity;
                let mut facts = [
                    identity.brand.clone(),
                    identity.variant_name.clone(),
                    identity.sku.clone(),
                    identity.pack_name.clone(),
                    identity.pack_symbol.clone(),
                ]
                .into_iter()
                .flatten()
                .collect::<Vec<_>>();
                facts.extend(identity.imeis.iter().map(|imei| format!("IMEI {imei}")));
                if let Some(serial) = &identity.serial {
                    facts.push(format!("Serial {serial}"));
                }
                Ok(RenderLine {
                    description: identity
                        .product_name
                        .clone()
                        .or_else(|| identity.service_name.clone())
                        .ok_or_else(AppError::internal)?,
                    identity: facts,
                    quantity: identity
                        .transaction_quantity
                        .clone()
                        .unwrap_or_else(|| line.quantity.clone()),
                    unit_price: identity
                        .transaction_unit_price
                        .clone()
                        .unwrap_or_else(|| line.unit_price.clone()),
                    amount: line.net_amount.clone().ok_or_else(AppError::internal)?,
                })
            })
            .collect::<Result<Vec<_>, AppError>>()?,
        totals: vec![
            DisplayFact {
                label: "Subtotal QAR".into(),
                value: document.amounts.subtotal.clone(),
            },
            DisplayFact {
                label: "Discount QAR".into(),
                value: document.amounts.discount.clone(),
            },
            DisplayFact {
                label: "Total QAR".into(),
                value: document.amounts.total.clone(),
            },
        ],
        // A quote has no payment/AR posting; the canonical DTO records zero
        // original_on_account but the artifact makes no settlement claim.
        payment_at_posting: Vec::new(),
        customer_note: Some("Not a tax invoice. Approval does not reserve stock.".into()),
    };
    render.validate().map_err(delivery_error)?;
    Ok(render)
}

/// S5 registers this for purpose=quote_approval after the shared foundations are
/// accepted. A caller must retain S1's registered business lease for the worker.
pub struct QuoteDispatchGuard {
    key: [u8; 32],
}

impl QuoteDispatchGuard {
    pub fn new(key: [u8; 32]) -> Self {
        Self { key }
    }
}

impl crate::document_delivery::service::DispatchGuard for QuoteDispatchGuard {
    fn prepare<'a>(
        &'a self,
        tx: &'a mut sqlx::Transaction<'_, sqlx::Postgres>,
        claim: &'a crate::document_delivery::repository::Claim,
    ) -> std::pin::Pin<
        Box<
            dyn std::future::Future<
                    Output = crate::document_delivery::contract::DeliveryResult<
                        crate::document_delivery::service::GuardDecision,
                    >,
                > + Send
                + 'a,
        >,
    > {
        Box::pin(async move {
            use crate::document_delivery::contract::DeliveryError;
            use crate::document_delivery::service::{GuardDecision, PreparedMessage};
            use sqlx::Row;
            if claim.purpose != "quote_approval" || claim.snapshot.business_id != claim.business_id
            {
                return Ok(GuardDecision::Suppress("quote_scope_mismatch"));
            }
            if let Err(error) = quotes::recheck_quote_staff_actor_tx(tx, &claim.actor_id).await {
                if error.code == "forbidden" {
                    return Ok(GuardDecision::Suppress("sender_authority_lost"));
                }
                return Err(DeliveryError::Storage);
            }
            let Some(grant_id) = claim.grant_id.as_deref() else {
                return Ok(GuardDecision::Suppress("quote_grant_missing"));
            };
            let row=sqlx::query("SELECT g.revision_id,g.snapshot_hash,g.recipient_email,g.expires_at,qr.revision_number FROM quote_resource_grants g JOIN quote_revisions qr ON qr.id=g.revision_id WHERE g.id=$1 AND g.business_id=$2 AND g.work_item_id=$3")
                .bind(grant_id).bind(&claim.business_id).bind(&claim.delivery.document_id).fetch_optional(&mut **tx).await?;
            let Some(row) = row else {
                return Ok(GuardDecision::Suppress("quote_grant_unavailable"));
            };
            let revision_id: String = row.try_get("revision_id")?;
            let snapshot_hash: String = row.try_get("snapshot_hash")?;
            let recipient: String = row.try_get("recipient_email")?;
            let revision: i32 = row.try_get("revision_number")?;
            if claim.quote_revision != Some(revision)
                || claim.snapshot.snapshot_version != revision
                || claim.snapshot.snapshot_checksum != snapshot_hash
                || claim.delivery.recipient.email != recipient
            {
                return Ok(GuardDecision::Suppress("quote_binding_mismatch"));
            }
            if !quotes::quote_delivery_eligible_tx(
                tx,
                &claim.business_id,
                &claim.delivery.document_id,
                &revision_id,
                &snapshot_hash,
                grant_id,
                &recipient,
            )
            .await
            .map_err(|_| DeliveryError::Storage)?
            {
                return Ok(GuardDecision::Suppress("quotation_no_longer_pending"));
            }
            let expires_at: DateTime<Utc> = row.try_get("expires_at")?;
            let binding = crate::email::QuoteNotificationBinding {
                business_id: claim.business_id.clone(),
                document_id: claim.delivery.document_id.clone(),
                revision,
                snapshot_sha256: snapshot_hash,
                grant_id: grant_id.into(),
                delivery_id: claim.delivery.id.clone(),
                recipient_email: recipient,
                expires_unix: expires_at.timestamp(),
            };
            let Some(envelope) = claim.sealed_notification.as_deref() else {
                return Ok(GuardDecision::Suppress("quote_notification_missing"));
            };
            let observed_at: DateTime<Utc> = sqlx::query_scalar("SELECT clock_timestamp()")
                .fetch_one(&mut **tx)
                .await?;
            let content = match crate::email::open_quote_notification(
                &self.key,
                &binding,
                envelope,
                observed_at.timestamp(),
            ) {
                Ok(content) => content,
                Err(_) => {
                    return Ok(GuardDecision::Suppress(
                        "quote_notification_invalid_or_expired",
                    ));
                }
            };
            Ok(GuardDecision::Send(PreparedMessage {
                subject: content.subject,
                text: content.text,
            }))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    fn router() -> Router {
        // Exercise S1's actual shared mounting. No pool/socket/database exists;
        // invalid bearer proof must fail before the business resolver is used.
        crate::app(AppState::for_tests(crate::DatabaseState::Missing))
    }
    fn private_headers(response: &Response) {
        assert_eq!(
            response.headers()[header::CACHE_CONTROL],
            "private, no-store"
        );
        assert_eq!(response.headers()["referrer-policy"], "no-referrer");
        assert_eq!(response.headers()["x-content-type-options"], "nosniff");
    }
    #[tokio::test]
    async fn quote_public_http_rejects_cookie_query_and_duplicate_bearer_proof() {
        let raw = NewQuoteGrant::generate().unwrap();
        let path = "/api/public/businesses/legacy-public/quotes/quote-a";
        let mut cases = vec![
            Request::builder().uri(path).body(Body::empty()).unwrap(),
            Request::builder()
                .uri(path)
                .header(
                    header::COOKIE,
                    "khanect_session=synthetic-staff-session; khanect_csrf=synthetic-csrf",
                )
                .body(Body::empty())
                .unwrap(),
            Request::builder()
                .uri(format!("{path}?token={}", raw.delivery_secret()))
                .body(Body::empty())
                .unwrap(),
            Request::builder()
                .uri(path)
                .header(header::AUTHORIZATION, "Bearer malformed")
                .body(Body::empty())
                .unwrap(),
        ];
        let mut duplicate = Request::builder()
            .uri(path)
            .header(
                header::AUTHORIZATION,
                format!("Bearer {}", raw.delivery_secret()),
            )
            .body(Body::empty())
            .unwrap();
        duplicate
            .headers_mut()
            .append(header::AUTHORIZATION, "Bearer malformed".parse().unwrap());
        cases.push(duplicate);
        for request in cases {
            let response = router().oneshot(request).await.unwrap();
            assert_eq!(response.status(), StatusCode::NOT_FOUND);
            private_headers(&response);
            let bytes = response.into_body().collect().await.unwrap().to_bytes();
            let value: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(value["error"]["code"], "quote_link_unavailable");
            assert!(!String::from_utf8_lossy(&bytes).contains(raw.delivery_secret()));
        }
    }

    #[tokio::test]
    async fn quote_public_http_approval_needs_no_staff_cookie_or_csrf_and_bounds_private_errors() {
        let path = "/api/public/businesses/legacy-public/quotes/quote-a/approve";
        let body = serde_json::json!({
            "idempotency_key":"synthetic-approval", "expected_version":1,
            "revision_id":"revision-a","snapshot_hash":"a".repeat(64),
            "recipient_email":"customer@example.com","signer_name":"Example Customer",
            "consent":true,"consent_version":APPROVAL_CONSENT_VERSION,
        });
        let request = Request::builder()
            .method("POST")
            .uri(path)
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::AUTHORIZATION, "Bearer malformed")
            .body(Body::from(serde_json::to_vec(&body).unwrap()))
            .unwrap();
        let response = router().oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        private_headers(&response);
        // JSON extraction/body-limit failures must also remain uncacheable.
        for text in [
            "{".to_string(),
            "x".repeat(PUBLIC_QUOTE_COMMAND_MAX_BYTES + 1),
        ] {
            let request = Request::builder()
                .method("POST")
                .uri(path)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(text))
                .unwrap();
            let response = router().oneshot(request).await.unwrap();
            assert!(response.status().is_client_error());
            private_headers(&response);
        }
    }
}
