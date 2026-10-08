//! Staff line discounts and invoice terms overrides (0081) in delivery facts
//! and rendered documents. Lines without a discount render byte-for-byte as
//! before; the amount column stays the frozen net entitlement.
use std::sync::Arc;

use super::contract::*;
use super::render::*;
use super::tests::{fixture, selection};
use crate::domain::ledger::document_snapshot::{RenderDocument, render_document_sha256};

fn fixture_document() -> RenderDocument {
    serde_json::from_str(include_str!("fixtures/render_document_v1.json")).unwrap()
}

#[test]
fn line_discount_is_an_optional_canonical_extension_of_render_lines() {
    let document = fixture_document();
    let digest = render_document_sha256(&document).unwrap();
    assert_eq!(
        digest,
        include_str!("fixtures/render_document_v1.sha256").trim()
    );
    let json = serde_json::to_value(&document).unwrap();
    assert!(json["lines"][0].get("line_discount_amount").is_none());
    assert!(json["lines"][0].get("line_discount_percent").is_none());

    let mut discounted = document.clone();
    discounted.lines[0].line_discount_amount = Some("0.01".into());
    discounted.lines[0].line_discount_percent = Some("33.33".into());
    let json = serde_json::to_value(&discounted).unwrap();
    assert_eq!(json["lines"][0]["line_discount_amount"], "0.01");
    assert_eq!(json["lines"][0]["line_discount_percent"], "33.33");
    assert_ne!(render_document_sha256(&discounted).unwrap(), digest);
    let reparsed: RenderDocument = serde_json::from_value(json).unwrap();
    assert_eq!(reparsed, discounted);
}

#[test]
fn line_discount_and_override_terms_reach_delivery_facts() {
    let mut document = fixture_document();
    let original =
        super::snapshot_adapter::from_render_document("business_alpha", &document).unwrap();
    assert_eq!(original.lines[0].discount, None);
    // Without a discount the delivery snapshot JSON has no `discount` key.
    assert!(
        serde_json::to_value(&original.lines[0])
            .unwrap()
            .get("discount")
            .is_none()
    );

    document.lines[0].line_discount_amount = Some("0.01".into());
    let amount_only =
        super::snapshot_adapter::from_render_document("business_alpha", &document).unwrap();
    assert_eq!(amount_only.lines[0].discount.as_deref(), Some("0.01"));
    assert_eq!(amount_only.lines[0].amount, "0.02");
    document.lines[0].line_discount_percent = Some("33.33".into());
    document.terms.provenance = "invoice_override".into();
    document.terms.payment_terms_days = Some(45);
    document.terms.due_on = Some("2026-11-16".into());
    let snapshot =
        super::snapshot_adapter::from_render_document("business_alpha", &document).unwrap();
    assert_eq!(snapshot.lines[0].discount.as_deref(), Some("0.01 (33.33%)"));
    assert_eq!(snapshot.totals, original.totals);
    for (label, value) in [
        ("Payment terms (days)", "45"),
        ("Due date", "2026-11-16"),
        ("Terms provenance", "invoice_override"),
    ] {
        assert!(
            snapshot
                .terms
                .iter()
                .any(|fact| fact.label == label && fact.value == value),
            "{label}"
        );
    }
}

#[test]
fn rendered_lines_show_the_discount_only_when_frozen() {
    let plain = fixture();
    let mut discounted = fixture();
    discounted.lines[0].discount = Some("2.00 (10.00%)".into());
    for paper in [Paper::A4, Paper::A5, Paper::Thermal] {
        for template in [Template::Detailed, Template::Simple] {
            let selection = ArtifactSelection {
                paper,
                template,
                ..selection()
            };
            let before = render_html(&plain, &selection).unwrap();
            assert!(!before.contains("Line discount"));
            let after = render_html(&discounted, &selection).unwrap();
            assert!(
                after.contains("<p class=\"identity\">Line discount QAR 2.00 (10.00%)</p>"),
                "{paper:?} {template:?}"
            );
            // Only the discount paragraph is added.
            assert_eq!(
                after.replace(
                    "<p class=\"identity\">Line discount QAR 2.00 (10.00%)</p>",
                    ""
                ),
                before
            );
        }
    }
    let mut hostile = fixture();
    hostile.lines[0].discount = Some("<script>".into());
    let html = render_html(&hostile, &selection()).unwrap();
    assert!(html.contains("Line discount QAR &lt;script&gt;"));
}

#[test]
#[ignore = "real renderer: KHANECT_DOCUMENT_RENDERER_EXECUTABLE"]
fn chrome_renders_line_discount_pdf() {
    let executable = std::env::var_os("KHANECT_DOCUMENT_RENDERER_EXECUTABLE")
        .expect("explicit Chrome executable");
    let renderer =
        ChromeRenderer::new(executable.into(), std::time::Duration::from_secs(30)).unwrap();
    let renderer: Arc<dyn PdfRenderer> = Arc::new(renderer);
    let mut snapshot = fixture();
    snapshot.lines[0].discount = Some("2.00 (10.00%)".into());
    for (paper, template) in [
        (Paper::A4, Template::Detailed),
        (Paper::Thermal, Template::Simple),
    ] {
        let html = render_html(
            &snapshot,
            &ArtifactSelection {
                paper,
                template,
                ..selection()
            },
        )
        .unwrap();
        let pdf = renderer.render(&html).unwrap();
        verify_pdf(&pdf).unwrap();
        if let Some(directory) = std::env::var_os("KHANECT_DOCUMENT_PDF_EVIDENCE_DIR") {
            let base = std::path::Path::new(&directory);
            std::fs::create_dir_all(base).unwrap();
            std::fs::write(
                base.join(format!("line-discount-{paper:?}-{template:?}.pdf")),
                &pdf,
            )
            .unwrap();
        }
    }
}
