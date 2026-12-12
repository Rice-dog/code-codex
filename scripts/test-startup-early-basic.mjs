import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {createServer} from 'node:http';
import {build,stop} from '../packages/explorer-ui/node_modules/esbuild/lib/main.js';
import {launchFixture,delay} from './browser-fixture.mjs';
const root=resolve(import.meta.dirname,'..'),ui=resolve(root,'packages/explorer-ui'),version=JSON.parse(readFileSync(resolve(ui,'package.json'),'utf8')).version,out=resolve(root,`artifacts/startup-basic-v${version}`);mkdirSync(out,{recursive:true});
const pkg=JSON.parse(readFileSync(resolve(ui,'dist/plugins/catalog.json'),'utf8')).find(p=>p.id==='codex-startup-transition');
const player=readFileSync(resolve(ui,'dist/plugins',pkg.category,pkg.id,pkg.asset),'utf8'),entry=readFileSync(resolve(ui,'src/startup-transition-early.ts'),'utf8').replace(/const valid = [\s\S]*?;\r?\nconst state/,'const valid = window === window.top;\nconst state');
const early=(await build({stdin:{contents:entry,resolveDir:resolve(ui,'src'),loader:'ts'},bundle:true,write:false,format:'iife'})).outputFiles[0].text;
const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end(req.url?.startsWith('/ready')?'<body><main class="main-surface" style="height:300px"><form>Ready</form></main><nav data-app-navigation-rail></nav></body>':'<!doctype html><body><main class="main-surface" style="height:300px"></main>Loading</body>');});await new Promise(r=>server.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${server.address().port}`,browser=await launchFixture(url),report={version,checks:[],classification:'Production early/player in isolated new renderer documents, original WebM library and actual decoded dimensions; no full UI or official cold launch'};
const ev=x=>browser.evaluate(`(async()=>{${x.trim().startsWith('(')||!x.includes(';')?'return('+x+')':x}})()`);async function wait(x){for(let n=0;n<400;n++){try{if(await ev(x))return;}catch(error){if(!/Execution context was destroyed|Cannot find context/.test(String(error)))throw error;}await delay(40);}throw Error('Timeout '+x);}
try{
 await wait(`location.origin===${JSON.stringify(url)}&&document.readyState==='complete'`);await ev(`(async()=>{const c=document.createElement('canvas');c.width=160;c.height=90;const x=c.getContext('2d');x.fillStyle='white';x.fillRect(0,0,160,90);const stream=c.captureStream(15),parts=[],r=new MediaRecorder(stream,{mimeType:'video/webm'});const blob=await new Promise(ok=>{r.ondataavailable=e=>parts.push(e.data);r.onstop=()=>{clearInterval(t);stream.getTracks().forEach(t=>t.stop());ok(new Blob(parts,{type:'video/webm'}))};const t=setInterval(()=>x.fillRect(0,0,160,90),60);r.start();setTimeout(()=>r.stop(),1600)});const db=await new Promise(ok=>{const r=indexedDB.open('code-codex-startup-transition',1);r.onupgradeneeded=()=>r.result.createObjectStore('video',{keyPath:'id'});r.onsuccess=()=>ok(r.result)});await new Promise(ok=>{const tx=db.transaction('video','readwrite');tx.objectStore('video').put({id:'selected',blob,name:'Original.webm',duration:1.6,size:blob.size,type:'video/webm'});tx.objectStore('video').put({id:'chosen',blob,name:'Chosen.webm',duration:1.6,size:blob.size,type:'video/webm'});tx.oncomplete=ok});db.close();window.profile={clipStart:.2,clipEnd:1.5,playbackRate:1.5,videoBrightness:.8,videoFit:'cover',minimumVisiblePercent:0,fadePercent:50};})()`);
 await browser.command('Page.enable');
 const initialSource="window.__CODE_CODEX_INITIAL_LANGUAGE__={schema:1,locale:'zh-CN',revision:3,source:'menu'};\n"+player+'\n';
 const initialHook=await browser.command('Page.addScriptToEvaluateOnNewDocument',{source:initialSource+early});
 for(const oldFlag of [false,true]){
  await ev(`localStorage.setItem('code-codex:startup-transition:v1',JSON.stringify({enabled:true,advancedOptions:${oldFlag},project:{version:1,tracks:[[],[]]},...profile,selectedVideoId:'chosen',nextVideoId:'selected',videoOrder:['selected','chosen'],videoProfiles:{chosen:profile}}))`);
  await browser.command('Page.navigate',{url});await wait(`!!document.querySelector('.code-codex-startup-host')?.shadowRoot.querySelector('video')?.videoWidth`);
  assert.equal(await ev(`window[Symbol.for('code-codex:language:v1')].preference.locale`),'zh-CN');
  const value=await ev(`(()=>{const v=document.querySelector('.code-codex-startup-host').shadowRoot.querySelector('video');return{width:v.videoWidth,height:v.videoHeight,rate:v.playbackRate,fit:getComputedStyle(v).objectFit,videoCount:document.querySelector('.code-codex-startup-host').shadowRoot.querySelectorAll('video').length}})()`);
  assert.deepEqual(value,{width:160,height:90,rate:1.5,fit:'cover',videoCount:1});assert.equal(await ev(`window[Symbol.for('code-codex:runtime-events:v1')].events.find(e=>e.action==='video library selection').details.videoId`),'chosen');assert.equal(await ev(`JSON.parse(localStorage.getItem('code-codex:startup-transition:v1')).selectedVideoId`),'chosen');report.checks.push(`old advanced=${oldFlag}: chosen second video wins over stale first-video cursor and remains selected`);report.checks.push(`old advanced=${oldFlag}: early startup uses only the original video and basic profile without a derived cache`);
  await ev(`document.querySelector('main').append(Object.assign(document.createElement('form'),{textContent:'Ready'}));const nav=document.createElement('nav');nav.setAttribute('data-app-navigation-rail','');document.body.append(nav);`);await wait(`window.__CODE_CODEX_EARLY_STARTUP_STATUS__?.stage==='complete'`);
  assert.equal(await ev(`!document.querySelector('.code-codex-startup-host')&&!window[Symbol.for('code-codex:background-startup-hold:v1')].active`),true);report.checks.push(`old advanced=${oldFlag}: native-ready fade and background handoff complete without a file-tree UI`);
  // Per-document helper variables disappear on navigation; only persistent basic profile is needed.
  await ev(`window.profile=window[Symbol.for('code-codex:plugin-modules:v1')].get('codex-startup-transition').exports.readStartupTransitionSettings()`);
 }
 // Missing chosen source must not fall back to the existing legacy 'selected' video.
 await ev(`const s=JSON.parse(localStorage.getItem('code-codex:startup-transition:v1'));s.selectedVideoId='missing-chosen';s.nextVideoId='selected';localStorage.setItem('code-codex:startup-transition:v1',JSON.stringify(s))`);
 await browser.command('Page.navigate',{url});await wait(`window.__CODE_CODEX_EARLY_STARTUP_STATUS__?.stage==='skipped'`);
 assert.ok(await ev(`!document.querySelector('.code-codex-startup-host')&&window[Symbol.for('code-codex:runtime-events:v1')].events.some(e=>e.action==='video lookup'&&e.outcome==='failed'&&e.details.selectedVideoId==='missing-chosen'&&e.details.fallbackToAnotherVideo===false)`));report.checks.push('Missing chosen video is reported and skipped without playing the existing first video');
 assert.equal(await ev(`window.__CODE_CODEX_EARLY_STARTUP_STATUS__.reason`),'no stored video');report.checks.push('Missing video reason is retained in early status rather than reported as a generic player failure');
 await ev(`const s=JSON.parse(localStorage.getItem('code-codex:startup-transition:v1'));s.selectedVideoId='chosen';localStorage.setItem('code-codex:startup-transition:v1',JSON.stringify(s))`);
 await browser.command('Page.navigate',{url:url+'/ready'});await wait(`document.readyState==='complete'&&window.__CODE_CODEX_EARLY_STARTUP_STATUS__?.stage==='skipped'`);
 assert.ok(await ev(`!document.querySelector('.code-codex-startup-host')&&window.__CODE_CODEX_EARLY_STARTUP_STATUS__.reason.includes('native document already ready')`));report.checks.push('Already ready native content skips animation with its actual reason and no cover');
 await browser.command('Page.removeScriptToEvaluateOnNewDocument',{identifier:initialHook.identifier});
 await browser.command('Page.addScriptToEvaluateOnNewDocument',{source:initialSource+`
  if(location.pathname==='/managed'){
   window.__CODE_CODEX_STARTUP_PRESENTATION__={expiresAt:Date.now()+9000,committed:false,managed:true};
   window.savedFrame=requestAnimationFrame;
   window.requestAnimationFrame=()=>0;
  }
  if(location.pathname==='/expired')window.__CODE_CODEX_STARTUP_PRESENTATION__={expiresAt:0,committed:false};
  if(location.pathname==='/late'){
   window.__CODE_CODEX_STARTUP_PRESENTATION__={expiresAt:Date.now()+150,committed:false};
   const slot=window[Symbol.for('code-codex:plugin-modules:v1')].get('codex-startup-transition').exports;
   const start=slot.startEarlyStartupTransition;
   window[Symbol.for('code-codex:plugin-modules:v1')].get('codex-startup-transition').exports={...slot,startEarlyStartupTransition:async()=>{
     await new Promise(resolve=>setTimeout(resolve,300));
     const result=await start();window.fixtureLateSettled=true;return result;
   }};
   addEventListener('DOMContentLoaded',()=>{const observer=new MutationObserver(()=>{
     const host=document.querySelector('.code-codex-startup-host');
     if(host&&getComputedStyle(host).display!=='none')window.fixtureLateVisible=true;
   });observer.observe(document.body,{childList:true});});
  }
 `+early});
 await browser.command('Page.navigate',{url:url+'/managed'});
 await wait(`location.pathname==='/managed'&&!!document.querySelector('.code-codex-startup-host')?.shadowRoot.querySelector('video')?.videoWidth&&!!window.__CODE_CODEX_STARTUP_PRESENTATION__?.reveal`);
 await wait(`(()=>{const v=document.querySelector('.code-codex-startup-host').shadowRoot.querySelector('video');return !v.seeking&&v.readyState>=2&&v.paused;})()`);
 assert.equal(await ev(`window.__CODE_CODEX_STARTUP_PRESENTATION__.committed`),false);
 assert.equal(await ev(`const host=document.querySelector('[data-code-codex-startup-presentation]');return host.parentNode===document.body&&!host.matches(':popover-open')`),true);
 assert.equal(await ev(`const overlay=document.querySelector('.code-codex-startup-host').shadowRoot.querySelector('.codex-startup');const result=window.__CODE_CODEX_STARTUP_PRESENTATION__.prepare();return [result,getComputedStyle(overlay).opacity].join(':');`),'frame-ready:1');
 assert.ok(await ev(`document.querySelector('.code-codex-startup-host').shadowRoot.querySelector('video').paused`));
 assert.ok(await ev(`window[Symbol.for('code-codex:runtime-events:v1')].events.some(e=>e.action==='first media frame'&&e.details.currentTime>=.15)`));
 const {data}=await browser.command('Page.captureScreenshot',{format:'png',clip:{x:750,y:500,width:2,height:2,scale:1}});
 const pixel=await ev(`const image=await createImageBitmap(new Blob([Uint8Array.from(atob(${JSON.stringify(data)}),c=>c.charCodeAt(0))],{type:'image/png'}));const ctx=new OffscreenCanvas(1,1).getContext('2d');ctx.drawImage(image,0,0,1,1);return [...ctx.getImageData(0,0,1,1).data];`);
 assert.ok(pixel.slice(0,3).every(c=>c>=180&&c<=225),JSON.stringify(pixel));
 const gateSource=readFileSync(resolve(root,'crates/launcher/src/early_startup.rs'),'utf8');
 const mark=gateSource.match(/const MARK_COMPOSITION: &str = r#"([\s\S]*?)"#;/)[1];
 const [width,height]=await ev(`[Math.round(innerWidth*devicePixelRatio),Math.round(innerHeight*devicePixelRatio)]`);
 assert.equal(await ev(`${mark}(${width+300},${height+200})`),null);
 const clip=await ev(`${mark}(${width},${height})`);
 assert.ok(clip);
 const marker=await browser.command('Page.captureScreenshot',{format:'png',fromSurface:true,clip});
 const edge=await ev(`const image=await createImageBitmap(new Blob([Uint8Array.from(atob(${JSON.stringify(marker.data)}),c=>c.charCodeAt(0))],{type:'image/png'}));const ctx=new OffscreenCanvas(1,1).getContext('2d');ctx.drawImage(image,0,0,1,1);return [...ctx.getImageData(0,0,1,1).data];`);
 assert.deepEqual(edge,[35,60,76,255]);
 assert.equal(await ev(`window.__CODE_CODEX_STARTUP_PRESENTATION__.reveal()`),'revealed');
 assert.equal(await ev(`!!document.querySelector('.code-codex-startup-host').shadowRoot.querySelector('[data-code-codex-paint-probe]')`),false);
 await wait(`!document.querySelector('.code-codex-startup-host').shadowRoot.querySelector('video').paused`);
 report.checks.push('Managed video stays at its trimmed starting frame until presentation commits, without requestAnimationFrame');
 report.checks.push('Captured a painted video pixel before playback and window reveal');
 report.checks.push('Rejected a restored-size layer for a larger client; read the matched client bottom-right composition marker');
 await ev(`window.requestAnimationFrame=window.savedFrame;window[Symbol.for('code-codex:startup-transition:controller:v1')].dispose();`);
 await browser.command('Page.navigate',{url:url+'/expired'}); await wait(`location.pathname==='/expired'&&window.__CODE_CODEX_EARLY_STARTUP_STATUS__?.stage==='skipped'`);
 assert.ok(await ev(`!document.querySelector('.code-codex-startup-host')&&!window[Symbol.for('code-codex:runtime-events:v1')].events.some(e=>e.action==='video lookup')`));
 await browser.command('Page.navigate',{url:url+'/late'}); await wait(`location.pathname==='/late'&&window.fixtureLateSettled&&!document.querySelector('.code-codex-startup-host')`);
 assert.ok(await ev(`!window.fixtureLateVisible&&window.__CODE_CODEX_EARLY_STARTUP_STATUS__.stage==='skipped'&&!window[Symbol.for('code-codex:background-startup-hold:v1')].active`));
 report.checks.push('Expired presentation is skipped, and a renderer starting after expiry does not cover the native window or retain the background hold');
 await ev(`const s=JSON.parse(localStorage.getItem('code-codex:startup-transition:v1'));s.enabled=false;localStorage.setItem('code-codex:startup-transition:v1',JSON.stringify(s))`);
 await browser.command('Page.navigate',{url});await wait(`window.__CODE_CODEX_EARLY_STARTUP_STATUS__?.stage==='skipped'`);
 assert.equal(await ev(`window.__CODE_CODEX_EARLY_STARTUP_STATUS__.reason`),'plugin disabled');report.checks.push('Disabled plugin is diagnosed separately from native readiness or failed startup connection');
 report.passed=true;
}catch(error){report.passed=false;report.error=String(error);report.snapshot=await ev(`({status:window.__CODE_CODEX_EARLY_STARTUP_STATUS__,settings:localStorage.getItem('code-codex:startup-transition:v1'),events:window[Symbol.for('code-codex:runtime-events:v1')]?.events})`).catch(()=>null);throw error;}finally{writeFileSync(resolve(out,'early-basic.json'),JSON.stringify(report,null,2));await browser.close();await new Promise(r=>server.close(r));stop();}
