import {texts,translator,type Target,type TranslationLog} from './pulse-language';

const subscriptions='code-codex:pulse-subscriptions:v1';
const defaults=['OpenAI','sama','thsottiaux','elonmusk','SpaceX','AnthropicAI','NASA'];
const previousDefaults=['GoogleDeepMind','thsottiaux'].map(last=>JSON.stringify(['elonmusk','OpenAI','sama','AnthropicAI','SpaceX','NASA',last]));
const ordered='code-codex:pulse-manual-order:v1';
const minute=60000, tick=10000, burst=5*minute, lifetime=72*60*minute;
type Author={handle:string,name:string,avatar:string|null};
type Photo={img:string,alt:string|null,video:boolean};
export type Post=Author&{id:string,root?:string,ts:number,lang?:string,text:string,images:Photo[],quote?:Post,translations?:Partial<Record<Target,string>>};
type Batch={account:Author,posts:Post[]}|{unavailable:true};
type Cache={account?:Author,posts:Post[],checked:number,failed:boolean};
export type Reader=(handle:string,seen:string[],root?:string,burst?:boolean)=>Promise<Batch>;
const valid=/^[a-zA-Z0-9_]{1,15}$/;
export function parseHandle(input:string){
 const h=input.trim().replace(/^https?:\/\/(?:www\.)?(?:x|twitter)\.com\//i,'').replace(/^@/,'').split(/[/?#]/)[0]!;
 return valid.test(h)?h:'';
}
function accounts(migrate=false):string[]{
 const saved=localStorage.getItem(subscriptions);
 if(!saved)return defaults;
 if(migrate&&previousDefaults.includes(saved)&&!localStorage.getItem(ordered)){
  localStorage.setItem(subscriptions,JSON.stringify(defaults));
  return defaults;
 }
 try{return (JSON.parse(saved) as string[]).filter(h=>valid.test(h));}catch{return defaults;}
}
function request<T>(req:IDBRequest<T>):Promise<T>{
 return new Promise((ok,fail)=>{req.onsuccess=()=>ok(req.result);req.onerror=()=>fail(req.error);});
}
const fresh=(p:Post)=>p.ts>Date.now()-lifetime;
export function feed(read:Reader,update:(batch:Post[])=>void,error:(message:string)=>void,
 language:{target:()=>Target,paint:()=>void},onChecked:()=>void,log?:TranslationLog){
 const dbName='code-codex-pulse-v1';
 const open=indexedDB.open(dbName,1);
 open.onupgradeneeded=()=>open.result.createObjectStore('feeds');
 const db=request(open);
 const channel=new BroadcastChannel(dbName);
 // A quiet check updates only the timestamp, under the same account lock.
 const stamp=(key:string)=>dbName+':checked:'+key;
 const replyStamp=(key:string)=>dbName+':replies:'+key;
 const lastReply=(key:string)=>Number(localStorage.getItem(replyStamp(key)));
 const lastCheck=(key:string,c:Cache)=>Math.max(c.checked,Number(localStorage.getItem(stamp(key))));
 const records=new Map<string,Cache>();
 let handles=accounts(true),closed=false,timer=0,running=false;
 const active=(key:string)=>!closed&&handles.some(h=>h.toLowerCase()===key);
 async function cached(key:string):Promise<Cache>{
  const store=(await db).transaction('feeds').objectStore('feeds');
  const c:Cache|undefined=await request(store.get(key));
  if(!c)return {posts:[],checked:0,failed:false};
  c.checked=lastCheck(key,c);
  return c;
 }
 async function save(key:string,value?:Cache){
  const tx=(await db).transaction('feeds','readwrite'),store=tx.objectStore('feeds');
  if(value)store.put(value,key);else store.delete(key);
  await new Promise<void>((ok,fail)=>{tx.oncomplete=()=>ok();tx.onabort=()=>fail(tx.error);});
 }
 // Release the polling lock before calling the translator. Merge into the latest
 // snapshot so a late result cannot resurrect removed or expired posts.
 const pending=new Set<string>(),engine=translator(log);
 const translated=new Map<string,string>();
 async function localize(key:string){
  const target=language.target(),task=key+':'+target;
  const posts=records.get(key)?.posts;
  if(!posts?.length||pending.has(task)||!active(key))return;
  const head=posts[0]!.id;
  if(translated.get(task)===head)return;
  pending.add(task);
  try{
   const {result,complete}=await engine.translate(posts,target,()=>active(key)&&language.target()===target);
   if(!active(key))return;
   if(complete&&!result.size)translated.set(task,head);
   if(!result.size)return;
   await navigator.locks.request(dbName+':'+key,async()=>{
    const c=await cached(key);
    if(!active(key)||!c.account)return;
    for(const post of texts(c.posts)){
     const text=result.get(post.id);
     if(text)(post.translations??={})[target]=text;
    }
    await save(key,c);
    if(!active(key))return;
    if(complete)translated.set(task,head);
    records.set(key,c);channel.postMessage(key);
    if(target===language.target())language.paint();
   log?.('saved',{target,count:result.size});
   });
  }catch(e){if(!closed)log?.('failed',{stage:'cache',target,error:(e as Error).name});}
  finally{pending.delete(task);}
 }
 // A single final check covers replies posted between the last tick and expiry.
 function roots(posts:Post[],last:number){
  const cutoff=Math.max(last,Date.now()-tick)-burst;
  return posts.filter(p=>!p.root&&p.ts>cutoff);
 }
 async function sync(h:string,checked:number){
  const key=h.toLowerCase();
  if(!active(key))return;
  await navigator.locks.request(dbName+':'+key,async()=>{
   if(!active(key))return;
   let c=await cached(key);
   if(!active(key))return;
   const initialized=!!c.account;
   if(records.get(key)?.checked!==c.checked){
    records.set(key,c);
    if(initialized)update([]);
   }
   const profile=checked>=c.checked+minute;
   const last=lastReply(key);
   if(!profile&&checked<last+tick)return;
   const prior=c.posts.filter(fresh),ids=new Set(prior.map(p=>p.id)),added:Post[]=[];
   function merge(posts:Post[]){
    for(const post of posts){
     if(!fresh(post)||ids.has(post.id))continue;
     ids.add(post.id);added.push(post);
    }
   }
   let changed=prior.length!==c.posts.length;
   if(profile){
    const result=await read(h,[...ids]).catch(()=>null);
    if(!active(key))return;
    if(result&&'account' in result){
     merge(result.posts);
     const a=result.account;
     changed ||= c.failed||a.handle!==c.account?.handle||a.name!==c.account.name||a.avatar!==c.account.avatar;
     c={account:a,posts:prior,failed:false,checked};
    }else{
     changed ||= !c.failed;
     c={...c,posts:prior,checked,failed:true};
    }
   }
   const watch=roots(checked>=last+tick?added.concat(prior):added,last);
   for(const root of watch){
    const result=await read(h,[...ids],root.id,root.ts+burst>checked).catch(()=>null);
    if(!active(key))return;
    if(result&&'account' in result)merge(result.posts);
   }
   if(watch.length)localStorage.setItem(replyStamp(key),String(checked));
   if(!changed&&!added.length){
    if(profile)localStorage.setItem(stamp(key),String(checked));
    records.set(key,c);
    if(profile)void localize(key);
    return;
   }
   c.posts=added.concat(prior);
   await save(key,c);
   if(!active(key))return;
   records.set(key,c);
   channel.postMessage(key);
   update(initialized?added:[]);
   void localize(key);
  });
 }
 const report=(e:unknown)=>{if(!closed)error('Pulse storage: '+String(e));};
 const due=(h:string)=>(records.get(h.toLowerCase())?.checked??0)+minute;
 function nextReply(h:string){
  const key=h.toLowerCase(),c=records.get(key),last=lastReply(key);
  return c&&roots(c.posts,last).length?last+tick:Infinity;
 }
 function poll(){
  if(running||closed)return;
  clearTimeout(timer);
  running=true;
  const checked=Date.now(),queue=handles.filter(h=>due(h)<=checked||nextReply(h)<=checked);
  // Bootstrap with a known working public profile before untested or failed ones.
  const first=queue.findIndex(h=>records.get(h.toLowerCase())?.failed===false);
  if(first>0)queue.unshift(...queue.splice(first,1));
  async function next(){
   while(queue.length&&!closed)await sync(queue.shift()!,checked);
  }
  // Share one guest page across at most four outstanding reads.
  void Promise.all(Array.from({length:Math.min(4,queue.length)},next)).then(()=>{
   running=false;
   if(closed||!handles.length)return;
   onChecked();
   // Align restored and newly followed accounts without re-reading any early.
   const now=Date.now(),deadline=Math.max(...handles.map(due));
   timer=window.setTimeout(poll,handles.some(h=>!records.has(h.toLowerCase()))?0:
    Math.max(0,Math.min(now-checked>=minute?now+minute:deadline,...handles.map(nextReply))-now));
  },e=>{
   running=false;report(e);
   if(!closed)timer=window.setTimeout(poll,minute);
  });
 }
 channel.onmessage=({data:key})=>{
  if(active(key))void cached(key).then(c=>{if(active(key)){const same=records.get(key)?.checked===c.checked;
   records.set(key,c);if(same)language.paint();else update([]);
  }}).catch(report);
 };
 function reload(){
  const previous=handles;
  handles=accounts();
  for(const key of records.keys())if(!active(key)){
   records.delete(key);translated.delete(key+':zh');translated.delete(key+':en');
  }
  update([]);if(handles.some(h=>!previous.includes(h)))poll();
 }
 const change=(e:StorageEvent)=>{if(e.key===subscriptions)reload();};
 window.addEventListener('storage',change);
 // Hydrate the entire list before polling begins. Sweep abandoned
 // records left by subscription changes while this window was closed.
 async function restore(){
  const conn=await db;
  const tx=conn.transaction('feeds','readwrite'),store=tx.objectStore('feeds');
  const [keys,values]=await Promise.all([request(store.getAllKeys()),request(store.getAll())]);
  if(closed)return;
  const subscribed=new Set(accounts().map(h=>h.toLowerCase()));
  keys.forEach((id,i)=>{
   const key=String(id),c=values[i] as Cache;
   if(!subscribed.has(key)){store.delete(id);localStorage.removeItem(stamp(key));localStorage.removeItem(replyStamp(key));return;}
   c.checked=lastCheck(key,c);
   const posts=c.posts.filter(fresh);
   if(posts.length!==c.posts.length){c.posts=posts;store.put(c,id);}
   if(active(key))records.set(key,c);
  });
  if(records.size)update([]);
 }
 void restore().catch(report).finally(poll);
 return {
  translate(){engine.prime(language.target());for(const key of records.keys())void localize(key);},
  lastChecked:()=>Math.max(0,...handles.map(h=>Math.max(records.get(h.toLowerCase())?.checked??0,lastReply(h.toLowerCase())))),
  authors:()=>handles.map(handle=>{
   const c=records.get(handle.toLowerCase());
   return {...(c?.account??{name:handle,avatar:null}),handle,failed:c?.failed,loading:!c?.account&&!c?.failed};
  }),
  posts:()=>[...records.values()].flatMap(c=>c.posts.filter(fresh)).sort((a,b)=>b.ts-a.ts),
  reorder(order:string[]){
   const current=accounts();
   if(order.length!==current.length||!current.every(h=>order.includes(h)))return false;
   if(!localStorage.getItem(ordered))localStorage.setItem(ordered,'true');
   localStorage.setItem(subscriptions,JSON.stringify(order));
   handles=order;
   return true;
  },
  follow(h:string){
   const list=accounts();
   if(list.some(a=>a.toLowerCase()===h.toLowerCase()))return false;
   localStorage.setItem(subscriptions,JSON.stringify([...list,h]));reload();return true;
  },
  unfollow(h:string){
   localStorage.setItem(subscriptions,JSON.stringify(accounts().filter(a=>a!==h)));
   localStorage.removeItem(stamp(h.toLowerCase()));localStorage.removeItem(replyStamp(h.toLowerCase()));
   void save(h.toLowerCase()).catch(report);reload();
  },
  close(){
   closed=true;engine.close();clearTimeout(timer);channel.close();
   window.removeEventListener('storage',change);
   void db.then(d=>d.close()).catch(()=>{});
  }
 };
}
