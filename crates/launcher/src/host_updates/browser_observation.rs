//! Read existing desktop lifecycle markers during compatibility validation.
use serde_json::{Value, json};

#[derive(Default)]
pub(super) struct BrowserObservation {
    runtime: Option<&'static str>,
    desktop_pipe_ready: bool,
    embedded_browser_ready: bool,
    extension_installed: Option<bool>,
    extension_host_runtime: Option<&'static str>,
    access_gate_rejected: bool,
}

impl BrowserObservation {
    pub(super) fn observe_line(&mut self, line: &str) {
        fn runtime(line: &str, key: &str) -> Option<&'static str> {
            let (_, fields) = line.split_once(key)?;
            match fields.split_whitespace().next()? {
                "app-package" => Some("app-package"),
                "bundled" => Some("bundled"),
                "registered-core" => Some("registered-core"),
                _ => None,
            }
        }
        if line.contains(" windows_core_runtime_launch_selected ") {
            self.runtime = runtime(line, " selectedRuntimeSource=");
        } else if line.contains(" windows_core_runtime_component_resolved ")
            && line.contains(" component=chrome-extension-host ")
        {
            self.extension_host_runtime = runtime(line, " runtimeSource=");
        } else if line.contains(" [computer-use-native-pipe] computer-use native pipe startup ready ") {
            self.desktop_pipe_ready = true;
        } else if line.contains(" [browser-session-registry] browser_use_iab_backend_startup_ready ") {
            self.embedded_browser_ready = true;
        } else if line.contains(" bundled_plugin_chrome_extension_sync_decision ")
            && line.contains(" browserExtensions=")
            && line.contains("\"browserFamily\":\"edge\"")
        {
            self.extension_installed = line.split_once(" isExtensionInstalled=")
                .and_then(|(_, fields)| fields.split_whitespace().next()?.parse().ok());
        }
        self.access_gate_rejected |= line.contains("Local browser access is unavailable for this chat");
    }

    pub(super) fn evidence(&self) -> Value {
        json!({
            "officialRuntime": self.runtime,
            "extensionHostRuntime": self.extension_host_runtime,
            "desktopPipeReadyObserved": self.desktop_pipe_ready,
            "embeddedBrowserReadyObserved": self.embedded_browser_ready,
            "extensionSyncInstalled": self.extension_installed,
            "chatAccessGateRejectionObserved": self.access_gate_rejected
        })
    }
}

pub(super) fn read(
    package: &str,
    process: &crate::process_guard::AttachedProcess,
) -> BrowserObservation {
    let mut observation = BrowserObservation::default();
    #[cfg(windows)]
    {
        use std::io::{BufRead, BufReader};
        use std::time::{Duration, UNIX_EPOCH};

        let Some(local) = std::env::var_os("LOCALAPPDATA") else { return observation; };
        let Some((name, publisher)) = package.split_once('_')
            .and_then(|(name, rest)| rest.rsplit_once('_').map(|(_, publisher)| (name, publisher)))
        else { return observation; };
        let family = format!("{name}_{publisher}");
        let logs = std::path::PathBuf::from(local).join("Packages").join(family)
            .join("LocalCache/Local/Codex/Logs");
        let created = UNIX_EPOCH + Duration::from_millis(process.created_ms());
        let started = time::OffsetDateTime::from(created).date();
        let today = time::OffsetDateTime::now_utc().date();
        let pid = format!("-{}-", process.pid());
        let days = [Some(started), (today != started).then_some(today)];
        for day in days.into_iter().flatten() {
            let dir = logs.join(format!("{:04}/{:02}/{:02}", day.year(), day.month() as u8, day.day()));
            let Ok(entries) = std::fs::read_dir(dir) else { continue; };
            let mut paths: Vec<_> = entries.filter_map(Result::ok).filter(|entry| {
                let name = entry.file_name();
                let name = name.to_string_lossy();
                name.starts_with("codex-desktop-") && name.contains(&pid) && name.ends_with(".log")
                    && entry.metadata().and_then(|meta| meta.modified()).is_ok_and(|modified| modified >= created)
            }).map(|entry| entry.path()).collect();
            paths.sort_unstable();
            for path in paths {
                if let Ok(file) = std::fs::File::open(path) {
                    for line in BufReader::new(file).lines().map_while(Result::ok) {
                        observation.observe_line(&line);
                    }
                }
            }
        }
    }
    #[cfg(not(windows))]
    let _ = (package, process, &mut observation);
    observation
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_and_embedded_readiness_cannot_imply_extension_access() {
        let mut observed = BrowserObservation::default();
        observed.observe_line("info windows_core_runtime_launch_selected selectedRuntimeSource=app-package");
        observed.observe_line("info [computer-use-native-pipe] computer-use native pipe startup ready other=value");
        observed.observe_line("info [browser-session-registry] browser_use_iab_backend_startup_ready backend=iab");
        assert_eq!(observed.evidence()["officialRuntime"], "app-package");
        assert_eq!(observed.evidence()["desktopPipeReadyObserved"], true);
        assert_eq!(observed.evidence()["embeddedBrowserReadyObserved"], true);
        assert!(observed.evidence()["extensionSyncInstalled"].is_null());
        observed.observe_line("info [Marketplace] bundled_plugin_chrome_extension_sync_decision browserExtensions=[{\"browserFamily\":\"edge\"}] isExtensionInstalled=true");
        observed.observe_line("error Local browser access is unavailable for this chat");
        assert_eq!(observed.evidence()["extensionSyncInstalled"], true);
        assert_eq!(observed.evidence()["chatAccessGateRejectionObserved"], true);
    }
}
