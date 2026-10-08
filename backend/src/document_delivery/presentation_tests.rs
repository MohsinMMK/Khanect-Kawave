//! Frozen issuer presentation (0079) in rendered documents: logo, payment
//! details, return policy, footer and the Simple-receipt reference flag.
use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::sync::Arc;

use super::contract::*;
use super::render::*;
use super::tests::{fixture, selection};
use crate::domain::ledger::document_snapshot::{
    RenderDocument, RenderIssuerPresentation, RenderLogo, RenderPresentation,
    render_document_sha256,
};

/// A valid 1×1 RGBA PNG.
pub(crate) const PNG_1X1_BASE64: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

fn logo_image() -> LogoImage {
    LogoImage {
        mime: "image/png".into(),
        bytes: STANDARD.decode(PNG_1X1_BASE64).unwrap(),
    }
}

fn presentation(with_logo: bool, receipt_flag: bool) -> RenderIssuerPresentation {
    RenderIssuerPresentation {
        logo: with_logo.then(|| RenderLogo {
            asset_id: "logo_asset_1".into(),
            sha256: checksum(&logo_image().bytes),
            mime: "image/png".into(),
            width: Some(1),
            height: Some(1),
        }),
        payment_details: Some("Bank: QNB\nIBAN QA00 <TEST>".into()),
        footer_text: Some("Thank you for shopping — شكرا".into()),
        return_policy: Some("Returns within 7 days with receipt.".into()),
        receipt_shows_reference_notes: receipt_flag,
    }
}

fn reference_snapshot(presentation: Option<RenderIssuerPresentation>) -> RenderSnapshot {
    let mut snapshot = fixture();
    snapshot.references = vec![
        DisplayFact {
            label: "Customer reference".into(),
            value: "PO-77".into(),
        },
        DisplayFact {
            label: "Notes".into(),
            value: "Deliver to gate 2".into(),
        },
    ];
    snapshot.issuer_presentation = presentation;
    snapshot
}

#[test]
fn presentation_renders_logo_payment_details_policy_and_footer() {
    let snapshot = reference_snapshot(Some(presentation(true, false)));
    let logo = logo_image();
    for paper in [Paper::A4, Paper::A5, Paper::Thermal] {
        for template in [Template::Simple, Template::Detailed] {
            let html = render_html_with_logo(
                &snapshot,
                &ArtifactSelection {
                    paper,
                    template,
                    ..selection()
                },
                Some(&logo),
            )
            .unwrap();
            assert!(html.contains("img-src data:;"));
            assert!(html.contains(&format!(
                "<img class=\"logo\" src=\"data:image/png;base64,{PNG_1X1_BASE64}\" alt=\"\">"
            )));
            assert!(html.contains("<h2>Payment details</h2>"));
            assert!(html.contains("Bank: QNB\nIBAN QA00 &lt;TEST&gt;"));
            assert!(html.contains("<h2>Return policy</h2>"));
            assert!(html.contains("Thank you for shopping — شكرا"));
            assert!(!html.contains("<TEST>"));
        }
    }
}

#[test]
fn unset_presentation_keeps_the_previous_markup() {
    let html = render_html(&fixture(), &selection()).unwrap();
    assert!(html.contains("img-src 'none'"));
    assert!(!html.contains("<img"));
    assert!(!html.contains("Payment details"));
    assert!(!html.contains("Return policy"));
    assert!(html.contains("<footer class=\"footer\"><p>QAR · Non-tax document."));
    // Text-only presentation keeps images blocked.
    let text_only = reference_snapshot(Some(presentation(false, false)));
    let html = render_html(&text_only, &selection()).unwrap();
    assert!(html.contains("img-src 'none'"));
    assert!(html.contains("Payment details"));
}

#[test]
fn simple_receipt_shows_reference_and_notes_only_when_frozen_flag_is_set() {
    let simple = ArtifactSelection {
        template: Template::Simple,
        ..selection()
    };
    let hidden = render_html(&reference_snapshot(None), &simple).unwrap();
    assert!(!hidden.contains("PO-77"));
    assert!(!hidden.contains("Deliver to gate 2"));
    let off = render_html(
        &reference_snapshot(Some(presentation(false, false))),
        &simple,
    )
    .unwrap();
    assert!(!off.contains("PO-77"));
    let on = render_html(
        &reference_snapshot(Some(presentation(false, true))),
        &simple,
    )
    .unwrap();
    assert!(on.contains("PO-77"));
    assert!(on.contains("Deliver to gate 2"));
    // Terms stay hidden on the Simple receipt even with the flag.
    assert!(!on.contains("2026-11-01"));
}

#[test]
fn logo_bytes_must_match_the_frozen_reference() {
    let snapshot = reference_snapshot(Some(presentation(true, false)));
    assert!(matches!(
        render_html(&snapshot, &selection()),
        Err(DeliveryError::Validation(_))
    ));
    let mut tampered = logo_image();
    tampered.bytes.push(0);
    assert!(matches!(
        render_html_with_logo(&snapshot, &selection(), Some(&tampered)),
        Err(DeliveryError::Integrity)
    ));
    let mut wrong_type = logo_image();
    wrong_type.mime = "image/jpeg".into();
    assert!(matches!(
        render_html_with_logo(&snapshot, &selection(), Some(&wrong_type)),
        Err(DeliveryError::Integrity)
    ));
    let no_logo = reference_snapshot(Some(presentation(false, false)));
    assert!(render_html_with_logo(&no_logo, &selection(), Some(&logo_image())).is_err());
}

#[test]
fn snapshot_validation_rejects_unsafe_logo_references() {
    for mutate in [
        (|logo: &mut RenderLogo| logo.mime = "image/svg+xml".into()) as fn(&mut RenderLogo),
        |logo| logo.mime = "text/html".into(),
        |logo| logo.sha256 = "Z".repeat(64),
        |logo| logo.asset_id = "../x".into(),
    ] {
        let mut value = presentation(true, false);
        mutate(value.logo.as_mut().unwrap());
        let snapshot = reference_snapshot(Some(value));
        assert!(snapshot.validate().is_err());
    }
    assert!(
        reference_snapshot(Some(RenderIssuerPresentation::default()))
            .validate()
            .is_err()
    );
}

#[test]
fn canonical_digest_changes_only_when_presentation_is_frozen() {
    let base: RenderDocument =
        serde_json::from_str(include_str!("../domain/fixtures/render_document_v1.json")).unwrap();
    let unchanged = render_document_sha256(&base).unwrap();
    assert!(
        !serde_json::to_string(&base)
            .unwrap()
            .contains("issuer_presentation")
    );
    let mut with = base.clone();
    with.presentation = Some(RenderPresentation {
        customer_reference: Some("PO-77".into()),
        customer_notes: None,
    });
    with.issuer_presentation = Some(presentation(true, true));
    let encoded = serde_json::to_string(&with).unwrap();
    let decoded: RenderDocument = serde_json::from_str(&encoded).unwrap();
    assert_eq!(decoded, with);
    assert_ne!(render_document_sha256(&with).unwrap(), unchanged);
    let snapshot =
        super::snapshot_adapter::from_render_document("legacy-public", &decoded).unwrap();
    assert_eq!(snapshot.issuer_presentation, with.issuer_presentation);
    // Unknown frozen keys are rejected rather than silently dropped.
    let mut value: serde_json::Value = serde_json::from_str(&encoded).unwrap();
    value["issuer_presentation"]["bank_iban"] = serde_json::json!("x");
    assert!(serde_json::from_value::<RenderDocument>(value).is_err());
}

#[test]
#[ignore = "real renderer: KHANECT_DOCUMENT_RENDERER_EXECUTABLE + KHANECT_DOCUMENT_PDF_EVIDENCE_DIR"]
fn chrome_renders_issuer_presentation_pdf() {
    let executable = std::env::var_os("KHANECT_DOCUMENT_RENDERER_EXECUTABLE")
        .expect("explicit Chrome executable");
    let renderer =
        ChromeRenderer::new(executable.into(), std::time::Duration::from_secs(30)).unwrap();
    let renderer: Arc<dyn PdfRenderer> = Arc::new(renderer);
    let directory = std::env::var_os("KHANECT_DOCUMENT_PDF_EVIDENCE_DIR")
        .expect("owned PDF evidence directory");
    std::fs::create_dir_all(&directory).unwrap();
    let snapshot = reference_snapshot(Some(presentation(true, true)));
    for (name, paper, template) in [
        ("presentation-a4-detailed", Paper::A4, Template::Detailed),
        (
            "presentation-thermal-simple",
            Paper::Thermal,
            Template::Simple,
        ),
    ] {
        let html = render_html_with_logo(
            &snapshot,
            &ArtifactSelection {
                paper,
                template,
                ..selection()
            },
            Some(&logo_image()),
        )
        .unwrap();
        let pdf = renderer.render(&html).unwrap();
        verify_pdf(&pdf).unwrap();
        // The embedded raster logo becomes a PDF image XObject.
        assert!(
            pdf.windows(b"/Subtype /Image".len())
                .any(|window| window == b"/Subtype /Image"),
            "{name} PDF has no embedded image"
        );
        let base = std::path::Path::new(&directory);
        std::fs::write(base.join(format!("{name}.html")), &html).unwrap();
        std::fs::write(base.join(format!("{name}.pdf")), &pdf).unwrap();
    }
}
