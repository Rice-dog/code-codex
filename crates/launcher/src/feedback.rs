use cdp_client::BridgeError;
use serde_json::Value;

#[cfg(windows)]
mod authorization_cache;
#[cfg(windows)]
mod panel;
#[cfg(windows)]
pub(crate) use panel::FeedbackPanel;

const ISSUE_FORM: &str = "https://github.com/Rice-dog/code-codex/issues/new";

fn public_version(codex_version: &str) -> &str {
    if codex_version.len() <= 32
        && codex_version.contains('.')
        && codex_version
            .split('.')
            .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()))
    {
        codex_version
    } else {
        "Unknown"
    }
}

fn issue_url(
    codex_version: &str,
    windows_version: &str,
    language: &str,
    reference: Option<&str>,
) -> url::Url {
    let codex_version = public_version(codex_version);
    let app_version = env!("CARGO_PKG_VERSION");
    let mut title =
        format!("[Compatibility]: Code-Codex {app_version} / Codex Desktop {codex_version}");
    if let Some(reference) = reference {
        title.push_str(&format!(" [{reference}]"));
    }
    let behavior = if language == "zh-CN" {
        "由 Code-Codex 提交。请在下方粘贴脱敏运行日志。"
    } else {
        "Reported from Code-Codex. Paste the redacted runtime log below."
    };
    let mut url = url::Url::parse(ISSUE_FORM).expect("fixed GitHub issue form");
    url.query_pairs_mut().extend_pairs([
        ("template", "compatibility.yml"),
        ("title", &title),
        ("explorer-version", app_version),
        ("codex-version", codex_version),
        ("windows-version", windows_version),
        ("behavior", behavior),
    ]);
    url
}

#[cfg(windows)]
fn windows_version() -> String {
    use windows_sys::Wdk::System::SystemServices::RtlGetVersion;
    use windows_sys::Win32::System::SystemInformation::OSVERSIONINFOW;

    let mut version = OSVERSIONINFOW {
        dwOSVersionInfoSize: std::mem::size_of::<OSVERSIONINFOW>() as u32,
        ..Default::default()
    };
    if unsafe { RtlGetVersion(&mut version) } >= 0 {
        format!(
            "{}.{}.{}",
            version.dwMajorVersion, version.dwMinorVersion, version.dwBuildNumber
        )
    } else {
        "Unknown".into()
    }
}

#[cfg(windows)]
pub(crate) fn open(codex_version: &str, language: &str) -> Result<Value, BridgeError> {
    open_browser(&issue_url(
        codex_version,
        &windows_version(),
        language,
        None,
    ))?;
    Ok(serde_json::json!({ "opened": true }))
}

#[cfg(windows)]
fn open_browser(url: &url::Url) -> Result<(), BridgeError> {
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let link: Vec<u16> = url.as_str().encode_utf16().chain([0]).collect();
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            windows_sys::w!("open"),
            link.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    if result as isize <= 32 {
        return Err(BridgeError::new(
            "FEEDBACK_OPEN",
            "The GitHub feedback form could not be opened.",
        ));
    }
    Ok(())
}

#[cfg(not(windows))]
pub(crate) fn open(_: &str, _: &str) -> Result<Value, BridgeError> {
    Err(BridgeError::new(
        "FEEDBACK_OPEN",
        "Opening the GitHub feedback form is unavailable on this platform.",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefill_keeps_the_diagnostics_field_editable() {
        let url = issue_url("26.1201.1055.0", "10.0.26200", "en", None);
        let query: std::collections::HashMap<_, _> = url.query_pairs().collect();
        assert_eq!(url.origin().ascii_serialization(), "https://github.com");
        assert_eq!(url.path(), "/Rice-dog/code-codex/issues/new");
        assert_eq!(query["template"], "compatibility.yml");
        assert!(query["title"].contains(env!("CARGO_PKG_VERSION")));
        assert_eq!(query["explorer-version"], env!("CARGO_PKG_VERSION"));
        assert_eq!(query["codex-version"], "26.1201.1055.0");
        assert_eq!(query["windows-version"], "10.0.26200");
        assert_eq!(
            query["behavior"],
            "Reported from Code-Codex. Paste the redacted runtime log below."
        );
        assert!(!query.contains_key("diagnostics"));
        assert!(
            !issue_url("https://user:password@private.test", "Unknown", "en", None,)
                .as_str()
                .contains("password")
        );
        let chinese = issue_url("26.1201.1055.0", "10.0.26200", "zh-CN", Some("CC-test"));
        let query: std::collections::HashMap<_, _> = chinese.query_pairs().collect();
        assert_eq!(
            query["behavior"],
            "由 Code-Codex 提交。请在下方粘贴脱敏运行日志。"
        );
        assert!(query["title"].ends_with("[CC-test]"));
        assert!(!query.contains_key("diagnostics"));
    }
}
