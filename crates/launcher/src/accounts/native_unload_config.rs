//! Keep the official package runtime while using its own thread retention setting.
//! The prior CLI override also changed Computer Use runtime selection on Windows.
use super::{AccountError, Result, credentials};
use std::{io::Write, path::Path};

pub(super) const MANAGED: &str =
    "# Code-Codex managed native account route retention\nthread_unload_delay_secs = 0\n";
const LIMIT: u64 = 1024 * 1024;

fn issue(stage: &str) -> AccountError {
    AccountError::new(
        "ACCOUNT_UNLOAD_CONFIG",
        format!(
            "Native account route retention could not be configured. stage={stage}. The official profile was preserved."
        ),
    )
}

fn read(path: &Path) -> Result<String> {
    if !path.exists() {
        return Ok(String::new());
    }
    let metadata = path.symlink_metadata().map_err(|_| issue("metadata"))?;
    if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() > LIMIT {
        return Err(issue("file-identity"));
    }
    String::from_utf8(std::fs::read(path).map_err(|_| issue("read"))?)
        .map_err(|_| issue("encoding"))
}

fn prepare(current: &str, enabled: bool) -> Result<(Option<String>, &'static str)> {
    if !enabled {
        return Ok(match current.strip_prefix(MANAGED) {
            Some(next) => (Some(next.to_owned()), "managed-removed"),
            None => (None, "unchanged"),
        });
    }
    let config: toml::Value = toml::from_str(current).map_err(|_| issue("parse"))?;
    let existing = config.get("thread_unload_delay_secs");
    if current.starts_with(MANAGED) {
        return Ok((None, "managed-ready"));
    }
    if existing.is_some() {
        return Ok((
            None,
            if existing.and_then(toml::Value::as_integer) == Some(0) {
                "user-ready"
            } else {
                "user-preference-preserved"
            },
        ));
    }
    let next = format!("{MANAGED}{current}");
    let _: toml::Value = toml::from_str(&next).map_err(|_| issue("managed-parse"))?;
    Ok((Some(next), "managed-installed"))
}

fn reconcile_at(home: &Path, enabled: bool) -> Result<&'static str> {
    let path = home.join("config.toml");
    let current = read(&path)?;
    let (next, outcome) = prepare(&current, enabled)?;
    let Some(next) = next else { return Ok(outcome) };
    // The original profile may be edited by another local client. Never replace
    // bytes that changed since the only read used to make this decision.
    if read(&path)? != current {
        return Err(issue("changed-during-write"));
    }
    let mut staged = tempfile::NamedTempFile::new_in(home).map_err(|_| issue("stage"))?;
    if path.exists() {
        let permissions = std::fs::metadata(&path)
            .map_err(|_| issue("permissions"))?
            .permissions();
        staged
            .as_file()
            .set_permissions(permissions)
            .map_err(|_| issue("permissions"))?;
    }
    staged
        .write_all(next.as_bytes())
        .map_err(|_| issue("write"))?;
    staged.as_file().sync_all().map_err(|_| issue("sync"))?;
    staged.persist(&path).map_err(|_| issue("commit"))?;
    Ok(outcome)
}

pub(crate) fn reconcile(enabled: bool) -> Result<&'static str> {
    reconcile_at(&credentials::official_home()?, enabled)
}

fn managed(preference: Option<bool>, native: bool) -> Option<bool> {
    preference.filter(|enabled| !enabled || native)
}

pub(crate) fn sync(preference: Option<bool>, native: bool, stage: &str) {
    let Some(enabled) = managed(preference, native) else { return };
    let (status, outcome) = match reconcile(enabled) {
        Ok(outcome) => ("observed", outcome.to_owned()),
        Err(error) => ("failed", error.code),
    };
    crate::runtime_log::record("accounts", "account.native-unload-config", status,
        serde_json::json!({"stage":stage,"outcome":outcome,"nativePackage":true,"taskSent":false}));
}

pub(crate) fn check_contract() -> bool {
    managed(Some(true), true) == Some(true) && managed(Some(true), false).is_none()
        && managed(None, true).is_none() && managed(Some(false), false) == Some(false)
        && matches!(prepare("",true),Ok((Some(s),_)) if s==MANAGED)
        && matches!(prepare(MANAGED,false),Ok((Some(s),_)) if s.is_empty())
        && matches!(prepare("thread_unload_delay_secs = 30",true),Ok((None,"user-preference-preserved")))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn managed_setting_round_trips_without_reformatting_user_config() {
        let home = tempfile::tempdir().unwrap();
        let source = "model = 'example'\r\n[features]\r\njs_repl = true\r\n";
        std::fs::write(home.path().join("config.toml"), source).unwrap();
        assert_eq!(
            reconcile_at(home.path(), true).unwrap(),
            "managed-installed"
        );
        assert_eq!(reconcile_at(home.path(), true).unwrap(), "managed-ready");
        assert_eq!(reconcile_at(home.path(), false).unwrap(), "managed-removed");
        assert_eq!(
            std::fs::read_to_string(home.path().join("config.toml")).unwrap(),
            source
        );
    }
    #[test]
    fn explicit_user_setting_and_invalid_config_are_preserved() {
        let home = tempfile::tempdir().unwrap();
        let path = home.path().join("config.toml");
        std::fs::write(&path, "thread_unload_delay_secs = 30\n").unwrap();
        assert_eq!(
            reconcile_at(home.path(), true).unwrap(),
            "user-preference-preserved"
        );
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            "thread_unload_delay_secs = 30\n"
        );
        std::fs::write(&path, "invalid = [\n").unwrap();
        assert!(reconcile_at(home.path(), true).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "invalid = [\n");
    }
}
