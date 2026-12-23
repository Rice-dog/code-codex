use super::*;

#[test]
fn scheduled_context_probes_use_the_production_contracts() {
    assert!(crate::accounts::check_context_checkpoint(), "official checkpoint");
    assert!(crate::accounts::check_companion_context(), "companion context");
    assert!(crate::accounts::check_context_recovery(), "reasoning recovery");
    assert!(crate::accounts::check_context_fingerprints(), "canonical fingerprints");
}

#[test]
fn live_window_results_survive_same_document_recheck() {
    let id = "host.live-appearance-setting";
    let identity = json!({"reportId":"report-a", "engineHash":"current"});
    let document = json!({"timeOrigin":123, "buildId":"current"});
    let prior = json!({"identity":identity,"observedDocument":document,"automatedChecks":[
        check(id, "passed", "actual-host-confirmed-action", "Settings restored."),
        check("host.market-scroll", "passed", "actual-host-observation", "Only observed."),
        check("host.live-background-switch", "passed", "actual-host-confirmed-action", "Background restored."),
    ]});
    let mut rows = vec![check(id,"manual","actual-host-observation","Not opened."),
        check("host.market-scroll","manual","actual-host-observation","Not opened."),
        check("host.live-background-switch","issue","actual-host-observation","New issue.")];
    retain_live_window_results(&mut rows,&prior,&identity,&json!({"timeOrigin":456}));
    assert_eq!(rows[0]["status"],"manual");
    retain_live_window_results(&mut rows,&prior,&json!({"reportId":"report-b"}),&document);
    assert_eq!(rows[0]["status"],"manual");
    retain_live_window_results(&mut rows,&prior,&identity,&document);
    assert_eq!(rows[0]["status"],"passed");
    assert_eq!(rows[1]["status"],"manual");
    assert_eq!(rows[2]["status"],"issue");
    let mut gap=[check(id,"manual","actual-host-confirmed-action","Probe error: missing target.")];
    retain_live_window_results(&mut gap,&prior,&identity,&document);
    assert_eq!(gap[0]["status"],"manual");
    assert!(gap[0]["detail"].as_str().unwrap().contains("Previously measured"));
}

#[test]
fn primary_history_preserves_failure_after_retry_and_marks_old_unattributed_logs() {
    let event=|time:u64,id:&str,port:Option<u16>,outcome:&str| json!({
        "time":time,"outcome":outcome,"coreVersion":"0.6.123","runId":"2000-10",
        "details":{"operationId":id,"rendererPort":port,"stage":"target-verify","errorCode":"ACCOUNT_PRIMARY_STORE_MISMATCH"}
    });
    let events=vec![event(2,"aa",Some(9010),"failed"),event(3,"bb",Some(9010),"completed"),
        event(1,"cc",None,"failed"),event(5,"dd",Some(9020),"failed")];
    let history=primary_attempt_history(&events,9010);
    assert_eq!(history.len(),2);
    assert_eq!(history[0]["errorCode"],"ACCOUNT_PRIMARY_STORE_MISMATCH");
    assert_eq!(history[0]["recoveredSameOperation"],false);
    assert_eq!(history[1]["processAttributed"],false);
    let mut recovered=events;
    recovered.push(event(7,"aa",Some(9010),"completed"));
    assert_eq!(primary_attempt_history(&recovered,9010)[0]["recoveredSameOperation"],true);
}

#[test]
fn runtime_summary_keeps_observation_distinct_from_declaration_and_mappings() {
    let changes=vec![
        json!({"path":"runtime/pkg/dependencies/node/bin/node.exe","dependencyIds":["startup-route"],"change":"modified"}),
        json!({"path":"runtime/pkg/dependencies/node/cache/a.js","dependencyIds":[],"change":"added"}),
        json!({"path":"runtime/pkg/dependencies/native/git/bin/git.exe","change":"modified"}),
        json!({"path":"runtime/pkg/dependencies/native/git/bin/readme","change":"dependency_mapping_changed"}),
    ];
    let groups=runtime::impacted_tools(&changes,&json!({"nodeVersion":"24.0.0","nativeDependencies":["git"]}),
        &[json!({"image":"dependencies/node/bin/node.exe"})]);
    assert_eq!(groups[0]["toolchain"],"git");
    assert_eq!(groups[0]["changedFiles"],1);
    assert_eq!(groups[0]["declared"],true);
    assert_eq!(groups[0]["matchingProcessObserved"],false);
    assert_eq!(groups[1]["changedFiles"],2);
    assert_eq!(groups[1]["mappedFiles"],1);
    assert_eq!(groups[1]["matchingProcessObserved"],true);
}

#[test]
fn primary_handoff_reports_real_failure_and_ignores_unrelated_receipts() {
    let receipt = json!({"rendererPort":59360,"startedAtMs":2000,"state":"failed",
        "stage":"restart-profile-prepare","errorCode":"ACCOUNT_PRIMARY_STORE_MISMATCH"});
    assert_eq!(primary_promotion_check(Some(receipt.clone()),Some((59360,1000)))["status"],"issue");
    assert_eq!(primary_promotion_check(Some(receipt.clone()),Some((59361,1000)))["status"],"manual");
    assert_eq!(primary_promotion_check(Some(receipt),Some((59360,3000)))["status"],"manual");
    let completed=json!({"rendererPort":59360,"startedAtMs":2000,"state":"completed","stage":"identity-confirm"});
    assert_eq!(primary_promotion_check(Some(completed),Some((59360,1000)))["status"],"passed");
    let interrupted=json!({"rendererPort":59360,"startedAtMs":2000,"state":"interrupted","stage":"internal-switch"});
    assert_eq!(primary_promotion_check(Some(interrupted),Some((59360,1000)))["status"],"manual");
}
fn fixture() -> Value { json!({"complete":true,"changes":[
 {"path":"same.js","change":"dependency_mapping_changed","before":{"sha256":"same","size":1024,"kind":"code"},"after":{"sha256":"same","size":1024,"kind":"code"},"dependencyIds":["ok"]},
 {"path":"ok.js","dependencyIds":["ok"]},
 {"path":"bad.js","dependencyIds":["bad"]},
 {"path":"partial.js","dependencyIds":["partial"]},
 {"path":"unknown.js","dependencyIds":[]}
 ]}) }
fn registry_fixture() -> Value { json!({"rules":[
 {"id":"ok","automatedChecks":["ok-check"],"checks":[]},
 {"id":"bad","automatedChecks":["bad-check"],"checks":[]},
 {"id":"partial","automatedChecks":["ok-check"],"checks":["A real provider/tool turn needs deliberate execution."],"manualReason":"Provider use is not executed in an active conversation.","manualSteps":["Use a disposable task and confirm exactly one tool call."]}
 ]}) }
fn checks() -> Vec<Value> { vec![check("ok-check","passed","fixture","pass"),check("bad-check","issue","fixture","fail")] }
#[test]
fn four_way_results_are_distinct_and_sum_to_every_change() {
 let r=summarize_with_registry(&fixture(),&checks(),registry_fixture());
 assert_eq!(r["counts"]["all"],5);assert_eq!(r["counts"]["noImpact"],1);assert_eq!(r["counts"]["passed"],1);assert_eq!(r["counts"]["issues"],1);assert_eq!(r["counts"]["manual"],2);
 assert_eq!(r["changes"][4]["classification"],"involved");
 assert_eq!(r["checkCounts"]["passed"],1);assert_eq!(r["checkCounts"]["issues"],1);
}
#[test]
fn partial_pass_never_becomes_a_full_feature_or_change_pass() {
 let r=summarize_with_registry(&fixture(),&checks(),registry_fixture());
 assert_eq!(r["changes"][3]["status"],"manual");
 let partial=r["features"].as_array().unwrap().iter().find(|f|f["id"]=="partial").unwrap();
 assert_eq!(partial["checks"][0]["status"],"passed");assert_eq!(partial["checks"][1]["status"],"manual");
 assert!(markdown(&r).contains("disposable task"));assert!(markdown(&r).contains("Why manual"));
}
#[test]
fn scenario_evidence_reports_missing_failed_and_exact_completed_checks() {
    let mut registry=registry_fixture();
    let id=hash(b"A real provider/tool turn needs deliberate execution.");
    registry["scenarioEvidence"]=json!({(id):{"checks":["provider-turn"],"complete":true}});
    for (events,expected,scenario_state) in [
        (Vec::new(),"pending","manual"),
        (vec![check("provider-turn","issue","fixture","failed")],"issue","issue"),
        (vec![check("provider-turn","passed","fixture","completed")],"observed","passed"),
    ] {
        let result=summarize_with_registry(&fixture(),&events,registry.clone());
        let scenario=&result["features"][2]["checks"][1];
        assert_eq!(scenario["status"],scenario_state);
        assert_eq!(scenario["evidenceStatus"],expected);
    }
}

#[test]
fn probe_gaps_do_not_certify_business_or_turn_renames_into_failures() {
    let mut data=registry_fixture();
    let id=hash(b"A real provider/tool turn needs deliberate execution.");
    data["scenarioEvidence"]=json!({(id):{"checks":["ok-check"],"complete":true,"requiredScope":"live"}});
    let mut report=fixture();
    report["changes"]=json!([
        {"path":"old","change":"removed","before":{"sha256":"abc","size":7},"dependencyIds":["ok"]},
        {"path":"new","change":"added","after":{"sha256":"abc","size":7},"dependencyIds":["ok"]}
    ]);
    let rows=[check("ok-check","passed","fixture","ok"),check("host.layout","passed","actual-host-read-only","mounted"),check("host.background-preview-acceptance","passed","isolated-production-renderer","done")];
    let result=summarize_with_registry(&report,&rows,data);
    assert_eq!(result["changes"][0]["status"],"passed");
    assert!(result["changes"][0]["basis"].as_str().unwrap().contains("new path"));
    assert_eq!(result["features"][2]["checks"][1]["evidenceStatus"],"pending");
    let gap=&result["features"][1]["checks"][0];
    assert_eq!(gap["status"],"manual");
    assert!(gap["detail"].as_str().unwrap().starts_with("Probe error:"));
    assert_eq!(probe_result(&json!({"id":"ok-check","status":"passed"}))["status"],"manual");
}
#[test]
fn validation_pointer_keeps_previous_index_when_initial_publication_cannot_finish() {
    let dir=tempfile::tempdir().unwrap();
    let path=dir.path().join("validation-latest.json");
    let previous=json!({"reportPath":"old"});
    atomic(&path,&previous).unwrap();
    fs::create_dir(dir.path().join("VALIDATION.md")).unwrap();
    let next=json!({"indexSchema":3,"reportPath":"new"});
    assert!(publish_index(dir.path(),&next,Some(&previous)).is_err());
    assert_eq!(read_json(&path).unwrap(),previous);
    fs::remove_dir(dir.path().join("VALIDATION.md")).unwrap();
    publish_index(dir.path(),&next,Some(&previous)).unwrap();
    assert_eq!(read_json(&path).unwrap(),next);
    assert!(fs::read_to_string(dir.path().join("VALIDATION.md")).unwrap().contains("validation-latest.json"));
}

#[test]
fn ledger_rejects_json_beyond_its_read_budget() {
    let oversized="x".repeat(MAX_LEDGER_JSON);
    assert!(encode_ledger_json(&oversized).is_err());
    let folder=tempfile::tempdir().unwrap();
    let path=folder.path().join("oversized.json");
    fs::File::create(&path).unwrap().set_len((MAX_LEDGER_JSON+1) as u64).unwrap();
    assert!(read_json(&path).is_err());
}

#[test]
fn plugin_phase_receipts_use_the_installed_version_and_current_document() {
    let known=crate::plugin_store::catalog().unwrap().remove(0);
    let id=known.id;
    let events=vec![
        json!({"source":"background","action":"render","outcome":"passed","sequence":1,"details":{"id":id,"version":known.version,"observedAt":50}}),
        json!({"source":"background","action":"render","outcome":"passed","sequence":2,"details":{"id":id,"version":"old","observedAt":150}}),
        json!({"source":"background","action":"render","outcome":"passed","sequence":3,"details":{"id":id,"version":known.version,"observedAt":150}}),
        json!({"source":"background","action":"release","outcome":"passed","sequence":4,"details":{"id":id,"version":known.version,"observedAt":151}}),
    ];
    let observed=plugin_phase_check(&json!({"documentStartedAt":100}),&[],"run",&events);
    let receipts=observed["receipts"].as_array().unwrap();
    assert_eq!(receipts.len(),2);
    assert_eq!(receipts[0]["sequence"],4);
    assert_eq!(receipts[1]["sequence"],3);
}
#[test]
fn unexecuted_automatic_check_is_manual_and_is_not_claimed_passed() {
 let r=summarize_with_registry(&fixture(),&[],registry_fixture());
 assert_eq!(r["counts"]["passed"],0);assert_eq!(r["counts"]["issues"],0);assert_eq!(r["checkCounts"]["manual"],2);
}
#[test]
fn isolated_evidence_is_linked_without_overwriting_live_status() {
 let input = [
    check("ok-check","manual","actual-host-read-only","Panel closed"),
    json!({"id":"isolated.ok-check","evidenceFor":"ok-check","status":"passed","scope":"isolated-mounted-regression","detail":"Surface passed in the test document"}),
    check("bad-check","passed","actual-host-read-only","Visible control"),
    json!({"id":"isolated.bad-check","evidenceFor":"bad-check","status":"issue","scope":"isolated-mounted-regression","detail":"Isolated opacity failed"}),
 ];
 let result=summarize_with_registry(&fixture(),&input,registry_fixture());
 assert_eq!(result["checkCounts"],json!({"passed":1,"issues":0,"manual":1}));
 assert_eq!(result["evidenceCounts"],json!({"passed":1,"issues":1,"manual":0}));
 assert_eq!(result["features"][0]["status"],"manual");
 assert_eq!(result["features"][1]["status"],"issue");
 assert!(markdown(&result).contains("## Isolated evidence"));
}
#[test]
fn incomplete_inventory_cannot_prove_a_mapping_only_no_impact() {
 let mut input=fixture();input["complete"]=json!(false);
 let r=summarize_with_registry(&input,&checks(),registry_fixture());assert_eq!(r["counts"]["noImpact"],0);
}
#[test]
fn unknown_resource_and_unknown_code_are_not_harmless() {
 let r=summarize_with_registry(&json!({"complete":true,"changes":[{"path":"image.png","category":"no_known_plugin_dependency","dependencyIds":[]},{"path":"new.js","dependencyIds":[]}]}),&checks(),registry_fixture());
 assert_eq!(r["counts"]["manual"],2);assert_eq!(r["counts"]["noImpact"],0);assert_eq!(r["features"].as_array().unwrap().len(),3);
 assert_eq!(r["unknownChangesRequireReview"],true);
 assert!(r["features"].as_array().unwrap().iter().all(|feature|feature["affected"]==false));
}
#[test]
fn complete_feature_coverage_does_not_depend_on_reported_file_matches() {
 let r=summarize_with_registry(&json!({"complete":true,"changes":[{"path":"ok.js","dependencyIds":["ok"]}]}),&checks(),registry_fixture());
 assert_eq!(r["changes"][0]["status"],"passed");
 let features=r["features"].as_array().unwrap();
 assert_eq!(features.len(),3);
 assert_eq!(features[0]["affected"],true);
 assert_eq!(features[1]["affected"],false);
 assert_eq!(features[1]["status"],"issue");
 assert_eq!(features[2]["checks"][1]["status"],"manual");
}
fn report_dir(dir:&Path,id:&str,kind:&str,time:u64)->PathBuf {
 let p=dir.join("reports").join(id);fs::create_dir_all(&p).unwrap();
 atomic(&p.join("report.json"),&json!({"version":"new","package":"official","type":kind,"observedMs":time,"complete":true})).unwrap();
 fs::write(p.join("snapshot.json"),b"snapshot").unwrap();p
}
#[test]
fn refresh_retains_the_last_real_update_and_all_original_bytes() {
 let d=tempfile::tempdir().unwrap();let p=report_dir(d.path(),"original","update",1);let before=fs::read(p.join("report.json")).unwrap();
 report_dir(d.path(),"refresh","analysis_refresh",2);atomic(&d.path().join("latest.json"),&json!({"id":"refresh"})).unwrap();
 assert_eq!(anchor(d.path()).unwrap().0,"original");assert_eq!(fs::read(p.join("report.json")).unwrap(),before);
 let a=identity(d.path(),"original").unwrap();assert_eq!(a["reportSha256"],hash(&before));
 fs::write(p.join("report.json"),b"changed").unwrap();assert_ne!(identity(d.path(),"original").unwrap(),a);
}
#[test]
fn stale_engine_rules_and_version_are_separate_from_inventory_freshness() {
 let d=tempfile::tempdir().unwrap();atomic(&d.path().join("latest.json"),&json!({"version":"new"})).unwrap();
 assert_eq!(status(d.path()).unwrap()["status"],"pending");
 let mut index=json!({"status":"manual_required","version":"new","identity":{"registryHash":registry_hash(),"engineHash":engine_hash(),"inventoryId":null}});
 atomic(&d.path().join("validation-latest.json"),&index).unwrap();assert_eq!(status(d.path()).unwrap()["status"],"manual_required");
 index["identity"]["engineHash"]=json!("old");atomic(&d.path().join("validation-latest.json"),&index).unwrap();assert_eq!(status(d.path()).unwrap()["status"],"refresh_required");
 index["identity"]["engineHash"]=json!(engine_hash());index["identity"]["registryHash"]=json!("old");atomic(&d.path().join("validation-latest.json"),&index).unwrap();assert_eq!(status(d.path()).unwrap()["status"],"refresh_required");
 index["version"]=json!("another");atomic(&d.path().join("validation-latest.json"),&index).unwrap();assert_eq!(status(d.path()).unwrap()["status"],"pending");
}
#[test]
fn registry_check_references_resolve_and_manual_steps_are_concrete() {
    let native = include_str!("validation.rs");
    let browser = include_str!("../../../../packages/explorer-ui/src/host-update-probes.ts");
    let background = include_str!("../../../../packages/explorer-ui/src/host-update-background.ts");
    let accounts = include_str!("../../../../packages/explorer-ui/src/host-account-acceptance.ts");
    let builder = include_str!("../../../../scripts/build-host-update-probes.mjs");
    let data=registry();
    let rules=data["rules"].as_array().unwrap();
    let descriptions:BTreeSet<_>=rules.iter().flat_map(|r|r["checks"].as_array().unwrap()).map(|v|hash(v.as_str().unwrap().as_bytes())).collect();
    let ids:BTreeSet<_>=rules.iter().flat_map(|r|r["automatedChecks"].as_array().unwrap()).map(|v|v.as_str().unwrap()).collect();
    let backgrounds=crate::plugin_store::compatibility_background_packages();
    for (digest,mapping) in data["scenarioEvidence"].as_object().unwrap() {
        assert!(descriptions.contains(digest),"Orphaned scenario: {digest}");
        let linked=mapping.as_array().or_else(||mapping["checks"].as_array()).unwrap();
        assert!(!linked.is_empty());
        for link in linked {
            let id=link.as_str().unwrap();
            let isolated=id.strip_prefix("isolated.host.").is_some_and(|suffix| {
                let parent=suffix.strip_suffix(".render").unwrap_or(suffix);
                ids.contains(format!("host.{parent}").as_str()) || suffix.strip_prefix("plugin-white-cat-companion.").is_some_and(|name|COMPANION_ACTIONS.contains(&name))
            });
            assert!(ids.contains(id) || isolated || id.strip_prefix("isolated.background.").and_then(|s|s.strip_suffix(".render")).is_some_and(|name|backgrounds.contains(name)),"Unresolved evidence: {id}");
        }
    }
    for rule in rules {
        let automatic = rule["automatedChecks"].as_array().unwrap();
        assert!(!automatic.is_empty());
        for id in automatic {
            let id = id.as_str().unwrap();
            let browser_call = format!("add('{id}',");
            assert!(native.contains(&format!("check(\"{id}\",")) || browser.contains(&browser_call)
                || native.contains(&format!("let id = \"{id}\";"))
                || browser.contains(&format!("inspect('{id}',"))
                || browser.contains(&format!("regression('{id}',"))
                || browser.contains(&format!("{{id:'{id}',scope:"))
                || id.strip_prefix("source.").is_some_and(|name| builder.contains(&format!("'{name}':"))
                    && browser.contains("add('source.'+name,"))
                || id.starts_with("regression.lan-") && native.contains(&format!(r#"("{id}","#))
                    && native.contains("check(id,fixture(ok),")
                || id.strip_prefix("regression.account-").is_some_and(|name| {
                    native.contains(&format!(r#"("{name}","{id}")"#)) && accounts.contains(&format!("'{name}'"))
                })
                || background.contains(&browser_call), "Missing check: {id}");
        }
        assert!(!rule["manualReason"].as_str().unwrap().is_empty());
        assert!(!rule["manualSteps"].as_array().unwrap().is_empty());
    }
}
#[test]
fn report_ids_cannot_escape_the_ledger() {
 let d=tempfile::tempdir().unwrap();for id in ["../other","a/b","a\\b",""]{assert!(id_path(d.path(),id).is_err());}
}
#[test]
fn nonzero_reclassification_adds_new_rules_without_erasing_update_paths() {
 let d=tempfile::tempdir().unwrap();let original=report_dir(d.path(),"original","update",1);
 let mut report=read_json(&original.join("report.json")).unwrap();report["changes"]=json!([{"path":"changed.js","dependencyIds":["old"]}]);atomic(&original.join("report.json"),&report).unwrap();let before=fs::read(original.join("report.json")).unwrap();
 let refresh=report_dir(d.path(),"refresh","analysis_refresh",2);let mut report=read_json(&refresh.join("report.json")).unwrap();report["changes"]=json!([{"path":"changed.js","dependencyIds":["new"]},{"path":"unchanged.js","dependencyIds":["extra"]}]);atomic(&refresh.join("report.json"),&report).unwrap();
 atomic(&d.path().join("latest.json"),&json!({"id":"refresh"})).unwrap();let (id,merged)=anchor(d.path()).unwrap();
 assert_eq!(id,"original");assert_eq!(merged["changes"].as_array().unwrap().len(),1);assert_eq!(merged["changes"][0]["dependencyIds"],json!(["new"]));assert_eq!(merged["changes"][0]["historicalDependencyIds"],json!(["old"]));assert_eq!(merged["analysisDependencyIds"],json!(["extra","new"]));assert_eq!(fs::read(original.join("report.json")).unwrap(),before);
 assert_eq!(identity(d.path(),"original").unwrap()["inventoryId"],"refresh");
}

#[test]
fn refresh_does_not_anchor_another_runtime_generation() {
 let d=tempfile::tempdir().unwrap();
 for (id,kind,time,runtime) in [("matching","update",1,"runtime-a"),("different","update",2,"runtime-b"),("refresh","analysis_refresh",3,"runtime-a")] {
  let p=report_dir(d.path(),id,kind,time);let mut v=read_json(&p.join("report.json")).unwrap();v["runtimes"]=json!([runtime]);atomic(&p.join("report.json"),&v).unwrap();
 }
 atomic(&d.path().join("latest.json"),&json!({"id":"refresh"})).unwrap();
 assert_eq!(anchor(d.path()).unwrap().0,"matching");
}

#[test]
fn zero_delta_refresh_uses_current_snapshot_mapping_instead_of_historical_labels() {
    let dir = tempfile::tempdir().unwrap();
    let original = report_dir(dir.path(), "update", "update", 1);
    let mut previous = read_json(&original.join("report.json")).unwrap();
    previous["changes"] = json!([{"path":"runtime/private.js","category":"plugin_dependency","dependencyIds":["desktop"]}]);
    atomic(&original.join("report.json"), &previous).unwrap();
    let recheck = report_dir(dir.path(), "refresh", "analysis_refresh", 2);
    atomic(&recheck.join("snapshot.json"), &json!({"entries":{"runtime/private.js":{"kind":"code_or_unknown","dependencies":[]}}})).unwrap();
    atomic(&dir.path().join("latest.json"), &json!({"id":"refresh","anchorId":"update"})).unwrap();
    let (_, report) = anchor(dir.path()).unwrap();
    assert_eq!(report["changes"][0]["dependencyIds"], json!([]));
    assert_eq!(report["changes"][0]["historicalDependencyIds"], json!(["desktop"]));
    assert_eq!(report["changes"][0]["category"], "needs_review");
}

#[test]
fn renderer_samples_require_exact_package_set() {
    let expected = BTreeSet::from(["a".to_owned(),"b".to_owned()]);
    assert!(complete_sample_set(&expected, &json!([{"id":"b"},{"id":"a"}])));
    assert!(!complete_sample_set(&expected, &json!([{"id":"a"},{"id":"a"}])));
    assert!(!complete_sample_set(&expected, &json!([{"id":"a"},{"id":"other"}])));
    assert!(!complete_sample_set(&expected, &json!([{"id":"a"},{}])));
}

#[test]
fn contract_coverage_keeps_real_failures_and_missing_proof_visible() {
    assert!(runtime_contracts().iter().all(|row| row["status"] == "passed"));
    let mut sample=isolated_contract("ok-check",true,"fixture");
    let mut live=check("ok-check","manual","actual-host-read-only","not mounted");
    let report=|live:&Value,sample:&Value| summarize_with_registry(&fixture(),&[live.clone(),sample.clone()],registry_fixture());
    let result=report(&live,&sample);
    assert_eq!(result["compatibilityCounts"],json!({"direct":0,"alternative":1,"issues":0,"uncovered":1,"total":2}));
    assert_eq!(result["automatedChecks"][0]["status"],"manual");
    live["status"]=json!("issue");
    assert_eq!(report(&live,&sample)["compatibilityCounts"]["alternative"],0);
    live["status"]=json!("passed");
    sample["status"]=json!("issue");
    assert_eq!(report(&live,&sample)["compatibilityCounts"]["issues"],1);
}

#[tokio::test]
async fn generated_stream_probes_roundtrip_without_an_account() {
    assert!(crate::accounts::check_relay_stream_contract().await);
}
