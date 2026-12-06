//! Identity is observed through the launch-owned native host, never supplied by a plugin.
use super::{AccountError, Result};
use cdp_client::{CdpEndpoint, TargetDiscovery};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Seek, SeekFrom},
    time::Duration,
};
use tokio_tungstenite::tungstenite::Message;

/// Fixed native read operations, through the exact qualified dispatcher. Never returns auth tokens.
pub async fn thread_metadata(endpoint: CdpEndpoint, id: &str) -> Result<Value> {
    let expression = format!(
        r#"(async()=>{{const m=await loadHostNamespace({});const d=m[{}];const id='cc-shared-'+crypto.randomUUID();const r=await new Promise((resolve,reject)=>{{let off;const timer=setTimeout(()=>{{off?.();reject(Error('Thread metadata timed out'));}},8000);off=d.subscribe('mcp-response',e=>{{if(e.message?.id!==id)return;off();clearTimeout(timer);resolve(e.message);}});d.dispatchMessage('mcp-request',{{hostId:'local',request:{{id,method:'thread/read',params:{{threadId:{},includeTurns:false}}}},priority:'interactive',timeoutMs:8000}});}});if(r.error)throw Error('Thread metadata unavailable');const t=r.result.thread;return {{id:t.id,path:t.path,cwd:t.cwd,status:t.status,modelProvider:t.modelProvider}};}})()"#,
        profile()["shared"],profile()["dispatcherExport"],json!(id)
    );
    evaluate(endpoint, &expression).await
}
/// An explicitly released service may reopen only for its concrete current document.
pub(super) async fn lease_generation(endpoint:CdpEndpoint)->Result<Option<String>>{
    let binding=format!("__codeCodexLive_{}_{}",env!("CARGO_PKG_VERSION").replace('.',"_"),std::process::id());
    let value=evaluate(endpoint,&format!("(async()=>{{const d=window[Symbol.for('code-codex:document-connection-owner:v2')];if(!d||d.nativeBinding!=={}||typeof d.identity!=='string'||d.identity.length>256)return null;const bytes=new TextEncoder().encode(d.identity);return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');}})()",json!(binding))).await?;
    Ok(value.as_str().filter(|s|s.len()==64&&s.bytes().all(|c|c.is_ascii_hexdigit())).map(str::to_owned))
}

fn evaluation_failure(details:&Value)->AccountError {
    let class=details["exception"]["className"].as_str().filter(|v|matches!(*v,"SyntaxError"|"ReferenceError"|"TypeError"|"RangeError"|"Error"|"DOMException")).unwrap_or("unavailable");
    let line=details["lineNumber"].as_u64();
    crate::runtime_log::record("accounts","account.host-evaluation","failed",json!({"stage":"renderer-evaluate","exceptionClass":class,"lineNumber":line,"outcomeVerified":false,"sourceAndMessageCollected":false}));
    AccountError::new("ACCOUNT_PROTOCOL",format!("Native host evaluation failed. stage=renderer-evaluate; exceptionClass={class}; line={}; operation outcome was not verified.",line.map(|v|v.to_string()).unwrap_or_else(||"unavailable".into())))
}
fn module_expression(expression:&str)->String {
    format!("(async()=>{{{};{};return await ({});}})()",include_str!("host_rpc_deadline.js"),include_str!("../../../../resources/account-host-capabilities.js").replace("export ",""),expression)
}
pub(crate) async fn evaluate(endpoint: CdpEndpoint, expression: &str) -> Result<Value> {
    evaluate_budget(endpoint,expression,Duration::from_secs(12)).await
}
pub(crate) async fn evaluate_budget(endpoint:CdpEndpoint,expression:&str,budget:Duration)->Result<Value>{
    let expression=module_expression(expression);
    let targets = TargetDiscovery::new()
        .map_err(|_| AccountError::protocol("Host discovery unavailable."))?
        .targets(endpoint)
        .await
        .map_err(|_| AccountError::protocol("Host endpoint unavailable."))?;
    let pages: Vec<_> = targets
        .into_iter()
        .filter(|t| t.target_type == "page" && t.url == "app://-/index.html")
        .collect();
    if pages.len() != 1 {
        return Err(AccountError::protocol(
            "A unique native main page is required.",
        ));
    }
    let url = url::Url::parse(&pages[0].web_socket_debugger_url)
        .map_err(|_| AccountError::protocol("Invalid native endpoint."))?;
    if url.scheme() != "ws"
        || url.host_str() != Some("127.0.0.1")
        || url.port() != Some(endpoint.port())
    {
        return Err(AccountError::protocol(
            "Non-owned native endpoint rejected.",
        ));
    }
    tokio::time::timeout(budget,async{
        let (mut socket,_)=tokio_tungstenite::connect_async(url.as_str()).await.map_err(|_|AccountError::protocol("Host observation connection failed."))?;
        socket.send(Message::Text(json!({"id":1,"method":"Runtime.evaluate","params":{"expression":expression,"awaitPromise":true,"returnByValue":true}}).to_string().into())).await.map_err(|_|AccountError::protocol("Host observation send failed."))?;
        while let Some(message)=socket.next().await {let Message::Text(text)=message.map_err(|_|AccountError::protocol("Host observation disconnected."))? else{continue};if text.len()>1024*1024{return Err(AccountError::protocol("Host metadata exceeded its bound."));}let value:Value=serde_json::from_str(&text).map_err(|_|AccountError::protocol("Invalid host metadata."))?;if value["id"]!=1{continue;}if !value["result"]["exceptionDetails"].is_null(){return Err(evaluation_failure(&value["result"]["exceptionDetails"]));}return Ok(value["result"]["result"]["value"].clone());}Err(AccountError::protocol("Host metadata ended without a result."))
    }).await.map_err(|_|AccountError::protocol("Host metadata timed out."))?
}

#[derive(Clone)]
pub struct Owner {
    pub id: String,
    pub label: String,
    pub plan: Option<String>,
}

static CURRENT_PROFILE: std::sync::OnceLock<std::sync::RwLock<Value>> = std::sync::OnceLock::new();
pub fn profile()->Value {CURRENT_PROFILE.get_or_init(||std::sync::RwLock::new(Value::Null)).read().unwrap_or_else(std::sync::PoisonError::into_inner).clone()}

/// Version is diagnostic metadata. Qualification checks official module roles before owner state.
pub async fn verify_profile(endpoint:CdpEndpoint)->Result<()> {
 let manifest=tokio::task::spawn_blocking(discover_modules).await.map_err(|_|AccountError::protocol("Host module discovery worker failed."))??;
 let source=include_str!("../../../../resources/account-host-capabilities.js").replace("export ","");
 let expression=format!("(async()=>{{{};try{{const profile=await qualifyHostModules({});window[Symbol.for('code-codex:account-host-profile:v1')]=profile;return profile;}}catch(error){{return {{failure:{{code:error?.code==='ACCOUNT_HOST_UNSUPPORTED'?error.code:'ACCOUNT_HOST_PROBE',message:String(error?.message??'Host module probe failed').slice(0,1024)}}}};}}}})()",source,manifest);
 let mut selected=evaluate(endpoint,&expression).await?;
 if let Some(code)=selected["failure"]["code"].as_str(){return Err(AccountError::new(code,selected["failure"]["message"].as_str().unwrap_or("Host capability probe failed before loading account state.")));}
 if selected["compatibility"]!="capabilities" || !selected["managerExport"].is_string() || !selected["dispatcherExport"].is_string(){return Err(AccountError::new("ACCOUNT_HOST_UNSUPPORTED","Required host interfaces are unavailable. stage=capability-probe; accountStateLoaded=false; no task was sent."));}
 if selected["contractRevision"]!=2{selected["appearance"]=manifest["appearance"].clone();selected["actions"]=manifest["actions"].clone();}selected["fingerprints"]=manifest["fingerprints"].clone();
 let publish=format!("(()=>{{window[Symbol.for('code-codex:account-host-profile:v1')]=Object.freeze({});return true;}})()",selected);evaluate(endpoint,&publish).await?;
 *CURRENT_PROFILE.get_or_init(||std::sync::RwLock::new(Value::Null)).write().unwrap_or_else(std::sync::PoisonError::into_inner)=selected;
 crate::runtime_log::record("accounts","account.compatibility","confirmed",json!({"stage":"capability-probe","observedVersion":manifest["version"],"policy":"capabilities","versionRestricted":false,"accountStateLoaded":false,"taskSent":false}));
 Ok(())
}
pub(crate) fn discover_installation() -> Result<crate::discovery::CodexInstallation> {
 crate::discovery::discover_codex(None,None,crate::discovery::ChannelPreference::Stable)
  .map_err(|_|AccountError::new("ACCOUNT_HOST","The official Codex host could not be located."))
}

pub(crate) fn discover_modules()->Result<Value>{
 renderer_modules(&discover_installation()?)
}

pub(crate) fn renderer_modules(install: &crate::discovery::CodexInstallation)->Result<Value>{
 let path=crate::bootstrap::webview_archive(&install.executable).map_err(|_|AccountError::new("ACCOUNT_HOST_UNSUPPORTED","The official renderer archive is unavailable. stage=renderer-archive; accountStateLoaded=false; no task was sent."))?;
 let unsupported=|stage|AccountError::new("ACCOUNT_HOST_UNSUPPORTED",format!("Official runtime inventory failed. stage={stage}; accountStateLoaded=false; no task was sent."));
 let (mut file,header,header_size,file_size)=crate::bootstrap::renderer_archive(&path).map_err(unsupported)?;
 renderer_modules_from_archive(&install.version,path.file_name().and_then(|n|n.to_str()).unwrap_or_default(),&mut file,&header,header_size,file_size,|_|None)
}
pub(crate) fn renderer_modules_from_archive(
 version:&str,archive:&str,file:&mut std::fs::File,header:&Value,header_size:u64,file_size:u64,
 fingerprint:impl Fn(&str)->Option<String>,
)->Result<Value>{
 let unsupported=|stage|AccountError::new("ACCOUNT_HOST_UNSUPPORTED",format!("Official runtime inventory failed. stage={stage}; accountStateLoaded=false; no task was sent."));
 let entries=header["files"]["webview"]["files"]["assets"]["files"].as_object().ok_or_else(||AccountError::protocol("Official host assets are unavailable."))?;
 let appearance:Vec<_>=entries.keys().filter(|n|n.starts_with("run-app-action-in-primary-window-")&&n.ends_with(".js")&&n.bytes().all(|b|b.is_ascii_alphanumeric()||b"-_.".contains(&b))).take(5).map(|n|format!("./assets/{n}")).collect();
 let actions:Vec<_>=entries.keys().filter(|n|n.starts_with("register-app-actions-")&&n.ends_with(".js")&&n.bytes().all(|b|b.is_ascii_alphanumeric()||b"-_.".contains(&b))).take(5).map(|n|format!("./assets/{n}")).collect();
 let mut initial=Vec::new();let mut shared=Vec::new();let mut fingerprints=serde_json::Map::new();
 for (name,entry) in entries {
  let role=if name.starts_with("app-initial-"){&mut initial}else if name.starts_with("app-shared-"){&mut shared}else{continue};
  if !name.ends_with(".js")||!name.bytes().all(|b|b.is_ascii_alphanumeric()||b"-_.".contains(&b)){continue;}
  if role.len()>=4{return Err(AccountError::new("ACCOUNT_HOST_UNSUPPORTED","Too many official module candidates. stage=module-discovery; accountStateLoaded=false; no task was sent."));}
  let offset=entry["offset"].as_str().and_then(|v|v.parse::<u64>().ok()).ok_or_else(||AccountError::protocol("Invalid official module offset."))?;
  let size=entry["size"].as_u64().filter(|n|*n<=40*1024*1024).ok_or_else(||AccountError::protocol("Invalid official module length."))?;
  let position=8u64.checked_add(header_size).and_then(|n|n.checked_add(offset)).ok_or_else(||AccountError::protocol("Official module offset overflow."))?;
  if position.checked_add(size).is_none_or(|end|end>file_size)||entry["unpacked"]==true||!entry["link"].is_null(){return Err(AccountError::protocol("Invalid official module bounds."));}
  let digest=if let Some(digest)=fingerprint(name){digest}else{
   file.seek(SeekFrom::Start(position)).map_err(|_|AccountError::protocol("Invalid official module offset."))?;
   let mut data=vec![0u8;size as usize];file.read_exact(&mut data).map_err(|_|AccountError::protocol("Incomplete official module."))?;
   format!("{:x}",Sha256::digest(&data))
  };
  fingerprints.insert(name.clone(),json!(digest));role.push(format!("./assets/{name}"));
 }
 let runtimes=crate::bootstrap::read_numbered_runtime_entries(file,header,header_size,file_size).map_err(unsupported)?;
 if runtimes.is_empty() && (initial.is_empty() || shared.is_empty()) {
  return Err(AccountError::new("ACCOUNT_HOST_UNSUPPORTED","No supported official account renderer entry was found. stage=module-inventory; accountStateLoaded=false; no task was sent."));
 }
 Ok(json!({"version":version,"archive":archive,"initial":initial,"shared":shared,"appearance":appearance,"actions":actions,"fingerprints":fingerprints,"runtimes":runtimes}))
}

pub async fn observe(endpoint: CdpEndpoint) -> Result<Owner> {
    let discovery = TargetDiscovery::new()
        .map_err(|_| AccountError::protocol("Native host discovery failed."))?;
    let targets = discovery.targets(endpoint).await.map_err(|_| {
        AccountError::new(
            "ACCOUNT_HOST",
            "The launch-owned Codex endpoint is unavailable.",
        )
    })?;
    let pages: Vec<_> = targets
        .into_iter()
        .filter(|t| t.target_type == "page" && t.url == "app://-/index.html")
        .collect();
    if pages.len() != 1 {
        return Err(AccountError::new(
            "ACCOUNT_HOST_AMBIGUOUS",
            "A unique official Codex main document is required for account selection.",
        ));
    }
    let url = url::Url::parse(&pages[0].web_socket_debugger_url)
        .map_err(|_| AccountError::protocol("Invalid native host endpoint."))?;
    if url.scheme() != "ws"
        || url.host_str() != Some("127.0.0.1")
        || url.port() != Some(endpoint.port())
    {
        return Err(AccountError::protocol(
            "Native account observation rejected a non-owned endpoint.",
        ));
    }
    let task = async {
        let (mut socket, _) =
            tokio_tungstenite::connect_async(pages[0].web_socket_debugger_url.as_str())
                .await
                .map_err(|_| {
                    AccountError::protocol("Connecting the native account observer failed.")
                })?;
        let expression = module_expression(&include_str!("host_identity.js").replace("__HOST_SHARED__",&profile()["shared"].to_string()).replace("__HOST_DISPATCHER__",&profile()["dispatcherExport"].to_string()));
        socket.send(Message::Text(json!({"id":1,"method":"Runtime.evaluate","params":{"expression":expression,"awaitPromise":true,"returnByValue":true}}).to_string().into())).await.map_err(|_|AccountError::protocol("Native account observation could not be sent."))?;
        while let Some(message) = socket.next().await {
            let message = message
                .map_err(|_| AccountError::protocol("Native account observation disconnected."))?;
            let Message::Text(text) = message else {
                continue;
            };
            if text.len() > 1024 * 1024 {
                return Err(AccountError::protocol(
                    "Native account observation exceeded its bound.",
                ));
            }
            let value: Value = serde_json::from_str(&text)
                .map_err(|_| AccountError::protocol("Invalid account observation envelope."))?;
            if value["id"] != 1 {
                continue;
            }
            if !value["result"]["exceptionDetails"].is_null() {
                return Err(evaluation_failure(&value["result"]["exceptionDetails"]));
            }
            let account = &value["result"]["result"]["value"];
            if let Some(failure)=account.get("failure") {
                let code=match failure["code"].as_str(){Some("ACCOUNT_WORKSPACE_ROUTING")=>"ACCOUNT_WORKSPACE_ROUTING",Some("ACCOUNT_HOST_TIMEOUT")=>"ACCOUNT_HOST_TIMEOUT",Some("ACCOUNT_SIGN_IN")=>"ACCOUNT_SIGN_IN",_=>"ACCOUNT_HOST_IDENTITY"};
                let reason=failure["reason"].as_str().filter(|v|v.len()<=64&&v.bytes().all(|c|c.is_ascii_lowercase()||c==b'-')).unwrap_or("official-read-invalid-result");
                crate::runtime_log::record("accounts","account.host-read","failed",json!({"stage":"official-owner-read","errorCode":code,"reason":reason,"rpcCode":failure["rpcCode"].as_i64(),"attempts":failure["attempts"].as_u64(),"durationMs":failure["elapsedMs"].as_u64(),"steps":failure["steps"],"taskSent":false,"credentialsChanged":false,"accountStateChanged":false}));
                return Err(AccountError::new(code,format!("Official account observation failed. stage=official-owner-read; reason={reason}; rpcCode={}; attempts={}; elapsedMs={}; taskSent=false; credentialsChanged=false; existing account state retained. Retry the read after connectivity or the official workspace recovers.",failure["rpcCode"].as_i64().map(|v|v.to_string()).unwrap_or_else(||"unavailable".into()),failure["attempts"].as_u64().unwrap_or(0),failure["elapsedMs"].as_u64().unwrap_or(0))));
            }
            if account["observation"]["recovered"]==true {
                crate::runtime_log::record("accounts","account.host-read","recovered",json!({"stage":"official-owner-read","attempts":account["observation"]["attempts"],"durationMs":account["observation"]["elapsedMs"],"steps":account["observation"]["steps"],"taskSent":false,"credentialsChanged":false}));
            }
            let email = account["email"]
                .as_str()
                .filter(|e| !e.is_empty() && e.len() < 320)
                .ok_or_else(|| {
                    AccountError::new(
                        "ACCOUNT_SIGN_IN",
                        "Sign in to the official Codex host before using account connections.",
                    )
                })?;
            let workspace = account["workspace"].as_str().unwrap_or("");
            let id = format!(
                "{:x}",
                Sha256::digest(
                    format!("code-codex-owner-v1\0{}\0{workspace}", email.to_lowercase())
                        .as_bytes()
                )
            );
            let _ = socket.close(None).await;
            return Ok(Owner {
                id,
                label: email.to_string(),
                plan: account["plan"].as_str().filter(|s|s.len()<=40).map(str::to_owned),
            });
        }
        Err(AccountError::protocol(
            "The native account observer ended before returning an identity.",
        ))
    };
    tokio::time::timeout(Duration::from_secs(12), task)
        .await
        .map_err(|_| {
            AccountError::new(
                "ACCOUNT_HOST_TIMEOUT",
                "The native host account observation timed out.",
            )
        })?
}

#[cfg(test)]
mod compatibility_tests {
    #[test] fn evaluation_errors_report_safe_stage_without_source_or_raw_exception(){
        let error=super::evaluation_failure(&serde_json::json!({"lineNumber":12,"exception":{"className":"SyntaxError","description":"private source or token must not appear"}}));
        assert!(error.message.contains("exceptionClass=SyntaxError"));assert!(error.message.contains("line=12"));assert!(!error.message.contains("private"));
    }
    #[tokio::test]
    #[ignore="Explicit real official endpoint; read-only qualification and account identity, no route/auth changes or inference"]
    async fn actual_official_qualification_and_identity_use_native_evaluation(){
        let port=std::env::var("CODE_CODEX_HOST_PORT").expect("Explicit verified official debugging port").parse::<u16>().unwrap();
        let endpoint=cdp_client::CdpEndpoint::loopback(port);
        super::verify_profile(endpoint).await.unwrap();
        let owner=super::observe(endpoint).await.unwrap();
        assert!(!owner.id.is_empty());assert!(!owner.label.is_empty());
        println!("Native qualification and official identity read confirmed; no credential, route or inference writes.");
    }
}
