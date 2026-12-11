use super::*;
use chrono::Duration;

fn binding() -> QuoteResourceBinding {
    QuoteResourceBinding {
        business_id: "business-a".into(),
        quote_id: "quote-a".into(),
        revision_id: "revision-1".into(),
        snapshot_hash: "a".repeat(64),
        recipient_email: Some("customer@example.com".into()),
        scope: QuoteGrantScope::Approve,
        expires_at: DateTime::parse_from_rfc3339("2026-10-03T00:00:00Z")
            .unwrap()
            .with_timezone(&Utc),
        revoked_at: None,
    }
}

fn approval() -> CustomerQuoteApprove {
    CustomerQuoteApprove {
        idempotency_key: "approve-1".into(),
        expected_version: 3,
        revision_id: "revision-1".into(),
        snapshot_hash: "a".repeat(64),
        recipient_email: "Customer@Example.COM".into(),
        signer_name: "Customer Name".into(),
        consent: true,
        consent_version: APPROVAL_CONSENT_VERSION.into(),
    }
}

#[test]
fn quote_grants_use_distinct_canonical_256_bit_secrets_and_hashes() {
    let first = NewQuoteGrant::generate().unwrap();
    let second = NewQuoteGrant::generate().unwrap();
    assert_eq!(first.delivery_secret().len(), 43);
    assert_eq!(first.token_hash.len(), 64);
    assert_ne!(first.delivery_secret(), second.delivery_secret());
    assert_ne!(first.token_hash, second.token_hash);
    assert_eq!(
        quote_token_hash(first.delivery_secret()).unwrap(),
        first.token_hash
    );
    for token in ["", "not-a-token", &"a".repeat(44), &"!".repeat(43)] {
        assert_eq!(
            quote_token_hash(token).unwrap_err().code,
            "quote_link_unavailable"
        );
    }
}

#[test]
fn quote_grants_bind_business_quote_revision_snapshot_and_scope() {
    let mut grant = binding();
    let before = grant.expires_at - Duration::seconds(1);
    let check = |g: &QuoteResourceBinding,
                 business: &str,
                 quote: &str,
                 revision: &str,
                 hash: &str,
                 approve| {
        validate_resource_binding(
            g,
            QuoteResourceIdentity {
                business_id: business,
                quote_id: quote,
                revision_id: revision,
                snapshot_hash: hash,
            },
            approve,
            before,
        )
    };
    assert!(
        check(
            &grant,
            "business-a",
            "quote-a",
            "revision-1",
            &"a".repeat(64),
            true
        )
        .is_ok()
    );
    for (business, quote) in [("business-b", "quote-a"), ("business-a", "quote-b")] {
        assert_eq!(
            check(&grant, business, quote, "revision-1", &"a".repeat(64), true)
                .unwrap_err()
                .code,
            "quote_link_unavailable"
        );
    }
    assert_eq!(
        check(
            &grant,
            "business-a",
            "quote-a",
            "revision-2",
            &"a".repeat(64),
            true
        )
        .unwrap_err()
        .code,
        "quote_revision_conflict"
    );
    assert_eq!(
        check(
            &grant,
            "business-a",
            "quote-a",
            "revision-1",
            &"b".repeat(64),
            true
        )
        .unwrap_err()
        .code,
        "quote_revision_conflict"
    );
    grant.scope = QuoteGrantScope::View;
    assert!(
        check(
            &grant,
            "business-a",
            "quote-a",
            "revision-1",
            &"a".repeat(64),
            false
        )
        .is_ok()
    );
    assert_eq!(
        check(
            &grant,
            "business-a",
            "quote-a",
            "revision-1",
            &"a".repeat(64),
            true
        )
        .unwrap_err()
        .code,
        "quote_link_unavailable"
    );
}

#[test]
fn quote_grants_expire_at_exact_deadline_and_revoke_without_disclosure() {
    let mut grant = binding();
    let check = |g: &QuoteResourceBinding, at| {
        validate_resource_binding(
            g,
            QuoteResourceIdentity {
                business_id: "business-a",
                quote_id: "quote-a",
                revision_id: "revision-1",
                snapshot_hash: &"a".repeat(64),
            },
            true,
            at,
        )
    };
    assert!(check(&grant, grant.expires_at - Duration::nanoseconds(1)).is_ok());
    assert_eq!(
        check(&grant, grant.expires_at).unwrap_err().code,
        "quote_link_unavailable"
    );
    assert_eq!(
        check(&grant, grant.expires_at + Duration::seconds(1))
            .unwrap_err()
            .code,
        "quote_link_unavailable"
    );
    grant.revoked_at = Some(grant.expires_at - Duration::hours(1));
    assert_eq!(
        check(&grant, grant.expires_at - Duration::hours(2))
            .unwrap_err()
            .message,
        "This quote link is not available."
    );
}

#[test]
fn quote_approval_requires_bound_recipient_name_and_explicit_current_consent() {
    let grant = binding();
    assert!(approval().validate(&grant).is_ok());
    let mut request = approval();
    request.recipient_email = "other@example.com".into();
    assert_eq!(
        request.validate(&grant).unwrap_err().code,
        "quote_link_unavailable"
    );
    request = approval();
    request.signer_name = "\n".into();
    assert_eq!(
        request.validate(&grant).unwrap_err().code,
        "validation_failed"
    );
    request = approval();
    request.consent = false;
    assert_eq!(
        request.validate(&grant).unwrap_err().code,
        "validation_failed"
    );
    request = approval();
    request.consent_version = "previous-consent".into();
    assert_eq!(
        request.validate(&grant).unwrap_err().code,
        "validation_failed"
    );
}

fn decline() -> CustomerQuoteDecline {
    CustomerQuoteDecline {
        idempotency_key: "decline-1".into(),
        expected_version: 3,
        revision_id: "revision-1".into(),
        snapshot_hash: "a".repeat(64),
        recipient_email: "Customer@Example.COM".into(),
        reason: Some("  Found a better price.\nThanks.  ".into()),
    }
}

#[test]
fn quote_decline_binds_revision_recipient_and_bounds_optional_reason() {
    let grant = binding();
    assert!(decline().validate(&grant).is_ok());
    assert_eq!(
        decline().normalized_reason().unwrap().as_deref(),
        Some("Found a better price.\nThanks.")
    );
    let mut request = decline();
    request.revision_id = "revision-2".into();
    assert_eq!(
        request.validate(&grant).unwrap_err().code,
        "quote_revision_conflict"
    );
    request = decline();
    request.recipient_email = "other@example.com".into();
    assert_eq!(
        request.validate(&grant).unwrap_err().code,
        "quote_link_unavailable"
    );
    for reason in ["x".repeat(MAX_DECLINE_REASON_CHARS + 1), "bell\u{7}".into()] {
        request = decline();
        request.reason = Some(reason);
        assert_eq!(
            request.validate(&grant).unwrap_err().code,
            "validation_failed"
        );
    }
    request = decline();
    request.reason = Some("é".repeat(MAX_DECLINE_REASON_CHARS));
    assert!(request.validate(&grant).is_ok());
    // Blank and absent reasons are the same canonical decline.
    let mut blank = decline();
    blank.reason = Some("   ".into());
    let mut absent = decline();
    absent.reason = None;
    assert_eq!(blank.normalized_reason().unwrap(), None);
    assert_eq!(
        blank.payload_hash().unwrap(),
        absent.payload_hash().unwrap()
    );
    let mut trimmed = decline();
    trimmed.reason = Some("Found a better price.\nThanks.".into());
    trimmed.idempotency_key = "another-key".into();
    assert_eq!(
        trimmed.payload_hash().unwrap(),
        decline().payload_hash().unwrap()
    );
    assert_ne!(
        absent.payload_hash().unwrap(),
        decline().payload_hash().unwrap()
    );
    let mut json = serde_json::to_value(decline()).unwrap();
    json["signer_name"] = serde_json::json!("Not a decline field");
    assert!(serde_json::from_value::<CustomerQuoteDecline>(json).is_err());
    let minimal = serde_json::json!({
        "idempotency_key": "k", "expected_version": 1, "revision_id": "revision-1",
        "snapshot_hash": "a".repeat(64), "recipient_email": "customer@example.com",
    });
    assert!(
        serde_json::from_value::<CustomerQuoteDecline>(minimal)
            .unwrap()
            .reason
            .is_none()
    );
}

#[test]
fn quote_recipient_validation_rejects_header_and_multi_recipient_injection() {
    assert_eq!(
        normalize_recipient("  Customer@Example.COM ").unwrap(),
        "customer@example.com"
    );
    for input in [
        "customer",
        "@example.com",
        "a@b",
        "a@example.com\r\nBcc: x@example.com",
        "a@example.com,b@example.com",
        "Person <a@example.com>",
        "a@b@example.com",
        "a@example..com",
    ] {
        assert!(normalize_recipient(input).is_err(), "accepted {input:?}");
    }
}

#[test]
fn quote_request_hash_canonicalizes_transport_key_but_detects_changed_evidence() {
    let first = approval();
    let hash = first.payload_hash().unwrap();
    let mut retry = first.clone();
    retry.idempotency_key = "different-key".into();
    retry.recipient_email = "customer@example.com".into();
    retry.signer_name = " Customer Name ".into();
    assert_eq!(retry.payload_hash().unwrap(), hash);
    retry.signer_name = "Another Person".into();
    assert_ne!(retry.payload_hash().unwrap(), hash);
    retry = first.clone();
    retry.revision_id = "revision-2".into();
    assert_ne!(retry.payload_hash().unwrap(), hash);
    retry = first;
    retry.consent = false;
    assert_ne!(retry.payload_hash().unwrap(), hash);
}

#[test]
fn quote_customer_evidence_never_attributes_the_issuer_and_bounds_user_agent() {
    let evidence =
        QuoteApprovalEvidence::customer("grant-1", &binding(), &approval(), Some("Test Browser"))
            .unwrap();
    let json = serde_json::to_value(evidence).unwrap();
    assert_eq!(json["actor"]["kind"], "external_recipient");
    assert_eq!(json["actor"]["grant_id"], "grant-1");
    assert!(json["actor"].get("user_id").is_none());
    assert_eq!(json["consent_text"], APPROVAL_CONSENT_TEXT);
    assert!(
        QuoteApprovalEvidence::customer("grant-1", &binding(), &approval(), Some(&"x".repeat(501)))
            .is_err()
    );
    assert!(
        QuoteApprovalEvidence::customer(
            "grant-1",
            &binding(),
            &approval(),
            Some("Agent\nInjected")
        )
        .is_err()
    );
}

fn with_canonical_lines(mut value: serde_json::Value) -> serde_json::Value {
    for line in value["lines"].as_array_mut().unwrap() {
        line["render_line"] = serde_json::json!({
            "line_no": line["line_no"], "line_kind":"accessory",
            "quantity":line["quantity"], "unit_price":line["unit_price"],
            "gross_amount":line["gross"], "net_amount":line["net"],
            "identity": {
                "recorded_at_posting":false,"brand":null,"product_name":line["description"],
                "variant_name":null,"sku":line["sku"],"service_name":null,
                "base_unit_name":null,"base_unit_symbol":line["unit_symbol"],
                "pack_name":null,"pack_symbol":null,"transaction_quantity":null,
                "transaction_unit_price":null,"imeis":[],"serial":null
            }
        });
    }
    value
}

#[test]
fn quote_public_snapshot_rejects_internal_fields_instead_of_serializing_arbitrary_json() {
    let value = with_canonical_lines(serde_json::json!({
        "business": {"display_name":"Shop", "legal_name":null, "address":null, "phone":null, "email":null},
        "customer":null, "quote_number":"QT-000001", "currency":"QAR", "tax_label":"Not a tax invoice",
        "terms":null, "customer_reference":null,
        "lines":[{"line_no":1,"description":"Item","sku":"ITEM-1","quantity":"1.0000","unit_symbol":"pc","unit_price":"10.00","gross":"10.00","discount":"1.00","net":"9.00"}],
        "gross":"10.00","discount":"1.00","net":"9.00"
    }));
    let snapshot: QuotePublicSnapshot = serde_json::from_value(value.clone()).unwrap();
    let safe = serde_json::to_value(snapshot).unwrap();
    for forbidden in [
        "memo",
        "unit_cost",
        "credit_limit",
        "other_recipients",
        "pricing_snapshot",
        "revalidation_token",
    ] {
        let mut altered = value.clone();
        altered[forbidden] = serde_json::json!("secret");
        assert!(serde_json::from_value::<QuotePublicSnapshot>(altered).is_err());
        assert!(!safe.to_string().contains(forbidden));
    }
    assert!(safe["business"].get("contact_name").is_none());
    let old: QuotePublicSnapshot = serde_json::from_value(value.clone()).unwrap();
    let old_hash = old
        .canonical_hash("legacy-business", "legacy-quote", "legacy-revision")
        .unwrap();
    let mut explicit_absent = value.clone();
    explicit_absent["business"]["contact_name"] = serde_json::Value::Null;
    let absent: QuotePublicSnapshot = serde_json::from_value(explicit_absent).unwrap();
    assert_eq!(
        old_hash,
        absent
            .canonical_hash("legacy-business", "legacy-quote", "legacy-revision")
            .unwrap()
    );
    let mut enriched = old.clone();
    enriched.business.contact_name = Some("Declared contact".into());
    assert_ne!(
        old_hash,
        enriched
            .canonical_hash("legacy-business", "legacy-quote", "legacy-revision")
            .unwrap()
    );
    let mut altered = value;
    altered["lines"][0]["unit_cost"] = serde_json::json!("2.00");
    assert!(serde_json::from_value::<QuotePublicSnapshot>(altered).is_err());
}

#[test]
fn quote_snapshot_reconciles_exact_cents_and_rejects_unreviewed_currency_or_tax_scope() {
    let mut snapshot: QuotePublicSnapshot = serde_json::from_value(with_canonical_lines(serde_json::json!({
        "business": {"display_name":"Shop", "legal_name":null, "address":null, "phone":null, "email":null},
        "customer":null, "quote_number":"QT-000001", "currency":"QAR", "tax_label":"Not a tax invoice",
        "terms":null, "customer_reference":null,
        "lines":[{"line_no":1,"description":"Item","sku":null,"quantity":"3.0000","unit_symbol":"pc","unit_price":"0.33","gross":"1.00","discount":"0.10","net":"0.90"}],
        "gross":"1.00","discount":"0.10","net":"0.90"
    }))).unwrap();
    assert!(snapshot.validate().is_ok());
    let document =
        canonical_quote_document("quote-a", 1, "2026-10-02T12:00:00Z", &snapshot).unwrap();
    assert_eq!(document.amounts.subtotal, "1.00");
    assert_eq!(document.amounts.total, "0.90");
    assert_eq!(document.lines[0].gross_amount, "1.00");
    assert_eq!(document.lines[0].net_amount.as_deref(), Some("0.90"));
    assert_eq!(document.original_on_account, "0.00");
    assert!(!document.lines[0].identity.recorded_at_posting);
    assert!(document.terms.due_on.is_none());
    assert_eq!(
        render_document_sha256(&document).unwrap(),
        render_document_sha256(
            &canonical_quote_document("quote-a", 1, "2026-10-02T12:00:00Z", &snapshot).unwrap()
        )
        .unwrap()
    );
    let mut changed_canonical = snapshot.clone();
    changed_canonical.lines[0].render_line.net_amount = Some("0.91".into());
    assert!(changed_canonical.validate().is_err());
    let hash = snapshot
        .canonical_hash("business-a", "quote-a", "revision-1")
        .unwrap();
    assert_ne!(
        hash,
        snapshot
            .canonical_hash("business-b", "quote-a", "revision-1")
            .unwrap()
    );
    assert_ne!(
        hash,
        snapshot
            .canonical_hash("business-a", "quote-a", "revision-2")
            .unwrap()
    );
    let mut offered_text = snapshot.clone();
    offered_text.terms = Some("Delivery after customer confirmation.".into());
    assert_ne!(
        hash,
        offered_text
            .canonical_hash("business-a", "quote-a", "revision-1")
            .unwrap()
    );
    // Free-text/reference are extra offer facts; the bound quote hash covers
    // them even where the current shared financial DTO has no field for them.
    assert_eq!(
        render_document_sha256(&document).unwrap(),
        render_document_sha256(
            &canonical_quote_document("quote-a", 1, "2026-10-02T12:00:00Z", &offered_text).unwrap()
        )
        .unwrap()
    );
    snapshot.net = "0.91".into();
    assert!(snapshot.validate().is_err());
    snapshot.net = "0.90".into();
    snapshot.lines[0].discount = "0.100".into();
    assert!(snapshot.validate().is_err());
    snapshot.lines[0].discount = "0.10".into();
    // A snapshot carries its shop's ISO 4217 code (O17); only malformed codes fail.
    snapshot.currency = "USD".into();
    assert!(snapshot.validate().is_ok());
    for malformed in ["usd", "US", "QATAR", ""] {
        snapshot.currency = malformed.into();
        assert!(snapshot.validate().is_err(), "{malformed:?}");
    }
    snapshot.currency = "QAR".into();
    snapshot.tax_label = "Tax invoice".into();
    assert!(snapshot.validate().is_err());
}

use crate::bootstrap_owner;
use crate::domain::sales_work::{
    SalesWorkAccept, SalesWorkCreate, SalesWorkFulfillmentLine, SalesWorkFulfillmentRequest,
    SalesWorkLineWrite, SalesWorkTransition, accept_sales_work, cancel_sales_work,
    create_sales_work, fulfill_sales_work, get_sales_work,
};
use crate::test_support::{LIVE_DB, OwnedTestPostgres, wait_until_ready};

const QUOTE_FIXTURE_OFFERED_TERMS: &str =
    "Supply the agreed service after approval; payment due 30 days after invoice posting.";

pub(crate) async fn fixture(pool: &sqlx::PgPool) -> String {
    bootstrap_owner(pool, "quote_owner", "correct-horse-battery")
        .await
        .unwrap();
    // Fixture-only optional columns support the pre-0065 lane base too. This
    // does not certify onboarding settings or alter any historical snapshot.
    sqlx::raw_sql(
        "ALTER TABLE shop_settings ADD COLUMN IF NOT EXISTS business_address TEXT;
         ALTER TABLE shop_settings ADD COLUMN IF NOT EXISTS business_phone TEXT;
         ALTER TABLE shop_settings ADD COLUMN IF NOT EXISTS business_email TEXT;
         ALTER TABLE parties ADD COLUMN IF NOT EXISTS legal_name TEXT;
         ALTER TABLE parties ADD COLUMN IF NOT EXISTS address TEXT;
         ALTER TABLE parties ADD COLUMN IF NOT EXISTS contact_name TEXT;
         UPDATE shop_settings SET shop_name='Frozen Shop',business_address='Frozen shop address',
             business_phone='11112222',business_email='shop@example.com' WHERE id=1",
    )
    .execute(pool)
    .await
    .unwrap();
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='quote_owner'")
        .fetch_one(pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO accounting_periods(id,name,starts_on,ends_on,status,created_by_user_id) VALUES('quote-period','Quote period','2026-01-01','2027-01-01','open',$1)")
        .bind(&actor).execute(pool).await.unwrap();
    sqlx::raw_sql("INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active,email) VALUES('quote-customer','Frozen Customer',TRUE,FALSE,TRUE,'customer@example.com'); UPDATE parties SET customer_payment_terms_days=30,phone='12345678',legal_name='Frozen Legal',address='Frozen customer address',contact_name='Frozen Contact' WHERE id='quote-customer'; INSERT INTO services(id,name,is_active,base_selling_price) VALUES('quote-service','Professional service',TRUE,21.00)").execute(pool).await.unwrap();
    sqlx::query("INSERT INTO promotions(id,name,discount_kind,discount_value,starts_at,ends_at,created_by_user_id) VALUES('quote-promo','Quote discount','percentage',10,clock_timestamp()-interval '1 hour',clock_timestamp()+interval '1 day',$1)")
        .bind(&actor).execute(pool).await.unwrap();
    actor
}

pub(crate) async fn issued(
    scope: &QuoteBusinessScope<'_>,
    actor: &str,
    key: &str,
) -> QuoteRevisionView {
    issued_with_expiry(scope, actor, key, Utc::now() + Duration::hours(1)).await
}

pub(crate) async fn issued_with_expiry(
    scope: &QuoteBusinessScope<'_>,
    actor: &str,
    key: &str,
    expires_at: DateTime<Utc>,
) -> QuoteRevisionView {
    let draft = create_sales_work(
        scope.pool,
        actor,
        true,
        SalesWorkCreate {
            appearance: None,
            title: None,
            idempotency_key: format!("create-{key}"),
            kind: "quotation".into(),
            party_id: Some("quote-customer".into()),
            memo: Some("INTERNAL SECRET".into()),
            warranty_policy_id: None,
            valid_until: None,
            terms: None,
            customer_reference: None,
            lines: vec![SalesWorkLineWrite {
                id: None,
                kind: "service".into(),
                device_id: None,
                variant_id: None,
                service_id: Some("quote-service".into()),
                quantity: Some("1".into()),
                unit_price: "21.00".into(),
                pack_version_id: None,
            }],
        },
    )
    .await
    .unwrap();
    issue_quote_revision(
        scope,
        actor,
        &draft.id,
        QuoteIssueRequest {
            idempotency_key: format!("issue-{key}"),
            expected_version: draft.version,
            revalidation_token: draft.revalidation_token,
            price_action: "keep".into(),
            expires_at: Some(expires_at),
            terms: Some(QUOTE_FIXTURE_OFFERED_TERMS.into()),
            customer_reference: Some("PO-100".into()),
        },
    )
    .await
    .unwrap()
}

async fn grant(
    scope: &QuoteBusinessScope<'_>,
    actor: &str,
    revision: &QuoteRevisionView,
    ttl: Duration,
) -> PreparedQuoteGrant {
    // This test fixture composes the grant transaction directly. Production
    // send must add encrypted S5 queue work before this transaction commits.
    let mut tx = scope.pool.begin().await.unwrap();
    let result = prepare_quote_grant_tx(
        &mut tx,
        scope,
        actor,
        &revision.quote_id,
        &QuoteGrantRequest {
            expected_version: revision.version,
            revision_id: revision.revision_id.clone(),
            snapshot_hash: revision.snapshot_hash.clone(),
            recipient_email: "customer@example.com".into(),
            scope: QuoteGrantScope::Approve,
            expires_at: Utc::now() + ttl,
        },
    )
    .await
    .unwrap();
    tx.commit().await.unwrap();
    result
}

fn customer_request(revision: &QuoteRevisionView, key: &str) -> CustomerQuoteApprove {
    CustomerQuoteApprove {
        idempotency_key: key.into(),
        expected_version: revision.version,
        revision_id: revision.revision_id.clone(),
        snapshot_hash: revision.snapshot_hash.clone(),
        recipient_email: "customer@example.com".into(),
        signer_name: "Customer Name".into(),
        consent: true,
        consent_version: APPROVAL_CONSENT_VERSION.into(),
    }
}

async fn operational_posting_counts(pool: &sqlx::PgPool) -> (i64, i64, i64, i64, i64, i64) {
    sqlx::query_as("SELECT (SELECT COUNT(*) FROM documents),(SELECT COUNT(*) FROM journals),(SELECT COUNT(*) FROM stock_cost_events),(SELECT COUNT(*) FROM subledger_entries),(SELECT COUNT(*) FROM recorded_settlements),(SELECT COUNT(*) FROM sales_order_reservations)")
        .fetch_one(pool).await.unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator-scheduled owned Docker DB; cargo test live_tests_quote_approval -- --ignored --test-threads=1"]
async fn live_tests_quote_approval_frozen_revision_replay_and_linked_fulfillment() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let actor = fixture(&pool).await;
    let scope = QuoteBusinessScope {
        business_id: "business-a",
        pool: &pool,
    };
    let before = operational_posting_counts(&pool).await;
    let revision = issued(&scope, &actor, "frozen").await;
    assert_eq!(revision.snapshot.gross, "21.00");
    assert_eq!(revision.snapshot.discount, "2.10");
    assert_eq!(revision.snapshot.net, "18.90");
    assert_eq!(
        revision.snapshot.terms.as_deref(),
        Some(QUOTE_FIXTURE_OFFERED_TERMS)
    );
    assert!(revision.render_document.accepted_offer.is_none());
    let recorded_customer = revision.render_document.customer.as_ref().unwrap();
    assert_eq!(
        recorded_customer.legal_name.as_deref(),
        Some("Frozen Legal")
    );
    assert_eq!(
        recorded_customer.address.as_deref(),
        Some("Frozen customer address")
    );
    assert_eq!(
        recorded_customer.contact_name.as_deref(),
        Some("Frozen Contact")
    );

    let link = grant(&scope, &actor, &revision, Duration::minutes(30)).await;
    sqlx::raw_sql("UPDATE services SET base_selling_price=99.00,name='Changed service' WHERE id='quote-service';UPDATE promotions SET is_active=FALSE WHERE id='quote-promo';UPDATE parties SET display_name='Changed customer',legal_name='Changed Legal',address='Changed customer address',contact_name='Changed Contact',phone='87654321',email='changed@example.com',customer_payment_terms_days=1 WHERE id='quote-customer';UPDATE shop_settings SET shop_name='Changed Shop',business_address='Changed shop address',business_phone='99998888',business_email='changed-shop@example.com' WHERE id=1").execute(&pool).await.unwrap();
    let public = view_customer_quote(&scope, &revision.quote_id, link.secret.delivery_secret())
        .await
        .unwrap();
    assert_eq!(public.snapshot.net, "18.90");
    assert_eq!(public.snapshot.payment_terms_days, Some(30));
    assert_eq!(public.render_document.terms.payment_terms_days, Some(30));
    assert_eq!(public.render_document.amounts.total, "18.90");
    assert_eq!(
        public
            .render_document
            .customer
            .as_ref()
            .unwrap()
            .email
            .as_deref(),
        Some("customer@example.com")
    );
    assert_eq!(
        public.render_document.customer,
        revision.render_document.customer
    );
    assert_eq!(
        public.render_document.issuer.name.as_deref(),
        Some("Frozen Shop")
    );
    assert_eq!(
        public.snapshot.business.address.as_deref(),
        Some("Frozen shop address")
    );
    assert_eq!(public.snapshot.business.phone.as_deref(), Some("11112222"));
    assert_eq!(
        public.snapshot.business.email.as_deref(),
        Some("shop@example.com")
    );
    assert_eq!(
        public.render_document.issuer.address.as_deref(),
        Some("Frozen shop address")
    );
    assert_eq!(
        public.render_document.issuer.phone.as_deref(),
        Some("11112222")
    );
    assert_eq!(
        public.render_document.issuer.email.as_deref(),
        Some("shop@example.com")
    );
    assert_eq!(
        public.render_document_sha256,
        render_document_sha256(&public.render_document).unwrap()
    );
    assert_eq!(
        public.snapshot.customer.as_ref().unwrap().display_name,
        "Frozen Customer"
    );
    let text = serde_json::to_string(&public).unwrap();
    for secret in [
        "INTERNAL SECRET",
        "unit_cost",
        "credit_limit",
        "pricing_snapshot",
        "other_recipients",
        "Changed customer",
    ] {
        assert!(!text.contains(secret));
    }
    let wrong = QuoteBusinessScope {
        business_id: "business-b",
        pool: &pool,
    };
    assert_eq!(
        view_customer_quote(&wrong, &revision.quote_id, link.secret.delivery_secret())
            .await
            .unwrap_err()
            .code,
        "quote_link_unavailable"
    );
    let legacy = get_sales_work(&pool, &revision.quote_id).await.unwrap();
    assert!(
        accept_sales_work(
            &pool,
            &actor,
            &revision.quote_id,
            SalesWorkAccept {
                expected_version: legacy.version,
                revalidation_token: legacy.revalidation_token,
                price_action: "refresh".into()
            }
        )
        .await
        .is_err()
    );
    let request = customer_request(&revision, "customer-accept");
    let receipt = approve_customer_quote(
        &scope,
        &revision.quote_id,
        link.secret.delivery_secret(),
        request.clone(),
        Some("Browser"),
    )
    .await
    .unwrap();
    assert_eq!(operational_posting_counts(&pool).await, before);
    let accepted = get_sales_work(&pool, &revision.quote_id).await.unwrap();
    assert_eq!(accepted.total, "18.90");
    assert_eq!(accepted.lines[0].unit_price, "21.00");
    assert_eq!(accepted.lines[0].item_name, "Professional service");
    assert_eq!(
        approve_customer_quote(
            &scope,
            &revision.quote_id,
            link.secret.delivery_secret(),
            request.clone(),
            Some("Another Browser")
        )
        .await
        .unwrap(),
        receipt
    );
    let mut changed = request.clone();
    changed.signer_name = "Different Name".into();
    assert_eq!(
        approve_customer_quote(
            &scope,
            &revision.quote_id,
            link.secret.delivery_secret(),
            changed,
            None
        )
        .await
        .unwrap_err()
        .code,
        "idempotency_mismatch"
    );
    let attribution: (Option<String>, String) = sqlx::query_as(
        "SELECT actor_user_id,actor_kind FROM quote_approval_receipts WHERE work_item_id=$1",
    )
    .bind(&revision.quote_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(attribution, (None, "customer_recipient".into()));
    assert!(
        sqlx::query("UPDATE quote_revisions SET public_snapshot='{}'::jsonb WHERE id=$1")
            .bind(&revision.revision_id)
            .execute(&pool)
            .await
            .is_err()
    );
    assert!(
        sqlx::query("UPDATE quote_approval_receipts SET receipt='{}'::jsonb WHERE work_item_id=$1")
            .bind(&revision.quote_id)
            .execute(&pool)
            .await
            .is_err()
    );
    for statement in [
        "TRUNCATE quote_mutation_requests",
        "TRUNCATE quote_approval_receipts",
        "TRUNCATE quote_resource_grants,quote_approval_receipts",
        "TRUNCATE quote_revisions,quote_resource_grants,quote_approval_receipts,sales_work_items,sales_work_lines CASCADE",
    ] {
        assert!(sqlx::raw_sql(statement).execute(&pool).await.is_err());
    }
    // The accepted agreement must survive another current-party/group term change.
    sqlx::raw_sql("INSERT INTO customer_groups(id,name,payment_terms_days) VALUES('quote-changed-group','Changed terms',60);UPDATE parties SET customer_payment_terms_days=NULL,customer_group_id='quote-changed-group' WHERE id='quote-customer'").execute(&pool).await.unwrap();
    let fulfill = || SalesWorkFulfillmentRequest {
        credit_override_reason: None,
        idempotency_key: "quote-fulfill".into(),
        expected_version: accepted.version,
        period_id: "quote-period".into(),
        memo: None,
        lines: vec![SalesWorkFulfillmentLine {
            work_line_id: accepted.lines[0].id.clone(),
            quantity: "1".into(),
        }],
        settlements: vec![crate::domain::commerce::SettlementInput {
            method: "on_account".into(),
            amount: "18.90".into(),
            terminal_reference: None,
            cash_session_id: None,
        }],
    };
    let (sale, replay) = tokio::time::timeout(std::time::Duration::from_secs(10), async {
        tokio::join!(
            fulfill_sales_work(&pool, &actor, &revision.quote_id, fulfill()),
            fulfill_sales_work(&pool, &actor, &revision.quote_id, fulfill()),
        )
    })
    .await
    .unwrap();
    let sale = sale.unwrap();
    let replay = replay.unwrap();
    assert_eq!(sale.document.id, replay.document.id);
    assert_eq!(
        sale.document.sales_work_item_id.as_deref(),
        Some(revision.quote_id.as_str())
    );
    assert_eq!(sale.document.original_on_account, "18.90");
    assert_eq!(
        sale.document.render_document.customer,
        revision.render_document.customer
    );
    assert_eq!(
        replay.document.render_document.customer,
        revision.render_document.customer
    );
    assert_eq!(
        sale.document.render_document.terms.payment_terms_days,
        Some(30)
    );
    assert_eq!(
        sale.document.render_document.terms.provenance,
        "accepted_quote_revision"
    );
    assert_eq!(
        sale.document
            .render_document
            .customer
            .as_ref()
            .unwrap()
            .name
            .as_deref(),
        Some("Frozen Customer")
    );
    assert_eq!(
        sale.document
            .render_document
            .customer
            .as_ref()
            .unwrap()
            .email
            .as_deref(),
        Some("customer@example.com")
    );
    assert_eq!(
        sale.document.render_document.issuer.name.as_deref(),
        Some("Frozen Shop")
    );
    assert_eq!(
        sale.document.render_document.issuer.address.as_deref(),
        Some("Frozen shop address")
    );
    assert_eq!(
        sale.document.render_document.issuer.phone.as_deref(),
        Some("11112222")
    );
    assert_eq!(
        sale.document.render_document.issuer.email.as_deref(),
        Some("shop@example.com")
    );
    let offer = sale
        .document
        .render_document
        .accepted_offer
        .as_ref()
        .unwrap();
    assert_eq!(offer.business_id, scope.business_id);
    assert_eq!(offer.quote_id, revision.quote_id);
    assert_eq!(offer.revision_id, revision.revision_id);
    assert_eq!(offer.snapshot_hash, revision.snapshot_hash);
    assert_eq!(
        offer.offered_terms.as_deref(),
        Some(QUOTE_FIXTURE_OFFERED_TERMS)
    );
    assert_eq!(offer.customer_reference.as_deref(), Some("PO-100"));
    assert_eq!(offer.payment_terms_days, Some(30));
    assert_eq!(
        replay.document.render_document.accepted_offer.as_ref(),
        Some(offer)
    );
    let terms: (i32, String, Option<chrono::NaiveDate>, Option<chrono::NaiveDate>) = sqlx::query_as("SELECT se.payment_terms_days_snapshot,se.payment_terms_snapshot_source,se.due_on,d.transaction_date FROM subledger_entries se JOIN documents d ON d.id=se.document_id WHERE se.document_id=$1 AND se.entry_kind='receivable'")
        .bind(&sale.document.id).fetch_one(&pool).await.unwrap();
    assert_eq!((terms.0, terms.1.as_str()), (30, "accepted_quote_revision"));
    let economic_day = terms
        .3
        .expect("fulfillment must carry an economic transaction date");
    assert_eq!(terms.2, Some(economic_day + Duration::days(30)));
    assert_eq!(
        sale.document.render_document_sha256,
        replay.document.render_document_sha256
    );
    assert_eq!(
        approve_customer_quote(
            &scope,
            &revision.quote_id,
            link.secret.delivery_secret(),
            request.clone(),
            None
        )
        .await
        .unwrap(),
        receipt
    );
    let raw_rows: String =
        sqlx::query_scalar("SELECT COALESCE(string_agg(payload::text,''),'') FROM audit_events")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(!raw_rows.contains(link.secret.delivery_secret()));
    revoke_quote_grant(
        &scope,
        &actor,
        &revision.quote_id,
        &link.grant_id,
        QuoteRevisionMutation {
            idempotency_key: "revoke-after-fulfill".into(),
            expected_version: sale.work_item.version,
            revision_id: revision.revision_id,
            snapshot_hash: revision.snapshot_hash,
            reason: "Close external access".into(),
        },
    )
    .await
    .unwrap();
    assert_eq!(
        approve_customer_quote(
            &scope,
            &revision.quote_id,
            link.secret.delivery_secret(),
            request,
            None
        )
        .await
        .unwrap_err()
        .code,
        "quote_link_unavailable"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator-scheduled owned Docker DB; cargo test live_tests_quote_approval -- --ignored --test-threads=1"]
async fn live_tests_quote_approval_revision_cancel_and_staff_customer_races() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let actor = fixture(&pool).await;
    let scope = QuoteBusinessScope {
        business_id: "business-a",
        pool: &pool,
    };
    let before = operational_posting_counts(&pool).await;
    let revision = issued(&scope, &actor, "revise").await;
    let link = grant(&scope, &actor, &revision, Duration::minutes(30)).await;
    let mut tx = pool.begin().await.unwrap();
    assert!(
        quote_delivery_eligible_tx(
            &mut tx,
            scope.business_id,
            &revision.quote_id,
            &revision.revision_id,
            &revision.snapshot_hash,
            &link.grant_id,
            "customer@example.com"
        )
        .await
        .unwrap()
    );
    tx.rollback().await.unwrap();
    revise_quote(
        &scope,
        &actor,
        &revision.quote_id,
        QuoteRevisionMutation {
            idempotency_key: "revise-1".into(),
            expected_version: revision.version,
            revision_id: revision.revision_id.clone(),
            snapshot_hash: revision.snapshot_hash.clone(),
            reason: "Renew changed terms".into(),
        },
    )
    .await
    .unwrap();
    assert_eq!(
        approve_customer_quote(
            &scope,
            &revision.quote_id,
            link.secret.delivery_secret(),
            customer_request(&revision, "old-approval"),
            None
        )
        .await
        .unwrap_err()
        .code,
        "quote_link_unavailable"
    );
    let mut tx = pool.begin().await.unwrap();
    assert!(
        !quote_delivery_eligible_tx(
            &mut tx,
            scope.business_id,
            &revision.quote_id,
            &revision.revision_id,
            &revision.snapshot_hash,
            &link.grant_id,
            "customer@example.com"
        )
        .await
        .unwrap()
    );
    tx.rollback().await.unwrap();
    let old_snapshot: serde_json::Value =
        sqlx::query_scalar("SELECT public_snapshot FROM quote_revisions WHERE id=$1")
            .bind(&revision.revision_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(old_snapshot["net"], "18.90");
    let revision = issued(&scope, &actor, "cancel").await;
    let link = grant(&scope, &actor, &revision, Duration::minutes(30)).await;
    cancel_sales_work(
        &pool,
        &actor,
        &revision.quote_id,
        SalesWorkTransition {
            expected_version: revision.version,
        },
    )
    .await
    .unwrap();
    assert_eq!(
        view_customer_quote(&scope, &revision.quote_id, link.secret.delivery_secret())
            .await
            .unwrap_err()
            .code,
        "quote_link_unavailable"
    );
    let revision = issued(&scope, &actor, "staff-race").await;
    let link = grant(&scope, &actor, &revision, Duration::minutes(30)).await;
    let customer = customer_request(&revision, "race-customer");
    let staff = StaffQuoteApprove {
        idempotency_key: "race-staff".into(),
        expected_version: revision.version,
        revision_id: revision.revision_id.clone(),
        snapshot_hash: revision.snapshot_hash.clone(),
        reason: "Customer approved by phone".into(),
    };
    let (a, b) = tokio::time::timeout(std::time::Duration::from_secs(10), async {
        tokio::join!(
            approve_customer_quote(
                &scope,
                &revision.quote_id,
                link.secret.delivery_secret(),
                customer,
                None
            ),
            approve_staff_quote(&scope, &actor, &revision.quote_id, staff)
        )
    })
    .await
    .unwrap();
    assert_eq!(usize::from(a.is_ok()) + usize::from(b.is_ok()), 1);
    let receipts: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM quote_approval_receipts WHERE work_item_id=$1")
            .bind(&revision.quote_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(receipts, 1);
    let revision = issued(&scope, &actor, "revise-race").await;
    let link = grant(&scope, &actor, &revision, Duration::minutes(30)).await;
    let (a, b) = tokio::time::timeout(std::time::Duration::from_secs(10), async {
        tokio::join!(
            approve_customer_quote(
                &scope,
                &revision.quote_id,
                link.secret.delivery_secret(),
                customer_request(&revision, "race-approve"),
                None
            ),
            revise_quote(
                &scope,
                &actor,
                &revision.quote_id,
                QuoteRevisionMutation {
                    idempotency_key: "race-revise".into(),
                    expected_version: revision.version,
                    revision_id: revision.revision_id.clone(),
                    snapshot_hash: revision.snapshot_hash.clone(),
                    reason: "Reissue terms".into()
                }
            )
        )
    })
    .await
    .unwrap();
    assert_eq!(usize::from(a.is_ok()) + usize::from(b.is_ok()), 1);
    let revision = issued(&scope, &actor, "cancel-race").await;
    let link = grant(&scope, &actor, &revision, Duration::minutes(30)).await;
    let (a, b) = tokio::time::timeout(std::time::Duration::from_secs(10), async {
        tokio::join!(
            approve_customer_quote(
                &scope,
                &revision.quote_id,
                link.secret.delivery_secret(),
                customer_request(&revision, "race-cancel-approve"),
                None
            ),
            cancel_sales_work(
                &pool,
                &actor,
                &revision.quote_id,
                SalesWorkTransition {
                    expected_version: revision.version
                }
            )
        )
    })
    .await
    .unwrap();
    assert_eq!(usize::from(a.is_ok()) + usize::from(b.is_ok()), 1);
    assert_eq!(operational_posting_counts(&pool).await, before);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator-scheduled owned Docker DB; cargo test live_tests_quote_approval -- --ignored --test-threads=1"]
async fn live_tests_quote_approval_rechecks_expiry_after_waiting_for_work_lock() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let actor = fixture(&pool).await;
    let scope = QuoteBusinessScope {
        business_id: "business-a",
        pool: &pool,
    };
    let revision = issued(&scope, &actor, "expiry").await;
    let link = grant(&scope, &actor, &revision, Duration::milliseconds(500)).await;
    let mut held = pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM sales_work_items WHERE id=$1 FOR UPDATE")
        .bind(&revision.quote_id)
        .fetch_one(&mut *held)
        .await
        .unwrap();
    let task_pool = pool.clone();
    let quote = revision.quote_id.clone();
    let token = link.secret.delivery_secret().to_string();
    let request = customer_request(&revision, "expiry-after-lock");
    let task = tokio::spawn(async move {
        let scope = QuoteBusinessScope {
            business_id: "business-a",
            pool: &task_pool,
        };
        approve_customer_quote(&scope, &quote, &token, request, None).await
    });
    let wait = (link.expires_at - Utc::now()).to_std().unwrap_or_default()
        + std::time::Duration::from_millis(100);
    tokio::time::sleep(wait).await;
    held.commit().await.unwrap();
    let error = tokio::time::timeout(std::time::Duration::from_secs(10), task)
        .await
        .unwrap()
        .unwrap()
        .unwrap_err();
    assert_eq!(error.code, "quote_link_unavailable");
    let work = get_sales_work(&pool, &revision.quote_id).await.unwrap();
    assert_eq!(work.status, "issued");
    let receipts: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM quote_approval_receipts WHERE work_item_id=$1")
            .bind(&revision.quote_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(receipts, 0);
}

fn decline_request(revision: &QuoteRevisionView, key: &str, reason: &str) -> CustomerQuoteDecline {
    CustomerQuoteDecline {
        idempotency_key: key.into(),
        expected_version: revision.version,
        revision_id: revision.revision_id.clone(),
        snapshot_hash: revision.snapshot_hash.clone(),
        recipient_email: "customer@example.com".into(),
        reason: Some(reason.into()),
    }
}

async fn scoped_grant(
    scope: &QuoteBusinessScope<'_>,
    actor: &str,
    revision: &QuoteRevisionView,
    grant_scope: QuoteGrantScope,
    ttl: Duration,
) -> PreparedQuoteGrant {
    let mut tx = scope.pool.begin().await.unwrap();
    let result = prepare_quote_grant_tx(
        &mut tx,
        scope,
        actor,
        &revision.quote_id,
        &QuoteGrantRequest {
            expected_version: revision.version,
            revision_id: revision.revision_id.clone(),
            snapshot_hash: revision.snapshot_hash.clone(),
            recipient_email: "customer@example.com".into(),
            scope: grant_scope,
            expires_at: Utc::now() + ttl,
        },
    )
    .await
    .unwrap();
    tx.commit().await.unwrap();
    result
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator-scheduled owned Docker DB; cargo test live_tests_quote_approval -- --ignored --test-threads=1"]
async fn live_tests_quote_approval_customer_decline_revise_and_guards() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let actor = fixture(&pool).await;
    let scope = QuoteBusinessScope {
        business_id: "business-a",
        pool: &pool,
    };
    let before = operational_posting_counts(&pool).await;
    let revision = issued(&scope, &actor, "decline").await;
    let link = grant(&scope, &actor, &revision, Duration::minutes(30)).await;
    let token = link.secret.delivery_secret().to_string();

    // Public view carries the frozen business identity; later settings edits
    // never change an issued revision.
    sqlx::query("UPDATE shop_settings SET shop_name='Renamed Shop',business_address='New address',business_phone='99990000',business_email='new@example.com' WHERE id=1")
        .execute(&pool)
        .await
        .unwrap();
    let pending = view_customer_quote(&scope, &revision.quote_id, &token)
        .await
        .unwrap();
    assert_eq!(pending.state, QuoteRevisionState::Pending);
    assert!(pending.declined_at.is_none());
    let issuer = &pending.render_document.issuer;
    assert_eq!(issuer.name.as_deref(), Some("Frozen Shop"));
    assert_eq!(issuer.address.as_deref(), Some("Frozen shop address"));
    assert_eq!(issuer.phone.as_deref(), Some("11112222"));
    assert_eq!(issuer.email.as_deref(), Some("shop@example.com"));
    let public_json = serde_json::to_value(&pending).unwrap();
    assert!(public_json.get("declined_at").is_none());
    assert!(!public_json.to_string().contains("Renamed Shop"));

    // Bounds are checked before any write.
    assert_eq!(
        decline_customer_quote(
            &scope,
            &revision.quote_id,
            &token,
            decline_request(&revision, "too-long", &"x".repeat(1001)),
            None,
        )
        .await
        .unwrap_err()
        .code,
        "validation_failed"
    );
    let receipt = decline_customer_quote(
        &scope,
        &revision.quote_id,
        &token,
        decline_request(&revision, "decline-1", "Found a better price"),
        Some("Test Browser"),
    )
    .await
    .unwrap();
    assert_eq!(receipt.version, revision.version + 1);
    assert_eq!(receipt.revision_id, revision.revision_id);
    let replay = decline_customer_quote(
        &scope,
        &revision.quote_id,
        &token,
        decline_request(&revision, "decline-1", "Found a better price"),
        Some("Test Browser"),
    )
    .await
    .unwrap();
    assert_eq!(replay, receipt);
    assert_eq!(
        decline_customer_quote(
            &scope,
            &revision.quote_id,
            &token,
            decline_request(&revision, "decline-1", "Changed my mind"),
            None,
        )
        .await
        .unwrap_err()
        .code,
        "idempotency_mismatch"
    );
    // A fresh key against the now-declined revision is a state conflict.
    let mut stale = decline_request(&revision, "decline-2", "Again");
    stale.expected_version = receipt.version;
    assert_eq!(
        decline_customer_quote(&scope, &revision.quote_id, &token, stale, None)
            .await
            .unwrap_err()
            .code,
        "quote_revision_conflict"
    );

    // Customer view shows the decline time only; staff view carries the reason.
    let declined = view_customer_quote(&scope, &revision.quote_id, &token)
        .await
        .unwrap();
    assert_eq!(declined.state, QuoteRevisionState::Declined);
    assert_eq!(declined.version, receipt.version);
    assert_eq!(
        declined.declined_at.as_deref(),
        Some(receipt.declined_at.as_str())
    );
    let declined_json = serde_json::to_value(&declined).unwrap();
    assert_eq!(declined_json["state"], "declined");
    assert!(!declined_json.to_string().contains("Found a better price"));
    let staff = get_current_quote_revision(&scope, &revision.quote_id)
        .await
        .unwrap();
    assert_eq!(staff.state, QuoteRevisionState::Declined);
    let decline_view = staff.decline.clone().unwrap();
    assert_eq!(decline_view.reason.as_deref(), Some("Found a better price"));
    assert_eq!(decline_view.recipient_email, "customer@example.com");
    assert_eq!(decline_view.declined_at, receipt.declined_at);
    let staff_pending = get_quote_revision_tx(
        &mut pool.begin().await.unwrap(),
        &scope,
        &revision.quote_id,
        &revision.revision_id,
    )
    .await
    .unwrap();
    assert_eq!(staff_pending.state, QuoteRevisionState::Declined);
    let work = get_sales_work(&pool, &revision.quote_id).await.unwrap();
    assert_eq!(work.status, "issued");
    let summaries = crate::domain::sales_work::list_sales_work_page(
        &pool,
        None,
        Some("quotation"),
        None,
        None,
        50,
    )
    .await
    .unwrap();
    let summary = summaries
        .items
        .iter()
        .find(|item| item.id == revision.quote_id)
        .unwrap();
    assert_eq!(summary.quote_state.as_deref(), Some("declined"));
    let audit: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM audit_events WHERE action='quote.decline' AND entity_id=$1 AND actor_user_id IS NULL",
    )
    .bind(&revision.quote_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audit, 1);

    // Decline then approve conflicts for customer and staff; delivery stops.
    let mut approve = customer_request(&revision, "approve-after-decline");
    approve.expected_version = receipt.version;
    assert_eq!(
        approve_customer_quote(&scope, &revision.quote_id, &token, approve, None)
            .await
            .unwrap_err()
            .code,
        "quote_revision_conflict"
    );
    assert_eq!(
        approve_staff_quote(
            &scope,
            &actor,
            &revision.quote_id,
            StaffQuoteApprove {
                idempotency_key: "staff-after-decline".into(),
                expected_version: receipt.version,
                revision_id: revision.revision_id.clone(),
                snapshot_hash: revision.snapshot_hash.clone(),
                reason: "Phone approval".into(),
            },
        )
        .await
        .unwrap_err()
        .code,
        "quote_revision_conflict"
    );
    let mut tx = pool.begin().await.unwrap();
    assert!(
        !quote_delivery_eligible_tx(
            &mut tx,
            scope.business_id,
            &revision.quote_id,
            &revision.revision_id,
            &revision.snapshot_hash,
            &link.grant_id,
            "customer@example.com"
        )
        .await
        .unwrap()
    );
    tx.rollback().await.unwrap();

    // Ordinary SQL guards: declined is terminal and decline evidence immutable.
    for sql in [
        "UPDATE quote_revisions SET state='pending' WHERE id=$1",
        "UPDATE quote_revisions SET state='accepted' WHERE id=$1",
        "UPDATE quote_decline_receipts SET reason='edited' WHERE revision_id=$1",
        "DELETE FROM quote_decline_receipts WHERE revision_id=$1",
    ] {
        assert!(
            sqlx::query(sql)
                .bind(&revision.revision_id)
                .execute(&pool)
                .await
                .is_err(),
            "{sql}"
        );
    }

    // Staff may revise a declined revision: it stays declined, grants revoke,
    // and the work returns to draft for a new issue.
    let revised = revise_quote(
        &scope,
        &actor,
        &revision.quote_id,
        QuoteRevisionMutation {
            idempotency_key: "revise-declined".into(),
            expected_version: receipt.version,
            revision_id: revision.revision_id.clone(),
            snapshot_hash: revision.snapshot_hash.clone(),
            reason: "Customer asked for a lower price".into(),
        },
    )
    .await
    .unwrap();
    assert_eq!(revised.status, "draft");
    assert_eq!(revised.version, receipt.version + 1);
    let state: String = sqlx::query_scalar("SELECT state FROM quote_revisions WHERE id=$1")
        .bind(&revision.revision_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(state, "declined");
    assert_eq!(
        view_customer_quote(&scope, &revision.quote_id, &token)
            .await
            .unwrap_err()
            .code,
        "quote_link_unavailable"
    );
    let history = get_quote_revision_tx(
        &mut pool.begin().await.unwrap(),
        &scope,
        &revision.quote_id,
        &revision.revision_id,
    )
    .await
    .unwrap();
    assert_eq!(
        history.decline.unwrap().reason.as_deref(),
        Some("Found a better price")
    );

    // Approve then decline also conflicts.
    let approved = issued(&scope, &actor, "approve-first").await;
    let approved_link = grant(&scope, &actor, &approved, Duration::minutes(30)).await;
    approve_customer_quote(
        &scope,
        &approved.quote_id,
        approved_link.secret.delivery_secret(),
        customer_request(&approved, "approve-first"),
        None,
    )
    .await
    .unwrap();
    let mut late = decline_request(&approved, "decline-after-approve", "Too late");
    late.expected_version = approved.version + 1;
    assert_eq!(
        decline_customer_quote(
            &scope,
            &approved.quote_id,
            approved_link.secret.delivery_secret(),
            late,
            None,
        )
        .await
        .unwrap_err()
        .code,
        "quote_revision_conflict"
    );

    // View-scope and expired links cannot decline.
    let viewable = issued(&scope, &actor, "view-scope").await;
    let view_link = scoped_grant(
        &scope,
        &actor,
        &viewable,
        QuoteGrantScope::View,
        Duration::minutes(30),
    )
    .await;
    assert_eq!(
        decline_customer_quote(
            &scope,
            &viewable.quote_id,
            view_link.secret.delivery_secret(),
            decline_request(&viewable, "view-decline", "No"),
            None,
        )
        .await
        .unwrap_err()
        .code,
        "quote_link_unavailable"
    );
    let short = scoped_grant(
        &scope,
        &actor,
        &viewable,
        QuoteGrantScope::Approve,
        Duration::milliseconds(300),
    )
    .await;
    tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    assert_eq!(
        decline_customer_quote(
            &scope,
            &viewable.quote_id,
            short.secret.delivery_secret(),
            decline_request(&viewable, "expired-decline", "No"),
            None,
        )
        .await
        .unwrap_err()
        .code,
        "quote_link_unavailable"
    );
    let receipts: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM quote_decline_receipts WHERE work_item_id=$1")
            .bind(&viewable.quote_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(receipts, 0);
    assert_eq!(operational_posting_counts(&pool).await, before);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator-scheduled owned Docker DB; cargo test live_tests_quote_approval -- --ignored --test-threads=1"]
async fn live_tests_quote_approval_draft_keeps_offer_and_issue_uses_it() {
    use crate::domain::sales_work::{SalesWorkUpdate, update_sales_work};

    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let actor = fixture(&pool).await;
    let scope = QuoteBusinessScope {
        business_id: "business-a",
        pool: &pool,
    };
    // An active accessory with no unit can be quoted, as it can be sold.
    sqlx::raw_sql(
        "INSERT INTO products(id,name) VALUES('offer-product','Offer cable');
         INSERT INTO variants(id,product_id,sku,name,tracking_mode,condition_default,base_selling_price)
         VALUES('offer-cable','offer-product','OFFER-1','Offer cable','quantity','new',5.00)",
    )
    .execute(&pool)
    .await
    .unwrap();
    let valid_until = (Utc::now() + Duration::days(5))
        .with_timezone(&chrono::FixedOffset::east_opt(3 * 3600).unwrap())
        .date_naive();
    let line = |kind: &str| SalesWorkLineWrite {
        id: None,
        kind: kind.into(),
        device_id: None,
        variant_id: (kind == "accessory").then(|| "offer-cable".into()),
        service_id: (kind == "service").then(|| "quote-service".into()),
        quantity: Some("1".into()),
        unit_price: if kind == "service" { "21.00" } else { "5.00" }.into(),
        pack_version_id: None,
    };
    let create = |key: &str, valid: Option<String>| SalesWorkCreate {
        appearance: None,
        title: None,
        idempotency_key: key.into(),
        kind: "quotation".into(),
        party_id: Some("quote-customer".into()),
        memo: None,
        warranty_policy_id: None,
        valid_until: valid,
        terms: Some("Draft terms\nline two".into()),
        customer_reference: Some("PO-DRAFT".into()),
        lines: vec![line("service"), line("accessory")],
    };

    let bad_day = create_sales_work(
        &pool,
        &actor,
        true,
        create("offer-bad", Some("soon".into())),
    )
    .await
    .unwrap_err();
    assert_eq!(bad_day.code, "validation_failed");
    let mut bad_terms = create("offer-bad-terms", None);
    bad_terms.terms = Some("bell\u{7}".into());
    assert_eq!(
        create_sales_work(&pool, &actor, true, bad_terms)
            .await
            .unwrap_err()
            .code,
        "validation_failed"
    );

    let draft = create_sales_work(
        &pool,
        &actor,
        true,
        create("offer-create", Some(valid_until.to_string())),
    )
    .await
    .unwrap();
    assert_eq!(
        draft.valid_until.as_deref(),
        Some(valid_until.to_string().as_str())
    );
    assert_eq!(draft.terms.as_deref(), Some("Draft terms\nline two"));
    assert_eq!(draft.customer_reference.as_deref(), Some("PO-DRAFT"));
    assert_eq!(draft.lines[1].base_unit_symbol, None);

    // A missing offer field keeps its value; null clears it.
    let update = |version: i32, reference: Option<Option<String>>| SalesWorkUpdate {
        appearance: None,
        title: None,
        expected_version: version,
        kind: "quotation".into(),
        party_id: Some("quote-customer".into()),
        memo: None,
        warranty_policy_id: None,
        valid_until: None,
        terms: None,
        customer_reference: reference,
        lines: draft
            .lines
            .iter()
            .map(|saved| SalesWorkLineWrite {
                id: Some(saved.id.clone()),
                ..line(if saved.service_id.is_some() {
                    "service"
                } else {
                    "accessory"
                })
            })
            .collect(),
    };
    let kept = update_sales_work(&pool, &actor, true, &draft.id, update(draft.version, None))
        .await
        .unwrap();
    assert_eq!(kept.customer_reference.as_deref(), Some("PO-DRAFT"));
    assert_eq!(kept.valid_until, draft.valid_until);
    let cleared = update_sales_work(
        &pool,
        &actor,
        true,
        &draft.id,
        update(kept.version, Some(None)),
    )
    .await
    .unwrap();
    assert_eq!(cleared.customer_reference, None);
    assert_eq!(cleared.terms.as_deref(), Some("Draft terms\nline two"));
    let referenced = update_sales_work(
        &pool,
        &actor,
        true,
        &draft.id,
        update(cleared.version, Some(Some("PO-SAVED".into()))),
    )
    .await
    .unwrap();
    assert_eq!(referenced.customer_reference.as_deref(), Some("PO-SAVED"));

    // Issue without an offer in the request uses the saved draft offer.
    let revision = issue_quote_revision(
        &scope,
        &actor,
        &draft.id,
        QuoteIssueRequest {
            idempotency_key: "offer-issue".into(),
            expected_version: referenced.version,
            revalidation_token: referenced.revalidation_token.clone(),
            price_action: "keep".into(),
            expires_at: None,
            terms: None,
            customer_reference: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(
        revision.snapshot.terms.as_deref(),
        Some("Draft terms\nline two")
    );
    assert_eq!(
        revision.snapshot.customer_reference.as_deref(),
        Some("PO-SAVED")
    );
    let expected_expiry = valid_until
        .and_hms_opt(23, 59, 0)
        .unwrap()
        .and_local_timezone(chrono::FixedOffset::east_opt(3 * 3600).unwrap())
        .unwrap()
        .with_timezone(&Utc);
    assert_eq!(
        DateTime::parse_from_rfc3339(&revision.expires_at)
            .unwrap()
            .with_timezone(&Utc),
        expected_expiry
    );

    // With no Valid until day anywhere, issue asks for one.
    let undated = create_sales_work(&pool, &actor, true, create("offer-undated", None))
        .await
        .unwrap();
    let missing = issue_quote_revision(
        &scope,
        &actor,
        &undated.id,
        QuoteIssueRequest {
            idempotency_key: "offer-undated-issue".into(),
            expected_version: undated.version,
            revalidation_token: undated.revalidation_token.clone(),
            price_action: "keep".into(),
            expires_at: None,
            terms: None,
            customer_reference: None,
        },
    )
    .await
    .unwrap_err();
    assert_eq!(missing.code, "validation_failed");

    // Empty draft offer fields still issue when the request brings the day.
    sqlx::query("UPDATE sales_work_items SET terms=NULL,customer_reference=NULL WHERE id=$1")
        .bind(&undated.id)
        .execute(&pool)
        .await
        .unwrap();
    let blank = issue_quote_revision(
        &scope,
        &actor,
        &undated.id,
        QuoteIssueRequest {
            idempotency_key: "offer-blank-issue".into(),
            expected_version: undated.version,
            revalidation_token: undated.revalidation_token.clone(),
            price_action: "keep".into(),
            expires_at: Some(Utc::now() + Duration::days(2)),
            terms: None,
            customer_reference: None,
        },
    )
    .await
    .unwrap();
    // No saved terms: the snapshot uses the customer's payment terms wording.
    assert_eq!(
        blank.snapshot.terms.as_deref(),
        Some("Payment due within 30 days after invoice posting.")
    );
    assert_eq!(blank.snapshot.customer_reference, None);

    // Reopening clears a Valid until day that has already ended and keeps
    // one that is still running.
    let reopen = |revision: &QuoteRevisionView, key: &str| QuoteRevisionMutation {
        idempotency_key: key.into(),
        expected_version: revision.version,
        revision_id: revision.revision_id.clone(),
        snapshot_hash: revision.snapshot_hash.clone(),
        reason: "Customer asked for changes".into(),
    };
    sqlx::query("UPDATE sales_work_items SET valid_until=DATE '2026-01-02' WHERE id=$1")
        .bind(&undated.id)
        .execute(&pool)
        .await
        .unwrap();
    revise_quote(
        &scope,
        &actor,
        &undated.id,
        reopen(&blank, "offer-reopen-past"),
    )
    .await
    .unwrap();
    let reopened = get_sales_work(&pool, &undated.id).await.unwrap();
    assert_eq!(reopened.status, "draft");
    assert_eq!(reopened.valid_until, None);
    revise_quote(
        &scope,
        &actor,
        &draft.id,
        reopen(&revision, "offer-reopen-future"),
    )
    .await
    .unwrap();
    let kept_day = get_sales_work(&pool, &draft.id).await.unwrap();
    assert_eq!(
        kept_day.valid_until.as_deref(),
        Some(valid_until.to_string().as_str())
    );
}

fn share_request(
    revision: &QuoteRevisionView,
    key: &str,
    channel: QuoteShareChannel,
    expires_at: DateTime<Utc>,
) -> QuoteShareRequest {
    QuoteShareRequest {
        idempotency_key: key.into(),
        expected_version: revision.version,
        snapshot_hash: revision.snapshot_hash.clone(),
        channel,
        expires_at,
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator-scheduled owned Docker DB; cargo test live_tests_quote_approval -- --ignored --test-threads=1"]
async fn live_tests_quote_approval_shared_view_links() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let actor = fixture(&pool).await;
    let scope = QuoteBusinessScope {
        business_id: "business-a",
        pool: &pool,
    };
    let app_url = "https://app.example.test";
    let revision = issued(&scope, &actor, "share").await;
    let expires_at = Utc::now() + Duration::minutes(30);

    // Email is never a shared channel, and the link needs a trusted origin.
    assert_eq!(
        share_quote_link(
            &scope,
            &actor,
            &revision.quote_id,
            &revision.revision_id,
            share_request(
                &revision,
                "share-email",
                QuoteShareChannel::Email,
                expires_at
            ),
            app_url,
        )
        .await
        .unwrap_err()
        .code,
        "validation_failed"
    );
    assert!(
        share_quote_link(
            &scope,
            &actor,
            &revision.quote_id,
            &revision.revision_id,
            share_request(
                &revision,
                "share-no-origin",
                QuoteShareChannel::Link,
                expires_at
            ),
            "not a url",
        )
        .await
        .is_err()
    );

    let shared = share_quote_link(
        &scope,
        &actor,
        &revision.quote_id,
        &revision.revision_id,
        share_request(
            &revision,
            "share-1",
            QuoteShareChannel::Whatsapp,
            expires_at,
        ),
        app_url,
    )
    .await
    .unwrap();
    assert!(!shared.replayed);
    assert_eq!(shared.link.channel, QuoteShareChannel::Whatsapp);
    assert_eq!(shared.link.scope, QuoteGrantScope::View);
    assert_eq!(shared.link.state, "active");
    assert!(shared.link.recipient_email.is_none());
    let url = shared.url.clone().unwrap();
    let prefix = format!("{app_url}/quotes/business-a/{}#token=", revision.quote_id);
    let token = url.strip_prefix(&prefix).unwrap().to_string();

    // An exact replay returns the same link without its secret; a changed
    // body under the same key is refused.
    let replay = share_quote_link(
        &scope,
        &actor,
        &revision.quote_id,
        &revision.revision_id,
        share_request(
            &revision,
            "share-1",
            QuoteShareChannel::Whatsapp,
            expires_at,
        ),
        app_url,
    )
    .await
    .unwrap();
    assert!(replay.replayed);
    assert!(replay.url.is_none());
    assert_eq!(replay.link.id, shared.link.id);
    assert_eq!(
        share_quote_link(
            &scope,
            &actor,
            &revision.quote_id,
            &revision.revision_id,
            share_request(&revision, "share-1", QuoteShareChannel::Link, expires_at),
            app_url,
        )
        .await
        .unwrap_err()
        .code,
        "idempotency_mismatch"
    );

    // The view link reads the quote but cannot accept or decline it.
    let view = view_customer_quote(&scope, &revision.quote_id, &token)
        .await
        .unwrap();
    assert!(!view.can_respond);
    assert!(view.recipient_email.is_none());
    assert_eq!(view.state, QuoteRevisionState::Pending);
    assert_eq!(
        approve_customer_quote(
            &scope,
            &revision.quote_id,
            &token,
            customer_request(&revision, "shared-approve"),
            None,
        )
        .await
        .unwrap_err()
        .code,
        "quote_link_unavailable"
    );
    assert_eq!(
        decline_customer_quote(
            &scope,
            &revision.quote_id,
            &token,
            decline_request(&revision, "shared-decline", "No"),
            None,
        )
        .await
        .unwrap_err()
        .code,
        "quote_link_unavailable"
    );

    // An emailed approve link still responds and keeps its channel.
    let emailed = grant(&scope, &actor, &revision, Duration::minutes(30)).await;
    let emailed_view =
        view_customer_quote(&scope, &revision.quote_id, emailed.secret.delivery_secret())
            .await
            .unwrap();
    assert!(emailed_view.can_respond);
    assert_eq!(
        emailed_view.recipient_email.as_deref(),
        Some("customer@example.com")
    );

    let links = list_quote_links(&scope, &revision.quote_id).await.unwrap();
    assert_eq!(links.len(), 2);
    assert_eq!(links[0].id, emailed.grant_id);
    assert_eq!(links[0].channel, QuoteShareChannel::Email);
    assert_eq!(links[0].scope, QuoteGrantScope::Approve);
    assert_eq!(links[1].id, shared.link.id);
    assert_eq!(links[1].channel, QuoteShareChannel::Whatsapp);
    assert!(links[1].created_by_name.is_some());

    // History names the WhatsApp share; the emailed grant shows only as its
    // delivery, never as a second event.
    let activity = crate::domain::document_activity::quote_activity(
        &pool,
        &revision.quote_id,
        crate::auth::extract::Role::Owner,
    )
    .await
    .unwrap();
    let shared_events: Vec<_> = activity
        .iter()
        .filter(|event| event.kind == "link_shared")
        .collect();
    assert_eq!(shared_events.len(), 1);
    assert_eq!(shared_events[0].label, "Shared on WhatsApp");
    assert_eq!(
        shared_events[0].detail.as_deref(),
        Some(format!("Revision {}", revision.revision_number).as_str())
    );

    // The database refuses an approve or emailed binding on a shared channel.
    for (scope_value, email) in [("approve", None), ("view", Some("customer@example.com"))] {
        let error = sqlx::query("INSERT INTO quote_resource_grants(id,token_hash,business_id,work_item_id,revision_id,snapshot_hash,recipient_email,scope,channel,expires_at,created_by_user_id) VALUES($1,$2,'business-a',$3,$4,$5,$6,$7,'whatsapp',clock_timestamp()+interval '10 minutes',$8)")
            .bind(crate::ids::new_id()).bind("b".repeat(64)).bind(&revision.quote_id).bind(&revision.revision_id)
            .bind(&revision.snapshot_hash).bind(email).bind(scope_value).bind(&actor)
            .execute(&pool).await.unwrap_err();
        assert!(
            error
                .to_string()
                .contains("quote_resource_grants_channel_binding_check")
        );
    }
    assert!(
        sqlx::query("UPDATE quote_resource_grants SET channel='link' WHERE id=$1")
            .bind(&shared.link.id)
            .execute(&pool)
            .await
            .is_err()
    );

    // Revoking the shared link closes it.
    let current = get_current_quote_revision(&scope, &revision.quote_id)
        .await
        .unwrap();
    revoke_quote_grant(
        &scope,
        &actor,
        &revision.quote_id,
        &shared.link.id,
        QuoteRevisionMutation {
            idempotency_key: "revoke-shared".into(),
            expected_version: current.version,
            revision_id: revision.revision_id.clone(),
            snapshot_hash: revision.snapshot_hash.clone(),
            reason: "Sent to the wrong chat".into(),
        },
    )
    .await
    .unwrap();
    assert_eq!(
        view_customer_quote(&scope, &revision.quote_id, &token)
            .await
            .unwrap_err()
            .code,
        "quote_link_unavailable"
    );
    let links = list_quote_links(&scope, &revision.quote_id).await.unwrap();
    assert_eq!(links[1].state, "revoked");

    // An accepted quote's link still opens, so staff still see it as active
    // and can revoke it.
    let current = get_current_quote_revision(&scope, &revision.quote_id)
        .await
        .unwrap();
    approve_customer_quote(
        &scope,
        &revision.quote_id,
        emailed.secret.delivery_secret(),
        customer_request(&current, "emailed-approve"),
        None,
    )
    .await
    .unwrap();
    let accepted =
        view_customer_quote(&scope, &revision.quote_id, emailed.secret.delivery_secret())
            .await
            .unwrap();
    assert_eq!(accepted.state, QuoteRevisionState::Accepted);
    let links = list_quote_links(&scope, &revision.quote_id).await.unwrap();
    assert_eq!(links[0].id, emailed.grant_id);
    assert_eq!(links[0].state, "active");
}
