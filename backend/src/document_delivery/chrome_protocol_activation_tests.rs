//! Synthetic owned pipe regressions; no Chrome, network or shared browser.
use super::*;
use std::sync::{Arc, Mutex};

const OWNED_URL: &str = "file:///synthetic-owned-document.html";
const SECRET_MARKER: &str = "private-document-key-customer-marker";

fn complete_pdf() -> Vec<u8> {
    let mut bytes = b"%PDF-1.4\n".to_vec();
    let mut offsets = Vec::new();
    for (index, body) in [
        "<</Type /Catalog\n/Pages 2 0 R>>",
        "<</Type /Pages\n/Count 1\n/Kids [3 0 R]>>",
        "<</Type /Page\n/Parent 2 0 R\n/MediaBox [0 0 595 842]>>",
    ]
    .iter()
    .enumerate()
    {
        offsets.push(bytes.len());
        bytes.extend_from_slice(format!("{} 0 obj\n{body}\nendobj\n", index + 1).as_bytes());
    }
    let xref = bytes.len();
    bytes.extend_from_slice(b"xref\n0 4\n0000000000 65535 f \n");
    for offset in offsets {
        bytes.extend_from_slice(format!("{offset:010} 00000 n \n").as_bytes());
    }
    bytes.extend_from_slice(
        format!("trailer\n<</Size 4\n/Root 1 0 R>>\nstartxref\n{xref}\n%%EOF\n").as_bytes(),
    );
    bytes
}

fn synthetic_browser(mode: &str, timeout: Duration) -> OwnedChrome {
    // Readiness models Chrome's font promise remaining pending while its
    // no-startup-window target is inactive. Only the owned target activation
    // releases it. Print replies remain correlated and structurally checked.
    let script = r#"
import json,os,sys,time
mode,pdf,marker=sys.argv[1:4]
active=False
navigated=False
while True:
    frame=bytearray()
    while True:
        byte=os.read(3,1)
        if not byte: sys.exit(0)
        if byte==b'\0': break
        frame.extend(byte)
    request=json.loads(frame)
    method=request['method']
    response={'id':request['id'],'result':{}}
    if method=='Target.createTarget':
        response['result']={'targetId':'owned-target'}
    elif method=='Target.attachToTarget':
        assert request['params']['targetId']=='owned-target'
        response['result']={'sessionId':'owned-session'}
    elif method.startswith('Page.') or method=='Runtime.evaluate':
        assert request['sessionId']=='owned-session'
        if method=='Page.navigate':
            navigated=True
        elif method=='Page.bringToFront':
            if mode=='activation-error':
                response={'id':request['id'],'error':{'code':-32000,'message':marker}}
            else:
                active=True
        elif method=='Runtime.evaluate':
            if not active:
                time.sleep(60)
                sys.exit(2)
            assert navigated
            assert request['params']['awaitPromise']
            response['result']={'result':{'value':{'ready':True}}}
        elif method=='Page.printToPDF':
            assert active and navigated
            if mode=='uncorrelated-print':
                response['id']+=100
            response['result']={'data':pdf}
    encoded=json.dumps(response).encode()+b'\0'
    assert os.write(4,encoded)==len(encoded)
    if method=='Browser.close': sys.exit(0)
    if method=='Page.printToPDF' and mode=='uncorrelated-print':
        time.sleep(60)
"#;
    let pdf = if mode == "malformed-pdf" {
        STANDARD.encode(b"%PDF-1.4\nunfinished\n%%EOF\n")
    } else {
        STANDARD.encode(complete_pdf())
    };
    let mut command = Command::new("/usr/bin/python3");
    command.args(["-c", script, mode, &pdf, SECRET_MARKER]);
    OwnedChrome::spawn(command, timeout).unwrap()
}

#[test]
fn owned_target_activation_unblocks_readiness_and_complete_print() {
    let started = Instant::now();
    let mut browser = synthetic_browser("success", Duration::from_secs(2));
    assert_eq!(browser.print(OWNED_URL).unwrap(), complete_pdf());
    assert!(browser.child.try_wait().unwrap().is_some());
    assert!(started.elapsed() < Duration::from_secs(4));
}

#[test]
fn inactive_owned_target_readiness_expires_and_child_is_reaped() {
    let started = Instant::now();
    let timeout = Duration::from_millis(250);
    let mut browser = synthetic_browser("success", timeout);
    assert!(
        browser
            .await_document_ready(OWNED_URL, "owned-session")
            .is_err()
    );
    browser.cleanup().unwrap();
    assert!(browser.child.try_wait().unwrap().is_some());
    assert!(started.elapsed() >= timeout);
    assert!(started.elapsed() < Duration::from_secs(3));
}

#[test]
fn failed_activation_uncorrelated_print_and_malformed_pdf_fail_closed() {
    for (mode, stage, cause) in [
        ("activation-error", "activation", "protocol_or_io"),
        ("uncorrelated-print", "print", "deadline"),
        ("malformed-pdf", "integrity", "integrity"),
    ] {
        let started = Instant::now();
        let timeout = if mode == "uncorrelated-print" {
            Duration::from_millis(250)
        } else {
            Duration::from_secs(2)
        };
        let (result, diagnostic) = captured_print(mode, timeout, OWNED_URL);
        if mode == "malformed-pdf" {
            assert!(
                matches!(result, Err(DeliveryError::Integrity)),
                "{result:?}"
            );
        } else {
            assert!(matches!(result, Err(DeliveryError::Render)), "{result:?}");
        }
        assert_failure_fields(&diagnostic, stage, cause);
        assert!(started.elapsed() < Duration::from_secs(3), "mode {mode}");
    }
}

#[derive(Clone)]
struct CapturedLogs(Arc<Mutex<Vec<u8>>>);
impl Write for CapturedLogs {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

fn captured_print(mode: &str, timeout: Duration, url: &str) -> (DeliveryResult<Vec<u8>>, String) {
    let captured = CapturedLogs(Arc::new(Mutex::new(Vec::new())));
    let writer = captured.clone();
    let subscriber = tracing_subscriber::fmt()
        .without_time()
        .with_ansi(false)
        .with_writer(move || writer.clone())
        .finish();
    let result = tracing::subscriber::with_default(subscriber, || {
        let mut browser = synthetic_browser(mode, timeout);
        let result = browser.print(url);
        browser.cleanup().unwrap();
        assert!(browser.child.try_wait().unwrap().is_some());
        result
    });
    let bytes = captured.0.lock().unwrap().clone();
    (result, String::from_utf8(bytes).unwrap())
}

fn assert_failure_fields(diagnostic: &str, stage: &str, cause: &str) {
    let failures: Vec<_> = diagnostic
        .lines()
        .filter(|line| line.contains("owned Chrome render failed"))
        .collect();
    assert_eq!(failures.len(), 1, "{diagnostic}");
    let field = |name: &str| {
        let prefix = format!("{name}=");
        failures[0]
            .split_ascii_whitespace()
            .find_map(|token| token.strip_prefix(&prefix))
            .map(|value| value.trim_matches('"'))
    };
    assert_eq!(field("stage"), Some(stage), "{diagnostic}");
    assert_eq!(field("cause"), Some(cause), "{diagnostic}");
    for name in ["elapsed_ms", "remaining_ms"] {
        assert!(
            field(name)
                .and_then(|value| value.parse::<u64>().ok())
                .is_some(),
            "{diagnostic}"
        );
    }
    assert!(
        matches!(
            field("child_status"),
            Some("exited_success" | "exited_unsuccessful")
        ),
        "{diagnostic}"
    );
    assert_eq!(field("cleanup_ok"), Some("true"), "{diagnostic}");
}

#[test]
fn print_failure_diagnostics_identify_stage_without_private_protocol_values() {
    let sensitive_url = "file:///private-customer-document-marker.html";
    let (result, diagnostic) =
        captured_print("activation-error", Duration::from_secs(2), sensitive_url);
    assert!(matches!(result, Err(DeliveryError::Render)), "{result:?}");
    assert_failure_fields(&diagnostic, "activation", "protocol_or_io");
    for private_value in [
        SECRET_MARKER,
        sensitive_url,
        "owned-session",
        "owned-target",
    ] {
        assert!(!diagnostic.contains(private_value), "{diagnostic}");
    }
}
