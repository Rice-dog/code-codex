import {DEFAULTS as lunarWebDefaults, RANGES as lunarWebRanges} from '../packages/explorer-ui/plugins/appearance/lunar-earthrise/original/components/ui/options.mjs';
import {builtExplorerTag} from './ui-build-identity.mjs';
import {assertCatalogMatchesDeclarations} from './plugin-catalog-contract.mjs';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import {launchFixture,delay} from './browser-fixture.mjs';
import {pluginAssetPath,verifiedPluginSources} from './plugin-package-files.mjs';
const root=resolve(import.meta.dirname,'..'),ui=resolve(root,'packages/explorer-ui');
const catalog=JSON.parse(readFileSync(resolve(ui,'dist/plugins/catalog.json'),'utf8'));
assertCatalogMatchesDeclarations(catalog,root);assert.equal(catalog.filter(p=>p.category==='file-preview').length,10);
const gitMeta=JSON.parse(readFileSync(resolve(ui,'dist/plugins/developer-tools/git-history/git-history.metafile.json'),'utf8'));
assert.ok(Object.keys(gitMeta.inputs).every(path=>!path.endsWith('/bridge.ts')&&!path.endsWith('/runtime-information.ts')),'downloaded Git does not bundle host bootstrap consumers');
const gitBootstrap={codexVersion:'fixture-preserved'},gitWindow={__CODE_CODEX_BOOTSTRAP__:gitBootstrap};
runInNewContext(readFileSync(pluginAssetPath(resolve(ui,'dist/plugins'),catalog.find(p=>p.id==='git-history')),'utf8'),{window:gitWindow,Symbol,Map});
assert.equal(gitWindow.__CODE_CODEX_BOOTSTRAP__,gitBootstrap,'Git preload preserves the host bootstrap');
const version=JSON.parse(readFileSync(resolve(ui,'package.json'),'utf8')).version,tag=builtExplorerTag(root);
const previewPreferences=catalog.filter(p=>p.category==='file-preview').map(p=>'code-codex.'+p.id);
const startup={enabled:true,source:'video',backgroundId:'particle-image',backgroundFadeSeconds:3,minimumVisiblePercent:45,fadePercent:3,clipStart:29,clipEnd:60.093016,playbackRate:1,videoBrightness:1.4,videoFit:'cover'};
const opacity={enabled:true,values:{navigation:44,sidebar:55,tree:60,conversation:42,preview:43,tabs:71,composer:81,utility:50,login:49}};
const seed={ 'code-codex:previewers:v1':JSON.stringify(previewPreferences),'code-codex:appearance-plugins:v1':JSON.stringify(['code-codex.glow-horizon-background']),'code-codex:startup-transition:v1':JSON.stringify(startup),'code-codex.surface-opacity.v1':JSON.stringify(opacity)};
const upgradeSeed={...seed,'code-codex:startup-transition:v1':JSON.stringify({...startup,source:'background',backgroundId:'cloud-train'}),'code-codex:glow-horizon-background:v1':JSON.stringify({rimColor:'#3578aa',wheelSensitivity:1.4})};
const setup=`
window.upgradeFixture=location.search==='?upgrade';
if(upgradeFixture&&!localStorage.getItem('fixture-upgrade-seeded')){
  for(const [key,value] of Object.entries(${JSON.stringify(upgradeSeed)}))localStorage.setItem(key,value);
  localStorage.setItem('fixture-packages','["audio-preview"]');
  localStorage.setItem('fixture-upgrade-seeded','true');
}
window[Symbol.for('code-codex:background-modules:v1')]=new Map([['glow-horizon',{id:'glow-horizon',api:1,version:'1.0.0',exports:{},fixtureStale:true}]]);
window.errors=[];addEventListener('error',e=>errors.push(e.message));addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));window.calls=[];window.packages=${JSON.stringify(catalog)};window.packageJobs={};window.installed=new Set(JSON.parse(localStorage.getItem('fixture-packages')||'[]'));
window.queued=[];window.started=[];window.activeDownloads=new Set();
window.promote=()=>{while(activeDownloads.size<5&&queued.length){const id=queued.shift();activeDownloads.add(id);started.push(id);packageJobs[id].phase='downloading';}};
window.finishDownload=(id,status='installed')=>{
  activeDownloads.delete(id);const index=queued.indexOf(id);if(index>=0)queued.splice(index,1);
  packageJobs[id].phase=status;
  if(status==='installed'){installed.add(id);localStorage.setItem('fixture-packages',JSON.stringify([...installed]));}
  promote();
};
window.__CODE_CODEX_BOOTSTRAP__={token:'fixture',codexVersion:'26.930.7945.0',supported:true};window.__codeCodex={request:async({method,params})=>{
calls.push({method,params});
if(method==='explorer.plugins.status')return packages.map(p=>({id:p.id,category:p.category,installed:installed.has(p.id),previousDownload:upgradeFixture&&params?.includePreviousTools&&p.id==='git-history',phase:packageJobs[p.id]?.phase,downloaded:packageJobs[p.id]?.bytes??0,error:packageJobs[p.id]?.error,total:p.size+(p.resources??[]).reduce((a,r)=>a+r.size,0)}));
if(method==='explorer.plugins.cancel'){if(upgradeFixture)finishDownload(params.id,'cancelled');else if(packageJobs[params.id])packageJobs[params.id].cancelled=true;return {};}
if(method==='explorer.plugins.install'&&upgradeFixture){
  if(!params.enqueueOnly)throw Error('Upgrade should use a short queue admission request');
  for(const id of params.ids??[params.id])if(!packageJobs[id]||['failed','cancelled'].includes(packageJobs[id].phase)){packageJobs[id]={phase:'queued',bytes:0};queued.push(id);}
  promote();return {accepted:true};
}
if(method==='explorer.plugins.install'){const job=packageJobs[params.id]={phase:'downloading',bytes:0};window.maxDownloads=Math.max(window.maxDownloads||0,Object.values(packageJobs).filter(j=>['downloading','verifying'].includes(j.phase)).length);if(window.slowPackage===params.id){const p=packages.find(p=>p.id===params.id),total=p.size+(p.resources??[]).reduce((a,r)=>a+r.size,0);job.bytes=Math.floor(total/2);while(!window.finishTransfer&&!job.cancelled)await new Promise(r=>setTimeout(r,40));job.phase='verifying';job.bytes=total;while(!window.finishVerify&&!job.cancelled)await new Promise(r=>setTimeout(r,40));}await new Promise(r=>setTimeout(r,220));if(window.failPackage===params.id){window.failPackage=null;job.phase='failed';job.error='Fixture network interruption';throw Error(job.error);}if(job.cancelled){job.phase='cancelled';throw Error('Download cancelled');}job.bytes=packages.find(p=>p.id===params.id).size;installed.add(params.id);localStorage.setItem('fixture-packages',JSON.stringify([...installed]));job.phase='installed';return {installed:true};}
if(method==='explorer.plugins.load'){if(!installed.has(params.id))throw Error('Download plugin first');const sources=await(await fetch('/sources/'+params.id)).json();for(const source of sources)(0,eval)(source);return {};}
if(method==='explorer.settings.get'||method==='explorer.settings.set')return {collapsed:false,panelWidth:260};
if(method==='explorer.context')return {threadId:params.threadId,projectName:'Fixture',rootName:'Fixture',compatible:true};
if(method==='explorer.list')return {entries:[{name:'README.md',relativePath:'README.md',kind:'file'}]};
if(method==='explorer.watch.start')return {watching:true};
if(method==='explorer.window.transparency.set')return {enabled:params.enabled,background:'transparent'};
if(method==='explorer.git.history'){if(window.gitDelay)await new Promise(r=>setTimeout(r,window.gitDelay));return {branch:'main',detached:false,commits:[{hash:'a'.repeat(40),shortHash:'aaaaaaa',author:'Fixture Author',authoredAt:'2026-10-08T00:00:00Z',subject:'Verified downloaded history'}],hasMore:false};}
return {};}};`;
const home=`<nav data-app-navigation-rail="true"><button data-sidebar-destination="builtin:home" aria-current="page">Home</button></nav><button hidden data-app-shell-sidebar-trigger></button><div data-app-shell-workspace-row="true"><aside class="app-shell-left-panel"><div class="sidebar-navigation"><button data-app-action-sidebar-thread-active="true" data-app-action-sidebar-thread-host-id="local" data-app-action-sidebar-thread-kind="local" data-app-action-sidebar-thread-id="local:thread_startup_source_001">Fixture project</button></div></aside><div data-app-shell-active-page="true" style="display:contents"><div class="_Workspace_fixture" data-app-shell-page-surface="true"><header data-app-shell-titlebar="true"><span data-app-shell-titlebar-content>Fixture conversation</span></header><div class="_MainContentClip_fixture"><main data-app-shell-main-surface="default"><div class="_WorkspaceContent_fixture"><article data-response-annotation-conversation="thread_startup_source_001">Fixture contents</article><div data-thread-scroll-footer="true"><div data-above-composer-conversation-id="thread_startup_source_001"></div><form data-codex-composer><textarea aria-label="Message"></textarea><button>Send</button></form></div></div></main></div></div></div></div>`;
const html=`<!doctype html><html data-theme="dark"><meta charset="utf-8"><link rel="modulepreload" href="/app-initial-startup-source.js"><style>html,body{margin:0;height:100%;background:#181818;color:#eee}main{height:95vh}textarea{width:400px}</style><body>${home}<script>${setup}</script><script src="/explorer.js"></script></body></html>`;
function sources(p){return verifiedPluginSources(resolve(ui,'dist/plugins'),p);}
for(const p of catalog)for(const a of [...p.resources??[],p])assert.equal(createHash('sha256').update(readFileSync(pluginAssetPath(resolve(ui,'dist/plugins'),p,a))).digest('hex'),a.sha256);
const server=createServer((req,res)=>{if(req.url==='/app-initial-startup-source.js'){res.setHeader('Content-Type','text/javascript');res.end(`export const adapter={appActions:{runInPrimaryWindow:async({action})=>({mode:action.mode??'dark'})},clientCoordination:{invalidateQueryCache:async()=>({})}};`);return;}if(req.url==='/explorer.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(resolve(ui,'dist/explorer.js')));return;}if(req.url?.startsWith('/sources/')){const p=catalog.find(p=>'/sources/'+p.id===req.url);if(p){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(sources(p)));return;}}res.setHeader('Content-Type','text/html;charset=utf-8');res.end(html);});
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;const report={version,mode:'production UI / all declared native-store mock / saved prefs',checks:[],failures:[]};
try{browser=await launchFixture(`http://127.0.0.1:${server.address().port}/`);const e=browser.evaluate,s=`document.querySelector('${tag}').shadowRoot`;
const wait=async(x,label,timeout=10000)=>{const deadline=Date.now()+timeout;do{try{if(await e(x))return;}catch{}await delay(40);}while(Date.now()<deadline);throw Error(label);};const check=async(name,x)=>{const actual=await e(x);report.checks.push({name,actual});assert.ok(actual,name);};
const card=id=>`${s}.querySelector('[data-plugin-icon="${id}"]')?.closest('.preview-extension')`;
const button=id=>`${card(id)}?.querySelector('.preview-extension-action')`;
await wait(`document.querySelector('${tag}')?.dataset.state==='ready'`,'tree ready');await e(`document.querySelector('textarea').value='Native draft';document.querySelector('${tag}').openPreviewMarket()`);await wait(catalog.map(p=>`${button(p.id)}?.textContent==='Download'`).join('&&'),'all declared cold Download');
await e(`document.querySelector('${tag}').reconnectNative({...window.__CODE_CODEX_BOOTSTRAP__,token:'fixture-reconnected'});true`);
await wait(`document.querySelector('${tag}').dataset.state==='ready'&&${button('notebook-preview')}.textContent==='Download'`,'reconnect restores download handler');
await check('native reconnect restores all declared package controls',catalog.map(p=>`${button(p.id)}.textContent==='Download'`).join('&&'));
await e(`document.querySelector('${tag}').openPreviewMarket();true`);
await check('all declared fresh cache cards offer Download',catalog.map(p=>`${button(p.id)}.textContent==='Download'`).join('&&'));await check('fresh profile does not automatically download',`calls.every(c=>c.method!=='explorer.plugins.install')`);
// Render every category at the market's normal narrow width, including direct
// action buttons and appearance action groups. Check actual browser geometry.
for(const category of ['appearance','file-preview','developer-tools']){
 await e(`document.querySelector('${tag}').openPreviewMarket();${s}.querySelector('[data-preview-market-category="${category}"]').click()`);
 await check(`${category} metadata above actions and readable full titles`,`${JSON.stringify(catalog.filter(p=>p.category===category).map(p=>p.id))}.every(id=>{const p=packages.find(p=>p.id===id),root=${s},c=root.querySelector('[data-plugin-icon="'+id+'"]').closest('.preview-extension'),t=c.querySelector('h4'),m=c.querySelector('.preview-extension-download'),b=c.querySelector('.preview-extension-action');return t.textContent.trim()===p.name&&getComputedStyle(t).whiteSpace==='normal'&&t.getBoundingClientRect().width>0&&t.scrollWidth<=t.clientWidth+1&&m.getBoundingClientRect().top>=t.getBoundingClientRect().bottom&&m.getBoundingClientRect().bottom<=b.getBoundingClientRect().top&&(c.querySelector('.preview-extension-status')?.hidden??true)&&Math.abs(m.getBoundingClientRect().top-m.previousElementSibling.getBoundingClientRect().bottom-5)<1&&Math.abs((b.closest('.preview-extension-actions')??b).getBoundingClientRect().top-m.getBoundingClientRect().bottom-5)<1;})`);
}
await e(`document.querySelector('${tag}').openPreviewMarket();${s}.querySelector('[data-preview-market-category="file-preview"]').click()`);
await check('Download All removed from market',`!${s}.querySelector('.preview-market-download-all')`);
await e(`document.querySelector('${tag}').openPreviewMarket();${s}.querySelector('[data-preview-market-category="appearance"]').click()`);
await check('download row gap equals both adjacent gaps in appearance card',`(()=>{const c=${card('pixel-sculpt')},m=c.querySelector('.preview-extension-download'),t=c.querySelector('h4'),b=c.querySelector('.preview-extension-action');return Math.abs(m.getBoundingClientRect().top-t.getBoundingClientRect().bottom-(b.getBoundingClientRect().top-m.getBoundingClientRect().bottom))<1;})()`);
await e(`document.querySelector('${tag}').openPreviewMarket();${s}.querySelector('[data-preview-market-category="file-preview"]').click()`);
await e(`window.slowPackage='notebook-preview';${button('notebook-preview')}.click()`);
await wait(`${card('notebook-preview')}.querySelector('progress')?.value===49||${card('notebook-preview')}.querySelector('progress')?.value===50`,'live byte progress');
await check('download percentage and accessible bar update',`${card('notebook-preview')}.querySelector('progress').getAttribute('aria-label')==='Download Jupyter Notebook Preview'&&${button('notebook-preview')}.textContent==='Cancel'`);
await e('window.finishTransfer=true');
await wait(`${card('notebook-preview')}.querySelector('.preview-extension-download-label')?.textContent==='Verifying \u00b7 100%'`,'verification progress retained');
await check('100 percent is not installed until verification completes',`!installed.has('notebook-preview')&&${button('notebook-preview')}.textContent==='Cancel'`);
await e('window.finishVerify=true');await wait(`${button('notebook-preview')}.textContent==='Enable'`,'verified download ready');
await check('completion removes metadata and progress row',`!${card('notebook-preview')}.querySelector('.preview-extension-download')&&${button('notebook-preview')}.getAttribute('aria-pressed')==='false'`);
await e(`window.failPackage='black-hole';${button('black-hole')}.click()`);await wait(`${card('black-hole')}.querySelector('.preview-extension-download-label')?.textContent.includes('Download failed')`,'failed download visible');
await check('failure keeps retry and shows the user-facing download guidance',`${button('black-hole')}.textContent==='Download'&&${card('black-hole')}.querySelector('.preview-extension-download').title.includes('The download could not be completed. Try again.')&&${card('black-hole')}.querySelector('progress').hidden`);
await check('market buttons mix previous colors with one third white',`(()=>{const rgb=color=>color.match(/\\d+/g).slice(0,3).map(Number),d=rgb(getComputedStyle(${button('black-hole')}).backgroundColor),e=rgb(getComputedStyle(${button('notebook-preview')}).backgroundColor);return [[d,[234,229,244],1/3],[e,[216,233,253],1/3]].every(([actual,base,white])=>actual.every((x,i)=>Math.abs(x-Math.round(base[i]*(1-white)+255*white))<=1));})()`);
await check('purple Download differs from blue Enable',`getComputedStyle(${button('black-hole')}).backgroundColor!==getComputedStyle(${button('notebook-preview')}).backgroundColor`);
const prefsBefore=await e(`Object.fromEntries(Object.keys(${JSON.stringify(seed)}).map(k=>[k,localStorage.getItem(k)]))`);
await e(`${button('glow-horizon')}.click()`);await check('download pending supports cancel',`${button('glow-horizon')}.textContent==='Cancel'`);await e(`${button('glow-horizon')}.click()`);await wait(`${button('glow-horizon')}.textContent==='Download'`,'cancel returns Download');await check('cancel does not install',`!installed.has('glow-horizon')`);
for(const p of catalog){if(p.id!=='notebook-preview'){await e(`${button(p.id)}.click()`);await wait(`${button(p.id)}.textContent==='Enable'`,`download ${p.id} returns Enable`);}await check(`${p.id} download ready without reload`,`${card(p.id)}.dataset.packageInstalled==='true'&&${button(p.id)}.getAttribute('aria-pressed')==='false'&&!${card(p.id)}.querySelector('.preview-extension-download')&&${button(p.id)}.closest('.preview-extension-copy')===null`);}
const prefsAfter=await e(`Object.fromEntries(Object.keys(${JSON.stringify(seed)}).map(k=>[k,localStorage.getItem(k)]))`);assert.deepEqual(prefsAfter,prefsBefore);report.checks.push({name:'all declared Download preserved settings before Enable',actual:true});
await check('downloads do not load/autoenable modules',`(window[Symbol.for('code-codex:plugin-modules:v1')]?.size??0)===0&&window[Symbol.for('code-codex:background-modules:v1')].size===1&&window[Symbol.for('code-codex:background-modules:v1')].get('glow-horizon').fixtureStale===true`);
await e(`for(const [key,value] of Object.entries(${JSON.stringify(seed)}))localStorage.setItem(key,value)`);
await e(`${button('markdown-preview')}.click()`);await wait(`${button('markdown-preview')}.textContent==='Disable'`,'saved preview Enable applies rather than disables');await check('saved preview preference remains enabled',`JSON.parse(localStorage.getItem('code-codex:previewers:v1')).includes('code-codex.markdown-preview')`);await e(`${button('markdown-preview')}.click()`);await wait(`${button('markdown-preview')}.textContent==='Enable'`,'preview Disable');await e(`${button('markdown-preview')}.click()`);await wait(`${button('markdown-preview')}.textContent==='Disable'`,'cached preview Enable');
await check('saved enabled untouched Office remains Enable until verified load',`${button('office-preview')}.textContent==='Enable'&&${button('office-preview')}.dataset.enabled==='false'`);
await e(`${button('office-preview')}.click()`);await wait(`${button('office-preview')}.textContent==='Disable'`,'Office downloaded module hotenable');await check('Office Worker/WASM registered as verified bytes',`(()=>{const p=window[Symbol.for('code-codex:plugin-resources:v1')]?.get('office-preview');if(!p)return false;const resources=[...p.resources.values()];return p.version==='1.0.0'&&resources.length===2&&resources.every(r=>r.bytes instanceof Uint8Array)&&resources.some(r=>r.kind==='wasm'&&r.bytes[0]===0&&r.bytes[1]===97&&r.bytes[2]===115&&r.bytes[3]===109)&&resources.some(r=>r.kind==='worker'&&r.mimeType==='text/javascript')})()`);
await e(`${button('glow-horizon')}.click()`);await wait(`${button('glow-horizon')}.textContent==='Disable'`,'saved glow Enable applies');await check('saved background preference remains enabled',`JSON.parse(localStorage.getItem('code-codex:appearance-plugins:v1')).includes('code-codex.glow-horizon-background')`);await check('background instant without host reload',`!!document.documentElement.getAttribute('data-code-codex-glow-horizon-background')||document.documentElement.hasAttribute('data-code-codex-glow-horizon-background')`);await check('stale compatible-version module reverified and replaced',`!window[Symbol.for('code-codex:background-modules:v1')].get('glow-horizon').fixtureStale&&typeof window[Symbol.for('code-codex:background-modules:v1')].get('glow-horizon').exports.GlowHorizonRenderer==='function'`);
const lunarRuntime=`window[Symbol.for('code-codex:lunar-earthrise-background-controller:v1')]`;
const lunarDefaults={...lunarWebDefaults,atmosphereIntensity:0.96,atmosphereThickness:0.89,glintIntensity:0.4,
  horizonRimGlow:0.44,earthshine:0,sceneBrightness:0.8,bloomStrength:1.3,cursorGlitch:0.94,cursorRadius:0.65,
  dpr:1.25,stationScale:0,stationOrbitSpeed:0.02,stationOffsetX:-0.46,stationTilt:-15,
  introDuration:6,introLogoScale:1.65,introGlitch:2.2,introChromatic:2.5,introScanlines:2};
await browser.command('Emulation.setDeviceMetricsOverride',{width:800,height:650,deviceScaleFactor:1,mobile:false});
await browser.command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
await e(`${button('lunar-earthrise')}.click()`);
await wait(`${lunarRuntime}.enabled&&${button('lunar-earthrise')}.textContent==='Disable'`,'Lunar Earthrise enables after WebGL first frame',35000);
await check('Lunar Earthrise replaces the other background and skips the opening for reduced motion',`!!document.querySelector('[data-code-codex-lunar-earthrise-layer][style*="opacity: 1"]')&&${button('glow-horizon')}.textContent==='Enable'&&!${lunarRuntime}.diagnostics.stationRendered&&${lunarRuntime}.diagnostics.mode==='original-webgl'&&!document.querySelector('[data-lunar-earthrise-original] canvas[role=presentation]')`);
await e(`${card('lunar-earthrise')}.querySelector('.lunar-earthrise-settings').click()`);
await check('Lunar Earthrise shows the eight original parameter groups',`${s}.querySelector('.lunar-earthrise-panel').matches(':popover-open')&&${s}.querySelectorAll('[data-earthrise-control]').length===Object.keys(${JSON.stringify(lunarWebDefaults)}).length+1&&${s}.querySelectorAll('[data-earthrise-reset]').length===8`);
await check('Saved desktop defaults and all original ranges and steps',`Object.entries(${JSON.stringify(lunarDefaults)}).every(([key,value])=>{
 const control=${s}.querySelector('[data-earthrise-control="'+key+'"]'), range=${JSON.stringify(lunarWebRanges)}[key];
 return control&&${lunarRuntime}.settings[key]===value&&(range?control.type==='range'&&[control.min,control.max,control.step].map(Number).every((val,index)=>val===range[index]):control.type==='color'&&control.value===value);
})`);
await check('Lunar Earthrise footer centers two equal-width buttons on one line',`(()=>{
 const footer=${s}.querySelector('.lunar-earthrise-actions'), buttons=[...footer.querySelectorAll('button')];
 if(buttons.length!==2||buttons.map(button=>button.dataset.earthriseAction).join(',')!=='intro,reset')return false;
 const [first,second]=buttons.map(button=>button.getBoundingClientRect()), row=footer.getBoundingClientRect();
 return Math.abs(first.width-second.width)<1&&Math.abs(first.top-second.top)<1&&
  Math.abs((first.left+second.right)/2-(row.left+row.right)/2)<1&&buttons.every(button=>getComputedStyle(button).justifyContent==='center');
})()`);
await e(`(()=>{const input=${s}.querySelector('[data-earthrise-control="earthScale"]');input.value='1.23';input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
await check('Lunar Earthrise saves live parameters',`JSON.parse(localStorage.getItem('code-codex:lunar-earthrise-background:v2')).earthScale===1.23`);
await e(`${s}.querySelector('[data-earthrise-reset="0"]').click()`);
await check('Lunar Earthrise group reset restores the default',`${lunarRuntime}.settings.earthScale===1`);
await e(`(()=>{const input=${s}.querySelector('[data-earthrise-control="introDuration"]');input.value='2';input.dispatchEvent(new Event('input',{bubbles:true}));${s}.querySelector('[data-earthrise-action="reset"]').click();})()`);
await check('Lunar Earthrise reset all restores the captured preset',`Object.entries(${JSON.stringify(lunarDefaults)}).every(([key,value])=>${lunarRuntime}.settings[key]===value)`);
await e(`(()=>{const input=${s}.querySelector('[data-earthrise-control="sceneBrightness"]');input.value='0.65';input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
await check('Lunar Earthrise brightness is saved and displayed in percent',`${s}.querySelector('[data-earthrise-output="sceneBrightness"]').textContent==='65%'&&JSON.parse(localStorage.getItem('code-codex:lunar-earthrise-background:v2')).sceneBrightness===0.65`);
await e(`${s}.querySelector('[data-earthrise-reset="4"]').click()`);
await check('Lunar Earthrise optics reset restores brightness to 80 percent',`${lunarRuntime}.settings.sceneBrightness===0.8&&${s}.querySelector('[data-earthrise-output="sceneBrightness"]').textContent==='80%'`);
await check('Lunar Earthrise uses the market globe and lunar horizon artwork',`(()=>{
 const icon = ${s}.querySelector('[data-plugin-icon="lunar-earthrise"] svg');
 return icon?.viewBox.baseVal.width===16&&icon.querySelector('[data-earthrise-globe] circle')&&icon.querySelector(':scope > path');
})()`);
await e(`${s}.querySelector('.lunar-earthrise-close').click();${button('lunar-earthrise')}.click()`);
await wait(`!${lunarRuntime}.enabled&&!document.querySelector('[data-code-codex-lunar-earthrise-layer]')`,'Lunar Earthrise removes its background');
await browser.command('Emulation.setEmulatedMedia',{features:[]});
await browser.command('Emulation.clearDeviceMetricsOverride');
await e(`${button('glow-horizon')}.click()`);
await wait(`${button('glow-horizon')}.textContent==='Disable'`,'restore Glow Horizon for overlay checks');
await e(`${button('surface-opacity')}.click()`);await wait(`document.documentElement.hasAttribute('data-code-codex-ui-mask-active')`,'saved opacity enabled');await check('surface values retained and applied',`document.documentElement.style.getPropertyValue('--code-codex-mask-navigation')==='0.44'`);await e(`${button('surface-opacity')}.click()`);await wait(`!document.documentElement.hasAttribute('data-code-codex-ui-mask-active')`,'surface Disable');
await e(`${button('codex-startup-transition')}.click()`);await wait(`${button('codex-startup-transition')}.textContent==='Disable'`,'saved startup Enable stays enabled');await check('startup source/timing preserved',`(()=>{const p=JSON.parse(localStorage.getItem('code-codex:startup-transition:v1'));return p.enabled&&p.minimumVisiblePercent===45&&p.fadePercent===3&&p.clipStart===29&&p.videoBrightness===1.4})()`);
await e(`${button('git-history')}.click()`);await wait(`!${s}.querySelector('.git-history-panel').hidden&&${s}.querySelector('.git-history-commit strong')?.textContent==='Verified downloaded history'`,'downloaded Git rendered');await e(`${s}.querySelector('.git-history-close').click();document.querySelector('${tag}').openPreviewMarket()`);await check('Git panel disposes on close',`${s}.querySelector('.git-history-panel').hidden`);
await e(`${button('transparent-background')}.click()`);await wait(`document.documentElement.hasAttribute('data-code-codex-transparent-background')`,'transparency hotenable');await check('transparency downloaded native style applied',`!!document.querySelector('style[data-code-codex-transparent-background="v1"]')`);await e(`${button('transparent-background')}.click()`);await wait(`!document.documentElement.hasAttribute('data-code-codex-transparent-background')`,'transparency disable');
await e(`${button('surface-opacity')}.click()`);await delay(150);await check('Surface still requires active background after hot download',`!document.documentElement.hasAttribute('data-code-codex-ui-mask-active')&&JSON.parse(localStorage.getItem('code-codex.surface-opacity.v1')).enabled===false`);
await check('native draft retained',`document.querySelector('textarea').value==='Native draft'`);await check('module caching avoids second load',`calls.filter(c=>c.method==='explorer.plugins.load'&&c.params.id==='markdown-preview').length===1`);
const savedAfterActions=await e(`Object.fromEntries(Object.keys(${JSON.stringify(seed)}).map(k=>[k,localStorage.getItem(k)]))`);
await e(`location.reload();true`);await delay(300);await wait(`document.querySelector('${tag}')?.dataset.state==='ready'`,'warm reload tree ready');await e(`document.querySelector('${tag}').openPreviewMarket()`);await wait(catalog.map(p=>`${card(p.id)}?.dataset.packageInstalled==='true'`).join('&&'),'warm all declared cache retained');
await check('reload reuses all declared local packages without installs',`calls.every(c=>c.method!=='explorer.plugins.install')`);
assert.deepEqual(await e(`Object.fromEntries(Object.keys(${JSON.stringify(seed)}).map(k=>[k,localStorage.getItem(k)]))`),savedAfterActions);report.checks.push({name:'warm reload preserves post-action parameter/preferences',actual:true});
await e(`window.gitDelay=500;${button('git-history')}.click()`);await wait(`!${s}.querySelector('.git-history-panel').hidden`,'warm Git loading panel');await e(`${s}.querySelector('.git-history-close').click()`);await delay(650);await check('late Git reply does not reopen closed panel',`${s}.querySelector('.git-history-panel').hidden&&!${s}.querySelector('.git-history-list').querySelector('.git-history-commit')`);
await e(`location.search='upgrade';true`);
await wait(`upgradeFixture&&document.querySelector('${tag}')?.dataset.state==='ready'&&activeDownloads.size===5`,'tree is ready while the upgrade queue is busy');
await e(`document.querySelector('${tag}').openPreviewMarket()`);
await wait(`${card('markdown-preview')}.querySelector('.preview-extension-download-label')?.textContent==='Waiting to download'`,'sixth plugin visibly queued');
await check('five downloads in flight and sixth is cancellable without a fake progress bar',`activeDownloads.size===5&&${button('markdown-preview')}.textContent==='Cancel'&&${card('markdown-preview')}.querySelector('progress').hidden`);
await check('automatic admission is one request and excludes verified or inactive packages',`(()=>{const requests=calls.filter(c=>c.method==='explorer.plugins.install');const ids=requests[0]?.params.ids;return requests.length===1&&ids.includes('cloud-train')&&ids.includes('git-history')&&ids.includes('surface-opacity')&&!ids.includes('audio-preview')&&!ids.includes('lan-remote')&&!ids.includes('lunar-earthrise');})()`);
await e(`${button('markdown-preview')}.click();finishDownload('glow-horizon')`);
await wait(`packageJobs['markdown-preview'].phase==='cancelled'&&started.includes('csv-preview')&&activeDownloads.size===5`,'next queued download starts without clicking');
await e(`finishDownload('surface-opacity');finishDownload('git-history');finishDownload('codex-startup-transition')`);
await wait(`document.documentElement.hasAttribute('data-code-codex-glow-horizon-background')&&document.documentElement.style.getPropertyValue('--code-codex-mask-navigation')==='0.44'`,'saved background and opacity automatically resume');
await check('previously installed Git tool is updated without reopening its panel',`installed.has('git-history')&&${s}.querySelector('.git-history-panel').hidden`);
await wait(`${button('codex-startup-transition')}.textContent==='Disable'`,'startup animation preference is visible after the update');
assert.deepEqual(await e(`Object.fromEntries(Object.keys(${JSON.stringify(upgradeSeed)}).map(key=>[key,localStorage.getItem(key)]))`),upgradeSeed);
report.checks.push({name:'upgrade keeps the exact saved preferences and parameters',actual:true});
report.errors=await e('errors');assert.deepEqual(report.errors,[]);report.calls=await e(`calls.map(c=>({method:c.method,id:c.params?.id}))`);
}catch(error){report.failures.push(error.stack??String(error));if(browser)report.debug=await browser.evaluate(`({errors:window.errors,cards:[...document.querySelector('${tag}')?.shadowRoot?.querySelectorAll('.preview-extension')??[]].map(x=>({id:x.dataset.appearancePlugin??x.dataset.previewExtension,text:x.textContent,disabled:x.querySelector('.preview-extension-action')?.disabled,pressed:x.querySelector('.preview-extension-action')?.getAttribute('aria-pressed')})),calls:window.calls,storage:Object.fromEntries(Object.keys(${JSON.stringify(seed)}).map(k=>[k,localStorage.getItem(k)]))})`).catch(()=>{});}
finally{await browser?.close();await new Promise(r=>server.close(r));mkdirSync(resolve(root,`artifacts/categorized-plugin-market-${version}`),{recursive:true});writeFileSync(resolve(root,`artifacts/categorized-plugin-market-${version}/result.json`),JSON.stringify(report,null,2));}
console.log(JSON.stringify({version,checks:report.checks,failures:report.failures,errors:report.errors}));assert.deepEqual(report.failures,[]);
