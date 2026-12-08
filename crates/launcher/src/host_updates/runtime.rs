//! Current-user official Runtime registrations; no subprocess, polling or backend startup.
use super::*;
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub(super) struct RuntimePackage {
    pub package: String,
    pub version: String,
    pub root: String,
}
pub(super) fn identity(packages: &[RuntimePackage]) -> String {
    if packages.is_empty() { String::new() } else { hash(&encode(&packages).expect("runtime metadata serializes")) }
}
// Side-by-side old registrations are retained as metadata. Inventory the newest
// registered distribution, just as desktop discovery chooses its current package.
pub(super) fn inventory_package(packages: &[RuntimePackage]) -> Option<&RuntimePackage> {
    packages.iter().max_by_key(|p| p.version.split('.').map(|n| n.parse::<u16>().unwrap_or(0)).collect::<Vec<_>>())
}

pub(super) fn declared_tools(package:&RuntimePackage, sha256:&str)->Value {
    let path=Path::new(&package.root).join("runtime.json");
    let Ok(meta)=crate::renderer_storage::regular(&path) else { return Value::Null; };
    if meta.len()>128*1024 { return Value::Null; }
    let Ok(bytes)=fs::read(path) else { return Value::Null; };
    if hash(&bytes)!=sha256 { return Value::Null; }
    serde_json::from_slice(&bytes).unwrap_or_default()
}

pub(super) fn runtime_group(path:&str)->Option<&str> {
    let (_, path)=path.strip_prefix("runtime/")?.split_once('/')?;
    if let Some(native)=path.strip_prefix("dependencies/native/") {
        return Some(native.split('/').next().unwrap_or(native));
    }
    if let Some(dependency)=path.strip_prefix("dependencies/") {
        return Some(dependency.split('/').next().unwrap_or(dependency));
    }
    if path.starts_with("plugins/") { return Some("bundled-plugins"); }
    Some("package-entrypoints")
}

pub(super) fn impacted_tools(changes:&[Value], manifest:&Value, active:&[Value])->Vec<Value> {
    let mut groups=BTreeMap::<&str,(usize,usize)>::new();
    for change in changes.iter().filter(|change| change["change"]!="dependency_mapping_changed") {
        let Some(group)=change["path"].as_str().and_then(runtime_group) else { continue; };
        let counts=groups.entry(group).or_default();
        counts.0+=1;
        counts.1+=usize::from(change["dependencyIds"].as_array().is_some_and(|ids| !ids.is_empty()));
    }
    groups.into_iter().map(|(group,(changed,mapped))|{
        let version=match group { "node"=>manifest["nodeVersion"].as_str(), "python"=>manifest["pythonVersion"].as_str(), _=>None };
        let declared=manifest.is_object().then(|| version.is_some()
            || group=="package-entrypoints"
            || group=="bundled-plugins" && manifest["bundledPlugins"].as_array().is_some_and(|items| !items.is_empty())
            || manifest["nativeDependencies"].as_array().is_some_and(|items| items.iter().any(|item| item==group)));
        let observed=active.iter().any(|process| process["image"].as_str().is_some_and(|image| {
            runtime_group(&format!("runtime/package/{image}"))==Some(group)
        }));
        json!({"toolchain":group,"changedFiles":changed,"mappedFiles":mapped,"declared":declared,
            "declaredVersion":version,"matchingProcessObserved":observed})
    }).collect()
}
pub(super) fn observed_packages(packages:&[RuntimePackage],children:&[(u32,PathBuf)])->Vec<Value> {
    children.iter().filter_map(|(pid,image)|{
        let image=image.to_str()?.replace('\\',"/");
        for package in packages {
            let root=package.root.replace('\\',"/");
            let root=root.trim_end_matches('/');
            if image.get(..root.len()).is_some_and(|prefix|prefix.eq_ignore_ascii_case(root))
                && let Some(relative)=image.get(root.len()..).and_then(|part|part.strip_prefix('/'))
                && !relative.is_empty() {
                return Some(json!({"pid":pid,"package":package.package,"version":package.version,"image":relative}));
            }
        }
        None
    }).collect()
}
pub(super) fn observe_active(
    packages: &[RuntimePackage],
    parent: Option<&crate::process_guard::AttachedProcess>,
    desktop: &Path,
) -> (Vec<Value>, Option<u32>) {
    #[cfg(windows)]
    if let Some(parent) = parent {
        if let Ok(children) = crate::process_preflight::child_images(parent) {
            let bundled = desktop.parent().map(|directory| directory.join("resources").join("codex.exe"));
            let bundled_workers: Vec<_> = children.iter().filter(|(_, image)| {
                bundled.as_ref().is_some_and(|expected| {
                    expected.to_string_lossy().eq_ignore_ascii_case(&image.to_string_lossy())
                })
            }).collect();
            let desktop_worker = match bundled_workers.as_slice() {
                [(pid, _)] => Some(*pid),
                _ => None,
            };
            return (observed_packages(packages, &children), desktop_worker);
        }
    }
    let _ = (packages, parent, desktop);
    (Vec::new(), None)
}

#[cfg(windows)]
pub(super) fn registered() -> io::Result<Vec<RuntimePackage>> {
    use windows::Management::Deployment::PackageManager;
    let query = || -> windows::core::Result<Vec<RuntimePackage>> {
        let manager = PackageManager::new()?;
        let mut result = Vec::new();
        for package in manager.FindPackagesByUserSecurityId(&windows::core::HSTRING::new())? {
            let id = package.Id()?;
            if !id.Name()?.to_string().starts_with("OpenAI.CodexPrimaryRuntime.v") || id.PublisherId()?.to_string() != "3k8sg7r9htsxt" { continue; }
            let v = id.Version()?;
            result.push(RuntimePackage { package: id.FullName()?.to_string(), version: format!("{}.{}.{}.{}",v.Major,v.Minor,v.Build,v.Revision), root: package.InstalledPath()?.to_string() });
        }
        result.sort_by(|a,b| a.package.cmp(&b.package));
        Ok(result)
    };
    with_mta(query).map_err(|e|io::Error::other(format!("HOST_UPDATE_RUNTIME_DISCOVERY: {e}")))
}
#[cfg(not(windows))]
pub(super) fn registered() -> io::Result<Vec<RuntimePackage>> { Ok(Vec::new()) }

#[cfg(windows)]
fn with_mta<T>(query: impl FnOnce() -> windows::core::Result<T>) -> windows::core::Result<T> {
    use windows::Win32::System::Com::{CoIncrementMTAUsage, CoDecrementMTAUsage, CO_MTA_USAGE_COOKIE};
    struct Mta(CO_MTA_USAGE_COOKIE);
    impl Drop for Mta { fn drop(&mut self) { let _ = unsafe { CoDecrementMTAUsage(self.0) }; } }
    let _mta = Mta(unsafe { CoIncrementMTAUsage()? });
    query()
}
#[derive(Debug)]
pub(super) struct CatalogFile { pub name: String, pub size: u64, pub sha256: Option<String> }
#[cfg(windows)]
pub(super) fn catalog(xml: &str) -> io::Result<Vec<CatalogFile>> {
    use base64::Engine;
    use windows::{Data::Xml::Dom::{XmlDocument,XmlElement,XmlLoadSettings},core::{Interface,HSTRING}};
    with_mta(|| {
        let doc=XmlDocument::new()?;
        let settings=XmlLoadSettings::new()?;settings.SetProhibitDtd(true)?;
        doc.LoadXmlWithSettings(&HSTRING::from(xml),&settings)?;
        let root=doc.DocumentElement()?;
        if root.GetAttribute(&HSTRING::from("HashMethod"))? != "http://www.w3.org/2001/04/xmlenc#sha256" { return Err(windows::core::Error::from_hresult(windows::core::HRESULT(0x8007000du32 as i32))); }
        let mut result=Vec::new();
        for node in doc.SelectNodes(&HSTRING::from("/*[local-name()='BlockMap' and namespace-uri()='http://schemas.microsoft.com/appx/2010/blockmap']/*[local-name()='File']"))? {
            let file:XmlElement=node.cast()?;
            let name=file.GetAttribute(&HSTRING::from("Name"))?.to_string().replace('\\',"/");
            let size=file.GetAttribute(&HSTRING::from("Size"))?.to_string().parse::<u64>().map_err(|_|windows::core::Error::from_hresult(windows::core::HRESULT(0x8007000du32 as i32)))?;
            let whole=file.SelectNodes(&HSTRING::from("*[local-name()='FileHash' and namespace-uri()='http://schemas.microsoft.com/appx/2021/blockmap']"))?;
            let hashes=if whole.Length()?==0 && size<=65536 {
                // An MSIX block covers at most64KiB. A sole block is the whole
                // file, so its SHA is reusable without reading thousands of files.
                file.SelectNodes(&HSTRING::from("*[local-name()='Block' and namespace-uri()='http://schemas.microsoft.com/appx/2010/blockmap']"))?
            } else { whole };
            let digest=if size==0 && hashes.Length()?==0 { Some(hash(b"")) } else if hashes.Length()?==1 {
                let hash:XmlElement=hashes.Item(0)?.cast()?;
                let raw=base64::engine::general_purpose::STANDARD.decode(hash.GetAttribute(&HSTRING::from("Hash"))?.to_string()).map_err(|_|windows::core::Error::from_hresult(windows::core::HRESULT(0x8007000du32 as i32)))?;
                if raw.len()!=32 { return Err(windows::core::Error::from_hresult(windows::core::HRESULT(0x8007000du32 as i32))); }
                Some(raw.iter().map(|b|format!("{b:02x}")).collect())
            } else if hashes.Length()?==0 { None } else { return Err(windows::core::Error::from_hresult(windows::core::HRESULT(0x8007000du32 as i32))); };
            result.push(CatalogFile{name,size,sha256:digest});
        }
        Ok(result)
    }).map_err(|e|io::Error::other(format!("HOST_UPDATE_RUNTIME_CATALOG: {e}")))
}
#[cfg(not(windows))]
pub(super) fn catalog(_: &str) -> io::Result<Vec<CatalogFile>> { Err(io::Error::other("HOST_UPDATE_RUNTIME_CATALOG: Windows XML API required.")) }
