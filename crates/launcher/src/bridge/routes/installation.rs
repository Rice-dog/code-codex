use super::NativeBridge;
use cdp_client::BridgeError;
use serde_json::{Value, json};
use std::{fs, io, path::{Path, PathBuf}, process::Command};

fn uninstaller_command(root: &Path) -> io::Result<Command> {
    workspace_service::application_paths::validate_install_root(root)?;
    let executable = root.join("Uninstall-CodeCodex.exe");
    let metadata = fs::symlink_metadata(&executable)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return Err(io::Error::other("Redirected uninstaller refused"));
        }
    }
    if !metadata.is_file() || metadata.file_type().is_symlink() {
        return Err(io::Error::other("The installed uninstaller is not a regular file"));
    }
    let mut command = Command::new(executable);
    // Always open the existing interactive wizard; never supply silent/Purge flags.
    command.arg("-InstallRoot").arg(root)
        .current_dir(std::env::temp_dir())
        .env_remove("CLE_UNINSTALL_STAGED")
        .env_remove("CODE_CODEX_UNINSTALL_DELEGATED")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    Ok(command)
}

fn installed_root() -> io::Result<PathBuf> {
    let root = workspace_service::application_paths::install_root()?
        .ok_or_else(|| io::Error::other("No installed Code-Codex directory was found"))?;
    workspace_service::application_paths::validate_install_root(&root)?;
    let root = dunce::canonicalize(root)?;
    if !dunce::canonicalize(std::env::current_exe()?)?.starts_with(&root) {
        return Err(io::Error::other("The running core does not belong to the installed application"));
    }
    Ok(root)
}

impl NativeBridge {
    pub(super) async fn official_update_prepare(&self,params:Value,epoch:u64)->Result<Value,BridgeError>{
        if !params.as_object().is_some_and(serde_json::Map::is_empty){return Err(BridgeError::invalid_request())}
        self.ensure_epoch(epoch)?;installed_root().map_err(|e|BridgeError::new("UPDATE_HANDOFF_INSTALLATION",e.to_string()))?;
        let endpoint=self.inner.accounts.native_endpoint().ok_or_else(||BridgeError::new("UPDATE_HANDOFF_DISCONNECTED","The official update endpoint is unavailable"))?;
        crate::official_update::schedule(endpoint.port()).await.map_err(|e|BridgeError::new("UPDATE_HANDOFF_PREPARE",e))?;
        Ok(json!({"prepared":true}))
    }

    pub(super) async fn installation_restart(&self,params:Value,epoch:u64)->Result<Value,BridgeError>{
        if !params.as_object().is_some_and(serde_json::Map::is_empty){return Err(BridgeError::invalid_request());}
        self.ensure_epoch(epoch)?;
        let root=installed_root().map_err(|e|BridgeError::new("RESTART_INSTALLATION",format!("Restart installation validation failed: {e}")))?;
        let endpoint=self.inner.accounts.native_endpoint().ok_or_else(||BridgeError::new("RESTART_DISCONNECTED","The native restart endpoint is unavailable."))?;
        self.ensure_epoch(epoch)?;
        let sender = self.inner.notification_sender.read().await.clone();
        let confirmation = crate::menu_restart::schedule(endpoint.port(), root, epoch, || self.ensure_epoch(epoch).is_ok(), move || {
            if let Some(sender) = sender {
                let _ = sender.send(cdp_client::BridgeNotification {
                    lifecycle_epoch: epoch,
                    payload: json!({"method":"explorer.installation.restart.failed","params":{}}),
                });
            }
        }).await.map_err(|e|BridgeError::new("RESTART_SCHEDULE",e))?;
        Ok(json!({"scheduled":true,"confirmation":confirmation}))
    }

    pub(super) fn installation_restart_confirm(&self, params: Value, epoch: u64) -> Result<Value, BridgeError> {
        let confirmation = params.as_object().filter(|fields| fields.len() == 1)
            .and_then(|fields| fields.get("confirmation")).and_then(Value::as_str)
            .ok_or_else(BridgeError::invalid_request)?;
        let _state = super::lock_unpoisoned(&self.inner.state);
        self.ensure_epoch(epoch)?;
        crate::menu_restart::confirm(epoch, confirmation).map_err(|e| BridgeError::new("RESTART_CONFIRMATION", e))?;
        Ok(json!({"confirmed":true}))
    }

    pub(super) async fn installation_uninstall(&self, params: Value, epoch: u64) -> Result<Value, BridgeError> {
        if !params.as_object().is_some_and(serde_json::Map::is_empty) {
            return Err(BridgeError::invalid_request());
        }
        self.ensure_epoch(epoch)?;
        #[cfg(windows)]
        {
            use tokio::io::AsyncReadExt;
            let error = |detail: &str| BridgeError::new("UNINSTALL_OPEN",
                format!("Opening the Code-Codex uninstall wizard failed: {detail}"));
            let root = installed_root().map_err(|e| error(&e.to_string()))?;
            let command = uninstaller_command(&root).map_err(|e| error(&e.to_string()))?;
            let mut command = tokio::process::Command::from(command);
            command.env("CLE_UNINSTALL_MENU_RECEIPT", "1").stdout(std::process::Stdio::piped());
            let mut child = {
                let _state = super::lock_unpoisoned(&self.inner.state);
                self.ensure_epoch(epoch)?;
                command.spawn().map_err(|e| error(&e.to_string()))?
            };
            let mut output = child.stdout.take().ok_or_else(|| error("Wizard receipt pipe is unavailable."))?;
            // The staging entry may exit before its child shows the wizard.
            // Its child inherits this pipe and reports the existing Shown result.
            let receipt = tokio::time::timeout(std::time::Duration::from_secs(20), output.read_u8())
                .await.map_err(|_| error("The wizard did not confirm window readiness within 20 seconds."))?
                .map_err(|e| error(&e.to_string()))?;
            if receipt != b'1' {
                return Err(error("The wizard did not confirm window readiness."));
            }
            self.ensure_epoch(epoch)?;
            Ok(json!({"opened":true,"windowReady":true}))
        }
        #[cfg(not(windows))]
        { Err(BridgeError::new("UNSUPPORTED", "The uninstall wizard is unavailable on this platform.")) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn uninstall_menu_requires_owned_root_and_regular_helper_and_only_opens_wizard() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        assert!(uninstaller_command(root).is_err());
        fs::write(root.join("storage-layout.json"), br#"{"schema":1,"product":"Other"}"#).unwrap();
        assert!(uninstaller_command(root).is_err());
        fs::write(root.join("storage-layout.json"), br#"{"schema":1,"product":"Code-Codex"}"#).unwrap();
        assert!(uninstaller_command(root).is_err());
        fs::create_dir(root.join("Uninstall-CodeCodex.exe")).unwrap();
        assert!(uninstaller_command(root).is_err());
        fs::remove_dir(root.join("Uninstall-CodeCodex.exe")).unwrap();
        fs::write(root.join("Uninstall-CodeCodex.exe"), b"fixture only; never launched").unwrap();
        let command = uninstaller_command(root).unwrap();
        assert_eq!(command.get_program(), root.join("Uninstall-CodeCodex.exe"));
        assert_eq!(command.get_args().collect::<Vec<_>>(), vec![std::ffi::OsStr::new("-InstallRoot"), root.as_os_str()]);
        assert_eq!(command.get_current_dir(), Some(std::env::temp_dir().as_path()));
    }
}
