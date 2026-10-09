//! Owned Chrome DevTools pipe: explicit print response, no listening port.
//! Independent implementation of Chrome's published protocol, not upstream code.
use super::contract::{DeliveryError, DeliveryResult};
use super::render::MAX_PDF_BYTES;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::io::{Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::net::UnixStream;
use std::os::unix::process::CommandExt;
use std::process::{Child, Command, ExitStatus};
use std::time::{Duration, Instant};

const MAX_FRAME: usize = MAX_PDF_BYTES * 4 / 3 + 65_536;
enum CommandError {
    Failed,
    Deadline,
    PipeClosed,
    NavigationContextChanged,
}
impl CommandError {
    fn cause(&self) -> &'static str {
        match self {
            Self::Failed => "protocol_or_io",
            Self::Deadline => "deadline",
            Self::PipeClosed => "pipe_closed",
            Self::NavigationContextChanged => "navigation_context_changed",
        }
    }
    fn io(error: std::io::Error) -> Self {
        match error.kind() {
            std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock => Self::Deadline,
            _ => Self::Failed,
        }
    }
}

// Only fixed protocol names can enter diagnostics, never request data.
fn operation_name(method: &str) -> &'static str {
    match method {
        "Target.createTarget" => "Target.createTarget",
        "Target.attachToTarget" => "Target.attachToTarget",
        "Page.enable" => "Page.enable",
        "Page.bringToFront" => "Page.bringToFront",
        "Page.navigate" => "Page.navigate",
        "Runtime.evaluate" => "Runtime.evaluate",
        "Page.printToPDF" => "Page.printToPDF",
        "Browser.close" => "Browser.close",
        _ => "unknown",
    }
}
impl From<DeliveryError> for CommandError {
    fn from(_: DeliveryError) -> Self {
        Self::Failed
    }
}
pub(crate) struct OwnedChrome {
    child: Child,
    input: UnixStream,
    output: UnixStream,
    buffered: Vec<u8>,
    next_id: u64,
    deadline: Instant,
    started: Instant,
    stage: &'static str,
    failure_cause: &'static str,
    reaped: bool,
    exit_status: Option<ExitStatus>,
}
impl OwnedChrome {
    pub(crate) fn spawn(mut command: Command, timeout: Duration) -> DeliveryResult<Self> {
        let (output, child_output) = UnixStream::pair().map_err(|_| DeliveryError::Render)?;
        let (input, child_input) = UnixStream::pair().map_err(|_| DeliveryError::Render)?;
        // Keep all four sockets open when cloning, so source descriptors are
        // above 4. dup2 must clear CLOEXEC on destinations 3/4, never alias a
        // source overwritten by the preceding duplication.
        let child_input = child_input.try_clone().map_err(|_| DeliveryError::Render)?;
        let child_output = child_output
            .try_clone()
            .map_err(|_| DeliveryError::Render)?;
        let source_input = child_input.as_raw_fd();
        let source_output = child_output.as_raw_fd();
        if source_input <= 4 || source_output <= 4 {
            return Err(DeliveryError::Render);
        }
        command.arg("--remote-debugging-pipe");
        command.process_group(0);
        // Only async-signal-safe FD operations between fork and exec.
        unsafe {
            command.pre_exec(move || {
                unsafe extern "C" {
                    fn dup2(old: i32, new: i32) -> i32;
                }
                if dup2(source_input, 3) < 0 || dup2(source_output, 4) < 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
        let child = command.spawn().map_err(|_| DeliveryError::Render)?;
        let started = Instant::now();
        Ok(Self {
            child,
            input,
            output,
            buffered: Vec::new(),
            next_id: 0,
            deadline: started + timeout,
            started,
            stage: "startup",
            failure_cause: "protocol_or_io",
            reaped: false,
            exit_status: None,
        })
    }
    fn remaining(&self) -> DeliveryResult<Duration> {
        self.deadline
            .checked_duration_since(Instant::now())
            .filter(|duration| !duration.is_zero())
            .ok_or(DeliveryError::Render)
    }
    pub(crate) fn command(
        &mut self,
        method: &str,
        params: Value,
        session: Option<&str>,
    ) -> DeliveryResult<Value> {
        let started = Instant::now();
        let result = self.command_detailed(method, params, session);
        tracing::debug!(
            operation = operation_name(method),
            elapsed_ms = started.elapsed().as_millis() as u64,
            successful = result.is_ok(),
            "owned Chrome protocol stage completed"
        );
        result.map_err(|_| DeliveryError::Render)
    }
    fn command_detailed(
        &mut self,
        method: &str,
        params: Value,
        session: Option<&str>,
    ) -> Result<Value, CommandError> {
        let result = self.command_detailed_inner(method, params, session);
        self.failure_cause = match &result {
            Err(error) => error.cause(),
            Ok(_) => "protocol_or_io",
        };
        result
    }
    fn command_detailed_inner(
        &mut self,
        method: &str,
        params: Value,
        session: Option<&str>,
    ) -> Result<Value, CommandError> {
        self.next_id += 1;
        let id = self.next_id;
        let mut request = json!({"id":id,"method":method,"params":params});
        if let Some(session) = session {
            request["sessionId"] = json!(session);
        }
        let mut frame = serde_json::to_vec(&request).map_err(|_| DeliveryError::Render)?;
        frame.push(0);
        self.input
            .set_write_timeout(Some(self.remaining().map_err(|_| CommandError::Deadline)?))
            .map_err(|_| DeliveryError::Render)?;
        self.input.write_all(&frame).map_err(CommandError::io)?;
        loop {
            if let Some(end) = self.buffered.iter().position(|byte| *byte == 0) {
                let response: Value = serde_json::from_slice(&self.buffered[..end])
                    .map_err(|_| DeliveryError::Render)?;
                self.buffered.drain(..=end);
                if response["id"].as_u64() == Some(id) {
                    if let Some(error) = response.get("error") {
                        let message = error["message"].as_str().unwrap_or_default();
                        if method == "Runtime.evaluate"
                            && error["code"].as_i64() == Some(-32000)
                            && (message.contains("Execution context was destroyed")
                                || message.contains("Cannot find context with specified id"))
                        {
                            return Err(CommandError::NavigationContextChanged);
                        }
                        return Err(CommandError::Failed);
                    }
                    return response.get("result").cloned().ok_or(CommandError::Failed);
                }
            } else {
                self.output
                    .set_read_timeout(Some(self.remaining().map_err(|_| CommandError::Deadline)?))
                    .map_err(|_| DeliveryError::Render)?;
                let mut block = [0; 16_384];
                let count = self.output.read(&mut block).map_err(CommandError::io)?;
                if count == 0 {
                    return Err(CommandError::PipeClosed);
                }
                if self.buffered.len() + count > MAX_FRAME {
                    return Err(CommandError::Failed);
                }
                self.buffered.extend_from_slice(&block[..count]);
            }
            self.remaining().map_err(|_| CommandError::Deadline)?;
        }
    }
    pub(crate) fn print(&mut self, url: &str) -> DeliveryResult<Vec<u8>> {
        let result = self.print_document(url);
        if let Err(error) = &result {
            let stage = self.stage;
            let cause = if matches!(error, DeliveryError::Integrity) || stage == "integrity" {
                "integrity"
            } else if self.remaining().is_err() {
                "deadline"
            } else {
                self.failure_cause
            };
            let elapsed_ms = self.started.elapsed().as_millis() as u64;
            let remaining_ms = self.remaining().map(|d| d.as_millis() as u64).unwrap_or(0);
            // A diagnostic wait must never reap/release the child PID before
            // cleanup signals its owned process group. Use only retained status.
            let cleanup_ok = self.cleanup().is_ok();
            let child_status = match self.exit_status {
                Some(status) if status.success() => "exited_success",
                Some(_) => "exited_unsuccessful",
                None => "unavailable",
            };
            tracing::warn!(
                stage,
                cause,
                elapsed_ms,
                remaining_ms,
                child_status,
                cleanup_ok,
                "owned Chrome render failed"
            );
        }
        result
    }
    fn print_document(&mut self, url: &str) -> DeliveryResult<Vec<u8>> {
        self.stage = "target";
        let target = self.command("Target.createTarget", json!({"url":"about:blank"}), None)?;
        let target = target["targetId"].as_str().ok_or(DeliveryError::Render)?;
        self.stage = "attach";
        let attached = self.command(
            "Target.attachToTarget",
            json!({"targetId":target,"flatten":true}),
            None,
        )?;
        let session = attached["sessionId"]
            .as_str()
            .ok_or(DeliveryError::Render)?;
        self.stage = "page_enable";
        self.command("Page.enable", json!({}), Some(session))?;
        // The no-startup-window target is initially inactive. Background font
        // readiness can stay pending until this owned page is activated.
        self.stage = "activation";
        self.command("Page.bringToFront", json!({}), Some(session))?;
        self.stage = "navigation";
        let navigation = self.command("Page.navigate", json!({"url":url}), Some(session))?;
        if navigation.get("errorText").is_some() {
            return Err(DeliveryError::Render);
        }
        self.stage = "readiness";
        let readiness_started = Instant::now();
        self.await_document_ready(url, session)?;
        tracing::debug!(
            operation = "document_readiness",
            elapsed_ms = readiness_started.elapsed().as_millis() as u64,
            "owned Chrome protocol stage completed"
        );
        self.stage = "print";
        let printed = self.command("Page.printToPDF", json!({"printBackground":true,"displayHeaderFooter":false,"preferCSSPageSize":true,"transferMode":"ReturnAsBase64"}), Some(session))?;
        self.stage = "integrity";
        let data = printed["data"].as_str().ok_or(DeliveryError::Render)?;
        if data.len() > MAX_PDF_BYTES.div_ceil(3) * 4 {
            return Err(DeliveryError::Render);
        }
        let bytes = STANDARD
            .decode(data)
            .map_err(|_| DeliveryError::Integrity)?;
        verify_chrome_pdf(&bytes)?;
        // Printing succeeded explicitly. Browser.close is the supported
        // shutdown request; any remaining owned helpers are forcibly reaped.
        self.stage = "shutdown";
        self.command("Browser.close", json!({}), None)?;
        self.stage = "cleanup";
        self.failure_cause = "cleanup";
        self.cleanup()?;
        tracing::debug!(
            elapsed_ms = self.started.elapsed().as_millis() as u64,
            "owned Chrome render completed"
        );
        Ok(bytes)
    }
    fn await_document_ready(&mut self, url: &str, session: &str) -> DeliveryResult<()> {
        // Page.navigate acknowledges navigation before the new document is
        // necessarily installed. Never await load on the previous blank page.
        // Once the owned document is complete, await its fonts and thermal task.
        let expected = serde_json::to_string(url).map_err(|_| DeliveryError::Render)?;
        let expression = format!(
            "(async()=>{{if(document.URL!=={expected}||document.readyState!=='complete')return {{ready:false}};await document.fonts.ready;await new Promise(r=>setTimeout(r,0));return {{ready:document.URL==={expected}&&document.fonts.status==='loaded'&&!!document.body&&document.body.innerText.length>0}}}})()"
        );
        loop {
            self.remaining()?;
            match self.command_detailed(
                "Runtime.evaluate",
                json!({"expression":expression,"awaitPromise":true,"returnByValue":true}),
                Some(session),
            ) {
                Ok(readiness) if readiness.get("exceptionDetails").is_some() => {
                    self.failure_cause = "evaluation_exception";
                    return Err(DeliveryError::Render);
                }
                Ok(readiness) if readiness["result"]["value"]["ready"] == true => return Ok(()),
                Ok(readiness) if readiness["result"]["value"]["ready"] == false => {
                    std::thread::sleep(Duration::from_millis(10).min(self.remaining()?));
                }
                Err(CommandError::NavigationContextChanged) => {
                    std::thread::sleep(Duration::from_millis(10).min(self.remaining()?));
                }
                Ok(_) => {
                    self.failure_cause = "invalid_readiness";
                    return Err(DeliveryError::Render);
                }
                Err(CommandError::Failed | CommandError::Deadline | CommandError::PipeClosed) => {
                    return Err(DeliveryError::Render);
                }
            }
        }
    }
    fn cleanup(&mut self) -> DeliveryResult<()> {
        if self.reaped {
            return Ok(());
        }
        unsafe extern "C" {
            fn kill(pid: i32, signal: i32) -> i32;
        }
        // Dedicated process group created above. Never match/kill by app name.
        unsafe {
            kill(-(self.child.id() as i32), 9);
        }
        let _ = self.child.kill();
        let deadline = Instant::now() + Duration::from_secs(2);
        loop {
            match self.child.try_wait() {
                Ok(Some(status)) => {
                    self.exit_status = Some(status);
                    self.reaped = true;
                    return Ok(());
                }
                Ok(None) if Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(10))
                }
                _ => return Err(DeliveryError::Render),
            }
        }
    }
}
impl Drop for OwnedChrome {
    fn drop(&mut self) {
        let _ = self.cleanup();
    }
}

/// Fail-closed validator for Chrome/Skia's complete standalone classic-xref
/// output. The print protocol supplies final bytes; file presence/EOF alone
/// never establishes completion. Other PDF encodings need a reviewed parser.
pub(crate) fn verify_chrome_pdf(bytes: &[u8]) -> DeliveryResult<()> {
    super::render::verify_pdf(bytes)?;
    let end = bytes
        .iter()
        .rposition(|byte| !byte.is_ascii_whitespace())
        .ok_or(DeliveryError::Integrity)?
        + 1;
    let bytes = &bytes[..end];
    if !bytes.ends_with(b"%%EOF") {
        return Err(DeliveryError::Integrity);
    }
    let marker = bytes
        .windows(9)
        .rposition(|part| part == b"startxref")
        .ok_or(DeliveryError::Integrity)?;
    let tail = std::str::from_utf8(&bytes[marker..]).map_err(|_| DeliveryError::Integrity)?;
    let mut tokens = tail.split_ascii_whitespace();
    if tokens.next() != Some("startxref") {
        return Err(DeliveryError::Integrity);
    }
    let offset = tokens
        .next()
        .and_then(|s| s.parse::<usize>().ok())
        .ok_or(DeliveryError::Integrity)?;
    if tokens.next() != Some("%%EOF") || tokens.next().is_some() || offset >= marker {
        return Err(DeliveryError::Integrity);
    }
    let section =
        std::str::from_utf8(&bytes[offset..marker]).map_err(|_| DeliveryError::Integrity)?;
    let (entries, trailer) = section
        .split_once("trailer")
        .ok_or(DeliveryError::Integrity)?;
    let mut fields = entries.split_ascii_whitespace();
    if fields.next() != Some("xref") || fields.next() != Some("0") {
        return Err(DeliveryError::Integrity);
    }
    let size = fields
        .next()
        .and_then(|s| s.parse::<usize>().ok())
        .filter(|n| (2..=100_000).contains(n))
        .ok_or(DeliveryError::Integrity)?;
    let mut offsets = vec![None; size];
    for (number, slot) in offsets.iter_mut().enumerate() {
        let address = fields
            .next()
            .and_then(|s| s.parse::<usize>().ok())
            .ok_or(DeliveryError::Integrity)?;
        let generation = fields.next().ok_or(DeliveryError::Integrity)?;
        match fields.next() {
            Some("f") if number == 0 && generation == "65535" && address == 0 => {}
            Some("n") if number > 0 && generation == "00000" && address > 0 && address < offset => {
                *slot = Some(address);
            }
            _ => return Err(DeliveryError::Integrity),
        }
    }
    if fields.next().is_some() {
        return Err(DeliveryError::Integrity);
    }
    let trailer = trailer.replace("<<", " ").replace(">>", " ");
    let trailer: Vec<_> = trailer.split_ascii_whitespace().collect();
    let scalar = |key: &str| {
        trailer
            .iter()
            .position(|s| *s == key)
            .and_then(|i| trailer.get(i + 1))
            .and_then(|s| s.parse::<usize>().ok())
    };
    if scalar("/Size") != Some(size) || trailer.contains(&"/Prev") || trailer.contains(&"/Encrypt")
    {
        return Err(DeliveryError::Integrity);
    }
    let root = scalar("/Root")
        .filter(|n| *n < size)
        .ok_or(DeliveryError::Integrity)?;
    let mut order: Vec<_> = offsets.iter().flatten().copied().collect();
    order.sort_unstable();
    if order.windows(2).any(|pair| pair[0] == pair[1]) {
        return Err(DeliveryError::Integrity);
    }
    let object = |number: usize| -> DeliveryResult<&[u8]> {
        let start = offsets
            .get(number)
            .and_then(|address| *address)
            .ok_or(DeliveryError::Integrity)?;
        let end = order
            .iter()
            .find(|address| **address > start)
            .copied()
            .unwrap_or(offset);
        let body = &bytes[start..end];
        let header = format!("{number} 0 obj");
        let end = body
            .iter()
            .rposition(|byte| !byte.is_ascii_whitespace())
            .ok_or(DeliveryError::Integrity)?
            + 1;
        if !body.starts_with(header.as_bytes())
            || body
                .get(header.len())
                .is_none_or(|byte| !byte.is_ascii_whitespace())
            || !body[..end].ends_with(b"endobj")
        {
            return Err(DeliveryError::Integrity);
        }
        Ok(body)
    };
    let root_body = std::str::from_utf8(object(root)?).map_err(|_| DeliveryError::Integrity)?;
    if !root_body.contains("/Type /Catalog") {
        return Err(DeliveryError::Integrity);
    }
    let root_fields: Vec<_> = root_body.split_ascii_whitespace().collect();
    let pages = root_fields
        .iter()
        .position(|s| *s == "/Pages")
        .and_then(|i| root_fields.get(i + 1))
        .and_then(|s| s.parse::<usize>().ok())
        .ok_or(DeliveryError::Integrity)?;
    let page_body = std::str::from_utf8(object(pages)?).map_err(|_| DeliveryError::Integrity)?;
    let count = page_body.split_ascii_whitespace().collect::<Vec<_>>();
    let count = count
        .iter()
        .position(|s| *s == "/Count")
        .and_then(|i| count.get(i + 1))
        .and_then(|s| s.parse::<usize>().ok())
        .filter(|count| *count > 0)
        .ok_or(DeliveryError::Integrity)?;
    if !page_body.contains("/Type /Pages") || !page_body.contains("/Kids") {
        return Err(DeliveryError::Integrity);
    }
    let mut actual = 0;
    for number in 1..size {
        let body = object(number)?;
        let header_end = body
            .windows(6)
            .position(|s| s == b"stream")
            .unwrap_or(body.len());
        if body[..header_end]
            .windows(12)
            .any(|s| s == b"/Type /Page\n")
        {
            actual += 1;
        }
    }
    if actual != count {
        return Err(DeliveryError::Integrity);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn complete_pdf() -> Vec<u8> {
        let mut bytes = b"%PDF-1.4\n".to_vec();
        let mut offsets = vec![0];
        for (i, body) in [
            "<</Type /Catalog\n/Pages 2 0 R>>",
            "<</Type /Pages\n/Count 1\n/Kids [3 0 R]>>",
            "<</Type /Page\n/Parent 2 0 R\n/MediaBox [0 0 595 842]>>",
        ]
        .iter()
        .enumerate()
        {
            offsets.push(bytes.len());
            bytes.extend_from_slice(format!("{} 0 obj\n{}\nendobj\n", i + 1, body).as_bytes());
        }
        let start = bytes.len();
        bytes.extend_from_slice(b"xref\n0 4\n0000000000 65535 f \n");
        for offset in offsets.iter().skip(1) {
            bytes.extend_from_slice(format!("{offset:010} 00000 n \n").as_bytes());
        }
        bytes.extend_from_slice(
            format!("trailer\n<</Size 4\n/Root 1 0 R>>\nstartxref\n{start}\n%%EOF\n").as_bytes(),
        );
        bytes
    }
    #[test]
    fn generated_pdf_needs_complete_xref_catalog_and_nonempty_page_tree() {
        let bytes = complete_pdf();
        verify_chrome_pdf(&bytes).unwrap();
        for short in [
            b"%PDF-1.4\npartial\n%%EOF\n".to_vec(),
            bytes[..bytes.len() - 8].to_vec(),
            [bytes.clone(), b"partial".to_vec()].concat(),
        ] {
            assert!(verify_chrome_pdf(&short).is_err());
        }
        let invalid = String::from_utf8(bytes.clone())
            .unwrap()
            .replace("/Count 1", "/Count 0")
            .into_bytes();
        assert!(verify_chrome_pdf(&invalid).is_err());
        let invalid = String::from_utf8(bytes)
            .unwrap()
            .replace("0000000009 00000 n", "0000000008 00000 n")
            .into_bytes();
        assert!(verify_chrome_pdf(&invalid).is_err());
    }
    #[test]
    fn stalled_or_malformed_pipe_is_bounded_and_owned_child_is_reaped() {
        for script in ["sleep 60", r"printf 'malformed\000' >&4; sleep 60"] {
            let mut command = Command::new("/bin/sh");
            command.args(["-c", script]);
            let started = Instant::now();
            let mut browser = OwnedChrome::spawn(command, Duration::from_millis(150)).unwrap();
            assert!(browser.print("file:///synthetic-fixture.html").is_err());
            browser.cleanup().unwrap();
            assert!(browser.reaped);
            assert!(started.elapsed() < Duration::from_secs(3));
        }
    }
    #[test]
    fn document_readiness_waits_for_navigation_and_rejects_other_errors() {
        let script = r#"
import json,os,sys
attempt=0
while True:
    frame=bytearray()
    while True:
        byte=os.read(3,1)
        if not byte: sys.exit(0)
        if byte==b'\0': break
        frame.extend(byte)
    request=json.loads(frame)
    attempt+=1
    response={'id':request['id']}
    if sys.argv[1]=='recover' and attempt==1:
        response['error']={'code':-32000,'message':'Execution context was destroyed.'}
    elif sys.argv[1]=='fatal':
        response['error']={'code':-32601,'message':'Unknown method'}
    elif sys.argv[1]=='malformed':
        response['result']={}
    else:
        response['result']={'result':{'value':{'ready':sys.argv[1]=='recover' and attempt>=3}}}
    os.write(4,json.dumps(response).encode()+b'\0')
"#;
        for mode in ["recover", "fatal", "malformed", "never-ready"] {
            let mut command = Command::new("/usr/bin/python3");
            command.args(["-c", script, mode]);
            let started = Instant::now();
            let timeout = if mode == "never-ready" {
                Duration::from_millis(150)
            } else {
                Duration::from_secs(2)
            };
            let mut browser = OwnedChrome::spawn(command, timeout).unwrap();
            assert_eq!(
                browser
                    .await_document_ready("file:///synthetic-fixture.html", "owned-session")
                    .is_ok(),
                mode == "recover"
            );
            browser.cleanup().unwrap();
            assert!(browser.reaped);
            assert!(started.elapsed() < Duration::from_secs(3));
        }
    }
}

#[cfg(test)]
#[path = "chrome_protocol_activation_tests.rs"]
mod activation_tests;
