//! Explicit menu restart: pinned native identity, independent helper, nonforcing exit.
use std::path::{Path, PathBuf};

#[cfg(windows)]
use {
    std::{
        ffi::OsString,
        io,
        os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
        sync::{Mutex, atomic::{AtomicBool, Ordering}},
        time::{Duration, Instant},
    },
    windows_sys::Win32::{
        Foundation::{ERROR_ALREADY_EXISTS, GetLastError, WAIT_OBJECT_0, WAIT_TIMEOUT},
        System::Threading::{CreateEventW, OpenEventW, PROCESS_SYNCHRONIZE, SetEvent, WaitForSingleObject},
    },
};

#[cfg(windows)]
static PENDING: AtomicBool = AtomicBool::new(false);
#[cfg(windows)]
static CONFIRMATION: Mutex<Option<RestartConfirmation>> = Mutex::new(None);

#[cfg(any(windows, test))]
fn valid_target(port: u16, pid: u32, created_ms: u64) -> bool {
    port != 0 && pid != 0 && created_ms != 0
}

#[cfg(any(windows, test))]
fn launcher(root: &Path) -> Result<PathBuf, String> {
    workspace_service::application_paths::validate_install_root(root).map_err(|e| e.to_string())?;
    let path = root.join("CodeCodex.exe");
    let metadata = std::fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
    if !metadata.is_file() || metadata.file_type().is_symlink() {
        return Err("The managed launcher is not a regular file.".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return Err("Redirected managed launcher refused.".into());
        }
    }
    Ok(path)
}

#[cfg(windows)]
fn installation() -> Result<crate::discovery::CodexInstallation, String> {
    crate::discovery::discover_codex(None, None, crate::discovery::ChannelPreference::Stable)
        .map_err(|e| e.to_string())
}

#[cfg(windows)]
struct RestartConfirmation {
    epoch: u64,
    token: String,
    event: OwnedHandle,
}

#[cfg(windows)]
fn event_name(token: &str) -> Result<Vec<u16>, String> {
    if token.len() != 43 || !token.bytes().all(|byte|
        byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_'
    ) {
        return Err("Invalid restart confirmation.".into());
    }
    Ok(format!(r"Local\CodeCodexMenuRestart-{token}").encode_utf16().chain([0]).collect())
}

#[cfg(windows)]
impl RestartConfirmation {
    fn new(epoch: u64) -> Result<Self, String> {
        let token = cdp_client::CapabilityToken::generate().expose().to_owned();
        let name = event_name(&token)?;
        // Manual reset keeps a receipt that arrives before the independent worker opens it.
        let raw = unsafe { CreateEventW(std::ptr::null(), 1, 0, name.as_ptr()) };
        let already_exists = unsafe { GetLastError() } == ERROR_ALREADY_EXISTS;
        if raw.is_null() {
            return Err(format!("Creating the restart confirmation failed: {}", io::Error::last_os_error()));
        }
        let event = unsafe { OwnedHandle::from_raw_handle(raw) };
        if already_exists {
            return Err("The restart confirmation event already exists.".into());
        }
        Ok(Self { epoch, token, event })
    }

    fn confirm(&self, epoch: u64, token: &str) -> Result<(), String> {
        if self.epoch != epoch || self.token != token {
            return Err("The restart confirmation does not match this document and operation.".into());
        }
        if unsafe { SetEvent(self.event.as_raw_handle()) } == 0 {
            return Err(format!("Signalling the restart confirmation failed: {}", io::Error::last_os_error()));
        }
        Ok(())
    }
}

#[cfg(windows)]
fn wait_for_confirmation(token: &str, timeout_ms: u32) -> Result<(), String> {
    let name = event_name(token)?;
    let raw = unsafe { OpenEventW(PROCESS_SYNCHRONIZE, 0, name.as_ptr()) };
    if raw.is_null() {
        return Err(format!("Opening the restart confirmation failed: {}", io::Error::last_os_error()));
    }
    let event = unsafe { OwnedHandle::from_raw_handle(raw) };
    match unsafe { WaitForSingleObject(event.as_raw_handle(), timeout_ms) } {
        WAIT_OBJECT_0 => Ok(()),
        WAIT_TIMEOUT => Err("The menu did not confirm the restart. No shutdown was requested.".into()),
        _ => Err(format!("Waiting for the restart confirmation failed: {}", io::Error::last_os_error())),
    }
}

pub(crate) fn confirm(epoch: u64, token: &str) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = (epoch, token);
        Err("Restart is unavailable on this platform.".into())
    }
    #[cfg(windows)]
    CONFIRMATION.lock().expect("restart confirmation lock")
        .as_ref().ok_or("No Code-Codex restart is pending.")?.confirm(epoch, token)
}

pub(crate) async fn schedule(
    port: u16,
    root: PathBuf,
    epoch: u64,
    current: impl Fn() -> bool,
    on_failure: impl FnOnce() + Send + 'static,
) -> Result<String, String> {
    #[cfg(not(windows))]
    {
        let _ = (port, root, epoch, current, on_failure);
        Err("Restart is unavailable on this platform.".into())
    }
    #[cfg(windows)]
    {
        if PENDING.swap(true, Ordering::AcqRel) {
            return Err("A Code-Codex restart is already pending.".into());
        }
        let result = async {
            let started = Instant::now();
            launcher(&root)?;
            let image = installation()?.executable;
            let target = tokio::task::spawn_blocking(move ||
                crate::process_guard::AttachedProcess::for_restart_listener(port, &image)
            ).await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())?;
            let target_checked_ms = started.elapsed().as_millis();
            let confirmation = RestartConfirmation::new(epoch)?;
            let args: Vec<OsString> = vec![
                "menu-restart".into(),
                "--port".into(), port.to_string().into(),
                "--pid".into(), target.pid().to_string().into(),
                "--created-ms".into(), target.created_ms().to_string().into(),
                format!("--confirmation={}", confirmation.token).into(),
            ];
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            if !current() {
                return Err("The restart request belongs to an inactive document. No shutdown was scheduled.".into());
            }
            let broker_started = std::time::SystemTime::now();
            let pid = crate::activation_lifetime::broker(&exe, &args).await.map_err(|e| e.to_string())?;
            let handle = crate::process_guard::retain_native_identity(pid, broker_started, &exe, None)
                .map_err(|e| e.to_string())?;
            let token = confirmation.token.clone();
            *CONFIRMATION.lock().expect("restart confirmation lock") = Some(confirmation);
            tokio::spawn(async move {
                let failed = loop {
                    match crate::process_guard::process_handle_exit_code(&handle) {
                        Ok(None) => tokio::time::sleep(Duration::from_millis(500)).await,
                        Ok(Some(code)) => break code != 0,
                        Err(_) => break true,
                    }
                };
                CONFIRMATION.lock().expect("restart confirmation lock").take();
                PENDING.store(false, Ordering::Release);
                if failed {
                    on_failure();
                }
            });
            crate::runtime_log::record("launcher", "menu restart", "scheduled", serde_json::json!({
                "code": "CC-MENU-RESTART-001", "workerPid": pid, "targetPid": target.pid(),
                "targetCheckedMs": target_checked_ms, "elapsedMs": started.elapsed().as_millis(),
                "force": false
            }));
            Ok(token)
        }.await;
        if result.is_err() {
            PENDING.store(false, Ordering::Release);
        }
        result
    }
}

pub(crate) async fn run(port: u16, pid: u32, created_ms: u64, confirmation: String) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = (port, pid, created_ms, confirmation);
        Err("Restart is unavailable on this platform.".into())
    }
    #[cfg(windows)]
    {
        use crate::process_guard::AttachedProcess;
        use std::os::windows::process::CommandExt;

        let started = Instant::now();
        if !valid_target(port, pid, created_ms) {
            return Err("Invalid restart target identity.".into());
        }
        let image = installation()?.executable;
        let root = workspace_service::application_paths::install_root()
            .map_err(|e| e.to_string())?.ok_or("Managed installation unavailable.")?;
        let root = dunce::canonicalize(root).map_err(|e| e.to_string())?;
        let worker = dunce::canonicalize(std::env::current_exe().map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        if !worker.starts_with(&root) {
            return Err("The restart helper does not belong to this installation.".into());
        }
        let executable = launcher(&root)?;
        let check = image.clone();
        let target = tokio::task::spawn_blocking(move || {
            // The parent may still be returning the schedule response after brokering.
            wait_for_confirmation(&confirmation, 25_000)?;
            let confirmed_ms = started.elapsed().as_millis();
            let target = AttachedProcess::from_identity(pid, created_ms, &check)
                .map_err(|e| e.to_string())?;
            let proof = target.verify_restart_listener(port).map_err(|e| e.to_string())?;
            crate::runtime_log::record("launcher", "menu restart", "target verified", serde_json::json!({
                "targetPid": pid, "confirmationMs": confirmed_ms,
                "targetCheckMs": started.elapsed().as_millis().saturating_sub(confirmed_ms),
                "listenerProof": proof,
            }));
            Ok::<_, String>(target)
        }).await.map_err(|e| e.to_string())??;

        let close_image = image.clone();
        tokio::task::spawn_blocking(move ||
            crate::startup_conflict::close_for_restart(pid, created_ms, &close_image)
        ).await.map_err(|e| e.to_string())??;
        tokio::time::timeout(Duration::from_secs(30), target.wait_for_exit()).await
            .map_err(|_| "Codex did not exit within 30 seconds; no forced termination or relaunch was attempted.".to_owned())?
            .map_err(|e| e.to_string())?;
        if tokio::task::spawn_blocking(move || crate::process_preflight::after_restart(&image))
            .await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())?
        {
            return Err("Another Codex instance is still running; relaunch was not attempted.".into());
        }
        // This worker was brokered outside the caller job and survives the old GUI.
        std::process::Command::new(executable).current_dir(std::env::temp_dir())
            .stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null()).creation_flags(0x08000000)
            .spawn().map_err(|e| format!("Managed relaunch failed: {e}"))?;
        crate::runtime_log::record("launcher", "menu restart", "relaunched", serde_json::json!({
            "code": "CC-MENU-RESTART-002", "oldProcessExited": true,
            "managedLauncher": true, "force": false, "elapsedMs": started.elapsed().as_millis()
        }));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restart_target_requires_concrete_identity() {
        assert!(valid_target(1234, 42, 123));
        assert!(!valid_target(0, 42, 123));
        assert!(!valid_target(1234, 0, 123));
        assert!(!valid_target(1234, 42, 0));
    }

    #[test]
    fn restart_requires_managed_regular_launcher() {
        let dir = tempfile::tempdir().unwrap();
        assert!(launcher(dir.path()).is_err());
        std::fs::write(dir.path().join("storage-layout.json"), br#"{"schema":1,"product":"Code-Codex"}"#).unwrap();
        assert!(launcher(dir.path()).is_err());
        std::fs::create_dir(dir.path().join("CodeCodex.exe")).unwrap();
        assert!(launcher(dir.path()).is_err());
        std::fs::remove_dir(dir.path().join("CodeCodex.exe")).unwrap();
        std::fs::write(dir.path().join("CodeCodex.exe"), b"never executed fixture").unwrap();
        assert_eq!(launcher(dir.path()).unwrap(), dir.path().join("CodeCodex.exe"));
    }

    #[cfg(windows)]
    #[test]
    fn restart_confirmation_requires_matching_operation_and_document() {
        let receipt = RestartConfirmation::new(42).unwrap();
        assert!(receipt.confirm(43, &receipt.token).is_err());
        assert!(receipt.confirm(42, "unrelated").is_err());
        assert!(wait_for_confirmation(&receipt.token, 0).unwrap_err().contains("No shutdown"));
        receipt.confirm(42, &receipt.token).unwrap();
        assert!(wait_for_confirmation(&receipt.token, 0).is_ok());
        let token = receipt.token.clone();
        drop(receipt);
        assert!(wait_for_confirmation(&token, 0).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn restart_rechecks_a_direct_listener_using_the_pinned_process() {
        use crate::process_guard::AttachedProcess;
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let image = std::env::current_exe().unwrap();
        let target = AttachedProcess::for_restart_listener(port, &image).unwrap();
        assert_eq!(target.pid(), std::process::id());
        assert!(AttachedProcess::from_identity(target.pid(), target.created_ms() + 1, &image).is_err());
        let worker_target = AttachedProcess::from_identity(target.pid(), target.created_ms(), &image).unwrap();
        assert_eq!(worker_target.verify_restart_listener(port).unwrap(), "direct-native");
    }
}
