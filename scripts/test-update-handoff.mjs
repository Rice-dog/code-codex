import {builtExplorerTag} from './ui-build-identity.mjs';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {launchFixture,delay} from './browser-fixture.mjs';
const root=resolve(import.meta.dirname,'..');
const version=JSON.parse(readFileSync(resolve(root,'packages/explorer-ui/package.json'),'utf8')).version;
const notes=JSON.parse(readFileSync(resolve(root,'packages/explorer-ui/src/release-notes.json'),'utf8'));
const published=notes.version===version;
const previousCatalog=JSON.parse(readFileSync(resolve(root,'packages/explorer-ui/dist/plugins/catalog.json'),'utf8')).map(p=>p.id).filter(id=>id!=='white-cat-companion');
const output=resolve(root,`artifacts/automatic-diagnostics-v${version}`);mkdirSync(output,{recursive:true});
const base=readFileSync(resolve(root,'scripts/fixtures/import-home.html'),'utf8');
const server=createServer((req,res)=>{
 if(req.url==='/explorer.js'){res.end(readFileSync(resolve(root,'packages/explorer-ui/dist/explorer.js')));return;}
 const mode=new URL(req.url,'http://localhost').searchParams.get('case')||'ready';
 const stub=`
 if(method==='explorer.window.transparency.set')return {enabled:params.enabled,background:'transparent'};
 if(method==='explorer.update.startup'||method==='explorer.update.check')return {status:'updateAvailable',currentVersion:${JSON.stringify(version)},latestVersion:'999.0.0',tagName:'v999.0.0',releaseUrl:'https://github.com/Rice-dog/code-codex/releases/tag/v999.0.0'};
 if(method==='explorer.update.install'){
   window.installStarted=performance.now();
   const phase=(name,details={})=>{for(const fn of listeners)fn({method:'explorer.update.progress',params:{latestVersion:'999.0.0',phase:name,details}})};
   window.emitUpdatePhase=phase;
   phase('checking release'); await new Promise(r=>setTimeout(r,100));phase('downloading',{percent:42});await new Promise(r=>setTimeout(r,150));phase('verifying');await new Promise(r=>setTimeout(r,150));phase('waiting for installer window');
   await new Promise(r=>setTimeout(r,${mode==='ready'?12500:500}));
   if(${JSON.stringify(mode)}==='exit')return {id,ok:false,error:{code:'UPDATE_INSTALLER_EARLY_EXIT',message:'fixture early exit'}};
   window.installFinished=performance.now();
   return {latestVersion:'999.0.0',launched:true,...(${JSON.stringify(mode)}==='legacy'?{}:{windowReady:${mode==='ready'},tracking:${mode==='ready'||mode==='unconfirmed-activation'}})};
 }`;
 let html=base.replace('request:async({method,params})','request:async({id,method,params})').replace('__BUNDLE_URL__','/explorer.js').replace(' calls.push({method,params});',' calls.push({method,params});'+stub).replace('const calls=[];','const calls=window.calls=[];').replace('</style>','[data-app-shell-workspace-row]{height:calc(100% - 24px)}</style>');
 if(mode==='legacy-upgrade'||mode==='menu-upgrade') html=html.replace('<script src=',`<script>
 localStorage.removeItem('code-codex:market-seen-plugins:v1');
 localStorage.setItem('code-codex:market-seen-plugins:v1',JSON.stringify(${JSON.stringify(previousCatalog)}));
 window[Symbol.for('code-codex:update-popover:v1')]={...(location.search.includes('menu-upgrade')?{showReleaseNotes:false}:{}),candidate:{status:'updateAvailable',currentVersion:'0.7.0',latestVersion:${JSON.stringify(version)},tagName:'v${version}',releaseUrl:'https://github.com/Rice-dog/code-codex/releases/tag/v${version}'},message:'Installation complete. Reloading Code-Codex…',stage:5};
 </script><script src=`);
 if(mode==='fresh') html=html.replace('<script src=',`<script>localStorage.removeItem('code-codex:market-seen-plugins:v1');</script><script src=`);
 res.end(html);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;const checks=[];
const shell=`document.querySelector('${builtExplorerTag(root)}').shadowRoot`;
const e=s=>browser.evaluate(s),wait=async(s,label)=>{for(let i=0;i<500;i++){try{if(await e(s))return}catch{}await delay(35)}throw Error(label)};
const notice=`${shell}.querySelector('.action-notice')`;
const message=`${shell}.querySelector('.update-message')`;
const popover=`${shell}.querySelector('.update-popover')`;
async function open(mode){await browser.command('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?case=${mode}`});await wait(`${shell}.querySelector('.status-code').dataset.updateState==='updateAvailable'`,'update available');await e(`${shell}.querySelector('.status-code').click();${shell}.querySelector('.update-install').click()`);}
try{
 browser=await launchFixture(`http://127.0.0.1:${server.address().port}/?case=ready`);
 await wait(`${shell}.querySelector('.status-code').dataset.updateState==='updateAvailable'`,'ready');
 await e(`${shell}.querySelector('.status-code').click();${shell}.querySelector('.update-install').click()`);
 await wait(`${shell}.querySelector('.update-message').textContent.includes('waiting for its window')`,'handoff progress');
 assert.ok(await e(`${shell}.querySelector('.update-install').disabled`));checks.push('Update remains busy during installer window handoff');
 await delay(3100);assert.ok(await e(`${notice}.hidden && !${popover}.hidden && ${message}.textContent.includes('waiting for its window')`));checks.push('Only the open update panel displays persistent handoff progress');
 await e(`for(const fn of listeners)fn({method:'explorer.update.progress',params:{latestVersion:'998.0.0',phase:'downloading',details:{percent:99}}})`);
 assert.ok(await e(`${message}.textContent.includes('waiting for its window')`));checks.push('Stale version progress is ignored');
 const shot=await browser.command('Page.captureScreenshot',{format:'png'});writeFileSync(resolve(output,'update-waiting.png'),Buffer.from(shot.data,'base64'));
 await wait(`window.installFinished && !${popover}.hidden && ${notice}.hidden && ${message}.textContent.includes('Installing')`,'installing in the original popover');
 assert.ok(await e(`window.installFinished-window.installStarted>12000`));checks.push('The original popup remains busy after installation window confirmation');
 await e(`window.emitUpdatePhase('files installed'); window.emitUpdatePhase('downloading',{percent:99});`);
 assert.ok(await e(`!${popover}.hidden && ${message}.textContent.includes('Reloading') && ${shell}.querySelector('.update-install').disabled`));
 checks.push('File commit advances to reload without closing or regressing');
 await e(`window.emitUpdatePhase('activation ready');`);
 assert.ok(await e(`!${popover}.hidden && ${popover}.querySelector('h3').textContent==='Update complete' && ${message}.textContent.includes('installed and running') && ${shell}.querySelector('.update-install').hidden`));
 await e(`${shell}.querySelector('.update-later').click()`);
 assert.ok(await e(`${popover}.hidden`));checks.push('Verified activation stays visible until Close');
 await open('timeout');await wait(`window.installFinished && ${message}.textContent.includes('has not been confirmed')`,'unconfirmed');
 assert.ok(await e(`!${popover}.hidden && ${notice}.hidden`));checks.push('Unconfirmed window keeps the update panel open with a single status message');
 await open('legacy');await wait(`window.installFinished && ${message}.textContent.includes('has not been confirmed')`,'legacy result');checks.push('Legacy two-field response never falsely claims window readiness');
 await open('exit');await wait(`${message}.textContent.includes('exited before')`,'early exit');assert.ok(await e(`${notice}.hidden && !${popover}.hidden`));checks.push('Early installer exit appears only on the update panel');
 await open('unconfirmed-activation');await wait(`window.installFinished`,'installation start');
 await e(`window.emitUpdatePhase('activation unconfirmed',{code:'CC-INSTALL-ACTIVATE-007'});`);
 assert.ok(await e(`${popover}.querySelector('h3').textContent==='Installation complete' && ${message}.textContent.includes('CC-INSTALL-ACTIVATE-007') && ${shell}.querySelector('.update-install').hidden && !!window[Symbol.for('code-codex:update-popover:v1')]`));
 checks.push('Committed install with unconfirmed activation retains the handoff and does not offer another install');
 await browser.command('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?case=legacy-upgrade`});
 await wait(`location.search==='?case=legacy-upgrade' && document.querySelector('${builtExplorerTag(root)}') && !window[Symbol.for('code-codex:update-popover:v1')]`,'legacy handoff consumed');
 if(published)await wait(`document.querySelector('dialog[data-code-codex-release-notes][open]')?.firstElementChild?.shadowRoot?.textContent.includes('${notes.previousVersion}')`,'legacy release notes');
 else assert.ok(await e(`!document.querySelector('dialog[data-code-codex-release-notes]') && ${message}.textContent.includes('installed and running')`));
 assert.ok(await e(`!window[Symbol.for('code-codex:update-popover:v1')] && !JSON.parse(localStorage.getItem('code-codex:market-seen-plugins:v1')).includes('white-cat-companion')`));
 checks.push('The target renderer consumes the legacy update once and keeps the plugin new against the old catalog');
 if(published)await e(`document.querySelector('dialog[data-code-codex-release-notes]').firstElementChild.shadowRoot.querySelector('button').click()`);
 if(published){
  await browser.command('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?case=menu-upgrade`});
  await wait(`location.search==='?case=menu-upgrade' && !window[Symbol.for('code-codex:update-popover:v1')] && document.querySelector('dialog[data-code-codex-release-notes]')?.firstElementChild.shadowRoot.querySelectorAll('.release-list li').length===${notes.en.length}`,'previous menu upgrade');
  await e(`document.querySelector('dialog[data-code-codex-release-notes]').firstElementChild.shadowRoot.querySelector('button').click()`);
  checks.push('Previous menu handoff displays the bundled summary once');
 }
 const marketButton=`${shell}.querySelector('.preview-market-button')`, market=`${shell}.querySelector('.preview-market-list')`;
 const appearance=`${market}.querySelector('button[data-preview-market-category="appearance"]')`;
 const tools=`${market}.querySelector('button[data-preview-market-category="developer-tools"]')`;
 const cat=`${market}.querySelector('[data-appearance-plugin="code-codex.white-cat-companion"]')`;
 await e(`${marketButton}.click();${tools}.click()`);
 assert.ok(await e(`!${market}.querySelector('.market-first-look-cloud')`));
 await e(`${appearance}.click()`);
 await wait(`${cat}?.querySelector('.market-first-look-cloud')`,'new card cloud');
 await e(`${marketButton}.click();${marketButton}.click();${appearance}.click()`);
 assert.ok(await e(`!${market}.querySelector('.market-first-look-cloud')`));
 checks.push('The first-look cloud appears only in the new plugin category and stays quiet after closing the market');
 await browser.command('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?case=fresh`});
 await wait(`JSON.parse(localStorage.getItem('code-codex:market-seen-plugins:v1'))?.includes('white-cat-companion')`,'clean market baseline');
 checks.push('A fresh install seeds the current catalog without claiming an upgrade');
 writeFileSync(resolve(output,'update-ui.json'),JSON.stringify({version,checks},null,2));console.log(JSON.stringify({passed:checks.length,checks}));
}finally{await browser?.close();await new Promise(r=>server.close(r))}
