use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::fmt::Write as _;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

use super::contract::{
    ArtifactSelection, DeliveryError, DeliveryResult, Paper, RenderSnapshot, Template,
};

pub const MAX_PDF_BYTES: usize = 10_000_000;
const NONCE: &str = "kawave-trusted-measurement-v1";

pub fn escape_html(text: &str) -> String {
    text.chars()
        .map(|c| match c {
            '&' => "&amp;".to_owned(),
            '<' => "&lt;".to_owned(),
            '>' => "&gt;".to_owned(),
            '"' => "&quot;".to_owned(),
            '\'' => "&#39;".to_owned(),
            _ => c.to_string(),
        })
        .collect()
}

/// Bytes of the frozen logo asset named by `RenderSnapshot.issuer_presentation`,
/// loaded by the trusted service (never from a request).
pub struct LogoImage {
    pub mime: String,
    pub bytes: Vec<u8>,
}

/// Renders a snapshot that carries no frozen logo.
#[cfg(test)]
pub fn render_html(
    snapshot: &RenderSnapshot,
    selection: &ArtifactSelection,
) -> DeliveryResult<String> {
    render_html_with_logo(snapshot, selection, None)
}

/// `logo` must be exactly the frozen asset (same MIME and SHA-256) when the
/// snapshot names one, and absent otherwise. Without frozen presentation the
/// output is byte-identical to the pre-0079 renderer.
pub fn render_html_with_logo(
    snapshot: &RenderSnapshot,
    selection: &ArtifactSelection,
    logo: Option<&LogoImage>,
) -> DeliveryResult<String> {
    snapshot.validate()?;
    selection.validate()?;
    let presentation = snapshot.issuer_presentation.as_ref();
    let logo_data_url = match (presentation.and_then(|p| p.logo.as_ref()), logo) {
        (None, None) => None,
        (Some(frozen), Some(image)) => {
            if frozen.mime != image.mime || super::contract::checksum(&image.bytes) != frozen.sha256
            {
                return Err(DeliveryError::Integrity);
            }
            Some(format!(
                "data:{};base64,{}",
                frozen.mime,
                STANDARD.encode(&image.bytes)
            ))
        }
        (Some(_), None) => return Err(DeliveryError::Validation("frozen logo unavailable")),
        (None, Some(_)) => return Err(DeliveryError::Validation("unexpected logo")),
    };
    // Version 2 (0136) draws exactly the snapshots that froze a look;
    // everything else keeps the version 1 output below byte for byte.
    if (selection.template_version == 2) != snapshot.appearance.is_some() {
        return Err(DeliveryError::Validation("template version"));
    }
    if selection.template_version == 2 {
        return super::render_v2::render_html_v2(snapshot, selection, logo_data_url.as_deref());
    }
    let img_src = if logo_data_url.is_some() {
        "data:"
    } else {
        "'none'"
    };
    let (width, height, padding) = match selection.paper {
        Paper::A4 => ("210mm", "297mm", "14mm"),
        Paper::A5 => ("148mm", "210mm", "10mm"),
        Paper::Thermal => ("80mm", "297mm", "4mm"),
    };
    let mut html = format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-{NONCE}'; img-src {img_src}; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'\"><title>{}</title><style>@page{{size:{width} {height};margin:{padding}}}*{{box-sizing:border-box}}html,body{{margin:0;padding:0}}body{{font:10pt/1.5 'DM Sans','Kawave Noto Arabic',Arial,sans-serif;color:#171717}}h1{{font-family:'Montserrat','Kawave Noto Arabic',Arial,sans-serif;color:#007595;font-size:22pt;margin:0 0 4mm}}h2{{font-size:11pt;margin:0 0 2mm}}p{{margin:0}}.header{{display:flex;justify-content:space-between;gap:8mm;border-bottom:1px solid #aaa;padding-bottom:6mm}}.header>div{{min-width:0;flex:1}}.meta{{display:flex;gap:8mm;margin:6mm 0}}.meta>section{{min-width:0;flex:1}}.muted{{color:#555;font-size:8pt}}.fact{{display:flex;justify-content:space-between;gap:4mm;padding:1mm 0}}.fact>span{{min-width:0;white-space:pre-wrap}}table{{width:100%;border-collapse:collapse;table-layout:fixed}}th{{text-align:left;font-size:8pt;border-bottom:1px solid #777;padding:3mm 1mm}}td{{vertical-align:top;border-bottom:1px solid #ddd;padding:3mm 1mm}}th.amount,td.amount{{width:22%;text-align:right;font-variant-numeric:tabular-nums}}th.quantity,td.quantity{{width:17%;text-align:right}}thead{{display:table-header-group}}tbody tr{{break-inside:auto}}.identity{{font-size:8pt;color:#555}}.totals{{margin:5mm 0 5mm auto;max-width:85mm}}.totals .fact:last-child{{font-weight:bold;border-top:1px solid #777;padding-top:3mm}}.footer{{border-top:1px solid #aaa;padding-top:3mm;margin-top:8mm;font-size:8pt}}p,span,h1,h2,td,th{{overflow-wrap:anywhere}}.keep{{break-inside:avoid}}.note{{white-space:pre-wrap}}h2{{break-after:avoid}}</style>",
        escape_html(&snapshot.document_number)
    );
    let body_font = STANDARD.encode(include_bytes!("fonts/dm-sans-latin.woff2"));
    let heading_font = STANDARD.encode(include_bytes!("fonts/montserrat-latin.woff2"));
    write!(html,"<style>@font-face{{font-family:'DM Sans';font-style:normal;font-weight:100 1000;src:url(data:font/woff2;base64,{body_font}) format('woff2')}}@font-face{{font-family:'Montserrat';font-style:normal;font-weight:100 1000;src:url(data:font/woff2;base64,{heading_font}) format('woff2')}}</style>").unwrap();
    let arabic_font = STANDARD.encode(include_bytes!("fonts/noto-sans-arabic.ttf"));
    write!(html,"<style>@font-face{{font-family:'Kawave Noto Arabic';font-style:normal;font-weight:100 900;src:url(data:font/ttf;base64,{arabic_font}) format('truetype')}}</style>").unwrap();
    if selection.paper == Paper::A5 {
        html.push_str("<style>body{font-size:9pt}h1{font-size:18pt;margin-bottom:3mm}.header{gap:5mm;padding-bottom:4mm}.meta{gap:5mm;margin:4mm 0}th,td{padding:2mm 1mm}.totals{margin-top:4mm;margin-bottom:4mm}.footer{margin-top:5mm;break-inside:avoid}</style>");
    }
    if selection.paper == Paper::Thermal {
        html.push_str("<style>body{font-size:9pt;width:72mm}h1{font-size:15pt}.header,.meta{display:block}.header>div+div,.meta>section+section{margin-top:4mm}.quantity{font-size:8pt}.totals{max-width:none}</style>");
    }
    // Trusted source adapters label sales as Invoice and operational quotes as
    // Quotation. Receipt visibility must not remove frozen quotation evidence
    // or silently change another document kind's existing Simple presentation.
    let simple_sales_receipt =
        selection.template == Template::Simple && snapshot.document_label == "Invoice";
    if presentation.is_some() {
        html.push_str("<style>.presentation{margin-top:5mm}</style>");
    }
    if logo_data_url.is_some() {
        html.push_str("<style>.logo{display:block;max-width:50mm;max-height:20mm;width:auto;height:auto;margin:0 0 3mm}</style>");
        if selection.paper == Paper::Thermal {
            html.push_str("<style>.logo{max-width:40mm;max-height:16mm}</style>");
        }
    }
    html.push_str("</head><body><header class=\"header\"><div>");
    if let Some(src) = &logo_data_url {
        // Built from an allow-listed MIME and base64 only; escaped regardless.
        write!(
            html,
            "<img class=\"logo\" src=\"{}\" alt=\"\">",
            escape_html(src)
        )
        .unwrap();
    }
    write!(
        html,
        "<h1 dir=\"auto\">{}</h1>",
        escape_html(&snapshot.business_name)
    )
    .unwrap();
    if !simple_sales_receipt {
        for text in &snapshot.business_identity {
            write!(
                html,
                "<p class=\"note\" dir=\"auto\">{}</p>",
                escape_html(text)
            )
            .unwrap();
        }
    }
    write!(
        html,
        "</div><div><h2 dir=\"auto\">{}</h2><p dir=\"auto\">{}</p>",
        escape_html(&snapshot.document_label),
        escape_html(&snapshot.document_number)
    )
    .unwrap();
    if let Some(date) = &snapshot.transaction_date {
        write!(
            html,
            "<p>Transaction date: <time datetime=\"{}\">{}</time></p>",
            escape_html(date),
            escape_html(date)
        )
        .unwrap();
    } else if snapshot.document_label != "Quotation" {
        html.push_str(
            "<p class=\"muted\">Transaction date not recorded; issue/record time shown.</p>",
        );
    }
    write!(html, "<p class=\"muted\">Issued / recorded at</p><p dir=\"auto\">{}</p><p dir=\"auto\">{}</p></div></header><div class=\"meta\"><section><h2>{}</h2><p dir=\"auto\">{}</p>", escape_html(&snapshot.issued_on), escape_html(&snapshot.document_state), escape_html(&snapshot.counterparty_label), escape_html(snapshot.customer_name.as_deref().unwrap_or("Walk-in customer"))).unwrap();
    if !simple_sales_receipt {
        for text in &snapshot.customer_identity {
            write!(
                html,
                "<p class=\"note\" dir=\"auto\">{}</p>",
                escape_html(text)
            )
            .unwrap();
        }
    }
    html.push_str("</section>");
    // Café sale facts (0120) print on every template; absent, nothing changes.
    if !snapshot.service.is_empty() {
        html.push_str("<section><h2>Order</h2>");
        for fact in &snapshot.service {
            fact_html(&mut html, &fact.label, &fact.value);
        }
        html.push_str("</section>");
    }
    let visible_facts: Vec<_> = snapshot
        .references
        .iter()
        .chain(&snapshot.terms)
        .filter(|fact| {
            selection.template == Template::Detailed
                || snapshot.document_label == "Quotation"
                || (!simple_sales_receipt && fact.label.starts_with("Accepted "))
                // Frozen opt-in: the Simple receipt shows the customer's own
                // reference and notes (never accepted-offer or terms facts).
                || (simple_sales_receipt
                    && presentation.is_some_and(|p| p.receipt_shows_reference_notes)
                    && matches!(fact.label.as_str(), "Customer reference" | "Notes"))
        })
        .collect();
    if !visible_facts.is_empty() {
        html.push_str("<section><h2>References and terms</h2>");
        for fact in visible_facts {
            fact_html(&mut html, &fact.label, &fact.value);
        }
        html.push_str("</section>");
    }
    html.push_str("</div>");
    if !snapshot.lines.is_empty() {
        html.push_str("<table><thead>");
        write!(html, "<tr><th colspan=\"3\">{} · {}</th></tr><tr><th>Item</th><th class=\"quantity\">Quantity</th><th class=\"amount\">Amount ({})</th></tr></thead><tbody>", escape_html(&snapshot.document_label), escape_html(&snapshot.document_number), escape_html(&snapshot.currency)).unwrap();
        for line in &snapshot.lines {
            write!(
                html,
                "<tr><td><strong dir=\"auto\">{}</strong>",
                escape_html(&line.description)
            )
            .unwrap();
            for identity in &line.identity {
                write!(
                    html,
                    "<p class=\"identity\" dir=\"auto\">{}</p>",
                    escape_html(identity)
                )
                .unwrap();
            }
            write!(
                html,
                "<p class=\"identity\">Unit price {} {}</p>",
                escape_html(&snapshot.currency),
                escape_html(&line.unit_price)
            )
            .unwrap();
            // Frozen staff line discount (0081); the amount column is the net.
            if let Some(discount) = &line.discount {
                write!(
                    html,
                    "<p class=\"identity\">Line discount {} {}</p>",
                    escape_html(&snapshot.currency),
                    escape_html(discount)
                )
                .unwrap();
            }
            write!(html, "</td><td class=\"quantity\" dir=\"ltr\">{}</td><td class=\"amount\" dir=\"ltr\">{}</td></tr>", escape_html(&line.quantity), escape_html(&line.amount)).unwrap();
        }
        html.push_str("</tbody></table>");
    }
    html.push_str("<section class=\"totals\">");
    for fact in &snapshot.totals {
        fact_html(&mut html, &fact.label, &fact.value);
    }
    html.push_str("</section>");
    if !snapshot.payment_at_posting.is_empty() {
        html.push_str("<section><h2>Payment at posting</h2>");
        for fact in &snapshot.payment_at_posting {
            fact_html(&mut html, &fact.label, &fact.value);
        }
        html.push_str("<p class=\"muted\">Historical recorded amounts; this is not the current outstanding balance.</p></section>");
    }
    if let Some(presentation) = presentation {
        for (title, text) in [
            ("Payment details", &presentation.payment_details),
            ("Return policy", &presentation.return_policy),
        ] {
            if let Some(text) = text {
                write!(
                    html,
                    "<section class=\"keep presentation\"><h2>{}</h2><p class=\"note\" dir=\"auto\">{}</p></section>",
                    title,
                    escape_html(text)
                )
                .unwrap();
            }
        }
    }
    if let Some(note) = &snapshot.customer_note {
        write!(
            html,
            "<section class=\"note\" dir=\"auto\">{}</section>",
            escape_html(note)
        )
        .unwrap();
    }
    html.push_str("<footer class=\"footer\">");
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
        // Trusted measurement only. Every business value is escaped outside
        // this fixed script, and CSP permits only this nonce. Cap a roll page
        // at 2m; longer output paginates rather than exceeding PDF limits.
        write!(html, "<script nonce=\"{NONCE}\">document.fonts.ready.then(()=>{{const mm=Math.min(2000,Math.max(40,Math.ceil(document.body.scrollHeight*25.4/96)+8));const style=document.createElement('style');style.textContent='@page{{size:80mm '+mm+'mm;margin:4mm}}';document.head.append(style)}})</script>").unwrap();
    }
    html.push_str("</body></html>");
    Ok(html)
}
fn fact_html(html: &mut String, label: &str, value: &str) {
    write!(
        html,
        "<div class=\"fact\"><span dir=\"auto\">{}</span><span dir=\"auto\">{}</span></div>",
        escape_html(label),
        escape_html(value)
    )
    .unwrap();
}

pub trait PdfRenderer: Send + Sync {
    fn render(&self, html: &str) -> DeliveryResult<Vec<u8>>;
}

#[derive(Clone, Debug)]
pub struct ChromeRenderer {
    executable: PathBuf,
    timeout: Duration,
}
impl ChromeRenderer {
    pub fn new(executable: PathBuf, timeout: Duration) -> DeliveryResult<Self> {
        if !executable.is_absolute()
            || !executable.is_file()
            || executable.is_symlink()
            || !(Duration::from_secs(1)..=Duration::from_secs(30)).contains(&timeout)
        {
            return Err(DeliveryError::Validation("renderer configuration"));
        }
        Ok(Self {
            executable,
            timeout,
        })
    }
}
pub(crate) struct PrivateDirectory(pub(crate) PathBuf);
impl PrivateDirectory {
    pub(crate) fn new() -> DeliveryResult<Self> {
        let path =
            std::env::temp_dir().join(format!("kawave-document-{}", uuid::Uuid::new_v4().simple()));
        let mut builder = std::fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.create(&path).map_err(|_| DeliveryError::Render)?;
        Ok(Self(path))
    }
}
impl Drop for PrivateDirectory {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
impl PdfRenderer for ChromeRenderer {
    fn render(&self, html: &str) -> DeliveryResult<Vec<u8>> {
        if html.len() > 4_000_000 {
            return Err(DeliveryError::Validation("render input too large"));
        }
        let directory = PrivateDirectory::new()?;
        let input = directory.0.join("document.html");
        private_write(&input, html.as_bytes())?;
        let mut command = Command::new(&self.executable);
        // Renderer children receive no inherited database/provider/outbox key.
        command
            .env_clear()
            .env("PATH", "/usr/bin:/bin")
            .env("HOME", directory.0.join("profile"))
            .env("TMPDIR", &directory.0)
            .env("LANG", "C.UTF-8");
        command
            .args([
                "--headless",
                "--disable-background-networking",
                "--disable-component-update",
                "--disable-sync",
                "--renderer-process-limit=1",
                "--js-flags=--max-old-space-size=128",
                "--no-first-run",
                "--no-default-browser-check",
                "--no-pdf-header-footer",
                "--run-all-compositor-stages-before-draw",
                "--host-resolver-rules=MAP * ~NOTFOUND",
            ])
            .arg(format!(
                "--user-data-dir={}",
                directory.0.join("profile").display()
            ))
            .arg("--no-startup-window")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(unix)]
        {
            let url = reqwest::Url::from_file_path(&input).map_err(|_| DeliveryError::Render)?;
            let mut browser = super::chrome_protocol::OwnedChrome::spawn(command, self.timeout)?;
            browser.print(url.as_str())
        }
        #[cfg(not(unix))]
        {
            let _ = command;
            Err(DeliveryError::Render)
        }
    }
}
pub fn verify_pdf(bytes: &[u8]) -> DeliveryResult<()> {
    if bytes.len() < 16
        || bytes.len() > MAX_PDF_BYTES
        || !bytes.starts_with(b"%PDF-")
        || !bytes[bytes.len().saturating_sub(1024)..]
            .windows(5)
            .any(|w| w == b"%%EOF")
    {
        return Err(DeliveryError::Integrity);
    }
    Ok(())
}
pub(crate) fn private_write(path: &Path, bytes: &[u8]) -> DeliveryResult<()> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path).map_err(|_| DeliveryError::Storage)?;
    file.write_all(bytes).map_err(|_| DeliveryError::Storage)?;
    file.sync_all().map_err(|_| DeliveryError::Storage)
}
