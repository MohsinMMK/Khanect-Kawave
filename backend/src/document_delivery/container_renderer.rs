//! Production renderer boundary: a locally provisioned, digest-pinned image.
//! Construction never pulls/builds/runs an image. Runtime has no network and
//! receives only one private job directory, never API credentials or DB mounts.
use super::contract::{DeliveryError, DeliveryResult, valid_checksum};
use super::render::{MAX_PDF_BYTES, PdfRenderer, PrivateDirectory, private_write, verify_pdf};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[derive(Clone, Debug)]
pub struct ContainerRenderer {
    docker: PathBuf,
    image: String,
    timeout: Duration,
    uid: u32,
    gid: u32,
}
impl ContainerRenderer {
    /// The caller must configure an approved image digest and non-root owner
    /// matching the API job directory. No credentials are forwarded to it.
    pub fn new(
        docker: PathBuf,
        image: String,
        timeout: Duration,
        uid: u32,
        gid: u32,
    ) -> DeliveryResult<Self> {
        let (name, digest) = image
            .split_once("@sha256:")
            .ok_or(DeliveryError::Validation("renderer image digest"))?;
        if !docker.is_absolute()
            || !docker.is_file()
            || docker.is_symlink()
            || name.is_empty()
            || name.starts_with('-')
            || name.len() > 256
            || !name
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"/._:-".contains(&c))
            || !valid_checksum(digest)
            || uid == 0
            || gid == 0
            || !(Duration::from_secs(1)..=Duration::from_secs(30)).contains(&timeout)
        {
            return Err(DeliveryError::Validation(
                "container renderer configuration",
            ));
        }
        Ok(Self {
            docker,
            image,
            timeout,
            uid,
            gid,
        })
    }
    pub(crate) fn arguments(&self, directory: &Path, name: &str) -> Vec<OsString> {
        let mut args: Vec<OsString> = [
            "run",
            "--rm",
            "--pull=never",
            "--init",
            "--network=none",
            "--read-only",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges",
            "--memory=512m",
            "--memory-swap=512m",
            "--cpus=1",
            "--pids-limit=96",
            "--shm-size=64m",
            "--ulimit=nofile=256:256",
            "--ulimit=core=0:0",
            "--ulimit=fsize=10485760:10485760",
            "--stop-timeout=2",
            "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=64m,mode=1777",
            "--env=HOME=/tmp",
            "--env=XDG_CACHE_HOME=/tmp/cache",
            "--workdir=/tmp",
            "--env=TMPDIR=/tmp",
            "--env=LANG=C.UTF-8",
            "--entrypoint=/usr/bin/timeout",
        ]
        .into_iter()
        .map(Into::into)
        .collect();
        args.extend([
            format!("--name={name}").into(),
            format!("--user={}:{}", self.uid, self.gid).into(),
            format!(
                "--mount=type=bind,src={},dst=/work/document.html,readonly",
                directory.join("document.html").display()
            )
            .into(),
            format!(
                "--mount=type=bind,src={},dst=/output",
                directory.join("output").display()
            )
            .into(),
            self.image.clone().into(),
            "--signal=TERM".into(),
            "--kill-after=2s".into(),
            format!("{}s", self.timeout.as_secs()).into(),
            "/usr/bin/chromium".into(),
        ]);
        args.extend(
            [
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
                "--virtual-time-budget=1000",
                "--host-resolver-rules=MAP * ~NOTFOUND",
                "--user-data-dir=/tmp/profile",
                "--print-to-pdf=/output/document.pdf",
                "file:///work/document.html",
            ]
            .into_iter()
            .map(Into::into),
        );
        args
    }
    fn command(&self) -> Command {
        let mut command = Command::new(&self.docker);
        // Docker's client may read its configured local context. Its HOME is
        // not forwarded into the image; API/provider environment is cleared.
        command.env_clear().env("PATH", "/usr/bin:/bin");
        if let Some(home) = std::env::var_os("HOME") {
            command.env("HOME", home);
        }
        command
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            command.process_group(0);
        }
        command
    }
    fn remove_owned(&self, name: &str) {
        let mut command = self.command();
        command.args(["rm", "--force", name]);
        if let Ok(mut child) = command.spawn() {
            let _ = wait_bounded(&mut child, Duration::from_secs(3));
        }
    }
}
fn wait_bounded(child: &mut std::process::Child, timeout: Duration) -> DeliveryResult<()> {
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                return if status.success() {
                    Ok(())
                } else {
                    Err(DeliveryError::Render)
                };
            }
            Ok(None) if started.elapsed() < timeout => {
                std::thread::sleep(Duration::from_millis(20))
            }
            _ => {
                #[cfg(unix)]
                {
                    unsafe extern "C" {
                        fn kill(pid: i32, signal: i32) -> i32;
                    }
                    // Only the still-owned child process group, before reaping.
                    unsafe {
                        kill(-(child.id() as i32), 9);
                    }
                }
                let _ = child.kill();
                let _ = child.wait();
                return Err(DeliveryError::Render);
            }
        }
    }
}
impl PdfRenderer for ContainerRenderer {
    fn render(&self, html: &str) -> DeliveryResult<Vec<u8>> {
        if html.len() > 4_000_000 {
            return Err(DeliveryError::Validation("render input too large"));
        }
        let directory = PrivateDirectory::new()?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let owner = std::fs::metadata(&directory.0).map_err(|_| DeliveryError::Render)?;
            if owner.uid() != self.uid || owner.gid() != self.gid {
                return Err(DeliveryError::Forbidden);
            }
        }
        // Docker mount grammar is comma-delimited. A configured unusual TMPDIR
        // must fail instead of adding an unintended mount option.
        if directory
            .0
            .as_os_str()
            .to_str()
            .is_none_or(|path| path.contains(','))
        {
            return Err(DeliveryError::Validation("renderer temporary directory"));
        }
        private_write(&directory.0.join("document.html"), html.as_bytes())?;
        let mut output_builder = std::fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            output_builder.mode(0o700);
        }
        output_builder
            .create(directory.0.join("output"))
            .map_err(|_| DeliveryError::Storage)?;
        let name = format!("kawave-render-{}", uuid::Uuid::new_v4().simple());
        let mut command = self.command();
        command.args(self.arguments(&directory.0, &name));
        let mut child = command.spawn().map_err(|_| DeliveryError::Render)?;
        // Container-local timeout also expires if the API/client dies. The
        // outer deadline includes daemon startup; cleanup targets only this
        // generated name and does not inspect/delete incumbent containers.
        let result = wait_bounded(&mut child, self.timeout + Duration::from_secs(5));
        self.remove_owned(&name);
        result?;
        let path = directory.0.join("output/document.pdf");
        let metadata = std::fs::symlink_metadata(&path).map_err(|_| DeliveryError::Render)?;
        if !metadata.is_file() || metadata.len() > MAX_PDF_BYTES as u64 {
            return Err(DeliveryError::Render);
        }
        let bytes = std::fs::read(path).map_err(|_| DeliveryError::Render)?;
        verify_pdf(&bytes)?;
        Ok(bytes)
    }
}
