//! Template version 2 (0136): the paper for a sale or quote that froze a
//! look. Every value comes from the frozen snapshot and is escaped; the look
//! only chooses layout, accent, spacing and which frozen sections show.
//! Documents without a look never reach this module and render as version 1.
use std::fmt::Write as _;

use base64::{Engine as _, engine::general_purpose::STANDARD};

use super::contract::{ArtifactSelection, DeliveryError, DeliveryResult, Paper, RenderSnapshot};
use super::render::escape_html;

const NONCE: &str = "kawave-trusted-measurement-v1";

/// Facts already printed in the meta rows, or internal only.
const HIDDEN_FACTS: [&str; 3] = ["Terms provenance", "Due date", "Valid until"];

const STYLE: &str = "*{box-sizing:border-box}html,body{margin:0;padding:0}\
body{font:10pt/1.5 'DM Sans','Kawave Noto Arabic',Arial,sans-serif;color:#171717}\
p,span,h1,h2,td,th,dd,dt{overflow-wrap:anywhere}p{margin:0}h2{margin:0;font-size:8pt;font-weight:500;color:#737373;break-after:avoid}\
.paper{display:flex;flex-direction:column;gap:var(--gap)}\
.paper-head{display:flex;justify-content:space-between;align-items:flex-start;gap:8mm}\
.paper-kind{font-family:'Montserrat','Kawave Noto Arabic',Arial,sans-serif;font-size:22pt;font-weight:600;line-height:1.15;margin:0;color:var(--accent)}\
.paper-title{color:#737373;font-size:10pt;margin-top:1mm}\
.paper-brand{display:flex;align-items:center;gap:3mm;text-align:right}\
.paper-shop{font-weight:500}\
.paper-logo{display:block;max-width:40mm;max-height:16mm;width:auto;height:auto}\
.paper-meta{display:grid;grid-template-columns:max-content 1fr;column-gap:6mm;row-gap:.5mm;margin:0}\
.paper-meta dt{color:#737373}.paper-meta dd{margin:0}\
.paper-parties{display:flex;gap:8mm}.paper-parties>section{flex:1;min-width:0}\
.party-name{font-weight:500}.note{white-space:pre-wrap}.muted{color:#737373}\
.paper-amount{font-size:15pt;font-weight:500;font-variant-numeric:tabular-nums}\
.paper-lines{width:100%;border-collapse:collapse;table-layout:fixed;border-top:1.5pt solid #171717}\
.paper-lines th{text-align:left;font-size:8pt;font-weight:500;color:#737373;border-bottom:1px solid #e5e5e5;padding:2mm 1mm}\
.paper-lines td{vertical-align:top;border-bottom:1px solid #e5e5e5;padding:var(--cell) 1mm}\
.paper-lines .num{text-align:right;font-variant-numeric:tabular-nums}\
.paper-lines .qty{width:12%}.paper-lines .price,.paper-lines .amount{width:20%}\
.paper-lines thead{display:table-header-group}.line-detail{font-size:8pt;color:#737373}\
.paper-totals{margin-left:auto;width:75mm;max-width:100%}\
.fact{display:flex;justify-content:space-between;gap:4mm;padding:.8mm 0}.fact>span{min-width:0;white-space:pre-wrap}\
.fact>span+span{text-align:right;font-variant-numeric:tabular-nums}\
.paper-totals .total{border-top:1px solid #e5e5e5;margin-top:1mm;padding-top:2mm;font-weight:600}\
.keep{break-inside:avoid}\
.paper-signature{display:flex;justify-content:space-between;align-items:flex-start;gap:8mm;border-top:1px solid #e5e5e5;padding-top:3mm}\
.signature-line{width:60mm;border-top:1px solid #d4d4d4;margin-top:9mm;padding-top:1mm}\
.paper-signature .for{text-align:right}\
.paper-footer{border-top:1px solid #e5e5e5;padding-top:2mm;font-size:7.5pt;color:#737373}\
.spacing-roomy{--gap:6mm;--cell:2.6mm}.spacing-tight{--gap:3.5mm;--cell:1.4mm}\
.layout-split .paper-top{display:grid;grid-template-columns:1fr 1fr;gap:8mm;align-items:start}\
.layout-split .paper-parties{flex-direction:column;gap:3mm;border-left:2pt solid var(--accent);padding-left:4mm}\
.layout-ledger .paper-lines{border-top-color:var(--accent)}\
.layout-ledger .paper-lines th{background:#f5f5f5;color:#171717}\
.layout-ledger .paper-lines td{border:1px solid #e5e5e5}\
.layout-ledger .paper-lines tbody tr:nth-child(even) td{background:#fafafa}\
.layout-ledger .paper-totals .total{color:var(--accent)}";

/// Renders the version 2 paper. The caller has validated the snapshot and
/// the logo bytes; `logo_data_url` is the frozen asset or `None`.
pub fn render_html_v2(
    snapshot: &RenderSnapshot,
    selection: &ArtifactSelection,
    logo_data_url: Option<&str>,
) -> DeliveryResult<String> {
    let look = snapshot
        .appearance
        .as_ref()
        .ok_or(DeliveryError::Validation("template version"))?;
    let quote = snapshot.document_label == "Quotation";
    let logo = logo_data_url.filter(|_| look.show_logo);
    let img_src = if logo.is_some() { "data:" } else { "'none'" };
    let (width, height, margin) = match selection.paper {
        Paper::A4 => ("210mm", "297mm", "14mm"),
        Paper::A5 => ("148mm", "210mm", "10mm"),
        Paper::Thermal => ("80mm", "297mm", "4mm"),
    };
    let mut html = format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-{NONCE}'; img-src {img_src}; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'\"><title>{}</title><style>@page{{size:{width} {height};margin:{margin}}}{STYLE}</style>",
        escape_html(&snapshot.document_number)
    );
    let body_font = STANDARD.encode(include_bytes!("fonts/dm-sans-latin.woff2"));
    let heading_font = STANDARD.encode(include_bytes!("fonts/montserrat-latin.woff2"));
    let arabic_font = STANDARD.encode(include_bytes!("fonts/noto-sans-arabic.ttf"));
    write!(html, "<style>@font-face{{font-family:'DM Sans';font-style:normal;font-weight:100 1000;src:url(data:font/woff2;base64,{body_font}) format('woff2')}}@font-face{{font-family:'Montserrat';font-style:normal;font-weight:100 1000;src:url(data:font/woff2;base64,{heading_font}) format('woff2')}}@font-face{{font-family:'Kawave Noto Arabic';font-style:normal;font-weight:100 900;src:url(data:font/ttf;base64,{arabic_font}) format('truetype')}}</style>").unwrap();
    match selection.paper {
        Paper::A4 => {}
        Paper::A5 => html.push_str(
            "<style>body{font-size:9pt}.paper-kind{font-size:18pt}.paper-amount{font-size:13pt}</style>",
        ),
        Paper::Thermal => html.push_str(
            "<style>body{font-size:9pt;width:72mm}.paper-kind{font-size:15pt}.paper-amount{font-size:12pt}.paper-head,.paper-parties,.paper-signature{display:block}.layout-split .paper-top{display:block}.paper-brand{text-align:left;margin-top:2mm}.paper-parties>section+section,.paper-signature>div+div{margin-top:3mm}.paper-signature .for{text-align:left}.signature-line{width:100%}.paper-totals{width:100%}</style>",
        ),
    }
    // The accent is one of five allow-listed `#rrggbb` values (validated).
    write!(
        html,
        "</head><body class=\"paper layout-{} spacing-{}\" style=\"--accent:{}\">",
        escape_html(&look.layout),
        escape_html(&look.spacing),
        escape_html(&look.accent)
    )
    .unwrap();

    // Heading: kind in the accent, the title under it, the shop and logo.
    html.push_str("<div class=\"paper-top\"><div class=\"paper-intro\"><header class=\"paper-head\"><div class=\"paper-heading\">");
    write!(
        html,
        "<h1 class=\"paper-kind\">{}</h1>",
        if quote {
            "Quote"
        } else {
            escape_html_static(&snapshot.document_label)
        }
    )
    .unwrap();
    if let Some(title) = &snapshot.title {
        write!(
            html,
            "<p class=\"paper-title\" dir=\"auto\">{}</p>",
            escape_html(title)
        )
        .unwrap();
    }
    write!(
        html,
        "</div><div class=\"paper-brand\"><span class=\"paper-shop\" dir=\"auto\">{}</span>",
        escape_html(&snapshot.business_name)
    )
    .unwrap();
    if let Some(src) = logo {
        write!(
            html,
            "<img class=\"paper-logo\" src=\"{}\" alt=\"\">",
            escape_html(src)
        )
        .unwrap();
    }
    html.push_str("</div></header>");
    if !snapshot.meta.is_empty() {
        html.push_str("<dl class=\"paper-meta\">");
        for fact in &snapshot.meta {
            write!(
                html,
                "<dt>{}</dt><dd dir=\"auto\">{}</dd>",
                escape_html(&fact.label),
                escape_html(&fact.value)
            )
            .unwrap();
        }
        html.push_str("</dl>");
    }
    html.push_str("</div>");

    // From and Bill to / Prepared for.
    html.push_str("<div class=\"paper-parties\"><section class=\"paper-from\"><h2>From</h2>");
    write!(
        html,
        "<p class=\"party-name\" dir=\"auto\">{}</p>",
        escape_html(&snapshot.business_name)
    )
    .unwrap();
    for text in &snapshot.business_identity {
        write!(
            html,
            "<p class=\"note muted\" dir=\"auto\">{}</p>",
            escape_html(text)
        )
        .unwrap();
    }
    write!(
        html,
        "</section><section class=\"paper-to\"><h2>{}</h2>",
        if quote { "Prepared for" } else { "Bill to" }
    )
    .unwrap();
    match &snapshot.customer_name {
        Some(name) => write!(
            html,
            "<p class=\"party-name\" dir=\"auto\">{}</p>",
            escape_html(name)
        )
        .unwrap(),
        None => html.push_str("<p class=\"party-name\">—</p>"),
    }
    for text in &snapshot.customer_identity {
        write!(
            html,
            "<p class=\"note muted\" dir=\"auto\">{}</p>",
            escape_html(text)
        )
        .unwrap();
    }
    html.push_str("</section></div></div>");

    // Café sale facts print on every template, as in version 1.
    if !snapshot.service.is_empty() {
        html.push_str("<section class=\"paper-service keep\"><h2>Order</h2>");
        for fact in &snapshot.service {
            fact_html(&mut html, &fact.label, &fact.value, None);
        }
        html.push_str("</section>");
    }

    // The lead amount line, e.g. "QAR 4,899.00 due 9 Jan 2027".
    if let Some(headline) = &snapshot.headline {
        write!(
            html,
            "<p class=\"paper-amount\" dir=\"ltr\">{} {}",
            escape_html(&snapshot.currency),
            escape_html(&headline.value)
        )
        .unwrap();
        if !headline.label.is_empty() {
            write!(
                html,
                "{}{}",
                if quote { ", " } else { " " },
                escape_html(&headline.label)
            )
            .unwrap();
        }
        html.push_str("</p>");
    }

    // Lines under a heavy rule.
    if !snapshot.lines.is_empty() {
        html.push_str("<table class=\"paper-lines\"><thead><tr><th>Description</th><th class=\"num qty\">Qty</th><th class=\"num price\">Price</th>");
        write!(
            html,
            "<th class=\"num amount\">Amount ({})</th></tr></thead><tbody>",
            escape_html(&snapshot.currency)
        )
        .unwrap();
        for line in &snapshot.lines {
            write!(
                html,
                "<tr><td><span dir=\"auto\">{}</span>",
                escape_html(&line.description)
            )
            .unwrap();
            if look.show_line_details && !line.identity.is_empty() {
                let detail = line
                    .identity
                    .iter()
                    .map(|text| escape_html(text))
                    .collect::<Vec<_>>()
                    .join(" · ");
                write!(html, "<p class=\"line-detail\" dir=\"auto\">{detail}</p>").unwrap();
            }
            // A frozen line discount is a real fact and always prints.
            if let Some(discount) = &line.discount {
                write!(
                    html,
                    "<p class=\"line-detail\">Line discount {} {}</p>",
                    escape_html(&snapshot.currency),
                    escape_html(discount)
                )
                .unwrap();
            }
            write!(
                html,
                "</td><td class=\"num qty\" dir=\"ltr\">{}</td><td class=\"num price\" dir=\"ltr\">{}</td><td class=\"num amount\" dir=\"ltr\">{}</td></tr>",
                escape_html(&line.quantity),
                escape_html(&line.unit_price),
                escape_html(&line.amount)
            )
            .unwrap();
        }
        html.push_str("</tbody></table>");
    }

    // Totals. "Show discount" off hides only a zero discount row.
    html.push_str("<section class=\"paper-totals keep\">");
    let last = snapshot.totals.len().saturating_sub(1);
    for (index, fact) in snapshot.totals.iter().enumerate() {
        if !look.show_discount && fact.label.starts_with("Discount ") && is_zero(&fact.value) {
            continue;
        }
        fact_html(
            &mut html,
            &fact.label,
            &fact.value,
            (index == last).then_some("total"),
        );
    }
    html.push_str("</section>");

    // References always print; "Show terms" decides the terms. Payment
    // days already in the Due meta row ("30 days · …") are not repeated.
    let days_in_meta = snapshot
        .meta
        .iter()
        .any(|fact| fact.label == "Due" && fact.value.contains(" days · "));
    for (class, title, facts, shown) in [
        ("paper-references", "References", &snapshot.references, true),
        ("paper-terms", "Terms", &snapshot.terms, look.show_terms),
    ] {
        let facts: Vec<_> = facts
            .iter()
            .filter(|fact| {
                !HIDDEN_FACTS.contains(&fact.label.as_str())
                    && !(days_in_meta && fact.label == "Payment terms (days)")
            })
            .collect();
        if shown && !facts.is_empty() {
            write!(html, "<section class=\"{class} keep\"><h2>{title}</h2>").unwrap();
            for fact in facts {
                fact_html(&mut html, &fact.label, &fact.value, None);
            }
            html.push_str("</section>");
        }
    }
    let presentation = snapshot.issuer_presentation.as_ref();
    if let Some(presentation) = presentation {
        for (class, title, text) in [
            (
                "paper-payment",
                "Payment details",
                &presentation.payment_details,
            ),
            (
                "paper-returns",
                "Return policy",
                &presentation.return_policy,
            ),
        ] {
            if let Some(text) = text {
                write!(
                    html,
                    "<section class=\"{class} keep\"><h2>{title}</h2><p class=\"note\" dir=\"auto\">{}</p></section>",
                    escape_html(text)
                )
                .unwrap();
            }
        }
    }

    // A quote's signature block.
    if quote {
        write!(
            html,
            "<section class=\"paper-signature keep\"><div><h2>Accepted by</h2><p class=\"signature-line muted\">Name and date</p></div><div class=\"for\"><h2 dir=\"auto\">For {}</h2>",
            escape_html(&snapshot.business_name)
        )
        .unwrap();
        if let Some(name) = &snapshot.prepared_by {
            write!(
                html,
                "<p class=\"party-name\" dir=\"auto\">{}</p>",
                escape_html(name)
            )
            .unwrap();
        }
        html.push_str("</div></section>");
    }

    html.push_str("<footer class=\"paper-footer\">");
    if let Some(note) = &snapshot.customer_note {
        write!(
            html,
            "<p class=\"note\" dir=\"auto\">{}</p>",
            escape_html(note)
        )
        .unwrap();
    }
    if let Some(text) = presentation.and_then(|p| p.footer_text.as_ref()) {
        write!(
            html,
            "<p class=\"note\" dir=\"auto\">{}</p>",
            escape_html(text)
        )
        .unwrap();
    }
    write!(html, "<p>{} · Non-tax document. No tax applied.</p><p>Document {} · Snapshot {} · {} · Template {} v{}</p></footer>", escape_html(&snapshot.currency), escape_html(&snapshot.document_id), snapshot.snapshot_version, escape_html(&snapshot.identity_provenance), selection.template.as_str(), selection.template_version).unwrap();
    if selection.paper == Paper::Thermal {
        // Same trusted roll measurement as version 1.
        write!(html, "<script nonce=\"{NONCE}\">document.fonts.ready.then(()=>{{const mm=Math.min(2000,Math.max(40,Math.ceil(document.body.scrollHeight*25.4/96)+8));const style=document.createElement('style');style.textContent='@page{{size:80mm '+mm+'mm;margin:4mm}}';document.head.append(style)}})</script>").unwrap();
    }
    html.push_str("</body></html>");
    Ok(html)
}

/// Document labels are fixed adapter strings, still escaped.
fn escape_html_static(text: &str) -> &'static str {
    match text {
        "Invoice" => "Invoice",
        _ => "Document",
    }
}

fn is_zero(value: &str) -> bool {
    value
        .parse::<rust_decimal::Decimal>()
        .is_ok_and(|amount| amount.is_zero())
}

fn fact_html(html: &mut String, label: &str, value: &str, class: Option<&str>) {
    write!(
        html,
        "<div class=\"fact{}\"><span dir=\"auto\">{}</span><span dir=\"auto\">{}</span></div>",
        class.map(|class| format!(" {class}")).unwrap_or_default(),
        escape_html(label),
        escape_html(value)
    )
    .unwrap();
}

#[cfg(test)]
mod tests {
    use super::super::contract::{ArtifactSelection, DisplayFact, Paper, RenderLine, Template};
    use super::super::render::render_html;
    use crate::domain::document_appearance::DocumentAppearance;

    fn look() -> DocumentAppearance {
        DocumentAppearance {
            layout: "split".into(),
            accent: "#2a6fdb".into(),
            spacing: "tight".into(),
            show_logo: true,
            show_line_details: false,
            show_discount: false,
            show_terms: true,
        }
    }

    fn selection(version: i32) -> ArtifactSelection {
        ArtifactSelection {
            template: Template::Detailed,
            template_version: version,
            paper: Paper::A4,
        }
    }

    #[test]
    fn version_follows_the_frozen_look() {
        let plain = super::super::tests::fixture();
        assert_eq!(selection(2).for_snapshot(&plain).template_version, 1);
        // A look needs version 2 and version 2 needs a look.
        assert!(render_html(&plain, &selection(2)).is_err());
        let mut styled = plain.clone();
        styled.appearance = Some(look());
        assert_eq!(selection(1).for_snapshot(&styled).template_version, 2);
        assert!(render_html(&styled, &selection(1)).is_err());
        assert!(render_html(&styled, &selection(2)).is_ok());
        assert!(selection(3).validate().is_err());
    }

    #[test]
    fn version_two_paper_prints_the_frozen_facts() {
        let mut snapshot = super::super::tests::fixture();
        snapshot.document_label = "Quotation".into();
        snapshot.appearance = Some(look());
        snapshot.title = Some("Event <tablets> rental".into());
        snapshot.prepared_by = Some("Sara Ahmed".into());
        snapshot.headline = Some(DisplayFact {
            label: "valid until 17 Dec 2026".into(),
            value: "6,400.00".into(),
        });
        snapshot.meta = vec![DisplayFact {
            label: "Quote no.".into(),
            value: "KW-QT-00011 · v2".into(),
        }];
        snapshot.lines = vec![RenderLine {
            description: "iPad rental".into(),
            identity: vec!["Hidden detail".into()],
            quantity: "8".into(),
            unit_price: "750.00".into(),
            amount: "6000.00".into(),
            discount: None,
        }];
        snapshot.totals = vec![
            DisplayFact {
                label: "Discount QAR".into(),
                value: "0.00".into(),
            },
            DisplayFact {
                label: "Total QAR".into(),
                value: "6400.00".into(),
            },
        ];
        let html = render_html(&snapshot, &selection(2)).unwrap();
        for expected in [
            "class=\"paper layout-split spacing-tight\" style=\"--accent:#2a6fdb\"",
            "<h1 class=\"paper-kind\">Quote</h1>",
            "Event &lt;tablets&gt; rental",
            "Prepared for",
            ", valid until 17 Dec 2026</p>",
            "<dt>Quote no.</dt>",
            "class=\"paper-signature keep\"",
            "Sara Ahmed",
            "Template detailed v2",
        ] {
            assert!(html.contains(expected), "{expected}");
        }
        assert!(!html.contains("Hidden detail"));
        assert!(!html.contains("Discount QAR"));
        // A real discount always prints.
        snapshot.totals[0].value = "10.00".into();
        let html = render_html(&snapshot, &selection(2)).unwrap();
        assert!(html.contains("Discount QAR"));
    }
}
