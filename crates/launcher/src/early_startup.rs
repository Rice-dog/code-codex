//! Optional loading-screen player, supervised independently of normal startup.
//! It carries no native capability and never pauses the official application.
use crate::{process_guard, runtime_log};
use cdp_client::{CdpEndpoint, TargetDiscovery};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    time::{Duration, Instant, SystemTime},
};
use tokio::net::TcpStream;
use tokio_tungstenite::{
    MaybeTlsStream, WebSocketStream, connect_async_with_config,
    tungstenite::{Message, protocol::WebSocketConfig},
};
use tokio_util::sync::CancellationToken;
use url::Url;

#[cfg(windows)]
mod window_gate;
#[cfg(windows)]
type PresentationGate = Option<window_gate::Gate>;
#[cfg(not(windows))]
type PresentationGate = Option<()>;
static PRESENTATION: std::sync::Mutex<Option<(u16, u8, &'static str)>> = std::sync::Mutex::new(None);

pub(crate) fn presentation_check(port: u16) -> (&'static str, &'static str) {
    let observed = *PRESENTATION.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    classify_presentation(observed.filter(|(observed_port, _, _)| *observed_port == port))
}

pub(crate) fn presentation_for_process(port:u16,process:Option<&process_guard::AttachedProcess>) -> (&'static str,&'static str) {
    if let Some(process)=process {
        if let Ok(dir)=crate::host_updates::directory() {
            if let Ok(receipt)=crate::host_updates::read_json(&dir.join("startup-presentation.json")) {
                if receipt["pid"]==process.pid()&&receipt["createdMs"]==process.created_ms(){
                    let code=receipt["hold"].as_u64().unwrap_or(0).min(2) as u8;
                    let reason=match receipt["reason"].as_str(){
                        Some("composited-animation-frame")=>"composited-animation-frame",
                        Some("full-window-animation-frame")=>"full-window-animation-frame",
                        Some("renderer-media-ready")=>"renderer-media-ready",
                        Some("deadline")=>"deadline",
                        Some("compositor-unavailable")=>"compositor-unavailable",
                        _=>"worker-ended",
                    };
                    return classify_presentation(Some((port,code,reason)));
                }
            }
        }
    }
    presentation_check(port)
}

fn classify_presentation(observed: Option<(u16, u8, &'static str)>) -> (&'static str, &'static str) {
    match observed {
        Some((_, 1, "full-window-animation-frame")) =>
            ("passed","The initial window was held before display and released after the animation covered the native client area in the compositor."),
        Some((_, 1, "composited-animation-frame")) =>
            ("manual","The earlier launch sampled the upper-left corner only. Full-window startup coverage requires a new cold launch."),
        Some((_, 1, "renderer-media-ready")) =>
            ("manual","The native window was released when the renderer reported a decoded frame. Actual visible animation requires a cold-launch capture."),
        Some((_, 2, _)) =>
            ("issue","The official window was already visible at acquisition or lost its presentation hold at show. The native loading screen could appear first."),
        Some((_, _, "deadline")) =>
            ("manual","The first animation frame could not be verified within the presentation budget. Normal startup resumed. Review a recording of an enabled cold launch."),
        Some((_, _, "compositor-unavailable")) =>
            ("manual","Compositor readback was interrupted before the first visible frame could be verified. Review a recording of an enabled cold launch."),
        _ => ("manual","This core has no valid first-visible-frame evidence for an enabled cold launch. A mounted player or market card does not verify the native presentation order."),
    }
}

pub(crate) fn presentation_contract_ok() -> bool {
    classify_presentation(Some((1, 1, "full-window-animation-frame"))).0 == "passed"
        && classify_presentation(Some((1, 1, "composited-animation-frame"))).0 == "manual"
        && classify_presentation(Some((1, 1, "renderer-media-ready"))).0 == "manual"
        && classify_presentation(Some((1, 2, "composited-animation-frame"))).0 == "issue"
        && classify_presentation(Some((1, 1, "deadline"))).0 == "manual"
        && classify_presentation(Some((1, 1, "compositor-unavailable"))).0 == "manual"
        && classify_presentation(None).0 == "manual"
}

fn release_presentation(gate:&mut PresentationGate, port:u16, reason:&'static str) {
    let Some(held)=gate.take() else { return; };
    #[cfg(windows)]
    let (code,pid)=(held.held(),held.pid());
    #[cfg(not(windows))]
    let code=0;
    drop(held);
    *PRESENTATION.lock().unwrap_or_else(std::sync::PoisonError::into_inner)=Some((port,code,reason));
    event("native first window","released",json!({"stage":reason,"heldBeforeVisible":code==1,"heldAfterVisible":code==2}));
    #[cfg(windows)]
    tokio::task::spawn_blocking(move||{
        let identity=crate::process_diagnostics::native_process(pid);
        if let Some(created)=identity["creationUnixMs"].as_u64(){
            if let Ok(dir)=crate::host_updates::directory(){
                let _=crate::host_updates::atomic(&dir.join("startup-presentation.json"),
                    &json!({"pid":pid,"createdMs":created,"hold":code,"reason":reason}));
            }
        }
    });
}

pub(super) const SOURCE: &str = include_str!("../../../packages/explorer-ui/dist/startup-early.js");
const WINDOW: Duration = Duration::from_secs(120);
const PRESENTATION_BUDGET: Duration = Duration::from_secs(25);
fn presentation_deadline(_gate: &PresentationGate, launch_deadline: tokio::time::Instant) -> tokio::time::Instant {
    #[cfg(windows)]
    if let Some(deadline) = _gate.as_ref().and_then(window_gate::Gate::deadline) { return deadline; }
    launch_deadline
}
const SNAPSHOT: &str = r#"JSON.stringify((()=>{
    const status=window.__CODE_CODEX_EARLY_STARTUP_STATUS__||{stage:'awaiting-document'};
    const lease=window.__CODE_CODEX_STARTUP_PRESENTATION__;
    const presentation=lease?.prepare?.()??'awaiting-player';
    const q=window[Symbol.for('code-codex:runtime-events:v1')];
    const events=q?q.events.filter(e=>e.source==='startup-animation'):[];
    if(q)q.events=q.events.filter(e=>e.source!=='startup-animation');
    const host=document.querySelector('.code-codex-startup-host[popover]');
    return {status,presentation,readyState:document.readyState,bodyPresent:!!document.body,
        videoPresent:!!host?.shadowRoot?.querySelector('video'),events};
})())"#;
const MARK_COMPOSITION: &str = r#"((width,height)=>{
    const layer=document.querySelector('.code-codex-startup-host[popover]')?.shadowRoot?.querySelector('.codex-startup--has-video');
    if(!layer||getComputedStyle(layer).opacity!=='1')return null;
    const {left,top,right,bottom}=layer.getBoundingClientRect();
    const dpr=window.devicePixelRatio;
    if(Math.abs(left*dpr)>2||Math.abs(top*dpr)>2||Math.abs(right*dpr-width)>2||Math.abs(bottom*dpr-height)>2)return null;
    const marker=document.createElement('span');
    marker.dataset.codeCodexPaintProbe='';
    marker.style.cssText='position:absolute;inset:auto 0 0 auto;width:8px;height:8px;background:#233c4c;z-index:2147483647;pointer-events:none';
    layer.append(marker);
    return {x:Math.floor(right)-4,y:Math.floor(bottom)-4,width:2,height:2,scale:1};
})"#;
const CLEAR_COMPOSITION: &str = "document.querySelector('.code-codex-startup-host[popover]')?.shadowRoot?.querySelector('[data-code-codex-paint-probe]')?.remove()";

#[cfg(windows)]
async fn confirm_composition(
    socket: &mut WebSocketStream<MaybeTlsStream<TcpStream>>,
    id: &mut u64,
    [width, height]: [i32; 2],
) -> Result<bool, String> {
    let marker = command(socket,id,"Runtime.evaluate",json!({
        "expression":format!("{MARK_COMPOSITION}({width},{height})"),"returnByValue":true
    })).await?;
    let Some(clip) = marker.pointer("/result/value").filter(|value| value.is_object()) else { return Ok(false); };
    let screenshot=command(socket,id,"Page.captureScreenshot",json!({
        "format":"png","fromSurface":true,"clip":clip
    })).await;
    let sample=screenshot.as_ref().ok().and_then(|reply|reply["data"].as_str())
        .filter(|value| value.len() <= 8192 && value.bytes().all(|b|b.is_ascii_alphanumeric()||b"+/=".contains(&b)));
    let expression=match sample {
        Some(sample)=>format!(r#"(async()=>{{
            try{{
                const bytes=Uint8Array.from(atob({sample}),c=>c.charCodeAt(0));
                const bitmap=await createImageBitmap(new Blob([bytes],{{type:'image/png'}}));
                const ctx=new OffscreenCanvas(1,1).getContext('2d');
                ctx.drawImage(bitmap,0,0,1,1);
                bitmap.close();
                const [r,g,b,a]=ctx.getImageData(0,0,1,1).data;
                if(a!==255||Math.abs(r-35)>3||Math.abs(g-60)>3||Math.abs(b-76)>3)return false;
                return window.__CODE_CODEX_STARTUP_PRESENTATION__?.reveal?.()==='revealed';
            }}finally{{{CLEAR_COMPOSITION};}}
        }})()"#,sample=json!(sample)),
        None=>format!("(()=>{{{CLEAR_COMPOSITION};return false;}})()"),
    };
    let result=command(socket,id,"Runtime.evaluate",json!({"expression":expression,"awaitPromise":true,"returnByValue":true})).await;
    screenshot?;
    Ok(result?.pointer("/result/value").and_then(Value::as_bool)==Some(true))
}

pub struct Worker {
    cancellation: CancellationToken,
    task: tokio::task::JoinHandle<()>,
}
impl Drop for Worker {
    fn drop(&mut self) {
        self.cancellation.cancel();
        self.task.abort();
    }
}
pub fn start(endpoint: CdpEndpoint, pid: u32, launched_after: SystemTime) -> Worker {
    let cancellation = CancellationToken::new();
    let cancel = cancellation.clone();
    #[cfg(windows)]
    let mut gate = window_gate::Gate::start(pid);
    #[cfg(not(windows))]
    let mut gate = None;
    let task = tokio::spawn(async move {
        let deadline = tokio::time::Instant::now() + PRESENTATION_BUDGET;
        let result = tokio::select! {
            ()=cancel.cancelled()=>Err("launch cancelled".to_owned()),
            result=supervise(endpoint,pid,launched_after,WINDOW,&mut gate,deadline)=>result,
        };
        if gate.is_some() {
            release_presentation(&mut gate,endpoint.port(),"worker-ended");
        }
        match result {
            Ok(()) => event("worker", "finished", json!({})),
            Err(reason) => event(
                "worker",
                "stopped",
                json!({"reason":reason,"normalStartupUnaffected":true}),
            ),
        }
    });
    Worker { cancellation, task }
}
fn event(action: &str, outcome: &str, details: Value) {
    runtime_log::record("startup-animation", action, outcome, details.clone());
    if matches!(action, "worker" | "player status" | "candidate session" | "listener ownership") {
        crate::process_diagnostics::observe("startup animation", action, outcome, details);
    }
}
fn eligible(kind: &str, url: &str) -> bool {
    if kind != "page" { return false; }
    if url == "app://-/index.html" { return true; }
    let Some(query) = url.strip_prefix("app://-/index.html?") else { return false; };
    matches!(query, "restoreLastRoute=1" | "restoreLastRoute=on-focus")
}
fn websocket_allowed(url: &Url, endpoint: CdpEndpoint) -> bool {
    url.scheme() == "ws"
        && url.host_str() == Some("127.0.0.1")
        && url.port() == Some(endpoint.port())
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
}

async fn restore_native_media(
    socket: &mut WebSocketStream<MaybeTlsStream<TcpStream>>,
    id: &mut u64,
    scope: &str,
    db_name: &str,
    store: &str,
    preferred_video_ids: &[String],
) -> Result<(), String> {
    let listed = crate::renderer_storage::request(json!({"action":"media.list","scope":scope}))
        .map_err(|e| e.to_string())?;
    let preferred = preferred_video_ids.first().map(String::as_str).unwrap_or("selected");
    // Never restore a different startup video when the chosen source is unavailable.
    let video_ids=vec![startup_restore_video_id(&listed,scope,preferred).to_owned()];
    event(
        "native startup media",
        "selection",
        json!({"scope":scope,"sourceCount":video_ids.len(),"networkRequested":false}),
    );
    for doc in listed.as_array().into_iter().flatten().filter(|doc| {
        (scope != "startup" && scope != "custom-background")
            || doc["id"]
                .as_str()
                .is_some_and(|id| video_ids.iter().any(|wanted| wanted == id))
    }) {
        let record_id = doc["id"]
            .as_str()
            .ok_or("Native media identifier unavailable")?;
        let db = serde_json::to_string(db_name).map_err(|e| e.to_string())?;
        let store_js = serde_json::to_string(store).map_err(|e| e.to_string())?;
        let record_js = doc["record"].to_string();
        let item_js = doc["record"]["id"].to_string();
        let open = format!(
            "new Promise((resolve,reject)=>{{const r=indexedDB.open({db},1);r.onupgradeneeded=()=>{{if(!r.result.objectStoreNames.contains({store_js}))r.result.createObjectStore({store_js},{{keyPath:'id'}})}};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)}})"
        );
        let expression = format!(
            "(async()=>{{const db=await {open};try{{return await new Promise((resolve,reject)=>{{const r=db.transaction({store_js}).objectStore({store_js}).get({item_js});r.onsuccess=()=>resolve(!!(r.result?.blob||r.result?.file));r.onerror=()=>reject(r.error)}})}}finally{{db.close()}}}})()"
        );
        let value = command(
            socket,
            id,
            "Runtime.evaluate",
            json!({"expression":expression,"awaitPromise":true,"returnByValue":true}),
        )
        .await?;
        if value.pointer("/result/value").and_then(Value::as_bool) == Some(true) {
            continue;
        }
        let key = "code-codex:native-startup-restore:v1";
        let work=async {
            command(socket,id,"Runtime.evaluate",json!({"expression":format!("window[Symbol.for('{key}')]=Object.create(null)"),"returnByValue":true})).await?;
            let mut bytes=0u64;
            for (field,descriptor) in doc["blobs"].as_object().ok_or("Missing media descriptors")? {
                let size=descriptor["size"].as_u64().ok_or("Native media size unavailable")?;
                let f=serde_json::to_string(field).map_err(|e|e.to_string())?;
                command(socket,id,"Runtime.evaluate",json!({"expression":format!("window[Symbol.for('{key}')][{f}]=[]"),"returnByValue":true})).await?;
                let mut offset=0;
                while offset<size {
                    let chunk=crate::renderer_storage::request(json!({"action":"media.read","scope":scope,"id":record_id,"field":field,"offset":offset})).map_err(|e|e.to_string())?;
                    let data=chunk["data"].as_str().ok_or("Native media chunk unavailable")?;
                    use base64::Engine as _;
                    let length=base64::engine::general_purpose::STANDARD.decode(data).map_err(|e|e.to_string())?.len();
                    if length==0{return Err("Empty native media chunk".to_owned());}
                    let encoded=serde_json::to_string(data).map_err(|e|e.to_string())?;
                    command(socket,id,"Runtime.evaluate",json!({"expression":format!("window[Symbol.for('{key}')][{f}].push(Uint8Array.from(atob({encoded}),c=>c.charCodeAt(0)))"),"returnByValue":true})).await?;
                    offset+=length as u64;
                }
                bytes+=size;
            }
            let descriptors=doc["blobs"].to_string();
            let expression=format!("(async()=>{{const chunks=window[Symbol.for('{key}')],record={record_js},descriptors={descriptors};for(const [field,d] of Object.entries(descriptors)){{const blob=new Blob(chunks[field],{{type:d.type}});const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))].map(b=>b.toString(16).padStart(2,'0')).join('');if(blob.size!==d.size||digest!==d.sha256)throw Error('Native media failed integrity verification');record[field]=d.name?new File([blob],d.name,{{type:d.type,lastModified:d.lastModified||0}}):blob;}}const db=await {open};try{{await new Promise((resolve,reject)=>{{const tx=db.transaction({store_js},'readwrite');tx.objectStore({store_js}).put(record);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)}})}}finally{{db.close()}}return true}})()");
            let value=command(socket,id,"Runtime.evaluate",json!({"expression":expression,"awaitPromise":true,"returnByValue":true})).await?;
            if value.pointer("/result/value").and_then(Value::as_bool)!=Some(true){return Err("Native media restoration did not complete".to_owned());}
            event("native startup media","restored",json!({"scope":scope,"bytes":bytes,"integrityVerified":true,"networkRequested":false}));
            Ok(())
        }.await;
        let _=command(socket,id,"Runtime.evaluate",json!({"expression":format!("delete window[Symbol.for('{key}')]"),"returnByValue":true})).await;
        work?;
    }
    Ok(())
}

fn startup_restore_video_id<'a>(listed: &Value, scope: &str, preferred: &'a str) -> &'a str {
    if scope == "startup" || scope == "custom-background" || listed
        .as_array()
        .into_iter()
        .flatten()
        .any(|doc| doc["id"] == preferred)
    {
        preferred
    } else {
        "selected"
    }
}

#[cfg(test)]
#[test]
fn startup_restore_selects_one_video_without_restoring_library() {
    let listed = json!([{"id":"selected"},{"id":"second"},{"id":"third"}]);
    assert_eq!(startup_restore_video_id(&listed, "startup", "second"), "second");
    assert_eq!(startup_restore_video_id(&listed, "startup", "missing"), "missing");
    assert_eq!(startup_restore_video_id(&listed, "custom-background", "missing"), "missing");
    assert_eq!(startup_restore_video_id(&listed, "particle-image", "missing"), "selected");
    assert_eq!(
        listed
            .as_array()
            .unwrap()
            .iter()
            .filter(|doc| doc["id"] == startup_restore_video_id(&listed, "startup", "third"))
            .count(),
        1
    );
}

async fn supervise(
    endpoint: CdpEndpoint,
    pid: u32,
    launched_after: SystemTime,
    timeout: Duration,
    gate: &mut PresentationGate,
    deadline: tokio::time::Instant,
) -> Result<(), String> {
    event(
        "worker",
        "started",
        json!({"port":endpoint.port(),"pid":pid,"discoveryWindowMs":timeout.as_millis(),"concurrentWithNormalStartup":true}),
    );
    let discovery = TargetDiscovery::new().map_err(|e| format!("discovery client: {e}"))?;
    let started = Instant::now();
    let mut attempts = 0u32;
    let mut candidates = HashMap::<String, usize>::new();
    let mut last_list = String::new();
    let mut last_error = String::new();
    let mut last_heartbeat = Instant::now();
    loop {
        if tokio::time::Instant::now() >= presentation_deadline(gate, deadline) { release_presentation(gate, endpoint.port(),"deadline"); }
        if started.elapsed() >= timeout {
            return Err(format!(
                "loading-screen discovery deadline; attempts={attempts}; candidates={}; last failure={last_error}",
                candidates.len()
            ));
        }
        attempts += 1;
        match discovery.targets_detailed(endpoint).await {
            Err(error) => {
                let description = error;
                if last_error != description {
                    event(
                        "target discovery",
                        "retrying",
                        json!({"attempt":attempts,"elapsedMs":started.elapsed().as_millis(),"error":description}),
                    );
                    last_error = description;
                }
            }
            Ok(targets) => {
                let pages:Vec<Value>=targets.iter().filter(|t|t.target_type=="page").take(12).map(|t| {
                    let location=Url::parse(&t.url).ok();
                    let safe_location=location.as_ref().filter(|u|u.scheme()=="app"&&u.host_str()==Some("-")).map(|u|format!("app://-{}",u.path()));
                    json!({"location":safe_location.unwrap_or_else(||"non-main location omitted".into()),"queryPresent":location.as_ref().is_some_and(|u|u.query().is_some()),"filterAccepted":eligible(&t.target_type,&t.url),"websocketPresent":!t.web_socket_debugger_url.is_empty()})
                }).collect();
                let summary = json!({"targetCount":targets.len(),"pages":pages}).to_string();
                if summary != last_list {
                    event(
                        "target discovery",
                        "observed",
                        json!({"attempt":attempts,"elapsedMs":started.elapsed().as_millis(),"snapshot":serde_json::from_str::<Value>(&summary).unwrap_or(Value::Null)}),
                    );
                    last_list = summary;
                }
                for target in targets.iter().filter(|t| eligible(&t.target_type, &t.url)) {
                    let next = candidates.len() + 1;
                    let number = *candidates.entry(target.id.clone()).or_insert(next);
                    let url = Url::parse(&target.web_socket_debugger_url)
                        .map_err(|e| format!("page {number}: invalid WebSocket URL: {e}"))?;
                    if !websocket_allowed(&url, endpoint) {
                        return Err(format!(
                            "page {number}: WebSocket endpoint security check rejected"
                        ));
                    }
                    let remaining = timeout.saturating_sub(started.elapsed());
                    match tokio::time::timeout(
                        remaining,
                        session(endpoint, pid, launched_after, &url, number, gate, deadline),
                    )
                    .await
                    {
                        Ok(Ok(())) => return Ok(()),
                        Ok(Err(error)) => {
                            event(
                                "candidate session",
                                "retrying",
                                json!({"page":number,"attempt":attempts,"reason":error}),
                            );
                            last_error = error;
                        }
                        Err(_) => {
                            return Err(format!(
                                "page {number}: loading-screen supervision deadline"
                            ));
                        }
                    }
                }
            }
        }
        if last_heartbeat.elapsed() >= Duration::from_secs(5) {
            event(
                "discovery progress",
                "waiting",
                json!({"elapsedMs":started.elapsed().as_millis(),"attempts":attempts,"candidates":candidates.len(),"lastFailure":last_error}),
            );
            last_heartbeat = Instant::now();
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

async fn session(
    endpoint: CdpEndpoint,
    pid: u32,
    launched_after: SystemTime,
    url: &Url,
    page: usize,
    gate: &mut PresentationGate,
    deadline: tokio::time::Instant,
) -> Result<(), String> {
    event(
        "listener ownership",
        "checking",
        json!({"page":page,"pid":pid,"port":endpoint.port()}),
    );
    process_guard::verify_listener_owner_fast(endpoint.port(), pid, launched_after)
        .map_err(|e| format!("listener owner: {e:?}"))?;
    event("listener ownership", "passed", json!({"page":page}));
    let config = WebSocketConfig::default()
        .max_message_size(Some(2 * 1024 * 1024))
        .max_frame_size(Some(2 * 1024 * 1024));
    let (mut socket, _) = tokio::time::timeout(
        Duration::from_secs(2),
        connect_async_with_config(url.as_str(), Some(config), false),
    )
    .await
    .map_err(|_| "WebSocket connection timed out".to_owned())?
    .map_err(|e| format!("WebSocket connection: {e}"))?;
    event("candidate session", "connected", json!({"page":page}));
    let mut id = 0u64;
    command(&mut socket, &mut id, "Page.enable", json!({})).await?;
    // The core carries only the entry hook. Both video and background playback
    // require the independently downloaded, hash-verified startup package.
    // Never download or wait for a network request while Codex is launching.
    match crate::renderer_storage::settings_snapshot() {
        Ok(values) => {
            if values.is_object() && values.as_object().is_some_and(|m| !m.is_empty()) {
                let expression = format!(
                    "(()=>{{const values={values};let restored=0,preserved=0;for(const [key,value] of Object.entries(values)){{if(key.startsWith('code-codex:')&&!key.includes('lease')&&typeof value==='string'){{if(localStorage.getItem(key)!==null){{preserved++;continue;}}localStorage.setItem(key,value);restored++;}}}}return {{restored,preserved,existingBrowserValuesWin:true}};}})()"
                );
                let result = command(
                    &mut socket,
                    &mut id,
                    "Runtime.evaluate",
                    json!({"expression":expression,"returnByValue":true}),
                )
                .await?;
                event(
                    "early native preferences",
                    "restored",
                    result
                        .pointer("/result/value")
                        .cloned()
                        .unwrap_or(json!({"result":"unavailable"})),
                );
            }
        }
        Err(e) => event(
            "early native preferences",
            "failed",
            json!({"reason":e.to_string(),"ioKind":format!("{:?}",e.kind()),"osErrorCode":e.raw_os_error(),"browserValuesPreserved":true}),
        ),
    }
    let selected = command(&mut socket, &mut id, "Runtime.evaluate", json!({
        "expression":"(()=>{try{const s=JSON.parse(localStorage.getItem('code-codex:startup-transition:v1')||'null');return {enabled:s?.enabled===true,backgroundId:s?.enabled&&s.source==='background'?s.backgroundId:'',videoId:s?.source==='background'&&s.backgroundId==='custom-background'?JSON.parse(localStorage.getItem('code-codex:custom-background:v1')||'{}').selected??'':s?.selectedVideoId??'selected'}}catch{return {enabled:false,backgroundId:''}}})()",
        "returnByValue":true
    })).await.ok().and_then(|value|value.pointer("/result/value").cloned()).unwrap_or(Value::Null);
    let enabled = selected
        .get("enabled")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let background_id = selected
        .get("backgroundId")
        .and_then(Value::as_str)
        .unwrap_or("");
    let mut sources = Vec::new();
    if enabled {
        // A cleared browser cache must not silently lose a user-selected startup video.
        let media = match background_id {
            "particle-image" => Some((
                "particle-image",
                "code-codex-particle-image-background",
                "images",
            )),
            "pixel-sculpt" => Some(("pixel-sculpt", "code-codex-pixel-sculpt", "images")),
            "custom-background" => Some(("custom-background", "code-codex-custom-background", "media")),
            "" => Some(("startup", "code-codex-startup-transition", "video")),
            _ => None,
        };
        if let Some((scope, db, store)) = media {
            if let Err(reason) = restore_native_media(
                &mut socket,
                &mut id,
                scope,
                db,
                store,
                &[selected["videoId"].as_str().unwrap_or("selected").to_owned()],
            )
            .await
            {
                event(
                    "native startup media",
                    "unavailable",
                    json!({"reason":reason,"normalStartupUnaffected":true}),
                );
            }
        }

        match crate::plugin_store::sources("codex-startup-transition") {
            Ok(startup) => {
                let background = if background_id.is_empty() {
                    Ok(Vec::new())
                } else {
                    crate::plugin_store::sources(background_id)
                };
                match background {
                    Ok(mut background) => {
                        event(
                            "cached startup package",
                            "verified",
                            json!({"id":"codex-startup-transition","scriptCount":startup.len(),"verifiedScriptBytes":startup.iter().map(String::len).sum::<usize>(),"networkRequested":false,"stage":"before full UI"}),
                        );
                        if !background_id.is_empty() {
                            event(
                                "cached background",
                                "verified",
                                json!({"id":background_id,"scriptCount":background.len(),"verifiedScriptBytes":background.iter().map(String::len).sum::<usize>(),"networkRequested":false,"stage":"before full UI"}),
                            );
                        }
                        // Register background factories before the player, then run
                        // the tiny hook only after every required script is ready.
                        background.extend(startup);
                        sources = background;
                    }
                    Err(error) => event(
                        "cached background",
                        "unavailable",
                        json!({"id":background_id,"code":error.code,"reason":error.message,"startupSkipped":true,"networkRequested":false,"normalStartupUnaffected":true}),
                    ),
                }
            }
            Err(error) => event(
                "cached startup package",
                "unavailable",
                json!({"id":"codex-startup-transition","code":error.code,"reason":error.message,"startupSkipped":true,"networkRequested":false,"normalStartupUnaffected":true}),
            ),
        }
    } else {
        event(
            "cached startup package",
            "not requested",
            json!({"reason":"plugin disabled","networkRequested":false}),
        );
    }
    sources.insert(0,format!("window.__CODE_CODEX_INITIAL_LANGUAGE__=Object.freeze({});",json!(crate::gui_support::localization::preference())));
    #[cfg(windows)]
    {
        let remaining = presentation_deadline(gate, deadline).saturating_duration_since(tokio::time::Instant::now());
        let expires_at = if gate.as_ref().is_some_and(|held| held.held() == 1) {
            (SystemTime::now() + remaining).duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_millis()
        } else { 0 };
        sources.push(format!("window.__CODE_CODEX_STARTUP_PRESENTATION__={{expiresAt:{expires_at},committed:false,managed:true}};"));
    }
    sources.push(SOURCE.to_owned());
    let source_count = sources.len();
    let source = sources.join("\n;\n");
        // Keep this session alive so the new-document registration survives navigation.
        match command(
            &mut socket,
            &mut id,
            "Page.addScriptToEvaluateOnNewDocument",
            json!({"source":source}),
        )
        .await
        {
            Ok(_) => event("navigation hook", "installed", json!({"page":page})),
            Err(error) => event(
                "navigation hook",
                "failed",
                json!({"page":page,"reason":error,"fallback":"evaluate current document; reconnect after navigation"}),
            ),
        }
        command(
            &mut socket,
            &mut id,
            "Runtime.evaluate",
            json!({"expression":source,"returnByValue":true}),
        )
        .await?;
        event(
            "loading source",
            "evaluated",
            json!({"page":page,"sourceCount":source_count,"sourceBytes":source.len(),"stage":"before full UI"}),
        );
    let mut previous = String::new();
    loop {
        if tokio::time::Instant::now() >= presentation_deadline(gate, deadline) { release_presentation(gate, endpoint.port(),"deadline"); }
        let value = command(
            &mut socket,
            &mut id,
            "Runtime.evaluate",
            json!({"expression":SNAPSHOT,"returnByValue":true}),
        )
        .await?;
        let text = value
            .pointer("/result/value")
            .and_then(Value::as_str)
            .ok_or("snapshot returned no JSON string")?;
        let snapshot: Value =
            serde_json::from_str(text).map_err(|e| format!("snapshot JSON: {e}"))?;
        if let Some(events) = snapshot["events"].as_array() {
            for entry in events.iter().take(1000) {
                if let (Some(action), Some(outcome)) =
                    (entry["action"].as_str(), entry["outcome"].as_str())
                {
                    runtime_log::record(
                        "startup-animation",
                        action,
                        outcome,
                        entry["details"].clone(),
                    );
                    if matches!(action, "early entry" | "early playback" | "launch playback" | "video lookup" | "first painted frame" | "video play") {
                        crate::process_diagnostics::observe("startup animation", action, outcome, entry["details"].clone());
                    }
                }
            }
        }
        #[cfg(windows)]
        if snapshot["presentation"] == "frame-ready"
            && let Some(size) = gate.as_ref().and_then(window_gate::Gate::client_size)
        {
            match confirm_composition(&mut socket,&mut id,size).await {
                Ok(true) => {
                    event("first animation composition","verified",json!({"page":page,"clientWidth":size[0],"clientHeight":size[1]}));
                    release_presentation(gate,endpoint.port(),"full-window-animation-frame");
                }
                Ok(false) => {},
                Err(reason) => event("first animation composition","unavailable",json!({"page":page,"reason":reason})),
            }
        }
        let status = json!({"page":page,"status":snapshot["status"],"presentation":snapshot["presentation"],"readyState":snapshot["readyState"],"bodyPresent":snapshot["bodyPresent"],"videoPresent":snapshot["videoPresent"]});
        let encoded = status.to_string();
        if encoded != previous {
            event("player status", "observed", status);
            previous = encoded;
        }
        if matches!(
            snapshot.pointer("/status/stage").and_then(Value::as_str),
            Some("complete" | "skipped" | "failed")
        ) {
            release_presentation(gate, endpoint.port(),"player-ended");
            event(
                "candidate session",
                "completed",
                json!({"page":page,"playerStage":snapshot["status"]["stage"],"reason":snapshot["status"]["reason"]}),
            );
            let _ = socket.close(None).await;
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
}

async fn command(
    socket: &mut WebSocketStream<MaybeTlsStream<TcpStream>>,
    id: &mut u64,
    method: &str,
    params: Value,
) -> Result<Value, String> {
    *id += 1;
    let expected = *id;
    let started = Instant::now();
    // Log command names, never injected source, URL queries, page content or capability tokens.
    event(
        "CDP command",
        "sent",
        json!({"method":method,"id":expected}),
    );
    socket
        .send(Message::Text(
            json!({"id":expected,"method":method,"params":params})
                .to_string()
                .into(),
        ))
        .await
        .map_err(|e| format!("{method} send: {e}"))?;
    let mut received = 0usize;
    let result = tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            let message = socket
                .next()
                .await
                .ok_or_else(|| format!("{method}: WebSocket closed before reply"))?
                .map_err(|e| format!("{method} receive: {e}"))?;
            if let Message::Close(frame) = message {
                return Err(format!("{method}: WebSocket close frame {frame:?}"));
            }
            let Message::Text(text) = message else {
                continue;
            };
            received += 1;
            let value: Value = serde_json::from_str(&text)
                .map_err(|e| format!("{method}: invalid CDP JSON: {e}"))?;
            if value["id"].as_u64() != Some(expected) {
                if let Some(notification) = value["method"].as_str() {
                    if matches!(notification, "Page.frameNavigated" | "Page.domContentEventFired" | "Page.loadEventFired" | "Inspector.detached" | "Inspector.targetCrashed") {
                        event("renderer lifecycle", "observed", json!({"notification":notification,"topFrame":value.pointer("/params/frame/parentId").is_none()}));
                    }
                    if notification == "Page.frameNavigated" && value.pointer("/params/frame/parentId").is_none() {
                        if let Some(url) = value.pointer("/params/frame/url").and_then(Value::as_str) {
                            if !eligible("page",url) {
                                return Err("loading page navigated away from the canonical main document; rediscovering".to_owned());
                            }
                        }
                    }
                }
                continue;
            }
            if !value["error"].is_null() {
                return Err(format!("{method}: CDP error {}", value["error"]));
            }
            if !value
                .pointer("/result/exceptionDetails")
                .is_none_or(Value::is_null)
            {
                return Err(format!(
                    "{method}: JavaScript exception {}",
                    value["result"]["exceptionDetails"]
                ));
            }
            return value
                .get("result")
                .cloned()
                .ok_or_else(|| format!("{method}: missing result"));
        }
    })
    .await
    .map_err(|_| format!("{method}: reply timeout after 3000 ms; received messages={received}"))?;
    if method != "Runtime.evaluate" || result.is_err() {
        event(
            "CDP command",
            if result.is_ok() { "passed" } else { "failed" },
            json!({"method":method,"id":expected,"durationMs":started.elapsed().as_millis(),"receivedMessages":received,"reason":result.as_ref().err()}),
        );
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn startup_compatibility_requires_positive_or_negative_presentation_evidence() {
        assert_eq!(classify_presentation(Some((1, 1, "full-window-animation-frame"))).0, "passed");
        assert_eq!(classify_presentation(Some((1, 1, "composited-animation-frame"))).0, "manual");
        assert_eq!(classify_presentation(Some((1, 2, "composited-animation-frame"))).0, "issue");
        assert_eq!(classify_presentation(Some((1, 2, "deadline"))).0, "issue");
        for outcome in ["deadline", "compositor-unavailable", "player-ended"] {
            assert_eq!(classify_presentation(Some((1, 1, outcome))).0, "manual");
        }
        assert_eq!(classify_presentation(None).0, "manual");
    }

    #[cfg(windows)]
    #[tokio::test]
    #[ignore = "Requires a fresh, disposable official desktop and isolated startup media."]
    async fn isolated_official_desktop_first_frame() {
        let number = |name: &str| std::env::var(name).unwrap().parse::<u64>().unwrap();
        let pid = u32::try_from(number("CODE_CODEX_TEST_STARTUP_PID")).unwrap();
        let port = u16::try_from(number("CODE_CODEX_TEST_STARTUP_PORT")).unwrap();
        let born = SystemTime::UNIX_EPOCH + Duration::from_millis(number("CODE_CODEX_TEST_STARTUP_BORN"));
        let image = std::path::PathBuf::from(std::env::var_os("CODE_CODEX_TEST_STARTUP_IMAGE").unwrap());
        process_guard::verify_process_identity_native(pid, born, &image).unwrap();
        runtime_log::begin("isolated-first-frame");
        let _worker = start(CdpEndpoint::loopback(port), pid, born);
        tokio::time::timeout(Duration::from_secs(27), async {
            loop {
                let observed = *PRESENTATION.lock().unwrap();
                if let Some((_, held, reason)) = observed.filter(|(observed_port,_,_)| *observed_port == port) {
                    runtime_log::flush();
                    assert_eq!((held,reason), (1,"full-window-animation-frame"));
                    return;
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        }).await.expect("The isolated first frame was not verified");
    }
    #[test]
    fn keeps_main_page_and_loopback_security_boundary() {
        assert!(eligible("page", "app://-/index.html"));
        assert!(eligible("page", "app://-/index.html?restoreLastRoute=on-focus"));
        assert!(eligible("page", "app://-/index.html?restoreLastRoute=1"));
        assert!(!eligible("page", "app://-/index.html?restoreLastRoute=1&desktopSwitch=1"));
        for url in [
            "app://-/index.html?initialRoute=x",
            "app://-/detached-window.html",
            "https://example.com/index.html",
            "about:blank",
        ] {
            assert!(!eligible("page", url));
        }
        assert!(!eligible("worker", "app://-/index.html"));
        let endpoint = CdpEndpoint::loopback(1234);
        assert!(websocket_allowed(
            &Url::parse("ws://127.0.0.1:1234/devtools/page/test").unwrap(),
            endpoint
        ));
        for url in [
            "ws://localhost:1234/a",
            "ws://127.0.0.1:1235/a",
            "ws://user@127.0.0.1:1234/a",
            "ws://127.0.0.1:1234/a?x=1",
        ] {
            assert!(!websocket_allowed(&Url::parse(url).unwrap(), endpoint));
        }
    }

    #[tokio::test]
    async fn discovers_a_late_page_and_keeps_navigation_hook_alive_until_completion() {
        use std::sync::{Arc, Mutex};
        use tokio::{
            io::{AsyncReadExt, AsyncWriteExt},
            net::TcpListener,
        };
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = CdpEndpoint::loopback(listener.local_addr().unwrap().port());
        let commands = Arc::new(Mutex::new(Vec::<String>::new()));
        let seen = commands.clone();
        let born = Instant::now();
        let server = tokio::spawn(async move {
            loop {
                let (mut stream, _) = listener.accept().await.unwrap();
                let seen = seen.clone();
                tokio::spawn(async move {
                    let mut prefix = [0u8; 128];
                    let count = stream.peek(&mut prefix).await.unwrap();
                    if String::from_utf8_lossy(&prefix[..count]).starts_with("GET /json/list") {
                        let mut request_bytes = [0u8; 4096];
                        stream.read(&mut request_bytes).await.unwrap();
                        let targets = if born.elapsed() >= Duration::from_millis(3100) {
                            json!([{"id":"late-main","type":"page","title":"","url":"app://-/index.html","webSocketDebuggerUrl":format!("ws://127.0.0.1:{}/devtools/page/late",endpoint.port())}])
                        } else {
                            json!([])
                        };
                        let body = targets.to_string();
                        stream.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).as_bytes()).await.unwrap();
                    } else {
                        let mut ws = tokio_tungstenite::accept_async(stream).await.unwrap();
                        let mut snapshots = 0;
                        while let Some(Ok(Message::Text(text))) = ws.next().await {
                            let request: Value = serde_json::from_str(&text).unwrap();
                            let method = request["method"].as_str().unwrap();
                            seen.lock().unwrap().push(method.to_owned());
                            let snapshot = request
                                .pointer("/params/expression")
                                .and_then(Value::as_str)
                                == Some(SNAPSHOT);
                            let result = if snapshot {
                                snapshots += 1;
                                json!({"result":{"type":"string","value":json!({"status":{"stage":if snapshots>1 {"complete"}else{"playing"}},"readyState":"loading","bodyPresent":true,"videoPresent":true,"events":[]}).to_string()}})
                            } else {
                                json!({})
                            };
                            ws.send(Message::Text(
                                json!({"id":request["id"],"result":result})
                                    .to_string()
                                    .into(),
                            ))
                            .await
                            .unwrap();
                        }
                    }
                });
            }
        });
        supervise(
            endpoint,
            std::process::id(),
            SystemTime::UNIX_EPOCH,
            Duration::from_secs(8),
            &mut None,
            tokio::time::Instant::now() + Duration::from_secs(8),
        )
        .await
        .unwrap();
        assert!(born.elapsed() >= Duration::from_secs(3));
        let methods = commands.lock().unwrap();
        assert!(
            methods
                .iter()
                .any(|m| m == "Page.addScriptToEvaluateOnNewDocument")
        );
        assert!(methods.iter().filter(|m| *m == "Runtime.evaluate").count() >= 3);
        server.abort();
    }

    #[tokio::test]
    async fn reports_original_cdp_error_and_command_name() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let mut ws = tokio_tungstenite::accept_async(stream).await.unwrap();
            let Some(Ok(Message::Text(text))) = ws.next().await else {
                panic!("missing request")
            };
            let request: Value = serde_json::from_str(&text).unwrap();
            ws.send(Message::Text(json!({"id":request["id"],"error":{"code":-32000,"message":"fixture broken document"}}).to_string().into())).await.unwrap();
        });
        let (mut socket, _) =
            connect_async_with_config(format!("ws://127.0.0.1:{port}"), None, false)
                .await
                .unwrap();
        let error = command(
            &mut socket,
            &mut 0,
            "Runtime.evaluate",
            json!({"expression":"true"}),
        )
        .await
        .unwrap_err();
        assert!(error.contains("Runtime.evaluate"));
        assert!(error.contains("-32000"));
        assert!(error.contains("fixture broken document"));
        server.await.unwrap();
    }
}
