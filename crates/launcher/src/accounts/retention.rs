//! One authorized connection pool per installation. Credential homes stay with their original owner.
use super::{AccountError,Connection,Registry,Result};
use serde::{Deserialize,Serialize};
use std::path::{Path,PathBuf};

#[derive(Default,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct Store { #[serde(default="yes")] follow_logout:bool, #[serde(default)] entries:Vec<Entry> }
fn yes()->bool{true}
#[derive(Clone,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry { owner:String, connection:Connection }
fn path(root:&Path)->Result<PathBuf>{
 let parent=root.parent().ok_or_else(||AccountError::protocol("Account storage parent unavailable."))?;
 workspace_service::application_paths::validate_directory_path(parent).map_err(|_|AccountError::protocol("Retained account storage is redirected."))?;
 Ok(parent.join("retained-accounts.json"))
}
fn read(root:&Path)->Result<Store>{
 let p=path(root)?;if !p.exists(){return Ok(Store{follow_logout:true,entries:vec![]})}
 let value=crate::renderer_storage::read_json(&p,1024*1024).map_err(|_|AccountError::new("ACCOUNT_RETENTION_STORAGE","Retained account settings could not be read."))?;
 let s:Store=serde_json::from_value(value).map_err(|_|AccountError::new("ACCOUNT_RETENTION_STORAGE","Retained account settings have an invalid schema."))?;
 if s.entries.len()>32||s.entries.iter().any(|e|e.owner.len()!=64||!e.owner.bytes().all(|b|b.is_ascii_hexdigit())||!super::valid_id(&e.connection.id)||e.connection.api.as_ref().is_some_and(|a|!a.valid())) {return Err(AccountError::new("ACCOUNT_RETENTION_STORAGE","Retained account references failed validation."));}
 let mut ids=std::collections::HashSet::new();if s.entries.iter().any(|e|!ids.insert(&e.connection.id)){return Err(AccountError::protocol("Duplicate retained account reference."))}
 Ok(s)
}
fn write(root:&Path,s:&Store)->Result<()>{crate::renderer_storage::atomic(&path(root)?,&serde_json::json!(s)).map_err(|_|AccountError::new("ACCOUNT_RETENTION_STORAGE","Retained account settings could not be saved."))}
pub(super) fn follows(root:&Path)->Result<bool>{Ok(read(root)?.follow_logout)}
pub(super) fn set_follow(root:&Path,value:bool)->Result<()>{let mut s=read(root)?;s.follow_logout=value;write(root,&s)}
pub(super) fn home(root:&Path,id:&str)->Result<PathBuf>{
 if !super::valid_id(id){return Err(AccountError::protocol("Invalid retained account identifier."))}
 let store=read(root)?;
 let home=if let Some(entry)=store.entries.iter().find(|e|e.connection.id==id){root.parent().ok_or_else(||AccountError::protocol("Account parent unavailable."))?.join(&entry.owner).join(id)}else{root.join(id)};
 workspace_service::application_paths::validate_directory_path(&home).map_err(|_|AccountError::protocol("Retained credential home is redirected."))?;Ok(home)
}
/// A retained home can be reused by another primary only while its original
/// owner runtime has released the lease. Keep that lease for the worker lifetime.
pub(super) fn home_lease(root:&Path,home:&Path)->Result<Option<std::sync::Arc<std::fs::File>>>{
 use std::sync::{Arc,Weak,Mutex,OnceLock};use std::collections::HashMap;
 let origin=home.parent().ok_or_else(||AccountError::protocol("Credential home parent unavailable."))?;
 if origin==root{return Ok(None)}
 static LEASES:OnceLock<Mutex<HashMap<PathBuf,Weak<std::fs::File>>>>=OnceLock::new();
 let mut leases=LEASES.get_or_init(Default::default).lock().unwrap_or_else(std::sync::PoisonError::into_inner);
 leases.retain(|_,v|v.strong_count()>0);
 if let Some(lease)=leases.get(origin).and_then(Weak::upgrade){return Ok(Some(lease))}
 let lease=Arc::new(super::lease(origin)?);leases.insert(origin.to_owned(),Arc::downgrade(&lease));Ok(Some(lease))
}
fn same_identity(a:&Connection,b:&Connection)->bool {
 a.id==b.id || a.email.as_ref().zip(b.email.as_ref()).is_some_and(|(a,b)|a.eq_ignore_ascii_case(b))
}
fn entry(root:&Path,c:&Connection)->Result<Entry>{
 let owner=root.file_name().and_then(|s|s.to_str()).filter(|v|v.len()==64&&v.bytes().all(|b|b.is_ascii_hexdigit())).ok_or_else(||AccountError::protocol("Invalid retained owner identity."))?;
 Ok(Entry{owner:owner.into(),connection:c.clone()})
}
pub(super) fn remember(root:&Path,connections:&[Connection])->Result<()>{
 let mut s=read(root)?;
 for c in connections.iter().filter(|c|c.email.is_some()||c.api.is_some()){
  if let Some(e)=s.entries.iter_mut().find(|e|same_identity(&e.connection,c)){
   if e.connection.id==c.id {e.connection=c.clone();} else {*e=entry(root,c)?;}
  }else{s.entries.push(entry(root,c)?);}
 }
 if s.entries.len()>32{return Err(AccountError::new("ACCOUNT_RETENTION_LIMIT","Too many retained account authorizations. Remove an unused connection first."))}write(root,&s)
}
/// Only explicit connection changes publish metadata. Selections and tasks never leave their owner.
pub(super) fn save_connection(root:&Path,previous:&Registry,next:&Registry,id:&str)->Result<()>{
 let c=next.connections.iter().find(|c|c.id==id).ok_or_else(||AccountError::protocol("The connection is unavailable."))?;
 if previous.connections.contains(c){return Ok(())}
 super::save(root,next)?;
 if let Err(error)=remember(root,std::slice::from_ref(c)){super::save(root,previous)?;return Err(error)}
 Ok(())
}
pub(super) fn attach(root:&Path,registry:&mut Registry,primary_email:&str)->Result<()> {
 let mut pool=read(root)?;
 // The previous core reads the pool with deny_unknown_fields. Keep the migration receipt separate.
 let receipt=path(root)?.with_file_name("shared-pool-v1.json");
 let migrate=!receipt.try_exists().map_err(|_|AccountError::protocol("Account migration status is unavailable."))?;
 let initial=pool.entries.len();
 let is_primary=|c:&Connection|c.email.as_ref().is_some_and(|e|e.eq_ignore_ascii_case(primary_email));
 let mut visible=Vec::new();
 // Keep this owner's order. Old registries can include copies that were removed elsewhere.
 for old in &registry.connections {
  if is_primary(old){continue}
  if old.email.is_none() && old.api.is_none(){visible.push(old.clone());continue}
  let current=if let Some(e)=pool.entries.iter().find(|e|same_identity(&e.connection,old)){
   if is_primary(&e.connection){continue}
   e.connection.clone()
  }else{
   // Import only the first active owner's authorized homes. Later owner lists are mirrors.
   if !migrate{continue}
   let home=root.join(&old.id);
   if !home.is_dir(){continue}
   workspace_service::application_paths::validate_directory_path(&home).map_err(|_|AccountError::protocol("Credential home is redirected."))?;
   let present=if old.api.is_some(){super::api::read(&home).is_ok()}else{home.join("auth.json").is_file()||home.join("secrets/codex_auth.age").is_file()};
   if !present{continue}
   pool.entries.push(entry(root,old)?);
   old.clone()
  };
  if current.id!=old.id {
   for id in registry.selected.values_mut().filter(|v|**v==old.id){*id=current.id.clone();}
  }
  if !visible.iter().any(|c|c.id==current.id){visible.push(current);}
 }
 for e in &pool.entries {
  if !is_primary(&e.connection)&&!visible.iter().any(|c|c.id==e.connection.id){visible.push(e.connection.clone());}
 }
 if visible.len()>16{return Err(AccountError::new("ACCOUNT_RETENTION_LIMIT","The retained account list exceeds the sixteen-connection limit."))}
 if pool.entries.len()!=initial{write(root,&pool)?;}
 if migrate{crate::renderer_storage::atomic(&receipt,&serde_json::json!({"schema":1})).map_err(|_|AccountError::protocol("Account migration receipt could not be saved."))?;}
 if visible!=registry.connections {
  let available=|id:&str|id=="host"||visible.iter().any(|c|c.id==id);
  registry.selected.retain(|_,id|available(id));
  registry.threads.retain(|_,v|available(&v.0));
  for b in registry.shared.values_mut(){if !available(&b.connection){b.connection="host".into();}}
  registry.connections=visible;
  super::save(root,registry)?;
 }
 Ok(())
}
pub(super) fn forget(root:&Path,id:&str)->Result<()> {let mut s=read(root)?;s.entries.retain(|e|e.connection.id!=id);write(root,&s)}
pub(super) fn clear(root:&Path)->Result<()> {
 let mut store=read(root)?;
 for entry in &store.entries {let home=home(root,&entry.connection.id)?;if home.exists(){super::credentials::delete(&home)?;}}
 store.entries.clear();write(root,&store)
}

#[cfg(test)] mod tests{
 use super::*;
 #[test] fn saved_selection_and_shared_membership(){assert!(super::super::check_saved_selection_contract());}
 #[test] fn legacy_home_migration_and_replaced_primary_do_not_restore_removed_accounts(){
  let dir=tempfile::tempdir().unwrap();let a=dir.path().join("a".repeat(64));let b=dir.path().join("b".repeat(64));
  std::fs::create_dir(&a).unwrap();std::fs::create_dir(&b).unwrap();
  let child=Connection{id:"1".repeat(32),email:Some("child@example.invalid".into()),label:"Child".into(),plan:None,api:None};
  let gone=Connection{id:"2".repeat(32),email:Some("gone@example.invalid".into()),..child.clone()};
  let pending=Connection{id:"3".repeat(32),email:None,..child.clone()};
  for c in [&child,&gone]{std::fs::create_dir(a.join(&c.id)).unwrap();}
  std::fs::write(a.join(&child.id).join("auth.json"),"synthetic").unwrap();
  let mut r=Registry{schema:1,connections:vec![child.clone(),gone.clone(),pending.clone()],..Default::default()};
  r.selected.insert("thread".into(),child.id.clone());r.selected.insert("removed".into(),gone.id);
  attach(&a,&mut r,"primary@example.invalid").unwrap();
  assert!(r.connections==[child.clone(),pending.clone()] && r.selected.len()==1 && read(&a).unwrap().entries.len()==1);
  let mut stale=r.clone();
  let renewed=Connection{id:"4".repeat(32),..child};remember(&b,&[renewed.clone()]).unwrap();
  attach(&a,&mut r,"primary@example.invalid").unwrap();assert_eq!(r.selected["thread"],renewed.id);
  forget(&b,&renewed.id).unwrap();attach(&a,&mut r,"primary@example.invalid").unwrap();
  attach(&a,&mut stale,"primary@example.invalid").unwrap();
  assert!(r.connections==[pending] && r.selected.is_empty() && stale.connections==r.connections && stale.selected.is_empty());
 }
 #[test] fn three_primaries_share_one_list_despite_old_mirrors(){
  let dir=tempfile::tempdir().unwrap();
  let accounts:Vec<_>=(1..=6).map(|n|Connection{id:format!("{n:032x}"),email:Some(format!("{n}@example.invalid")),label:n.to_string(),plan:None,api:None}).collect();
  let roots=["a","b","c"].map(|s|dir.path().join(s.repeat(64)));
  for root in &roots{std::fs::create_dir(root).unwrap();}
  remember(&roots[0],&accounts[..3]).unwrap();
  for (i,ids) in [(0,vec![1,2]),(1,vec![0,1,2,3,4]),(2,vec![0,5]),(0,vec![1,2])]{
   let mut r=Registry{schema:1,connections:ids.into_iter().map(|idx:usize|accounts[idx].clone()).collect(),..Default::default()};
   attach(&roots[i],&mut r,accounts[i].email.as_deref().unwrap()).unwrap();
   assert_eq!(r.connections.len(),2);
   assert!(accounts[..3].iter().enumerate().all(|(j,c)|r.connections.contains(c)==(i!=j)));
  }
 }
 #[test] fn another_owner_runtime_cannot_share_a_retained_authorization(){
  let dir=tempfile::tempdir().unwrap();let a=dir.path().join("a".repeat(64));let d=dir.path().join("d".repeat(64));std::fs::create_dir(&a).unwrap();std::fs::create_dir(&d).unwrap();let home=a.join("b".repeat(32));std::fs::create_dir(&home).unwrap();
  let original=super::super::lease(&a).unwrap();assert!(home_lease(&d,&home).is_err());drop(original);
  let one=home_lease(&d,&home).unwrap().unwrap();let two=home_lease(&d,&home).unwrap().unwrap();assert!(std::sync::Arc::ptr_eq(&one,&two));assert!(super::super::lease(&a).is_err());drop(one);drop(two);assert!(super::super::lease(&a).is_ok());
 }
 #[test] fn retention_preserves_home_across_primary_changes_without_task_state(){
  let dir=tempfile::tempdir().unwrap();let a=dir.path().join("a".repeat(64));let d=dir.path().join("d".repeat(64));std::fs::create_dir_all(&a).unwrap();std::fs::create_dir_all(&d).unwrap();
  let b=Connection{id:"b".repeat(32),email:Some("b@example.invalid".into()),label:"B".into(),plan:Some("plus".into()),api:None};std::fs::create_dir(a.join(&b.id)).unwrap();
  assert!(follows(&a).unwrap());set_follow(&a,false).unwrap();remember(&a,&[b.clone()]).unwrap();assert!(!follows(&d).unwrap());let mut registry=Registry{schema:1,..Default::default()};attach(&d,&mut registry,"d@example.invalid").unwrap();assert_eq!(registry.connections.len(),1);assert_eq!(home(&d,&b.id).unwrap(),a.join(&b.id));assert!(registry.active.is_empty()&&registry.selected.is_empty()&&registry.shared.is_empty());
  let mut self_registry=Registry{schema:1,..Default::default()};attach(&d,&mut self_registry,"b@example.invalid").unwrap();assert!(self_registry.connections.is_empty());forget(&d,&b.id).unwrap();let mut none=Registry::default();attach(&d,&mut none,"d@example.invalid").unwrap();assert!(none.connections.is_empty());
 }
 #[test] fn invalid_retained_home_is_rejected(){let dir=tempfile::tempdir().unwrap();let root=dir.path().join("a".repeat(64));std::fs::create_dir(&root).unwrap();crate::renderer_storage::atomic(&dir.path().join("retained-accounts.json"),&serde_json::json!({"followLogout":false,"entries":[{"owner":"../escape","connection":{"id":"b".repeat(32),"label":"B","email":null,"plan":null}}]})).unwrap();assert!(home(&root,&"b".repeat(32)).is_err());}
}
