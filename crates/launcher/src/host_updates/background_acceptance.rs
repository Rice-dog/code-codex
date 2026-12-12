use std::{io, net::Ipv4Addr, path::PathBuf, process::Stdio, sync::Arc, time::Duration};

use http_body_util::{BodyExt, Full, Limited};
use hyper::{Method, Request, Response, StatusCode, body::{Bytes, Incoming}, server::conn::http1, service::service_fn};
use hyper_util::rt::TokioIo;
use process_wrap::tokio::{KillOnDrop, TokioCommandWrap};
use serde_json::{Value, json};
use tokio::{net::TcpListener, sync::mpsc, task::JoinSet};
use tokio_util::sync::CancellationToken;

pub(super) const BUNDLE: &str = include_str!("../../../../packages/explorer-ui/dist/host-background-acceptance.js");
const PAGE: &str = "<!doctype html><meta charset=utf-8><title>Code-Codex compatibility</title><script src=run.js defer></script>";
const STARTUP_PACKAGE: &str = "codex-startup-transition";

#[cfg(windows)]
fn browser() -> io::Result<PathBuf> {
    for (variable, relative) in [
        ("ProgramFiles(x86)", "Microsoft/Edge/Application/msedge.exe"),
        ("ProgramFiles", "Microsoft/Edge/Application/msedge.exe"),
        ("ProgramFiles", "Google/Chrome/Application/chrome.exe"),
        ("ProgramFiles(x86)", "Google/Chrome/Application/chrome.exe"),
    ] {
        if let Some(path) = std::env::var_os(variable).map(PathBuf::from).map(|path| path.join(relative)).filter(|path| path.is_file()) {
            return Ok(path);
        }
    }
    Err(io::Error::other("No system-installed Edge or Chrome browser is available for isolated background tests."))
}

#[cfg(not(windows))]
fn browser() -> io::Result<PathBuf> {
    Err(io::Error::other("Isolated background tests are unavailable on this platform."))
}

struct Session {
    prefix: String,
    packages: Vec<Value>,
    previews: Vec<Value>,
    startup_version: Option<String>,
    result: mpsc::Sender<Value>,
}

fn response(status: StatusCode, content_type: &'static str, body: impl Into<Bytes>) -> Response<Full<Bytes>> {
    let mut response = Response::new(Full::new(body.into()));
    *response.status_mut() = status;
    let headers = response.headers_mut();
    headers.insert("content-type", content_type.parse().expect("fixed content type"));
    headers.insert("cache-control", "no-store".parse().expect("fixed cache policy"));
    response
}

impl Session {
    async fn respond(&self, request: Request<Incoming>) -> Response<Full<Bytes>> {
        let route = request.uri().path().strip_prefix(&self.prefix);
        match (request.method(), route) {
            (&Method::GET, Some("")) => response(StatusCode::OK, "text/html; charset=utf-8", PAGE),
            (&Method::GET, Some("run.js")) => response(StatusCode::OK, "application/javascript", BUNDLE),
            (&Method::GET, Some("catalog")) => response(StatusCode::OK, "application/json",
                json!({"backgrounds":self.packages,"startupVersion":self.startup_version}).to_string()),
            (&Method::GET, Some(path)) if path.starts_with("packages/") => {
                let id = &path["packages/".len()..];
                if id == "white-cat-companion" || (id == STARTUP_PACKAGE && self.startup_version.is_some())
                    || self.packages.iter().chain(&self.previews).any(|package| package["id"] == id) {
                    let id = id.to_owned();
                    return match tokio::task::spawn_blocking(move || crate::plugin_store::sources(&id)).await {
                        Ok(Ok(scripts)) => response(StatusCode::OK, "application/javascript", scripts.join("\n")),
                        Ok(Err(error)) => response(
                            if error.code == "PLUGIN_NOT_INSTALLED" { StatusCode::NOT_FOUND } else { StatusCode::UNPROCESSABLE_ENTITY },
                            "text/plain; charset=utf-8", format!("{}: {}", error.code, error.message),
                        ),
                        Err(error) => response(StatusCode::INTERNAL_SERVER_ERROR, "text/plain", error.to_string()),
                    };
                }
                response(StatusCode::NOT_FOUND, "text/plain", "Unknown background package.")
            }
            (&Method::POST, Some("result")) => {
                let data = match Limited::new(request.into_body(), 256 * 1024).collect().await {
                    Ok(body) => serde_json::from_slice(&body.to_bytes()),
                    Err(_) => return response(StatusCode::PAYLOAD_TOO_LARGE, "text/plain", ""),
                };
                    if let Ok(result) = data {
                    let _ = self.result.try_send(result);
                    response(StatusCode::NO_CONTENT, "text/plain", "")
                } else {
                    response(StatusCode::BAD_REQUEST, "text/plain", "")
                }
            }
            _ => response(StatusCode::NOT_FOUND, "text/plain", ""),
        }
    }
}

pub(super) async fn run(cancel: &CancellationToken) -> io::Result<Value> {
    let browser = browser()?;
    wait_for_idle_launch(cancel).await?;
    let catalog = crate::plugin_store::catalog().map_err(|error| io::Error::other(error.message))?;
    let identity = |p: &crate::plugin_store::Package| json!({"id":p.id,"version":p.version});
    let packages = catalog.iter().filter(|p| p.capabilities.iter().any(|capability| capability == "background"))
        .map(identity).collect();
    let previews = catalog.iter().filter(|p| p.category == "file-preview").map(identity).collect();
    let startup_version = catalog.iter().find(|p| p.id == STARTUP_PACKAGE).map(|p| p.version.clone());
    let profile = tempfile::Builder::new().prefix("code-codex-compat-").tempdir()?;
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
    let prefix = format!("/{}/", hex_token());
    let url = format!("http://{}{}", listener.local_addr()?, prefix);
    let (send, mut results) = mpsc::channel(1);
    let session = Arc::new(Session { prefix, packages, previews, startup_version, result: send });
    let mut command = tokio::process::Command::new(browser);
    command.args([
        "--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
        "--window-size=480,270", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
        "--autoplay-policy=no-user-gesture-required",
    ]).arg(format!("--user-data-dir={}",profile.path().display())).arg(url)
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    let mut command = TokioCommandWrap::from(command);
    command.wrap(KillOnDrop);
    #[cfg(windows)] {
        use windows::Win32::System::Threading::{BELOW_NORMAL_PRIORITY_CLASS, CREATE_NO_WINDOW};
        command.wrap(process_wrap::tokio::CreationFlags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS));
        command.wrap(process_wrap::tokio::JobObject);
    }
    let mut child = command.spawn()?;
    let mut connections = JoinSet::new();
    let deadline = tokio::time::sleep(Duration::from_secs(780));
    tokio::pin!(deadline);
    let outcome = loop {
        tokio::select! {
            biased;
            _ = cancel.cancelled() => break Err(io::Error::new(io::ErrorKind::Interrupted,"Background rendering was cancelled.")),
            result = results.recv() => break result.ok_or_else(|| io::Error::other("The renderer closed its result channel.")),
            _ = &mut deadline => break Err(io::Error::new(io::ErrorKind::TimedOut,"The isolated background renderer timed out.")),
            exit = Box::into_pin(child.wait()) => break Err(io::Error::other(format!("The isolated browser exited before results: {}.",exit?))),
            Some(_) = connections.join_next(), if !connections.is_empty() => {},
            socket = listener.accept() => {
                let (socket, _) = socket?;
                let session = session.clone();
                connections.spawn(async move {
                    let _ = http1::Builder::new().keep_alive(false).serve_connection(TokioIo::new(socket),service_fn(move |request| {
                        let session = session.clone();
                        async move { Ok::<_, std::convert::Infallible>(session.respond(request).await) }
                    })).await;
                });
            }
        }
    };
    connections.shutdown().await;
    let _ = Box::into_pin(child.kill()).await;
    drop(child);
    let packet = outcome?;
    if let Some(error) = packet["error"].as_str() {
        return Err(io::Error::other(error.to_owned()));
    }
    if !matches!(packet["startup"]["status"].as_str(), Some("passed"|"manual"|"issue")) || !packet["startup"]["detail"].is_string() {
        return Err(io::Error::other("The isolated renderer did not return a startup animation result."));
    }
    for (key, expected) in [("results", &session.packages), ("previews", &session.previews)] {
        let entries = packet[key].as_array().filter(|items| items.len() == expected.len())
            .ok_or_else(|| io::Error::other("The isolated renderer did not return every package result."))?;
        if entries.iter().zip(expected).any(|(result, package)| result["id"] != package["id"]
            || result["version"] != package["version"] || !matches!(result["status"].as_str(), Some("passed"|"manual"|"issue"))) {
            return Err(io::Error::other("The isolated renderer returned inconsistent package results."));
        }
    }
    Ok(packet)
}

fn hex_token() -> String {
    format!("{:032x}", rand::random::<u128>())
}

#[cfg(windows)]
async fn wait_for_idle_launch(cancel: &CancellationToken) -> io::Result<()> {
    use windows_sys::Win32::{
        System::SystemInformation::GetTickCount,
        UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO},
    };
    // Starting Chromium caused foreground spikes before the first sample was served.
    // Read only the session-wide input timestamp, and wake when it can be idle.
    const QUIET_MS: u32 = 1500;
    loop {
        let mut input = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        if unsafe { GetLastInputInfo(&mut input) } == 0 {
            return Err(io::Error::last_os_error());
        }
        let elapsed = unsafe { GetTickCount() }.wrapping_sub(input.dwTime);
        if elapsed >= QUIET_MS { return Ok(()); }
        tokio::select! {
            _ = cancel.cancelled() => return Err(io::Error::new(io::ErrorKind::Interrupted, "Background rendering was cancelled.")),
            _ = tokio::time::sleep(Duration::from_millis(u64::from(QUIET_MS - elapsed))) => {}
        }
    }
}

#[cfg(not(windows))]
async fn wait_for_idle_launch(_: &CancellationToken) -> io::Result<()> { Ok(()) }
