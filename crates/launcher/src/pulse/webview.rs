//! One hidden, isolated WebView2 per poll. COM stays on its own STA thread.
use super::{
    BridgeError, Duration, Job, Value, decode_body, json, mpsc, timeline_request, timeout,
};
use std::{
    io,
    path::{Path, PathBuf},
    sync::{LazyLock, mpsc as sync},
};
use tokio::sync::Mutex;
use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
use windows::{
    Win32::{
        Foundation::{CloseHandle, HWND, RECT},
        System::{
            Com::{COINIT_APARTMENTTHREADED, CoInitializeEx, CoUninitialize},
            Threading::{
                GetCurrentThreadId, OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject,
            },
        },
        UI::WindowsAndMessaging::*,
    },
    core::{HSTRING, PCWSTR, PWSTR, w},
};

pub(super) fn available() -> bool {
    let mut version = PWSTR::null();
    unsafe { GetAvailableCoreWebView2BrowserVersionString(PCWSTR::null(), &mut version) }.is_ok()
        && !take_pwstr(version).is_empty()
}

type Command = (&'static str, Value);
enum Event {
    Ready(Pump),
    Network(&'static str, Value),
    Body(String, String),
}

// A cancelled batch also closes the STA, even if Ready is still in the channel.
struct Pump(u32);
impl Drop for Pump {
    fn drop(&mut self) {
        unsafe {
            let _ = PostThreadMessageW(self.0, WM_QUIT, Default::default(), Default::default());
        }
    }
}

struct Page {
    commands: sync::Sender<Command>,
    pump: Pump,
    events: mpsc::UnboundedReceiver<Event>,
}
impl Page {
    fn call(&self, op: &'static str, args: Value) -> io::Result<()> {
        self.commands.send((op, args)).map_err(io::Error::other)?;
        unsafe { PostThreadMessageW(self.pump.0, WM_APP, Default::default(), Default::default()) }?;
        Ok(())
    }
    async fn next(&mut self) -> io::Result<Event> {
        self.events
            .recv()
            .await
            .ok_or_else(|| io::Error::other("WebView2 stopped."))
    }
}
fn browser(
    profile: &Path,
    cache: PathBuf,
    commands: sync::Receiver<Command>,
    tx: mpsc::UnboundedSender<Event>,
) -> webview2_com::Result<()> {
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
    }
    let hwnd = unsafe {
        CreateWindowExW(
            Default::default(),
            w!("STATIC"),
            w!("Pulse"),
            WS_POPUP,
            0,
            0,
            250,
            120,
            None,
            None,
            None,
            None,
        )?
    };
    let result = serve(hwnd, profile, cache, commands, tx);
    unsafe {
        let _ = DestroyWindow(hwnd);
        CoUninitialize();
    }
    result
}
fn serve(
    hwnd: HWND,
    profile: &Path,
    cache: PathBuf,
    commands: sync::Receiver<Command>,
    tx: mpsc::UnboundedSender<Event>,
) -> webview2_com::Result<()> {
    let options = CoreWebView2EnvironmentOptions::default();
    unsafe {
        options.set_additional_browser_arguments(format!(
        r#"--enable-low-end-device-mode --disable-gpu --disable-software-rasterizer --disable-extensions --disable-background-networking --renderer-process-limit=1 --disable-features=MediaRouter,OptimizationHints,Translate,SpareRendererForSitePerProcess,ScriptStreaming,BackgroundResourceFetch,PrecompileInlineScripts --js-flags="--jitless --optimize-for-size --max-semi-space-size=1 --max-old-space-size=80" --disk-cache-size=16777216 --disk-cache-dir="{}""#,cache.display()))
    };
    let options: ICoreWebView2EnvironmentOptions = options.into();
    let (send, recv) = sync::channel();
    let init = CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(move |hr, env| {
        let _ = send.send(hr.map(|_| env));
        Ok(())
    }));
    unsafe {
        CreateCoreWebView2EnvironmentWithOptions(
            PCWSTR::null(),
            &HSTRING::from(profile),
            &options,
            &init,
        )?
    };
    let env = wait_with_pump(recv)??.ok_or(webview2_com::Error::TaskCanceled)?;
    let (send, recv) = sync::channel();
    let init = CreateCoreWebView2ControllerCompletedHandler::create(Box::new(move |hr, ctl| {
        let _ = send.send(hr.map(|_| ctl));
        Ok(())
    }));
    unsafe { env.CreateCoreWebView2Controller(hwnd, &init)? };
    let ctl = wait_with_pump(recv)??.ok_or(webview2_com::Error::TaskCanceled)?;
    unsafe {
        ctl.SetBounds(RECT {
            right: 32,
            bottom: 32,
            ..Default::default()
        })?;
        ctl.SetIsVisible(false)?;
        let web = ctl.CoreWebView2()?;
        let mut pid = 0;
        web.BrowserProcessId(&mut pid)?;
        let process = OpenProcess(PROCESS_SYNCHRONIZE, false, pid)?;
        let result = pump(&web, commands, tx);
        let closed = ctl.Close();
        drop(web);
        drop(ctl);
        drop(env);
        // A slow browser can still own guest files after the controller has closed.
        let exit = WaitForSingleObject(process, 15000);
        let _ = CloseHandle(process);
        if exit.0 != 0 {
            return Err(webview2_com::Error::TaskCanceled);
        }
        closed?;
        result
    }
}
fn pump(
    web: &ICoreWebView2,
    commands: sync::Receiver<Command>,
    tx: mpsc::UnboundedSender<Event>,
) -> webview2_com::Result<()> {
    let mut receivers = Vec::new();
    for name in [
        "requestWillBeSent",
        "responseReceived",
        "loadingFinished",
        "loadingFailed",
    ] {
        let receiver = unsafe {
            web.GetDevToolsProtocolEventReceiver(&HSTRING::from(format!("Network.{name}")))?
        };
        let tx = tx.clone();
        let handler =
            DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut ptr = PWSTR::null();
                unsafe { args.ParameterObjectAsJson(&mut ptr)? };
                let raw = take_pwstr(ptr);
                if matches!(name, "requestWillBeSent" | "responseReceived")
                    && !raw.contains("/UserOriginalsTimeline?")
                    && !raw.contains("/TweetDetail?")
                    && !raw.contains("/activate.json")
                    && !raw.contains("\"Document\"")
                {
                    return Ok(());
                }
                if let Ok(data) = serde_json::from_str(&raw) {
                    let _ = tx.send(Event::Network(name, data));
                }
                Ok(())
            }));
        let mut token = 0;
        unsafe { receiver.add_DevToolsProtocolEventReceived(&handler, &mut token)? };
        receivers.push(receiver);
    }
    let mut msg = MSG::default();
    let _ = tx.send(Event::Ready(Pump(unsafe { GetCurrentThreadId() })));
    while unsafe { GetMessageW(&mut msg, None, 0, 0) }.0 > 0 {
        if msg.message == WM_APP && msg.hwnd.0.is_null() {
            let Ok((op, args)) = commands.try_recv() else {
                continue;
            };
            let id = args["requestId"].as_str().map(str::to_owned);
            let tx = tx.clone();
            let cb = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |hr, s| {
                if let Some(id) = id {
                    let _ = tx.send(Event::Body(id, s));
                }
                hr
            }));
            unsafe {
                web.CallDevToolsProtocolMethod(
                    &HSTRING::from(op),
                    &HSTRING::from(args.to_string()),
                    &cb,
                )?
            };
        } else {
            unsafe {
                DispatchMessageW(&msg);
            }
        }
    }
    Ok(())
}

pub(super) async fn read(
    profile: &Path,
    cache: &Path,
    first: &mut Option<Job>,
    jobs: &mut mpsc::Receiver<Job>,
) -> io::Result<()> {
    let (send, recv) = sync::channel();
    let (tx, mut events) = mpsc::unbounded_channel();
    let (profile, cache) = (profile.to_owned(), cache.to_owned());
    let thread = tokio::task::spawn_blocking(move || {
        browser(&profile, cache, recv, tx).map_err(io::Error::other)?;
        std::fs::remove_dir_all(profile)
    });
    let Ok(Some(Event::Ready(pump))) = timeout(Duration::from_secs(6), events.recv()).await else {
        return Err(io::Error::other("WebView2 startup failed or timed out."));
    };
    let mut page = Page {
        commands: send,
        pump,
        events,
    };
    let result = poll(&mut page, first, jobs).await;
    drop(page);
    thread.await??;
    result
}

struct Request {
    job: Job,
    deadline: tokio::time::Instant,
    document: Option<String>,
    timeline: Option<String>,
}
impl Request {
    fn matches(&self, id: &str) -> bool {
        self.timeline.as_deref() == Some(id) || self.document.as_deref() == Some(id)
    }
}
// One public query per process. Only a verified public timeline can supply
// a replacement, and only after its response parsed for the requested author.
static QUERY: LazyLock<Mutex<Option<String>>> =
    LazyLock::new(|| Mutex::new(Some(include_str!("timeline.json").to_owned())));

fn public_query(url: &url::Url, mut vars: Value) -> Option<String> {
    let id = url
        .path()
        .strip_prefix("/graphql/")?
        .strip_suffix("/UserOriginalsTimeline")?;
    if url.host_str() != Some("api.x.com")
        || id.is_empty()
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    {
        return None;
    }
    vars.as_object_mut()?.retain(|k, v| {
        (k.starts_with("__relay_internal__") || k == "sortByMostLiked") && v.is_boolean()
            || k == "count" && v.is_u64()
            || k == "cursor" && v.is_null()
    });
    Some(json!({"path":url.path(),"vars":vars}).to_string())
}

// The request itself never leaves this disposable public page.
const PROFILE_BATCH: &str = r#"
(() => {
  if (self !== top || location.origin !== 'https://x.com') return;
  const send = window.fetch;
  const load = request => send.call(window, request).then(r => r.body?.pipeTo(new WritableStream()));
  const preconnect = new MutationObserver(() => {
    if (!document.head) return;
    preconnect.disconnect();
    const link = document.createElement('link');
    link.rel = 'preconnect';
    link.href = 'https://api.x.com';
    link.crossOrigin = 'use-credentials';
    const assets=document.createElement('link');
    assets.rel='preconnect';
    assets.href='https://abs.twimg.com';
    assets.crossOrigin='anonymous';
    const favicon=document.createElement('link');
    favicon.rel='icon';
    favicon.href='data:,';
    document.head.append(link,assets,favicon);
  });
  preconnect.observe(document,{childList:true,subtree:true});
  const shape=null;
  const detail=null;
  window.fetch = function(input, init) {
    const href = input.url || String(input);
    if (shape && href.startsWith('https://api.x.com/') &&
        (href.includes('/UserByScreenName?') || href.includes('/settings.json?'))) {
       const req = new Request(input,init);
       const user = location.pathname.slice(1);
       if (req.method==='GET' && /^[a-z0-9_]{1,15}$/i.test(user)) {
          const timeline=new URL(shape.path,'https://api.x.com');
          timeline.searchParams.set('variables',JSON.stringify({...shape.vars,screenName:user}));
          return window.fetch(new Request(timeline,req));
       }
    }
    if (href.includes('/UserOriginalsTimeline?')) {
      const url = new URL(href, location.href);
      if (['https://api.x.com', 'https://x.com'].includes(url.origin)
          && url.pathname.endsWith('/UserOriginalsTimeline')) {
        const request = new Request(input, init);
        const vars = JSON.parse(url.searchParams.get('variables'));
        if (request.method === 'GET' && typeof vars?.screenName === 'string') {
          window.fetch = send;
          const query = (handle, root) => {
            const target = root ? new URL(detail.path,url) : url;
            const options = root ? {...detail.vars,focalTweetId:root} : {...vars,screenName:handle};
            target.searchParams.set('variables',JSON.stringify(options));
            return new Request(target,request);
          };
          window.readPublicProfile = (handle,root) => load(query(handle,root));
          const root = location.hash.slice(1);
          return send.call(window, root ? query(vars.screenName,root) : request);
        }
      }
    }
    return send.call(this, input, init);
  };
})();
"#;

async fn poll(
    page: &mut Page,
    first: &mut Option<Job>,
    jobs: &mut mpsc::Receiver<Job>,
) -> io::Result<()> {
    page.call(
        "Network.enable",
        json!({"maxResourceBufferSize":super::LIMIT,"maxTotalBufferSize":super::LIMIT*2}),
    )?;
    page.call("Network.setBlockedURLs",json!({"urls":["*://pbs.twimg.com/*","*://video.twimg.com/*","*.css*","*.woff2*","*.mp4*","*://*/UserSportsProfile?*","*://*/hashflags.json*","*://*/i/jot/*","*://*/live_pipeline/*","*://*/timeline.json*","*://*.sentry.io/*"]}))?;
    page.call(
        "Emulation.setDeviceMetricsOverride",
        json!({"width":32,"height":32,"deviceScaleFactor":1,"mobile":false}),
    )?;
    page.call("Page.enable", json!({}))?;
    let shape = QUERY.lock().await.clone();
    let seeded = shape.is_some();
    let script = PROFILE_BATCH
        .replace(
            "const shape=null",
            &format!("const shape={}", shape.as_deref().unwrap_or("null")),
        )
        .replace(
            "const detail=null",
            &format!("const detail={}", include_str!("detail.json")),
        );
    page.call(
        "Page.addScriptToEvaluateOnNewDocument",
        json!({"source":script}),
    )?;
    let mut active: Vec<Request> = Vec::new();
    let mut loader = None;
    let mut started = false;
    let mut scripts_paused = false;
    let mut learned = None;
    let mut profile_requested = false;
    let mut valid = false;
    let mut burst = false;

    loop {
        if active.is_empty() && first.is_none() {
            // Only an active thread needs to span the next ten-second tick.
            let idle = if burst {
                Duration::from_secs(11)
            } else {
                Duration::from_millis(100)
            };
            *first = timeout(idle, jobs.recv()).await.unwrap_or_default();
            if first.is_none() {
                jobs.close();
                *first = jobs.recv().await;
                if first.is_none() {
                    // Rediscover on the next scheduled batch, never retry the same posts here.
                    if seeded && profile_requested && !valid {
                        *QUERY.lock().await = None;
                    }
                    return Ok(());
                }
            }
        }
        if let Some(job) = first.take() {
            if job.reply.is_closed() {
                continue;
            }
            burst = job.burst || (burst && !active.is_empty());
            profile_requested |= job.root.is_none();
            let h = &job.user;
            if started {
                page.call("Runtime.evaluate",json!({"expression":format!("window.readPublicProfile('{h}',{})",json!(job.root))}))?;
            } else {
                if scripts_paused {
                    page.call("Fetch.disable", json!({}))?;
                    scripts_paused = false;
                }
                let mut url = format!("https://x.com/{h}");
                if let Some(root) = &job.root {
                    url.push('#');
                    url.push_str(root);
                }
                page.call("Page.navigate", json!({"url":url}))?;
            }
            active.push(Request {
                job,
                // Only the initial document needs the full guest bootstrap and JS bundles.
                deadline: tokio::time::Instant::now()
                    + Duration::from_secs(if started { 12 } else { 36 }),
                document: None,
                timeline: None,
            });
        }
        // Dispatch only after the previous GET has an ID. Responses can arrive out of order.
        let event = tokio::select! {
            Some(job) = jobs.recv(), if active.len() < 4 && active.last().is_some_and(|r| r.timeline.is_some()) => {
                *first = Some(job);
                continue;
            }
            _ = tokio::time::sleep_until(active[0].deadline) => {
                let req = active.remove(0);
                let _ = req.job.reply.send(Err(BridgeError::new("PULSE_TIMEOUT","Public timeline timed out.")));
                continue;
            }
            e = page.next() => e?,
        };
        let (i, result) = match event {
            Event::Network(name, p) => {
                let Some(id) = p["requestId"].as_str() else {
                    continue;
                };
                let Some(r) = active.last_mut() else { continue };
                if name == "requestWillBeSent" {
                    if loader.is_none() || loader.as_deref() != p["loaderId"].as_str() {
                        continue;
                    }
                    let url = p["request"]["url"].as_str().unwrap_or_default();
                    // Discovery still needs the lazy profile modules.
                    if !scripts_paused
                        && ((seeded && url.ends_with("/activate.json"))
                            || url.contains("/UserOriginalsTimeline?"))
                    {
                        page.call("Fetch.enable",json!({"patterns":[{"urlPattern":"*","resourceType":"Script","requestStage":"Request"}]}))?;
                        scripts_paused = true;
                    }
                    if p["request"]["method"] != "GET" {
                        continue;
                    }
                    if let Some(root) = &r.job.root {
                        if !super::is_detail(url, root) {
                            continue;
                        }
                    } else {
                        let Some((addr, vars)) = timeline_request(url, &r.job.user) else {
                            continue;
                        };
                        if !started && !seeded {
                            learned = public_query(&addr, vars);
                        }
                    }
                    if !started {
                        // A queued profile gets its own window once the guest is ready.
                        r.deadline = tokio::time::Instant::now() + Duration::from_secs(12);
                        started = true;
                    }
                    r.timeline = Some(id.to_owned());
                    continue;
                }
                if name == "responseReceived" && p["type"] == "Document" {
                    if !p["response"]["url"].as_str().is_some_and(|url| {
                        url.split('#')
                            .next()
                            .unwrap_or_default()
                            .eq_ignore_ascii_case(&format!("https://x.com/{}", r.job.user))
                    }) {
                        continue;
                    }
                    loader = p["loaderId"].as_str().map(str::to_owned);
                    r.document = Some(id.to_owned());
                }
                let Some(i) = active.iter().position(|r| r.matches(id)) else {
                    continue;
                };
                match name {
                    "loadingFinished" => {
                        page.call("Network.getResponseBody", json!({"requestId":id}))?;
                        continue;
                    }
                    "responseReceived" if p["response"]["status"] != 200 => (
                        i,
                        Err(io::Error::other(format!(
                            "Public profile HTTP {}",
                            p["response"]["status"]
                        ))),
                    ),
                    "loadingFailed" => (i, Err(io::Error::other("Public profile load failed."))),
                    _ => continue,
                }
            }
            Event::Body(id, raw) => {
                let Some(i) = active.iter().position(|r| r.matches(&id)) else {
                    continue;
                };
                let r = &active[i];
                let dynamic = r.timeline.as_ref() == Some(&id);
                #[derive(serde::Deserialize)]
                struct Body {
                    body: String,
                    #[serde(rename = "base64Encoded")]
                    encoded: bool,
                }
                let result = serde_json::from_str::<Body>(&raw)
                    .map_err(io::Error::from)
                    .and_then(|resp| {
                        if resp.encoded || resp.body.len() > super::LIMIT {
                            Err(super::invalid())
                        } else {
                            decode_body(&resp.body, dynamic, &r.job)
                        }
                    });
                match result {
                    Ok(Some(value)) => {
                        if dynamic && r.job.root.is_none() {
                            valid = true;
                            if let Some(query) = learned.take() {
                                *QUERY.lock().await = Some(query);
                            }
                        }
                        (i, Ok(value))
                    }
                    Err(e) if dynamic => (i, Err(e)),
                    _ => continue,
                }
            }
            Event::Ready(_) => unreachable!(),
        };
        let r = active.remove(i);
        let _ = r
            .job
            .reply
            .send(result.map_err(|e| BridgeError::new("PULSE_READ", e.to_string())));

        if !seeded && started && r.document.is_some() {
            page.call("HeapProfiler.collectGarbage", json!({}))?;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_contains_only_public_options() -> io::Result<()> {
        let seed: Value = serde_json::from_str(include_str!("timeline.json"))?;
        let url = url::Url::parse(&format!(
            "https://api.x.com{}?ignored=1",
            seed["path"].as_str().ok_or_else(super::super::invalid)?
        ))
        .map_err(io::Error::other)?;
        let mut vars = seed["vars"].clone();
        vars["screenName"] = json!("example");
        vars["__relay_internal__unknown"] = json!("private");
        assert_eq!(
            serde_json::from_str::<Value>(
                &public_query(&url, vars).ok_or_else(super::super::invalid)?
            )?,
            seed
        );
        let bad = url::Url::parse("https://api.x.com/graphql/a/b/UserOriginalsTimeline")
            .map_err(io::Error::other)?;
        assert!(public_query(&bad, json!({})).is_none());
        Ok(())
    }
}
