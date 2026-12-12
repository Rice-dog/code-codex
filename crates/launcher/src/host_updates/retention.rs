//! Keep the latest complete validations and the inventories they still use.
use super::*;

const KEEP: usize = 5;

fn dated_dirs(parent: &Path) -> io::Result<Vec<(u64, PathBuf)>> {
    private_dir(parent)?;
    let mut children = Vec::new();
    for entry in fs::read_dir(parent)? {
        let entry = entry?;
        let name = entry.file_name();
        let Some((time, suffix)) = name.to_str().and_then(|name| name.split_once('-')) else { continue; };
        let Ok(time) = time.parse() else { continue; };
        if suffix.is_empty() || !suffix.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte)) || !entry.file_type()?.is_dir() {
            continue;
        }
        private_dir(&entry.path())?;
        children.push((time, entry.path()));
    }
    Ok(children)
}

fn read_index(path: &Path) -> io::Result<Value> {
    match read_json(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Value::Null),
        result => result,
    }
}

fn add_inventory(inventories: &mut BTreeSet<String>, value: &Value) {
    if let Some(id) = value.as_str() {
        inventories.insert(id.to_owned());
    }
}

fn remove_files(folder: &Path, names: &[&str], bytes: &mut u64) -> io::Result<()> {
    private_dir(folder)?;
    for name in names {
        let path = folder.join(name);
        match regular(&path) {
            Ok(metadata) if metadata.is_file() => {
                fs::remove_file(path)?;
                *bytes += metadata.len();
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Ok(_) => {}
            Err(error) => return Err(error),
        }
    }
    match fs::remove_dir(folder) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::DirectoryNotEmpty => Ok(()),
        Err(error) => Err(error),
    }
}

/// Caller owns validation.lock and scan.lock for the entire operation.
pub(super) fn prune(dir: &Path) -> io::Result<Value> {
    let reports = dir.join("reports");
    if !reports.exists() {
        return Ok(json!({"retainedValidations":0,"removedBytes":0}));
    }
    let latest = read_index(&dir.join("latest.json"))?;
    let current = read_index(&dir.join("validation-latest.json"))?;
    let mut keep_inventories = BTreeSet::new();
    for value in [&latest["id"], &latest["anchorId"], &current["identity"]["reportId"], &current["identity"]["inventoryId"]] {
        add_inventory(&mut keep_inventories, value);
    }
    keep_inventories.extend(super::validation::legacy_anchor(dir, &latest)?);
    let current_report = current["reportPath"].as_str().map(|path| dir.join(path).with_extension("json"));
    let inventories = dated_dirs(&reports)?;
    let mut runs = Vec::new();
    for (_, inventory) in &inventories {
        let validations = inventory.join("validations");
        if validations.exists() {
            runs.extend(dated_dirs(&validations)?);
        }
    }
    runs.sort_unstable_by(|a, b| b.cmp(a));
    let mut keep = BTreeSet::new();
    for (_, run) in &runs {
        let file = run.join("validation.json");
        let pinned = current_report.as_ref() == Some(&file);
        if !pinned && (keep.len() >= KEEP || !file.is_file() || !run.join("validation.md").is_file()) {
            continue;
        }
        let identity = &read_json(&file)?["identity"];
        add_inventory(&mut keep_inventories, &identity["reportId"]);
        add_inventory(&mut keep_inventories, &identity["inventoryId"]);
        keep_inventories.insert(run.ancestors().nth(2).unwrap().file_name().unwrap().to_string_lossy().into_owned());
        keep.insert(run);
    }
    if let Some(path) = current_report.as_ref() {
        if !runs.iter().any(|(_, run)| run.join("validation.json") == *path && keep.contains(run)) {
            return Err(io::Error::other("Current compatibility validation is outside the retained ledger."));
        }
    }

    let obsolete: BTreeSet<_> = inventories.iter().filter_map(|(_, path)| {
        let id = path.file_name()?.to_str()?;
        (!keep_inventories.contains(id)).then_some(id)
    }).collect();
    super::version_gate::retire_reports(dir, &obsolete)?;
    let mut bytes = 0;
    for (_, run) in &runs {
        if !keep.contains(run) {
            remove_files(run, &["validation.json", "validation.md"], &mut bytes)?;
        }
    }
    for (_, inventory) in &inventories {
        if inventory.file_name().and_then(|name| name.to_str()).is_some_and(|name| obsolete.contains(name)) {
            let validations = inventory.join("validations");
            match fs::remove_dir(&validations) {
                Ok(()) => {}
                Err(error) if matches!(error.kind(), io::ErrorKind::NotFound | io::ErrorKind::DirectoryNotEmpty) => {}
                Err(error) => return Err(error),
            }
            remove_files(inventory, &["snapshot.json", "report.json", "report.md", "validation-latest.json"], &mut bytes)?;
        }
    }
    Ok(json!({"retainedValidations":keep.len(),"retainedInventoryIds":keep_inventories,"removedBytes":bytes}))
}

pub(super) fn prune_now(dir: &Path) -> io::Result<Value> {
    let lock = |name| fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(dir.join(name));
    let validation = lock("validation.lock")?;
    let scan = lock("scan.lock")?;
    validation.try_lock()?;
    scan.try_lock()?;
    prune(dir)
}
