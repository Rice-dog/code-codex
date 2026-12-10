//! Local, read-only official-package change ledger. Classification is not a functional test.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
#[path = "host_updates/background_acceptance.rs"]
mod background_acceptance;
#[path = "host_updates/browser_observation.rs"]
mod browser_observation;
#[path = "host_updates/runtime.rs"]
mod runtime;
#[path = "host_updates/retention.rs"]
mod retention;
#[path = "host_updates/scan.rs"]
mod scan;
#[path = "host_updates/scheduler.rs"]
pub(crate) mod scheduler;
#[path = "host_updates/version_gate.rs"]
mod version_gate;
#[path = "host_updates/validation.rs"]
pub(crate) mod validation;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub(super) struct Entry {
    size: u64,
    sha256: String,
    kind: String,
    dependencies: Vec<String>,
    stamp: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    dependency_evidence: BTreeMap<String, Vec<String>>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Snapshot {
    #[serde(default)]
    registry_hash: String,
    #[serde(default)]
    runtimes: Vec<runtime::RuntimePackage>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    renderer_modules: Option<Value>,
    schema: u32,
    version: String,
    package: String,
    root: String,
    observed_ms: u64,
    full_hash_ms: u64,
    complete: bool,
    entries: BTreeMap<String, Entry>,
    issues: Vec<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Rule {
    id: String,
    feature: String,
    sources: Vec<String>,
    tests: Vec<String>,
    #[serde(default)]
    checks: Vec<String>,
    tokens: Vec<String>,
    paths: Vec<String>,
}
fn registry() -> Value {
    serde_json::from_str::<Value>(include_str!(
        "../../../resources/host-update-dependencies.json"
    ))
    .expect("embedded dependency registry")
}
fn dependency_revision() -> u64 {
    registry()["revision"].as_u64().expect("dependency revision")
}
fn rules() -> Vec<Rule> {
    registry()["rules"]
        .as_array()
        .expect("registry rules")
        .iter()
        .map(|v| serde_json::from_value(v.clone()).expect("registry rule"))
        .collect()
}
fn registry_hash() -> String {
    hash(
        &[
            include_bytes!("../../../resources/host-update-dependencies.json").as_slice(),
            b"path-scope-v9-current-component-evidence",
        ]
        .concat(),
    )
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn encode(v: &impl Serialize) -> io::Result<Vec<u8>> {
    serde_json::to_vec_pretty(v).map_err(io::Error::other)
}
pub(crate) fn status() -> io::Result<Value> {
    let dir = directory()?;
    let latest = dir.join("latest.json");
    let latest = if latest.exists() { read_json(&latest)? } else { Value::Null };
    Ok(
        json!({"preference":preference()?,"analysis":analysis_status(&latest),"latest":latest,"validation":validation::status(&dir).unwrap_or_else(|_|json!({"status":"unavailable"})),"scan":if dir.join("status.json").exists(){read_json(&dir.join("status.json"))?}else{json!({"status":"pending"})}}),
    )
}
fn analysis_status(latest: &Value) -> Value {
    let current = registry_hash();
    let (status, message) = if latest.is_null() {
        ("pending", "HOST_UPDATE_ANALYSIS_PENDING: No recorded analysis is available.")
    } else if latest["registryHash"].as_str() != Some(current.as_str()) {
        ("refresh_required", "HOST_UPDATE_RULES_CHANGED: This report used older or unknown analysis rules. Recheck official Codex updates to analyze with the current rules; previous reports are retained.")
    } else if latest["complete"] != true {
        ("incomplete", "HOST_UPDATE_ANALYSIS_INCOMPLETE: The inventory is incomplete; no no-impact conclusion was made.")
    } else {
        ("current", "HOST_UPDATE_ANALYSIS_CURRENT: The recorded inventory used the current rules. Functional impact still requires separate validation.")
    };
    json!({"status":status,"registryHash":current,"reportRegistryHash":latest["registryHash"],"dependencyRevision":dependency_revision(),"manualRetryRequired":matches!(status,"refresh_required"|"incomplete"),"message":message})
}
pub(crate) fn directory() -> io::Result<PathBuf> {
    let p = workspace_service::application_paths::data_root()?.join("host-updates");
    workspace_service::application_paths::validate_directory_path(&p)?;
    fs::create_dir_all(&p)?;
    private_dir(&p)?;
    Ok(p)
}
fn regular(path: &Path) -> io::Result<fs::Metadata> {
    let m = path.symlink_metadata()?;
    if m.file_type().is_symlink() {
        return Err(io::Error::other("redirected path"));
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if m.file_attributes() & 0x400 != 0 {
            return Err(io::Error::other("reparse point"));
        }
    }
    Ok(m)
}
fn private_dir(path: &Path) -> io::Result<()> {
    workspace_service::application_paths::validate_directory_path(path)?;
    if !regular(path)?.is_dir() {
        return Err(io::Error::other("not a directory"));
    }
    Ok(())
}
const MAX_LEDGER_JSON: usize = 64 * 1024 * 1024;
fn read_ledger_bytes(path:&Path)->io::Result<Vec<u8>> {
    let metadata=regular(path)?;
    if !metadata.is_file() || metadata.len()>MAX_LEDGER_JSON as u64 {
        return Err(io::Error::other("ledger file bound"));
    }
    fs::read(path)
}
pub(crate) fn read_json(path: &Path) -> io::Result<Value> {
    serde_json::from_slice(&read_ledger_bytes(path)?).map_err(io::Error::other)
}
fn encode_ledger_json(value:&impl Serialize)->io::Result<Vec<u8>> {
    let bytes=serde_json::to_vec(value).map_err(io::Error::other)?;
    if bytes.len()>MAX_LEDGER_JSON {
        return Err(io::Error::other("ledger file bound"));
    }
    Ok(bytes)
}
pub(crate) fn atomic(path: &Path, value: &impl Serialize) -> io::Result<()> {
    crate::renderer_storage::atomic(
        path,
        &serde_json::to_value(value).map_err(io::Error::other)?,
    )
}

fn comparison_entries(snapshot: &Snapshot) -> BTreeMap<(bool, &str), (&str, &Entry)> {
    // Snapshots keep exact installation paths. Only the inventoried Runtime
    // contents share a namespace across generations; registrations keep theirs.
    let prefix = runtime::inventory_package(&snapshot.runtimes)
        .map(|package| format!("runtime/{}/", package.package));
    snapshot.entries.iter().map(|(path, entry)| {
        let relative = prefix.as_deref().and_then(|prefix| path.strip_prefix(prefix));
        ((relative.is_some(), relative.unwrap_or(path)), (path.as_str(), entry))
    }).collect()
}

fn changes(previous: Option<&Snapshot>, current: &Snapshot) -> Vec<Value> {
    let old = previous.map(comparison_entries).unwrap_or_default();
    let new = comparison_entries(current);
    let names: BTreeSet<_> = old.keys().chain(new.keys()).collect();
    names.into_iter().filter_map(|name| {
        let before = old.get(name).copied();
        let after = new.get(name).copied();
        let a = before.map(|(_, entry)| entry);
        let b = after.map(|(_, entry)| entry);
        let same_content = a.zip(b).is_some_and(|(a,b)| a.sha256 == b.sha256 && a.size == b.size);
        if same_content && a.zip(b).is_some_and(|(a,b)| a.kind == b.kind && a.dependencies == b.dependencies && a.dependency_evidence == b.dependency_evidence) { return None; }
        let dependencies = b.or(a).map(|entry|entry.dependencies.as_slice()).unwrap_or_default();
        let category = if !dependencies.is_empty() { "plugin_dependency" }
            else if b.or(a).is_some_and(|entry| entry.kind == "resource") { "no_known_plugin_dependency" }
            else { "needs_review" };
        let kind = match (a, b) {
            (None, _) => "added",
            (_, None) if current.complete => "removed",
            (_, None) => "not_observed",
            _ if same_content => "dependency_mapping_changed",
            _ => "modified",
        };
        let (path, _) = after.or(before).expect("comparison path");
        let mut change = json!({"path":path,"change":kind,"category":category,"dependencyIds":dependencies,"before":a,"after":b,"functionalImpact":"not_tested"});
        if let Some(historical) = a.filter(|entry| entry.dependencies.as_slice()!=dependencies) {
            change["historicalDependencyIds"] = json!(historical.dependencies);
        }
        if let Some((before_path, _)) = before.filter(|(before_path, _)| *before_path != path) {
            change["beforePath"] = json!(before_path);
        }
        Some(change)
    }).collect()
}
fn component_for_path(path: &str) -> &'static str {
    if path.starts_with("runtime-registration/") { "runtime-registration" }
    else if path.starts_with("runtime/") { "primary-runtime" }
    else { "desktop" }
}

fn report(previous: Option<&Snapshot>, current: &Snapshot) -> Value {
    let mut changes = changes(previous, current);
    let mut groups = BTreeMap::<String, usize>::new();
    for item in &mut changes {
        let path = item["path"].as_str().unwrap_or_default();
        let component = component_for_path(path);
        *groups.entry(component.into()).or_default() += 1;
        item["component"] = json!(component);
    }
    let components = json!({
        "desktop": {"changed":previous.is_none_or(|p|p.version!=current.version||p.package!=current.package)||changes.iter().any(|change|change["component"]=="desktop"&&change["change"]!="dependency_mapping_changed"),
                    "previousPackage":previous.map(|p|&p.package),"package":current.package},
        "runtime": {"registrationsChanged":previous.is_none_or(|p|p.runtimes!=current.runtimes),
                    "inventoried":runtime::inventory_package(&current.runtimes),
                    "previouslyInventoried":previous.and_then(|p|runtime::inventory_package(&p.runtimes)),
                    "active":"unobserved"},
        "changeCounts":groups
    });
    let registry = rules();
    let affected: BTreeSet<String> = changes
        .iter()
        .flat_map(|v| {
            v["dependencyIds"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(str::to_owned)
        })
        .collect();
    let dependencies:Vec<_>=registry.iter().filter(|r|affected.contains(&r.id)).map(|r|json!({"id":r.id,"feature":r.feature,"sourceFiles":r.sources,"suggestedTests":r.tests,"requiredChecks":r.checks,"functionalImpact":"not_tested"})).collect();
    json!({"schema":1,"components":components,"dependencyRevision":dependency_revision(),"registryHash":current.registry_hash,"type":if previous.is_none(){"baseline"}else if previous.is_some_and(|p|p.version==current.version&&p.package==current.package&&p.runtimes==current.runtimes&&p.entries.len()==current.entries.len()&&p.entries.iter().all(|(name,a)|current.entries.get(name).is_some_and(|b|a.sha256==b.sha256&&a.size==b.size))){"analysis_refresh"}else{"update"},"observedMs":current.observed_ms,"previousVersion":previous.map(|s|&s.version),"version":current.version,"package":current.package,"runtimes":current.runtimes,"previousRuntimes":previous.map(|p|&p.runtimes),"complete":current.complete,"counts":{"all":changes.len(),"pluginDependency":changes.iter().filter(|v|v["category"]=="plugin_dependency").count(),"noKnownPluginDependency":changes.iter().filter(|v|v["category"]=="no_known_plugin_dependency").count(),"needsReview":changes.iter().filter(|v|v["category"]=="needs_review").count()},"dependencies":dependencies,"issues":current.issues,"changes":changes,"validation":{"status":"not_tested","reason":"Static dependency candidates only. Actual behavior must be tested separately; no inference, OAuth or account mutation was performed."},"coverage":"Observed desktop files, all official PrimaryRuntime registration metadata and official MSIX-declared per-file SHA-256 values of the newest registered Runtime distribution, with catalog/manifest/runtime metadata read directly. Runtime contents are matched by package-relative path across generations; registration changes are listed separately and original package paths remain in the evidence; declared hashes are not local file integrity verification. Older catalogs without whole-file hashes fall back to direct reads. Desktop packed entries are expanded from app.asar and webview.asar. Older side-by-side Runtime contents are not scanned. Registration does not establish which backend is active. Unobserved intermediate versions and server-side changes cannot be reconstructed. Resource classification means no registered dependency identified, not proof of no behavioral effect."})
}
fn markdown(v: &Value) -> String {
    let mut s = format!(
        "# Official Codex update report\n\nVersion: {} -> {}\n\nType: {}. Complete inventory: {}. Functional impact: NOT TESTED.\n\n## Summary\n\n{} changes; {} involve plugin dependencies; {} have no known plugin dependency; {} need review.\n\n{}\n\n## Affected plugin dependencies\n\n",
        v["previousVersion"],
        v["version"],
        v["type"],
        v["complete"],
        v["counts"]["all"],
        v["counts"]["pluginDependency"],
        v["counts"]["noKnownPluginDependency"],
        v["counts"]["needsReview"],
        v["coverage"].as_str().unwrap_or("")
    );
    s += &format!("Analysis rules: revision {}; fingerprint {}.\n\n", v["dependencyRevision"], v["registryHash"]);
    s += &format!("Components: {}.\n\n",v["components"]);
    s += &format!("Registered PrimaryRuntime packages: {}. Previous registrations: {}.\n\n",v["runtimes"],v["previousRuntimes"]);
    for r in v["dependencies"].as_array().into_iter().flatten() {
        s += &format!(
            "- {}\n  - Source: {}\n  - Suggested checks: {}\n",
            r["feature"], r["sourceFiles"], r["suggestedTests"]
        )
    }
    for r in v["dependencies"].as_array().into_iter().flatten() {
        for check in r["requiredChecks"].as_array().into_iter().flatten() {
            s += &format!("- Required check (NOT TESTED), {}: {}\n", r["id"], check.as_str().unwrap_or(""));
        }
    }
    s += "\n## Inventory issues\n\n";
    for issue in v["issues"].as_array().into_iter().flatten() {
        s += &format!("- {issue}\n")
    }
    for (category, title) in [
        ("plugin_dependency", "Priority: plugin dependencies"),
        ("needs_review", "Unmapped changes: review required"),
        (
            "no_known_plugin_dependency",
            "Other recorded resource changes",
        ),
    ] {
        s += &format!("\n## {title}\n\n");
        for c in v["changes"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|c| c["category"] == category)
        {
            let name = c["path"]
                .as_str()
                .unwrap_or("")
                .replace(['\n', '\r', '`'], "_");
            s += &format!(
                "- {} `{}`; dependencies {}; functional impact NOT TESTED\n",
                c["change"].as_str().unwrap_or("unknown"),
                name,
                c["dependencyIds"]
            );
        }
    }
    s += "\nFull hashes, sizes and before/after metadata are in report.json beside this file. The latest five complete validations and their supporting inventories are retained. No automatic code repair is performed.\n";
    s
}
fn commit(dir: &Path, current: &Snapshot, previous: Option<&Snapshot>) -> io::Result<Value> {
    commit_report(dir, current, previous, true)
}
fn inventory_signature(current:&Snapshot)->io::Result<String> {
    let identity = json!({"version":current.version,"package":current.package,"runtimes":current.runtimes,"complete":current.complete,"issues":current.issues,"registry":current.registry_hash,"files":current.entries.iter().map(|(name,e)|json!([name,e.size,e.sha256,e.kind,e.dependencies,e.dependency_evidence])).collect::<Vec<_>>()});
    Ok(hash(&encode(&identity)?))
}
fn publish_inventory(dir:&Path,id:&str,r:&Value,signature:&str,anchor:Option<&str>)->io::Result<()> {
    let latest_text=dir.join("LATEST.md");
    let mut text=tempfile::NamedTempFile::new_in(dir)?;
    writeln!(text,"Report: reports/{id}/report.md\n\n{}",markdown(r))?;
    text.as_file().sync_all()?;
    text.persist(latest_text).map_err(|error|error.error)?;
    atomic(&dir.join("latest.json"),&json!({
        "schema":1,"signature":signature,"id":id,"anchorId":anchor,"version":r["version"],
        "complete":r["complete"],"counts":r["counts"],"components":r["components"],
        "type":r["type"],"observedMs":r["observedMs"],"registryHash":r["registryHash"],
        "dependencyRevision":r["dependencyRevision"],"functionalImpact":"not_tested"
    }))
}
fn restore_report_pointer(dir:&Path,id:&str,snapshot:&Snapshot)->io::Result<()> {
    let r=read_json(&dir.join("reports").join(id).join("report.json"))?;
    publish_inventory(dir,id,&r,&inventory_signature(snapshot)?,None)
}
fn commit_report(
    dir: &Path,
    current: &Snapshot,
    previous: Option<&Snapshot>,
    promote: bool,
) -> io::Result<Value> {
    let r = report(previous, current);
    let signature = inventory_signature(current)?;
    let latest_path = dir.join("latest.json");
    let changed = if latest_path.exists() {
        read_json(&latest_path)?["signature"] != signature
    } else {
        true
    };
    if changed {
        let reports = dir.join("reports");
        workspace_service::application_paths::validate_directory_path(&reports)?;
        fs::create_dir_all(&reports)?;
        private_dir(&reports)?;
        let dest = tempfile::Builder::new()
            .prefix(&format!("{}-", current.observed_ms))
            .tempdir_in(&reports)?
            .keep();
        let id = dest.file_name().unwrap().to_string_lossy().into_owned();
        for (name, bytes) in [
            ("snapshot.json", encode_ledger_json(current)?),
            ("report.json", encode_ledger_json(&r)?),
            ("report.md", markdown(&r).into_bytes()),
        ] {
            let mut file = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(dest.join(name))?;
            file.write_all(&bytes)?;
            file.sync_all()?;
        }
        let previous_index=latest_path.is_file().then(||read_json(&latest_path)).transpose()?;
        let anchor=(r["type"]=="analysis_refresh").then(||previous_index.as_ref())
            .flatten().and_then(|v|v["anchorId"].as_str().or(v["id"].as_str()));
        publish_inventory(dir,&id,&r,&signature,anchor)?;
        crate::runtime_log::record(
            "compatibility",
            "host-update.detected",
            "recorded",
            json!({"version":current.version,"type":r["type"],"counts":r["counts"],"complete":current.complete,"functionalImpact":"not_tested","reportId":id}),
        );
    }
    // Incomplete scans are reported, but never become the removal/comparison baseline.
    if current.complete && promote {
        atomic(&dir.join("baseline.json"), current)?;
    }
    Ok(
        json!({"changed":changed,"type":r["type"],"version":current.version,"complete":current.complete,"counts":r["counts"],"reportDirectory":dir}),
    )
}
static RUN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static MONITOR: std::sync::Mutex<Option<MonitorState>> = std::sync::Mutex::new(None);
use tokio_util::sync::CancellationToken;

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Preference {
    pub(crate) enabled: bool,
    skip_prompt: bool,
}

pub(crate) fn preference() -> io::Result<Preference> {
    let path = directory()?.join("preferences.json");
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(io::Error::other),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Preference::default()),
        Err(error) => Err(error),
    }
}

struct MonitorState {
    lifetime: CancellationToken,
    enabled: Option<CancellationToken>,
}

fn monitor() -> std::sync::MutexGuard<'static, Option<MonitorState>> {
    MONITOR.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

pub(crate) fn set_preference(value: Preference) -> io::Result<Preference> {
    let mut slot = monitor();
    atomic(&directory()?.join("preferences.json"), &value)?;
    if let Some(state) = slot.as_mut() {
        match (value.enabled, state.enabled.as_ref()) {
            (true, None) => {
                let cancel = state.lifetime.child_token();
                start_check(cancel.clone());
                state.enabled = Some(cancel);
            }
            (false, Some(_)) => state.enabled.take().unwrap().cancel(),
            _ => {}
        }
    }
    Ok(value)
}

pub(crate) async fn retry() -> io::Result<Value> {
    let Some(cancel) = monitor().as_ref().and_then(|state| state.enabled.clone()) else {
        return Ok(json!({"scheduled":false,"status":"disabled"}));
    };
    let Ok(_run) = RUN.try_lock() else { return Ok(json!({"scheduled":false,"status":"busy"})); };
    run_check(true, cancel).await
}

async fn run_check(force: bool, cancel: CancellationToken) -> io::Result<Value> {
    let owner = cancel.clone();
    let inventory = tokio::task::spawn_blocking(move || observed_run(force, Some(owner), false)).await??;
    if cancel.is_cancelled() { return Ok(json!({"scheduled":true,"status":"cancelled"})); }
    if !inventory_ready(&inventory, force) {
        return Ok(json!({"scheduled":true,"status":inventory["status"],"latest":status()?}));
    }
    let validation=validation::run_enabled(validation::endpoint(), force, cancel).await?;
    Ok(json!({"scheduled":true,"status":validation["status"],"latest":status()?}))
}
fn inventory_ready(result: &Value, manual: bool) -> bool {
    match result["status"].as_str() {
        Some("complete" | "already_checked") => manual || result["type"] == "update",
        Some("version_unchanged") => manual,
        _ => false,
    }
}
pub(crate) fn prune_reports() -> io::Result<Value> {
    retention::prune_now(&directory()?)
}

pub(crate) fn run(force: bool) -> io::Result<Value> {
    observed_run(force, None, force)
}
fn observed_run(
    force: bool,
    cancel: Option<tokio_util::sync::CancellationToken>,
    force_bytes: bool,
) -> io::Result<Value> {
    let result = run_owned(force, cancel, force_bytes);
    if result.is_err() {
        if let Ok(dir) = directory() {
            let _ = atomic(
                &dir.join("status.json"),
                &json!({"status":"failed","observedMs":now(),"code":"HOST_UPDATE_SCAN","message":"The update observation failed. Previous reports and the last complete baseline were retained; no no-impact conclusion was made."}),
            );
        }
    }
    result
}
fn run_owned(
    force: bool,
    cancel: Option<tokio_util::sync::CancellationToken>,
    force_bytes: bool,
) -> io::Result<Value> {
    let dir = directory()?;
    let lock_path = dir.join("scan.lock");
    if lock_path.exists() {
        regular(&lock_path)?;
    }
    let lock = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(lock_path)?;
    if lock.try_lock().is_err() {
        return Ok(
            json!({"status":"busy","message":"HOST_UPDATE_BUSY: Another read-only scan owns the ledger."}),
        );
    }
    let previous = if dir.join("baseline.json").exists() {
        Some(
            serde_json::from_value::<Snapshot>(read_json(&dir.join("baseline.json"))?)
                .map_err(io::Error::other)?,
        )
    } else {
        None
    };
    let install = match crate::discovery::discover_codex(
        None,
        None,
        crate::discovery::ChannelPreference::Stable,
    ) {
        Ok(v) => v,
        Err(_) => {
            let value = json!({"status":"unavailable","observedMs":now(),"code":"HOST_UPDATE_DISCOVERY","message":"The trusted official package could not be discovered. Previous reports were retained; no no-impact conclusion was made."});
            atomic(&dir.join("status.json"), &value)?;
            return Ok(value);
        }
    };
    if install.source != crate::discovery::DiscoverySource::WindowsPackageManager {
        return Err(io::Error::other(
            "HOST_UPDATE_SOURCE: Only the verified official package may be inventoried.",
        ));
    }
    let runtimes = match runtime::registered() {
        Ok(packages) => packages,
        Err(error) => {
            if !force && previous.as_ref().is_some_and(|p|p.version==install.version && Some(p.package.as_str())==install.package_full_name.as_deref()) {
                return Ok(json!({"status":"unavailable","scanned":false,"code":"HOST_UPDATE_RUNTIME_DISCOVERY","reason":error.to_string()}));
            }
            let old_runtimes=previous.as_ref().map(|p|p.runtimes.as_slice()).unwrap_or_default();
            let mut current=scan::inventory_components(&install,&[],previous.as_ref(),force_bytes,cancel)?;
            current.runtimes=old_runtimes.to_vec();
            current.complete=false;
            current.issues.push(error.to_string());
            commit_report(&dir,&current,previous.as_ref(),false)?;
            let value=json!({"status":"partial","observedMs":now(),"code":"HOST_UPDATE_RUNTIME_DISCOVERY","message":error.to_string()});
            atomic(&dir.join("status.json"),&value)?;
            return Ok(value);
        }
    };
    let package=install.package_full_name.as_deref().unwrap_or_default();
    let refresh=force&&(force_bytes||previous.as_ref().is_none_or(|p|p.registry_hash!=registry_hash())
        || read_json(&dir.join("latest.json")).ok().is_some_and(|r|r["complete"]!=true)
        || read_json(&dir.join("status.json")).ok().is_some_and(|r|r["status"]=="retry_required"));
    version_gate::check_package(
        &dir,previous.as_ref(),&install.version,package,&runtimes,refresh,cancel.as_ref(),
        || {
            let snapshot=scan::inventory_components(&install,&runtimes,previous.as_ref(),force_bytes,cancel.clone())?;
            if snapshot.complete && !cancel.as_ref().is_some_and(|token|token.is_cancelled()) {
                let confirmed=crate::discovery::discover_codex(None,None,crate::discovery::ChannelPreference::Stable)
                    .map_err(|error|io::Error::other(error.to_string()))?;
                if confirmed.package_full_name!=install.package_full_name || runtime::registered()?!=runtimes {
                    return Err(io::Error::other("HOST_UPDATE_IDENTITY_CHANGED: Official package registration changed during inventory."));
                }
            }
            Ok(snapshot)
        },
    )

}
/// Existing core lifetime owns one startup observation; there is no timer. No renderer or account/plugin instance owns it.
pub(crate) struct Monitor(CancellationToken);
impl Drop for Monitor {
    fn drop(&mut self) {
        self.0.cancel();
    }
}
pub(crate) fn start(parent: tokio_util::sync::CancellationToken, endpoint: cdp_client::CdpEndpoint) -> Monitor {
    validation::set_endpoint(endpoint);
    let lifetime = parent.child_token();
    let guard = Monitor(lifetime.clone());
    let mut slot = monitor();
    if let Some(previous) = slot.take() { previous.lifetime.cancel(); }
    let enabled = preference().ok().filter(|value|value.enabled).map(|_| lifetime.child_token());
    if let Some(cancel) = enabled.clone() { start_check(cancel); }
    *slot = Some(MonitorState { lifetime, enabled });
    guard
}

fn start_check(cancel: CancellationToken) {
    tokio::spawn(async move {
        let _run = tokio::select! {
            _ = cancel.cancelled() => return,
            hold = RUN.lock() => hold,
        };
        if run_check(false, cancel.clone()).await.is_err() && !cancel.is_cancelled() {
            crate::runtime_log::record("compatibility", "host-update.validation", "failed",
                json!({"code":"HOST_UPDATE_VALIDATION","previousReportsPreserved":true}));
        }
    });
}

#[cfg(test)]
#[path = "host_updates/tests.rs"]
mod tests;
