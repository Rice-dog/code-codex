use super::*;

#[test]
fn automatic_validation_requires_an_official_change() {
    for (status, kind, automatic, manual) in [
        ("complete", "update", true, true),
        ("already_checked", "update", true, true),
        ("complete", "baseline", false, true),
        ("version_unchanged", "", false, true),
        ("complete", "analysis_refresh", false, true),
        ("partial", "update", false, false),
    ] {
        let inventory = json!({"status":status,"type":kind});
        assert_eq!(inventory_ready(&inventory, false), automatic, "{status}/{kind}");
        assert_eq!(inventory_ready(&inventory, true), manual, "{status}/{kind}");
    }
}
fn gate(
    dir: &Path,
    previous: Option<&Snapshot>,
    target: &str,
    force: bool,
    next: Snapshot,
) -> io::Result<Value> {
    version_gate::check(dir, previous, target, force, None, || Ok(next))
}
#[test]
fn equal_version_startup_never_scans_or_rewrites_baseline_even_after_a_day() {
    let dir = tempfile::tempdir().unwrap();
    let mut a = snapshot();
    a.full_hash_ms = 0;
    commit(dir.path(), &a, None).unwrap();
    let before = fs::read(dir.path().join("baseline.json")).unwrap();
    let result = version_gate::check(dir.path(), Some(&a), "old", false, None, || {
        panic!("same version must never traverse files")
    })
    .unwrap();
    assert_eq!(result["status"], "version_unchanged");
    assert_eq!(result["scanned"], false);
    assert_eq!(fs::read(dir.path().join("baseline.json")).unwrap(), before);
    assert!(!dir.path().join("attempts.json").exists());
}
#[test]
fn unchanged_version_admits_changed_complete_package_identity() {
    let dir = tempfile::tempdir().unwrap();
    let original = snapshot();
    commit(dir.path(), &original, None).unwrap();
    let mut replacement = original.clone();
    replacement.package = format!("{}-replacement", original.package);
    let result = version_gate::check_package(
        dir.path(), Some(&original), &replacement.version, &replacement.package, &[], false, None,
        || Ok(replacement.clone()),
    ).unwrap();
    assert_eq!(result["status"], "complete");
    assert_eq!(read_json(&dir.path().join("baseline.json")).unwrap()["package"], replacement.package);
    let same = version_gate::check_package(
        dir.path(), Some(&replacement), &replacement.version, &replacement.package, &[], false, None,
        || panic!("identical complete package must not read its files"),
    ).unwrap();
    assert_eq!(same["scanned"], false);
}
#[test]
fn successful_new_version_saves_report_then_automatically_promotes_baseline() {
    let dir = tempfile::tempdir().unwrap();
    let a = snapshot();
    commit(dir.path(), &a, None).unwrap();
    let mut b = a.clone();
    b.version = "3".into();
    b.entries
        .insert("new.js".into(), entry("x", "code_or_unknown", &[]));
    let result = gate(dir.path(), Some(&a), "3", false, b.clone()).unwrap();
    assert_eq!(result["baselinePromoted"], true);
    assert_eq!(
        read_json(&dir.path().join("baseline.json")).unwrap()["version"],
        "3"
    );
    let again = version_gate::check(dir.path(), Some(&b), "3", false, None, || {
        panic!("same target must skip")
    })
    .unwrap();
    assert_eq!(again["scanned"], false);
    let attempts = read_json(&dir.path().join("attempts.json")).unwrap();
    assert_eq!(
        attempts.as_object().unwrap().values().next().unwrap()["state"],
        "complete"
    );
}
#[test]
fn completed_relation_is_reused_even_when_baseline_still_points_to_older_version() {
    let dir = tempfile::tempdir().unwrap();
    let a = snapshot();
    commit(dir.path(), &a, None).unwrap();
    let mut b = a.clone();
    b.version = "3".into();
    gate(dir.path(), Some(&a), "3", false, b).unwrap();
    atomic(&dir.path().join("baseline.json"), &a).unwrap();
    let result = version_gate::check(dir.path(), Some(&a), "3", false, None, || {
        panic!("completed relation must not be scanned again")
    })
    .unwrap();
    assert_eq!(result["status"], "already_checked");
    assert_eq!(
        read_json(&dir.path().join("baseline.json")).unwrap()["version"],
        "3"
    );
}
#[test]
fn failed_relation_retains_old_baseline_and_manual_retry_can_complete_it() {
    let dir = tempfile::tempdir().unwrap();
    let a = snapshot();
    commit(dir.path(), &a, None).unwrap();
    assert!(
        version_gate::check(dir.path(), Some(&a), "3", false, None, || Err(
            io::Error::other("fixture")
        ))
        .is_err()
    );
    assert_eq!(
        read_json(&dir.path().join("baseline.json")).unwrap()["version"],
        "old"
    );
    let skipped = version_gate::check(dir.path(), Some(&a), "3", false, None, || {
        panic!("failure must not auto repeat")
    })
    .unwrap();
    assert_eq!(skipped["status"], "retry_required");
    let mut b = a.clone();
    b.version = "3".into();
    assert_eq!(
        gate(dir.path(), Some(&a), "3", true, b).unwrap()["baselinePromoted"],
        true
    );
}
#[test]
fn persisted_running_partial_and_cancelled_attempts_never_automatically_repeat() {
    for mode in ["running", "partial", "cancelled"] {
        let dir = tempfile::tempdir().unwrap();
        let a = snapshot();
        commit(dir.path(), &a, None).unwrap();
        let mut b = a.clone();
        b.version = "3".into();
        if mode == "partial" {
            b.complete = false;
            b.issues.push("partial".into());
            gate(dir.path(), Some(&a), "3", false, b).unwrap();
        } else if mode == "cancelled" {
            let token = tokio_util::sync::CancellationToken::new();
            token.cancel();
            version_gate::check(dir.path(), Some(&a), "3", false, Some(&token), || Ok(b)).unwrap();
        } else {
            let r = std::panic::catch_unwind(|| {
                version_gate::check(dir.path(), Some(&a), "3", false, None, || {
                    panic!("simulated crash")
                })
            });
            assert!(r.is_err());
        }
        assert_eq!(
            read_json(&dir.path().join("baseline.json")).unwrap()["version"],
            "old"
        );
        assert_eq!(
            version_gate::check(dir.path(), Some(&a), "3", false, None, || panic!(
                "must not run"
            ))
            .unwrap()["status"],
            "retry_required"
        );
    }
}
#[test]
fn corrupted_completed_report_is_not_used_to_upgrade_baseline() {
    let dir = tempfile::tempdir().unwrap();
    let a = snapshot();
    commit(dir.path(), &a, None).unwrap();
    let mut b = a.clone();
    b.version = "3".into();
    gate(dir.path(), Some(&a), "3", false, b).unwrap();
    let id = read_json(&dir.path().join("latest.json")).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    fs::write(
        dir.path().join("reports").join(id).join("snapshot.json"),
        "{}",
    )
    .unwrap();
    atomic(&dir.path().join("baseline.json"), &a).unwrap();
    let result = version_gate::check(dir.path(), Some(&a), "3", false, None, || {
        panic!("corruption requires explicit retry")
    })
    .unwrap();
    assert_eq!(result["status"], "retry_required");
    assert_eq!(
        read_json(&dir.path().join("baseline.json")).unwrap()["version"],
        "old"
    );
}
#[test]
fn report_storage_failure_and_version_race_do_not_promote_baseline() {
    for mode in ["write_failure", "version_race"] {
        let dir = tempfile::tempdir().unwrap();
        let a = snapshot();
        commit(dir.path(), &a, None).unwrap();
        let mut b = a.clone();
        b.version = if mode == "version_race" { "4" } else { "3" }.into();
        b.entries
            .insert("new.js".into(), entry("x", "code_or_unknown", &[]));
        if mode == "write_failure" {
            let reports = dir.path().join("reports");
            fs::rename(&reports, dir.path().join("reports-retained")).unwrap();
            fs::write(reports, b"blocks directory").unwrap();
        }
        assert!(gate(dir.path(), Some(&a), "3", false, b).is_err());
        assert_eq!(
            read_json(&dir.path().join("baseline.json")).unwrap()["version"],
            "old"
        );
    }
}
#[test]
fn empty_first_baseline_force_same_version_and_rollback_each_have_explicit_semantics() {
    let dir = tempfile::tempdir().unwrap();
    let a = snapshot();
    let first = gate(dir.path(), None, "old", false, a.clone()).unwrap();
    assert_eq!(first["baselinePromoted"], true);
    let mut b = a.clone();
    b.entries.insert(
        "same-version.js".into(),
        entry("new", "code_or_unknown", &[]),
    );
    assert_eq!(
        gate(dir.path(), Some(&a), "old", true, b.clone()).unwrap()["scanned"],
        true
    );
    let mut c = b.clone();
    c.version = "older".into();
    assert_eq!(
        gate(dir.path(), Some(&b), "older", false, c).unwrap()["baselinePromoted"],
        true
    );
}
fn entry(body: &str, kind: &str, deps: &[&str]) -> Entry {
    Entry {
        size: body.len() as u64,
        sha256: hash(body.as_bytes()),
        kind: kind.into(),
        dependency_evidence: BTreeMap::new(),
        dependencies: deps.iter().map(|s| s.to_string()).collect(),
        stamp: "1".into(),
    }
}
fn snapshot() -> Snapshot {
    Snapshot {
        renderer_modules: None,
        registry_hash: "fixture".into(),
        runtimes: vec![],
        schema: 1,
        version: "old".into(),
        package: "official".into(),
        root: "fixture".into(),
        observed_ms: 1,
        full_hash_ms: 1,
        complete: true,
        entries: BTreeMap::new(),
        issues: vec![],
    }
}
#[test]
fn active_runtime_matches_process_image_not_the_newest_registration_or_a_similar_root() {
    let packages=[
        runtime::RuntimePackage{package:"old".into(),version:"1.0.0.0".into(),root:"C:\\Packages\\Runtime_1".into()},
        runtime::RuntimePackage{package:"new".into(),version:"2.0.0.0".into(),root:"C:\\Packages\\Runtime_2".into()},
    ];
    let matches=runtime::observed_packages(&packages,&[
        (1,PathBuf::from("c:\\PACKAGES\\Runtime_1\\node.exe")),
        (2,PathBuf::from("C:\\Packages\\Runtime_10\\node.exe")),
    ]);
    assert_eq!(matches.len(),1);
    assert_eq!(matches[0]["package"],"old");
    assert_eq!(matches[0]["image"],"node.exe");
}
#[test]
#[ignore = "Explicit startup-only version observation on installed official package; no file traversal or inference."]
fn actual_installed_startup_version_gate_skips_same_version_without_touching_baseline() {
    let dir = directory().unwrap();
    let baseline = fs::read(dir.join("baseline.json")).unwrap();
    let reports = fs::read_dir(dir.join("reports")).unwrap().count();
    let before = fs::metadata(dir.join("baseline.json"))
        .unwrap()
        .modified()
        .unwrap();
    let start = Instant::now();
    let result = run(false).unwrap();
    assert_eq!(result["status"], "version_unchanged");
    assert_eq!(result["scanned"], false);
    assert_eq!(fs::read(dir.join("baseline.json")).unwrap(), baseline);
    assert_eq!(
        fs::metadata(dir.join("baseline.json"))
            .unwrap()
            .modified()
            .unwrap(),
        before
    );
    assert_eq!(fs::read_dir(dir.join("reports")).unwrap().count(), reports);
    println!(
        "STARTUP_VERSION_GATE_REAL {}",
        json!({"durationMs":start.elapsed().as_millis(),"result":result,"baselineBytesAndMtimeUnchanged":true,"reportCountUnchanged":true,"inferenceRequests":0,"accountMutations":0})
    );
}
#[test]
fn update_records_all_three_categories_and_before_after() {
    let old = snapshot();
    let mut next = old.clone();
    next.entries.insert(
        "app.js".into(),
        entry("appServerManagers", "code_or_unknown", &["accounts"]),
    );
    next.entries
        .insert("unknown.node".into(), entry("a", "code_or_unknown", &[]));
    next.entries
        .insert("logo.png".into(), entry("b", "resource", &[]));
    let r = report(Some(&old), &next);
    assert_eq!(
        r["counts"],
        json!({"all":3,"pluginDependency":1,"noKnownPluginDependency":1,"needsReview":1})
    );
    assert_eq!(r["validation"]["status"], "not_tested");
    assert_eq!(r["dependencies"][0]["id"], "accounts");
}
#[test]
fn removals_keep_old_dependencies_and_never_call_partial_missing_a_removal() {
    let mut old = snapshot();
    old.entries
        .insert("gone.js".into(), entry("x", "code_or_unknown", &["models"]));
    let mut next = snapshot();
    assert_eq!(changes(Some(&old), &next)[0]["change"], "removed");
    assert_eq!(
        changes(Some(&old), &next)[0]["dependencyIds"],
        json!(["models"])
    );
    next.complete = false;
    assert_eq!(changes(Some(&old), &next)[0]["change"], "not_observed");
}
#[test]
fn same_version_byte_changes_and_version_only_changes_are_recorded_without_duplicate_reports() {
    let d = tempfile::tempdir().unwrap();
    let mut a = snapshot();
    a.entries
        .insert("a.js".into(), entry("one", "code_or_unknown", &[]));
    assert_eq!(commit(d.path(), &a, None).unwrap()["changed"], true);
    assert_eq!(commit(d.path(), &a, Some(&a)).unwrap()["changed"], false);
    let mut b = a.clone();
    b.entries
        .insert("a.js".into(), entry("two", "code_or_unknown", &[]));
    assert_eq!(commit(d.path(), &b, Some(&a)).unwrap()["changed"], true);
    let mut c = b.clone();
    c.version = "new".into();
    assert_eq!(commit(d.path(), &c, Some(&b)).unwrap()["changed"], true);
    assert_eq!(fs::read_dir(d.path().join("reports")).unwrap().count(), 3);
}
#[test]
fn partial_scan_keeps_last_complete_baseline_and_report_is_durable() {
    let d = tempfile::tempdir().unwrap();
    let a = snapshot();
    commit(d.path(), &a, None).unwrap();
    let bytes = fs::read(d.path().join("baseline.json")).unwrap();
    let mut b = a.clone();
    b.complete = false;
    b.issues.push("fixture incomplete".into());
    commit(d.path(), &b, Some(&a)).unwrap();
    assert_eq!(fs::read(d.path().join("baseline.json")).unwrap(), bytes);
    assert_eq!(
        read_json(&d.path().join("latest.json")).unwrap()["complete"],
        false
    );
}
#[test]
fn dependency_registry_has_valid_source_and_test_paths_and_every_rule_is_reachable() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let registry = rules();
    assert!(registry.len() >= 14);
    assert!(dependency_revision() >= 2);
    let mut ids = BTreeSet::new();
    for r in registry {
        assert!(ids.insert(r.id));
        assert!(!r.tokens.is_empty() || !r.paths.is_empty());
        assert!(!r.checks.is_empty(), "Every dependency needs concrete acceptance scenarios");
        for file in r.sources.iter().chain(&r.tests) {
            assert!(root.join(file).is_file(), "{file}")
        }
    }
}
fn asar(path: &Path, files: Value, body: &[u8]) {
    let h = serde_json::to_vec(&json!({"files":files})).unwrap();
    let header = h.len() + 8;
    let mut out = Vec::new();
    out.extend(4u32.to_le_bytes());
    out.extend((header as u32).to_le_bytes());
    out.extend(((h.len() + 4) as u32).to_le_bytes());
    out.extend((h.len() as u32).to_le_bytes());
    out.extend(h);
    out.extend(body);
    fs::write(path, out).unwrap();
}
fn installation(root: &Path) -> crate::discovery::CodexInstallation {
    crate::discovery::CodexInstallation {
        executable: root.join("ChatGPT.exe"),
        version: "unknown-new".into(),
        channel: "stable".into(),
        source: crate::discovery::DiscoverySource::WindowsPackageManager,
        package_name: Some("OpenAI.Codex".into()),
        package_full_name: Some("fixture-package".into()),
        app_user_model_id: None,
        app_server: None,
    }
}
#[test]
fn every_registered_dependency_signal_reaches_the_scanner_without_marking_unknown_code_safe() {
    let d = tempfile::tempdir().unwrap();
    let registry = rules();
    let mut probes = Vec::new();
    for rule in &registry {
        for (index, token) in rule.tokens.iter().enumerate() {
            let name = format!("{}-{index}.js", rule.id);
            fs::write(d.path().join(&name), token).unwrap();
            probes.push((name, rule.id.clone()));
        }
        for path in &rule.paths {
            let parent = d.path().join(path).parent().unwrap().to_owned();
            fs::create_dir_all(parent).unwrap();
            // app.asar needs a valid container even for a path-only signal.
            if path == "resources/app.asar" {
                asar(&d.path().join(path), json!({}), b"");
            } else {
                fs::write(d.path().join(path), b"unrelated fixture bytes").unwrap();
            }
            probes.push((path.clone(), rule.id.clone()));
        }
    }
    fs::write(d.path().join("unregistered.js"), b"unregistered behavior").unwrap();
    fs::write(d.path().join("unregistered.png"), b"resource fixture").unwrap();
    let scanned = scan::inventory(&installation(d.path()), None, true).unwrap();
    assert!(scanned.complete, "{:?}", scanned.issues);
    for (path, id) in probes {
        let (_, entry) = scanned.entries.iter().find(|(name, _)| name.eq_ignore_ascii_case(&path)).unwrap();
        assert!(entry.dependencies.contains(&id), "{path}: {id}");
    }
    let report = report(None, &scanned);
    let changes = report["changes"].as_array().unwrap();
    for (path, category) in [("unregistered.js", "needs_review"), ("unregistered.png", "no_known_plugin_dependency")] {
        let change = changes.iter().find(|c| c["path"] == path).unwrap();
        assert_eq!(change["category"], category);
        assert_eq!(change["functionalImpact"], "not_tested");
    }
}

#[test]
fn shared_route_report_includes_implementation_and_acceptance_without_certifying_runtime() {
    let d = tempfile::tempdir().unwrap();
    fs::create_dir(d.path().join("resources")).unwrap();
    asar(&d.path().join("resources/app.asar"), json!({}), b"");
    fs::write(d.path().join("native.js"), b"openai_base_url getAuthStatus encrypted_content").unwrap();
    let scanned = scan::inventory(&installation(d.path()), None, true).unwrap();
    assert!(scanned.complete, "{:?}", scanned.issues);
    let report = report(None, &scanned);
    assert_eq!(report["registryHash"], registry_hash());
    assert_eq!(report["dependencyRevision"], dependency_revision());
    let dependencies = report["dependencies"].as_array().unwrap();
    let route = dependencies.iter().find(|r| r["id"] == "startup-route").unwrap();
    for source in ["relay.rs", "draft.rs", "native_route.rs"] {
        let path = json!(format!("crates/launcher/src/accounts/{source}"));
        assert!(route["sourceFiles"].as_array().unwrap().contains(&path));
        assert!(route["suggestedTests"].as_array().unwrap().contains(&path));
    }
    let checks = route["requiredChecks"].as_array().unwrap();
    for contract in ["one loopback listener", "closing or cancelling one route", "before the native thread binding", "without additional identity/quota reads"] {
        assert!(checks.iter().any(|c| c.as_str().unwrap().contains(contract)), "{contract}");
    }
    assert!(dependencies.iter().any(|r| r["id"] == "accounts"));
    let context = dependencies.iter().find(|r| r["id"] == "context").unwrap();
    assert!(context["suggestedTests"].as_array().unwrap().contains(&json!("crates/launcher/src/accounts/official_context.rs")));
    for dependency in dependencies {
        assert_eq!(dependency["functionalImpact"], "not_tested");
    }
    assert_eq!(report["validation"]["status"], "not_tested");
}

#[test]
fn complete_inventory_hashes_packed_unpacked_and_unknown_resources_without_source_logging() {
    let d = tempfile::tempdir().unwrap();
    fs::create_dir_all(d.path().join("app/resources")).unwrap();
    fs::write(d.path().join("AppxManifest.xml"), b"<Package/>").unwrap();
    let mut install = installation(d.path());
    install.executable = d.path().join("app/ChatGPT.exe");
    fs::write(&install.executable, b"fixture").unwrap();
    let body = b"appServerManagers";
    asar(
        &d.path().join("app/resources/app.asar"),
        json!({"old-or-new.js":{"offset":"0","size":body.len()},"native.node":{"unpacked":true,"size":1},"alias":{"link":"old-or-new.js"}}),
        body,
    );
    asar(
        &d.path().join("app/resources/webview.asar"),
        json!({"webview":{"files":{"index.html":{"offset":"0","size":1},"assets":{"files":{"123.abc.js":{"offset":"0","size":body.len()}}}}}}),
        body,
    );
    fs::write(d.path().join("logo.png"), b"x").unwrap();
    let s = scan::inventory(&install, None, true).unwrap();
    assert!(s.complete, "{:?}", s.issues);
    let e = &s.entries["app/resources/app.asar!/old-or-new.js"];
    assert_eq!(e.sha256, hash(body));
    assert!(e.dependencies.contains(&"accounts".into()));
    let split = &s.entries["app/resources/webview.asar!/webview/assets/123.abc.js"];
    assert_eq!(split.sha256, hash(body));
    assert!(split.dependencies.contains(&"accounts".into()));
    assert!(s.entries["app/resources/webview.asar!/webview/index.html"].dependencies.contains(&"accounts".into()));
    assert!(s.entries.contains_key("app/resources/app.asar!/native.node"));
    assert!(
        !String::from_utf8(encode(&s).unwrap())
            .unwrap()
            .contains("appServerManagers")
    );
}
#[test]
fn malformed_asar_is_incomplete_and_never_counts_as_no_impact() {
    let d = tempfile::tempdir().unwrap();
    fs::create_dir(d.path().join("resources")).unwrap();
    asar(
        &d.path().join("resources/app.asar"),
        json!({"escape":{"offset":"999999","size":1}}),
        b"x",
    );
    let s = scan::inventory(&installation(d.path()), None, true).unwrap();
    assert!(!s.complete);
    assert!(!s.issues.is_empty());
}
#[test]
fn daily_force_hash_detects_preserved_metadata_while_normal_scan_reuses_hashes() {
    let d = tempfile::tempdir().unwrap();
    fs::create_dir(d.path().join("resources")).unwrap();
    asar(&d.path().join("resources/app.asar"), json!({}), b"");
    let file = d.path().join("unknown.js");
    fs::write(&file, "one").unwrap();
    let install = installation(d.path());
    let old = scan::inventory(&install, None, true).unwrap();
    let modified = fs::metadata(&file).unwrap().modified().unwrap();
    fs::write(&file, "two").unwrap();
    fs::File::options()
        .write(true)
        .open(&file)
        .unwrap()
        .set_times(fs::FileTimes::new().set_modified(modified))
        .unwrap();
    let cached = scan::inventory(&install, Some(&old), false).unwrap();
    assert_eq!(
        cached.entries["unknown.js"].sha256,
        old.entries["unknown.js"].sha256
    );
    let full = scan::inventory(&install, Some(&old), true).unwrap();
    assert_ne!(
        full.entries["unknown.js"].sha256,
        old.entries["unknown.js"].sha256
    );
}
#[test]
fn scanner_rejects_asar_path_traversal_and_links_are_only_recorded() {
    let d = tempfile::tempdir().unwrap();
    fs::create_dir(d.path().join("resources")).unwrap();
    asar(
        &d.path().join("resources/app.asar"),
        json!({"../outside":{"offset":"0","size":1}}),
        b"x",
    );
    let s = scan::inventory(&installation(d.path()), None, true).unwrap();
    assert!(!s.complete);
    assert_eq!(s.entries.len(), 1);
}
#[test]
fn report_uses_safe_literal_paths_and_keeps_testing_separate() {
    let mut a = snapshot();
    a.entries
        .insert("bad`name\n.js".into(), entry("x", "code_or_unknown", &[]));
    let text = markdown(&report(None, &a));
    assert!(text.contains("NOT TESTED"));
    assert!(!text.contains("bad`name\n"));
}
#[test]
fn repeated_identical_partial_inventory_is_deduplicated_without_losing_failures() {
    let d = tempfile::tempdir().unwrap();
    let mut a = snapshot();
    a.complete = false;
    a.issues.push("fixture unreadable".into());
    assert_eq!(commit(d.path(), &a, None).unwrap()["changed"], true);
    a.observed_ms += 100;
    assert_eq!(commit(d.path(), &a, None).unwrap()["changed"], false);
    assert!(!d.path().join("baseline.json").exists());
    assert_eq!(fs::read_dir(d.path().join("reports")).unwrap().count(), 1);
}
#[test]
fn owner_ledger_lock_prevents_two_writers() {
    let d = tempfile::tempdir().unwrap();
    let p = d.path().join("scan.lock");
    let a = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(&p)
        .unwrap();
    a.try_lock().unwrap();
    let b = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(&p)
        .unwrap();
    assert!(b.try_lock().is_err());
    drop(a);
    assert!(b.try_lock().is_ok());
}
#[cfg(windows)]
#[test]
fn redirected_filesystem_tree_is_not_followed_or_classified_as_unaffected() {
    let d = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    fs::write(outside.path().join("private-token.json"), "must-not-read").unwrap();
    fs::create_dir(d.path().join("resources")).unwrap();
    asar(&d.path().join("resources/app.asar"), json!({}), b"");
    junction::create(outside.path(), d.path().join("redirected")).unwrap();
    let s = scan::inventory(&installation(d.path()), None, true).unwrap();
    assert!(!s.complete);
    assert!(!s.entries.keys().any(|p| p.contains("private-token")));
    junction::delete(d.path().join("redirected")).unwrap();
}
#[test]
fn reinstall_rollback_is_a_new_report_not_an_overwritten_old_version() {
    let d = tempfile::tempdir().unwrap();
    let a = snapshot();
    let mut b = a.clone();
    b.version = "newer".into();
    commit(d.path(), &a, None).unwrap();
    commit(d.path(), &b, Some(&a)).unwrap();
    commit(d.path(), &a, Some(&b)).unwrap();
    assert_eq!(fs::read_dir(d.path().join("reports")).unwrap().count(), 3);
    assert!(d.path().join("LATEST.md").is_file());
}
#[test]
fn malformed_baseline_metadata_is_rejected_instead_of_read_as_an_empty_inventory() {
    let d = tempfile::tempdir().unwrap();
    fs::write(d.path().join("baseline.json"), "{broken}").unwrap();
    assert!(read_json(&d.path().join("baseline.json")).is_err());
}
#[test]
#[ignore = "Explicit local official package inventory; no model, account or credential operations."]
fn actual_installed_official_inventory() {
    let start = Instant::now();
    let first = run(true).unwrap();
    println!(
        "HOST_UPDATE_REAL_SCAN {}",
        json!({"durationMs":start.elapsed().as_millis(),"result":first})
    );
    assert_eq!(first["complete"], true);
    let start = Instant::now();
    let second = run(false).unwrap();
    println!(
        "HOST_UPDATE_CACHED_SCAN {}",
        json!({"durationMs":start.elapsed().as_millis(),"result":second})
    );
    assert_eq!(second["status"], "version_unchanged");
    assert_eq!(second["scanned"], false);
}

#[test]
fn cancelled_scan_owner_yields_partial_evidence_without_reading_more_files() {
    let d = tempfile::tempdir().unwrap();
    let token = tokio_util::sync::CancellationToken::new();
    token.cancel();
    let s = scan::inventory_owned(&installation(d.path()), None, true, Some(token)).unwrap();
    assert!(!s.complete);
    assert!(s.entries.is_empty());
}

#[test]
fn archive_container_does_not_mark_every_nested_resource_as_bridge_code() {
    let d = tempfile::tempdir().unwrap();
    fs::create_dir(d.path().join("resources")).unwrap();
    asar(
        &d.path().join("resources/app.asar"),
        json!({"logo.png":{"offset":"0","size":1},"unknown.js":{"offset":"1","size":1}}),
        b"ab",
    );
    let s = scan::inventory(&installation(d.path()), None, true).unwrap();
    assert!(
        s.entries["resources/app.asar"]
            .dependencies
            .contains(&"transport".into())
    );
    assert!(
        s.entries["resources/app.asar!/logo.png"]
            .dependencies
            .is_empty()
    );
    assert!(
        s.entries["resources/app.asar!/unknown.js"]
            .dependencies
            .is_empty()
    );
}

#[test]
fn supervisor_monitor_guard_cancels_only_its_child_on_every_exit_path() {
    let parent = tokio_util::sync::CancellationToken::new();
    let child = parent.child_token();
    let guard = Monitor(child.clone());
    drop(guard);
    assert!(child.is_cancelled());
    assert!(!parent.is_cancelled());
}

#[test]
fn current_rules_do_not_make_a_legacy_or_partial_report_a_verified_analysis() {
    let current = registry_hash();
    assert_eq!(analysis_status(&Value::Null)["status"], "pending");
    let legacy = json!({"version":"old","complete":true});
    assert_eq!(analysis_status(&legacy)["status"], "refresh_required");
    assert_eq!(analysis_status(&legacy)["manualRetryRequired"], true);
    let partial = json!({"registryHash":current,"complete":false});
    assert_eq!(analysis_status(&partial)["status"], "incomplete");
    let fresh = json!({"registryHash":current,"complete":true});
    assert_eq!(analysis_status(&fresh)["status"], "current");
    assert!(analysis_status(&fresh)["message"].as_str().unwrap().contains("separate validation"));
}
#[test]
fn same_version_stale_rules_require_explicit_refresh_without_scanning_or_rewriting() {
    let dir = tempfile::tempdir().unwrap();
    let mut old = snapshot();
    old.registry_hash = "older-rules".into();
    commit(dir.path(), &old, None).unwrap();
    let before = fs::read(dir.path().join("baseline.json")).unwrap();
    let result = version_gate::check(dir.path(), Some(&old), "old", false, None, || {
        panic!("a rules update must not cause automatic startup scanning")
    }).unwrap();
    assert_eq!(result["scanned"], false);
    assert_eq!(analysis_status(&read_json(&dir.path().join("latest.json")).unwrap())["status"], "refresh_required");
    assert_eq!(fs::read(dir.path().join("baseline.json")).unwrap(), before);
    assert!(!dir.path().join("attempts.json").exists());
}
#[test]
fn explicit_reclassification_records_new_mappings_and_keeps_original_report_bytes() {
    let dir = tempfile::tempdir().unwrap();
    let mut old = snapshot();
    old.entries.insert("chunk.js".into(), entry("same-bytes", "code_or_unknown", &[]));
    commit(dir.path(), &old, None).unwrap();
    let first = read_json(&dir.path().join("latest.json")).unwrap();
    let path = dir.path().join("reports").join(first["id"].as_str().unwrap()).join("report.json");
    let original = fs::read(&path).unwrap();
    let mut next = old.clone();
    next.registry_hash = registry_hash();
    next.entries.get_mut("chunk.js").unwrap().dependencies.push("composer-quota".into());
    assert_eq!(gate(dir.path(), Some(&old), "old", true, next.clone()).unwrap()["scanned"], true);
    let latest = read_json(&dir.path().join("latest.json")).unwrap();
    let report = read_json(&dir.path().join("reports").join(latest["id"].as_str().unwrap()).join("report.json")).unwrap();
    assert_eq!(report["type"], "analysis_refresh");
    assert_eq!(report["changes"][0]["change"], "dependency_mapping_changed");
    assert_eq!(report["dependencies"][0]["id"], "composer-quota");
    assert!(report["dependencies"][0]["requiredChecks"].as_array().unwrap().len() >= 3);
    assert_eq!(report["dependencies"][0]["functionalImpact"], "not_tested");
    assert_eq!(report["dependencyRevision"], dependency_revision());
    assert_eq!(analysis_status(&latest)["status"], "current");
    assert_eq!(fs::read(&path).unwrap(), original);
    assert_eq!(gate(dir.path(), Some(&next), "old", false, next.clone()).unwrap()["scanned"], false);
}

fn runtime_directory(root: &Path, body: &[u8]) {
    use base64::Engine;
    let digest=base64::engine::general_purpose::STANDARD.encode(Sha256::digest(body));
    fs::write(root.join("runtime.json"),body).unwrap();
    fs::write(root.join("AppxManifest.xml"),b"<Package/>").unwrap();
    fs::write(root.join("AppxBlockMap.xml"),format!(r#"<BlockMap xmlns="http://schemas.microsoft.com/appx/2010/blockmap" xmlns:b4="http://schemas.microsoft.com/appx/2021/blockmap" HashMethod="http://www.w3.org/2001/04/xmlenc#sha256"><File Name="runtime.json" Size="{}"><b4:FileHash Hash="{digest}"/></File></BlockMap>"#,body.len())).unwrap();
}
fn runtime_fixture(version: &str, root: &Path) -> runtime::RuntimePackage {
    runtime::RuntimePackage { package: format!("OpenAI.CodexPrimaryRuntime.v{}_{}_x64__3k8sg7r9htsxt",version.replace('.',"-"),version), version:version.into(),root:root.to_string_lossy().into() }
}
#[test]
fn runtime_only_transition_is_distinct_and_unchanged_components_skip_inventory() {
    let d=tempfile::tempdir().unwrap();
    let mut old=snapshot();old.runtimes=vec![runtime_fixture("26.9.0.0",Path::new("old"))];
    let mut new=old.clone();new.runtimes=vec![runtime_fixture("26.10.0.0",Path::new("new"))];
    new.entries.insert("runtime/new/runtime.json".into(),entry("new backend","code_or_unknown",&["desktop"]));
    let result=version_gate::check_components(d.path(),Some(&old),&new.version,&new.runtimes,false,None,||Ok(new.clone())).unwrap();
    assert_eq!(result["status"],"complete");assert_eq!(report(Some(&old),&new)["type"],"update");
    let baseline=fs::read(d.path().join("baseline.json")).unwrap();
    assert_eq!(version_gate::check_components(d.path(),Some(&new),&new.version,&new.runtimes,false,None,||panic!("unchanged components must not scan")).unwrap()["status"],"version_unchanged");
    assert_eq!(fs::read(d.path().join("baseline.json")).unwrap(),baseline);
    // Replaying the exact prior relation restores its immutable report without scan.
    assert_eq!(version_gate::check_components(d.path(),Some(&old),&new.version,&new.runtimes,false,None,||panic!("completed runtime relation must not scan")).unwrap()["status"],"already_checked");
    let mut third=new.clone();third.runtimes=vec![runtime_fixture("26.11.0.0",Path::new("third"))];third.complete=false;
    assert_eq!(version_gate::check_components(d.path(),Some(&new),&third.version,&third.runtimes,false,None,||Ok(third.clone())).unwrap()["status"],"partial");
    assert_eq!(fs::read(d.path().join("baseline.json")).unwrap(),baseline);
}
#[test]
fn runtime_inventory_selects_numeric_newest_reuses_desktop_and_reports_removal() {
    let desktop=tempfile::tempdir().unwrap();let first=tempfile::tempdir().unwrap();let second=tempfile::tempdir().unwrap();
    fs::create_dir_all(desktop.path().join("resources")).unwrap();asar(&desktop.path().join("resources/app.asar"),json!({}),b"");
    runtime_directory(first.path(),b"first");runtime_directory(second.path(),b"second");
    let a=runtime_fixture("26.9.0.0",first.path());let b=runtime_fixture("26.10.0.0",second.path());
    assert_eq!(runtime::inventory_package(&[a.clone(),b.clone()]).unwrap(),&b);
    let install=installation(desktop.path());
    let old=scan::inventory_components(&install,&[a.clone()],None,false,None).unwrap();assert!(old.complete);
    // Trusted unchanged MSIX components are reused without opening their old files.
    fs::remove_file(desktop.path().join("resources/app.asar")).unwrap();
    let new=scan::inventory_components(&install,&[a.clone(),b.clone()],Some(&old),false,None).unwrap();assert!(new.complete,"{:?}",new.issues);
    assert_eq!(old.entries["resources/app.asar"],new.entries["resources/app.asar"]);
    assert!(new.entries.contains_key(&format!("runtime/{}/runtime.json",b.package)));
    assert!(!new.entries.contains_key(&format!("runtime/{}/runtime.json",a.package)));
    let delta = changes(Some(&old), &new);
    let changed = delta.iter().find(|c| c["path"] == format!("runtime/{}/runtime.json", b.package)).unwrap();
    assert_eq!(changed["change"], "modified");
    assert_eq!(changed["beforePath"], format!("runtime/{}/runtime.json", a.package));
    assert!(!delta.iter().any(|c| c["path"] == format!("runtime/{}/AppxManifest.xml", b.package)));
    assert!(delta.iter().any(|c| c["path"] == format!("runtime-registration/{}.json", b.package) && c["change"] == "added"));
    assert!(new.entries[&format!("runtime-registration/{}.json",a.package)].dependencies.contains(&"desktop".into()));
    let mut unavailable = new.clone();
    unavailable.complete = false;
    unavailable.entries.remove(&format!("runtime/{}/runtime.json", b.package));
    let delta = changes(Some(&old), &unavailable);
    assert!(delta.iter().any(|c| c["path"] == format!("runtime/{}/runtime.json", a.package) && c["change"] == "not_observed"));
    runtime_directory(first.path(),b"first selected again");
    let rollback=scan::inventory_components(&install,&[a.clone()],Some(&new),false,None).unwrap();assert!(rollback.complete);
    assert_eq!(rollback.entries[&format!("runtime/{}/runtime.json",a.package)].sha256,hash(b"first selected again"));
    let missing=runtime_fixture("26.11.0.0",Path::new("nonexistent-runtime-fixture"));
    assert!(!scan::inventory_components(&install,&[missing],Some(&new),false,None).unwrap().complete);
    let forced=scan::inventory_components(&install,&[b],Some(&new),true,None).unwrap();assert!(!forced.complete);
}
#[cfg(windows)]
#[test]
#[ignore = "Read-only current-user WinRT Runtime registration; no traversal or inference."]
fn actual_registered_primary_runtime_metadata() {
    let packages=runtime::registered().unwrap();
    println!("RUNTIME_REGISTRATIONS={}",serde_json::to_string(&packages).unwrap());
    for p in &packages { assert!(Path::new(&p.root).join("AppxManifest.xml").is_file()); }
}

#[cfg(windows)]
#[test]
fn runtime_msix_catalog_preserves_declared_hashes_and_missing_whole_hash_reads_bytes() {
    use base64::Engine;
    let desktop=tempfile::tempdir().unwrap();fs::create_dir_all(desktop.path().join("resources")).unwrap();asar(&desktop.path().join("resources/app.asar"),json!({}),b"");
    let dir=tempfile::tempdir().unwrap();runtime_directory(dir.path(),b"metadata");
    let package=runtime_fixture("26.12.0.0",dir.path());
    let body=b"declared dependency bytes";let digest=base64::engine::general_purpose::STANDARD.encode(Sha256::digest(body));
    let xml=fs::read_to_string(dir.path().join("AppxBlockMap.xml")).unwrap().replace("</BlockMap>",&format!(r#"<File Name="dependencies\example.js" Size="{}"><b4:FileHash Hash="{digest}"/></File><File Name="fallback.js" Size="8"/></BlockMap>"#,body.len()));
    fs::write(dir.path().join("AppxBlockMap.xml"),&xml).unwrap();fs::write(dir.path().join("fallback.js"),b"fallback").unwrap();
    let run=||scan::inventory_components(&installation(desktop.path()),std::slice::from_ref(&package),None,true,None).unwrap();
    let snapshot=run();assert!(snapshot.complete,"{:?}",snapshot.issues);
    let declared=&snapshot.entries[&format!("runtime/{}/dependencies/example.js",package.package)];
    assert_eq!(declared.sha256,hash(body));assert_eq!(declared.stamp,"msix-declared-file-sha256-v1");
    assert_eq!(snapshot.entries[&format!("runtime/{}/fallback.js",package.package)].sha256,hash(b"fallback"));
    fs::write(dir.path().join("AppxBlockMap.xml"),xml.replace(r"dependencies\example.js",r"..\example.js")).unwrap();assert!(!run().complete);
    fs::write(dir.path().join("AppxBlockMap.xml"),xml.replace(&digest,"invalid")).unwrap();assert!(!run().complete);
    fs::write(dir.path().join("AppxBlockMap.xml"),xml.replace("</BlockMap>","<File Name=\"fallback.js\" Size=\"8\"/></BlockMap>")).unwrap();assert!(!run().complete);
    assert!(runtime::catalog("<!DOCTYPE BlockMap [<!ENTITY a 'x'>]><BlockMap/>").is_err());
}
#[cfg(windows)]
#[test]
#[ignore = "Read-only official Runtime MSIX inventory and sampled byte/hash comparison; no inference."]
fn actual_primary_runtime_catalog_inventory() {
    let packages=runtime::registered().unwrap();let package=runtime::inventory_package(&packages).expect("installed Runtime");
    let root=Path::new(&package.root);let start=Instant::now();let xml=fs::read_to_string(root.join("AppxBlockMap.xml")).unwrap();let files=runtime::catalog(&xml).unwrap();
    for relative in ["runtime.json","plugins/openai-primary-runtime/plugins/documents/README.md","plugins/openai-primary-runtime/plugins/pdf/README.md"] {
        let file=files.iter().find(|f|f.name==relative).unwrap();assert_eq!(file.sha256.as_deref(),Some(hash(&fs::read(root.join(relative)).unwrap()).as_str()));
    }
    assert!(files.iter().all(|file|file.sha256.is_some()),"Current Runtime catalog contains unsupported hash rows");
    println!("RUNTIME_CATALOG={{\"package\":{:?},\"entries\":{},\"elapsedMs\":{},\"sampledFiles\":3,\"declaredWholeFileHashes\":{}}}",package.package,files.len(),start.elapsed().as_millis(),files.iter().filter(|f|f.sha256.is_some()).count());
}
