//! Owner-scoped account connections. Does not alter the official GUI's login.
mod credential_worker;
mod operations;
mod model_catalog;
pub(crate) mod host;
pub(crate) use primary::apply_primary_restart;
pub(crate) use primary::promotion_receipt;
mod api;
mod routing;
mod environment;
mod payload;
pub use payload::Decoded;
mod credentials;
mod policy;
mod preparation;
mod preparing;
mod session;
mod retention;
mod primary;
mod primary_transport;
mod shared;
mod usage;
mod queries;
mod worker;
mod backend_diagnostics;
mod worker_health;
mod identity;
mod presentation;
mod stream;
mod stopping;
mod outcome;
mod relay;
mod relay_diagnostics;

pub(crate) async fn check_relay_stream_contract() -> bool { relay::check_stream_contract().await }
pub(crate) fn check_relay_header_contract() -> bool { relay::check_relay_header_contract() }
pub(crate) fn check_credential_contract() -> bool { credentials::credential_contract_ok() }
pub(crate) fn check_relay_payload_contract() -> bool { relay::check_relay_payload_contract() }
pub(crate) fn check_context_checkpoint() -> bool { official_context::checkpoint_contract_ok() }
pub(crate) fn check_context_recovery() -> bool { context_recovery::recovery_contract_ok() }
pub(crate) fn check_companion_context() -> bool { context_handoff::companion_context_contract_ok() }
pub(crate) fn check_context_fingerprints() -> bool { relay_diagnostics::prefix_contract_ok() }
mod context_handoff;
mod context_recovery;
mod official_context;
mod native_route;
pub(crate) mod native_unload_config;
pub(crate) mod startup;
pub(crate) mod startup_backend;
mod draft;
use cdp_client::{BridgeError, CdpEndpoint};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Arc,
};
use tokio::sync::Mutex;
use worker::Worker;

#[derive(Debug, Clone)]
pub struct AccountError {
    pub code: String,
    pub message: String,
}
impl AccountError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }
    pub fn protocol(message: &str) -> Self {
        Self::new("ACCOUNT_PROTOCOL", message)
    }
}
impl From<AccountError> for BridgeError {
    fn from(e: AccountError) -> Self {
        BridgeError::new(e.code, e.message)
    }
}
type Result<T> = std::result::Result<T, AccountError>;
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Connection {
    #[serde(default,skip_serializing_if="Option::is_none")]
    api: Option<api::Settings>,
    id: String,
    label: String,
    email: Option<String>,
    plan: Option<String>,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Registry {
    #[serde(default)]
    shared: HashMap<String, shared::Binding>,
    #[serde(default)]
    active: HashMap<String, String>,
    #[serde(default)]
    schema: u8,
    #[serde(default)]
    connections: Vec<Connection>,
    #[serde(default)]
    selected: HashMap<String, String>,
    #[serde(default)]
    threads: HashMap<String, (String, String, PathBuf)>,
}
struct OwnerState {
    generation: String,
    executors: HashMap<String, Arc<Worker>>,
    login: Option<(String, String)>,
    registry: Registry,
    workers: HashMap<String, Arc<Worker>>,
    threads: HashMap<String, (String, String, PathBuf)>,
    active: HashMap<String, String>,
    cursors: HashMap<String, u64>,
    _lease: std::fs::File,
    lease_generation:Option<String>,
}
pub struct AccountService {
    relays: relay::Routes,
    drafts: draft::Drafts,
    native_route_lock:Mutex<()>,
    retired_owners:std::sync::Mutex<HashMap<String,Option<String>>>,
    preparations: std::sync::Mutex<HashMap<String, preparation::Preparation>>,
    controls:operations::Controls,
    worker_starts:credential_worker::Starts,
    payloads: payload::Payloads,
    endpoint: std::sync::RwLock<Option<CdpEndpoint>>,
    qualified: tokio::sync::OnceCell<()>,
    state: Mutex<HashMap<String, OwnerState>>,
}
impl Default for AccountService {
    fn default() -> Self {
        Self {
            relays:relay::Routes::default(),drafts:Default::default(),native_route_lock:Mutex::new(()),
            retired_owners:std::sync::Mutex::new(Default::default()),
            preparations: std::sync::Mutex::new(HashMap::new()),controls:Default::default(),worker_starts:Default::default(),
            payloads: payload::Payloads::default(),
            endpoint: std::sync::RwLock::new(None),
            qualified: tokio::sync::OnceCell::new(),
            state: Mutex::new(HashMap::new()),
        }
    }
}
impl AccountService {
    pub(crate) async fn has_lease(&self) -> bool {
        !self.state.lock().await.is_empty()
    }

    pub async fn decode_payload(
        &self,
        params: Value,
        epoch: u64,
        current: impl Fn() -> bool,
    ) -> Result<Decoded> {
        if !params["action"]
            .as_str()
            .is_some_and(|s| s.starts_with("payload."))
        {
            return Ok(Decoded::Request(params));
        }
        let endpoint = self
            .endpoint
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .ok_or_else(|| {
                AccountError::new("ACCOUNT_HOST", "No verified account host is connected.")
            })?;
        self.qualified
.get_or_try_init(|| host::verify_profile(endpoint))
            .await?;
        let owner = host::observe(endpoint).await?;
        if !current() {
            return Err(AccountError::new(
                "ACCOUNT_STALE_SESSION",
                "The account payload belongs to an inactive document.",
            ));
        }
        self.payloads.accept(&owner.id, epoch, &params)
    }
    pub(crate) fn native_endpoint(&self)->Option<CdpEndpoint>{*self.endpoint.read().unwrap_or_else(std::sync::PoisonError::into_inner)}
    pub fn connect(&self, endpoint: CdpEndpoint) {
        *self
            .endpoint
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(endpoint);
    }
    pub async fn request(
        &self,
        params: Value,
        workspace: Option<PathBuf>,
        login_notification: Option<worker::LoginNotification>,
        current: impl Fn() -> bool,
    ) -> Result<Value> {
        let endpoint = self
            .endpoint
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .ok_or_else(|| {
                AccountError::new(
                    "ACCOUNT_HOST",
                    "Account selection requires a launch-owned Codex session.",
                )
            })?;
        let action = text(&params, "action")?.to_string();
        validate_fields(&params, &action)?;
        // Verify before loading owner data or touching an isolated credential entry.
        self.qualified
.get_or_try_init(|| host::verify_profile(endpoint))
            .await?;
        // These are snapshots owned by an existing local lease, not admission
        // evidence. Reading progress must not perform another account/read.
        if matches!(action.as_str(), "native.status" | "shared.status" | "primary.progress") {
            let owner = text(&params, "owner")?;
            let all = self.state.lock().await;
            if all.contains_key(owner) {
                let root = owner_root(owner)?;
                if !current() || root.join("ended-session.json").exists() {
                    return Err(AccountError::new("ACCOUNT_STALE_SESSION", "The owning account session ended before its local status could be read."));
                }
                if action == "primary.progress" {
                    drop(all);
                    return primary::local_progress(&root, owner);
                }
                let thread = identifier(&params, "conversationId")?;
                return Ok(if action == "native.status" {
                    self.relays.get(owner, thread).map(|r|r.status()).unwrap_or(json!({"connectionId":"host","routed":false,"ready":true,"activeRequests":0}))
                } else {
                    self.preparations.lock().unwrap_or_else(std::sync::PoisonError::into_inner).get(&format!("{owner}:{thread}")).map(|p|p.snapshot()).unwrap_or(json!({"status":"none"}))
                });
            }
            if action == "primary.progress" {
                return Err(AccountError::new("ACCOUNT_STALE_SESSION", "The local account session is unavailable."));
            }
        }
        if matches!(action.as_str(), "native.prepare" | "native.ensure" | "shared.prepare" | "draft.prepare")
            && primary::promotion_in_progress()
        {
            return Err(AccountError::new("ACCOUNT_PRIMARY_PENDING", "The primary account is being switched. Wait for the current operation to finish."));
        }
        let observe_started=std::time::Instant::now();
        let owner=match host::observe(endpoint).await {
            Ok(owner)=>owner,
            Err(error)=>{
                crate::runtime_log::record("accounts","account.observation","failed",json!({"action":action,"stage":"official-owner","durationMs":observe_started.elapsed().as_millis(),"errorCode":error.code,"taskSent":false}));
                return Err(error);
            }
        };
        if observe_started.elapsed().as_millis()>=1000 {
            crate::runtime_log::record("accounts","account.observation","confirmed",json!({"action":action,"stage":"official-owner","durationMs":observe_started.elapsed().as_millis()}));
        }
        if action != "info" && params["owner"].as_str() != Some(owner.id.as_str()) {
            return Err(AccountError::new(
                "ACCOUNT_OWNER_CHANGED",
                "The native host account changed. Refresh the connection list before continuing.",
            ));
        }
        if action == "verify" && params["connectionId"] == "host" {
            if !current() {
                return Err(AccountError::new("ACCOUNT_QUERY_STALE", "The primary sign-in check belongs to an inactive document."));
            }
            return Ok(json!({"signedIn":true}));
        }
        if matches!(action.as_str(),"primary.start"|"primary.promote"|"primary.cancel"|"primary.status") {return primary::request(self,endpoint,&owner,&params,&current).await;}
        let client_id=params.get("preparationId").map(|v|v.as_str().filter(|s|s.len()==32&&s.bytes().all(|c|c.is_ascii_hexdigit())).ok_or_else(||AccountError::protocol("Invalid account preparation identity."))).transpose()?;
        if matches!(action.as_str(),"native.cancel"|"draft.cancel") {if let Some(id)=client_id{let pending=self.controls.cancel(&owner.id,id)?;draft::cancel_preparation(self,&owner.id,id);return Ok(json!({"cancelRequested":pending,"turnInterrupted":false}));}}
        let progress_key = if matches!(action.as_str(),"shared.prepare"|"shared.status"|"native.prepare"|"native.ensure"|"native.detach"|"native.cancel") {Some(format!("{}:{}",owner.id,identifier(&params,"conversationId")?))}else{None};
        if action=="native.cancel" {
            let pending=self.preparations.lock().unwrap_or_else(std::sync::PoisonError::into_inner).get(progress_key.as_ref().unwrap()).cloned();
            let requested=pending.as_ref().is_some_and(|p|p.snapshot()["status"]=="preparing");
            if requested {pending.unwrap().cancel();}
            crate::runtime_log::record("accounts","account.prepare-cancel","requested",json!({"preparationFound":requested,"turnInterrupted":false,"taskSent":false}));
            return Ok(json!({"cancelRequested":requested,"turnInterrupted":false}));
        }
        if action=="shared.status" {
            return Ok(self.preparations.lock().unwrap_or_else(std::sync::PoisonError::into_inner).get(progress_key.as_ref().unwrap()).map(|p|p.snapshot()).unwrap_or(json!({"status":"none"})));
        }
        let progress=if matches!(action.as_str(),"shared.prepare"|"native.prepare"|"native.ensure"|"native.detach"|"draft.prepare") {
            let p=preparation::Preparation::start();
            let key=progress_key.unwrap_or_else(||format!("{}:draft:{}",owner.id,client_id.map(str::to_owned).unwrap_or_else(nonce)));
            let mut entries=self.preparations.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            if entries.len()>=32 {entries.retain(|_,p|p.snapshot()["status"]=="preparing");}
            if entries.len()>=32 {return Err(AccountError::new("ACCOUNT_BUSY","Too many preparations are pending."));}
            if entries.get(&key).is_some_and(|p|p.snapshot()["status"]=="preparing") {return Err(AccountError::new("ACCOUNT_SELECTION_PENDING","This conversation already has a pending preparation."));}
            if let Some(id)=client_id{self.controls.admit(&owner.id,id,&p)?;}
            entries.insert(key,p.clone());Some(p)
        }else{None};
        let _progress_guard=progress.clone().map(preparation::Guard);
        let root = owner_root(&owner.id)?;
        primary::guard(&root,&owner,&action)?;
        if action=="session.end"{primary::request(self,endpoint,&owner,&json!({"action":"primary.cancel"}),&current).await?;}
        if action.starts_with("draft.") {return draft::request(self,endpoint,&owner,&params,progress.as_ref(),current).await;}
        if action.starts_with("native.") {if root.join("ended-session.json").exists(){self.relays.close_owner(&owner.id);return Err(AccountError::new("ACCOUNT_OWNER_CHANGED","The official login session ended. No account route was used."));}return native_route::request(self,endpoint,&owner,&params,workspace.as_deref(),progress.as_ref(),current).await;}
        if action=="session.end" || root.join("ended-session.json").exists() {
            let pending:Vec<_>=self.preparations.lock().unwrap_or_else(std::sync::PoisonError::into_inner).iter().filter(|(key,p)|key.starts_with(&format!("{}:",owner.id)) && (p.snapshot()["status"]=="preparing" || p.snapshot()["cleanupConfirmed"]==false)).map(|(_,p)|p.clone()).collect();
            for p in &pending {p.cancel();}
            // End credentials only after cancelled preparation has closed its resources.
            tokio::time::timeout(std::time::Duration::from_secs(15),async {
                while pending.iter().any(|p|p.snapshot()["status"]=="preparing" || p.snapshot()["cleanupConfirmed"]==false) {tokio::time::sleep(std::time::Duration::from_millis(25)).await;}
            }).await.map_err(|_|AccountError::new("ACCOUNT_LOGOUT_PENDING","Cancelled account preparations have not confirmed cleanup. stage=logout-prepare-cleanup; timeoutMs=15000; logout was not forwarded."))?;
        }
        let _api_edit_guard=if matches!(action.as_str(),"api.add"|"api.update"|"remove") {Some(tokio::time::timeout(std::time::Duration::from_secs(15),self.native_route_lock.lock()).await.map_err(|_|AccountError::new("ACCOUNT_REQUEST_BUSY","A connection transition is already pending. No connection edit was committed."))?)}else{None};
        let queue_started=std::time::Instant::now();
        let observing=matches!(action.as_str(),"shared.events"|"shared.reconcile"|"info"|"verify"|"shared.stop");
        let mut all = if progress.is_some() || observing {
            match tokio::time::timeout(std::time::Duration::from_secs(15),self.state.lock()).await {
                Ok(state)=>state,
                Err(_)=>{
                    let elapsed=queue_started.elapsed().as_millis();
                    crate::runtime_log::record("accounts","account.registry","blocked",json!({"action":action,"stage":"registry-lock","queueWaitMs":elapsed,"timeoutMs":15000,"taskSent":false,"taskReplayed":false}));
                    let e=AccountError::new(if progress.is_some(){"ACCOUNT_PREPARE_BUSY"}else{"ACCOUNT_REQUEST_BUSY"},format!("Account observation could not acquire the registry. action={action}; stage=registry-lock; queueWaitMs={elapsed}; timeoutMs=15000. Retry the read after pending work completes; no task was sent."));
                    if let Some(p)=&progress {let e=p.failure(e);p.finish(Some(&e));return Err(e);}
                    return Err(e);
                }
            }
        }else{self.state.lock().await};
        if queue_started.elapsed().as_millis()>=250 {
            crate::runtime_log::record("accounts","account.registry","acquired",json!({"action":action,"stage":"registry-lock","queueWaitMs":queue_started.elapsed().as_millis()}));
        }
        if !current() {
            return Err(AccountError::new(
                "ACCOUNT_STALE_SESSION",
                "The owning renderer session changed before this action could be committed.",
            ));
        }
        let retired: Vec<_> = all
            .iter()
            .filter(|(id, state)| *id != &owner.id && state.active.is_empty())
            .map(|(id, _)| id.clone())
            .collect();
        for id in retired {
            if let Some(state) = all.remove(&id) {
                self.relays.close_owner(&id);
                for worker in state.workers.values().chain(state.executors.values()) {
                    worker.stop().await;
                }
            }
        }
        if !all.contains_key(&owner.id) {
            let retired=self.retired_owners.lock().unwrap_or_else(std::sync::PoisonError::into_inner).get(&owner.id).cloned();
            let document_generation=host::lease_generation(endpoint).await?;
            if retired.is_some_and(|generation| !lease_generation_changed(generation.as_deref(),document_generation.as_deref())) {
                crate::runtime_log::record("accounts","account.lease","retired",json!({"stage":"post-release-observation","runtimePid":std::process::id(),"runtimeVersion":env!("CARGO_PKG_VERSION"),"action":action,"taskSent":false}));
                return Err(AccountError::new("ACCOUNT_RUNTIME_RETIRED","This native account service released its lease and no longer owns the document. stage=post-release-observation; no account was reconnected and no task was sent."));
            }
            let lease = lease(&root)?;
            let mut registry = load(&root)?;
            retention::attach(&root,&mut registry,&owner.label)?;
            let threads = registry.threads.clone();
            let active = registry.active.clone();
            all.insert(
                owner.id.clone(),
                OwnerState {
                    generation: nonce(),
                    executors: HashMap::new(),
                    login: None,
                    registry,
                    workers: HashMap::new(),
                    threads,
                    active,
                    cursors: HashMap::new(),
                    _lease: lease,
                    lease_generation:document_generation,
                },
            );
        }
        let state = all
            .get_mut(&owner.id)
            .ok_or_else(|| AccountError::protocol("Owner state unavailable."))?;
        if root.join("ended-session.json").exists() {
            session::complete_pending(state, &root).await?;
            retention::attach(&root,&mut state.registry,&owner.label)?;
        }
        preparing::admit(self, &owner.id, &params)?;
        if action=="shared.prepare" {
            let transaction=preparing::Transaction::capture(state,&params)?;
            drop(all);
            return preparing::run(self,transaction,&root,endpoint,&owner,&params,workspace.as_deref(),progress.as_ref().ok_or_else(||AccountError::protocol("Preparation diagnostics unavailable."))?,current).await;
        }
        if matches!(action.as_str(), "api.models" | "api.model" | "api.catalog") {
            drop(all);
            return model_catalog::request(self, endpoint, &owner, &params, current).await;
        }
        if action=="api.editor" {
            let id=identifier(&params,"connectionId")?;
            if !state.registry.connections.iter().any(|c|c.id==id&&c.api.is_some()){return Err(AccountError::protocol("The API connection is unavailable."));}
            let key=api::read(&retention::home(&root,id)?)?;
            if !current(){return Err(AccountError::new("ACCOUNT_STALE_SESSION","The API editor belongs to an inactive document."));}
            return Ok(json!({"apiKey":key}));
        }
        if action=="connections.reorder" {return presentation::reorder(&root,&state.registry.connections,&params["connectionIds"]);}
        if action=="info" || action=="verify" {
            let snapshot=queries::Snapshot::capture(state,&params)?;
            drop(all);
            return queries::read(self,snapshot,&root,endpoint,&owner,&params,current).await;
        }
        if matches!(action.as_str(),"api.add"|"api.update") {
            let label=text(&params,"label")?.trim();
            if label.is_empty()||label.len()>100||label.chars().any(char::is_control){return Err(AccountError::protocol("Enter a connection name between one and one hundred characters."));}
            let settings=api::Settings::parse(text(&params,"baseUrl")?,text(&params,"model")?)?.with_models(params.get("models"))?;
            let updating=action=="api.update";
            let id=if updating{text(&params,"connectionId")?.to_owned()}else{nonce()};
            let existing=state.registry.connections.iter().position(|c|c.id==id);
            if updating&&!existing.is_some_and(|i|state.registry.connections[i].api.is_some()){return Err(AccountError::protocol("The API connection is unavailable."));}
            if !updating&&state.registry.connections.len()>=16{return Err(AccountError::new("ACCOUNT_LIMIT","At most sixteen connections are supported."));}
            if self.relays.owned(&owner.id).iter().any(|r|r.connection()==id){return Err(AccountError::new("ACCOUNT_API_IN_USE","Select another connection in every conversation using this API before editing it. No settings were changed."));}
            let home=retention::home(&root,&id)?;directory(&home)?;
            let key=params["apiKey"].as_str().unwrap_or("");
            if key.is_empty()&&!updating{return Err(AccountError::new("ACCOUNT_API_KEY","Enter an API key. No connection was added."));}
            // Build and validate before writing credentials or public metadata.
            if !key.is_empty(){api::validate_key(key)?;}else{api::read(&home)?;}
            let mut registry=state.registry.clone();
            let connection=Connection{id:id.clone(),label:label.into(),email:None,plan:None,api:Some(settings)};
            if let Some(i)=existing{registry.connections[i]=connection;}else{registry.connections.push(connection);}
            if !current(){return Err(AccountError::new("ACCOUNT_STALE_SESSION","The API edit belongs to an inactive document. No connection was saved."));}
            let old_key=if updating&&!key.is_empty(){api::read(&home).ok()}else{None};
            if !key.is_empty(){api::store(&home,key)?;}
            if let Err(error)=retention::save_connection(&root,&state.registry,&registry,&id){
                let restored=if let Some(old_key)=old_key{api::store(&home,&old_key)}else if !updating||!key.is_empty(){credentials::delete(&home)}else{Ok(())};
                if restored.is_err(){return Err(AccountError::new("ACCOUNT_API_STORAGE_PENDING","The API metadata write and credential restoration failed. Re-enter this connection before use. No inference was sent."));}return Err(error);
            }
            state.registry=registry;return Ok(json!({"id":id,"saved":true}));
        }
        match action.as_str() {
            "session.policy" => {
                let value=params["followLogout"].as_bool().ok_or_else(||AccountError::protocol("followLogout must be a boolean."))?;
                retention::set_follow(&root,value)?;Ok(json!({"followLogout":value}))
            }
            "session.end" => {
                drop(all);
                let _native_guard=native_route::restore(self,endpoint,&owner).await?;
                let mut all=self.state.lock().await;
                let state=all.get_mut(&owner.id).ok_or_else(||AccountError::protocol("Account state changed before logout cleanup."))?;
                self.relays.close_owner(&owner.id);
                session::end_with_policy(state, &root).await?;
                all.remove(&owner.id);
                Ok(json!({"ended":true}))
            }
            action if action.starts_with("shared.") => {
                shared::request(
                    state,
                    &root,
                    endpoint,
                    &owner,
                    &params,
                    workspace.as_deref(),
                    progress.as_ref(),
                )
                .await
            }
            "prewarm" => {
                let id = text(&params, "connectionId")?.to_string();
                let auth = if id == "host" {
                    drop(all);
                    credentials::read_primary(&credentials::official_home()?, &owner.label).await?
                } else {
                    let expected = state.registry.connections.iter().find(|c| c.id == id && c.api.is_none())
                        .and_then(|c| c.email.clone()).ok_or_else(|| AccountError::new("ACCOUNT_AUTH_REQUIRED", "Authorize this connection before prewarming."))?;
                    if presentation::reauthorization_required(&root, &id)? {
                        return Err(AccountError::new("ACCOUNT_AUTH_REQUIRED", "Sign in again before prewarming."));
                    }
                    drop(all);
                    let broker = credential_worker::acquire(self, &root, &owner.id, &id, &current).await?;
                    credentials::managed(&broker, &expected).await?
                };
                let home = tempfile::tempdir().map_err(|_| AccountError::protocol("Temporary profile unavailable."))?;
                let worker = Worker::spawn(home.path()).await?;
                let result = async {
                    worker.request("account/login/start", auth).await?;
                    if !current() || host::observe(endpoint).await?.id != owner.id {
                        return Err(AccountError::new("ACCOUNT_QUERY_STALE", "Account changed before prewarming."));
                    }
                    prewarm_worker(&worker).await
                }.await;
                worker.stop_checked().await?;
                result
            }
            "usage" | "reset.consume" => {
                let id = text(&params, "connectionId")?.to_string();
                let expected = state
                    .registry
                    .connections
                    .iter()
                    .find(|c| c.id == id)
                    .and_then(|c| c.email.clone())
                    .ok_or_else(|| {
                        AccountError::new(
                            "ACCOUNT_AUTH_REQUIRED",
                            "Authorize this connection before reading its quota.",
                        )
                    })?;
                // A revoked connection waits for explicit verification or completed sign-in.
                if presentation::reauthorization_required(&root,&id)? {
                    return Err(AccountError::new("ACCOUNT_AUTH_REQUIRED","Sign in again to check this connection."));
                }
                // Startup and reads share the connection-local lane, never the registry lock.
                drop(all);
                let observe=async {
                let worker=credential_worker::acquire(self,&root,&owner.id,&id,&current).await?;
                // Verify the native backend's current credential without forcing
                // network workspace discovery for an already fresh identity.
                let observed=credentials::observe_managed(&worker,&expected,None,false).await;
                if !current()||host::observe(endpoint).await?.id!=owner.id{return Err(AccountError::new("ACCOUNT_QUERY_STALE","The account owner changed during the quota identity check."))}
                {
                    let all=tokio::time::timeout(std::time::Duration::from_secs(15),self.state.lock()).await.map_err(|_|AccountError::new("ACCOUNT_REQUEST_BUSY","The identity observation could not acquire its account state."))?;
                    let valid=all.get(&owner.id).is_some_and(|s|s.registry.connections.iter().any(|c|c.id==id&&c.email.as_deref()==Some(&expected)));
                    if !current()||!valid{return Err(AccountError::new("ACCOUNT_QUERY_STALE","The quota connection changed before its identity observation."))}
                    presentation::observe(&root,&id,&observed,Some(&expected),&all.get(&owner.id).ok_or_else(||AccountError::protocol("Account state unavailable."))?.registry.connections)?;
                }
                let account=observed?;
                identity::check(&account,Some(&expected))?;
                let quota = worker.request("account/rateLimits/read", json!({})).await;
                if quota.as_ref().is_err_and(|e| e.code=="ACCOUNT_AUTH_REQUIRED") {
                    let all=self.state.lock().await;
                    let state=all.get(&owner.id).filter(|s| current()
                        && s.workers.get(&id).is_some_and(|w|Arc::ptr_eq(w,&worker))
                        && !s.login.as_ref().is_some_and(|v|v.0==id)
                        && s.registry.connections.iter().any(|c|c.id==id && c.email.as_ref()==Some(&expected)))
                        .ok_or_else(||AccountError::new("ACCOUNT_QUERY_STALE","The quota connection changed during the read."))?;
                    presentation::observe(&root,&id,&quota,Some(&expected),&state.registry.connections)?;
                }
                let raw = quota?;
                let consumed = if action=="reset.consume" {
                    let card=text(&params,"cardId")?;let key=text(&params,"idempotencyKey")?;
                    if card.len()>256||(key.len()!=36||key.chars().enumerate().any(|(i,c)|if matches!(i,8|13|18|23){c!='-'}else{!c.is_ascii_hexdigit()})){return Err(AccountError::protocol("Invalid reset redemption identity."));}
                    usage::require_reset(&raw,card,std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs() as i64)?;
                    if !current()||host::observe(endpoint).await?.id!=owner.id{return Err(AccountError::new("ACCOUNT_STALE_SESSION","The owner changed before reset confirmation. No redemption was sent."));}
                    {
                        let registry=self.state.lock().await;
                        let valid=registry.get(&owner.id).is_some_and(|state|state.workers.get(&id).is_some_and(|w|Arc::ptr_eq(w,&worker))&&state.registry.connections.iter().any(|c|c.id==id&&c.email.as_deref().is_some_and(|email|email.eq_ignore_ascii_case(&expected))));
                        if !valid{return Err(AccountError::new("ACCOUNT_RESET_STALE","The reset account connection changed. No redemption was sent."));}
                    }
                    Some(worker.request("account/rateLimitResetCredit/consume",json!({"creditId":card,"idempotencyKey":key})).await?)
                }else{None};
                if !current() || host::observe(endpoint).await?.id != owner.id {
                    return Err(AccountError::new(
                        "ACCOUNT_STALE_SESSION",
                        "The host owner changed while quota was being read.",
                    ));
                }
                if let Some(value)=consumed {
                    let outcome=value["outcome"].as_str().filter(|s|matches!(*s,"reset"|"alreadyRedeemed"|"nothingToReset"|"noCredit")).ok_or_else(||AccountError::new("ACCOUNT_RESET_OUTCOME_UNKNOWN","The reset outcome could not be verified. Do not submit a new redemption key."))?;
                    crate::runtime_log::record("accounts","account.reset.receipt","confirmed",json!({
                        "connectionFingerprint":relay_diagnostics::fingerprint(&id),
                        "backendInstance":worker.credential_refresh_ticket().0,"outcome":outcome,
                        "historyMutation":false}));
                    Ok(json!({"outcome":outcome}))
                }else{Ok(usage::project(&raw))}
                };
                // A redemption is a write with an unknown-outcome fence; never cancel it
                // using the read-only observation deadline after it may have been sent.
                if action=="usage"{tokio::time::timeout(std::time::Duration::from_secs(50),observe).await.map_err(|_|AccountError::new("ACCOUNT_USAGE_TIMEOUT","The account quota observation exceeded its total deadline. Login expiration was not inferred; no task or redemption was sent."))?}else{observe.await}
            }
            "release" => {
                // Retire only idle per-thread routes, restoring the native default.
                drop(all);
                let _native_guard=native_route::restore(self,endpoint,&owner).await?;
                let mut all=self.state.lock().await;
                let state=all.get_mut(&owner.id).ok_or_else(||AccountError::protocol("Owner state unavailable after native route restoration."))?;
                if !state.active.is_empty() {
                    return Err(AccountError::new(
                        "ACCOUNT_TURN_ACTIVE",
                        "Connected-account turns must finish or be reconciled before releasing this runtime.",
                    ));
                }
                let workers: Vec<_> = state
                    .workers
                    .values()
                    .chain(state.executors.values())
                    .cloned()
                    .collect();
                for worker in workers {
                    worker.stop().await;
                }
                let released_generation=state.lease_generation.clone();
                all.remove(&owner.id);
                self.retired_owners.lock().unwrap_or_else(std::sync::PoisonError::into_inner).insert(owner.id.clone(),released_generation);
                crate::runtime_log::record("accounts","account.lease","released",json!({"stage":"idle-release","runtimePid":std::process::id(),"runtimeVersion":env!("CARGO_PKG_VERSION"),"activeTasks":0,"postReleaseFence":true,"taskSent":false}));
                Ok(json!({"released":true}))
            }
            "add" => {
                if state.registry.connections.len() >= 16 {
                    return Err(AccountError::new(
                        "ACCOUNT_LIMIT",
                        "At most sixteen account connections are supported.",
                    ));
                }
                let label = text(&params, "label")?.trim();
                if label.is_empty() || label.len() > 100 || label.chars().any(char::is_control) {
                    return Err(AccountError::protocol(
                        "Enter a connection label between one and one hundred characters.",
                    ));
                }
                let id = nonce();
                let home = root.join(&id);
                directory(&home)?;
                let connection = Connection {
                    id: id.clone(),
                    label: label.into(),
                    email: None,
                    plan: None,
                    api: None,
                };
                state.registry.connections.push(connection);
                save(&root, &state.registry)?;
                Ok(json!({"id":id}))
            }
            "select" => {
                let conversation = identifier(&params, "conversationId")?;
                if state.active.contains_key(conversation) {
                    return Err(AccountError::new(
                        "ACCOUNT_TURN_ACTIVE",
                        "Wait for the current turn to finish, or stop it and wait for confirmation before selecting another account.",
                    ));
                }
                let id = text(&params, "connectionId")?;
                if id != "host" && !state.registry.connections.iter().any(|c| c.id == id) {
                    return Err(AccountError::new(
                        "ACCOUNT_CONNECTION",
                        "This account connection does not belong to the current host owner.",
                    ));
                }
                if state.registry.selected.len() >= 4096
                    && !state.registry.selected.contains_key(conversation)
                {
                    return Err(AccountError::new(
                        "ACCOUNT_LIMIT",
                        "The saved conversation selection limit was reached.",
                    ));
                }
                state
                    .registry
                    .selected
                    .insert(conversation.into(), id.into());
                save(&root, &state.registry)?;
                Ok(json!({"selected":id}))
            }
            "login" | "login.cancel" | "remove" | "reconcile" => {
                let id = text(&params, "connectionId")?.to_string();
                let index = state
                    .registry
                    .connections
                    .iter()
                    .position(|c| c.id == id)
                    .ok_or_else(|| {
                        AccountError::new(
                            "ACCOUNT_CONNECTION",
                            "This account connection is unavailable for the current owner.",
                        )
                    })?;
                if state.registry.connections[index].api.is_some() {
                    if action!="remove" {return Err(AccountError::new("ACCOUNT_API_ACTION","Official account authorization and quota operations do not apply to an API connection."));}
                    if self.relays.owned(&owner.id).iter().any(|r|r.connection()==id)||state.active.values().any(|v|v==&id){return Err(AccountError::new("ACCOUNT_API_IN_USE","Select another connection in every conversation using this API before removing it."));}
                    credentials::delete(&retention::home(&root,&id)?)?;retention::forget(&root,&id)?;
                    state.registry.connections.remove(index);state.registry.selected.retain(|_,v|v!=&id);save(&root,&state.registry)?;
                    return Ok(json!({"disconnected":true}));
                }
                if action == "remove" {
                    if state.active.values().any(|v| v == &id) {
                        return Err(AccountError::new(
                            "ACCOUNT_TURN_ACTIVE",
                            "Stop active tasks before disconnecting this account.",
                        ));
                    }
                    let bound: Vec<_> = state
                        .registry
                        .shared
                        .iter()
                        .filter(|(_, b)| b.connection == id)
                        .map(|(logical, _)| logical.clone())
                        .collect();
                    for logical in bound {
                        if let Some(worker) = state.executors.get(&logical) {
                            worker.stop_checked().await?;
                        }
                        state.executors.remove(&logical);
                        if let Some(binding) = state.registry.shared.get_mut(&logical) {
                            binding.connection = "host".into();
                        }
                    }
                    let worker = get_worker(state, &root, &id).await?;
                    worker.request("account/logout", json!({})).await?;
                    worker.stop().await;
                    credentials::delete(&retention::home(&root,&id)?)?;
                    retention::forget(&root,&id)?;
                    if state.login.as_ref().is_some_and(|v| v.0 == id) {
                        state.login = None;
                    }
                    state.workers.remove(&id);
                    state.registry.connections.remove(index);
                    state.registry.selected.retain(|_, v| v != &id);
                    state.threads.retain(|_, v| v.0 != id);
                    state.registry.threads = state.threads.clone();
                    save(&root, &state.registry)?;
                    // Retain non-secret local thread history for explicit retention/uninstall policy.
                    return Ok(json!({"disconnected":true}));
                }
                if action == "reconcile" {
                    if state.workers.get(&id).is_some_and(|w| w.is_dead()) {
                        state.workers.remove(&id);
                    }
                    let worker = get_worker(state, &root, &id).await?;
                    let threads: Vec<_> = state
                        .threads
                        .iter()
                        .filter(|(_, v)| v.0 == id && state.active.contains_key(&v.1))
                        .map(|(t, v)| (t.clone(), v.1.clone()))
                        .collect();
                    let mut recovered = Vec::new();
                    for (thread, logical) in threads {
                        let read = worker
                            .request(
                                "thread/read",
                                json!({"threadId":thread,"includeTurns":true}),
                            )
                            .await?;
                        let turns = read["thread"]["turns"].as_array().ok_or_else(|| {
                            AccountError::protocol("Reconciliation did not return thread turns.")
                        })?;
                        if turns.iter().any(|t| t["status"] == "inProgress") {
                            return Err(AccountError::new(
                                "ACCOUNT_TURN_ACTIVE",
                                "This backend still reports an active turn. Stop it before switching.",
                            ));
                        }
                        state.active.remove(&logical);
                        recovered.push(logical);
                    }
                    state.registry.active = state.active.clone();
                    save(&root, &state.registry)?;
                    return Ok(json!({"reconciled":recovered}));
                }
                let worker = get_worker(state, &root, &id).await?;
                if !current() {
                    return Err(AccountError::new(
                        "ACCOUNT_STALE_SESSION",
                        "The owning renderer session changed while the account backend was starting.",
                    ));
                }
                match action.as_str() {
                    "login" => {
                        if state.active.values().any(|v| v == &id) {
                            return Err(AccountError::new(
                                "ACCOUNT_TURN_ACTIVE",
                                "Finish or stop this connection's tasks before authorizing it again.",
                            ));
                        }
                        if let Some((pending, pending_id)) = state.login.clone() {
                            if pending != id {
                                return Err(AccountError::new(
                                    "ACCOUNT_LOGIN_BUSY",
                                    "Finish or cancel the other connection's official authorization first.",
                                ));
                            }
                            worker
                                .request("account/login/cancel", json!({"loginId":pending_id}))
                                .await?;
                            state.login = None;
                        }
                        let login=worker.request("account/login/start",json!({"type":"chatgpt","appBrand":"codex","useHostedLoginSuccessPage":false})).await?;
                        let url = login["authUrl"].as_str().ok_or_else(|| {
                            AccountError::protocol(
                                "The backend did not return an official authorization page.",
                            )
                        })?;
                        let login_id = login["loginId"]
                            .as_str()
                            .ok_or_else(|| {
                                AccountError::protocol(
                                    "The backend did not return an authorization ID.",
                                )
                            })?
                            .to_string();
                        state.login = Some((id.clone(), login_id.clone()));
                        worker.watch_login(login_id.clone(), login_notification);
                        if let Err(error) = open_authorization(url) {
                            let _ = worker
                                .request("account/login/cancel", json!({"loginId":login_id}))
                                .await;
                            state.login = None;
                            return Err(error);
                        }
                        Ok(json!({"loginId":login["loginId"],"pending":true}))
                    }
        "login.cancel" => {
                        let (pending, login_id) = state.login.clone().ok_or_else(|| {
                            AccountError::new(
                                "ACCOUNT_LOGIN_IDLE",
                                "No official authorization is pending.",
                            )
                        })?;
                        if pending != id {
                            return Err(AccountError::new(
                                "ACCOUNT_LOGIN_BUSY",
                                "This connection does not own the pending authorization.",
                            ));
                        }
                        let result = worker
                            .request("account/login/cancel", json!({"loginId":login_id}))
                            .await;
                        state.login = None;
                        result
                    }
                    _ => Err(AccountError::protocol("Unsupported account action.")),
                }
            }
            _ => Err(AccountError::protocol("Unsupported account action.")),
        }
    }
}
async fn get_worker(state: &mut OwnerState, root: &Path, id: &str) -> Result<Arc<Worker>> {
    if state.registry.connections.iter().any(|c|c.id==id&&c.api.is_some()){return Err(AccountError::new("ACCOUNT_API_ACTION","An API connection cannot use an official account worker."));}
    if let Some(worker) = state.workers.get(id).cloned() {
        let worker=worker.effective()?.unwrap_or(worker);
        if !worker.is_dead() {
            state.workers.insert(id.into(),worker.clone());
            return Ok(worker);
        }
        if state.active.values().any(|v| v == id) {
            return Err(AccountError::new(
                "ACCOUNT_OUTCOME_UNKNOWN",
                "This account disconnected with an unfinished task. Reconcile it before restarting.",
            ));
        }
    }
    let home = retention::home(root,id)?;
    directory(&home)?;
    let authorization_lease=retention::home_lease(root,&home)?;
    let worker = Worker::spawn(&home).await?;
    worker.retain_home_lease(authorization_lease);
    state.workers.insert(id.into(), worker.clone());
    Ok(worker)
}
fn owner_root(owner: &str) -> Result<PathBuf> {
    let root = workspace_service::application_paths::data_root()
        .map_err(|_| AccountError::new("ACCOUNT_STORAGE", "Resolving account storage failed."))?
        .join("accounts")
        .join(owner);
    directory(&root)?;
    Ok(root)
}
fn directory(path: &Path) -> Result<()> {
    workspace_service::application_paths::validate_directory_path(path)
        .and_then(|_| std::fs::create_dir_all(path))
        .map_err(|_| {
            AccountError::new(
                "ACCOUNT_STORAGE",
                "The account storage directory is unavailable or redirected.",
            )
        })
}
fn load(root: &Path) -> Result<Registry> {
    let path = root.join("connections.json");
    if !path.exists() {
        return Ok(Registry {
            schema: 1,
            ..Default::default()
        });
    }
    let value = crate::renderer_storage::read_json(&path, 1024 * 1024).map_err(|_| {
        AccountError::new(
            "ACCOUNT_STORAGE",
            "The saved account registry could not be read.",
        )
    })?;
    let registry: Registry = serde_json::from_value(value).map_err(|_| {
        AccountError::new(
            "ACCOUNT_STORAGE",
            "The saved account registry has an invalid schema.",
        )
    })?;
    if registry.schema != 1
        || registry.connections.len() > 16
        || registry.selected.len() > 4096
        || registry.threads.len() > 8192
        || registry
            .selected
            .keys()
            .chain(registry.active.keys())
            .any(|id| identifier(&json!({"id":id}), "id").is_err())
        || registry.connections.iter().any(|c| !valid_id(&c.id)||c.api.as_ref().is_some_and(|a|!a.valid()))
    {
        return Err(AccountError::new(
            "ACCOUNT_STORAGE",
            "The saved account registry failed validation.",
        ));
    }
    Ok(registry)
}
fn save(root: &Path, registry: &Registry) -> Result<()> {
    crate::renderer_storage::atomic(&root.join("connections.json"), &json!(registry))
        .map_err(|_| AccountError::new("ACCOUNT_STORAGE", "Saving the account registry failed."))
}

pub(crate) fn check_saved_selection_contract() -> bool {
    fn exercise() -> Result<bool> {
        const CHILD: &str = "11111111111111111111111111111111";
        const API: &str = "22222222222222222222222222222222";
        let folder = tempfile::tempdir().map_err(|_| AccountError::protocol("Account fixture directory is unavailable."))?;
        let primary = folder.path().join("a".repeat(64));
        let other = folder.path().join("b".repeat(64));
        directory(&primary)?;
        directory(&other)?;
        let mut registry = Registry {
            schema: 1,
            selected: HashMap::from([
                ("thread-official".into(), CHILD.into()),
                ("thread-api".into(), API.into()),
                ("thread-primary".into(), "host".into()),
            ]),
            ..Default::default()
        };
        registry.connections.push(Connection {
            api: Some(api::Settings::parse("https://provider.example.invalid/v1", "fixture-model")?
                .with_models(Some(&json!(["fixture-model", "fixture-alternative"])))?),
            id: API.into(), label: "Fixture API".into(), email: None, plan: None,
        });
        registry.connections.push(Connection {
            api: None, id: CHILD.into(), label: "Fixture child".into(),
            email: Some("child@example.invalid".into()), plan: None,
        });
        retention::save_connection(&primary,&Registry::default(),&registry,API)?;
        let former = Connection { api: None, id: "3".repeat(32), label: "Former".into(),
            email: Some("former@example.invalid".into()), plan: None };
        retention::remember(&primary,&[registry.connections[1].clone(),former])?;
        let mut isolated = load(&other)?;
        retention::attach(&other,&mut isolated,"CHILD@example.invalid")?;
        if !isolated.selected.is_empty() || isolated.connections.len()!=2
            || isolated.connections.iter().any(|c|c.id==CHILD) || retention::home(&other,API)?!=primary.join(API){return Ok(false)}
        let mut updated=isolated.clone();
        let added=Connection {api:None,id:"4".repeat(32),label:"New".into(),email:Some("new@example.invalid".into()),plan:None};
        updated.connections.push(added.clone());
        retention::save_connection(&other,&isolated,&updated,&added.id)?;
        let mut restored=load(&primary)?;
        retention::attach(&primary,&mut restored,"former@example.invalid")?;
        if restored.connections.len()!=3 || !restored.connections.contains(&added)
            || retention::home(&primary,&added.id)?!=other.join(&added.id){return Ok(false)}
        retention::forget(&primary,&added.id)?;
        let mut again=load(&other)?;
        retention::attach(&other,&mut again,"child@example.invalid")?;
        Ok(restored.selected == registry.selected
            && restored.connections.iter().any(|connection| connection.id == API
                && connection.api.as_ref().is_some_and(|settings| settings.model == "fixture-model"
                    && settings.models.as_ref().is_some_and(|models| models == &["fixture-model", "fixture-alternative"])))
            && restored.active.is_empty() && restored.shared.is_empty()
            && again.connections==isolated.connections && again.selected.is_empty())
    }
    exercise().unwrap_or(false)
}
fn nonce() -> String {
    use sha2::{Digest, Sha256};
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(1);
    format!(
        "{:x}",
        Sha256::digest(
            format!(
                "{}-{:?}-{}",
                std::process::id(),
                std::time::SystemTime::now(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            )
            .as_bytes()
        )
    )[..32]
        .into()
}
fn valid_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
}

async fn prewarm_worker(worker: &Worker) -> Result<Value> {
    // Use the official app-server's ephemeral thread. It is intentionally
    // separate from every user conversation and has no history path.
    let cwd = tempfile::tempdir().map_err(|_| AccountError::new("ACCOUNT_PREWARM_CWD", "A temporary prewarm workspace could not be created."))?;
    let started = worker.request("thread/start", json!({
        "cwd": cwd.path(), "approvalPolicy": "never", "sandbox": "read-only", "ephemeral": true, "model": "gpt-5.6-luna", "baseInstructions": ""
    })).await?;
    let thread = started["thread"]["id"].as_str().ok_or_else(|| AccountError::new("ACCOUNT_PREWARM_PROTOCOL", "The official ephemeral thread was not returned."))?.to_owned();
    if started["thread"]["ephemeral"] != true || !started["thread"]["path"].is_null() {
        return Err(AccountError::new("ACCOUNT_PREWARM_PROTOCOL", "The official prewarm thread was not ephemeral."));
    }
    let mut cursor = worker.cursor().await;
    let mut tokens = None;
    let turn = worker.request("turn/start", json!({
        "threadId": thread, "input": [{"type": "text", "text": "x"}], "effort": "low"
    })).await?;
    let turn_id = turn["turn"]["id"].as_str().ok_or_else(|| AccountError::new("ACCOUNT_PREWARM_PROTOCOL", "The official prewarm turn was not returned."))?.to_owned();
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(90);
    loop {
        let batch = worker.events(cursor).await?;
        for entry in batch["events"].as_array().into_iter().flatten() {
            let message = &entry["message"];
            if message["params"]["threadId"] != thread { continue; }
            if message["method"] == "thread/tokenUsage/updated" {
                tokens = message["params"]["tokenUsage"]["last"]["totalTokens"].as_u64();
            }
            if message["method"] == "turn/completed" && message["params"]["turn"]["id"] == turn_id {
                let status = message["params"]["turn"]["status"].as_str().unwrap_or("unknown");
                if status != "completed" { return Err(AccountError::new("ACCOUNT_PREWARM_FAILED", "The official prewarm turn did not complete.")); }
                return Ok(json!({"sent": true, "ephemeral": true, "totalTokens": tokens, "status": status}));
            }
        }
        cursor = batch["cursor"].as_u64().unwrap_or(cursor);
        if tokio::time::Instant::now() >= deadline { return Err(AccountError::new("ACCOUNT_PREWARM_TIMEOUT", "The official prewarm turn did not reach a terminal state.")); }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
}
fn text<'a>(p: &'a Value, key: &str) -> Result<&'a str> {
    p[key]
        .as_str()
        .filter(|v| v.len() <= 4096)
        .ok_or_else(|| AccountError::protocol("A required account field is missing or invalid."))
}
fn identifier<'a>(p: &'a Value, key: &str) -> Result<&'a str> {
    let s = text(p, key)?;
    if s.is_empty()
        || s.len() > 128
        || !s
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_:.".contains(&b))
    {
        return Err(AccountError::protocol(
            "Invalid account conversation identifier.",
        ));
    }
    Ok(s)
}
fn validate_fields(params: &Value, action: &str) -> Result<()> {
    let extra: &[&str] = match action {
        "info" | "release" | "session.end" | "primary.cancel" | "primary.status" | "primary.progress" => &[],
        "session.policy" => &["followLogout"],
        "connections.reorder" => &["connectionIds"],
        "primary.start" | "primary.promote" => &["connectionId"],
        "shared.prepare" => &["conversationId", "connectionId", "settings"],
        "native.prepare" | "native.ensure" => &["conversationId", "connectionId","preparationId"],
        "native.detach" => &["conversationId"],
        "native.status" => &["conversationId"],
        "native.cancel" => &["conversationId","preparationId"],
        "draft.prepare" => &["connectionId","cwd","preparationId"],
        "draft.commit" => &["token","conversationId"],
        "draft.cancel" => &["token","preparationId"],
        "shared.events" => &["conversationId", "after"],
        "shared.reconcile" | "shared.status" => &["conversationId"],
        "shared.stop" => &["conversationId", "turnId"],
        "shared.reply" => &["conversationId", "id", "result"],
        "shared.rpc" => &["conversationId", "method", "params"],

        "add" => &["label"],
        "api.add" => &["label","baseUrl","model","models","apiKey"],
        "api.update" => &["connectionId","label","baseUrl","model","models","apiKey"],
        "api.models" | "api.editor" => &["connectionId"],
        "api.catalog" => &["baseUrl","apiKey"],
        "api.model" => &["connectionId","model"],
        "select" => &["conversationId", "connectionId"],
        "login" | "verify" | "remove" | "reconcile" | "usage" | "prewarm" => &["connectionId"],
        "reset.consume" => &["connectionId", "cardId", "idempotencyKey"],
        "login.cancel" => &["connectionId", "loginId"],
        "events" => &["connectionId", "after"],
        "reply" => &["connectionId", "id", "result"],

        _ => return Err(AccountError::protocol("Unknown account action.")),
    };
    if !params.as_object().is_some_and(|p| {
        p.keys()
            .all(|k| k == "action" || k == "owner" || extra.contains(&k.as_str()))
    }) {
        return Err(AccountError::protocol("Unexpected account request fields."));
    }
    Ok(())
}
fn open_authorization(value: &str) -> Result<()> {
    let url =
        url::Url::parse(value).map_err(|_| AccountError::protocol("Invalid authorization URL."))?;
    if url.scheme() != "https"
        || !matches!(url.host_str(), Some("auth.openai.com" | "chatgpt.com"))
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(AccountError::protocol(
            "An unexpected account authorization origin was rejected.",
        ));
    }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        let verb: Vec<u16> = std::ffi::OsStr::new("open")
            .encode_wide()
            .chain(Some(0))
            .collect();
        let address: Vec<u16> = std::ffi::OsStr::new(value)
            .encode_wide()
            .chain(Some(0))
            .collect();
        // ShellExecute observes dispatch failure synchronously. A spawned
        // rundll32 process can exit successfully without opening a browser.
        let result = unsafe {
            windows_sys::Win32::UI::Shell::ShellExecuteW(
                std::ptr::null_mut(),
                verb.as_ptr(),
                address.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL,
            )
        };
        if result as isize <= 32 {
            return Err(AccountError::new(
                "ACCOUNT_BROWSER",
                format!(
                    "Windows could not open the official authorization page (shell code {}). Check the default HTTPS browser and retry.",
                    result as isize
                ),
            ));
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err(AccountError::new(
            "ACCOUNT_UNSUPPORTED",
            "Account authorization is currently supported on Windows only.",
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn requests_reject_commands_secrets_and_unexpected_fields() {
        for value in [
            json!({"action":"login","connectionId":"x","command":"evil"}),
            json!({"action":"add","label":"x","accessToken":"secret"}),
            json!({"action":"rpc","path":"C:/"}),
            json!({"action":"usage","connectionId":"x","method":"account/logout"}),
            json!({"action":"usage","connectionId":"x","authToken":"secret"}),
            json!({"action":"unknown"}),
        ] {
            assert!(validate_fields(&value, value["action"].as_str().unwrap()).is_err());
        }
    }
    #[test]
    fn identifiers_cannot_escape_storage() {
        for value in ["../escape", "C:/secret", "a\\b", ""] {
            assert!(identifier(&json!({"id":value}), "id").is_err());
        }
        assert!(identifier(&json!({"id":"01a1-1234"}), "id").is_ok());
        assert!(!valid_id("../secret"));
    }
}

fn lease_generation_changed(previous:Option<&str>,current:Option<&str>)->bool { current.is_some() && current!=previous }

fn lease(root: &Path) -> Result<std::fs::File> {
    let path = root.join("owner.lock");
    if path.exists()
        && (!path.is_file()
            || path
                .symlink_metadata()
                .map(|m| m.file_type().is_symlink())
                .unwrap_or(true))
    {
        return Err(AccountError::new(
            "ACCOUNT_STORAGE",
            "The account lease is redirected.",
        ));
    }
    let mut options = std::fs::OpenOptions::new();
    options.read(true).write(true).create(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(0);
    }
    options.open(path).map_err(|error|{
        let busy=matches!(error.raw_os_error(),Some(32|33));
        let code=if busy{"ACCOUNT_OWNER_BUSY"}else{"ACCOUNT_LEASE_STORAGE"};
        crate::runtime_log::record("accounts","account.lease","blocked",json!({"stage":"exclusive-owner-lock","runtimePid":std::process::id(),"runtimeVersion":env!("CARGO_PKG_VERSION"),"osCode":error.raw_os_error(),"errorCode":code,"taskSent":false}));
        AccountError::new(code,format!("{} stage=exclusive-owner-lock; requestingRuntimePid={}; osCode={:?}; taskSent=false. No saved account was removed.",if busy{"Another native runtime still holds the account lease. The account list could not be observed."}else{"The native account lease could not be opened."},std::process::id(),error.raw_os_error()))
    })
}

#[cfg(test)]
mod lease_tests {
    use super::*;
    #[tokio::test]
    async fn leased_status_reads_do_not_call_official_account_or_admit_work() {
        let service=AccountService::default();
        // No server is listening: any official owner request would fail.
        *service.endpoint.write().unwrap()=Some(CdpEndpoint::loopback(1));
        service.qualified.set(()).unwrap();
        let owner=format!("dedup-fixture-{}",nonce());
        service.state.lock().await.insert(owner.clone(),OwnerState{generation:nonce(),executors:Default::default(),login:None,registry:Registry::default(),workers:Default::default(),threads:Default::default(),active:Default::default(),cursors:Default::default(),_lease:tempfile::tempfile().unwrap(),lease_generation:None});
        let preparation=preparation::Preparation::start();
        service.preparations.lock().unwrap().insert(format!("{owner}:thread-one"),preparation.clone());
        let read=|action:&str,thread:&str|json!({"action":action,"owner":owner,"conversationId":thread});
        assert_eq!(service.request(read("native.status","thread-one"),None,None,||true).await.unwrap()["routed"],false);
        assert_eq!(service.request(read("shared.status","thread-one"),None,None,||true).await.unwrap()["status"],"preparing");
        assert_eq!(service.request(read("shared.status","thread-two"),None,None,||true).await.unwrap()["status"],"none");
        assert_eq!(service.request(read("native.status","thread-one"),None,None,||false).await.unwrap_err().code,"ACCOUNT_STALE_SESSION");
        assert!(service.request(json!({"action":"shared.status","owner":format!("other-{}",nonce()),"conversationId":"thread-one"}),None,None,||true).await.is_err());
        // A snapshot is never substituted for native.ensure admission.
        assert!(service.request(json!({"action":"native.ensure","owner":owner,"conversationId":"thread-one","connectionId":"host"}),None,None,||true).await.is_err());
        let root=owner_root(&owner).unwrap();crate_marker(&root,true).unwrap();
        assert_eq!(service.request(read("native.status","thread-one"),None,None,||true).await.unwrap_err().code,"ACCOUNT_STALE_SESSION");
        crate_marker(&root,false).unwrap();std::fs::remove_dir(root).unwrap();
        assert!(service.state.lock().await[&owner].registry.selected.is_empty());
        assert_eq!(preparation.snapshot()["status"],"preparing");
    }
    #[test] fn released_native_endpoint_requires_a_new_concrete_document_generation(){
        assert!(!lease_generation_changed(Some("old"),Some("old")));
        assert!(!lease_generation_changed(Some("old"),None));
        assert!(!lease_generation_changed(None,None));
        assert!(lease_generation_changed(Some("old"),Some("new")));
        assert!(lease_generation_changed(None,Some("new")));
    }
    #[cfg(windows)]
    #[test]
    fn exclusive_native_lease_releases_only_when_all_handles_exit() {
        let root=tempfile::tempdir().unwrap();
        let first=lease(root.path()).unwrap();
        let retained=first.try_clone().unwrap();
        assert_eq!(lease(root.path()).unwrap_err().code,"ACCOUNT_OWNER_BUSY");
        drop(first);
        assert_eq!(lease(root.path()).unwrap_err().code,"ACCOUNT_OWNER_BUSY");
        drop(retained);
        assert!(lease(root.path()).is_ok());
    }
    #[test]
    fn storage_errors_are_not_reported_as_another_runtime() {
        let root=tempfile::tempdir().unwrap();
        let file=root.path().join("not-a-directory");std::fs::write(&file,b"fixture").unwrap();
        let error=lease(&file).unwrap_err();
        assert_eq!(error.code,"ACCOUNT_LEASE_STORAGE");
        assert!(error.message.contains("stage=exclusive-owner-lock"));
        assert!(error.message.contains("osCode="));
    }
}

fn crate_marker(root: &Path, pending: bool) -> Result<()> {
    let path = root.join("ended-session.json");
    if pending {
        crate::renderer_storage::atomic(&path, &json!({"schema":1,"explicitLogout":true}))
            .map_err(|_| AccountError::protocol("Persisting account logout failed."))?;
    } else if path.exists() {
        std::fs::remove_file(&path)
            .map_err(|_| AccountError::protocol("Clearing completed logout marker failed."))?;
    }
    Ok(())
}
