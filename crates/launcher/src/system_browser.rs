use std::{io, path::PathBuf};

pub(crate) fn executable(prefer_chrome: bool) -> io::Result<PathBuf> {
    let edge = "Microsoft/Edge/Application/msedge.exe";
    let chrome = "Google/Chrome/Application/chrome.exe";
    let mut browsers = [
        (edge, ["ProgramFiles(x86)", "ProgramFiles"]),
        (chrome, ["ProgramFiles", "ProgramFiles(x86)"]),
    ];
    if prefer_chrome {
        browsers.reverse()
    }
    for (relative, roots) in browsers {
        for root in roots {
            if let Some(path) = std::env::var_os(root)
                .map(PathBuf::from)
                .map(|p| p.join(relative))
                .filter(|p| p.is_file())
            {
                return Ok(path);
            }
        }
    }
    Err(io::Error::other(
        "No system-installed Chrome or Edge is available.",
    ))
}
