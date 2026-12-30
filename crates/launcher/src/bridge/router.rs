use std::io::Write as _;

use std::sync::atomic::Ordering;

use async_trait::async_trait;
use base64::Engine as _;
#[cfg(windows)]
use std::time::Instant;

use cdp_client::{BindingRequest, BridgeError, BridgeHandler};

use serde_json::{Value, json};
use sha2::Digest as _;

#[cfg(any(windows, not(windows)))]
use super::reveal_in_file_explorer;
use super::{NativeBridge, abort_import_locked, lock_unpoisoned, request_summary, result_summary};

#[async_trait]
impl BridgeHandler for NativeBridge {
    async fn handle(&self, request: BindingRequest) -> Result<Value, BridgeError> {
        let epoch = request.lifecycle_epoch;
        let method = request.method.clone();
        let started = std::time::Instant::now();
        let log_operation = !method.starts_with("explorer.runtime.")
            && method != "explorer.startup.examples.status"
            && method != "explorer.plugins.status"
            && method != "explorer.pulse.read"
            && method != "explorer.feedback.status"
            && !method.ends_with(".chunk")
            && !method.ends_with(".resource.chunk");
        let request_ref = if request.id.starts_with("cle-")
            && request.id.len() < 80
            && request
                .id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        {
            request.id.clone()
        } else {
            "untrusted-request-reference".into()
        };
        let mut operation=log_operation.then(||crate::runtime_log::Operation::start("native-bridge",method.clone(),json!({"requestRef":request_ref,"lifecycleEpoch":epoch,"contextRevision":self.inner.context_revision.load(Ordering::Acquire),"requestSummary":request_summary(&request.params)})));
        // Keep validation and early `?`/returns inside the result boundary so every
        // method (including rejected requests) reaches its terminal diagnostic.
        let result = async {
            self.ensure_epoch(epoch)?;
            match request.method.as_str() {
                "explorer.pulse.read" => crate::pulse::read(request.params).await,
                "explorer.lan.request" => self.lan_request(request.params, epoch).await,
                "explorer.accounts.request"=>self.account_request(request.params,epoch).await,
                "explorer.storage.request" => {
                  let context=crate::renderer_storage::request_context(&request.params);
                  crate::renderer_storage::request(request.params).map_err(|e| {
                    crate::runtime_log::record("storage","native persistence","failed",json!({"code":"STORAGE_FAILED","requestContext":context,"ioKind":format!("{:?}",e.kind()),"osErrorCode":e.raw_os_error(),"errorChain":crate::network_diagnostics::error_details(&e)["errorChain"]}));
                    BridgeError::new("STORAGE_FAILED",format!("Code-Codex storage failed: {e}"))
                  })
                },
                "explorer.runtime.retire" => {
                    super::require_empty_object(&request.params)?;
                    let leased = self.inner.accounts.has_lease().await;
                    let room = lock_unpoisoned(&self.inner.lan_remote).as_ref().is_some_and(|engine| !engine.is_closed());
                    let importing = lock_unpoisoned(&self.inner.state).import_session.is_some();
                    let busy = leased || room || importing;
                    crate::runtime_log::record("launcher", "runtime handoff", if busy { "retained" } else { "retired" },
                        json!({"lease":leased,"room":room,"import":importing,"runtimePid":std::process::id()}));
                    if !busy { self.inner.retirement.cancel(); }
                    Ok(json!({"retired":!busy}))
                }
                "explorer.runtime.check" => Ok(crate::support_checks::run().await),
                "explorer.feedback.open" => {
                    if request.params.as_object().is_none_or(|params| params.keys().any(|key| !matches!(key.as_str(), "codexVersion" | "language" | "deviceInPanel" | "session"))) {
                        return Err(BridgeError::invalid_request());
                    }
                    let codex = request.params["codexVersion"].as_str().unwrap_or("");
                    let language = request.params["language"].as_str().unwrap_or("en");
                    #[cfg(windows)]
                    if let Some(session) = request.params["session"].as_str() {
                        return self.inner.feedback.open(session, codex, language).await;
                    }
                    crate::feedback::open(codex, language)
                }
                #[cfg(windows)]
                "explorer.feedback.status" | "explorer.feedback.logs" | "explorer.feedback.cancel" => {
                    if request.params.as_object().is_none_or(|params| params.keys().any(|key| !matches!(key.as_str(), "session" | "language"))) {
                        return Err(BridgeError::invalid_request());
                    }
                    let session = request.params["session"].as_str().ok_or_else(BridgeError::invalid_request)?;
                    match request.method.as_str() {
                        "explorer.feedback.status" => self.inner.feedback.status(session, request.params["language"].as_str().unwrap_or("en")).await,
                        "explorer.feedback.logs" => self.inner.feedback.logs(session).await,
                        _ => {
                            self.inner.feedback.cancel(Some(session));
                            Ok(json!({"cancelled":true}))
                        }
                    }
                }
                "explorer.startup.examples.status" => crate::startup_examples::status(),
                "explorer.startup.examples.download" => {
                    if request.params.as_object().is_none_or(|p|p.keys().any(|k|k!="id")){return Err(BridgeError::invalid_request());}
                    let id=request.params.get("id").and_then(Value::as_str).ok_or_else(BridgeError::invalid_request)?;
                    crate::startup_examples::download(id).await
                }
                "explorer.startup.examples.chunk" => {
                    if request.params.as_object().is_none_or(|p|p.keys().any(|k|k!="id"&&k!="offset")){return Err(BridgeError::invalid_request());}
                    let id=request.params.get("id").and_then(Value::as_str).ok_or_else(BridgeError::invalid_request)?;
                    let offset=request.params.get("offset").and_then(Value::as_u64).and_then(|n|usize::try_from(n).ok()).ok_or_else(BridgeError::invalid_request)?;
                    crate::startup_examples::chunk(id,offset)
                }
                "explorer.installation.open" => {
                    if request.params.as_object().is_some_and(|p| !p.is_empty()) { return Err(BridgeError::invalid_request()); }
                    let root = workspace_service::application_paths::install_root().map_err(|e|BridgeError::new("INSTALLATION_ROOT",format!("Resolving the installation folder failed: {e}")))?.ok_or_else(||BridgeError::new("INSTALLATION_UNAVAILABLE","No installed Code-Codex directory was found."))?;
                    workspace_service::application_paths::validate_install_root(&root).map_err(|e|BridgeError::new("INSTALLATION_ROOT",format!("Validating the installation folder failed: {e}")))?;
                    #[cfg(windows)]
                    {
                        tokio::task::spawn_blocking(move || reveal_in_file_explorer(&root)).await.map_err(|e|BridgeError::new("INSTALLATION_OPEN",format!("Installation folder worker failed: {e}")))?.map_err(|e|BridgeError::new("INSTALLATION_OPEN",format!("Opening the installation folder failed: {e}")))?;
                        Ok(json!({"opened":true}))
                    }
                    #[cfg(not(windows))]
                    { Err(BridgeError::new("UNSUPPORTED","Opening the installation folder is unavailable on this platform.")) }
                }
                "explorer.host.updates.retry" => {if !request.params.as_object().is_some_and(serde_json::Map::is_empty){return Err(BridgeError::invalid_request())}self.ensure_epoch(epoch)?;crate::host_updates::retry().await.map_err(|e|BridgeError::new("HOST_UPDATE_RECHECK",e.to_string()))},
                "explorer.host.updates.preference" => {
                    self.ensure_epoch(epoch)?;
                    let preference = serde_json::from_value(request.params).map_err(|_| BridgeError::invalid_request())?;
                    crate::host_updates::set_preference(preference).map(|value|json!(value))
                        .map_err(|e|BridgeError::new("HOST_UPDATE_PREFERENCE",e.to_string()))
                }
                "explorer.host.updates.observe" => {
                    let scope=request.params["scope"].as_str().filter(|scope|matches!(*scope,"account"|"market"|"surfaces"|"live-dot"))
                        .ok_or_else(BridgeError::invalid_request)?;
                    self.ensure_epoch(epoch)?;
                    if !crate::host_updates::preference().is_ok_and(|value|value.enabled) {
                        return Ok(json!({"status":"disabled"}));
                    }
                    crate::host_updates::validation::observe(scope,request.params["report"].as_str(),request.params["save"]==true).await
                        .map_err(|e|BridgeError::new("HOST_UPDATE_OBSERVATION",e.to_string()))
                }
                "explorer.host.updates.status" => {if !request.params.as_object().is_some_and(serde_json::Map::is_empty){return Err(BridgeError::invalid_request())}crate::host_updates::status().map_err(|_|BridgeError::new("HOST_UPDATE_REPORT","The local update status is unavailable."))},
                "explorer.host.updates.open" => {if !request.params.as_object().is_some_and(serde_json::Map::is_empty){return Err(BridgeError::invalid_request())}self.ensure_epoch(epoch)?;if !crate::host_updates::preference().is_ok_and(|value|value.enabled){return Ok(json!({"opened":false}));}let dir=crate::host_updates::directory().map_err(|_|BridgeError::new("HOST_UPDATE_REPORT","The local update report directory is unavailable."))?;reveal_in_file_explorer(&dir).map_err(|_|BridgeError::new("HOST_UPDATE_REPORT","The local update report directory could not be opened."))?;Ok(json!({"opened":true}))},
                "explorer.official.update.prepare" => self.official_update_prepare(request.params,epoch).await,
                "explorer.installation.restart" => self.installation_restart(request.params, epoch).await,
                "explorer.installation.restart.confirm" => self.installation_restart_confirm(request.params, epoch),
                "explorer.installation.uninstall" => self.installation_uninstall(request.params, epoch).await,
                "explorer.runtime.list" => {
                    crate::runtime_log::list().map_err(|e| BridgeError::new("RUNTIME_LOG", e))
                }
                "explorer.runtime.read" => {
                    let id = request
                        .params
                        .get("id")
                        .and_then(Value::as_str)
                        .ok_or_else(BridgeError::invalid_request)?;
                    crate::runtime_log::read(id).map_err(|e| BridgeError::new("RUNTIME_LOG", e))
                }
                "explorer.runtime.open" => {
                    let id = request.params.get("id").and_then(Value::as_str).ok_or_else(BridgeError::invalid_request)?;
                    let path = crate::runtime_log::path(id).map_err(|e| BridgeError::new("RUNTIME_LOG", e))?;
                    reveal_in_file_explorer(&path).map_err(|_| BridgeError::new("RUNTIME_LOG", "The runtime information file could not be opened."))?;
                    Ok(json!({"opened":true}))
                }
                "explorer.runtime.append" => {
                    let events = request
                        .params
                        .get("events")
                        .and_then(Value::as_array)
                        .filter(|e| e.len() <= 128)
                        .ok_or_else(BridgeError::invalid_request)?;
                    // Validate the whole batch before appending any event.
                    for event in events {
                        for key in ["source", "action", "outcome"] {
                            if !event.get(key).and_then(Value::as_str).is_some_and(|s| {
                                !s.is_empty() && s.len() <= 160 && !s.chars().any(char::is_control)
                            }) {
                                return Err(BridgeError::invalid_request());
                            }
                        }
                        if !event.get("details").is_some_and(Value::is_object)
                            || event.to_string().len() > 8192
                        {
                            return Err(BridgeError::invalid_request());
                        }
                    }
                    for event in events {
                        crate::runtime_log::record(
                            event["source"].as_str().unwrap(),
                            event["action"].as_str().unwrap(),
                            event["outcome"].as_str().unwrap(),
                            event["details"].clone(),
                        );
                    }
                    Ok(json!({"accepted":events.len()}))
                }
                "explorer.context" => self.context(request.params, epoch).await,
                "explorer.context.clear" => self.context_clear(request.params, epoch),
                "explorer.list" => self.list(request.params, epoch).await,
                "explorer.git.history" => self.git_history(request.params, epoch).await,
                "explorer.git.commit" => self.git_commit(request.params, epoch).await,
                "explorer.git.diff" => self.git_diff(request.params, epoch).await,
                "explorer.preview" => self.preview(request.params, epoch).await,
                "explorer.preview.save" => self.preview_save(request.params, epoch).await,
                "explorer.media.info" => self.media_info(request.params, epoch).await,
                "explorer.media.chunk" => self.media_chunk(request.params, epoch).await,
                "explorer.model.resource.info" => {
                    self.model_resource_info(request.params, epoch).await
                }
                "explorer.model.resource.chunk" => {
                    self.model_resource_chunk(request.params, epoch).await
                }
                "explorer.entry.create" => self.entry_create(request.params, epoch).await,
                "explorer.entry.rename" => self.entry_rename(request.params, epoch).await,
                "explorer.entry.move" => self.entry_move_batch(request.params, epoch).await,
                "explorer.entry.copy" => self.entry_copy(request.params, epoch).await,
                "explorer.entry.delete" => self.entry_delete(request.params, epoch).await,
                "explorer.entry.reveal" => self.entry_reveal(request.params, epoch).await,
                "explorer.entry.import.begin" => {
                    self.entry_import_begin(request.params, epoch).await
                }
                "explorer.entry.import.directory" => {
                    self.entry_import_directory(request.params, epoch).await
                }
                "explorer.entry.import.file.begin" => {
                    self.entry_import_file_begin(request.params, epoch).await
                }
                "explorer.entry.import.chunk" => {
                    self.entry_import_chunk(request.params, epoch).await
                }
                "explorer.entry.import.file.finish" => {
                    self.entry_import_file_finish(request.params, epoch).await
                }
                "explorer.entry.import.commit" => {
                    self.entry_import_commit(request.params, epoch).await
                }
                "explorer.entry.import.abort" => {
                    self.entry_import_abort(request.params, epoch).await
                }
                "explorer.watch.start" => self.watch_start(request.params, epoch).await,
                "explorer.watch.stop" => self.watch_stop(request.params, epoch),
                "explorer.settings.get" => self.settings_get(request.params).await,
                "explorer.welcome.consume" => self.consume_welcome(request.params, epoch),
                "explorer.login.startup.get" => self.login_startup_get(request.params, epoch).await,
                "explorer.login.startup.set" => self.login_startup_set(request.params, epoch).await,
                "explorer.language.get" => self.language_get(request.params).await,
                "explorer.language.set" => self.language_set(request.params,epoch).await,
                "explorer.settings.set" => self.settings_set(request.params, epoch).await,
                "explorer.plugins.status" => {
                    crate::plugin_store::status(request.params.get("includePreviousTools").and_then(Value::as_bool) == Some(true))
                }
                "explorer.plugins.install"
                | "explorer.plugins.cancel"
                | "explorer.plugins.preview"
                | "explorer.plugins.load" => {
                    let enqueue_only = request.params.get("enqueueOnly").and_then(Value::as_bool) == Some(true);
                    if method == "explorer.plugins.install" && enqueue_only
                        && let Some(ids) = request.params.get("ids").and_then(Value::as_array)
                    {
                        return crate::plugin_store::enqueue_many(ids);
                    }
                    let id = request
                        .params
                        .get("id")
                        .and_then(Value::as_str)
                        .ok_or_else(|| BridgeError::new("PLUGIN_ID", "A plugin ID is required."))?;
                    match method.as_str() {
                        "explorer.plugins.install" => {
                            crate::plugin_store::install(id, enqueue_only).await
                        }
                        "explorer.plugins.cancel" => crate::plugin_store::cancel(id),
                        "explorer.plugins.preview" => crate::plugin_store::hover_preview(id),
                        _ => crate::plugin_store::sources(id)
                            .map(|source| json!({"id":id,"verifiedSource":source})),
                    }
                }
                "explorer.update.startup" => self.update_startup(request.params, epoch).await,
                "explorer.update.check" => self.update_check(request.params, epoch).await,
                "explorer.update.install" => self.update_install(request.params, epoch).await,
                "explorer.window.transparency.set" => {
                    self.window_transparency_set(request.params, epoch)
                }
                _ => Err(BridgeError::new(
                    "INVALID_REQUEST",
                    "The native method is not allowed.",
                )),
            }
        }
        .await
        .map_err(|mut error| {
            // Carry the same observed failure across native logs and renderer
            // diagnostics. Classification never claims an unobserved root cause.
            let mut details = crate::fault_diagnostics::enrich("native-bridge", &method, "failed",
                json!({"errorCode":error.code,"message":error.message,"requestRef":request_ref,"lifecycleEpoch":epoch}));
            details["fault"]["failureRef"] = json!(format!("bridge-{epoch}-{request_ref}"));
            details["fault"]["requestRef"] = json!(request_ref);
            details["fault"]["lifecycleEpoch"] = json!(epoch);
            error.data = Some(json!({"fault":details["fault"]}));
            error
        });
        if log_operation || (result.is_err() && !method.starts_with("explorer.runtime.")) {
            let mut details = json!({"requestRef":request_ref,"durationMs":started.elapsed().as_millis(),"lifecycleEpoch":epoch,"currentLifecycleEpoch":self.inner.lifecycle_epoch.load(Ordering::Acquire),"contextRevision":self.inner.context_revision.load(Ordering::Acquire)});
            if let Err(error) = &result {
                details["errorCode"] = json!(error.code);
                details["message"] = json!(error.message.chars().take(1500).collect::<String>());
                if let Some(fault) = error.data.as_ref().and_then(|data| data.get("fault")) {
                    details["fault"] = fault.clone();
                }
            }
            if let Ok(value) = &result {
                details["resultSummary"] = result_summary(value);
                if method == "explorer.context" {
                    details["workspaceAvailable"] = json!(value.get("rootName").is_some());
                }
            }
            if let Some(operation) = operation.as_mut() {
                operation.finish(if result.is_ok() { "passed" } else { "failed" }, details);
            } else {
                crate::runtime_log::record("native-bridge", &method, "failed", details);
            }
        }
        result
    }

    fn lifecycle_epoch(&self) -> u64 {
        self.inner.lifecycle_epoch.load(Ordering::Acquire)
    }

    fn invalidate_lifecycle(&self) {
        self.inner.lifecycle_epoch.fetch_add(1, Ordering::AcqRel);
        #[cfg(windows)]
        self.inner.feedback.cancel(None);
        if let Some(engine) = lock_unpoisoned(&self.inner.lan_remote).take() { engine.cancel(); }
        if self.inner.window_transparency.restore().is_err() {
            tracing::warn!(event = "window_transparency_restore_failed");
        }
        let mut state = lock_unpoisoned(&self.inner.state);
        self.bump_context_request_generation();
        self.stop_watcher_locked(&mut state);
        abort_import_locked(&mut state);
        state.current = None;
        self.inner.context_revision.fetch_add(1, Ordering::AcqRel);
    }
}
