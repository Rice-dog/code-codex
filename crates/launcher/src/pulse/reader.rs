use super::{BridgeError, Duration, Job, Value, json, mpsc};
use futures_util::{SinkExt, StreamExt};
use process_wrap::tokio::{KillOnDrop, TokioCommandWrap};
use std::{fs, io, path::Path, process::Stdio};
use tokio::time::{sleep, timeout};
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async, tungstenite::Message};
use workspace_service::application_paths::{temp_root, validate_directory_path};

#[cfg(windows)]
#[path = "webview.rs"]
mod webview;

type Socket = WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>;
const LIMIT: usize = 4 * 1024 * 1024;

struct Page {
    socket: Socket,
    session: Option<String>,
    id: u64,
}
fn invalid() -> io::Error {
    io::Error::other("Invalid public profile response.")
}
impl Page {
    async fn connect(dir: &Path) -> io::Result<Self> {
        let file = dir.join("DevToolsActivePort");
        let (port, path) = loop {
            if let Ok(info) = fs::read_to_string(&file) {
                let mut lines = info.lines();
                if let (Some(port), Some(path)) = (
                    lines.next().and_then(|v| v.parse::<u16>().ok()),
                    lines.next().filter(|p| p.starts_with("/devtools/browser/")),
                ) {
                    break (port, path.to_owned());
                }
            }
            sleep(Duration::from_millis(75)).await;
        };
        let (socket, _) = connect_async(format!("ws://127.0.0.1:{port}{path}"))
            .await
            .map_err(io::Error::other)?;
        let mut page = Self {
            socket,
            session: None,
            id: 0,
        };
        let target = page
            .call(
                "Target.createTarget",
                json!({"url":"about:blank","hidden":true,"background":true}),
            )
            .await?;
        let s = page
            .call(
                "Target.attachToTarget",
                json!({"targetId":target["targetId"],"flatten":true}),
            )
            .await?;
        page.session = Some(s["sessionId"].as_str().ok_or_else(invalid)?.to_owned());
        page.call("Network.enable", json!({"maxResourceBufferSize":LIMIT}))
            .await?;
        page.call(
            "Network.setBlockedURLs",
            json!({"urls":["*://pbs.twimg.com/*","*://video.twimg.com/*","*.woff2*","*.mp4*"]}),
        )
        .await?;
        Ok(page)
    }
    async fn next(&mut self) -> io::Result<Value> {
        while let Some(m) = self.socket.next().await {
            if let Message::Text(t) = m.map_err(io::Error::other)? {
                return Ok(serde_json::from_str(&t)?);
            }
        }
        Err(io::Error::other("Anonymous browser closed."))
    }
    async fn call(&mut self, method: &str, params: Value) -> io::Result<Value> {
        self.id += 1;
        let mut m = json!({"id":self.id,"method":method,"params":params});
        if let Some(session) = &self.session {
            m["sessionId"] = json!(session)
        }
        self.socket
            .send(Message::Text(m.to_string().into()))
            .await
            .map_err(io::Error::other)?;
        loop {
            let mut v = self.next().await?;
            if v["id"] == self.id {
                if v.get("error").is_some() {
                    return Err(io::Error::other(format!(
                        "Browser command failed: {method}"
                    )));
                }
                return Ok(v["result"].take());
            }
        }
    }
    async fn read(&mut self, job: &Job) -> io::Result<Value> {
        let url = match &job.root {
            Some(id) => format!("https://x.com/{}/status/{id}", job.user),
            None => format!("https://x.com/{}", job.user),
        };
        let nav = self.call("Page.navigate", json!({"url":url})).await?;
        if nav.get("errorText").is_some() {
            return Err(io::Error::other("Public profile navigation failed."));
        }
        let loader = nav["loaderId"].as_str().ok_or_else(invalid)?;
        let mut document = None;
        let mut timeline = None;
        loop {
            let event = self.next().await?;
            let p = &event["params"];
            let Some(id) = p["requestId"].as_str() else {
                continue;
            };
            match event["method"].as_str() {
                Some("Network.responseReceived") if p["loaderId"] == loader => {
                    let response = &p["response"];
                    let addr = response["url"].as_str().unwrap_or_default();
                    if p["type"] == "Document" && addr.eq_ignore_ascii_case(&url) {
                        document = Some(id.to_owned())
                    } else if matches!(p["type"].as_str(), Some("Fetch" | "XHR"))
                        && match &job.root {
                            Some(id) => is_detail(addr, id),
                            None => is_timeline(addr, &job.user),
                        }
                    {
                        timeline = Some(id.to_owned())
                    } else {
                        continue;
                    }
                    if response["status"] != 200 {
                        return Err(io::Error::other(format!(
                            "Public profile HTTP {}",
                            response["status"]
                        )));
                    }
                }
                Some("Network.loadingFinished")
                    if timeline.as_deref() == Some(id) || document.as_deref() == Some(id) =>
                {
                    let response = self
                        .call("Network.getResponseBody", json!({"requestId":id}))
                        .await?;
                    if let Some(v) = decode(&response, timeline.as_deref() == Some(id), job)? {
                        return Ok(v);
                    }
                }
                _ => {}
            }
        }
    }
}
fn decode(response: &Value, dynamic: bool, job: &Job) -> io::Result<Option<Value>> {
    let body = response["body"]
        .as_str()
        .filter(|s| s.len() <= LIMIT && response["base64Encoded"] != true)
        .ok_or_else(invalid)?;
    decode_body(body, dynamic, job)
}
fn decode_body(body: &str, dynamic: bool, job: &Job) -> io::Result<Option<Value>> {
    let instructions = if dynamic {
        let mut data: Value = serde_json::from_str(body)?;
        if let Some(root) = &job.root {
            return super::thread(&data, job, root)
                .map(Some)
                .ok_or_else(invalid);
        }
        data.pointer_mut(super::TIMELINE)
            .ok_or_else(invalid)?
            .take()
    } else if job.root.is_some() {
        return Ok(None);
    } else if let Some(v) = super::timeline(body) {
        v
    } else {
        return Ok(None);
    };
    super::parse(&instructions, &job.user, &job.seen)
        .map(Some)
        .ok_or_else(invalid)
}
fn public_request(addr: &str, operation: &str) -> Option<(url::Url, Value)> {
    let url = url::Url::parse(addr).ok()?;
    if !matches!(
        url.origin().ascii_serialization().as_str(),
        "https://api.x.com" | "https://x.com"
    ) || !url.path().ends_with(operation)
    {
        return None;
    }
    let vars: Value =
        serde_json::from_str(&url.query_pairs().find(|(k, _)| k == "variables")?.1).ok()?;
    Some((url, vars))
}
fn is_detail(addr: &str, id: &str) -> bool {
    public_request(addr, "/TweetDetail").is_some_and(|(_, v)| v["focalTweetId"] == id)
}
fn timeline_request(addr: &str, user: &str) -> Option<(url::Url, Value)> {
    let (url, vars) = public_request(addr, "/UserOriginalsTimeline")?;
    vars["screenName"]
        .as_str()?
        .eq_ignore_ascii_case(user)
        .then_some((url, vars))
}
fn is_timeline(addr: &str, user: &str) -> bool {
    timeline_request(addr, user).is_some()
}

// Chromium evicts stale resources by capacity. Preserve the old dated marker
// on upgrade so the first poll can reuse already cached scripts.
fn cache(root: &Path, engine: &str) -> io::Result<std::path::PathBuf> {
    let dir = root.join("http");
    validate_directory_path(&dir)?;
    let marker = dir.join(format!("{engine}-cache"));
    if !marker.is_file() {
        if dir.exists() {
            let prefix = format!("{engine}-");
            let same = fs::read_dir(&dir)?
                .filter_map(Result::ok)
                .any(|e| e.file_name().to_string_lossy().starts_with(&prefix));
            if !same {
                fs::remove_dir_all(&dir)?;
            }
        }
        fs::create_dir_all(&dir)?;
        fs::File::create_new(marker)?;
    }
    Ok(dir)
}

pub(super) async fn run(job: Job, mut jobs: mpsc::Receiver<Job>) {
    let mut pending = Some(job);
    if let Err(e) = batch(&mut pending, &mut jobs).await {
        jobs.close();
        let error = BridgeError::new("PULSE_BROWSER", format!("Public feed browser: {e}"));
        if let Some(j) = pending {
            let _ = j.reply.send(Err(error.clone()));
        }
        while let Some(j) = jobs.recv().await {
            let _ = j.reply.send(Err(error.clone()));
        }
    }
}
async fn batch(pending: &mut Option<Job>, jobs: &mut mpsc::Receiver<Job>) -> io::Result<()> {
    let root = temp_root()?.join("pulse-v1");
    validate_directory_path(&root)?;
    fs::create_dir_all(&root)?;
    let lock = fs::File::options()
        .create(true)
        .write(true)
        .truncate(false)
        .open(root.join("reader.lock"))?;
    // A hot handoff may arrive while the previous core still owns this profile.
    let _lease = tokio::task::spawn_blocking(move || lock.lock().map(|()| lock)).await??;
    let profile = root.join("guest");
    validate_directory_path(&profile)?;
    if profile.exists() {
        fs::remove_dir_all(&profile)?;
    }
    #[cfg(windows)]
    if webview::available() {
        let cache = cache(&root, "webview")?;
        return webview::read(&profile, &cache, pending, jobs).await;
    }
    let cache = cache(&root, "browser")?;
    let mut cmd = tokio::process::Command::new(crate::system_browser::executable(true)?);
    cmd.args([
        "--no-startup-window",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-gpu",
        "--disable-background-networking",
        "--disable-extensions",
        "--disable-sync",
        "--disable-default-apps",
        "--disk-cache-size=16777216",
        "--remote-debugging-port=0",
    ])
    .arg(format!("--user-data-dir={}", profile.display()))
    .arg(format!("--disk-cache-dir={}", cache.display()))
    .stdin(Stdio::null())
    .stdout(Stdio::null())
    .stderr(Stdio::null());
    let mut cmd = TokioCommandWrap::from(cmd);
    cmd.wrap(KillOnDrop);
    #[cfg(windows)]
    {
        use windows::Win32::System::Threading::{BELOW_NORMAL_PRIORITY_CLASS, CREATE_NO_WINDOW};
        cmd.wrap(process_wrap::tokio::CreationFlags(
            CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS,
        ));
        cmd.wrap(process_wrap::tokio::JobObject);
    }
    let mut child = cmd.spawn()?;
    let result = async {
        let mut page = timeout(Duration::from_secs(6), Page::connect(&profile))
            .await
            .map_err(|_| io::Error::other("Browser launch timeout."))??;
        while let Some(j) = pending.take() {
            if !j.reply.is_closed() {
                let result = match timeout(Duration::from_secs(24), page.read(&j)).await {
                    Ok(Ok(v)) => Ok(v),
                    Ok(Err(e)) => Err(BridgeError::new("PULSE_READ", e.to_string())),
                    Err(_) => Err(BridgeError::new(
                        "PULSE_TIMEOUT",
                        "Public timeline timed out.",
                    )),
                };
                let _ = j.reply.send(result);
            }
            *pending = timeout(Duration::from_millis(900), jobs.recv())
                .await
                .unwrap_or_default();
        }
        jobs.close();
        page.session = None;
        let _ = timeout(
            Duration::from_secs(1),
            page.call("Browser.close", json!({})),
        )
        .await;
        Ok(())
    }
    .await;
    if timeout(Duration::from_secs(2), Box::into_pin(child.wait()))
        .await
        .is_err()
    {
        let _ = Box::into_pin(child.kill()).await;
    }
    drop(child);
    if profile.exists() {
        fs::remove_dir_all(&profile)?;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn anonymous_timeline_is_scoped_to_profile() {
        let addr = "https://api.x.com/graphql/opaque/UserOriginalsTimeline?variables=%7B%22screenName%22%3A%22OpenAI%22%7D";
        assert!(is_timeline(addr, "openai"));
        assert!(!is_timeline(addr, "NASA"));
        assert!(!is_timeline(
            &addr.replace("api.x.com", "api.x.com.invalid"),
            "OpenAI"
        ));
    }
    #[test]
    fn cache_survives_the_old_daily_marker_but_not_an_engine_change() -> io::Result<()> {
        let root = tempfile::tempdir()?;
        let lock = root.path().join("reader.lock");
        fs::write(&lock, [])?;
        let file = cache(root.path(), "browser")?.join("cache-test");
        fs::write(&file, [])?;
        cache(root.path(), "browser")?;
        assert!(file.exists());
        cache(root.path(), "webview")?;
        assert!(!file.exists());
        fs::write(&file, [])?;
        fs::rename(
            root.path().join("http/webview-cache"),
            root.path().join("http/webview-20808"),
        )?;
        cache(root.path(), "webview")?;
        assert!(file.exists() && lock.exists());
        Ok(())
    }
}
