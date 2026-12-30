import {feed,parseHandle,type Post,type Reader} from './pulse-feed';
import {texts,type Target,type TranslationLog} from './pulse-language';
import {style} from './pulse-style';
import {sortableRail} from './pulse-order';

const paths={"signal":"M2 12h4.5l3.1-9 5.1 18 3.1-9H22","back":"M14.5 5l-7 7 7 7","people":"M14 8a4 4 0 11-8 0 4 4 0 018 0M3 20a7 6 0 0114 0M19 6v6m-3-3h6","x":"M6 6l12 12M6 18L18 6","link":"M6 18L18 6H8m10 0v10","play":"M7 4v16l13-8Z","plus":"M12 3v18M3 12h18"};
type Icon=keyof typeof paths;
const icon=(k:Icon)=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[k]+'"/></svg>';
const esc=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const btn=(action:string,k:Icon,title:string)=>'<button class="icon '+action+'" data-do="'+action.split(" ")[0]+'" aria-label="'+title+'" title="'+title+'">'+icon(k)+'</button>';
const img=(url:string,alt='')=>'<img loading="lazy" referrerpolicy="no-referrer" alt="'+esc(alt)+'" src="'+esc(url)+'">';
function face(a:{avatar:string|null,handle:string,loading?:boolean}){
 const url=a.avatar?.startsWith('https://pbs.twimg.com/')?a.avatar:null;
 const busy=a.loading||url&&a.loading!==undefined;
 const initial=esc(a.handle[0]!.toUpperCase());
 return '<span class="avatar"'+(busy?' aria-busy="true"':'')+'>'+(url?img(url,initial):busy?'':initial)+'</span>';
}
const source=(p:Post)=>'https://x.com/'+encodeURIComponent(p.handle)+'/status/'+p.id;
function photo(m:Post['images'][number],kind='banner'){
 return '<span class="'+kind+'">'+img(m.img,m.alt||'')+(m.video?'<span class="play">'+icon('play')+'</span>':'')+'</span>';
}
function cover(p:Post,kind:string){
 const m=p.images[0]??p.quote?.images[0];
 return m?photo(m,kind):'';
}
function pictures(p:Post){
 return '<div class="'+(p.images.length>1?'photos':'single')+'">'+p.images.map(m=>m.video?
  '<a href="'+source(p)+'" target="_blank" rel="noreferrer">'+photo(m)+'</a>':
  '<button data-img="'+esc(m.img)+'" aria-label="Zoom">'+photo(m)+'</button>').join('')+'</div>';
}

interface Options{
 anchor:()=>HTMLButtonElement|undefined;
 observe:(f:()=>void)=>{disconnect():void};
 zh:()=>boolean;
 read:Reader;
 subscribeLanguage:(listener:()=>void)=>()=>void;
 translation?:TranslationLog;
 error:(message:string)=>void;
}
export function mount(env:Options){
 const tr=(zh:string,en:string)=>env.zh()?zh:en;
 const host=document.createElement('div');
 host.dataset.codeCodexOwned='pulse';
 const root=host.attachShadow({mode:'open'});
 root.innerHTML='<style>'+style+'</style><section id="float" role="dialog" tabindex="-1" hidden></section><dialog></dialog>';
 document.body.append(host);
 const pop=root.querySelector<HTMLElement>('#float')!,dialog=root.querySelector('dialog')!;
 const trigger=document.createElement('button');
 trigger.type='button';trigger.dataset.codeCodexPulse='';
 trigger.setAttribute('aria-haspopup','dialog');
 trigger.style.position='relative';
 trigger.innerHTML=icon('signal')+'<i hidden style="position:absolute;right:1px;top:2px;width:6px;height:6px;border-radius:50%;background:#3684ee"></i>';
 trigger.querySelector('svg')!.setAttribute('style','width:16px;height:16px;stroke:currentColor;stroke-width:1.8;stroke-linejoin:round;stroke-linecap:round;fill:none');
 const $=<T extends HTMLElement=HTMLElement>(q:string)=>pop.querySelector<T>(q)!;
 const unread=new Set<string>();
 let sorting:ReturnType<typeof sortableRail>|undefined;
 let mode='',timer=0,closing=0,top=0,left=0,selected='',bar:Animation|undefined;
 const target=():Target=>env.zh()?'zh':'en';
 const store=feed(env.read,refresh,env.error,{target,paint},showChecked,env.translation);
 const message=(p:Post)=>p.translations?.[target()]??p.text;
 function content(p:Post,preview=false){
  const item=preview&&!p.text&&p.quote?p.quote:p;
  return '<span data-text="'+item.id+'">'+esc(message(item)||(preview?tr('查看媒体','Media'):''))+'</span>';
 }
 function paint(){
  if(!mode)return;
  const index=new Map(texts(store.posts()).map(p=>[p.id,p]));
  for(const node of pop.querySelectorAll<HTMLElement>('[data-text]')){
   const item=index.get(node.dataset.text!);
   if(!item)continue;
   const text=pop.classList.contains('original')?item.text:message(item);
   if(item.text&&node.textContent!==text)node.textContent=text;
  }
  const toggle=$('.translation');
  if(toggle)toggle.hidden=!textsForDetail(index.get(selected));
 }
 function textsForDetail(p?:Post){
  return p&&texts([p]).some(t=>t.translations?.zh&&t.translations.zh!==t.text);
 }
 const title=()=>tr('X新闻','X News');
 function showChecked(){
  if(mode!=='feed')return;
  const last=store.lastChecked();
  const node=$('.checked');
  node.textContent=last?tr('上次查询 ','Last checked ')+new Date(last).toTimeString().slice(0,8):'';
  node.hidden=!last;
 }
 function age(p:Post){
  const minutes=Math.floor((Date.now()-p.ts)/60000);
  return minutes<1?tr('刚刚','Now'):minutes<60?minutes+tr(' 分钟前','m ago'):minutes<1440?Math.floor(minutes/60)+tr(' 小时前','h ago'):Math.floor(minutes/1440)+tr(' 天前','d ago');
 }
 function badge(){trigger.querySelector('i')!.hidden=!unread.size;}
 function author(p:Post,full=false){
  return '<div class="row author">'+face(p)+'<b>'+esc(p.name)+'</b><span class="grow"></span><time>'+(full?'@'+esc(p.handle):age(p))+'</time></div>';
 }
 function article(p:Post,detail=false){
  const q=p.quote;
  const toggle=detail&&env.zh()?'<div class="row translation" '+(textsForDetail(p)?'':'hidden')+'><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h12M9 2v3M5 8c2 4 4 6 7 8M13 5c-1 6-5 10-10 13M12 21l5-12 5 12M14 17h6"/></svg><span>自动翻译</span><button data-do="translate">显示原文</button></div>':'';
  return '<article class="detail">'+author(p,true)+toggle+'<p>'+content(p)+'</p>'+pictures(p)+
    (q?'<blockquote><b>'+esc(q.name)+'</b><p>'+content(q)+'</p>'+pictures(q)+'</blockquote>':'')+
    '<div class="row"><small class="grow">'+new Date(p.ts).toLocaleString(env.zh()?'zh-CN':'en-US')+'</small><a class="orig" target="_blank" rel="noreferrer" href="'+source(p)+'">'+tr('查看原帖','View on X')+icon('link')+'</a></div></article>';
 }
 function head(name:string,tools='',back=true){
  return '<div class="row fhead">'+(back?btn('back','back',tr('返回','Back')):'')+'<div class="grow"><h2>'+esc(name)+'</h2>'+(!back?'<small class="checked" hidden></small>':'')+'</div>'+tools+btn('close','x',tr('关闭','Close'))+'</div>';
 }
 function position(){
  if(pop.hidden)return;
  const r=trigger.getBoundingClientRect();
  pop.style.top=(r.bottom+8)+'px';
  pop.style.right=Math.max(12,innerWidth-r.right-114)+'px';
  pop.style.maxHeight=Math.max(0,innerHeight-r.bottom-20)+'px';
 }
 function cancel(){sorting?.cancel();sorting=undefined;clearTimeout(timer);clearTimeout(closing);bar?.cancel();bar=undefined;}
 function close(){
  if(!mode)return;
  cancel();mode='';dialog.close();trigger.style.removeProperty('background-color');
  pop.classList.add('closing');
  closing=window.setTimeout(()=>{pop.hidden=true;pop.replaceChildren();},175);
 }
 function show(kind:string,markup:string){
  cancel();mode=kind;
  // Host-wide attribute selectors invalidate the whole conversation for
  // aria-expanded changes. This button opens a dialog, not a disclosure.
  trigger.style.backgroundColor='var(--color-background-secondary-ghost-hover)';
  pop.hidden=false;
  pop.className=kind+(kind==='toast'?' open':'');pop.innerHTML=markup;
  showChecked();
  pop.ariaLabel=$('h2')?.textContent||title();position();
  if(kind!=='toast')pop.focus({preventScroll:true});
 }
 function countdown(duration:number){
  clearTimeout(timer);bar?.cancel();
  bar=$('#timer').animate([{transform:'scaleX(1)'},{transform:'scaleX(0)'}],{duration,fill:'forwards'});
  timer=window.setTimeout(close,duration);
 }
 pop.onpointerenter=()=>{if(mode==='toast'){clearTimeout(timer);bar?.pause();}};
 pop.onpointerleave=()=>{if(mode==='toast')countdown(950);};
 function toast(p:Post,preview=false){
  selected=p.id;
  show('toast','<button class="notice" data-id="'+p.id+'"'+(preview?' data-preview':'')+'>'+author(preview?{...p,ts:Date.now()}:p)+'<p class="words">'+content(p,true)+'</p>'+cover(p,'banner')+'</button>'+btn('close','x',tr('关闭','Close'))+'<div id="timer"></div>');
  if(!pop.matches(':hover'))countdown(5200);
 }
 function arrows(){
  const r=$('.rail');if(!r)return;
  $<HTMLButtonElement>('.prev').disabled=r.scrollLeft<2;
  $<HTMLButtonElement>('.forward').disabled=r.scrollLeft+r.clientWidth>=r.scrollWidth-2;
 }
 function flip(d:number){
  const r=$('.rail');
  r.scrollBy({left:d*r.clientWidth*.6,behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'instant':'smooth'});
 }
 function remember(){
  if(mode==='feed'){top=$('.scroll').scrollTop;left=$('.rail').scrollLeft;}
 }
 function list(){
  const posts=store.posts(),authors=store.authors();
  const hot=new Set(posts.filter(p=>unread.has(p.id)).map(p=>p.handle.toLowerCase()));
  const rail=authors.map(p=>'<button data-profile="'+p.handle+'" class="'+(hot.has(p.handle.toLowerCase())?'new':'')+'" title="@'+p.handle+'">'+face(p)+'<span>'+esc(p.name)+'</span></button>').join('');
  const rows=posts.map(p=>'<button class="entry" data-id="'+p.id+'">'+face(p)+'<div class="grow"><div class="row"><b>'+esc(p.name)+'</b>'+(unread.has(p.id)?'<i class="dot"></i>':'')+'</div><div class="words">'+content(p,true)+'</div><time>'+age(p)+'</time></div>'+cover(p,'thumb')+'</button>').join('');
  const controls=btn('prev flip','back',tr('上一组账号','Previous'))+btn('forward flip','back',tr('下一组账号','Next'))+btn('edit','people',tr('管理订阅','Subscriptions'));
  const empty=!authors.length?tr('添加账号，开始订阅','Add an account'):authors.some(a=>a.failed)?'Public feed unavailable. Retrying next minute.':tr('近三天暂无动态','No updates in the past three days');
  show('feed',head(title(),controls,false)+'<div class="rail">'+rail+'</div><div class="sep">'+tr('历史动态','Recent posts')+'</div><div class="scroll">'+(rows||'<div class="empty">'+empty+'</div>')+'</div>');
  const r=$('.rail');r.onscroll=arrows;r.scrollLeft=left;arrows();
  sorting=sortableRail(r,store.reorder);
  r.onwheel=e=>{if(Math.abs(e.deltaY)>Math.abs(e.deltaX)&&r.scrollWidth>r.clientWidth){e.preventDefault();flip(Math.sign(e.deltaY));}};
  $('.scroll').scrollTop=top;
 }
 function profile(h:string){
  selected=h;
  const posts=store.posts().filter(p=>p.handle.toLowerCase()===h.toLowerCase());
  posts.forEach(p=>unread.delete(p.id));badge();
  show('profile',head('@'+h,'<small>'+tr('近三天','Last 3 days')+'</small>')+'<div class="scroll">'+(posts.map(p=>article(p)).join('')||'<div class="empty">'+tr('暂无动态','No posts yet')+'</div>')+'</div>');
 }
 function detail(p:Post){
  show('detailView',head(tr('动态详情','Post'))+'<div class="scroll">'+article(p,true)+'</div>');
 }
 const accountLabel=(a:ReturnType<typeof store.authors>[number])=>esc(a.name)+'<small>@'+a.handle+(a.failed?' · Public feed unavailable':'')+'</small>';
 function refreshAvatars(){
  for(const a of store.authors()){
   if(a.loading)continue;
   const row=mode==='menu'?$('[data-remove="'+a.handle+'"]')?.parentElement:$('[data-profile="'+a.handle+'"]');
   const placeholder=row?.querySelector(a.avatar?'.avatar:not(:has(img))':'.avatar[aria-busy]:empty');
   if(!placeholder)continue;
   const label=placeholder.nextElementSibling!;
   placeholder.outerHTML=face(a);
   if(mode==='menu')label.innerHTML=accountLabel(a);
   else label.textContent=a.name;
  }
 }
 function edit(){
  const rows=store.authors().map(a=>'<div class="account row">'+face(a)+'<div class="grow">'+accountLabel(a)+'</div><button class="toggle" data-remove="'+a.handle+'">'+tr('移除','Remove')+'</button></div>').join('');
  show('menu',head(tr('管理订阅','Subscriptions'))+'<form class="account"><input required placeholder="@username / https://x.com/…" aria-label="X account"><button class="toggle off">'+icon('plus')+tr('添加','Add')+'</button></form><div class="muted" role="status">'+tr('每分钟更新 · 保留近三天的公开动态','Every minute · Public posts from the last 3 days')+'</div><div class="scroll">'+rows+'</div>');
  const input=$<HTMLInputElement>('input');input.focus();
  $('form').onsubmit=e=>{
   e.preventDefault();const h=parseHandle(input.value);
   if(!h)$('.muted').textContent='Enter a valid X handle.';
   else if(!store.follow(h))$('.muted').textContent=tr('已在订阅列表中','Already following');
   else edit();
  };
 }
 function refresh(batch:Post[]){
  const posts=store.posts(),ids=new Set(posts.map(p=>p.id));
  for(const id of unread)if(!ids.has(id))unread.delete(id);
  batch.forEach(p=>unread.add(p.id));badge();
  const latest=posts.find(p=>batch.includes(p));
  if(!mode&&latest&&trigger.isConnected&&!document.hidden){toast(latest);return;}
  if(mode==='menu')refreshAvatars();
  else if(mode==='feed'){
   remember();
   if(!sorting?.active&&!top&&!pop.matches(':hover')&&root.activeElement===pop)return list();
   refreshAvatars();
   if((latest||!$('.entry'))&&!$('.fresh'))$('.scroll').insertAdjacentHTML('beforebegin','<button class="fresh" data-do="latest">'+tr('查看最新动态','See latest posts')+'</button>');
  }else if(mode==='profile'&&batch.some(p=>p.handle.toLowerCase()===selected.toLowerCase())&&!$('.fresh')){
   $('.scroll').insertAdjacentHTML('beforebegin','<button class="fresh" data-do="reload">'+tr('查看最新动态','See latest posts')+'</button>');
  }
 }
 pop.onclick=e=>{
  const b=(e.target as Element).closest('button');if(!b)return;
  const {id,profile:h,img:picture,remove,do:action}=b.dataset;
  remember();
  if(id){
   const p=store.posts().find(p=>p.id===id);if(!p){list();return;}
   if(!b.hasAttribute('data-preview')){store.translate();unread.delete(id);badge();}
   selected=id;detail(p);
  }else if(h)profile(h);
  else if(action==='translate'){
   const original=pop.classList.toggle('original');
   $('.translation span').textContent=original?'原文':'自动翻译';
   b.textContent=original?'显示译文':'显示原文';
   paint();
  }
  else if(picture){dialog.innerHTML=img(picture);dialog.showModal();}
  else if(remove){store.unfollow(remove);edit();}
  else if(action==='back')list();
  else if(action==='edit')edit();
  else if(action==='reload')profile(selected);
  else if(action==='latest'){top=0;list();}
  else if(action==='close'){close();trigger.focus();}
  else if(action==='prev'||action==='forward')flip(action==='prev'?-1:1);
 };
 dialog.onclick=()=>dialog.close();
 dialog.onclose=()=>dialog.replaceChildren();
 trigger.onclick=()=>{if(mode&&mode!=='toast')close();else{top=left=0;unread.clear();badge();list();store.translate();}};
 const ac=new AbortController(),signal=ac.signal;
 function avatarSettled(e:Event){
  const image=e.target;
  if(!(image instanceof HTMLImageElement)||!image.parentElement?.matches('.avatar[aria-busy]'))return;
  const avatar=image.parentElement;
  avatar.removeAttribute('aria-busy');
  if(e.type==='error')avatar.textContent=image.alt;
 }
 pop.addEventListener('load',avatarSettled,{capture:true,signal});
 pop.addEventListener('error',avatarSettled,{capture:true,signal});
 document.addEventListener('pointerdown',e=>{
  if(mode&&!e.composedPath().includes(host)&&!e.composedPath().includes(trigger))close();
 },{capture:true,signal});
 document.addEventListener('keydown',e=>{
  if(e.key!=='Escape'||!mode||dialog.open)return;
  if(sorting?.active){e.preventDefault();e.stopPropagation();sorting.cancel();return;}
  if(mode!=='toast'){e.stopPropagation();trigger.focus();}
  close();
 },{capture:true,signal});
 window.addEventListener('resize',()=>{position();arrows();},{signal});
 function attach(){
  const share=env.anchor();
  if(!share){trigger.remove();close();return;}
  if(trigger.title!==title())trigger.title=trigger.ariaLabel=title();
  if(share.previousElementSibling!==trigger){
   trigger.className=share.className;
   share.before(trigger);position();
  }
 }
 let locale=target();
 const unsubscribe=env.subscribeLanguage(()=>{
  if(locale===target())return;
  locale=target();attach();store.translate();
  const scroll=$('.scroll')?.scrollTop??0;
  if(mode==='feed'){remember();list();}
  else if(mode==='profile')profile(selected);
  else if(mode==='menu'){
   const value=$<HTMLInputElement>('input').value;
   edit();$<HTMLInputElement>('input').value=value;
  }else if(mode){
   const p=store.posts().find(item=>item.id===selected);
   if(!p)close();
   else if(mode==='toast')toast(p,!!$('.notice[data-preview]'));
   else detail(p);
  }
  if(scroll&&$('.scroll'))$('.scroll').scrollTop=scroll;
 });
 const observer=env.observe(attach);
 attach();
 const dispose=()=>{unsubscribe();ac.abort();observer.disconnect();store.close();cancel();trigger.remove();host.remove();};
 return Object.assign(dispose,{
  hasPosts:()=>store.posts().length>0,
  preview(){
   const latest=store.posts()[0];
   if(latest&&trigger.isConnected)toast(latest,true);
  }
 });
}
