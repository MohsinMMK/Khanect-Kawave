use super::contract::*;
use super::reminders::*;
use super::render::*;
use super::transport::*;
use std::sync::Arc;

pub(super) fn fixture() -> RenderSnapshot {
    RenderSnapshot {
        business_id: "business_alpha".into(),
        document_id: "document_alpha".into(),
        snapshot_version: 1,
        snapshot_checksum: "a".repeat(64),
        identity_provenance: "recorded_at_issue".into(),
        document_number: "INV-000001".into(),
        document_label: "Invoice".into(),
        counterparty_label: "Customer".into(),
        document_state: "Posted".into(),
        issued_on: "2026-10-02".into(),
        currency: "QAR".into(),
        business_name: "Khanect Kawave".into(),
        business_identity: vec!["Doha, Qatar".into()],
        customer_name: None,
        customer_identity: vec![],
        references: vec![DisplayFact {
            label: "PO reference".into(),
            value: "PO-001".into(),
        }],
        terms: vec![DisplayFact {
            label: "Due date".into(),
            value: "2026-11-01".into(),
        }],
        lines: vec![RenderLine {
            description: "Accessory العربية <script>alert(1)</script>".into(),
            identity: vec!["SKU <&>".into()],
            quantity: "1.2500".into(),
            unit_price: "17.31".into(),
            amount: "20.01".into(),
            discount: None,
        }],
        totals: vec![
            DisplayFact {
                label: "Gross".into(),
                value: "21.64".into(),
            },
            DisplayFact {
                label: "Discount".into(),
                value: "1.63".into(),
            },
            DisplayFact {
                label: "Total QAR".into(),
                value: "20.01".into(),
            },
        ],
        payment_at_posting: vec![
            DisplayFact {
                label: "Recorded payment".into(),
                value: "5.01".into(),
            },
            DisplayFact {
                label: "On account at posting".into(),
                value: "15.00".into(),
            },
        ],
        customer_note: Some("Thank you".into()),
        transaction_date: None,
        transaction_date_source: None,
        issuer_presentation: None,
        service: Vec::new(),
        title: None,
        appearance: None,
        prepared_by: None,
        headline: None,
        meta: Vec::new(),
    }
}
pub(super) fn selection() -> ArtifactSelection {
    ArtifactSelection {
        template: Template::Detailed,
        template_version: 1,
        paper: Paper::A4,
    }
}
pub(super) fn fake_pdf() -> Vec<u8> {
    b"%PDF-1.4\nsynthetic fixture only\n%%EOF\n".to_vec()
}
#[test]
fn preserves_supplied_financial_strings_without_recomputation() {
    let html = render_html(&fixture(), &selection()).unwrap();
    for value in ["1.2500", "17.31", "20.01", "21.64", "1.63", "5.01", "15.00"] {
        assert!(html.contains(value));
    }
    assert!(!html.contains("21.6375"));
    assert!(html.contains("Historical recorded amounts"));
}
#[test]
fn escapes_text_and_retains_unicode() {
    let html = render_html(&fixture(), &selection()).unwrap();
    assert!(html.contains("العربية"));
    assert!(html.contains("&lt;script&gt;"));
    assert!(!html.contains("<script>alert"));
    assert!(html.contains("img-src 'none'"));
    assert!(html.contains("connect-src 'none'"));
}
#[test]
fn simple_and_detailed_papers_share_snapshot() {
    for paper in [Paper::A4, Paper::A5, Paper::Thermal] {
        for template in [Template::Simple, Template::Detailed] {
            let html = render_html(
                &fixture(),
                &ArtifactSelection {
                    paper,
                    template,
                    ..selection()
                },
            )
            .unwrap();
            assert!(html.contains("Walk-in customer"));
            assert!(html.contains("20.01"));
            assert_eq!(html.contains("PO-001"), template == Template::Detailed);
            assert_eq!(
                html.contains("Math.ceil(document.body.scrollHeight"),
                paper == Paper::Thermal
            );
        }
    }
}
#[test]
fn long_content_stays_text_and_has_repeating_headers() {
    let mut snapshot = fixture();
    snapshot.lines = vec![snapshot.lines[0].clone(); 300];
    snapshot.lines[0].description = "Unicode العربية 🛍 & <>".repeat(200);
    let html = render_html(&snapshot, &selection()).unwrap();
    assert!(html.contains("display:table-header-group"));
    assert_eq!(html.matches("<tr><td>").count(), 300);
    assert!(!html.contains("<>"));
}
#[test]
fn artifact_key_binds_all_identity_dimensions() {
    let snapshot = fixture();
    let selected = selection();
    let hash = checksum(&fake_pdf());
    let original = super::artifact::storage_key(&snapshot, &selected, &hash).unwrap();
    let mut another = snapshot.clone();
    another.business_id = "business_beta".into();
    assert_ne!(
        original,
        super::artifact::storage_key(&another, &selected, &hash).unwrap()
    );
    another = snapshot.clone();
    another.document_id = "document_beta".into();
    assert_ne!(
        original,
        super::artifact::storage_key(&another, &selected, &hash).unwrap()
    );
    another = snapshot.clone();
    another.snapshot_version = 2;
    assert_ne!(
        original,
        super::artifact::storage_key(&another, &selected, &hash).unwrap()
    );
    for variant in [
        ArtifactSelection {
            template: Template::Simple,
            ..selected.clone()
        },
        ArtifactSelection {
            paper: Paper::A5,
            ..selected.clone()
        },
    ] {
        assert_ne!(
            original,
            super::artifact::storage_key(&snapshot, &variant, &hash).unwrap()
        );
    }
    assert!(!original.contains(&snapshot.document_number));
}
#[test]
fn path_and_email_injection_rejected() {
    let mut snapshot = fixture();
    snapshot.business_id = "../other".into();
    assert!(snapshot.validate().is_err());
    for email in [
        "a@example.invalid\r\nBcc: x@example.invalid",
        "a@example.invalid,b@example.invalid",
        "a@@example.invalid",
        " a@example.invalid",
        "a@.invalid",
    ] {
        assert!(
            RecipientSnapshot {
                email: email.into(),
                display_name: None
            }
            .validate()
            .is_err()
        );
    }
    assert!(
        RecipientSnapshot {
            email: "staff+receipt@example.invalid".into(),
            display_name: Some("Customer العربية".into())
        }
        .validate()
        .is_ok()
    );
}
#[test]
fn attachment_corruption_or_missing_pdf_is_rejected() {
    let pdf = fake_pdf();
    let hash = checksum(&pdf);
    assert!(VerifiedAttachment::new("invoice.pdf".into(), pdf.clone(), &hash).is_ok());
    assert!(VerifiedAttachment::new("invoice.pdf".into(), pdf.clone(), &"0".repeat(64)).is_err());
    assert!(VerifiedAttachment::new("../invoice.pdf".into(), pdf, &hash).is_err());
    assert!(verify_pdf(b"").is_err());
}
pub(super) fn message() -> DocumentMessage {
    let pdf = fake_pdf();
    let hash = checksum(&pdf);
    DocumentMessage {
        business_id: "shop-1".into(),
        dedupe_key: "delivery_key_123".into(),
        recipient: RecipientSnapshot {
            email: "customer@example.invalid".into(),
            display_name: None,
        },
        subject: "Invoice العربية".into(),
        text: "Document INV-000001".into(),
        attachment: VerifiedAttachment::new("invoice.pdf".into(), pdf, &hash).unwrap(),
    }
}
#[test]
fn mime_has_required_pdf_and_utf8_encoded_headers() {
    let mime = String::from_utf8(LocalSpoolTransport::mime(&message()).unwrap()).unwrap();
    assert!(mime.contains("multipart/mixed"));
    assert!(mime.contains("application/pdf"));
    assert!(mime.contains("Subject: =?UTF-8?B?"));
    assert!(mime.contains("filename=\"invoice.pdf\""));
}
#[tokio::test]
async fn local_capture_is_idempotent_and_does_not_claim_receipt() {
    let dir = std::env::temp_dir().join(format!(
        "kawave-spool-test-{}",
        uuid::Uuid::new_v4().simple()
    ));
    let transport = LocalSpoolTransport::new(dir.clone(), true).unwrap();
    let mut job = message();
    assert_eq!(
        transport.send(&job).await.unwrap(),
        TransportOutcome::LocalCaptured
    );
    assert_eq!(
        transport.send(&job).await.unwrap(),
        TransportOutcome::LocalCaptured
    );
    job.text = "different content".into();
    assert!(transport.send(&job).await.is_err());
    std::fs::remove_dir_all(dir).unwrap();
}
#[tokio::test]
async fn disabled_transport_fails_closed() {
    assert!(matches!(
        DisabledTransport.send(&message()).await.unwrap(),
        TransportOutcome::Rejected {
            code: "transport_disabled"
        }
    ));
}
#[test]
fn local_capture_requires_server_local_configuration() {
    assert!(
        LocalSpoolTransport::new(std::env::temp_dir().join("not-created-kawave-test"), false)
            .is_err()
    );
}
#[test]
fn uncertain_accepted_and_bounced_are_not_retryable() {
    for state in [
        DeliveryStatus::Uncertain,
        DeliveryStatus::ProviderAccepted,
        DeliveryStatus::DeliveredConfirmed,
        DeliveryStatus::Bounced,
        DeliveryStatus::Suppressed,
    ] {
        assert!(!state.can_retry());
    }
    assert!(DeliveryStatus::Failed.can_retry());
    assert_eq!(backoff_seconds(0), 30);
    assert_eq!(backoff_seconds(99), 3600);
}
#[test]
fn reminders_require_authorization_and_fresh_positive_customer_ar() {
    let now = chrono::Utc::now();
    let mut eligibility = ReminderEligibility {
        enabled: false,
        audience_authorized: true,
        cadence_authorized: true,
        is_customer_ar: true,
        posted: true,
        due_at: Some(now),
        has_positive_residual: true,
        disputed: false,
        reversed_or_cancelled: false,
        recipient_suppressed: false,
        current_occurrence_exists: false,
        next_allowed_at: None,
    };
    assert_eq!(eligibility.evaluate(now), ReminderDecision::Disabled);
    eligibility.enabled = true;
    assert_eq!(eligibility.evaluate(now), ReminderDecision::Eligible);
    eligibility.has_positive_residual = false;
    assert_eq!(eligibility.evaluate(now), ReminderDecision::Paid);
    eligibility.has_positive_residual = true;
    eligibility.disputed = true;
    assert_eq!(eligibility.evaluate(now), ReminderDecision::Disputed);
    eligibility.disputed = false;
    eligibility.is_customer_ar = false;
    assert_eq!(eligibility.evaluate(now), ReminderDecision::Inapplicable);
    eligibility.is_customer_ar = true;
    eligibility.due_at = None;
    assert_eq!(eligibility.evaluate(now), ReminderDecision::NotDue);
}
#[test]
fn renderer_configuration_is_explicit_and_bounded() {
    assert!(ChromeRenderer::new("chrome".into(), std::time::Duration::from_secs(10)).is_err());
}
#[test]
#[ignore = "coordinator scheduled real renderer/PDF inspection"]
fn chrome_renders_real_pdf() {
    // This synchronous test owns its subscriber; no global logger or request data.
    let subscriber = tracing_subscriber::fmt()
        .with_max_level(tracing::Level::DEBUG)
        .with_target(false)
        .with_ansi(false)
        .without_time()
        .with_writer(std::io::stderr)
        .finish();
    let _guard = tracing::subscriber::set_default(subscriber);
    let executable = std::env::var_os("KHANECT_DOCUMENT_RENDERER_EXECUTABLE")
        .expect("explicit Chrome executable");
    let renderer = Arc::new(
        ChromeRenderer::new(executable.into(), std::time::Duration::from_secs(30)).unwrap(),
    );
    let directory = std::env::var_os("KHANECT_DOCUMENT_PDF_EVIDENCE_DIR")
        .expect("owned PDF evidence directory");
    std::fs::create_dir_all(&directory).unwrap();
    for source in [
        include_str!("fixtures/a4-simple-walkin.json"),
        include_str!("fixtures/a4-detailed-b2b.json"),
        include_str!("fixtures/a5-simple-supplier.json"),
        include_str!("fixtures/a5-detailed-credit-long.json"),
        include_str!("fixtures/thermal-simple-walkin.json"),
        include_str!("fixtures/thermal-detailed-unicode-long.json"),
        include_str!("fixtures/a4-simple-explicit-date.json"),
        include_str!("fixtures/a4-detailed-explicit-date.json"),
        include_str!("fixtures/a5-detailed-server-date.json"),
        include_str!("fixtures/thermal-simple-explicit-date.json"),
    ] {
        let case: serde_json::Value = serde_json::from_str(source).unwrap();
        let document: crate::domain::ledger::document_snapshot::RenderDocument =
            serde_json::from_value(case["document"].clone()).unwrap();
        let selection: ArtifactSelection =
            serde_json::from_value(case["selection"].clone()).unwrap();
        let snapshot =
            super::snapshot_adapter::from_render_document("business_alpha", &document).unwrap();
        assert_eq!(
            snapshot.snapshot_checksum,
            case["expected"]["canonical_sha256"].as_str().unwrap()
        );
        assert_eq!(
            snapshot.totals.last().unwrap().value,
            case["expected"]["total"].as_str().unwrap()
        );
        let html = render_html(&snapshot, &selection).unwrap();
        let name = case["name"].as_str().unwrap();
        println!("Rendering owned PDF fixture: {name}");
        std::fs::write(
            std::path::Path::new(&directory).join(format!("{name}.html")),
            &html,
        )
        .unwrap();
        let pdf = renderer
            .render(&html)
            .unwrap_or_else(|error| panic!("Owned PDF fixture {name} failed: {error:?}"));
        let path = std::path::Path::new(&directory).join(format!("{name}.pdf"));
        std::fs::write(path, pdf).unwrap();
    }
}

#[test]
fn canonical_s2_fixture_hash_and_amounts_are_preserved() {
    let document: crate::domain::ledger::document_snapshot::RenderDocument =
        serde_json::from_str(include_str!("fixtures/render_document_v1.json")).unwrap();
    let snapshot =
        super::snapshot_adapter::from_render_document("legacy-public", &document).unwrap();
    assert_eq!(
        snapshot.snapshot_checksum,
        "dc3e959b2f02d7e7dbe60cbdde11641d576e61602ecfd0932c4792ebc699f801"
    );
    assert_eq!(snapshot.lines[0].quantity, "3.0000");
    assert_eq!(snapshot.lines[0].unit_price, "0.01");
    assert_eq!(snapshot.lines[0].amount, "0.02");
    assert_eq!(snapshot.totals.last().unwrap().value, "0.02");
    let html = render_html(&snapshot, &selection()).unwrap();
    assert!(html.contains("Fixture customer"));
    assert!(html.contains("KW-SI-00000001"));
}
#[test]
fn legacy_identity_and_missing_net_are_explicit_without_master_fallback() {
    let mut document: crate::domain::ledger::document_snapshot::RenderDocument =
        serde_json::from_str(include_str!("fixtures/render_document_v1.json")).unwrap();
    document.snapshot_version = 0;
    document.identity_provenance =
        crate::domain::ledger::document_snapshot::IdentityProvenance::LegacyUnknown;
    document.issuer.name = None;
    document.customer = None;
    document.lines[0].net_amount = None;
    let snapshot =
        super::snapshot_adapter::from_render_document("legacy-public", &document).unwrap();
    assert_eq!(snapshot.snapshot_version, 0);
    assert_eq!(snapshot.lines[0].amount, "0.03");
    assert!(
        snapshot.lines[0]
            .identity
            .iter()
            .any(|value| value.contains("net line entitlement unavailable"))
    );
    let html = render_html(&snapshot, &selection()).unwrap();
    assert!(html.contains("Historical issuer identity unavailable"));
    assert!(html.contains("Historical party identity unavailable"));
    assert!(html.contains("legacy_unknown"));
    assert!(!html.contains("Walk-in customer"));
}
#[test]
fn supplier_purchase_is_separate_and_noncommercial_records_rejected() {
    let mut document: crate::domain::ledger::document_snapshot::RenderDocument =
        serde_json::from_str(include_str!("fixtures/render_document_v1.json")).unwrap();
    document.document_type = "supplier_purchase".into();
    let snapshot =
        super::snapshot_adapter::from_render_document("legacy-public", &document).unwrap();
    assert_eq!(snapshot.counterparty_label, "Supplier");
    assert_eq!(snapshot.document_label, "Supplier bill");
    document.document_type = "stock_adjustment".into();
    assert!(super::snapshot_adapter::from_render_document("legacy-public", &document).is_err());
}

#[test]
fn quote_notification_uses_shared_encryption_and_context_binding() {
    use super::sealed_notification::*;
    let key = [7_u8; 32];
    let snapshot = fixture();
    let recipient = RecipientSnapshot {
        email: "fixture@example.invalid".into(),
        display_name: None,
    };
    let body = SecretNotificationBody {
        subject: "Quotation approval".into(),
        text: "Approval capability https://example.invalid/quote#secret-fixture-token".into(),
    };
    assert!(!format!("{body:?}").contains("secret-fixture-token"));
    let expires = chrono::Utc::now() + chrono::Duration::hours(1);
    let sealed =
        seal_quote_notification(&key, &snapshot, &recipient, "grant_alpha", 1, expires, body)
            .unwrap();
    assert!(!sealed.envelope.contains("secret-fixture-token"));
    assert!(!format!("{sealed:?}").contains("secret-fixture-token"));
    let now = chrono::Utc::now();
    let delivery = DeliveryView {
        id: sealed.delivery_id.clone(),
        document_id: snapshot.document_id.clone(),
        snapshot_version: 1,
        snapshot_checksum: snapshot.snapshot_checksum.clone(),
        artifact_id: None,
        recipient,
        version: 1,
        status: DeliveryStatus::Queued,
        attempts: 0,
        max_attempts: 8,
        retry_at: Some(now),
        provider_message_id: None,
        provider_accepted_at: None,
        delivered_confirmed_at: None,
        local_captured_at: None,
        last_error_code: None,
        created_at: now,
        updated_at: now,
    };
    let mut claim = super::repository::Claim {
        delivery,
        business_id: snapshot.business_id.clone(),
        actor_id: "actor_alpha".into(),
        owner: "worker_alpha".into(),
        claim_version: 1,
        snapshot,
        selection: selection(),
        purpose: "quote_approval".into(),
        grant_id: Some(sealed.grant_id),
        quote_revision: Some(sealed.revision),
        sealed_notification: Some(sealed.envelope),
    };
    assert!(
        open_quote_notification(&key, &claim, expires, now)
            .unwrap()
            .text
            .contains("secret-fixture-token")
    );
    assert!(open_quote_notification(&[8_u8; 32], &claim, expires, now).is_err());
    claim.business_id = "business_beta".into();
    assert!(open_quote_notification(&key, &claim, expires, now).is_err());
    claim.business_id = "business_alpha".into();
    claim.quote_revision = Some(2);
    assert!(open_quote_notification(&key, &claim, expires, now).is_err());
    claim.quote_revision = Some(1);
    assert!(
        open_quote_notification(&key, &claim, expires + chrono::Duration::seconds(1), now).is_err()
    );
    assert!(
        open_quote_notification(&key, &claim, expires, now + chrono::Duration::hours(2)).is_err()
    );
}

#[test]
fn container_renderer_requires_pinned_image_and_keeps_os_limits() {
    use super::container_renderer::ContainerRenderer;
    let executable = std::env::current_exe().unwrap();
    assert!(
        ContainerRenderer::new(
            executable.clone(),
            "renderer:latest".into(),
            std::time::Duration::from_secs(30),
            501,
            20
        )
        .is_err()
    );
    assert!(
        ContainerRenderer::new(
            executable.clone(),
            format!("renderer@sha256:{}", "a".repeat(64)),
            std::time::Duration::from_secs(30),
            0,
            20
        )
        .is_err()
    );
    let renderer = ContainerRenderer::new(
        executable,
        format!("renderer@sha256:{}", "a".repeat(64)),
        std::time::Duration::from_secs(30),
        501,
        20,
    )
    .unwrap();
    let args: Vec<String> = renderer
        .arguments(
            std::path::Path::new("/tmp/owned-fixture"),
            "kawave-render-fixture",
        )
        .into_iter()
        .map(|value| value.into_string().unwrap())
        .collect();
    for flag in [
        "--network=none",
        "--memory=512m",
        "--memory-swap=512m",
        "--cpus=1",
        "--pids-limit=96",
        "--pull=never",
        "--read-only",
        "--security-opt=no-new-privileges",
        "--cap-drop=ALL",
        "--entrypoint=/usr/bin/timeout",
        "--kill-after=2s",
    ] {
        assert!(args.iter().any(|value| value == flag));
    }
    assert!(!args.iter().any(|value| value == "--no-sandbox"
        || value == "--privileged"
        || value == "--network=host"));
    assert!(
        args.iter()
            .any(|value| value == "--mount=type=bind,src=/tmp/owned-fixture/document.html,dst=/work/document.html,readonly")
    );
}
#[test]
fn six_pdf_fixtures_keep_exact_canonical_financial_facts() {
    for source in [
        include_str!("fixtures/a4-simple-walkin.json"),
        include_str!("fixtures/a4-detailed-b2b.json"),
        include_str!("fixtures/a5-simple-supplier.json"),
        include_str!("fixtures/a5-detailed-credit-long.json"),
        include_str!("fixtures/thermal-simple-walkin.json"),
        include_str!("fixtures/thermal-detailed-unicode-long.json"),
    ] {
        let case: serde_json::Value = serde_json::from_str(source).unwrap();
        let document: crate::domain::ledger::document_snapshot::RenderDocument =
            serde_json::from_value(case["document"].clone()).unwrap();
        let snapshot =
            super::snapshot_adapter::from_render_document("business_alpha", &document).unwrap();
        assert_eq!(
            snapshot.snapshot_checksum,
            case["expected"]["canonical_sha256"].as_str().unwrap()
        );
        assert_eq!(snapshot.lines[0].amount, "0.02");
        assert_eq!(snapshot.lines[0].unit_price, "0.01");
        assert_eq!(snapshot.lines[0].quantity, "3.0000");
        assert_eq!(snapshot.totals.last().unwrap().value, "0.02");
        assert_eq!(
            snapshot.payment_at_posting[0].value,
            case["expected"]["original_on_account"].as_str().unwrap()
        );
        let selection: ArtifactSelection =
            serde_json::from_value(case["selection"].clone()).unwrap();
        let html = render_html(&snapshot, &selection).unwrap();
        assert!(html.contains("font/ttf;base64,"));
        assert!(!html.contains("src=\"https://"));
    }
}

#[test]
fn provider_response_requires_message_id_and_quarantines_ambiguity() {
    use super::provider_transport::classify_response;
    assert!(matches!(
        classify_response(200, br#"{"id":"49a3999c-0ce1-4ea6-ab68-afcd6dc2e794"}"#),
        TransportOutcome::Accepted { .. }
    ));
    for body in [
        br#"{}"#.as_slice(),
        br#"{"id":""}"#,
        br#"{"id":"bad\r\nid"}"#,
        b"accepted but truncated",
    ] {
        assert!(matches!(
            classify_response(200, body),
            TransportOutcome::Uncertain { .. }
        ));
    }
    for status in [302, 408, 409, 500, 502, 503, 504] {
        assert!(matches!(
            classify_response(status, b""),
            TransportOutcome::Uncertain { .. }
        ));
    }
    assert!(matches!(
        classify_response(429, b""),
        TransportOutcome::RetryableBeforeAcceptance { .. }
    ));
    for status in [400, 401, 403, 404, 413, 422] {
        assert!(matches!(
            classify_response(status, b""),
            TransportOutcome::Rejected { .. }
        ));
    }
    assert!(matches!(
        classify_response(200, &vec![b' '; 16385]),
        TransportOutcome::Uncertain { .. }
    ));
}
#[test]
fn mutated_attachment_filename_cannot_inject_mime_headers() {
    let mut message = message();
    message.attachment.filename = "document.pdf\r\nBcc: unknown@example.invalid".into();
    assert!(message.validate().is_err());
    assert!(LocalSpoolTransport::mime(&message).is_err());
}

#[test]
fn account_only_receipt_uses_recorded_total_without_an_invoice_item_table() {
    let mut document: crate::domain::ledger::document_snapshot::RenderDocument =
        serde_json::from_str(include_str!("fixtures/render_document_v1.json")).unwrap();
    document.document_type = "customer_deposit".into();
    document.lines[0].line_kind = "account".into();
    let snapshot =
        super::snapshot_adapter::from_render_document("business_alpha", &document).unwrap();
    assert!(snapshot.lines.is_empty());
    assert_eq!(snapshot.document_label, "Customer deposit");
    let html = render_html(&snapshot, &selection()).unwrap();
    assert!(!html.contains("<table>"));
    assert!(!html.contains("<th>Item</th>"));
    assert!(html.contains("Total QAR"));
    assert!(html.contains("0.02"));
}

#[test]
fn accepted_offer_terms_reference_and_business_binding_are_preserved() {
    use crate::domain::ledger::document_snapshot::{RenderAcceptedOffer, RenderDocument};
    let mut document: RenderDocument =
        serde_json::from_str(include_str!("fixtures/render_document_v1.json")).unwrap();
    let original =
        super::snapshot_adapter::from_render_document("business_alpha", &document).unwrap();
    document.accepted_offer = Some(RenderAcceptedOffer {
        business_id: "business_alpha".into(),
        quote_id: "quote_frozen".into(),
        revision_id: "revision_frozen".into(),
        snapshot_hash: "a".repeat(64),
        offered_terms: Some("Agreed Arabic العربية text; deliver after approval".into()),
        customer_reference: Some("PO<&>-42".into()),
        payment_terms_days: Some(30),
    });
    let snapshot =
        super::snapshot_adapter::from_render_document("business_alpha", &document).unwrap();
    assert_eq!(snapshot.totals, original.totals);
    assert_ne!(snapshot.snapshot_checksum, original.snapshot_checksum);
    assert!(
        snapshot
            .terms
            .iter()
            .any(|fact| fact.label == "Accepted offer terms"
                && fact.value == "Agreed Arabic العربية text; deliver after approval")
    );
    assert!(
        snapshot
            .references
            .iter()
            .any(|fact| fact.label == "Accepted customer reference" && fact.value == "PO<&>-42")
    );
    for template in [Template::Simple, Template::Detailed] {
        let html = render_html(
            &snapshot,
            &ArtifactSelection {
                template,
                ..selection()
            },
        )
        .unwrap();
        assert_eq!(
            html.contains("PO&lt;&amp;&gt;-42"),
            template == Template::Detailed
        );
        assert_eq!(
            html.contains("Agreed Arabic العربية text; deliver after approval"),
            template == Template::Detailed
        );
        assert_eq!(
            html.contains("Accepted payment terms (days)"),
            template == Template::Detailed
        );
    }
    assert!(matches!(
        super::snapshot_adapter::from_render_document("business_other", &document),
        Err(DeliveryError::Forbidden)
    ));
}

#[test]
fn sale_presentation_reference_and_notes_reach_the_detailed_invoice() {
    use crate::domain::ledger::document_snapshot::{RenderDocument, RenderPresentation};
    let mut document: RenderDocument =
        serde_json::from_str(include_str!("fixtures/render_document_v1.json")).unwrap();
    let original =
        super::snapshot_adapter::from_render_document("business_alpha", &document).unwrap();
    assert!(
        !original
            .references
            .iter()
            .any(|fact| fact.label == "Customer reference" || fact.label == "Notes")
    );
    document.presentation = Some(RenderPresentation {
        customer_reference: Some("PO<&>-77".into()),
        customer_notes: Some("Deliver to gate 2.\nملاحظة".into()),
    });
    let snapshot =
        super::snapshot_adapter::from_render_document("business_alpha", &document).unwrap();
    assert_eq!(snapshot.totals, original.totals);
    assert_ne!(snapshot.snapshot_checksum, original.snapshot_checksum);
    assert!(
        snapshot
            .references
            .iter()
            .any(|fact| fact.label == "Customer reference" && fact.value == "PO<&>-77")
    );
    assert!(
        snapshot
            .references
            .iter()
            .any(|fact| fact.label == "Notes" && fact.value == "Deliver to gate 2.\nملاحظة")
    );
    let detailed = render_html(
        &snapshot,
        &ArtifactSelection {
            template: Template::Detailed,
            ..selection()
        },
    )
    .unwrap();
    assert!(detailed.contains("PO&lt;&amp;&gt;-77"));
    assert!(detailed.contains("Deliver to gate 2.\nملاحظة"));
    document.presentation = Some(RenderPresentation {
        customer_reference: None,
        customer_notes: Some("Only notes".into()),
    });
    let notes_only =
        super::snapshot_adapter::from_render_document("business_alpha", &document).unwrap();
    assert!(
        !notes_only
            .references
            .iter()
            .any(|fact| fact.label == "Customer reference")
    );
}

#[test]
fn quotation_templates_keep_identity_terms_validity_and_reference() {
    let mut snapshot = fixture();
    snapshot.document_label = "Quotation".into();
    snapshot.customer_name = Some("Frozen quote customer".into());
    snapshot.business_identity = vec![
        "Legal name: Frozen quote issuer LLC".into(),
        "Contact name: Recorded quote issuer contact".into(),
        "Frozen quote issuer address\nDoha, Qatar".into(),
        "+974 4000 0000".into(),
        "quote-issuer@example.invalid".into(),
    ];
    snapshot.customer_identity = vec![
        "Legal name: Frozen quote customer LLC".into(),
        "Contact name: Recorded quote customer contact".into(),
        "Frozen quote customer address".into(),
        "+974 5000 0000".into(),
        "quote-customer@example.invalid".into(),
    ];
    snapshot.terms = vec![
        DisplayFact {
            label: "Terms".into(),
            value: "Exact offered line one\nExact offered line two".into(),
        },
        DisplayFact {
            label: "Valid until".into(),
            value: "2026-11-01".into(),
        },
    ];
    snapshot.references = vec![DisplayFact {
        label: "Customer reference".into(),
        value: "PO-QUOTE-42".into(),
    }];
    let frozen_hash = request_hash(&snapshot).unwrap();
    for paper in [Paper::A4, Paper::A5, Paper::Thermal] {
        for template in [Template::Simple, Template::Detailed] {
            let html = render_html(
                &snapshot,
                &ArtifactSelection {
                    template,
                    paper,
                    template_version: 1,
                },
            )
            .unwrap();
            let body = html.split_once("</head>").unwrap().1;
            for value in snapshot
                .business_identity
                .iter()
                .chain(&snapshot.customer_identity)
            {
                assert!(
                    body.contains(&escape_html(value)),
                    "quotation identity hidden: {value}"
                );
            }
            for value in [
                "Frozen quote customer",
                "Exact offered line one\nExact offered line two",
                "2026-11-01",
                "PO-QUOTE-42",
                "20.01",
            ] {
                assert!(
                    body.contains(value),
                    "quotation frozen fact hidden: {value}"
                );
            }
            assert!(body.contains("white-space:pre-wrap") || html.contains("white-space:pre-wrap"));
            assert_eq!(request_hash(&snapshot).unwrap(), frozen_hash);
        }
    }
}

#[test]
fn frozen_optional_party_profile_is_displayed_and_legacy_walkin_stays_optional() {
    use crate::domain::ledger::document_snapshot::{RenderDocument, render_document_sha256};
    let case: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/a4-detailed-b2b.json")).unwrap();
    let document: RenderDocument = serde_json::from_value(case["document"].clone()).unwrap();
    let before = render_document_sha256(&document).unwrap();
    let snapshot =
        super::snapshot_adapter::from_render_document("business_alpha", &document).unwrap();
    assert_eq!(snapshot.snapshot_checksum, before);
    assert_eq!(
        snapshot.snapshot_checksum,
        case["expected"]["canonical_sha256"].as_str().unwrap()
    );
    for template in [Template::Simple, Template::Detailed] {
        for paper in [Paper::A4, Paper::A5, Paper::Thermal] {
            let html = render_html(
                &snapshot,
                &ArtifactSelection {
                    template,
                    paper,
                    template_version: 1,
                },
            )
            .unwrap();
            assert_eq!(
                html.contains("Legal name: Frozen shop trading LLC"),
                template == Template::Detailed
            );
            assert_eq!(
                html.contains("Contact name: Recorded shop contact"),
                template == Template::Detailed
            );
            assert_eq!(
                html.contains("Legal name: Frozen customer trading &lt;&amp;&gt; LLC"),
                template == Template::Detailed
            );
            assert_eq!(
                html.contains("Contact name: Recorded customer contact"),
                template == Template::Detailed
            );
            assert_eq!(
                html.contains("Frozen address line one\nRecorded Doha address line two"),
                template == Template::Detailed
            );
            assert_eq!(
                html.contains("<p class=\"note\" dir=\"auto\">Frozen address line one"),
                template == Template::Detailed
            );
            assert!(html.contains("white-space:pre-wrap"));
        }
    }
    assert_eq!(before, render_document_sha256(&document).unwrap());
    let mut legacy: RenderDocument =
        serde_json::from_str(include_str!("fixtures/render_document_v1.json")).unwrap();
    assert!(legacy.issuer.legal_name.is_none());
    assert!(legacy.customer.as_ref().unwrap().contact_name.is_none());
    let legacy_snapshot =
        super::snapshot_adapter::from_render_document("business_alpha", &legacy).unwrap();
    let html = render_html(&legacy_snapshot, &selection()).unwrap();
    assert!(!html.contains("Legal name:"));
    assert!(!html.contains("Contact name:"));
    legacy.customer = None;
    legacy.party_id = None;
    let walkin = super::snapshot_adapter::from_render_document("business_alpha", &legacy).unwrap();
    let html = render_html(&walkin, &selection()).unwrap();
    assert!(html.contains("Walk-in customer"));
    assert!(!html.contains("Legal name:"));
    assert!(!html.contains("Contact name:"));
}

#[test]
fn simple_receipt_and_detailed_invoice_follow_browser_visibility_fixture() {
    use crate::domain::ledger::document_snapshot::{RenderDocument, render_document_sha256};
    // S6's browser companion consumes these same canonical/visibility fixtures.
    // Do not duplicate current party data or compare recomputed monetary values.
    let policy: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/template-visibility-v1.json")).unwrap();
    let case: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/a4-detailed-b2b.json")).unwrap();
    let document: RenderDocument = serde_json::from_value(case["document"].clone()).unwrap();
    let checksum = render_document_sha256(&document).unwrap();
    let snapshot =
        super::snapshot_adapter::from_render_document("business_alpha", &document).unwrap();
    assert_eq!(snapshot.snapshot_checksum, checksum);
    for paper in [Paper::A4, Paper::A5, Paper::Thermal] {
        for template in [Template::Simple, Template::Detailed] {
            let html = render_html(
                &snapshot,
                &ArtifactSelection {
                    paper,
                    template,
                    template_version: 1,
                },
            )
            .unwrap();
            let body = html.split_once("</head>").unwrap().1;
            for phrase in policy["visible_both"].as_array().unwrap() {
                assert!(
                    body.contains(&escape_html(phrase.as_str().unwrap())),
                    "missing common fact {phrase}"
                );
            }
            for phrase in policy["detailed_only"].as_array().unwrap() {
                assert_eq!(
                    body.contains(&escape_html(phrase.as_str().unwrap())),
                    template == Template::Detailed,
                    "identity/detail visibility differs from browser policy for {phrase}"
                );
            }
            assert!(body.contains("3.0000"));
            assert!(body.contains("Unit price QAR 0.01"));
            assert!(body.contains("Subtotal QAR"));
            assert!(body.contains("Total QAR"));
            assert_eq!(
                snapshot.totals.last().unwrap().value,
                document.amounts.total
            );
            assert_eq!(
                snapshot.payment_at_posting[0].value,
                document.original_on_account
            );
            assert_eq!(snapshot.snapshot_checksum, checksum);
        }
    }
    assert_eq!(render_document_sha256(&document).unwrap(), checksum);
}

#[test]
fn simple_non_sales_documents_keep_existing_identity_presentation() {
    let mut snapshot = fixture();
    snapshot.customer_identity = vec!["Recorded other-document contact".into()];
    for kind in ["Supplier bill", "Credit note", "Customer receipt"] {
        snapshot.document_label = kind.into();
        for paper in [Paper::A4, Paper::A5, Paper::Thermal] {
            let html = render_html(
                &snapshot,
                &ArtifactSelection {
                    template: Template::Simple,
                    paper,
                    template_version: 1,
                },
            )
            .unwrap();
            let body = html.split_once("</head>").unwrap().1;
            assert!(body.contains("Doha, Qatar"));
            assert!(body.contains("Recorded other-document contact"));
            assert!(body.contains("20.01"));
        }
    }
}

#[test]
fn frozen_transaction_date_preserves_actual_issue_time_and_financial_facts() {
    use crate::domain::ledger::document_snapshot::{RenderDocument, render_document_sha256};
    let old: RenderDocument =
        serde_json::from_str(include_str!("fixtures/render_document_v1.json")).unwrap();
    let dated: RenderDocument = serde_json::from_str(include_str!(
        "fixtures/render_document_v1_transaction_date.json"
    ))
    .unwrap();
    let old_snapshot =
        super::snapshot_adapter::from_render_document("business_alpha", &old).unwrap();
    let snapshot = super::snapshot_adapter::from_render_document("business_alpha", &dated).unwrap();
    assert_eq!(snapshot.transaction_date.as_deref(), Some("2026-06-01"));
    assert_eq!(
        snapshot.transaction_date_source.as_deref(),
        Some("explicit")
    );
    assert_eq!(snapshot.issued_on, "2026-10-02T12:00:00+00:00");
    assert_eq!(snapshot.issued_on, old_snapshot.issued_on);
    assert_eq!(snapshot.lines, old_snapshot.lines);
    assert_eq!(snapshot.totals, old_snapshot.totals);
    assert_eq!(snapshot.payment_at_posting, old_snapshot.payment_at_posting);
    assert_eq!(snapshot.terms, old_snapshot.terms);
    assert_eq!(dated.amounts, old.amounts);
    assert_eq!(dated.terms, old.terms);
    assert_eq!(
        snapshot.snapshot_checksum,
        render_document_sha256(&dated).unwrap()
    );
    assert_ne!(snapshot.snapshot_checksum, old_snapshot.snapshot_checksum);
    let sealed = request_hash(&snapshot).unwrap();
    for paper in [Paper::A4, Paper::A5, Paper::Thermal] {
        for template in [Template::Simple, Template::Detailed] {
            let html = render_html(
                &snapshot,
                &ArtifactSelection {
                    paper,
                    template,
                    template_version: 1,
                },
            )
            .unwrap();
            let body = html.split_once("</head>").unwrap().1;
            assert!(
                body.contains("Transaction date: <time datetime=\"2026-06-01\">2026-06-01</time>")
            );
            assert!(
                body.contains(
                    "Issued / recorded at</p><p dir=\"auto\">2026-10-02T12:00:00+00:00</p>"
                )
            );
            assert!(!body.contains("Transaction date not recorded"));
            assert!(!body.contains("2026-06-01T00:00"));
            assert!(body.contains("0.02"));
        }
    }
    assert_eq!(request_hash(&snapshot).unwrap(), sealed);
    let json = serde_json::to_value(&snapshot).unwrap();
    assert!(json.get("backdate_reason").is_none());
    assert!(json.get("transaction_sequence").is_none());
}

#[test]
fn absent_and_null_dates_preserve_legacy_render_input_and_document_hashes() {
    use crate::domain::ledger::document_snapshot::{RenderDocument, render_document_sha256};
    let raw = include_str!("fixtures/render_snapshot_v1_legacy.json");
    let snapshot: RenderSnapshot = serde_json::from_str(raw).unwrap();
    assert_eq!(snapshot, fixture());
    assert_eq!(
        request_hash(&snapshot).unwrap(),
        include_str!("fixtures/render_snapshot_v1_legacy.sha256").trim()
    );
    let mut null: serde_json::Value = serde_json::from_str(raw).unwrap();
    null["transaction_date"] = serde_json::Value::Null;
    null["transaction_date_source"] = serde_json::Value::Null;
    let null_snapshot: RenderSnapshot = serde_json::from_value(null).unwrap();
    assert_eq!(
        request_hash(&snapshot).unwrap(),
        request_hash(&null_snapshot).unwrap()
    );
    let json = serde_json::to_value(&snapshot).unwrap();
    assert!(json.get("transaction_date").is_none());
    assert!(json.get("transaction_date_source").is_none());
    let old: RenderDocument =
        serde_json::from_str(include_str!("fixtures/render_document_v1.json")).unwrap();
    assert_eq!(
        render_document_sha256(&old).unwrap(),
        "dc3e959b2f02d7e7dbe60cbdde11641d576e61602ecfd0932c4792ebc699f801"
    );
    let legacy = super::snapshot_adapter::from_render_document("business_alpha", &old).unwrap();
    assert!(legacy.transaction_date.is_none());
    assert!(legacy.transaction_date_source.is_none());
    for template in [Template::Simple, Template::Detailed] {
        let html = render_html(
            &legacy,
            &ArtifactSelection {
                template,
                ..selection()
            },
        )
        .unwrap();
        let body = html.split_once("</head>").unwrap().1;
        assert!(body.contains("Transaction date not recorded; issue/record time shown."));
        assert!(
            body.contains("Issued / recorded at</p><p dir=\"auto\">2026-10-02T12:00:00+00:00</p>")
        );
        assert!(!body.contains("<time datetime="));
    }
}

#[test]
fn render_dates_require_valid_calendar_provenance_and_economic_scope() {
    let mut snapshot = fixture();
    for (date, source) in [
        (Some("2026-02-30"), Some("explicit")),
        (Some("2026-6-01"), Some("explicit")),
        (Some("2026-06-01T00:00:00"), Some("explicit")),
        (Some("2026-06-01"), Some("legacy_recorded")),
        (Some("2026-06-01"), None),
        (None, Some("server_today")),
    ] {
        snapshot.transaction_date = date.map(str::to_owned);
        snapshot.transaction_date_source = source.map(str::to_owned);
        assert!(snapshot.validate().is_err());
    }
    snapshot.transaction_date = Some("2026-10-02".into());
    snapshot.transaction_date_source = Some("server_today".into());
    snapshot.validate().unwrap();
    let html = render_html(&snapshot, &selection()).unwrap();
    assert!(html.contains("Transaction date: <time datetime=\"2026-10-02\">2026-10-02</time>"));
    snapshot.snapshot_version = 0;
    assert!(snapshot.validate().is_err());
    snapshot.snapshot_version = 1;
    snapshot.document_label = "Quotation".into();
    assert!(snapshot.validate().is_err());
    snapshot.transaction_date = None;
    snapshot.transaction_date_source = None;
    for template in [Template::Simple, Template::Detailed] {
        let html = render_html(
            &snapshot,
            &ArtifactSelection {
                template,
                ..selection()
            },
        )
        .unwrap();
        let body = html.split_once("</head>").unwrap().1;
        assert!(!body.contains("Transaction date"));
        assert!(body.contains("Issued / recorded at"));
    }
}

#[test]
fn dated_pdf_fixtures_preserve_canonical_inputs_and_actual_recording_time() {
    use crate::domain::ledger::document_snapshot::{RenderDocument, render_document_sha256};
    for source in [
        include_str!("fixtures/a4-simple-explicit-date.json"),
        include_str!("fixtures/a4-detailed-explicit-date.json"),
        include_str!("fixtures/a5-detailed-server-date.json"),
        include_str!("fixtures/thermal-simple-explicit-date.json"),
    ] {
        let case: serde_json::Value = serde_json::from_str(source).unwrap();
        let document: RenderDocument = serde_json::from_value(case["document"].clone()).unwrap();
        let selection: ArtifactSelection =
            serde_json::from_value(case["selection"].clone()).unwrap();
        let snapshot =
            super::snapshot_adapter::from_render_document("business_alpha", &document).unwrap();
        assert_eq!(
            snapshot.snapshot_checksum,
            case["expected"]["canonical_sha256"].as_str().unwrap()
        );
        assert_eq!(
            snapshot.snapshot_checksum,
            render_document_sha256(&document).unwrap()
        );
        assert_eq!(snapshot.transaction_date, document.transaction_date);
        assert_eq!(
            snapshot.transaction_date_source,
            document.transaction_date_source
        );
        assert_eq!(snapshot.issued_on, "2026-10-02T12:00:00+00:00");
        assert_eq!(snapshot.lines[0].amount, "0.02");
        assert_eq!(snapshot.totals.last().unwrap().value, "0.02");
        let html = render_html(&snapshot, &selection).unwrap();
        assert!(html.contains("Issued / recorded at"));
        assert!(html.contains("2026-10-02T12:00:00+00:00"));
    }
}
