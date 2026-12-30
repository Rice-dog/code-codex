//! Append-only compatibility evidence, independent of the inventory baseline.
use super::*;
use cdp_client::CdpEndpoint;
use std::sync::{OnceLock, RwLock};

static ENDPOINT: OnceLock<RwLock<Option<CdpEndpoint>>> = OnceLock::new();

#[derive(Clone, Copy, Debug, clap::ValueEnum)]
pub(crate) enum EdgeObservation { PageRead, ChatAccessDenied, ExtensionUnavailable }
impl EdgeObservation {
    fn result(self, process:&crate::process_guard::AttachedProcess) -> Value {
        let (status,outcome,detail)=self.classify();
        let mut result=check("host.edge-call-observation",status,"operator-observed-edge-call",detail);
        result["observation"]=json!({"outcome":outcome,"officialPid":process.pid(),"officialCreatedMs":process.created_ms(),"recordedAtMs":now()});
        result
    }
    fn classify(self) -> (&'static str,&'static str,&'static str) {
        match self {
            Self::PageRead=>("passed","page-read","The operator read a page through the dedicated Edge connection in the sampled chat."),
            Self::ChatAccessDenied=>("manual","chat-access-denied","The sampled chat did not receive authorization for the Edge connection. The cause of that authorization result is unverified."),
            Self::ExtensionUnavailable=>("issue","extension-unavailable","The operator reached browser discovery in the sampled chat, but Edge was unavailable. Component attribution is unverified."),
        }
    }
}
pub(super) fn set_endpoint(endpoint: CdpEndpoint) {
    *ENDPOINT.get_or_init(|| RwLock::new(None)).write().unwrap_or_else(std::sync::PoisonError::into_inner) = Some(endpoint);
}
pub(super) fn endpoint() -> Option<CdpEndpoint> {
    *ENDPOINT.get_or_init(|| RwLock::new(None)).read().unwrap_or_else(std::sync::PoisonError::into_inner)
}
fn engine_hash() -> String {
    static HASH: OnceLock<String> = OnceLock::new();
    HASH.get_or_init(|| hash(&[env!("CARGO_PKG_VERSION").as_bytes(), include_bytes!("validation.rs").as_slice(), include_bytes!("browser_observation.rs").as_slice(),include_bytes!("background_acceptance.rs").as_slice(),super::background_acceptance::BUNDLE.as_bytes(), include_bytes!("../early_startup.rs").as_slice(), include_bytes!("../accounts/host.rs").as_slice(), include_bytes!("../accounts/primary.rs").as_slice(), include_bytes!("../../../../packages/explorer-ui/dist/host-update-probes.js").as_slice()].concat())).clone()
}
fn id_path(dir: &Path, id: &str) -> io::Result<PathBuf> {
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b)) {
        return Err(io::Error::other("HOST_UPDATE_REPORT_ID: Invalid report identity."));
    }
    let path = dir.join("reports").join(id);
    private_dir(&path)?;
    Ok(path)
}
// A zero-delta analysis refresh must not hide the update that still needs tests.
#[cfg(test)]
fn anchor(dir: &Path) -> io::Result<(String, Value)> {
    let latest=read_json(&dir.join("latest.json"))?;
    let current=read_inventory(&id_path(dir,latest["id"].as_str().unwrap())?)?;
    anchor_from(dir,&latest,&current)
}
struct InventoryInput {
    report: Value,
    snapshot: Option<Value>,
    report_hash: String,
    snapshot_hash: String,
}
fn read_inventory(folder:&Path)->io::Result<InventoryInput>{
    let report=read_ledger_bytes(&folder.join("report.json"))?;
    let snapshot=read_ledger_bytes(&folder.join("snapshot.json"))?;
    Ok(InventoryInput{report:serde_json::from_slice(&report).map_err(io::Error::other)?,
        snapshot:serde_json::from_slice(&snapshot).ok(),report_hash:hash(&report),snapshot_hash:hash(&snapshot)})
}
fn anchor_from(dir:&Path,latest:&Value,current:&InventoryInput)->io::Result<(String,Value)> {
    let id=latest["id"].as_str().ok_or_else(||io::Error::other("HOST_UPDATE_REPORT_PENDING"))?;
    let report=&current.report;
    if report["type"]!="analysis_refresh" {return Ok((id.into(),report.clone()));}
    let matches=|candidate:&Value|candidate["version"]==report["version"] && candidate["package"]==report["package"]
        && candidate["runtimes"]==report["runtimes"] && candidate["type"]=="update";
    let selected=if let Some(anchor)=latest["anchorId"].as_str() {
        let original=read_json(&id_path(dir,anchor)?.join("report.json"))?;
        matches(&original).then(||(anchor.to_owned(),original))
    } else {
        let mut found:Option<(String,Value)>=None;
        for item in fs::read_dir(dir.join("reports"))? {
            let item=item?;
            if !item.file_type()?.is_dir(){continue;}
            let name=item.file_name().to_string_lossy().into_owned();
            let file=id_path(dir,&name)?.join("report.json");
            if let Ok(original)=read_json(&file) {
                if matches(&original)&&found.as_ref().is_none_or(|(_,old)|old["observedMs"].as_u64()<original["observedMs"].as_u64()){
                    found=Some((name,original));
                }
            }
        }
        found
    };
    let Some((anchor_id,mut original))=selected else{return Ok((id.into(),report.clone()));};
    // A second rule refresh may have no mapping changes of its own. Read the
    // effective mapping from the current inventory, keeping the original diff.
    let entries=current.snapshot.as_ref().and_then(|snapshot|snapshot["entries"].as_object());
    let mappings:BTreeMap<_,_>=report["changes"].as_array().into_iter().flatten()
        .filter_map(|c|Some((c["path"].as_str()?,c["after"].get("dependencies").unwrap_or(&c["dependencyIds"])))).collect();
    let affected:BTreeSet<_>=mappings.values().filter_map(|ids|ids.as_array()).flatten()
        .filter_map(Value::as_str).collect();
    let mut component_counts = BTreeMap::<&str,usize>::new();
    for item in original["changes"].as_array_mut().into_iter().flatten(){
        let Some(path)=item["path"].as_str() else { continue; };
        let component=component_for_path(path);
        *component_counts.entry(component).or_default()+=1;
        let current=entries.and_then(|entries|entries.get(path));
        let ids=current.and_then(|entry|entry.get("dependencies")).or_else(||mappings.get(path).copied());
        item["component"]=json!(component);
        if let Some(ids)=ids.filter(|ids|*ids!=&item["dependencyIds"]) {
            item["historicalDependencyIds"]=item["dependencyIds"].clone();
            item["historicalCategory"]=item["category"].clone();
            item["dependencyIds"]=ids.clone();
            let kind=current.map(|entry|&entry["kind"]).unwrap_or(&item["after"]["kind"]);
            item["category"]=json!(if ids.as_array().is_some_and(|ids|!ids.is_empty()) {"plugin_dependency"}
                else if kind=="resource" {"no_known_plugin_dependency"} else {"needs_review"});
        }
    }
    if !original["components"].is_object() && report["components"].is_object() {
        let mut components=report["components"].clone();
        let previous:Vec<runtime::RuntimePackage>=serde_json::from_value(original["previousRuntimes"].clone()).unwrap_or_default();
        components["runtime"]["registrationsChanged"]=json!(original["previousRuntimes"]!=original["runtimes"]);
        components["runtime"]["previouslyInventoried"]=json!(runtime::inventory_package(&previous));
        components["desktop"]["changed"]=json!(original["previousVersion"]!=original["version"]||component_counts.contains_key("desktop"));
        components["changeCounts"]=json!(component_counts);
        original["components"]=components;
    }
    original["analysisDependencyIds"]=json!(affected);
    original["complete"]=json!(original["complete"]==true && report["complete"]==true);
    Ok((anchor_id,original))
}
#[cfg(test)]
fn identity(dir:&Path,id:&str)->io::Result<Value>{
    let latest=read_json(&dir.join("latest.json"))?;
    identity_for(dir,id,&latest,&read_inventory(&id_path(dir,latest["id"].as_str().unwrap())?)?)
}
pub(super) fn legacy_anchor(dir: &Path, latest: &Value) -> io::Result<Option<String>> {
    if latest["anchorId"].is_string() || latest["type"] != "analysis_refresh" {
        return Ok(None);
    }
    let id = latest["id"].as_str().ok_or_else(|| io::Error::other("HOST_UPDATE_REPORT_PENDING"))?;
    let current = read_inventory(&id_path(dir, id)?)?;
    Ok(Some(anchor_from(dir, latest, &current)?.0))
}

fn identity_for(dir:&Path,id:&str,latest:&Value,current:&InventoryInput)->io::Result<Value>{
    let inventory_id=latest["id"].as_str().ok_or_else(||io::Error::other("HOST_UPDATE_REPORT_PENDING"))?;
    let digests=|id:&str|->io::Result<(String,String)>{
        let path=id_path(dir,id)?;
        Ok((hash(&fs::read(path.join("report.json"))?),hash(&fs::read(path.join("snapshot.json"))?)))
    };
    let (report,snapshot)=if id==inventory_id {(current.report_hash.clone(),current.snapshot_hash.clone())} else {digests(id)?};
    let (inventory_report,inventory_snapshot)=(&current.report_hash,&current.snapshot_hash);
    Ok(json!({"reportId":id,"reportSha256":report,"snapshotSha256":snapshot,"inventoryId":inventory_id,
        "inventoryReportSha256":inventory_report,"inventorySnapshotSha256":inventory_snapshot,
        "registryHash":registry_hash(),"engineHash":engine_hash()}))
}
pub(super) fn status(dir: &Path) -> io::Result<Value> {
    if !dir.join("latest.json").is_file() { return Ok(json!({"status":"pending"})); }
    let latest = read_json(&dir.join("latest.json"))?;
    let path = dir.join("validation-latest.json");
    if !path.is_file() { return Ok(json!({"status":"pending"})); }
    let mut index = read_json(&path)?;
    if index["version"] != latest["version"] { return Ok(json!({"status":"pending"})); }
    // Small status reads never re-read an inventory, load host modules or run tests.
    if index["identity"]["registryHash"] != registry_hash() || index["identity"]["engineHash"] != engine_hash() || index["identity"]["inventoryId"] != latest["id"] {
        index["status"] = json!("refresh_required");
    }
    Ok(index)
}
fn check(id: &str, status: &str, scope: &str, detail: &str) -> Value {
    json!({"id":id,"status":status,"scope":scope,"detail":detail})
}

fn primary_promotion_check(receipt: Option<Value>, host: Option<(u16, u64)>) -> Value {
    let id = "host.primary-promotion-receipt";
    let scope = "local-primary-handoff-receipt";
    let Some(receipt) = receipt else {
        return check(id, "manual", scope, "No readable primary handoff receipt is available.");
    };
    let current = host.is_some_and(|(port, created)| {
        receipt["rendererPort"] == port
            && receipt["startedAtMs"].as_u64().is_some_and(|started| started >= created)
    });
    let state = receipt["state"].as_str().unwrap_or("unknown");
    let stage = receipt["stage"].as_str().filter(|s| !s.is_empty()).unwrap_or("unknown");
    let error = receipt["errorCode"].as_str().unwrap_or("none");
    let (status, detail) = match (current, state, error) {
        (false, _, _) => ("manual", "Latest receipt could not be attributed to the current official process."),
        (true, "completed", _) => ("passed", "The real primary handoff confirmed the requested identity."),
        (true, "failed" | "mismatch", "ACCOUNT_TURN_ACTIVE" | "ACCOUNT_REQUEST_BUSY" | "ACCOUNT_PRIMARY_STALE") =>
            ("manual", "The handoff was stopped by activity or an obsolete selection."),
        (true, "failed" | "mismatch", _) | (true, "interrupted", "ACCOUNT_PRIMARY_IDENTITY_MISMATCH") =>
            ("issue", "The real primary handoff did not finish successfully."),
        _ => ("manual", "The handoff has no terminal identity confirmation."),
    };
    let mut result = check(id, status, scope, &format!("{detail} State={state}; stage={stage}; code={error}."));
    result["receipt"] = receipt;
    result
}

fn primary_attempt_history(events: &[Value], port: u16) -> Vec<Value> {
    let mut operations = BTreeMap::<&str, (&Value, Option<&Value>)>::new();
    for event in events {
        let details = &event["details"];
        let Some(id) = details["operationId"].as_str().filter(|id| {
            !id.is_empty() && id.len() <= 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
        }) else { continue; };
        if !details["rendererPort"].is_null() && details["rendererPort"] != port { continue; }
        if !matches!(event["outcome"].as_str(), Some("failed" | "mismatch" | "completed")) { continue; }
        let (last, failure) = operations.entry(id).or_insert((event, None));
        if event["time"].as_u64() > last["time"].as_u64() { *last = event; }
        if event["outcome"] != "completed"
            && failure.is_none_or(|earlier| event["time"].as_u64() > earlier["time"].as_u64())
        {
            *failure = Some(event);
        }
    }
    let mut attempts = operations.into_iter().filter_map(|(id, (last, failure))| {
        let failure = failure?;
        let details = &failure["details"];
        let stage = details["stage"].as_str().filter(|stage| stage.len() <= 64 &&
            stage.bytes().all(|b| b.is_ascii_lowercase() || b == b'-'));
        let code = details["errorCode"].as_str().filter(|code| code.len() <= 100 &&
            code.bytes().all(|b| b.is_ascii_uppercase() || b == b'_'));
        Some(json!({"operationId":id,"coreVersion":failure["coreVersion"],"failedAtMs":failure["time"],
            "stage":stage,"errorCode":code,"processAttributed":details["rendererPort"]==port,
            "runId":failure["runId"],"recoveredSameOperation":last["outcome"]=="completed"}))
    }).collect::<Vec<_>>();
    attempts.sort_unstable_by_key(|attempt| std::cmp::Reverse(attempt["failedAtMs"].as_u64()));
    attempts
}

fn browser_runtime_check(observation: Option<&browser_observation::BrowserObservation>) -> Value {
    let evidence = observation.map(browser_observation::BrowserObservation::evidence).unwrap_or_default();
    let value = |key: &str| match &evidence[key] {
        Value::Bool(true) => "observed",
        _ => "unobserved",
    };
    let detail = format!(
        "Official runtime: {}; extension host runtime: {}; desktop helper: {}; embedded browser: {}; extension sync reports installed: {}; chat access rejection in official log: {}. Actual Edge connection requires a browser operation in the current chat.",
        evidence["officialRuntime"].as_str().unwrap_or("unknown"),
        evidence["extensionHostRuntime"].as_str().unwrap_or("unknown"),
        value("desktopPipeReadyObserved"), value("embeddedBrowserReadyObserved"),
        evidence["extensionSyncInstalled"].as_bool().map_or("unknown", |installed| if installed {"yes"} else {"no"}),
        value("chatAccessGateRejectionObserved"),
    );
    let mut result = check("host.edge-connection-evidence", "manual", "official-process-log", &detail);
    result["observations"] = evidence;
    result
}
fn isolated_contract(id: &str, valid: bool, detail: &str) -> Value {
    let mut row = check(&format!("isolated.{id}"), if valid { "passed" } else { "issue" }, "local-synthetic-contract", detail);
    row["evidenceFor"] = json!(id);
    row
}

fn runtime_contracts() -> [Value; 4] {
    let package = runtime::RuntimePackage { package: "fixture".into(), version: "1".into(), root: "C:/Primary".into() };
    let matched = runtime::observed_packages(&[package], &[(1,"C:/Primary-old/codex.exe".into()), (2,"c:/primary/bin/codex.exe".into())]);
    let promotion = |port: u16, started: u64, state: &str, code: &str| {
        let row = primary_promotion_check(Some(json!({"rendererPort":port,"startedAtMs":started,"state":state,"errorCode":code})),Some((7,20)));
        row["status"].clone()
    };
    let mut browser = browser_observation::BrowserObservation::default();
    browser.observe_line(" bundled_plugin_chrome_extension_sync_decision browserExtensions=[{\"browserFamily\":\"edge\"}] isExtensionInstalled=true");
    browser.observe_line(" windows_core_runtime_component_resolved component=chrome-extension-host runtimeSource=app-package");
    let ready = browser_runtime_check(Some(&browser));
    browser.observe_line("Local browser access is unavailable for this chat");
    let denied = browser_runtime_check(Some(&browser));
    [
        isolated_contract("host.active-primary-runtime", matched == [json!({"pid":2,"package":"fixture","version":"1","image":"bin/codex.exe"})],
            "Registered child attribution includes the matching package and excludes sibling paths."),
        isolated_contract("host.primary-promotion-receipt", promotion(7,20,"completed","")=="passed"
            && promotion(8,20,"completed","")=="manual" && promotion(7,19,"completed","")=="manual"
            && promotion(7,20,"failed","ACCOUNT_TURN_ACTIVE")=="manual" && promotion(7,20,"mismatch","ACCOUNT_PRIMARY_IDENTITY_MISMATCH")=="issue",
            "Receipt classification checked success, stale process, wrong port, busy task and identity mismatch. No login changed."),
        isolated_contract("host.edge-connection-evidence", ready["observations"]["extensionSyncInstalled"]==true
            && ready["observations"]["extensionHostRuntime"]=="app-package" && ready["observations"]["chatAccessGateRejectionObserved"]==false
            && denied["observations"]["chatAccessGateRejectionObserved"]==true && ready["status"]=="manual",
            "Edge installation and access denial markers are distinguished; neither proves page access."),
        isolated_contract("host.edge-call-observation", EdgeObservation::PageRead.classify().0=="passed"
            && EdgeObservation::ChatAccessDenied.classify().0=="manual" && EdgeObservation::ExtensionUnavailable.classify().0=="issue",
            "Checked Edge read, chat denial and unavailable-extension classification only; no browser call."),
    ]
}

const COMPANION_ACTIONS: [&str;4] = ["click","complete","held","awake"];

fn probe_result(row: &Value) -> Value {
    if matches!(row["status"].as_str(),Some("passed" | "manual" | "issue"))
        && row["scope"].is_string() && row["detail"].is_string() { return row.clone(); }
    let mut pending=check(row["id"].as_str().unwrap_or_default(),"manual","unavailable","Probe error: malformed result. Business behavior remains unverified.");
    if row["evidenceFor"].is_string(){pending["evidenceFor"]=row["evidenceFor"].clone();}
    pending
}

fn summarize(report: &Value, executed: &[Value]) -> Value {
    summarize_with_registry(report, executed, registry())
}
fn affected_rules<'a>(report: &Value, registry: &'a Value) -> (bool, Vec<&'a Value>) {
    let known: BTreeSet<_> = report["changes"].as_array().into_iter().flatten().flat_map(|c| c["dependencyIds"].as_array().into_iter().flatten().filter_map(Value::as_str)).chain(report["analysisDependencyIds"].as_array().into_iter().flatten().filter_map(Value::as_str)).collect();
    let unknown = report["changes"].as_array().into_iter().flatten().any(|c| c["dependencyIds"].as_array().is_none_or(Vec::is_empty));
    let rules = registry["rules"].as_array().into_iter().flatten()
        .filter(|rule| rule["id"].as_str().is_some_and(|id| known.contains(id)))
        .collect();
    (unknown, rules)
}
fn summarize_with_registry(report: &Value, executed: &[Value], registry: Value) -> Value {
    let evidence: Vec<_> = executed.iter().filter(|c|c["evidenceFor"].is_string()).cloned().collect();
    let mut checks: Vec<_> = executed.iter().filter(|c|!c["evidenceFor"].is_string()).cloned().collect();
    let executed_by_id:BTreeMap<_,_>=executed.iter().filter_map(|check|Some((check["id"].as_str()?,check))).collect();
    let (unknown, rules) = affected_rules(report, &registry);
    let affected: BTreeSet<_> = rules.iter().filter_map(|rule| rule["id"].as_str()).collect();
    let mut features = Vec::new();
    let mut scenarios=BTreeSet::new();
    let problem_ids:BTreeSet<_>=executed.iter().filter(|check|check["status"]=="issue")
        .filter_map(|check|check["evidenceFor"].as_str().or_else(||check["id"].as_str())).collect();
    for rule in registry["rules"].as_array().into_iter().flatten() {
        let id = rule["id"].as_str().unwrap_or("");
        let auto: Vec<_> = rule["automatedChecks"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        let mut feature_checks = Vec::new();
        for requested in auto {
            if let Some(executed) = checks.iter().find(|c| c["id"] == requested) {
                feature_checks.push(executed.clone());
                feature_checks.extend(evidence.iter().filter(|c|c["evidenceFor"] == requested).cloned());
            }
            else {
                let reason=if !executed_by_id.contains_key("host.layout") {
                    "A qualified official document is required for this check."
                } else if !executed_by_id.contains_key("host.background-preview-acceptance") {
                    "No sample yet. The isolated renderer batch has not completed."
                } else {"Probe error: the completed batch returned no result for this check."};
                let missing = check(requested, "manual", "unavailable", reason);
                feature_checks.push(missing.clone());
                checks.push(missing);
            }
        }
        for (n, required) in rule["checks"].as_array().into_iter().flatten().enumerate() {
            let description=required.as_str().unwrap_or_default();
            let digest=hash(description.as_bytes());
            let scenario=format!("scenario.{}", &digest[..16]);
            scenarios.insert(scenario.clone());
            let mapping=&registry["scenarioEvidence"][digest.as_str()];
            let candidates=mapping.as_array().or_else(||mapping["checks"].as_array());
            let linked:Vec<_>=candidates.into_iter().flatten().filter_map(Value::as_str).map(|check_id| {
                if let Some(result)=executed_by_id.get(check_id){
                    json!({"id":check_id,"scope":result["scope"],"status":result["status"]})
                }else{json!({"id":check_id,"status":"not_run"})}
            }).collect();
            let evidence_status=if linked.is_empty(){"unlinked"}
                else if linked.iter().any(|check|check["status"]=="issue"){"issue"}
                else if linked.iter().all(|check|check["status"]=="passed" && mapping["requiredScope"].as_str().is_none_or(|scope|check["scope"]==scope)){"observed"}
                else{"pending"};
            let status=if evidence_status=="issue"{"issue"}
                else if mapping["complete"]==true&&evidence_status=="observed"
                {"passed"}else{"manual"};
            feature_checks.push(json!({"id":scenario,"legacyId":format!("{id}.scenario.{n}"),"status":status,
                "scope":"behavioral-acceptance","evidenceStatus":evidence_status,"detail":required,
                "reason":if linked.is_empty(){json!("No check is mapped to this scenario.")}else{rule["manualReason"].clone()},"steps":rule["manualSteps"],"evidence":linked}));
        }
        let state = if feature_checks.iter().any(|c| c["status"] == "issue") { "issue" } else if feature_checks.is_empty() || feature_checks.iter().any(|c| c["status"] != "passed") { "manual" } else { "passed" };
        features.push(json!({"id":id,"area":rule["area"].as_str().unwrap_or("Other"),"feature":rule["feature"],"affected":affected.contains(id),"status":state,"checks":feature_checks,"sourceFiles":rule["sources"],"developmentTests":rule["tests"]}));
    }
    let delta=report["changes"].as_array().into_iter().flatten();
    let comparable=report["complete"]==true && report["type"]!="baseline";
    let rules_changed=report["dependencyRevision"].is_number() && report["dependencyRevision"]!=registry["revision"];
    let added:BTreeSet<_>=delta.clone().filter(|c|comparable && c["change"]=="added")
        .filter_map(|c|Some((c["after"]["sha256"].as_str()?,c["after"]["size"].as_u64()?))).collect();
    let changes: Vec<_> = delta.map(|c| {
        let unchanged = report["complete"] == true && c["change"] == "dependency_mapping_changed" && c["before"]["sha256"].is_string() && c["before"]["sha256"] == c["after"]["sha256"] && c["before"]["size"].is_u64() && c["before"]["size"] == c["after"]["size"];
        let ids: Vec<_> = c["dependencyIds"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        let relevant:Vec<_> = features.iter().filter(|f| ids.contains(&f["id"].as_str().unwrap_or(""))).collect();
        let state = if unchanged { "no_impact" } else if relevant.iter().any(|f| f["status"] == "issue") { "issue" } else if !ids.is_empty() && !relevant.is_empty() && relevant.iter().all(|f| f["status"] == "passed") { "passed" } else { "manual" };
        let moved=c["change"]=="removed" && c["before"]["sha256"].as_str().zip(c["before"]["size"].as_u64()).is_some_and(|key|added.contains(&key));
        let basis=if report["complete"]!=true||c["change"]=="not_observed" {"Incomplete observation; removal cannot be inferred."}
            else if report["type"]=="baseline" {"First inventory; there is no prior version to compare."}
            else if rules_changed {"Rule fingerprints differ; do not infer a regression from old matches."}
            else if unchanged {"Only classification changed; size and fingerprint match."}
            else if ids.is_empty() {"Unknown dependency; impact requires review."}
            else if moved {"Identical content at a new path. Review the old matcher; use feature results for compatibility."}
            else {"Linked checks and behavioral scenarios determine this status; a partial pass cannot certify the change."};
        json!({"path":c["path"],"change":c["change"],"classification":if unchanged{"no_impact"}else{"involved"},"status":state,"component":c["component"],"dependencyIds":ids,"historicalDependencyIds":c["historicalDependencyIds"],"basis":basis})
    }).collect();
    let count = |state: &str| changes.iter().filter(|c| c["status"] == state).count();
    let counts = json!({"all":changes.len(),"noImpact":count("no_impact"),"passed":count("passed"),"issues":count("issue"),"manual":count("manual"),"manualGroups":features.iter().filter(|f|f["checks"].as_array().is_some_and(|c|c.iter().any(|c|c["status"]=="manual"))).count()+usize::from(unknown)});
    let check_counts = json!({"passed":checks.iter().filter(|c|c["status"]=="passed").count(),"issues":checks.iter().filter(|c|c["status"]=="issue").count(),"manual":checks.iter().filter(|c|c["status"]=="manual").count()});
    let evidence_counts=json!({"passed":evidence.iter().filter(|c|c["status"]=="passed").count(),"issues":evidence.iter().filter(|c|c["status"]=="issue").count(),"manual":evidence.iter().filter(|c|c["status"]=="manual").count()});
    // A contract can run even when its live surface is not mounted. Keep the original
    // result for consent, follow-up observations and scope-sensitive scenario mapping.
    let mut alternatives = Vec::new();
    let mut uncovered = Vec::new();
    let mut direct = 0usize;
    for row in &checks {
        let Some(id) = row["id"].as_str() else { continue; };
        if problem_ids.contains(id) { continue; }
        if row["status"] == "passed" { direct += 1; continue; }
        let target = format!("isolated.{id}");
        let sample = executed_by_id.get(target.as_str()).filter(|item| item["evidenceFor"]==id && item["status"]=="passed");
        let fallback = match id {
            "host.account-panel-quota" => Some("regression.account-quota-card"),
            "host.live-background-switch" => Some("background.surface-transitions"),
            _ => None,
        };
        if let Some(item) = sample.or_else(|| fallback.and_then(|key|executed_by_id.get(key)).filter(|item|item["status"]=="passed")) {
            alternatives.push(json!({"id":id,"evidence":item["id"],"scope":item["scope"]}));
        } else { uncovered.push(id); }
    }
    let compatibility = json!({"total":checks.len(),"direct":direct,"alternative":alternatives.len(),
        "issues":problem_ids.len(),"uncovered":uncovered.len()});
    json!({"compatibilityCounts":compatibility,"alternativeChecks":alternatives,"uncoveredChecks":uncovered,"changes":changes,"features":features,"automatedChecks":checks,"isolatedEvidence":evidence,"evidenceCounts":evidence_counts,"counts":counts,"checkCounts":check_counts,"problemCount":problem_ids.len(),"scenarioCount":scenarios.len(),"unknownChangesRequireReview":unknown,"coverage":"Live host reads, isolated regressions and complete behavioral acceptance have distinct evidence. Confirmed window actions record their navigation and restoration separately. Account cards may reuse cached state."})
}
fn markdown(result: &Value) -> String {
    let mut s = format!("# Official Codex compatibility validation\n\nReport: {}. Official version: {}.\n\n{} recorded changes: {} no impact, {} passed, {} found issues, {} require manual acceptance.\n\nAutomatic checks: {} passed, {} found issues, {} unavailable. Partial checks do not mean a full functional pass.\n\nRules: {}; engine: {}.\n\n{}\n\n## Executed automatic checks\n\n",result["identity"]["reportId"],result["version"],result["counts"]["all"],result["counts"]["noImpact"],result["counts"]["passed"],result["counts"]["issues"],result["counts"]["manual"],result["checkCounts"]["passed"],result["checkCounts"]["issues"],result["checkCounts"]["manual"],result["identity"]["registryHash"],result["identity"]["engineHash"],result["coverage"].as_str().unwrap_or(""));
    let totals=&result["compatibilityCounts"];
    s += &format!("Compatibility: {} direct, {} alternative, {} issues, {} untested ({} total). Alternatives do not certify live actions.\n\n",totals["direct"],totals["alternative"],totals["issues"],totals["uncovered"],totals["total"]);
    for row in result["alternativeChecks"].as_array().into_iter().flatten() {
        s += &format!("- **contract only** `{}` via `{}` ({})\n",row["id"].as_str().unwrap_or_default(),row["evidence"].as_str().unwrap_or_default(),row["scope"].as_str().unwrap_or_default());
    }
    s += "\n### Direct observations\n\n";
    for c in result["automatedChecks"].as_array().into_iter().flatten() { s += &format!("- **{}** `{}` ({}): {}\n",c["status"].as_str().unwrap_or("manual"),c["id"].as_str().unwrap_or(""),c["scope"].as_str().unwrap_or(""),c["detail"].as_str().unwrap_or("")); }
    if let Some(samples) = result["automatedChecks"].as_array().into_iter().flatten()
        .find(|check| check["id"] == "host.background-preview-acceptance")
        .and_then(|check|check["samples"].as_array()) {
        s += "\n## Background preview rendering\n\n";
        for sample in samples {
            s += &format!("- {} {}: {}. {}\n", sample["id"], sample["version"], sample["status"], sample["detail"]);
        }
    }
    if let Some(primary)=result["automatedChecks"].as_array().into_iter().flatten()
        .find(|check|check["id"]=="host.primary-promotion-receipt")
        .and_then(|check|check["historicalFailures"].as_array()).filter(|items| !items.is_empty())
    {
        s += "\n## Primary account handoff history\n\n";
        for attempt in primary {
            s += &format!("- Core {}, operation {}, stage {}, error {}, matching renderer {}, recovered in same operation {}. Runtime log {}.\n",
                attempt["coreVersion"],attempt["operationId"],attempt["stage"],attempt["errorCode"],
                attempt["processAttributed"],attempt["recoveredSameOperation"],attempt["runId"]);
        }
    }
    if let Some(toolchains)=result["components"]["runtime"]["toolchains"].as_array().filter(|items| !items.is_empty()){
        s += "\n## Primary Runtime toolchain changes\n\n";
        for group in toolchains {
            s += &format!("- {}: {} changed files, {} mapped. Package declaration {}; matching running image observed {}.\n",
                group["toolchain"],group["changedFiles"],group["mappedFiles"],group["declared"],group["matchingProcessObserved"]);
        }
    }
    if let Some(evidence)=result["isolatedEvidence"].as_array().filter(|values| !values.is_empty()){
        s += &format!("\n## Isolated evidence\n\n{} passed, {} found issues, {} unavailable. Related live checks keep their own results.\n\n",
            result["evidenceCounts"]["passed"],result["evidenceCounts"]["issues"],result["evidenceCounts"]["manual"]);
        for c in evidence {
            s += &format!("- **{}** `{}` ({}): {}\n",c["status"].as_str().unwrap_or("manual"),
                c["evidenceFor"].as_str().unwrap_or(""),c["scope"].as_str().unwrap_or(""),c["detail"].as_str().unwrap_or(""));
        }
    }
    s += "\n## Grouped behavioral acceptance and required user actions\n\n";
    let mut features:Vec<_> = result["features"].as_array().into_iter().flatten().collect();
    features.sort_by_key(|feature|feature["area"].as_str().unwrap_or("Other"));
    let mut last_area = ("", "");
    for feature in features {
        let area = feature["area"].as_str().unwrap_or("Other");
        let area = area.split_once(" / ").unwrap_or((area,""));
        if area.0 != last_area.0 {s += &format!("### {}\n\n",area.0);}
        if area!=last_area&&!area.1.is_empty() {s += &format!("#### {}\n\n",area.1);}
        last_area=area;
        s += &format!("{} {}: {}\n\n",if area.1.is_empty(){"####"}else{"#####"},feature["feature"].as_str().unwrap_or(""),feature["status"].as_str().unwrap_or("manual"));
        let mut reasons = BTreeSet::new();
        for c in feature["checks"].as_array().into_iter().flatten() {
            s += &format!("- {} `{}`: {}\n",c["status"].as_str().unwrap_or("manual"),c["id"].as_str().unwrap_or(""),c["detail"].as_str().unwrap_or(""));
            if let Some(evidence)=c["evidence"].as_array().filter(|evidence|!evidence.is_empty()){
                for item in evidence {
                    s+=&format!("  - Evidence `{}`: {} ({})\n",item["id"].as_str().unwrap_or_default(),
                        item["status"].as_str().unwrap_or("not_run"),item["scope"].as_str().unwrap_or("unavailable"));
                }
            }
            if c["status"]=="manual" && let Some(reason) = c["reason"].as_str() { reasons.insert(reason); }
        }
        for reason in reasons { s += &format!("\nWhy manual: {reason}\n"); }
        if let Some(steps) = feature["checks"].as_array().into_iter().flatten().find_map(|c| c["steps"].as_array()) {
            for (i, step) in steps.iter().enumerate() { s += &format!("\n{}. {}\n", i+1, step.as_str().unwrap_or("")); }
        }
    }
    if result["unknownChangesRequireReview"]==true { s += "\n## Unmapped changes\n\nReview the paths below as one source/dependency review. Trace changed exports, imports, call sites and consumers; add a rule and an executable check where possible, then revalidate. No source match means unknown, not harmless.\n"; }
    s += "\n## Every recorded change\n\n";
    if result["comparisonType"]=="baseline" { s+="First inventory: no previous version to compare.\n\n"; }
    if result["comparisonRegistryHash"]!=result["identity"]["registryHash"] { s+="Rules changed since the comparison snapshot. Recheck previous matches.\n\n"; }
    for c in result["changes"].as_array().into_iter().flatten() {
        s+=&format!("- {} `{}`; dependencies {}",c["status"].as_str().unwrap_or("manual"),c["path"].as_str().unwrap_or("").replace(['`','\n','\r'],"_"),c["dependencyIds"]);
        if matches!(c["change"].as_str(),Some("removed"|"not_observed")) {s+=&format!("; {}",c["basis"].as_str().unwrap_or_default());}
        s.push('\n');
    }
    s += &format!("\nObserved components: {}. Document: {}.\n",result["components"],result["observedDocument"]);
    s += "\nThe inventory baseline is not a compatibility certificate. Supporting report/snapshot bytes and the latest five complete validations are retained.\n";
    s
}
fn update_activation_check(document: &Value) -> Value {
    let id = "host.update-hot-activation";
    let unmatched = || check(id, "manual", "local-install-receipt",
        "No installation report for this Code-Codex version confirms a hot activation attempt.");
    let Some(root) = workspace_service::application_paths::install_root().ok().flatten() else {
        return unmatched();
    };
    let Ok(entries) = fs::read_dir(root.join("logs/install")) else { return unmatched(); };
    let latest = entries.filter_map(Result::ok).filter(|entry| {
        let name = entry.file_name();
        name.to_str().is_some_and(|name| name.starts_with("install-") && name.ends_with(".json"))
            && entry.file_type().is_ok_and(|kind| kind.is_file())
            && entry.metadata().is_ok_and(|meta| meta.len() <= 128 * 1024)
    }).max_by_key(|entry| entry.file_name());
    let Some(report) = latest.and_then(|entry| read_json(&entry.path()).ok()) else { return unmatched(); };
    if report["version"] != env!("CARGO_PKG_VERSION") || report["outcome"] != "passed" {
        return unmatched();
    }
    let activation = &report["activation"];
    let build: Value = serde_json::from_str(include_str!("../../../../packages/explorer-ui/dist/ui-build.json")).expect("generated UI build identity");
    match activation["outcome"].as_str() {
        Some("ready") if activation["installationCommitted"] == true
            && activation["expectedVersion"] == env!("CARGO_PKG_VERSION")
            && activation["code"] == "CC-INSTALL-ACTIVATE-005"
            && activation["buildId"] == build["buildId"]
            && matches!(activation["rendererState"].as_str(), Some("ready" | "empty" | "no-project")) =>
            if document["buildId"]==build["buildId"] && document["owner"]==env!("CARGO_PKG_VERSION") {
                check(id, "passed", "local-install-receipt", "The installer confirmed a visible file tree and connected Bridge for the same UI build observed in the current document.")
            } else {
                check(id, "manual", "local-install-receipt", "An exact-build activation receipt is available. The current document has not confirmed that UI build.")
            },
        Some("no-verified-running-target" | "official-process-running-without-verified-listener" | "official-package-required") if activation["inApp"] == true =>
            check(id, "issue", "local-install-receipt", "In-app update committed files but did not recover the initiating Codex window."),
        Some("readiness-timeout" | "process-exited" | "activation-error" | "ready") =>
            check(id, "issue", "local-install-receipt", "The files were installed, but the installer did not produce a valid current-window readiness receipt."),
        _ => unmatched(),
    }
}

pub(crate) async fn run_enabled(endpoint: Option<CdpEndpoint>, force: bool, cancel: CancellationToken) -> io::Result<Value> {
    run_validation(endpoint, force, Some(cancel), None, true).await
}

pub(crate) async fn run_with_edge_observation(endpoint: Option<CdpEndpoint>, force: bool, cancel: Option<tokio_util::sync::CancellationToken>, edge: Option<EdgeObservation>) -> io::Result<Value> {
    run_validation(endpoint, force, cancel, edge, false).await
}

async fn run_validation(endpoint: Option<CdpEndpoint>, force: bool, cancel: Option<CancellationToken>, edge: Option<EdgeObservation>, deep: bool) -> io::Result<Value> {
    let dir = directory()?;
    if !dir.join("latest.json").is_file() { return Ok(json!({"status":"pending"})); }
    let lock = fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(dir.join("validation.lock"))?;
    if lock.try_lock().is_err() { return Ok(json!({"status":"busy"})); }
    let latest=read_json(&dir.join("latest.json"))?;
    let previous=read_json(&dir.join("validation-latest.json")).ok().filter(|record|
        record["identity"]["registryHash"]==registry_hash()
            &&record["identity"]["engineHash"]==engine_hash());
    if !force && previous.as_ref().is_some_and(|record|record["identity"]["inventoryId"]==latest["id"] && record["hostObserved"]!=false
        && (!deep || record["deepBackgroundAcceptance"] == true)) { return status(&dir); }
    if cancel.as_ref().is_some_and(|c|c.is_cancelled()) { return Ok(json!({"status":"cancelled"})); }
    let current=read_inventory(&id_path(&dir,latest["id"].as_str().ok_or_else(||io::Error::other("HOST_UPDATE_REPORT_PENDING"))?)?)?;
    let (id,report)=anchor_from(&dir,&latest,&current)?;
    let identity=identity_for(&dir,&id,&latest,&current)?;
    let mut checks = vec![check("package.inventory",if report["complete"]==true{"passed"}else{"issue"},"inventory-integrity",if report["complete"]==true{"The recorded official inventory is complete. This is not functional validation."}else{"The inventory is incomplete; removed files and no-impact results cannot be certified."})];
    if report["type"] == "update" && id == latest["id"] && report["complete"] == true {
        checks.push(check("package.compatibility-anchor", "passed", "inventory-integrity",
            "The current complete inventory is itself the update being validated. No earlier anchor was substituted."));
    } else if id != latest["id"] {
        // anchor_from already qualified the update and its exact component set.
        checks.push(check("package.compatibility-anchor", "passed", "inventory-integrity",
            "The current inventory refresh retained a distinct update anchor matching the official desktop package and registered Runtime set."));
    }
    let mut launch_contract = check("isolated.host.startup-first-visible-frame",
        if crate::early_startup::presentation_contract_ok() {"passed"} else {"issue"},
        "local-synthetic-contract","The production startup classifier covers full-client composition, earlier single-corner receipts, late acquisition and missing cold-launch evidence.");
    launch_contract["evidenceFor"]=json!("host.startup-first-visible-frame");
    checks.push(launch_contract);
    let relay = crate::accounts::check_relay_header_contract();
    checks.push(check("regression.account-relay-headers", if relay {"passed"} else {"issue"}, "local-synthetic-contract", if relay {
        "The production header policy preserved official session/thread and turn state and kept them out of API routing. No account or upstream was contacted."
    } else {
        "The production header policy failed the official-routing or API-isolation fixture. Review the relay before switching accounts."
    }));
    let relay_payload = crate::accounts::check_relay_payload_contract();
    checks.push(check("regression.account-relay-payload", if relay_payload {"passed"} else {"issue"},
        "local-synthetic-contract", if relay_payload {
            "Production HTTP admission accepts transparent official requests above the projection budget and enforces the buffered and API request budgets. WebSocket retains its bounded frame and message budget. Real delivery is validated separately."
        } else {
            "Official HTTP/WebSocket and API request admission budgets no longer match the compatibility contract."
        }));
    let native_overrides = crate::accounts::startup_backend::native_server_overrides();
    let saved_selection = crate::accounts::check_saved_selection_contract();
    checks.push(check("regression.account-saved-selection", if saved_selection {"passed"} else {"issue"}, "local-synthetic-contract",
        if saved_selection {"Isolated primary changes shared additions and removals while preserving credential homes, per-owner selections and the API model catalog. No live route, vault or provider was used."}
        else {"The isolated account pool, credential origin, selection or API catalog contract failed."}));
    let native_send = native_overrides == ["-c", "thread_unload_delay_secs=0"] && crate::accounts::native_unload_config::check_contract();
    checks.push(check("regression.native-startup-send", if native_send {"passed"} else {"issue"}, "local-synthetic-contract", if native_send {
        "Managed retention respects preferences and user overrides. The production native startup arguments retain the official provider and default network endpoint. Explicit selection uses the per-conversation route. No real request or login was performed."
    } else {
        "The native startup fixture found a retention or startup configuration mismatch. Verify the official send path before enabling account routing."
    }));
    let primary_store = crate::accounts::startup_backend::primary_store_contract_ok();
    checks.push(check("regression.native-local-executor-auth", if primary_store {"passed"} else {"issue"},
        "local-synthetic-contract", if primary_store {
            "The native chat and local executor share the verified primary store selection. An explicit CLI store keeps precedence. No real registration was attempted."
        } else {
            "The native chat and local executor do not consistently use the verified primary store selection."
        }));
    let git_history = crate::bridge::git_history_contract_ok();
    checks.push(check("regression.git-history-records", if git_history {"passed"} else {"issue"},
        "local-synthetic-contract", if git_history {
            "Production history, commit metadata and changed-file parsers processed valid, empty and malformed records. No workspace or Git process was used."
        } else { "The production Git history record contract failed." }));
    let fixture = |passed| if passed { "passed" } else { "issue" };
    checks.push(check("regression.credential-selection",fixture(crate::accounts::check_credential_contract()),
        "local-synthetic-contract","Checks valid, expiring, absent and wrong-identity claims without reading a stored credential."));
    let accepts=|value:Value|crate::lan_remote::validate(&value).is_ok();
    for (id,ok) in [
        ("regression.lan-address",accepts(json!({"action":"open","code":"012345"}))
            && accepts(json!({"action":"open","code":"012345","address":"192.0.2.1"}))
            && !accepts(json!({"action":"open","code":"012345","address":"invalid"}))
            && !accepts(json!({"action":"open","code":"12"}))),
        ("regression.lan-decision",["approve","reject"].iter().all(|a|accepts(json!({"action":a,"peer":"sample-1"}))
            && !accepts(json!({"action":a,"peer":""})))),
        ("regression.lan-lifecycle",["files","disconnect","stop"].iter().all(|a|accepts(json!({"action":a}))
            && !accepts(json!({"action":a,"path":"unsupported"})))),
    ] {
        checks.push(check(id,fixture(ok),"local-synthetic-contract","LAN command validation only. No helper, peer, permission, file transfer or remote session was used."));
    }
    checks.push(check("regression.context-checkpoint", fixture(crate::accounts::check_context_checkpoint()),
        "local-synthetic-contract", "A temporary archive exercises production official/API checkpoint selection, readable handoff, unknown provenance and original-byte preservation."));
    checks.push(check("regression.context-recovery", fixture(crate::accounts::check_context_recovery()),
        "local-synthetic-contract", "Production recovery exercised exact sent-error attribution, historical isolation, clean replay input and preservation of prior request evidence."));
    checks.push(check("regression.context-companion-record", fixture(crate::accounts::check_companion_context()),
        "local-synthetic-contract", "Production companion-page qualification accepts verified metadata as quoted user context and refuses malformed or orphan records."));
    checks.push(check("regression.context-fingerprints", fixture(crate::accounts::check_context_fingerprints()),
        "local-synthetic-contract", "Production cache fingerprints cover canonical full input, checkpoint boundaries, changed instructions and exclusion of delta requests."));
    let report_version = report["version"].as_str().unwrap_or_default().to_owned();
    let report_package=report["package"].as_str().unwrap_or_default().to_owned();
    let stored=current.snapshot.as_ref().filter(|snapshot|snapshot["complete"]==true)
        .and_then(|snapshot|snapshot.get("renderer_modules")).filter(|manifest|manifest["version"]==report_version).cloned();
    let registered:Vec<runtime::RuntimePackage>=serde_json::from_value(report["runtimes"].clone()).unwrap_or_default();
    let manifest_entry=runtime::inventory_package(&registered).and_then(|package| {
        let path=format!("runtime/{}/runtime.json",package.package);
        current.snapshot.as_ref()?["entries"].get(&path)?["sha256"].as_str()
            .map(|digest|(package.clone(),digest.to_owned()))
    });
    let discovery = tokio::task::spawn_blocking(move || {
        use crate::accounts::host::{discover_installation, renderer_modules};
        let installation = discover_installation()?;
        Ok::<_, crate::accounts::AccountError>((installation.version==report_version&&installation.package_full_name.as_deref()==Some(report_package.as_str()))
            .then(||{
                let process=endpoint.and_then(|endpoint|crate::process_guard::AttachedProcess::for_listener(endpoint.port(),&installation.executable).ok());
                let active=runtime::observe_active(&registered,process.as_ref(),&installation.executable);
                let browser=process.as_ref().map(|process|browser_observation::read(&report_package,process));
                let runtime_manifest=manifest_entry.as_ref().map(|(pkg,digest)|runtime::declared_tools(pkg,digest)).unwrap_or_default();
                let history=process.as_ref().map(|process|{
                    let port=endpoint.expect("verified process has a renderer endpoint").port();
                    primary_attempt_history(&crate::runtime_log::primary_observations(process.created_ms()),port)
                }).unwrap_or_default();
                (stored.map_or_else(||renderer_modules(&installation),Ok),process,active,browser,runtime_manifest,history)
            }))
    }).await;
    let wrong_version = matches!(&discovery, Ok(Ok(None)));
    let mut verified_host=None;
    let mut active_runtime=Vec::new();
    let mut desktop_backend=None;
    let mut browser_observation=None;
    let mut runtime_manifest=Value::Null;
    let mut history=Vec::new();
    let manifest = match discovery {
        Ok(Ok(Some((Ok(manifest),process,active,browser,declared,attempts)))) => {
            verified_host=process;
            (active_runtime,desktop_backend)=active;
            browser_observation=browser;
            runtime_manifest=declared;
            history=attempts;
            let archive = manifest["archive"].as_str().unwrap_or("official archive");
            checks.push(check("package.modules","passed","actual-installed-package",&format!("Production discovery accepted the official renderer entrypoints in {archive}.")));
            manifest
        }
        Ok(Ok(None)) => {
            checks.push(check("package.modules","manual","actual-installed-package","The currently installed package differs from this report. Historical behavior cannot be validated using another version."));
            Value::Null
        }
        Ok(Ok(Some((Err(error),process,active,browser,declared,attempts)))) => {
            verified_host=process;
            (active_runtime,desktop_backend)=active;
            browser_observation=browser;
            runtime_manifest=declared;
            history=attempts;
            let status = if error.code == "ACCOUNT_HOST" { "manual" } else { "issue" };
            checks.push(check("package.modules",status,"actual-installed-package",&error.message));
            Value::Null
        }
        Ok(Err(error)) => {
            let status = if error.code == "ACCOUNT_HOST" { "manual" } else { "issue" };
            checks.push(check("package.modules",status,"actual-installed-package",&error.message));
            Value::Null
        }
        Err(_) => {
            checks.push(check("package.modules","manual","actual-installed-package","The renderer discovery worker did not complete."));
            Value::Null
        }
    };
    let mut runtime_check=check("host.active-primary-runtime",if active_runtime.is_empty(){"manual"}else{"passed"},
        "verified-official-process",if active_runtime.is_empty(){"No verified official child image matched a registered PrimaryRuntime package."}
        else{"The running official child images match the listed registered PrimaryRuntime packages."});
    if let Some(pid)=desktop_backend {
        runtime_check["desktopBackend"]=json!({"pid":pid,"image":"resources/codex.exe","distribution":"official-desktop-package"});
        if active_runtime.is_empty() {
            runtime_check["detail"]=json!("The live backend is the official desktop package's bundled codex.exe. No running child matched a registered PrimaryRuntime package.");
        }
    }
    runtime_check["processes"]=json!(active_runtime);
    runtime_check["toolchains"]=json!(runtime::impacted_tools(report["changes"].as_array().map_or(&[],Vec::as_slice),&runtime_manifest,&active_runtime));
    checks.push(check("host.running-backend", if desktop_backend.is_some() || !active_runtime.is_empty() {"passed"} else {"manual"},
        "verified-official-process", runtime_check["detail"].as_str().unwrap_or_default()));
    checks.push(runtime_check);
    checks.extend(runtime_contracts());
    let handoff_host=endpoint.zip(verified_host.as_ref()).map(|(endpoint,host)|(endpoint.port(),host.created_ms()));
    let mut primary=primary_promotion_check(crate::accounts::promotion_receipt().ok().flatten(),handoff_host);
    primary["historicalFailures"]=json!(history);
    checks.push(primary);
    let browser_check=browser_runtime_check(browser_observation.as_ref());
    if let Some(host)=verified_host.as_ref() {
        crate::runtime_log::record("compatibility","host-update.browser-runtime","observed",json!({
            "officialPid":host.pid(),"officialCreatedMs":host.created_ms(),
            "officialVersion":report["version"],"observations":browser_check["observations"]
        }));
    }
    checks.push(browser_check);
    let mut host_observed=false;
    let mut observed_document=Value::Null;
    if let Some(endpoint) = endpoint.filter(|_| !wrong_version) {
        let (status,detail)=crate::early_startup::presentation_for_process(endpoint.port(),verified_host.as_ref());
        checks.push(check("host.startup-first-visible-frame",status,"native-launch-observation",detail));
        let dependency_registry = registry();
        let background: BTreeSet<_> = dependency_registry["rules"].as_array().into_iter().flatten()
            .flat_map(|rule| rule["automatedChecks"].as_array().into_iter().flatten())
            .filter_map(Value::as_str).filter(|id| id.starts_with("background.")).collect();
        let options = json!({"version": env!("CARGO_PKG_VERSION"), "background": background});
        let expression = format!("(async()=>{{{PROBE_SOURCE};return await codeCodexHostUpdateProbe.probeHostUpdate({},{});}})()",manifest,options);
        match crate::accounts::host::evaluate(endpoint,&expression).await {
            Ok(value) if value["checks"].is_array() && value["checks"].as_array().is_some_and(|checks|checks.iter().any(|check|check["id"]!="host.document")) => {
                host_observed=true;
                observed_document=value["document"].clone();
                for c in value["checks"].as_array().into_iter().flatten().filter(|c|c["id"].is_string()) { checks.push(probe_result(c)); }
            }
            _ => checks.push(check("host.connection","manual","actual-host-read-only","The qualified official document could not be observed. Independent package and startup results are retained.")),
        }
    } else {
        let reason = if wrong_version { "The attached host cannot validate another official package version." } else { "No launch-owned official endpoint was supplied. Host checks require an attached native window." };
        checks.push(check("host.connection","manual","actual-host-read-only",reason));
    }
    if cancel.as_ref().is_some_and(|c|c.is_cancelled()) { return Ok(json!({"status":"cancelled"})); }
    checks.push(match (edge,verified_host.as_ref().filter(|_|host_observed && !observed_document.is_null())) {
        (Some(observation),Some(process))=>observation.result(process),
        (Some(_),None)=>return Err(io::Error::other("HOST_UPDATE_EDGE_OBSERVATION: A verified live document is required.")),
        (None,_)=>check("host.edge-call-observation","manual","operator-observed-edge-call","No operator observation of a dedicated Edge page call was submitted in this run."),
    });
    checks.push(update_activation_check(&observed_document));
    if host_observed {
        let (run,events)=crate::runtime_log::plugin_observations();
        let phases=plugin_phase_check(&observed_document,&checks,&run,&events);
        checks.push(phases);
        if let Some(prior) = previous.as_ref().filter(|prior| prior["hostObserved"]==true && (prior["identity"]==identity || checks.iter().any(probe_gap)))
            .and_then(|prior| prior["reportPath"].as_str())
            .and_then(|path| read_validation(&dir, path).ok()) {
            retain_live_window_results(&mut checks, &prior, &identity, &observed_document);
            if !deep && prior["identity"]==identity && !observed_document.is_null() && prior["observedDocument"] == observed_document && prior["deepBackgroundAcceptance"] == true {
                // Adding an operator receipt must not erase completed renderer samples on the same build.
                for row in ["automatedChecks", "isolatedEvidence"].iter().flat_map(|key|prior[*key].as_array().into_iter().flatten()) {
                    if (row["scope"] == "isolated-production-renderer" || row["scope"] == "local-loopback") && !checks.iter().any(|c|c["id"]==row["id"]) {
                        checks.push(row.clone());
                    }
                }
            }
        }
    }
    if deep && let Some(cancel) = cancel.as_ref() {
        let initial = publish(&dir, &report, &latest, identity.clone(), &checks, observed_document.clone(), host_observed)?;
        drop(lock);
        if host_observed && let Some(endpoint)=endpoint {
            let _=crate::accounts::host::evaluate(endpoint,"window.dispatchEvent(new Event('code-codex:validation-published'))").await;
        }
        let stream=tokio::select! {
            _=cancel.cancelled()=>return Ok(json!({"status":"cancelled"})),
            result=crate::accounts::check_relay_stream_contract()=>result,
        };
        let result = super::background_acceptance::run(cancel, force).await;
        if cancel.is_cancelled() {
            return Ok(json!({"status":"cancelled"}));
        }
        let error = result.as_ref().err().map(ToString::to_string);
        let packet = result.unwrap_or(Value::Null);
        let samples = &packet["results"];
        let expected = crate::plugin_store::compatibility_background_packages();
        let observed = samples.as_array().map_or(0, Vec::len);
        let issues = samples.as_array().into_iter().flatten().any(|sample|sample["status"]=="issue");
        let complete = complete_sample_set(&expected, samples);
        let expected = expected.len();
        let kind = if issues { "issue" } else if complete && samples.as_array().into_iter().flatten()
            .all(|sample| sample["status"]=="passed") { "passed" } else { "manual" };
        let mut outcome = check("host.background-preview-acceptance", kind, "isolated-production-renderer",
            &format!("Sampled {observed} of {expected} background packages. Package, first-frame and release outcomes are recorded per plugin."));
        if let Some(error) = error { outcome["detail"] = json!(error); }
        outcome["samples"] = samples.clone();
        outcome["complete"] = json!(complete);
        let lock = fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(dir.join("validation.lock"))?;
        if lock.try_lock().is_err() { return Ok(json!({"status":"busy","reportPath":initial["reportPath"]})); }
        let recent = status(&dir)?;
        let relative = recent["reportPath"].as_str().map(Path::new).filter(|path|
            path.components().all(|part| matches!(part,std::path::Component::Normal(_))));
        if recent["identity"] != identity { return Ok(json!({"status":"superseded"})); }
        if let Some(relative) = relative {
            let newest = read_json(&dir.join(relative).with_extension("json"))?;
            if newest["observedDocument"] != observed_document { return Ok(json!({"status":"superseded"})); }
            checks = newest["automatedChecks"].as_array().cloned().unwrap_or(checks);
            checks.extend(newest["isolatedEvidence"].as_array().into_iter().flatten().cloned());
        }
        if let Some(previous) = checks.iter_mut().find(|check| check["id"] == outcome["id"]) {
            *previous = outcome;
        } else {
            checks.push(outcome);
        }
        for (name,id) in [
            ("selector","regression.account-selector"), ("route","regression.account-route"),
            ("continuation","regression.account-continuation"), ("compact","regression.account-compact"),
            ("primary","regression.account-primary"),
            ("management","regression.account-management"), ("composer","regression.account-composer"),
            ("reset-dialog","regression.account-reset-dialog"), ("reset-errors","regression.account-reset-errors"),
        ] {
            let sample=&packet["accounts"][name];
            let status=match sample["status"].as_str(){Some("passed")=>"passed",Some("issue")=>"issue",_=>"manual"};
            checks.retain(|row|row["id"]!=id);
            checks.push(check(id,status,"isolated-production-renderer",sample["detail"].as_str().unwrap_or("Probe error: no isolated account sample was received.")));
        }
        checks.retain(|row|row["id"]!="regression.account-relay-stream");
        checks.push(check("regression.account-relay-stream",if stream {"passed"} else {"issue"},"local-loopback",
            "Production uploader with generated data: /responses above 64 MiB, /responses/compact above 128 MiB, upstream 413 and a subsequent send. In-memory WebSocket tool pair. No provider contacted."));
        let startup = &packet["startup"];
        let startup_check = check("host.startup-playback-acceptance", startup["status"].as_str().unwrap_or("manual"),
            "isolated-production-renderer", startup["detail"].as_str().unwrap_or("The isolated startup playback check did not return a result."));
        checks.retain(|result| result["id"] != startup_check["id"]);
        checks.push(startup_check);
        for action in COMPANION_ACTIONS {
            let sample=&packet["companions"][action];
            if !sample.is_object(){continue;}
            let id=format!("isolated.host.plugin-white-cat-companion.{action}");
            let mut evidence=check(&id,sample["status"].as_str().unwrap_or("manual"),"isolated-production-renderer",
                sample["detail"].as_str().unwrap_or("Probe error: no companion result."));
            evidence["evidenceFor"]=json!("host.plugin-white-cat-companion");
            checks.retain(|row|row["id"]!=id);
            checks.push(evidence);
        }
        if let Some(backgrounds) = samples.as_array() {
            for sample in backgrounds {
                let (Some(id), Some(state), Some(detail)) =
                    (sample["id"].as_str(), sample["status"].as_str(), sample["detail"].as_str()) else { continue; };
                let evidence_id = format!("isolated.background.{id}.render");
                let mut evidence = check(&evidence_id, state, "isolated-production-renderer", detail);
                evidence["evidenceFor"] = json!("host.background-preview-acceptance");
                if let Some(previous) = checks.iter_mut().find(|check| check["id"] == evidence_id) {
                    *previous = evidence;
                } else {
                    checks.push(evidence);
                }
            }
        }
        if let Some(previews) = packet["previews"].as_array() {
            for sample in previews {
                if let (Some(id), Some(state), Some(detail)) = (sample["id"].as_str(), sample["status"].as_str(), sample["detail"].as_str()) {
                    let live = format!("host.plugin-{id}");
                    let mut evidence = check(&format!("isolated.{live}.render"), state, "isolated-production-renderer", detail);
                    evidence["evidenceFor"] = json!(live);
                    checks.push(evidence);
                }
            }
        }
        let offer_dot=host_observed&&checks.iter().any(|check|check["id"].as_str().is_some_and(|id|(LIVE_WINDOW_CHECKS.contains(&id)||LIVE_WINDOW_OBSERVATIONS.contains(&id)))&&live_pending(check));
        let published=publish(&dir,&report,&latest,identity,&checks,observed_document.clone(),host_observed)?;
        drop(lock);
        if offer_dot && !cancel.is_cancelled() {
            if let (Some(endpoint),Some(path))=(endpoint,published["reportPath"].as_str()) {
                let expression=format!("(()=>{{{PROBE_SOURCE};codeCodexHostUpdateProbe.offerLiveDotCheck({});return true;}})()",
                    json!(live_consent(path,&published["identity"],&observed_document)));
                let _=crate::accounts::host::evaluate(endpoint,&expression).await;
            }
        }
        return Ok(published);
    }
    publish(&dir,&report,&latest,identity,&checks,observed_document,host_observed)
}

const PROBE_SOURCE:&str=include_str!("../../../../packages/explorer-ui/dist/host-update-probes.js");
fn complete_sample_set(expected: &BTreeSet<String>, samples: &Value) -> bool {
    let Some(rows) = samples.as_array() else {return false;};
    !expected.is_empty() && rows.len() == expected.len() && rows.iter().filter_map(|row|row["id"].as_str())
        .collect::<BTreeSet<_>>().into_iter().eq(expected.iter().map(String::as_str))
}

fn live_pending(row: &Value) -> bool {
    row["status"] == "manual" || (row["status"] == "issue" && row["scope"] == "actual-host-confirmed-action")
}

const LIVE_WINDOW_CHECKS:&[&str]=&["host.dot-tree-visibility","host.preview-titlebar-clearance","host.live-appearance-setting","host.live-background-switch"];
const LIVE_WINDOW_OBSERVATIONS:&[&str]=&[
    "host.dot-background-paint","host.dot-panels-paint","host.settings-paint",
    "host.workspace-backing-paint","host.conversation-top-paint","host.toolbar-share-paint",
    "host.market-scroll-action","host.background-hover-playback",
];
fn read_validation(dir: &Path, relative: &str) -> io::Result<Value> {
    let file = Path::new(relative).with_extension("json");
    if file.components().any(|part| !matches!(part, std::path::Component::Normal(_))) {
        return Err(io::Error::other("HOST_UPDATE_REPORT_PATH"));
    }
    read_json(&dir.join(file))
}

fn probe_gap(row:&Value)->bool {
    row["status"]=="manual" && row["detail"].as_str().is_some_and(|s|s.starts_with("Probe error:"))
}
fn retain_live_window_results(checks: &mut [Value], prior: &Value, identity: &Value, document: &Value) {
    let same_document=!document.is_null() && prior["identity"]==*identity && prior["observedDocument"]==*document;
    let previous=prior["automatedChecks"].as_array().into_iter().flatten();
    for current in checks.iter_mut().filter(|c|probe_gap(c)) {
        if previous.clone().any(|row|row["id"]==current["id"] && row["scope"]==current["scope"] && row["status"]=="passed") {
            current["detail"]=json!(format!("{} Previously measured in the same scope.",current["detail"].as_str().unwrap()));
        }
    }
    if !same_document { return; }
    for row in previous {
        let Some(id) = row["id"].as_str() else { continue; };
        if !(LIVE_WINDOW_CHECKS.contains(&id) || LIVE_WINDOW_OBSERVATIONS.contains(&id))
            || row["scope"] != "actual-host-confirmed-action"
            || !matches!(row["status"].as_str(), Some("passed" | "issue")) {
            continue;
        }
        if let Some(current) = checks.iter_mut().find(|check| check["id"] == id
            && check["status"] == "manual" && !probe_gap(check)) {
            *current = row.clone();
        }
    }
}

// A passive observation may rotate the original file out of the five retained reports.
fn live_consent(path:&str, identity:&Value, document:&Value)->String {
    format!("{path}#{}",hash(json!([identity,document]).to_string().as_bytes()))
}

pub(crate) async fn observe(scope:&str, consent_report:Option<&str>, save:bool)->io::Result<Value>{
    let Some(endpoint)=endpoint() else{return Ok(json!({"status":"unavailable"}));};
    let dir=directory()?;
    let latest=read_json(&dir.join("latest.json"))?;
    let current=status(&dir)?;
    if !matches!(current["status"].as_str(),Some("manual_required"|"issues_found"|"passed"))||current["hostObserved"]!=true {
        return Ok(json!({"status":"unchanged"}));
    }
    let relative = current["reportPath"].as_str().ok_or_else(||io::Error::other("HOST_UPDATE_REPORT_PENDING"))?;
    let mut previous = read_validation(&dir, relative)?;
    let requested: &[&str] = match scope {
        "account" => &["host.account-reset-cache","host.account-primary-receipt","host.account-continuation-receipt","host.account-compaction-receipt","host.account-reset-receipt","host.account-execution-owner","host.account-execution-route","host.account-hot-handoff"],
        "surfaces" => &["host.nav-page-header","host.nav-page-edge","host.nav-page-content","host.nav-region-paint",
            "host.toolbar-summary-paint","host.dot-onboarding-paint","host.dot-background-paint","host.dot-panels-paint"],
        "market" => &["host.market-scroll","host.background-hover-preview"],
        "live-dot" if current["deepBackgroundAcceptance"] == true => {
            let Some(consent) = consent_report else { return Ok(json!({"status":"stale_document"})); };
            let path=consent.split_once('#').map_or("", |(path,_)|path);
            if consent != live_consent(path,&current["identity"],&previous["observedDocument"]) {
                return Ok(json!({"status":"stale_document"}));
            }
            LIVE_WINDOW_CHECKS
        }
        "live-dot" => return Ok(json!({"status":"stale_document"})),
        _ => return Err(io::Error::other("HOST_UPDATE_SCOPE")),
    };
    let mut checks = previous["automatedChecks"].as_array().cloned().unwrap_or_default();
    let refreshable=|c:&Value| c["id"].as_str().is_some_and(|id| requested.contains(&id) || (scope=="live-dot" && LIVE_WINDOW_OBSERVATIONS.contains(&id)))
        && (scope=="account" || scope=="surfaces" || c["status"]=="manual" || (scope=="live-dot" && live_pending(c)));
    // A passive page sample can complete the last pending check while the confirmed action runs.
    if !(scope=="live-dot" && save) && !checks.iter().any(refreshable){
        return Ok(json!({"status":"unchanged"}));
    }
    let latest_view=if scope=="live-dot" {
        if !save {
            let ids:Vec<_>=checks.iter().filter(|c|refreshable(c)).map(|c|&c["id"]).collect();
            return Ok(json!({"status":"ready","ids":ids,"document":previous["observedDocument"]}));
        }
        // Read the finished batch from the same document. No navigation inside a bridge request.
        let expression=format!("window[Symbol.for('code-codex:compatibility-live-queue:v1')]?.receipt?.({})",json!(consent_report));
        crate::accounts::host::evaluate(endpoint,&expression).await
    } else {
        let expression=format!("(()=>{{{PROBE_SOURCE};return codeCodexHostUpdateProbe.observeHostUpdate({});}})()",json!(scope));
        crate::accounts::host::evaluate(endpoint,&expression).await
    }.map_err(|error|io::Error::other(error.message))?;
    let document=&latest_view["document"];
    if document.is_null()||document!=&previous["observedDocument"] {
        return Ok(json!({"status":"superseded"}));
    }
    let lock=fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(dir.join("validation.lock"))?;
    // Opening the market also publishes a passive observation. Queue the completed
    // action behind that writer, then merge into the latest report for this page.
    let _writer = if scope=="live-dot" {
        tokio::task::spawn_blocking(move || -> io::Result<_> {
            lock.lock()?;
            Ok(lock)
        }).await.map_err(io::Error::other)??
    } else {
        if lock.try_lock().is_err() { return Ok(json!({"status":"busy"})); }
        lock
    };
    let recent = status(&dir)?;
    if recent["reportPath"] != current["reportPath"] {
        if recent["identity"] != current["identity"] {
            return Ok(json!({"status":"superseded"}));
        }
        let newest = read_validation(&dir, recent["reportPath"].as_str().ok_or_else(||io::Error::other("HOST_UPDATE_REPORT_PENDING"))?)?;
        if newest["observedDocument"] != *document { return Ok(json!({"status":"superseded"})); }
        checks = newest["automatedChecks"].as_array().cloned().unwrap_or_default();
        previous = newest;
    }
    let mut advanced=false;
    for item in latest_view["checks"].as_array().into_iter().flatten() {
        if scope=="surfaces" && item["status"]=="manual" {continue;}
        if scope=="surfaces" && checks.iter().any(|c| c["id"]==item["id"] && (c["status"]=="issue" || (c["scope"]=="actual-host-confirmed-action" && c["status"]=="passed"))) {continue;}
        if item["status"]=="manual" && scope=="market" && !probe_gap(item){continue;}
        if let Some(check)=checks.iter_mut().find(|c| c["id"]==item["id"] && *c!=item &&
            (refreshable(c) || (scope=="live-dot" && item["status"]!="manual" && c["scope"]=="actual-host-read-only" &&
                c["id"].as_str().is_some_and(|id| LIVE_WINDOW_CHECKS.contains(&id)||LIVE_WINDOW_OBSERVATIONS.contains(&id))))){
            if check["status"]=="issue" && item["status"]=="manual" {continue;}
            *check=probe_result(item);
            advanced=true;
        }
    }
    let mut result = if advanced {
        checks.extend(previous["isolatedEvidence"].as_array().into_iter().flatten().cloned());
        let inventory=read_inventory(&id_path(&dir,latest["id"].as_str().ok_or_else(||io::Error::other("HOST_UPDATE_REPORT_PENDING"))?)?)?;
        let (_,report)=anchor_from(&dir,&latest,&inventory)?;
        publish(&dir,&report,&latest,previous["identity"].clone(),&checks,document.clone(),true)?
    } else { json!({"status":"unchanged"}) };
    if scope=="live-dot" {
        let total = latest_view["requested"].as_array().map_or(0,Vec::len);
        let rows = latest_view["checks"].as_array().into_iter().flatten()
            .filter(|row|latest_view["requested"].as_array().is_some_and(|ids|ids.contains(&row["id"])));
        let checked = rows.clone().filter(|row| row["status"]=="passed" || row["status"]=="issue").count();
        let outcome = if checked == 0 { if latest_view["checks"].as_array().is_some_and(Vec::is_empty) { "not_started" } else { "manual" } }
            else if rows.into_iter().any(|row| row["status"]=="issue") { "issue" }
            else if checked == total { "passed" } else { "manual" };
        result["liveOutcome"]=json!(outcome);
        result["liveChecked"]=json!(checked);
        result["liveTotal"]=json!(total);
        crate::runtime_log::record("compatibility","host-update.live",outcome,
            json!({"checked":checked,"requested":total,"reportStatus":result["status"]}));
    }
    Ok(result)
}
fn publish(dir:&Path,report:&Value,latest:&Value,identity:Value,checks:&[Value],document:Value,host_observed:bool)->io::Result<Value>{
    let id=identity["reportId"].as_str().ok_or_else(||io::Error::other("HOST_UPDATE_REPORT_PENDING"))?.to_owned();
    let report_dir=id_path(dir,&id)?;
    let mut result=summarize(report,checks);
    result["schema"]=json!(2);
    result["identity"]=identity;
    result["version"]=report["version"].clone();
    result["inventoryRegistryHash"]=latest["registryHash"].clone();
    result["inventoryType"]=latest["type"].clone();
    result["comparisonRegistryHash"]=report["registryHash"].clone();
    result["comparisonType"]=report["type"].clone();
    result["components"]=report["components"].clone();
    if let Some(runtime)=checks.iter().find(|check|check["id"]=="host.active-primary-runtime") {
        if let Some(processes)=runtime["processes"].as_array().filter(|processes|!processes.is_empty()){
            result["components"]["runtime"]["active"]=json!(processes);
        }
        result["components"]["runtime"]["toolchains"]=runtime["toolchains"].clone();
        if let Some(desktop_backend)=runtime.get("desktopBackend"){
            result["components"]["runtime"]["desktopBackend"]=desktop_backend.clone();
        }
    }
    result["hostObserved"]=json!(host_observed);
    let deep = checks.iter().any(|check| check["id"]=="host.background-preview-acceptance" && check["complete"]==true);
    result["deepBackgroundAcceptance"]=json!(deep);
    result["observedDocument"]=document;
    result["observedMs"]=json!(now());
    result["status"]=json!(if result["problemCount"].as_u64().unwrap_or(0)>0{"issues_found"}
        else if result["counts"]["manualGroups"].as_u64().unwrap_or(0)>0||result["checkCounts"]["manual"].as_u64().unwrap_or(0)>0{"manual_required"}
        else{"passed"});
    let runs=report_dir.join("validations");
    fs::create_dir_all(&runs)?;
    private_dir(&runs)?;
    let dest=tempfile::Builder::new().prefix(&format!("{}-",now())).tempdir_in(&runs)?.keep();
    let text=markdown(&result);
    for (name,bytes) in [("validation.json",encode_ledger_json(&result)?),("validation.md",text.into_bytes())]{
        let mut file=fs::OpenOptions::new().write(true).create_new(true).open(dest.join(name))?;
        file.write_all(&bytes)?;
        file.sync_all()?;
    }
    let relative=format!("reports/{id}/validations/{}",dest.file_name().unwrap().to_string_lossy());
    let index=json!({"indexSchema":3,"status":result["status"],"hostObserved":host_observed,"problemCount":result["problemCount"],
        "deepBackgroundAcceptance":deep,
        "scenarioCount":result["scenarioCount"],"identity":result["identity"],"version":result["version"],
        "observedMs":result["observedMs"],"counts":result["counts"],"checkCounts":result["checkCounts"],
        "compatibilityCounts":result["compatibilityCounts"],"evidenceCounts":result["evidenceCounts"],"reportPath":format!("{relative}/validation.md")});
    let scan_lock=fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(dir.join("scan.lock"))?;
    if scan_lock.try_lock().is_err() || read_json(&dir.join("latest.json"))?["id"]!=latest["id"] {
        return Ok(json!({"status":"superseded","reportPath":index["reportPath"]}));
    }
    let previous=read_json(&dir.join("validation-latest.json")).ok();
    let previous_live=previous.as_ref().is_some_and(|saved|saved["identity"]==index["identity"]&&saved["hostObserved"]==true);
    if host_observed||!previous_live { publish_index(dir,&index,previous.as_ref())?; }
    if let Err(error) = super::retention::prune(dir) {
        crate::runtime_log::record("compatibility", "host-update.retention", "failed",
            json!({"error":error.to_string()}));
    }
    crate::runtime_log::record("compatibility","host-update.validation",index["status"].as_str().unwrap_or_default(),
        json!({"reportId":id,"counts":index["counts"],"checkCounts":index["checkCounts"],"registryHash":registry_hash(),"engineHash":engine_hash()}));
    Ok(index)
}

#[cfg(test)]
#[path="validation_tests.rs"]
mod tests;

fn publish_index(dir:&Path,index:&Value,previous:Option<&Value>)->io::Result<()> {
    if previous.is_none_or(|saved|saved["indexSchema"]!=3) {
        let mut entry=tempfile::NamedTempFile::new_in(dir)?;
        writeln!(entry,"[Current validation index](validation-latest.json)\n\nOpen the reportPath in the index for the latest full Markdown report.")?;
        entry.persist(dir.join("VALIDATION.md")).map_err(|error|error.error)?;
    }
    atomic(&dir.join("validation-latest.json"),index)
}

fn plugin_phase_check(document:&Value,checks:&[Value],run:&str,events:&[Value])->Value {
    let known=crate::plugin_store::catalog().unwrap_or_default();
    let versions:BTreeMap<_,_>=known.iter().map(|package|(package.id.as_str(),package.version.as_str())).collect();
    let loaded:BTreeSet<_>=checks.iter().find(|check|check["id"]=="host.plugin-package-registration")
        .and_then(|check|check["packages"].as_array()).into_iter().flatten().filter_map(Value::as_str).collect();
    let mut receipts=BTreeMap::new();
    for event in events {
        let details=&event["details"];
        let Some(id)=details["id"].as_str() else{continue;};
        let Some(version)=versions.get(id).copied() else{continue;};
        let source=event["source"].as_str().unwrap_or_default();
        let action=event["action"].as_str().unwrap_or_default();
        let outcome=event["outcome"].as_str().unwrap_or_default();
        let stage=match(source,action,outcome){
            ("plugin-package","download","passed") if details["cached"]!=true=>"download",
            ("plugin-package","download","passed")=>"cached-package",
            ("plugin-package"|"background-package","load","passed")=>"registration",
            ("background","isolated first frame","ready")=>"first-frame",
            ("background","worker disposal","unconfirmed")=>"worker-release",
            ("background","resource release","failed")=>"worker-release",
            ("background","render"|"release"|"rollback","passed"|"failed")=>action,
            _=>continue,
        };
        let native=matches!(stage,"download"|"cached-package");
        if !native && details["observedAt"].as_f64().unwrap_or_default()<document["documentStartedAt"].as_f64().unwrap_or(f64::INFINITY) {
            continue;
        }
        let version_matches=details["version"].as_str().map_or_else(
            || !native&&loaded.contains(format!("{id}@{version}").as_str()),
            |observed|observed==version);
        if !version_matches {continue;}
        receipts.insert((id,stage),json!({"id":id,"version":version,"stage":stage,"outcome":outcome,
            "run":run,"sequence":event["sequence"],"observedMs":event["time"]}));
    }
    let failed = receipts.values().any(|receipt|receipt["outcome"]=="failed");
    let mut result=check("host.plugin-phase-observation",if failed {"issue"}else if receipts.is_empty() || receipts.values().any(|receipt|receipt["outcome"]=="unconfirmed"){"manual"}else{"passed"},"runtime-receipts",
        if receipts.is_empty(){"No current matching plugin operation receipt is available."}
        else{"Matching plugin operation receipts are listed per package and stage. Unobserved stages retain their own acceptance scope."});
    result["receipts"]=json!(receipts.into_values().collect::<Vec<_>>());
    result
}
