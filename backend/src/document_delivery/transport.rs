use super::contract::{DeliveryError, DeliveryResult, RecipientSnapshot, checksum, safe_id};
use super::render::{private_write, verify_pdf};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;

pub struct VerifiedAttachment {
    pub filename: String,
    pub pdf: Vec<u8>,
    pub checksum: String,
}
impl std::fmt::Debug for VerifiedAttachment {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("VerifiedAttachment")
            .field("checksum", &self.checksum)
            .field("bytes", &self.pdf.len())
            .finish()
    }
}
impl VerifiedAttachment {
    pub fn new(filename: String, pdf: Vec<u8>, expected_checksum: &str) -> DeliveryResult<Self> {
        verify_pdf(&pdf)?;
        if checksum(&pdf) != expected_checksum
            || !filename.ends_with(".pdf")
            || filename.len() > 160
            || filename
                .bytes()
                .any(|c| !c.is_ascii_alphanumeric() && !b"._-".contains(&c))
        {
            return Err(DeliveryError::Integrity);
        }
        Ok(Self {
            filename,
            checksum: expected_checksum.to_owned(),
            pdf,
        })
    }
}
pub struct DocumentMessage {
    /// The shop it is from, so news about it finds its way back.
    pub business_id: String,
    pub dedupe_key: String,
    pub recipient: RecipientSnapshot,
    pub subject: String,
    pub text: String,
    pub attachment: VerifiedAttachment,
}
impl std::fmt::Debug for DocumentMessage {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DocumentMessage")
            .field("dedupe_key", &self.dedupe_key)
            .field("message", &"[redacted]")
            .finish()
    }
}
impl DocumentMessage {
    pub fn validate(&self) -> DeliveryResult<()> {
        self.recipient.validate()?;
        if !safe_id(&self.dedupe_key)
            || self.dedupe_key.len() < 8
            || self.subject.is_empty()
            || self.subject.len() > 256
            || self.subject.chars().any(char::is_control)
            || self.text.len() > 200_000
        {
            return Err(DeliveryError::Validation("message"));
        }
        if !self.attachment.filename.ends_with(".pdf")
            || self.attachment.filename.len() > 160
            || self
                .attachment
                .filename
                .bytes()
                .any(|c| !c.is_ascii_alphanumeric() && !b"._-".contains(&c))
            || checksum(&self.attachment.pdf) != self.attachment.checksum
        {
            return Err(DeliveryError::Integrity);
        }
        verify_pdf(&self.attachment.pdf)
    }
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TransportOutcome {
    /// Local capture is useful evidence but never provider/inbox receipt.
    LocalCaptured,
    Accepted {
        provider_message_id: String,
    },
    RetryableBeforeAcceptance {
        code: &'static str,
    },
    Uncertain {
        code: &'static str,
    },
    Rejected {
        code: &'static str,
    },
}
/// Non-serializable, single-use admission, created before claiming/rendering.
/// External implementations bind this to their own instance and a short TTL.
pub struct TransportAdmission {
    owner: Option<String>,
    expires: std::time::Instant,
}
pub enum AdmissionDecision {
    Granted(TransportAdmission),
    Deferred,
}
impl TransportAdmission {
    pub(crate) fn external(owner: String) -> Self {
        Self {
            owner: Some(owner),
            expires: std::time::Instant::now() + std::time::Duration::from_secs(300),
        }
    }
    pub(crate) fn permits(&self, owner: &str) -> bool {
        self.owner.as_deref() == Some(owner) && std::time::Instant::now() < self.expires
    }
}
pub trait DocumentTransport: Send + Sync {
    fn admit(
        &self,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<AdmissionDecision>> + Send + '_>> {
        Box::pin(async {
            Ok(AdmissionDecision::Granted(TransportAdmission {
                owner: None,
                expires: std::time::Instant::now() + std::time::Duration::from_secs(300),
            }))
        })
    }
    fn send_admitted<'a>(
        &'a self,
        message: &'a DocumentMessage,
        admission: TransportAdmission,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<TransportOutcome>> + Send + 'a>> {
        Box::pin(async move {
            if admission.owner.is_some() || std::time::Instant::now() >= admission.expires {
                return Err(DeliveryError::Forbidden);
            }
            self.send(message).await
        })
    }
    fn send<'a>(
        &'a self,
        message: &'a DocumentMessage,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<TransportOutcome>> + Send + 'a>>;
}
pub struct DisabledTransport;
impl DocumentTransport for DisabledTransport {
    fn send<'a>(
        &'a self,
        _message: &'a DocumentMessage,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<TransportOutcome>> + Send + 'a>> {
        Box::pin(async {
            Ok(TransportOutcome::Rejected {
                code: "transport_disabled",
            })
        })
    }
}
#[derive(Debug, Clone)]
pub struct LocalSpoolTransport {
    directory: PathBuf,
}
impl LocalSpoolTransport {
    /// `local_preview` is a server configuration gate. Production callers
    /// must never infer it from request Origin/Host headers.
    pub fn new(directory: PathBuf, local_preview: bool) -> DeliveryResult<Self> {
        if !local_preview || !directory.is_absolute() || directory.is_symlink() {
            return Err(DeliveryError::Forbidden);
        }
        std::fs::create_dir_all(&directory).map_err(|_| DeliveryError::Storage)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&directory, std::fs::Permissions::from_mode(0o700))
                .map_err(|_| DeliveryError::Storage)?;
        }
        Ok(Self { directory })
    }
    pub fn mime(message: &DocumentMessage) -> DeliveryResult<Vec<u8>> {
        message.validate()?;
        let boundary = format!("kawave_{}", message.dedupe_key);
        let subject = STANDARD.encode(message.subject.as_bytes());
        let text = wrapped_base64(message.text.as_bytes());
        let pdf = wrapped_base64(&message.attachment.pdf);
        Ok(format!("From: Kawave local capture <capture@localhost.invalid>\r\nTo: {}\r\nSubject: =?UTF-8?B?{}?=\r\nMIME-Version: 1.0\r\nX-Kawave-Dedupe-Key: {}\r\nContent-Type: multipart/mixed; boundary=\"{}\"\r\n\r\n--{}\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n{}\r\n--{}\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename=\"{}\"\r\nContent-Transfer-Encoding: base64\r\n\r\n{}\r\n--{}--\r\n", message.recipient.email, subject, message.dedupe_key, boundary, boundary, text, boundary, message.attachment.filename, pdf, boundary).into_bytes())
    }
}
fn wrapped_base64(bytes: &[u8]) -> String {
    STANDARD
        .encode(bytes)
        .as_bytes()
        .chunks(76)
        .map(|chunk| String::from_utf8_lossy(chunk).into_owned())
        .collect::<Vec<_>>()
        .join("\r\n")
}
impl DocumentTransport for LocalSpoolTransport {
    fn send<'a>(
        &'a self,
        message: &'a DocumentMessage,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<TransportOutcome>> + Send + 'a>> {
        Box::pin(async move {
            let bytes = Self::mime(message)?;
            let path = self.directory.join(format!("{}.eml", message.dedupe_key));
            tokio::task::spawn_blocking(move || {
                if path.is_symlink() {
                    return Err(DeliveryError::Storage);
                }
                // Publish only a complete fsynced file. A failed partial write
                // never occupies the durable dedupe path.
                let temporary =
                    path.with_extension(format!("{}-tmp", uuid::Uuid::new_v4().simple()));
                let result = (|| {
                    private_write(&temporary, &bytes)?;
                    match std::fs::hard_link(&temporary, &path) {
                        Ok(()) => Ok(()),
                        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                            if path.is_symlink() {
                                return Err(DeliveryError::Storage);
                            }
                            if std::fs::read(&path).map_err(|_| DeliveryError::Storage)? == bytes {
                                Ok(())
                            } else {
                                Err(DeliveryError::IdempotencyMismatch)
                            }
                        }
                        Err(_) => Err(DeliveryError::Storage),
                    }
                })();
                let _ = std::fs::remove_file(temporary);
                result?;
                Ok(TransportOutcome::LocalCaptured)
            })
            .await
            .map_err(|_| DeliveryError::Transport)?
        })
    }
}
