//! Apply an explicit primary-account selection after the official desktop exits.
use super::{Pending, now, read, update};
use crate::accounts::{AccountError, Result, Worker, credentials, lease, owner_root, retention, valid_id};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::Path;

const MAX_QUEUE_MS: u64 = 120_000;
const MANAGED_KEYRING: &str =
    "# Code-Codex managed primary credential storage\ncli_auth_credentials_store = \"keyring\"\n";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Handoff {
    target_id: String,
    backup_id: String,
    official_digest: String,
    target_digest: String,
    backup_digest: String,
    queued_at: u64,
}

impl Handoff {
    pub(super) fn is_fresh(&self, observed_at: u64) -> bool {
        observed_at.checked_sub(self.queued_at).is_some_and(|age| age <= MAX_QUEUE_MS)
    }
}

fn error(code: &str, message: &str) -> AccountError {
    AccountError::new(code, message.to_owned())
}

pub(super) fn require_native_package() -> Result<()> {
    use crate::discovery::{ChannelPreference, DiscoverySource, discover_codex};
    let verified = discover_codex(None, None, ChannelPreference::Stable).ok().is_some_and(|app| {
        app.source == DiscoverySource::WindowsPackageManager
            && crate::accounts::startup::qualify(&app)
            && crate::win10_compat::inspect_capability(&app.executable).state
                == crate::win10_compat::InspectCapability::NativeChromium
    });
    if verified { Ok(()) } else {
        Err(error("ACCOUNT_PRIMARY_CAPABILITY", "Primary switching needs a verified Code-Codex startup. Restart Code-Codex and retry."))
    }
}

fn file_bytes(home: &Path, name: &str, limit: u64) -> Result<Option<Vec<u8>>> {
    let file = home.join(name);
    match file.symlink_metadata() {
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(error("ACCOUNT_PRIMARY_STORAGE", "Could not inspect the managed profile.")),
        Ok(_) => {}
    }
    let invalid = || error("ACCOUNT_PRIMARY_STORAGE", "A managed profile file is unavailable, redirected, or too large.");
    workspace_service::application_paths::validate_directory_path(file.parent().unwrap()).map_err(|_| invalid())?;
    let meta = crate::renderer_storage::regular(&file).map_err(|_| invalid())?;
    if meta.len() > limit { return Err(invalid()); }
    let bytes = std::fs::read(file).map_err(|_| invalid())?;
    if bytes.len() as u64 > limit { return Err(invalid()); }
    Ok(Some(bytes))
}

fn digest(home: &Path, include_config: bool) -> Result<String> {
    let mut digest = Sha256::new();
    for name in ["auth.json", "secrets/codex_auth.age", "config.toml"] {
        if !include_config && name == "config.toml" { continue; }
        digest.update(name.as_bytes());
        if let Some(mut bytes) = file_bytes(home, name, 1024 * 1024)? {
            digest.update([1]);
            digest.update(Sha256::digest(&bytes));
            bytes.fill(0);
        } else {
            digest.update([0]);
        }
    }
    Ok(format!("{:x}", digest.finalize()))
}

fn verify_store(official: &Path, backup: &Path, target: &Path) -> Result<()> {
    let incompatible = || error(
        "ACCOUNT_PRIMARY_STORE_MISMATCH",
        "The active native startup cannot transfer the target account's credential storage format.",
    );
    let backup_store = credentials::storage_mode(backup)?;
    let target_store = credentials::storage_mode(target)?;
    if backup_store != target_store { return Err(incompatible()); }
    for profile in [backup, target] {
        let file = file_bytes(profile, "auth.json", 128 * 1024)?.map(|mut bytes| bytes.fill(0)).is_some();
        let keyring = file_bytes(profile, "secrets/codex_auth.age", 128 * 1024)?.map(|mut bytes| bytes.fill(0)).is_some();
        // Older native installations can keep both stores. A verified file
        // identity still has a usable backup when an obsolete keyring remains.
        if !matches!((target_store, file, keyring), ("file", true, _) | ("keyring", false, true)) {
            return Err(incompatible());
        }
    }
    if let Some(bytes) = file_bytes(official, "config.toml", 1024 * 1024)? {
        let source = std::str::from_utf8(&bytes).map_err(|_| incompatible())?;
        let config: toml::Value = toml::from_str(source).map_err(|_| incompatible())?;
        if let Some(setting) = config.get("cli_auth_credentials_store")
            && !matches!(setting.as_str(), Some("auto"))
            && setting.as_str() != Some(target_store)
        {
            return Err(incompatible());
        }
    }
    Ok(())
}

fn reconnect_config(home: &Path, target: &Path) -> Result<Option<String>> {
    let bytes = file_bytes(home, "config.toml", 1024 * 1024)?.unwrap_or_default();
    let original = String::from_utf8(bytes).map_err(|_| error("ACCOUNT_PRIMARY_STORAGE", "The official credential storage setting could not be read."))?;
    let native_unload = crate::accounts::native_unload_config::MANAGED;
    let (prefix, rest) = original.strip_prefix(native_unload).map_or(("", original.as_str()), |rest| (native_unload, rest));
    let rest = rest.strip_prefix(MANAGED_KEYRING).unwrap_or(rest);
    let user_config = format!("{prefix}{rest}");
    let config: toml::Value = toml::from_str(&user_config).map_err(|_| error("ACCOUNT_PRIMARY_STORAGE", "The official credential storage setting could not be read."))?;
    let target_store = credentials::storage_mode(target)?;
    let next = match config.get("cli_auth_credentials_store").and_then(toml::Value::as_str) {
        Some(mode) if mode == target_store || mode == "auto" => user_config,
        Some(_) => return Err(error("ACCOUNT_PRIMARY_STORE_MISMATCH", "The selected account conflicts with the configured official credential store.")),
        None if target_store == "keyring" => format!("{prefix}{MANAGED_KEYRING}{rest}"),
        None => user_config,
    };
    Ok((next != original).then_some(next))
}

/// Prepare the native profile once, before the official lifecycle takes over.
pub(super) async fn prepare_reconnect(
    root: &Path,
    pending: &mut Pending,
    target: &Path,
    backup: &Path,
    current: &impl Fn() -> bool,
) -> Result<()> {
    use std::io::Write;

    let official = credentials::official_home()?;
    let config = reconnect_config(&official, target)?;
    let original_digest = digest(&official, true)?;
    let _lease = retention::home_lease(root, target)?;
    let worker = Worker::spawn(target).await?;
    let verified = credentials::managed(&worker, &pending.target_email).await;
    worker.stop_checked().await?;
    verified?;
    let staged = if let Some(config) = config {
        let mut file = tempfile::NamedTempFile::new_in(&official).map_err(|_| error("ACCOUNT_PRIMARY_STORAGE", "The official credential storage setting could not be staged."))?;
        if let Ok(metadata) = std::fs::metadata(official.join("config.toml")) {
            file.as_file().set_permissions(metadata.permissions()).map_err(|_| error("ACCOUNT_PRIMARY_STORAGE", "The official credential storage permissions could not be preserved."))?;
        }
        file.write_all(config.as_bytes()).and_then(|()| file.as_file().sync_all()).map_err(|_| error("ACCOUNT_PRIMARY_STORAGE", "The official credential storage setting could not be staged."))?;
        Some(file)
    } else {
        None
    };
    if !current() || digest(&official, true)? != original_digest {
        return Err(error("ACCOUNT_PRIMARY_STALE", "The active profile changed while preparing the switch."));
    }
    pending.authorization_requested = true;
    update(root, pending, Some("internal-switch"))?;
    let commit = (|| {
        credentials::replace_managed(target, &official)?;
        if let Some(file) = staged {
            file.persist(official.join("config.toml")).map_err(|_| error("ACCOUNT_PRIMARY_STORAGE", "The official credential storage setting could not be saved."))?;
        }
        Ok(())
    })();
    if let Err(issue) = commit {
        credentials::replace_managed(backup, &official).map_err(|_| error("ACCOUNT_PRIMARY_OUTCOME_UNKNOWN", "The native profile write and its rollback both failed."))?;
        pending.authorization_requested = false;
        return Err(issue);
    }
    Ok(())
}

pub(super) async fn queue(
    root: &Path,
    pending: &mut Pending,
    target_id: &str,
    target: &Path,
    backup_id: &str,
    backup: &Path,
    current: &impl Fn() -> bool,
) -> Result<()> {
    let official = credentials::official_home()?;
    verify_store(&official, backup, target)?;
    let official_digest = digest(&official, true)?;
    let _target_lease = retention::home_lease(root, target)?;
    let worker = Worker::spawn(target).await?;
    let verified = credentials::managed(&worker, &pending.target_email).await;
    worker.stop_checked().await?;
    verified?;
    if !current() || digest(&official, true)? != official_digest {
        return Err(error("ACCOUNT_PRIMARY_STALE", "The active profile changed while preparing the switch."));
    }
    pending.restart = Some(Handoff {
        target_id: target_id.to_owned(),
        backup_id: backup_id.to_owned(),
        official_digest,
        target_digest: digest(target, false)?,
        backup_digest: digest(backup, false)?,
        queued_at: now(),
    });
    update(root, pending, Some("restart-queued"))
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use crate::accounts::host::Owner;

    #[test]
    fn queued_profile_transfer_rejects_drift_and_loads_selected_bytes_once() {
        let area = tempfile::tempdir().unwrap();
        let owner = Owner { id: "a".repeat(64), label: "original@example.invalid".into(), plan: None };
        let root = area.path().join(&owner.id);
        let target_id = "b".repeat(32);
        let backup_id = "c".repeat(32);
        let target = root.join(&target_id);
        let backup = root.join(&backup_id);
        let official = area.path().join("profile");
        for (path, bytes) in [(&official, b"original".as_slice()), (&target, b"selected".as_slice()), (&backup, b"original".as_slice())] {
            std::fs::create_dir_all(path).unwrap();
            std::fs::write(path.join("auth.json"), bytes).unwrap();
            std::fs::write(path.join("managed-auth-source.json"), br#"{"schema":1,"store":"file"}"#).unwrap();
        }
        std::fs::write(official.join("config.toml"), b"cli_auth_credentials_store = \"file\"\n").unwrap();
        std::fs::create_dir(backup.join("secrets")).unwrap();
        std::fs::write(backup.join("secrets/codex_auth.age"), b"unused fixture").unwrap();
        let mut pending = Pending::new(&owner, "selected@example.invalid".into());
        pending.stage = "restart-queued".into();
        pending.former_primary_preserved = true;
        pending.restart = Some(Handoff {
            target_id, backup_id,
            official_digest: digest(&official, true).unwrap(),
            target_digest: digest(&target, false).unwrap(),
            backup_digest: digest(&backup, false).unwrap(),
            queued_at: now(),
        });
        super::super::write(&root, &pending).unwrap();
        std::fs::write(official.join("auth.json"), b"new login").unwrap();
        assert_eq!(apply(&root, &mut pending, &official).unwrap_err().code, "ACCOUNT_PRIMARY_STALE");
        assert_eq!(std::fs::read(official.join("auth.json")).unwrap(), b"new login");
        std::fs::write(official.join("auth.json"), b"original").unwrap();
        apply(&root, &mut pending, &official).unwrap();
        assert_eq!(read(&root).unwrap().unwrap().stage, "restart-applied");
        assert_eq!(std::fs::read(official.join("auth.json")).unwrap(), b"selected");
        assert_eq!(std::fs::read(backup.join("auth.json")).unwrap(), b"original");
        assert!(apply(&root, &mut pending, &official).is_err());
    }
}

fn apply(root: &Path, pending: &mut Pending, official: &Path) -> Result<()> {
    let stale = || error("ACCOUNT_PRIMARY_STALE", "The queued account selection expired or its saved profile changed.");
    let handoff = pending.restart.as_ref().ok_or_else(stale)?;
    if !valid_id(&handoff.target_id) || !valid_id(&handoff.backup_id)
        || !handoff.is_fresh(now())
        || !pending.former_primary_preserved
    {
        return Err(stale());
    }
    let target = retention::home(root, &handoff.target_id)?;
    let backup = root.join(&handoff.backup_id);
    let _target_lease = retention::home_lease(root, &target)?;
    verify_store(official, &backup, &target)?;
    if digest(official, true)? != handoff.official_digest
        || digest(&target, false)? != handoff.target_digest
        || digest(&backup, false)? != handoff.backup_digest
    {
        return Err(stale());
    }
    update(root, pending, Some("restart-applying"))?;
    if let Err(issue) = credentials::replace_managed(&target, official) {
        credentials::replace_managed(&backup, official).map_err(|_| error(
            "ACCOUNT_PRIMARY_OUTCOME_UNKNOWN",
            "The native profile write and its rollback both failed. Check the official login before retrying.",
        ))?;
        return Err(issue);
    }
    update(root, pending, Some("restart-applied")).map_err(|_| error(
        "ACCOUNT_PRIMARY_OUTCOME_UNKNOWN", "The native profile was written but its receipt could not be saved.",
    ))
}

pub(crate) async fn apply_primary_restart(image: &Path) {
    let image = image.to_owned();
    let result = tokio::task::spawn_blocking(move || -> Result<()> {
        let data = workspace_service::application_paths::data_root()
            .map_err(|_| error("ACCOUNT_STORAGE", "The account storage is unavailable."))?;
        let state = data.join("accounts/primary-switch.json");
        if !state.exists() { return Ok(()); }
        let value = crate::renderer_storage::read_json(&state, 16384)
            .map_err(|_| error("ACCOUNT_PRIMARY_STORAGE", "The account switch state is unreadable."))?;
        let Some(owner) = value["sourceOwner"].as_str().filter(|v| v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit())) else {
            return Ok(());
        };
        if !matches!(value["stage"].as_str(), Some("restart-queued" | "restart-applying"))
            || value["state"] != "pending"
        {
            return Ok(());
        }
        let root = owner_root(owner)?;
        let _lease = lease(&root)?;
        let Some(mut pending) = read(&root)?.filter(|p| p.source_owner == owner && p.state == "pending") else {
            return Ok(());
        };
        if pending.stage == "restart-applying" {
            pending.state = "interrupted".into();
            pending.authorization_requested = true;
            pending.error_code = Some("ACCOUNT_PRIMARY_OUTCOME_UNKNOWN".into());
            return update(&root, &mut pending, None);
        }
        if pending.stage != "restart-queued" { return Ok(()); }
        #[cfg(windows)]
        if !matches!(crate::process_preflight::is_running(&image), Ok(false)) {
            return Err(error("ACCOUNT_PRIMARY_BUSY", "A desktop process still owns the current profile."));
        }
        #[cfg(not(windows))]
        let _ = image;
        let official = credentials::official_home()?;
        if let Err(issue) = apply(&root, &mut pending, &official) {
            let unknown = issue.code == "ACCOUNT_PRIMARY_OUTCOME_UNKNOWN";
            pending.state = if unknown { "interrupted" } else { "failed" }.into();
            pending.authorization_requested = unknown;
            pending.error_code = Some(issue.code.clone());
            update(&root, &mut pending, None)?;
        }
        Ok(())
    }).await;
    match result {
        Ok(Ok(())) => {}
        Ok(Err(issue)) => tracing::warn!(code = %issue.code, "Primary account restart handoff could not run"),
        Err(_) => tracing::warn!("Primary account restart worker did not return"),
    }
}
