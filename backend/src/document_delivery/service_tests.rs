//! Café sale facts (0120) in render documents, delivery facts and rendered
//! receipts. A sale without them keeps its digest and renders byte-for-byte
//! as before; a sale with them prints an Order section on every template.
use super::contract::*;
use super::render::*;
use super::tests::selection;
use crate::domain::ledger::document_snapshot::{
    RenderDocument, RenderService, render_document_sha256,
};

fn fixture_document() -> RenderDocument {
    serde_json::from_str(include_str!("fixtures/render_document_v1.json")).unwrap()
}

fn service() -> RenderService {
    RenderService {
        order_number: 12,
        order_type: "dine_in".into(),
        table_label: Some("4".into()),
        guests: Some(2),
    }
}

#[test]
fn service_is_an_optional_canonical_extension() {
    let document = fixture_document();
    let digest = render_document_sha256(&document).unwrap();
    assert_eq!(
        digest,
        include_str!("fixtures/render_document_v1.sha256").trim()
    );
    assert!(
        serde_json::to_value(&document)
            .unwrap()
            .get("service")
            .is_none()
    );

    let mut served = document.clone();
    served.service = Some(service());
    let json = serde_json::to_value(&served).unwrap();
    assert_eq!(json["service"]["order_number"], 12);
    assert_eq!(json["service"]["order_type"], "dine_in");
    assert_ne!(render_document_sha256(&served).unwrap(), digest);
    let reparsed: RenderDocument = serde_json::from_value(json).unwrap();
    assert_eq!(reparsed, served);

    // The SQL builder emits null table and guests for takeaway.
    let takeaway: RenderService = serde_json::from_value(serde_json::json!({
        "order_number": 3, "order_type": "takeaway", "table_label": null, "guests": null
    }))
    .unwrap();
    assert_eq!(takeaway.table_label, None);
}

#[test]
fn service_reaches_delivery_facts_and_every_template() {
    let mut document = fixture_document();
    let plain = super::snapshot_adapter::from_render_document("business_alpha", &document).unwrap();
    assert!(plain.service.is_empty());
    assert!(
        serde_json::to_value(&plain)
            .unwrap()
            .get("service")
            .is_none()
    );

    document.service = Some(service());
    let served =
        super::snapshot_adapter::from_render_document("business_alpha", &document).unwrap();
    let facts: Vec<_> = served
        .service
        .iter()
        .map(|fact| (fact.label.as_str(), fact.value.as_str()))
        .collect();
    assert_eq!(
        facts,
        [
            ("Order", "12"),
            ("Served", "Dine in"),
            ("Table", "4"),
            ("Guests", "2")
        ]
    );

    for paper in [Paper::A4, Paper::A5, Paper::Thermal] {
        for template in [Template::Simple, Template::Detailed] {
            let mut choice = selection();
            choice.paper = paper;
            choice.template = template;
            let before = render_html(&plain, &choice).unwrap();
            assert!(!before.contains("<h2>Order</h2>"));
            let html = render_html(&served, &choice).unwrap();
            assert!(html.contains("<h2>Order</h2>"), "{paper:?} {template:?}");
            assert!(html.contains("Dine in"));
        }
    }

    document.service = Some(RenderService {
        order_number: 3,
        order_type: "takeaway".into(),
        table_label: None,
        guests: None,
    });
    let takeaway =
        super::snapshot_adapter::from_render_document("business_alpha", &document).unwrap();
    assert_eq!(takeaway.service.len(), 2);
    assert_eq!(takeaway.service[1].value, "Takeaway");
}
