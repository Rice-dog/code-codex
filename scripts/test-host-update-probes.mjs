import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {launchFixture} from './browser-fixture.mjs';
const ui=resolve('packages/explorer-ui'),{build}=createRequire(resolve(ui,'package.json'))('esbuild');
const out=resolve('artifacts/host-update-probes-test');mkdirSync(out,{recursive:true});
await build({stdin:{contents:"export * from './src/host-update-probes'; export {NATIVE_DOT_BACKGROUND_CSS,NATIVE_WORKSPACE_BACKGROUND_CSS} from './src/native-workspace-background';",resolveDir:ui},bundle:true,format:'iife',globalName:'probe',outfile:resolve(out,'probe.js'),define:{__CODE_CODEX_VERSION__:JSON.stringify('0.0.1'),'location.href':JSON.stringify('app://-/index.html'),'location.protocol':JSON.stringify('app:'),'location.host':JSON.stringify('-')}});
const manager=`class Manager{getConversation(){} startTurn(){} getStreamRole(){} onNotification(){} onRequest(){} executeTurnStart(){} sendAppServerResponse(){}}`;
const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8');
 if(req.url==='/probe.js')res.end(readFileSync(resolve(out,'probe.js')));
 else if(req.url==='/assets/app-initial-good.js')res.end(manager+';export {Manager};');
 else if(req.url==='/assets/app-initial-bad.js')res.end('export class Missing{}');
 else if(req.url==='/assets/app-shared-good.js')res.end('export const dispatcher={subscribe(){window.rpc++;},dispatchMessage(){window.rpc++;}}');
 else res.end('<!doctype html><style>:root{--color-text:#123}</style><button data-app-shell-sidebar-trigger>Sidebar</button><header><div role="menubar"><button id="application-menu-trigger-file-menu">File</button></div></header><div><aside class="app-shell-left-panel"></aside><main class="main-surface"></main></div><script>window.rpc=0;window.originalProfile={initial:"./assets/app-initial-good.js",shared:"./assets/app-shared-good.js"};window[Symbol.for("code-codex:account-host-profile:v1")]=originalProfile;</script><script src="/probe.js"></script>');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await launchFixture(`http://127.0.0.1:${server.address().port}`),checks=[];
try{
 const run=(version)=>browser.evaluate(`probe.probeHostUpdate({version:'unknown-compatible',initial:[window[Symbol.for('code-codex:account-host-profile:v1')].initial],shared:['./assets/app-shared-good.js']},${version?JSON.stringify({version,background:[]}):'undefined'})`);
 const before=await browser.evaluate('document.documentElement.outerHTML');
 let r=await run();
 for(const id of ['regression.interfaces','regression.layout','regression.tree-route-mount','regression.models','regression.account-quota-card','regression.account-api-continuation','regression.official-update-handoff','regression.tree-version-startup','regression.tree-version-manual','regression.tree-version-install','regression.startup-video-selection','regression.startup-video-timeline','regression.lunar-brightness-settings'])assert.equal(r.checks.find(c=>c.id===id)?.status,'passed',id);
 const state=(id,result=r)=>result.checks.find(c=>c.id===id)?.status;
 assert.equal(state('host.interfaces'),'passed');checks.push('Production qualifier accepts real imported fixture modules independently of a version floor');
 assert.equal(state('host.account-native-channel'),'passed');
 const missing=await browser.evaluate('probe.probeHostUpdate(null)');
 for(const id of ['host.interfaces','host.account-native-channel','host.account-manual-reset','host.quota'])assert.equal(state(id,missing),'manual',id);
 for(const id of ['regression.interfaces','regression.account-behavior','host.layout','host.menu','host.theme'])assert.equal(state(id,missing),'passed',id);
 checks.push('Missing renderer inventory leaves dependent checks pending while layout, menu, theme and controlled account checks still execute');
 assert.equal(state('host.layout'),'passed');checks.push('Production layout adapter executes on mounted fixture DOM');
 assert.equal(state('host.menu'),'passed');assert.equal(state('host.theme'),'passed');checks.push('Native menu/theme probes execute without clicking or modifying theme');
 assert.equal(state('host.composer'),'manual');assert.equal(state('host.quota'),'manual');checks.push('Absent composer/uninitialized quota roles remain unavailable, never passed or falsely broken');
 assert.equal(await browser.evaluate('window.rpc'),0);assert.equal(await browser.evaluate('window[Symbol.for("code-codex:account-host-profile:v1")]===originalProfile'),true);assert.equal(await browser.evaluate('document.documentElement.outerHTML'),before);checks.push('No native RPC, profile publication or DOM mutation');
 assert.equal(state('host.dot-tree-visibility'), 'manual');
 await browser.evaluate(`document.querySelector('aside').innerHTML='<button data-sidebar-cycle-item data-sidebar-destination="builtin:orbit:fixture" aria-current="page">Dot</button>';document.querySelector('main').innerHTML='<div data-code-codex-owned data-placement="inline">Tree</div>'`);
 assert.equal(state('host.dot-tree-visibility', await run()), 'issue');
 await browser.evaluate(`document.querySelector('[data-placement]').hidden=true`);
 assert.equal(state('host.dot-tree-visibility', await run()), 'passed');
 await browser.evaluate(`(() => {
  document.documentElement.setAttribute('data-code-codex-custom-background','true');
  document.querySelector('main').innerHTML='<div data-app-shell-focus-area="main"><div class="h-full min-h-0"><div class="messaging-root messaging-embedded" style="background:#171717"><main class="thread-pane" style="background:#171717"><div class="messaging-root messaging-embedded" style="background:#171717"><div class="thread-pane" style="background:#171717"><div class="message-bubble" style="background:#444">Dot message</div><div data-codex-composer-root><div class="absolute pointer-events-none transcriptBackdrop-new"><div aria-hidden="true" class="pointer-events-none" style="height:10px;background-image:linear-gradient(black,transparent)"></div></div><input style="background:#444"></div></div></div></main></div></div></div><div class="group/orbit-profile"><button data-orbit-profile-trigger>Avatar</button><div class="isolate"><span aria-hidden="true" class="pointer-events-none absolute bg-surface" style="display:block;width:50px;height:20px;background:#171717;--tw-shadow:0 0 0 1px black;box-shadow:var(--tw-shadow)"></span>Dot</div></div>';
  const composer=document.querySelector('[data-codex-composer-root]');
  const wrapper=document.createElement('div');
  wrapper.className='composer-wrap';wrapper.style.borderBottom='16px solid #171717';
  composer.before(wrapper);wrapper.append(composer);
 })()`);
 assert.equal(state('host.dot-background-paint',await run()),'issue');
 await browser.evaluate(`(() => {const s=document.createElement('style');s.id='dot-fixture-css';s.textContent=probe.NATIVE_DOT_BACKGROUND_CSS;document.head.append(s)})()`);
 assert.equal(state('host.dot-background-paint',await run()),'passed');
 // A painted aria-hidden badge is already mounted. The probe should not wait for another DOM change.
 assert.equal(await browser.evaluate(`(async()=>{
  const owner=Symbol.for('code-codex:document-connection-owner:v2');
  window[owner]={};
  document.hasFocus=()=>true;
  try {
   const batch=await Promise.race([probe.runLiveDotCheck(['host.dot-background-paint']),new Promise(resolve=>requestAnimationFrame(()=>resolve(null)))]);
   return batch?.checks[0].status;
  } finally { delete window[owner];delete document.hasFocus; }
 })()`),'passed');
 await browser.evaluate(`(()=>{
  const main=document.querySelector('main'),row=main.parentElement;
  row.dataset.appShellWorkspace='true';
  main.insertAdjacentHTML('beforebegin','<div data-app-shell-active-page="false"><div data-app-shell-surface-backing="true" style="height:2px;background:black"></div></div><div data-app-shell-active-page="true"><div data-app-shell-page-surface="true"><div data-app-shell-surface-backing="true" class="pointer-events-none" style="height:2px"></div></div></div>');
  main.previousElementSibling.firstChild.append(main);
  document.querySelector('#dot-fixture-css').textContent+='[data-app-shell-surface-backing]::before{content:"";background:black}';
 })()`);
 assert.equal(state('host.dot-background-paint',await run()),'issue');
 await browser.evaluate(`document.querySelector('#dot-fixture-css').textContent+=probe.NATIVE_WORKSPACE_BACKGROUND_CSS`);
 assert.equal(state('host.dot-background-paint',await run()),'passed');
 await browser.evaluate(`(()=>{
  const row=document.querySelector('[data-app-shell-workspace]'),main=document.querySelector('main');
  row.append(main);row.querySelectorAll('[data-app-shell-active-page]').forEach(n=>n.remove());
  delete row.dataset.appShellWorkspace;document.querySelector('#dot-fixture-css').textContent=probe.NATIVE_DOT_BACKGROUND_CSS;
 })()`);
 assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.composer-wrap')).borderBottomWidth`),'16px');
 assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.composer-wrap')).borderBottomColor`),'rgba(0, 0, 0, 0)');
 const setup=await browser.evaluate(`(()=>{
   const layer=document.createElement('div');
   layer.className='relative isolate h-full min-h-0 w-full overflow-hidden bg-surface';
   layer.style.background='black';
   document.body.append(layer);
   const sample=()=>probe.observeHostUpdate('surfaces').checks.find(c=>c.id==='host.dot-onboarding-paint')?.status;
   const results=[];
   for(const marker of ['<figure data-dot-computer-preview data-dot-copy>Browser</figure>','<h2 id="dot-connector-title">Connect</h2>','<h2 id="dot-notifications-title">Notify</h2>','<h2 id="orbit-introduction-title">Welcome</h2>']){
    layer.innerHTML='<section class="h-full bg-surface" aria-labelledby="step" style="background:black">'+marker+'<button style="background:white">Continue</button><footer class="bg-surface" style="background:black">Info</footer></section>';
    results.push(sample(),getComputedStyle(layer.querySelector('button')).backgroundColor);
   }
   layer.style.setProperty('background-color','black','important');
   results.push(sample());
   layer.style.background='black';
   document.documentElement.removeAttribute('data-code-codex-custom-background');
   results.push(getComputedStyle(layer).backgroundColor);
   document.documentElement.setAttribute('data-code-codex-custom-background','true');
   layer.remove();
   return results;
 })()`);
 assert.deepEqual(setup,[...Array(4).fill(['passed','rgb(255, 255, 255)']).flat(),'issue','rgb(0, 0, 0)']);
 checks.push('Dot setup backings and footer clear for computer, connectors, notifications and introduction. Native controls, disabled state and opaque regression checked.');
 assert.equal(state('host.dot-panels-paint',await run()),'manual');
 await browser.evaluate(`(() => {
  const rail=document.querySelector('aside');rail.setAttribute('aria-hidden','true');
  document.querySelector('[data-orbit-profile-trigger]').setAttribute('aria-expanded','true');
  const overlay=document.createElement('div');overlay.id='dot-panel-fixture';
  overlay.className='codex-dialog-overlay';overlay.dataset.state='open';overlay.style.background='black';
  overlay.innerHTML='<div class="codex-dialog bg-surface" role="dialog" aria-modal="true" data-state="open" style="background:black"><div role="group"><button aria-pressed="true">Character</button></div></div>';
  document.body.append(overlay);document.documentElement.style.setProperty('--code-codex-mask-utility','.35');
 })()`);
 const openedDot=await run();
 assert.equal(state('host.dot-background-paint',openedDot),'passed');
 assert.equal(state('host.dot-panels-paint',openedDot),'passed');
 await browser.evaluate(`(()=>{
  const shell=document.createElement('section');shell.id='modal-masked-shell';shell.inert=true;shell.setAttribute('aria-hidden','true');
  const rail=document.querySelector('aside');rail.removeAttribute('aria-hidden');rail.before(shell);shell.append(rail,document.querySelector('main'));
  shell.insertAdjacentHTML('beforeend','<div id="dot-anchor" aria-hidden="true" class="pointer-events-none w-[anchor-size(width)] bg-[image:var(--app-shell-content-fade)]" style="height:144px;background:linear-gradient(black,transparent)"></div>');
 })()`);
 assert.equal(state('host.dot-panels-paint',await run()),'passed');
 await browser.evaluate(`document.querySelector('#dot-anchor').style.setProperty('background','black','important')`);
 assert.equal(state('host.dot-panels-paint',await run()),'issue');
 await browser.evaluate(`(()=>{document.querySelector('#dot-anchor').remove();const shell=document.querySelector('#modal-masked-shell');shell.replaceWith(...shell.children);document.querySelector('aside').setAttribute('aria-hidden','true')})()`);
 for (const alpha of [0,1]) {
  await browser.evaluate(`document.documentElement.style.setProperty('--code-codex-mask-utility','${alpha}')`);
  assert.equal(state('host.dot-panels-paint',await run()),'passed');
 }
 await browser.evaluate(`(()=>{
  const trigger=document.querySelector('[data-orbit-profile-trigger]');trigger.ariaExpanded='false';
  trigger.insertAdjacentHTML('afterend','<button class="group/edit-appearance">Edit</button>');
 })()`);
 assert.equal(state('host.dot-panels-paint',await run()),'manual');
 await browser.evaluate(`document.querySelector('.codex-dialog [role=group]').outerHTML='<div role="group" class="grid" aria-label="Characters"><button aria-pressed="true">A</button><button aria-pressed="false">B</button></div>'`);
 assert.equal(state('host.dot-panels-paint',await run()),'passed');
 checks.push('Dot editor keeps its mask after Activity closes; unrelated option groups are excluded');
 await browser.evaluate(`document.querySelector('.codex-dialog-overlay').style.setProperty('background-color','black','important')`);
 assert.equal(state('host.dot-panels-paint',await run()),'issue');
 await browser.evaluate(`document.querySelector('[data-orbit-profile-trigger]').removeAttribute('aria-expanded')`);
 assert.equal(state('host.dot-background-paint',await run()),'manual');
 assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.codex-dialog')).backgroundColor`),'rgb(0, 0, 0)');
 await browser.evaluate(`document.querySelector('#dot-panel-fixture').remove();document.querySelector('aside').removeAttribute('aria-hidden');document.querySelector('[data-orbit-profile-trigger]').removeAttribute('aria-expanded');document.documentElement.style.removeProperty('--code-codex-mask-utility')`);
 await browser.evaluate(`(() => {
  const tool=document.createElement('div');tool.id='dot-tools-fixture';
  tool.innerHTML='<div data-orbit-profile><div data-summary-panel-variant="dynamic-isle" data-summary-panel-density="comfortable" style="background:black"><header class="sticky bg-surface-elevated-secondary" style="background:black">Customize</header></div></div><aside data-app-shell-focus-area="right-panel"><div role="tabpanel"><div class="flex size-full flex-col bg-surface" style="background:black"><div data-codex-cloud-computer><div id="dot-video" style="background:black">Video content</div></div></div></div></aside>';
  document.body.append(tool);
 })()`);
 assert.equal(state('host.dot-panels-paint',await run()),'passed');
 assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('#dot-video')).backgroundColor`),'rgb(0, 0, 0)');
 await browser.evaluate(`document.querySelector('#dot-tools-fixture').innerHTML='<div data-summary-panel-variant="summary" data-summary-panel-density="default" style="background:black">Other</div>'`);
 assert.equal(state('host.dot-panels-paint',await run()),'manual');
 await browser.evaluate(`document.querySelector('#dot-tools-fixture > div').setAttribute('data-dot-sidebar','')`);
 assert.equal(state('host.dot-panels-paint',await run()),'passed');
 await browser.evaluate(`document.querySelector('#dot-tools-fixture > div').style.setProperty('background-color','black','important')`);
 assert.equal(state('host.dot-panels-paint',await run()),'issue');
 checks.push('Floating Dot sidebar requires an owned panel and the correct opacity, even without a dialog role or ID');
 await browser.evaluate(`document.querySelector('#dot-tools-fixture').remove()`);
 await browser.evaluate(`document.querySelector('.composer-wrap').style.setProperty('border-bottom-color','#171717','important')`);
 const insetOnly=await run();
 assert.equal(state('host.dot-background-paint',insetOnly),'issue');
 assert.match(insetOnly.checks.find(c=>c.id==='host.dot-background-paint').detail,/bottom border 16px/);
 await browser.evaluate(`document.querySelector('.composer-wrap').style.setProperty('border-bottom-color','#171717')`);
 assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.message-bubble')).backgroundColor`),'rgb(68, 68, 68)');
 assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('[data-codex-composer-root] input')).backgroundColor`),'rgb(68, 68, 68)');
 assert.match(await browser.evaluate(`getComputedStyle(document.querySelector('.isolate > span')).boxShadow`),/^rgba\(0, 0, 0, 0\)/);
 await browser.evaluate(`document.querySelector('.isolate > span').classList.remove('bg-surface')`);
 assert.equal(state('host.dot-background-paint',await run()),'manual');
 await browser.evaluate(`document.querySelector('.isolate > span').classList.add('bg-surface');document.querySelector('.transcriptBackdrop-new > div').style.setProperty('background-image','linear-gradient(black,transparent)','important')`);
 assert.equal(state('host.dot-background-paint',await run()),'issue');
 await browser.evaluate(`document.querySelector('.transcriptBackdrop-new > div').style.removeProperty('background-image')`);
 await browser.evaluate(`document.querySelector('aside').setAttribute('inert','')`);
 assert.equal(state('host.dot-background-paint',await run()),'manual');
 assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.thread-pane')).backgroundColor`),'rgb(23, 23, 23)');
 await browser.evaluate(`document.querySelector('aside').removeAttribute('inert');document.documentElement.removeAttribute('data-code-codex-custom-background')`);
 assert.equal(state('host.dot-background-paint',await run()),'manual');
 assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.thread-pane')).backgroundColor`),'rgb(23, 23, 23)');
 assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.composer-wrap')).borderBottomColor`),'rgb(23, 23, 23)');
 await browser.evaluate(`document.querySelector('#dot-fixture-css').remove()`);
 await browser.evaluate(`document.querySelector('aside').replaceChildren();document.querySelector('main').replaceChildren()`);
 checks.push('Dot visibility stays manual off Dot and differentiates a hidden tree from a visible tree on Dot');
 checks.push('Native Dot transcript, composer fade, bottom inset and profile badge are transparent with an active background; residual border and gradient are detected independently');
 const observe=async(binding,retained,actual,sendBlocked,adapterBinding,nativeRouting)=>{
  await browser.evaluate(`(()=>{const owner={nativeBinding:'new',retainedAccounts:${JSON.stringify(retained?{nativeBinding:'old'}:null)}};const request=()=>{window.rpc++;throw Error('never call');};request.runtimeIdentity=${JSON.stringify(binding)};window[Symbol.for('code-codex:document-connection-owner:v2')]=owner;window[Symbol.for('code-codex:accounts-capability:v1')]={request};window[Symbol.for('code-codex:multi-account-runtime:v1')]={enabled:true,adapter:{request:{runtimeIdentity:${JSON.stringify(adapterBinding??binding)}},status:()=>({active:true,supported:true,conversationId:'fixture',sendBlocked:${sendBlocked===true||typeof sendBlocked==='string'},error:${JSON.stringify(typeof sendBlocked==='string'?sendBlocked:null)}}),info:{nativeRouting:${nativeRouting??true},selected:{fixture:'api'},nativeRoutes:{fixture:${JSON.stringify(actual)}}}}};})()`);
  return await run();
 };
 for(const [binding,retained,actual,blocked,ownerStatus,routeStatus,adapterBinding,nativeRouting] of [
  ['new',false,'api',false,'passed','passed'],['new',false,[],false,'passed','issue'],['new',false,'host','ACCOUNT_SELECTION_RESTORING: pending','passed','manual'],
  ['new',false,'host','ACCOUNT_NATIVE_ROUTE_UNAVAILABLE: failed','passed','issue'],['new',false,'host',true,'passed','issue'],['new',false,'host',false,'passed','issue'],
  ['old',true,'api',false,'manual','manual'],['old',false,'api',false,'issue','manual'],
  ['new',false,'api',false,'issue','manual','old'],['new',false,'host',false,'passed','manual','new',false]]){
  const observed=await observe(binding,retained,actual,blocked,adapterBinding,nativeRouting);
  assert.equal(state('host.account-execution-owner',observed),ownerStatus);
  assert.equal(state('host.account-execution-route',observed),routeStatus);
 }
 await browser.evaluate(`window[Symbol.for('code-codex:multi-account-runtime:v1')]={enabled:true,error:'ACCOUNT_HOST_TIMEOUT'}`);
 const failedStartup=await run();
 assert.equal(state('host.account-execution-owner',failedStartup),'issue');
 assert.equal(state('host.account-execution-route',failedStartup),'manual');
 assert.equal(await browser.evaluate('window.rpc'),0);
 await browser.evaluate(`for(const name of ['document-connection-owner:v2','accounts-capability:v1','multi-account-runtime:v1'])delete window[Symbol.for('code-codex:'+name)]`);
 checks.push('Account endpoint and saved-route observations catch stale ownership and unsafe fallback without calling native services');
 assert.equal(state('host.welcome-surface'),'manual');
 await browser.evaluate(`document.querySelector('main').innerHTML='<form><input></form>'`);
 const visibleHome=await browser.evaluate('document.documentElement.outerHTML');
 assert.equal(state('host.welcome-surface',await run()),'passed');
 assert.equal(await browser.evaluate('document.documentElement.outerHTML'),visibleHome);
 await browser.evaluate(`document.querySelector('main').innerHTML='<div data-codex-composer-root><button data-composer-navigation-target="reasoning">Model</button></div>'`);
 assert.equal(state('host.welcome-surface',await run()),'issue');
 await browser.evaluate(`document.querySelector('main').replaceChildren()`);
 checks.push('Welcome uses the mounted production gate, reports an unrecognized mounted composer, and does not open a dialog or write state');
 assert.equal(state('host.quick-tour-targets',await run()),'manual');
 await browser.evaluate(`window.tree=document.createElement('div');tree.dataset.codeCodexOwned='true';document.body.append(tree);window.treeRoot=tree.attachShadow({mode:'open'});treeRoot.innerHTML='<div class="preview-market-popover"></div><button class="preview-market-button"></button><button class="status-code"></button>';document.querySelector('header').insertAdjacentHTML('beforeend','<span data-code-codex-application-menu><button id="code-codex-application-menu-trigger"></button></span><div id="code-codex-application-menu-popup" hidden><button data-code-codex-menu-item="problem-feedback"></button></div>');`);
 assert.equal(state('host.quick-tour-targets',await run()),'passed');
 await browser.evaluate(`treeRoot.append(treeRoot.querySelector('.status-code').cloneNode());`);
 assert.equal(state('host.quick-tour-targets',await run()),'issue');
 await browser.evaluate(`treeRoot.innerHTML='<div class="preview-market-popover"></div><footer><button class="status-code" aria-label="Check for updates" aria-controls="update-dialog">LOADING</button></footer><div id="update-dialog" role="dialog"><button class="update-install"></button><button class="update-later"></button></div>';window.versionButton=treeRoot.querySelector('.status-code');window[Symbol.for('code-codex:document-connection-owner:v2')]={version:'0.6.65'};`);
 for(const [workspace,label,disabled,feedback,expected] of [
  ['loading','LOADING',true,'','manual'],['ready','LOADING',true,'','issue'],
  ['ready','v0.6.65',false,'','passed'],['ready','v0.6.64',false,'','issue'],
  ['ready','↑ v0.7.0',false,'update','passed'],['ready','v0.6.65',false,'error','passed']]){
  await browser.evaluate(`Object.assign(versionButton,{textContent:${JSON.stringify(label)},disabled:${disabled}});versionButton.dataset.feedback=${JSON.stringify(feedback)};tree.dataset.state=${JSON.stringify(workspace)};`);
  assert.equal(state('host.tree-version-control',await run('0.6.65')),expected,`${workspace}: ${label}`);
 }
 await browser.evaluate(`treeRoot.querySelector('.update-later').remove();tree.dataset.state='loading';`);
 assert.equal(state('host.tree-version-control',await run('0.6.65')),'issue');
 await browser.evaluate(`delete window[Symbol.for('code-codex:document-connection-owner:v2')]`);
 checks.push('Tree version control distinguishes workspace loading, valid feedback, stale caption, and missing dialog controls');
 await browser.evaluate(`tree.remove();document.querySelector('[data-code-codex-application-menu]').remove()`);
 checks.push('Quick tour target probe distinguishes qualified, ambiguous and unmounted targets without starting the tour');
 await browser.evaluate(`window[Symbol.for('code-codex:account-host-profile:v1')]={initial:'./assets/app-initial-bad.js',shared:'./assets/app-shared-good.js'};`);
 r=await run();assert.equal(state('host.interfaces'),'issue');checks.push('Initialized incompatible native role reports an actual contract issue');
 await browser.evaluate(`window[Symbol.for('code-codex:account-host-profile:v1')]=undefined;`);
 r=await browser.evaluate(`probe.probeHostUpdate({version:'new',initial:['./assets/app-initial-never-loaded.js'],shared:['./assets/app-shared-good.js']})`);
 assert.equal(state('host.interfaces'),'manual');checks.push('Unobserved official module is never executed merely to run a test');
 assert.equal(state('host.split-layout'), 'manual');
 await browser.evaluate(`window[Symbol.for('code-codex:account-host-profile:v1')]=originalProfile`);
 await browser.evaluate(`document.querySelector('main').innerHTML='<div data-app-shell-workspace-layout="split" data-app-shell-right-panel-full-width="false" style="width:240px;overflow:hidden"><div class="MainContentFrame-fixture" style="width:520px;min-width:100%;margin-left:-280px"><p>Native transcript</p></div></div><aside data-app-shell-focus-area="right-panel">Panel</aside>'`);
 r=await run();assert.equal(state('host.split-layout'),'issue');
 await browser.evaluate(`const f=document.querySelector('.MainContentFrame-fixture');f.style.maxWidth='100%';f.style.marginLeft='0px'`);
 r=await run();assert.equal(state('host.split-layout'),'passed');checks.push('Mounted native split geometry distinguishes clipping, fitting and unmounted cases without mutation');
 await browser.evaluate(`document.querySelector('main').innerHTML='<div class="thread-scroll-container"><div class="pointer-events-none"><div data-thread-scroll-footer="true" style="height:80px">Footer</div></div></div>';document.documentElement.setAttribute('data-code-codex-ui-mask-active','true');document.head.insertAdjacentHTML('beforeend','<style id="footer-style">.pointer-events-none::before{content: "";background-image:linear-gradient(transparent,black)}</style>')`);
 r=await run();assert.equal(state('host.composer-backdrop'),'issue');
 await browser.evaluate(`document.querySelector('#footer-style').textContent='.pointer-events-none::before{content:"";background:none}'`);
 r=await run();assert.equal(state('host.composer-backdrop'),'passed');
 const paintBefore=await browser.evaluate('document.documentElement.outerHTML');await run();assert.equal(await browser.evaluate('document.documentElement.outerHTML'),paintBefore);assert.equal(await browser.evaluate('window.rpc'),0);
 checks.push('Mounted footer pseudo paint distinguishes issue/passed with no RPC or document mutation');
 await browser.evaluate(`document.documentElement.removeAttribute('data-code-codex-ui-mask-active')`);r=await run();assert.equal(state('host.composer-backdrop'),'manual');checks.push('Inactive surface opacity never falsely certifies transparency');
 assert.equal(state('regression.account-behavior'),'passed');checks.push('Production quota and continuation decision scenarios execute without account RPC');
 await browser.evaluate(`document.documentElement.setAttribute('data-code-codex-particle-image-background','true');document.querySelector('main').innerHTML='<div data-app-shell-focus-area="main"><div class="electron:bg-surface rounded-tl-lg" style="height:100px;background:black"><button style="background:black">Native control</button></div></div>'`);
 r=await run();assert.equal(state('host.settings-paint'),'issue');
 await browser.evaluate(`document.querySelector('[class~="electron:bg-surface"]').style.background='transparent'`);
 r=await run();assert.equal(state('host.settings-paint'),'passed');
 await browser.evaluate(`document.head.insertAdjacentHTML('beforeend','<style id="settings-paint">[class~="electron:bg-surface"]::after{content:"";background:linear-gradient(transparent,black)}</style>')`);
 r=await run();assert.equal(state('host.settings-paint'),'issue');
 await browser.evaluate(`document.querySelector('#settings-paint').remove();const n=document.querySelector('[class~="electron:bg-surface"]');n.replaceWith(n.cloneNode(true))`);
 r=await run();assert.equal(state('host.settings-paint'),'passed');
 const settingsBefore=await browser.evaluate('document.documentElement.outerHTML');await run();assert.equal(await browser.evaluate('document.documentElement.outerHTML'),settingsBefore);assert.equal(await browser.evaluate('window.rpc'),0);
 checks.push('Shared Settings paint detects element/pseudo regressions across remount without modifying controls or making RPC');
 await browser.evaluate(`document.documentElement.removeAttribute('data-code-codex-particle-image-background')`);r=await run();assert.equal(state('host.settings-paint'),'manual');
 await browser.evaluate(`document.querySelector('main').remove();document.querySelector('[role=menubar]').remove();document.documentElement.style.setProperty('--color-text','');document.querySelector('style').remove();`);
 r=await browser.evaluate(`probe.probeHostUpdate({initial:[],shared:[]})`);assert.equal(state('host.layout'),'manual');assert.equal(state('host.menu'),'manual');assert.equal(state('host.theme'),'manual');checks.push('Unmounted views and unavailable theme tokens stay manual');
 const backgroundIds=['background.market-layout','background.market-first-look','background.split-layout','background.composer-backdrop','background.conversation-top-paint','background.side-panel-paint','background.tree-rail-paint','background.settings-paint','background.nav-page-paint','background.surface-transitions'];
 const shellCSS=readFileSync(resolve(ui,'src/inject.ts'),'utf8');
 const productionMarket=readFileSync(resolve(ui,'src/components/styles/status-and-market.ts'),'utf8').split('`')[1];
 const productionSide=readFileSync(resolve(ui,'src/native-side-panel-opacity.ts'),'utf8');
 assert.match(shellCSS,/max-width: 100% !important/);
 assert.match(productionSide,/background-color:transparent !important/);
 const backgroundSetup=await build({stdin:{resolveDir:ui,contents:`import {styles} from './src/styles';import {NATIVE_COMPOSER_BACKDROP_CSS} from './src/native-composer-backdrop';import {NATIVE_SIDE_PANEL_OPACITY_CSS} from './src/native-side-panel-opacity';import {NATIVE_WORKSPACE_BACKGROUND_CSS} from './src/native-workspace-background';window.updateFixtureStyles={styles,NATIVE_COMPOSER_BACKDROP_CSS,NATIVE_SIDE_PANEL_OPACITY_CSS,NATIVE_WORKSPACE_BACKGROUND_CSS};`},bundle:true,format:'iife',write:false});
 await browser.evaluate(backgroundSetup.outputFiles[0].text);
 await browser.evaluate(`(()=>{const owner=Symbol.for('code-codex:document-connection-owner:v2');window[owner]={version:'test',pending:false};const host=document.createElement('div');host.dataset.codeCodexOwned='true';host.attachShadow({mode:'open'});const styles=window.updateFixtureStyles;const css=document.createElement('style');css.textContent=styles.styles;host.shadowRoot.append(css);host.shadowRoot.innerHTML += '<button class="collapsed-tab">Expand</button><div class="preview-market-popover" hidden><div class="preview-market-list">'+['appearance','file-preview','developer-tools'].map(value=>'<section data-preview-market-section="'+value+'" class="preview-market-section"><div style="height:450px">Fixture cards</div></section>').join('')+'</div></div>';document.body.append(host);const shell=document.createElement('style');shell.dataset.codeCodexShellLayout='test';shell.textContent=styles.NATIVE_COMPOSER_BACKDROP_CSS+styles.NATIVE_SIDE_PANEL_OPACITY_CSS+'[data-code-codex-owned][data-placement=inline]+div main [data-app-shell-workspace-layout=split]>[class*=MainContentFrame-]{max-width:100%!important}';document.head.append(shell);window.probeTree=host;})()`);
 assert.ok(productionMarket.includes('overflow: auto'));
 const marketSeenKey='code-codex:market-seen-plugins:v1';
 await browser.evaluate(`(()=>{
  const section=probeTree.shadowRoot.querySelector('[data-preview-market-section="file-preview"]');
  section.insertAdjacentHTML('beforeend', '<article class="preview-extension"><span data-plugin-icon="fixture-preview">Preview</span></article>');
  localStorage.setItem(${JSON.stringify(marketSeenKey)},'["original-record"]');
 })()`);

 const beforeBackground=await browser.evaluate(`({dom:document.documentElement.outerHTML,market:probeTree.shadowRoot.innerHTML,scroll:window.scrollY})`);
 const runBackground=(ids=backgroundIds)=>browser.evaluate(`probe.probeHostUpdate({initial:[],shared:[]},{version:'test',background:${JSON.stringify(ids)}})`);
 assert.equal(state('background.nav-page-paint',await runBackground(['background.nav-page-paint'])),'issue');
 await browser.evaluate(`document.querySelector('[data-code-codex-shell-layout]').textContent+=updateFixtureStyles.NATIVE_WORKSPACE_BACKGROUND_CSS`);
 beforeBackground.dom=await browser.evaluate('document.documentElement.outerHTML');
 r=await runBackground();
 for(const id of backgroundIds)assert.equal(state(id),'passed',JSON.stringify(r.checks.find(c=>c.id===id)));
 assert.equal(state('host.market-scroll'),'manual');assert.equal(state('host.split-layout'),'manual');
 const sceneEvidence=r.checks.filter(check=>check.scope==='isolated-mounted-regression'&&check.evidenceFor?.startsWith('host.'));
 assert.equal(sceneEvidence.length,28);
 assert.equal(new Set(sceneEvidence.map(item=>item.evidenceFor)).size,28);
 for(const item of sceneEvidence){
  assert.equal(item.status,item.evidenceFor==='host.menu-closed-indicators'?'manual':'passed',JSON.stringify(item));
 }
 assert.deepEqual(await browser.evaluate(`({dom:document.documentElement.outerHTML,market:probeTree.shadowRoot.innerHTML,scroll:window.scrollY})`),beforeBackground);
 assert.equal(await browser.evaluate(`document.querySelectorAll('[data-code-codex-update-sandbox]').length`),0);
 checks.push('Isolated mounts cover background, opacity, tree fold/reopen, split and summary states without changing user UI');
 assert.equal(await browser.evaluate(`localStorage.getItem(${JSON.stringify(marketSeenKey)})`),'["original-record"]');
 await browser.evaluate(`probeTree.shadowRoot.querySelector('[data-plugin-icon="fixture-preview"]').removeAttribute('data-plugin-icon')`);
 const noIntroTarget=await runBackground(['background.market-first-look']);
 assert.equal(state('background.market-first-look',noIntroTarget),'manual');
 checks.push('The report exercises first-look category, cloud and quiet reopening in the disposable market without changing user history');

 await browser.evaluate(`document.body.insertAdjacentHTML('beforeend','<div id="code-codex-language-popup" popover="manual" hidden><button role="menuitemradio">English</button></div><style data-code-codex-application-menu-style>[data-code-codex-menu-check]{display:inline-flex}</style>')`);
 r=await runBackground(['background.surface-transitions']);
 assert.equal(state('host.menu-closed-indicators'),'manual');
 assert.equal(state('isolated.host.menu-closed-indicators'),'passed');
 await browser.evaluate(`document.querySelector('#code-codex-language-popup').remove();document.querySelector('style[data-code-codex-application-menu-style]').remove();`);
 checks.push('All 27 isolated interface scenarios have individual evidence, including Dot, preview titlebar clearance and the closed language indicator');
 await browser.evaluate(`(()=>{
  const doc=window[Symbol.for('code-codex:document-connection-owner:v2')];
  doc.nativeBinding='new';doc.retainedAccounts={nativeBinding:'old'};
  window[Symbol.for('code-codex:accounts-capability:v1')]={request:{runtimeIdentity:'old',runtimeVersion:'0.6.122'}};
  window[Symbol.for('code-codex:account-handoff-observation:v1')]={binding:'new',from:'0.6.122',state:'waiting'};
  window[Symbol.for('code-codex:multi-account-runtime:v1')]={enabled:true,adapter:{
   request:{runtimeIdentity:'new'},info:{owner:{id:'owner',label:'isolated@example.test'},connections:[],activeConversations:[],nativeRouting:true,selected:{fixture:'host'},nativeRoutes:{}},
   status:()=>({supported:true,active:true,conversationId:'fixture'}),
   usage:{remaining:()=>({fiveHour:0,weekly:99.2}),resetTimes:()=>({fiveHour:null,weekly:null}),diagnostics:()=>{window.accountCacheObserved=true;return {phase:'ready'};}}
  }};
  window.accountHandoffProbe=probe.probeHostUpdate({initial:[],shared:[]},{version:'test',background:[]}).then(value=>{window.accountProbeDone=true;return value;});
 })()`);
 const initialAccount=await browser.evaluate('window.accountHandoffProbe');
 assert.equal(state('host.account-execution-owner',initialAccount),'manual');
 await browser.evaluate(`window.receipts=[];window[Symbol.for('code-codex:application-menu-capability:v1')]={request:async(method,params)=>{receipts.push(probe.observeHostUpdate(params.scope));return {status:'manual_required'};}};`);
 assert.equal(state('host.account-hot-handoff',await browser.evaluate("probe.observeHostUpdate('account')")),'manual');
 await browser.evaluate(`Object.assign(window[Symbol.for('code-codex:account-handoff-observation:v1')],{state:'retrying-error',code:'ACCOUNT_BACKEND_ERROR'});`);
 assert.equal(state('host.account-hot-handoff',await browser.evaluate("probe.observeHostUpdate('account')")),'issue');
 await browser.evaluate(`delete window[Symbol.for('code-codex:document-connection-owner:v2')].retainedAccounts;Object.assign(window[Symbol.for('code-codex:accounts-capability:v1')].request,{runtimeIdentity:'new',runtimeVersion:'0.6.123'});window[Symbol.for('code-codex:account-handoff-observation:v1')].state='committed';const accountRuntime=window[Symbol.for('code-codex:multi-account-runtime:v1')];accountRuntime.pending=true;window.dispatchEvent(new Event('code-codex:account-handoff-committed'));`);
 assert.equal(state('host.account-execution-owner',await browser.evaluate('receipts.at(-1)')),'manual');
 await browser.evaluate(`window[Symbol.for('code-codex:multi-account-runtime:v1')].pending=false;window.dispatchEvent(new Event('code-codex:accounts-state-changed'));`);
 const finishedAccount=await browser.evaluate('receipts.at(-1)');
 finishedAccount.checks.push(...initialAccount.checks.filter(c=>c.id.startsWith('isolated.')));
 await browser.evaluate(`window.dispatchEvent(new Event('code-codex:accounts-state-changed'));`);
 assert.equal(await browser.evaluate('receipts.length'),2);
 await browser.evaluate(`window.inventory=n=>{window[Symbol.for('code-codex:multi-account-runtime:v1')].adapter.usage.assets=()=>({availableCount:n,cards:n===null?null:[]});window.dispatchEvent(new Event('code-codex:accounts-state-changed'));};inventory(0);inventory(null);inventory(0)`);
 assert.equal(await browser.evaluate('receipts.length'),2);
 await browser.evaluate('inventory(1)');
 assert.equal(state('host.account-reset-cache',await browser.evaluate('receipts.at(-1)')),'issue');
 await browser.evaluate('inventory(0)');
 assert.equal(state('host.account-reset-cache',await browser.evaluate('receipts.at(-1)')),'passed');
 const emit=(action,stage,outcome,start)=>browser.evaluate(`window[Symbol.for('code-codex:account-acceptance-events:v1')]([{source:'accounts',action:'${action}',outcome:'${outcome}',details:{stage:'${stage}',operationStart:${start},card:'not-public'}}]);receipts.at(-1)`);
 const onlyCompact=await emit('account.native-compaction','compact-terminal','confirmed',1);
 assert.equal(state('host.account-compaction-receipt',onlyCompact),'passed');
 for(const name of ['primary','continuation','reset'])assert.equal(state(`host.account-${name}-receipt`,onlyCompact),'manual');
 for(const [start,outcome,expected] of [[3,'failed','issue'],[2,'confirmed','issue'],[4,'unconfirmed','manual'],[5,'confirmed','passed']]){
  assert.equal(state('host.account-primary-receipt',await emit('account.primary-result','identity-readback',outcome,start)),expected);
 }
 assert.equal(state('host.account-reset-receipt',await emit('account.quota','reset-post-read','noCredit',6)),'manual');
 assert.equal(state('host.account-reset-receipt',await emit('account.quota','reset-post-read','confirmed',7)),'passed');
 assert(!JSON.stringify(await browser.evaluate('receipts.at(-1)')).includes('not-public'));
 checks.push('Independent account receipts, stale identity rejection, no-credit and privacy');
 for(const id of ['host.account-execution-owner','host.account-execution-route','host.account-hot-handoff','isolated.host.account-hot-handoff','isolated.host.live-appearance-setting','isolated.host.account-panel-identity','isolated.host.account-panel-quota']){
  assert.equal(state(id,finishedAccount),'passed',JSON.stringify(finishedAccount.checks.find(c=>c.id===id)));
 }
 await browser.evaluate(`delete window[Symbol.for('code-codex:accounts-capability:v1')];delete window[Symbol.for('code-codex:multi-account-runtime:v1')];`);
 checks.push('Cached account identity and quota render without opening the panel, and the handoff event triggers the route read');
 await browser.evaluate(`(()=> {
  window.compatibilityObservations=[];
  window[Symbol.for('code-codex:application-menu-capability:v1')]={request:async(method,params)=>{compatibilityObservations.push({method,...params});}};
 })()`);
 const pendingMarket=await runBackground([]);
 assert.equal(state('host.market-scroll',pendingMarket),'manual');
 assert.equal(state('host.plugin-package-registration',pendingMarket),'manual');
 await browser.evaluate(`window.dispatchEvent(new Event('code-codex:update-market-opened'));window.dispatchEvent(new Event('code-codex:update-market-opened'));`);
 assert.deepEqual(await browser.evaluate('compatibilityObservations'),[{method:'explorer.host.updates.observe',scope:'market'}]);
 const observation=await browser.evaluate("probe.observeHostUpdate('market')");
 assert.equal(observation.document.owner,'test');
 assert.deepEqual(observation.checks.map(check=>check.id),['host.market-scroll','host.background-hover-preview']);
 await browser.evaluate("delete window[Symbol.for('code-codex:application-menu-capability:v1')]");
 checks.push('A pending market requests exactly one scoped observation from the current document');
 await browser.evaluate(`window.__codeCodexRuntimeOwner={version:'test',tagName:'code-codex-vfixture-b0123456789ab',verifiedPluginVersions:()=>['markdown-preview@1.0.0']};`);
 const registered=await runBackground([]);
 assert.equal(state('host.plugin-package-registration',registered),'passed');
 assert.match(registered.checks.find(check=>check.id==='host.plugin-package-registration').detail,/markdown-preview@1\.0\.0/);
 assert.equal(registered.document.buildId,'0123456789ab');
 await browser.evaluate('delete window.__codeCodexRuntimeOwner');
 checks.push('Loaded package and exact UI build are documented independently of market visibility');
 await browser.evaluate(`(()=>{
  const stage=document.createElement('div');stage.id='pixel-stage';stage.style.cssText='position:fixed;left:12px;top:12px;width:320px;height:120px;background:rgb(247,230,24);z-index:9999';
  stage.innerHTML='<main class="main-surface" style="position:relative;height:120px"><div data-app-shell-main-content-layout="default"><div data-app-shell-focus-area="main"><div data-app-shell-inline-page-header><div data-sticky data-expand-search id="pixel-header" style="height:24px"></div></div></div></div></main><style>#pixel-header::before{content:"";position:absolute;inset:0 0 auto;height:24px;background:black}</style>';
  document.body.append(stage);document.documentElement.setAttribute('data-code-codex-glow-horizon-background','');
 })()`);
 const pixel = async () => {
  const shot = await browser.command('Page.captureScreenshot', {format:'png',clip:{x:22,y:19,width:1,height:1,scale:1}});
  return browser.evaluate(`(async()=>{const img=new Image();img.src='data:image/png;base64,${shot.data}';await img.decode();const canvas=document.createElement('canvas');canvas.width=canvas.height=1;const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);return [...ctx.getImageData(0,0,1,1).data];})()`);
 };
 assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('#pixel-header'),'::before').backgroundColor`),'rgba(0, 0, 0, 0)','production CSS clears the header pseudo element');
 assert.deepEqual(await pixel(),[247,230,24,255],'recognized header preserves the actual contrast pixel');
 await browser.evaluate(`document.querySelector('#pixel-header').removeAttribute('data-expand-search');`);
 assert.deepEqual(await pixel(),[0,0,0,255],'an unrecognized painted header obscures the actual contrast pixel');
 await browser.evaluate(`document.querySelector('#pixel-stage').remove();document.documentElement.removeAttribute('data-code-codex-glow-horizon-background');const shell=document.querySelector('[data-code-codex-shell-layout]');shell.textContent=shell.textContent.replace(updateFixtureStyles.NATIVE_WORKSPACE_BACKGROUND_CSS,'');`);
 checks.push('Browser screenshot corroborates transparent and unrecognized opaque pseudo-element paint');
 await browser.evaluate(`probeTree.shadowRoot.querySelector('style').textContent += '.preview-market-list[data-preview-market-category=developer-tools]{overflow-y:hidden!important}'`);
 r=await runBackground(['background.market-layout']);assert.equal(state('background.market-layout'),'issue');assert.equal(r.checks.filter(c=>c.scope==='isolated-mounted-regression').length,1);checks.push('One blocked market category fails, and unrelated isolated checks are not run');
 await browser.evaluate(`window[Symbol.for('code-codex:document-connection-owner:v2')].pending=true;window.delayedProbe=probe.probeHostUpdate({initial:[],shared:[]},{version:'test',background:[]}).then(r=>{window.delayedDone=true;return r;});void 0;`);
 assert.notEqual(await browser.evaluate('window.delayedDone'),true);
 await browser.evaluate(`window[Symbol.for('code-codex:document-connection-owner:v2')].pending=false;window.dispatchEvent(new Event('code-codex:update-mount-ready'));`);
 r=await browser.evaluate('window.delayedProbe');assert.equal(state('host.ownership'),'passed');checks.push('A late owner is validated once when its existing mount signal arrives');
 const workspaceStyles=await build({stdin:{resolveDir:ui,contents:`import {NATIVE_WORKSPACE_BACKGROUND_CSS} from './src/native-workspace-background';window.workspacePaintCSS=NATIVE_WORKSPACE_BACKGROUND_CSS;`},bundle:true,format:'iife',write:false});
 await browser.evaluate(workspaceStyles.outputFiles[0].text);
 await browser.evaluate(`(()=>{
  const row=document.createElement('section');row.dataset.appShellWorkspace='true';row.style.cssText='height:180px;display:flex;position:relative';
  row.innerHTML='<div data-app-shell-surface-backing="true" class="pointer-events-none" style="position:absolute;inset:0;background:rgb(24,24,24)"></div><main data-app-shell-main-surface="default" style="margin-top:8px;height:100px"><button style="background:black">Native control</button></main>';
  document.body.append(row);row.insertBefore(probeTree,row.lastElementChild);probeTree.dataset.placement='inline';probeTree.dataset.mountStrategy='known:workspace-row';
  probeTree.style.cssText='height:100px;margin-top:8px';document.documentElement.setAttribute('data-code-codex-particle-image-background','true');
 })()`);
 r=await runBackground([]);
 assert.equal(state('host.tree-top-alignment'),'issue');
 assert.equal(state('host.workspace-backing-paint'),'issue');
 await browser.evaluate(`(()=>{const style=document.createElement('style');style.id='verified-workspace-paint';style.textContent=workspacePaintCSS;document.head.append(style);probeTree.style.marginTop='0';})()`);
 r=await runBackground([]);
 assert.equal(state('host.tree-top-alignment'),'passed');
 assert.equal(state('host.workspace-backing-paint'),'passed');
 assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('main button')).backgroundColor`),'rgb(0, 0, 0)');
 await browser.evaluate(`document.documentElement.removeAttribute('data-code-codex-particle-image-background')`);
 r=await runBackground([]);
 assert.equal(state('host.workspace-backing-paint'),'manual');
 assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('[data-app-shell-surface-backing]')).backgroundColor`),'rgb(24, 24, 24)');
 checks.push('Native workspace backing and the former 8px tree gap fail independently; the production CSS preserves background-off paint and nested controls');
 await browser.evaluate(`(()=>{
  const top=document.createElement('div');top.dataset.appShellMainContentLayout='thread-edge-scroll';
  top.innerHTML='<div id="official-top-fade" class="pointer-events-none absolute top-0 h-[var(--app-shell-content-fade-height)]" style="height:40px;background:linear-gradient(black,transparent)"></div><button class="top-0" id="top-control" style="background:black">Menu</button><div class="MainContentTopFade_legacy" style="height:16px;background:black"></div>';
  document.querySelector('main[data-app-shell-main-surface]').append(top);
  document.documentElement.setAttribute('data-code-codex-ui-mask-active','');
  document.getElementById('verified-workspace-paint').disabled=true;
 })()`);
 r=await runBackground([]);
 assert.equal(state('host.conversation-top-paint'),'issue');
 await browser.evaluate(`document.getElementById('verified-workspace-paint').disabled=false`);
 for (const alpha of [0,.5,1]){
  await browser.evaluate(`document.documentElement.style.setProperty('--code-codex-mask-conversation','${alpha}')`);
  r=await runBackground([]);
  assert.equal(state('host.conversation-top-paint'),'passed',`conversation alpha ${alpha}`);
 }
 await browser.evaluate(`document.querySelector('main[data-app-shell-main-surface]').insertAdjacentHTML('afterbegin','<section data-app-shell-main-pane="true"><div data-app-shell-fade="true" style="pointer-events:none;height:40px;background:linear-gradient(black,transparent)"></div><div data-codex-composer-root></div></section>')`);
 assert.equal(state('host.conversation-top-paint',await runBackground([])),'passed');
 await browser.evaluate(`document.querySelector('[data-app-shell-fade]').removeAttribute('data-app-shell-fade')`);
 assert.equal(state('host.conversation-top-paint',await runBackground([])),'issue');
 await browser.evaluate(`document.querySelector('[data-app-shell-main-pane] > div').style.cssText='height:40px;pointer-events:none;box-shadow:0 4px 4px black'`);
 assert.equal(state('host.conversation-top-paint',await runBackground([])),'issue');
 await browser.evaluate(`document.querySelector('[data-app-shell-main-pane]').remove()`);
 assert.equal(await browser.evaluate(`getComputedStyle(document.getElementById('top-control')).backgroundColor`),'rgb(0, 0, 0)');
 await browser.evaluate(`document.documentElement.removeAttribute('data-code-codex-ui-mask-active')`);
 r=await runBackground([]);
 assert.equal(state('host.conversation-top-paint'),'manual');
 assert.match(await browser.evaluate(`getComputedStyle(document.getElementById('official-top-fade')).backgroundImage`),/linear-gradient/);
 await browser.evaluate(`document.documentElement.setAttribute('data-code-codex-transparent-background','')`);
 r=await runBackground([]);
 assert.equal(state('host.conversation-top-paint'),'passed');
 await browser.evaluate(`document.querySelector('[data-code-codex-shell-layout]').textContent += workspacePaintCSS`);
 r=await runBackground(['background.conversation-top-paint']);
 assert.equal(state('background.conversation-top-paint'),'passed');
 checks.push('Current and legacy top fades are diagnosed, cleared across the conversation range and restored on deactivate; native controls remain styled');
 await browser.evaluate(`(()=>{
  const main=document.querySelector('main[data-app-shell-main-surface]');
  const frame=main.closest('[data-app-shell-workspace]');
  frame.dataset.appShellFrame='true';
  frame.dataset.appShellPageSurface='true';
  frame.style.backgroundImage='linear-gradient(rgba(24,24,24,.5),rgba(24,24,24,.5))';
  main.insertAdjacentHTML('beforeend','<div><div class="group/turn-diff-header">Changes</div><div class="group/turn-diff-file-row"><div data-state="closed"><button id="wrapped-row" style="background-color:rgba(24,24,24,.7)">File</button></div></div></div><button data-state="closed" id="unrelated-row" style="background-color:black">Unrelated</button>');
  document.documentElement.setAttribute('data-code-codex-ui-mask-active','');
  document.documentElement.style.setProperty('--code-codex-mask-changes','0');
  const shell=document.querySelector('[data-code-codex-shell-layout]');
  shell.textContent=shell.textContent.replace(workspacePaintCSS,'');
  document.getElementById('verified-workspace-paint').disabled=true;
 })()`);
 r=await runBackground([]);
 assert.equal(state('host.page-frame-paint'),'issue');
 assert.equal(state('host.turn-change-paint'),'issue');
 await browser.evaluate(`document.getElementById('verified-workspace-paint').disabled=false`);
 r=await runBackground([]);
 assert.equal(state('host.page-frame-paint'),'passed');
 assert.equal(state('host.turn-change-paint'),'passed');
 assert.equal(await browser.evaluate(`getComputedStyle(document.getElementById('unrelated-row')).backgroundColor`),'rgb(0, 0, 0)');
 await browser.evaluate(`document.documentElement.removeAttribute('data-code-codex-ui-mask-active')`);
 assert.match(await browser.evaluate(`getComputedStyle(document.querySelector('[data-app-shell-frame]')).backgroundImage`),/linear-gradient/);
 assert.equal(await browser.evaluate(`getComputedStyle(document.getElementById('wrapped-row')).backgroundColor`),'rgba(24, 24, 24, 0.7)');
 r=await runBackground([]);
 assert.equal(state('host.page-frame-paint'),'manual');
 assert.equal(state('host.turn-change-paint'),'manual');
 checks.push('Independent page-frame and wrapped change-row paint catches 50% and 70% native masks, preserves unrelated controls and restores native paint when inactive');
 const declared=JSON.parse(readFileSync(resolve(ui,'../../resources/plugin-definitions.json'),'utf8')).plugins;
 await browser.evaluate(`(()=>{
  for(const [id,category] of ${JSON.stringify(declared.map(plugin=>[plugin.id,plugin.category]))}){
   const section=probeTree.shadowRoot.querySelector('[data-preview-market-section="'+category+'"]');
   section.insertAdjacentHTML('beforeend','<article class="preview-extension"><span data-plugin-icon="'+id+'"></span><h4>'+id+'</h4><button class="preview-extension-action">Enable</button></article>');
  }
 })()`);
 r=await runBackground([]);
 const checkFor=plugin=>`host.plugin-${plugin.capabilities.includes('background')?'backgrounds':plugin.id}`;
 for (const plugin of declared){
  const check=r.checks.find(check=>check.id===checkFor(plugin));
  assert.equal(check?.status,'passed',plugin.id);
  assert.match(check.detail,new RegExp(`\\b${plugin.id}\\b`));
 }
 await browser.evaluate(`(()=>{
  const root=probeTree.shadowRoot;
  root.querySelector('[data-plugin-icon="pdf-preview"]').closest('article').remove();
  root.querySelector('[data-preview-market-section="appearance"]').append(root.querySelector('[data-plugin-icon="git-history"]').closest('article'));
  const card=root.querySelector('[data-plugin-icon="shallow-ocean"]').closest('article');
  card.after(card.cloneNode(true));
 })()`);
 r=await runBackground([]);
 for (const id of ['pdf-preview','git-history','backgrounds']) assert.equal(state('host.plugin-'+id),'issue');
 for (const id of ['markdown-preview','lan-remote','multi-account','surface-opacity','codex-startup-transition','transparent-background']) assert.equal(state('host.plugin-'+id),'passed');
 assert.match(r.checks.find(check=>check.id==='host.plugin-backgrounds').detail,/shallow-ocean/);
 checks.push('All catalog cards resolve individually or to the shared backgrounds group; omissions, duplicates and misplaced cards fail only their own checks');
 await browser.evaluate(`(()=>{
  probeTree.style.cssText='position:fixed;left:100px;width:140px;height:150px';
  const title=document.createElement('header');
  title.id='viewport-title';title.dataset.appShellTitlebar='true';title.dataset.pipObstacle='app-shell-header';
  title.style.cssText='position:fixed;left:100px;width:300px;height:30px';
  document.body.append(title);
 })()`);
 assert.equal(state('host.tree-titlebar-clearance',await runBackground([])),'issue');
 await browser.evaluate(`document.getElementById('viewport-title').style.left=(probeTree.getBoundingClientRect().right+2)+'px'`);
 assert.equal(state('host.tree-titlebar-clearance',await runBackground([])),'passed');
 await browser.evaluate(`(()=>{
  const title=document.getElementById('viewport-title');
  title.removeAttribute('data-pip-obstacle');title.removeAttribute('data-app-shell-titlebar');title.innerHTML='<span data-app-shell-titlebar-content>Legacy</span>';
 })()`);
 assert.equal(state('host.tree-titlebar-clearance',await runBackground([])),'passed');
 checks.push('Current and legacy fixed titlebars are measured against the tree edge; actual overlap fails');
 await browser.evaluate(`(()=>{const edit=document.createElement('button');edit.className='edit-mode-toggle';edit.setAttribute('aria-pressed','false');edit.disabled=true;edit.textContent='Read only';probeTree.shadowRoot.append(edit);})()`);
 assert.equal(state('host.tree-edit',await runBackground([])),'passed');
 await browser.evaluate(`probeTree.shadowRoot.querySelector('.edit-mode-toggle').textContent=''`);
 assert.equal(state('host.tree-edit',await runBackground([])),'issue');
 await browser.evaluate(`probeTree.shadowRoot.querySelector('.edit-mode-toggle').textContent='Read only'`);
 checks.push('A disabled editing-mode button still has an accessible visible name; losing that name fails');
 await browser.evaluate(`(()=>{
  const node=document.createElement('section');node.className='accounts-panel';node.popover='manual';
  node.innerHTML='<article class="accounts-connection" data-host="true" data-signed="true"><span class="accounts-login-dot" aria-label="Signed in"></span><span class="account-quota" data-quota-resets><b class="account-quota-value">—</b><b class="account-quota-value">—</b><b class="account-quota-reset"></b><b class="account-quota-reset"></b><button data-account-asset="credit"></button><button data-account-asset="reset"></button></span></article>';
  probeTree.shadowRoot.append(node);node.showPopover();
 })()`);
 r=await runBackground([]);
 assert.equal(state('host.account-panel-identity'),'issue');
 await browser.evaluate(`probeTree.shadowRoot.querySelector('[data-host=true]').insertAdjacentHTML('beforeend','<button class="accounts-host-mark" data-account-action="verify" data-connection="host" aria-label="Check sign-in"></button>')`);
 r=await runBackground([]);
 assert.equal(state('host.account-panel-identity'),'passed');
 assert.equal(state('host.account-panel-quota'),'issue');
 await browser.evaluate(`(()=>{
  const quota=probeTree.shadowRoot.querySelector('.account-quota');
  quota.dataset.quotaPhase='unavailable';
 })()`);
 assert.equal(state('host.account-panel-quota',await runBackground([])),'manual');
 await browser.evaluate(`(()=>{
  const quota=probeTree.shadowRoot.querySelector('.account-quota');quota.dataset.quotaPhase='ready';
  const [first,second]=quota.querySelectorAll('.account-quota-value');first.textContent='0%';second.textContent='97.5%';
 })()`);
 assert.equal(state('host.account-panel-quota',await runBackground([])),'passed');
 checks.push('A signed-in card without a read is a failure; provider unavailable stays unverified; zero and decimal quota pass with both valid windows');
 await browser.evaluate(`(()=>{
  document.getElementById('viewport-title').remove();
  const header=document.createElement('header');header.dataset.appShellTitlebar='true';header.dataset.pipObstacle='app-shell-header';
  header.style.cssText='position:fixed;top:0;left:600px;width:230px;height:50px';
  header.innerHTML='<div data-app-shell-focus-area="main" style="display:flex;gap:5px"><button aria-label="Share" style="width:28px;height:28px"></button><button aria-label="Toggle pinned summary" aria-pressed="false" style="width:28px;height:28px"></button><button data-app-shell-workspace-layout-toggle="main" aria-label="Show tabs" style="width:28px;height:28px"></button></div>';
  document.body.append(header);
  const rail=document.createElement('nav');rail.dataset.appNavigationRail='';rail.innerHTML='<button data-sidebar-destination="builtin:space">Space</button>';document.body.append(rail);
  document.documentElement.setAttribute('data-code-codex-glow-horizon-background','');
 })()`);
 r=await runBackground([]);
 for(const id of ['host.nav-space','host.toolbar-share','host.toolbar-summary','host.toolbar-tabs','host.toolbar-share-paint']) assert.equal(state(id),'passed',id);
 assert.equal(state('host.nav-scheduled'),'manual');
 await browser.evaluate(`document.querySelector('[aria-label="Toggle pinned summary"]').setAttribute('aria-label','Summary');document.querySelector('[data-app-navigation-rail]').insertAdjacentHTML('beforeend','<button data-slot="popover-trigger" aria-haspopup="dialog">Explore</button><button data-slot="popover-trigger" aria-haspopup="dialog">Other</button>');`);
 r=await runBackground([]);
 assert.equal(state('host.toolbar-summary'),'passed');
 assert.equal(state('host.nav-explore'),'passed');
 await browser.evaluate(`(()=>{
   document.querySelector('[data-app-navigation-rail]').hidden=true;
   const sidebar=document.createElement('aside');sidebar.className='app-shell-left-panel';sidebar.id='modern-test';
   sidebar.innerHTML='<div id="app-shell-sidebar"><nav role="navigation"><button data-sidebar-destination="builtin:skills">Plugins</button><button data-slot="popover-trigger" aria-haspopup="dialog">Search</button><button data-sidebar-destination="builtin:pull-requests">Review</button></nav></div>';
   document.body.append(sidebar);
 })()`);
 r=await runBackground([]);
 assert.equal(state('host.nav-plugins'),'passed');assert.equal(state('host.nav-code-review'),'passed');assert.equal(state('host.nav-explore'),'manual');
 await browser.evaluate(`document.querySelector('#modern-test nav').insertAdjacentHTML('beforeend','<button id="more-test" aria-haspopup="menu" aria-expanded="true" aria-controls="overflow-test">More</button>');document.body.insertAdjacentHTML('beforeend','<div id="overflow-test" role="menu" aria-labelledby="other"><div role="menuitem" data-sidebar-destination="builtin:sites">Sites</div></div>')`);
 assert.equal(state('host.nav-sites',await run()),'manual');
 await browser.evaluate(`document.querySelector('#overflow-test').setAttribute('aria-labelledby','more-test')`);
 assert.equal(state('host.nav-sites',await run()),'passed');
 await browser.evaluate(`document.querySelector('#overflow-test').remove();document.querySelector('#more-test').remove()`);
 checks.push('Only open native overflow items owned by the current sidebar qualify');
 await browser.evaluate(`document.querySelector('#modern-test nav').insertAdjacentHTML('beforeend','<button data-sidebar-destination="builtin:customize">Plugins</button>')`);
 r=await runBackground([]);assert.equal(state('host.nav-plugins'),'issue');
 await browser.evaluate(`document.querySelector('#modern-test').remove();document.querySelector('[data-app-navigation-rail]').hidden=false`);
 await browser.evaluate(`document.querySelector('button[aria-label="Show tabs"]').style.width='10px';document.querySelector('[data-app-shell-titlebar] > div').style.background='black'`);
 r=await runBackground([]);
 assert.equal(state('host.toolbar-tabs'),'issue');
 assert.equal(state('host.toolbar-share-paint'),'issue');
 assert.equal(state('host.toolbar-summary'),'passed');
 checks.push('Named rail destinations, cramped toolbar controls and repeated toolbar paint have independent outcomes');
 const consent=await browser.evaluate(`(async()=>{
  const owner=Symbol.for('code-codex:document-connection-owner:v2');
  const capability=Symbol.for('code-codex:application-menu-capability:v1');
  window[owner]={version:'test'};
  const calls=[];
  const save=async(method,params)=>{
   calls.push({method,params});
   const queue=window[Symbol.for('code-codex:compatibility-live-queue:v1')];
   const receipt=queue.receipt(params.report);
   if(queue.receipt('stale')||receipt?.requested.length!==1||receipt?.checks[0]?.id!=='host.market-scroll-action')throw Error('Invalid receipt');
   return {status:'updated',liveOutcome:'manual',liveChecked:2,liveTotal:3};
  };
  window[capability]={request:async(method,params)=>{
   calls.push({method,params});
   window[capability].request=save;
   return {status:'ready',ids:['host.market-scroll-action']};
  }};
  const button=selector=>document.querySelector('dialog[data-code-codex-application-dialog] div')?.shadowRoot?.querySelector(selector);
  probe.offerLiveDotCheck('cancel-report');
  button('[data-cancel]').click();
  await Promise.resolve();
  const cancelled=calls.length;
  probe.offerLiveDotCheck('cancel-report');
  const reoffered=!!document.querySelector('dialog:modal');
  probe.offerLiveDotCheck('confirm-report');
  const rail=document.querySelector('aside.app-shell-left-panel');
  rail.innerHTML='<div data-app-action-sidebar-thread-active="true" data-app-action-sidebar-thread-id="same"><button data-interactive-row-button>Original</button></div><div data-app-action-sidebar-thread-active="true" data-app-action-sidebar-thread-id="same"><button data-interactive-row-button>Pinned copy</button></div>';
  document.querySelector('main').insertAdjacentHTML('beforeend','<div data-codex-composer-root><textarea>Unsent draft</textarea><span data-attachment-id="file"></span><button data-testid="stop-button">Stop</button></div>');
  button('[data-accept]').click();
  await Promise.resolve();
  const showedProgress=Boolean(document.querySelector('[data-compatibility-progress]'));
  await new Promise(resolve=>setTimeout(resolve,0));
  const editor=document.querySelector('[data-codex-composer-root] textarea');
  const preserved=editor.value==='Unsent draft' && !!editor.parentElement.querySelector('[data-attachment-id="file"]') && !!editor.parentElement.querySelector('[data-testid="stop-button"]');
  editor.parentElement.remove();
  const status=document.querySelector('[data-compatibility-progress]')?.shadowRoot?.querySelector('i')?.textContent;
  const row=document.querySelector('[data-compatibility-progress]').shadowRoot.querySelector('.row');
  const spacing=getComputedStyle(row).paddingInline;
  const counted=row.textContent.endsWith('2/3');
  const duration=row.getRootNode().host.getAnimations().at(-1).effect.getTiming().duration;
  row.getRootNode().host.remove();
  return {duration,spacing,counted,cancelled,reoffered,calls,showedProgress,preserved,status};
 })()`);
 assert.deepEqual(consent,{duration:9000,spacing:'14px',counted:true,cancelled:0,reoffered:false,showedProgress:true,preserved:true,status:'–',calls:[{
  method:'explorer.host.updates.observe',params:{scope:'live-dot',report:'confirm-report'}
 },{
  method:'explorer.host.updates.observe',params:{scope:'live-dot',report:'confirm-report',save:true}
 }]});
 checks.push('Confirmed checks request and save once through the replacement connection while a task, draft and attachment remain');
 const liveDot=await browser.evaluate(`(async()=>{
  const rail=document.querySelector('aside.app-shell-left-panel');
  const main=document.querySelector('main');
  for(const tree of document.querySelectorAll('[data-code-codex-owned][data-placement]'))tree.remove();
  rail.innerHTML='<div role="button" data-app-action-sidebar-thread-active="true" data-app-action-sidebar-thread-id="example" aria-current="page">Original</div><button data-sidebar-destination="builtin:orbit:example">Dot</button>';
  const [original,dot]=rail.children;
  const actions=[];
  document.hasFocus=()=>true;
  let sidebar=false;
  const conversation=document.createDocumentFragment();
  dot.onclick=()=>{
    conversation.append(...main.childNodes);
    actions.push('dot');
    original.dataset.appActionSidebarThreadActive='false';
    dot.setAttribute('aria-current','page');
    main.innerHTML='<div class="messaging-root messaging-embedded"></div><button data-orbit-profile-trigger aria-expanded="false">Dot profile</button>';
    if(sidebar)main.insertAdjacentHTML('beforeend','<button data-dot-sidebar aria-expanded="false">Activity</button>');
    const profile=main.querySelector(sidebar?'button[data-dot-sidebar]':'[data-orbit-profile-trigger]');
    profile.onclick=()=>{
      const panel=main.querySelector('[data-orbit-profile],[data-dot-sidebar][data-summary-panel-variant]');
      if(panel){
        actions.push('profile close');
        panel.remove();
        profile.setAttribute('aria-expanded','false');
      }else{
        actions.push('profile open');
        profile.setAttribute('aria-expanded','true');
        main.insertAdjacentHTML('beforeend',sidebar
         ? '<div data-dot-sidebar data-summary-panel-variant="summary" data-summary-panel-density="default" style="background-color:rgba(0,0,0,0.66)">Floating Activity</div>'
         : '<div data-orbit-profile><div data-summary-panel-variant="dynamic-isle" data-summary-panel-density="compact" style="background-color:rgba(0,0,0,0.66)">Profile</div></div>');
      }
    };
  };
  original.onclick=()=>{
    actions.push('restore');
    dot.removeAttribute('aria-current');
    original.dataset.appActionSidebarThreadActive='true';
    main.replaceChildren(conversation);
  };
  main.innerHTML='<div data-codex-composer-root><textarea>Unsent draft</textarea></div>';
  const draft=await probe.runLiveDotCheck();
  main.innerHTML='<div data-codex-composer-root><button data-testid="stop-button">Stop</button></div>';
  document.documentElement.setAttribute('data-code-codex-glow-horizon-background','true');
  const result=await probe.runLiveWindowChecks(['host.dot-tree-visibility','host.dot-panels-paint']);
  sidebar=true;
  original.dataset.appActionSidebarThreadId='local:example-thread';
  main.insertAdjacentHTML('beforeend','<div data-above-composer-conversation-id="other-thread"></div><div data-codex-composer-root data-composer-placement="thread"><div data-codex-composer contenteditable="true">Draft<img></div></div>');
  const mismatch=await probe.runLiveDotCheck();
  main.querySelector('[data-above-composer-conversation-id]').dataset.aboveComposerConversationId='example-thread';
  const editor=main.querySelector('[data-codex-composer]');
  const current=await probe.runLiveWindowChecks(['host.dot-tree-visibility','host.dot-panels-paint']);
  if(!editor.isConnected||editor.textContent!=='Draft'||!editor.querySelector('img'))throw Error('Thread composer lost');
  main.replaceChildren();
  document.documentElement.removeAttribute('data-code-codex-glow-horizon-background');
  return {mismatch:mismatch.checks[0].status,current:current.checks.map(c=>c.status),draft:draft.checks[0].status,check:result.checks[0].status,panel:result.checks[1].status,actions,restored:original.dataset.appActionSidebarThreadActive==='true'};
 })()`);
 assert.deepEqual(liveDot,{mismatch:'manual',current:['passed','passed'],draft:'manual',check:'passed',panel:'passed',actions:['dot','profile open','profile close','restore','dot','profile open','profile close','restore'],restored:true});
 checks.push('Dot uses the current sidebar or legacy profile, restores thread-bound drafts and skips unbound input');
 const livePreview=await browser.evaluate(`(async()=>{
  const main=document.querySelector('main');
  main.innerHTML='<header data-app-shell-titlebar="true" data-pip-obstacle="app-shell-header" style="height:26px"></header>';
  const tree=document.createElement('div');
  tree.dataset.codeCodexOwned='true';
  tree.dataset.placement='inline';
  tree.attachShadow({mode:'open'}).innerHTML='<div class="preview-market-popover"></div><button class="tree-row" data-node-kind="file" aria-selected="true" data-path="AGENTS.md">Test file</button>';
  main.before(tree);
  let open=0,close=0;
  tree.shadowRoot.querySelector('button').onclick=()=>{
    open++;
    const host=document.createElement('code-codex-main-preview-vlocal');
    host.style.display='block';
    const pane=host.attachShadow({mode:'open'});
    pane.innerHTML='<div class="tab-strip"><button data-tab-kind="file" data-path="AGENTS.md">File</button><button data-close-path="AGENTS.md">Close</button></div><div class="preview-content"><div class="view-state loading" aria-busy="true"></div></div>';
    const pending=pane.querySelector('.loading');
    requestAnimationFrame(()=>pending.outerHTML='<pre class="literal-text">Fixture</pre>');
    pane.querySelector('[data-close-path]').onclick=()=>{if(!pending.isConnected)close++;host.remove();};
    main.append(host);
  };
  const dotButton=document.querySelector('aside [data-sidebar-destination^="builtin:orbit:"]');
  dotButton.click();
  const draft=document.createElement('div');
  draft.innerHTML='<div data-codex-composer-root><textarea>draft</textarea></div>';
  main.append(draft);
  const blocked=await probe.runLiveWindowChecks(['host.preview-titlebar-clearance']);
  if(blocked.reason!=='draft'||dotButton.ariaCurrent!=='page')throw Error('Unbound Dot draft was not preserved');
  draft.remove();
  const first=await probe.runLiveWindowChecks(['host.preview-titlebar-clearance']);
  if(dotButton.ariaCurrent!=='page')throw Error('Dot not restored after preview');
  document.querySelector('aside [data-app-action-sidebar-thread-id]').click();
  if(first.checks[0].status!=='passed')throw Error('Legacy preview check failed');
  tree.compatibilityPreviewReady=false;
  tree.dataset.state='loading';
  tree.openCompatibilityPreview=(index,path)=>{
    if(!tree.compatibilityPreviewReady||index!==3||path!=='AGENTS.md')throw Error('Stale or unavailable file');
    tree.shadowRoot.querySelector('[data-index="3"]').click();
  };
  requestAnimationFrame(()=>{
    const file=tree.shadowRoot.querySelector('button');
    file.dataset.index='3';
    file.ariaSelected='false';
    file.insertAdjacentHTML('beforebegin','<button class="tree-row" data-node-kind="file" data-inaccessible="true" data-path="locked.md"></button><button class="tree-row" data-node-kind="file" data-change="deleted" data-path="gone.md"></button>');
    tree.compatibilityPreviewReady=true;
    tree.dataset.state='ready';
  });
  main.insertAdjacentHTML('beforeend','<form><div data-codex-composer-root><textarea></textarea><button data-testid="stop-button">Stop</button></div><span data-attachment-id="file"></span></form>');
  const check=await probe.runLiveWindowChecks(['host.preview-titlebar-clearance','host.dot-tree-visibility','host.live-appearance-setting','host.settings-paint']);
  if(!main.querySelector('form [data-attachment-id]'))throw Error('Attachment lost');
  main.querySelector('form').remove();
  return {open,close,checks:check.checks.map(({id,status})=>({id,status}))};
 })()`);
 assert.deepEqual(livePreview,{open:2,close:2,checks:[{id:'host.preview-titlebar-clearance',status:'passed'},{id:'host.dot-tree-visibility',status:'manual'},{id:'host.settings-paint',status:'manual'},{id:'host.live-appearance-setting',status:'manual'}]});
 checks.push('Confirmed native preview opens the selected file through the file-tree row and closes just the test tab');
 const liveAppearance=await browser.evaluate(`(async()=>{
  const tree=[...document.querySelectorAll('[data-code-codex-owned="true"]')].find(e=>e.shadowRoot?.querySelector('.preview-market-popover'));
  const calls=[];
  tree.checkCompatibilityAppearance=async (kind, inspect)=>{
    calls.push(kind);
    await inspect?.();
    return {status:'passed',detail:'Restored'};
  };
  const original=document.querySelector('[data-app-action-sidebar-thread-id]');
  original.removeAttribute('aria-current');original.removeAttribute('role');
  original.innerHTML='<button data-interactive-row-button>Original</button>';
  const bar=document.createElement('div');
  bar.dataset.appShellApplicationMenuBar='true';
  bar.dataset.appShellActivePage='true';
  bar.innerHTML='<button aria-label="Back">Official Back</button>';
  document.body.append(bar);
  const settings=document.createElement('button');
  settings.setAttribute('aria-label','Open profile menu');
  settings.setAttribute('aria-haspopup','menu');
  settings.setAttribute('aria-controls','native-profile-menu');
  document.body.append(settings);
  settings.onclick=event=>{
   if(event.detail!==1)return;
   settings.setAttribute('aria-expanded','true');
   document.body.insertAdjacentHTML('beforeend','<div role="menu" id="native-profile-menu"><button role="menuitem"><span>Settings</span><kbd>Ctrl+,</kbd></button></div>');
   const menu=document.getElementById('native-profile-menu');
   menu.querySelector('button').onclick=()=>{
    menu.remove();
    settings.setAttribute('aria-expanded','false');
    original.dataset.appActionSidebarThreadActive='false';
    original.hidden=true;
    const main=document.querySelector('main');
    main.innerHTML='<section data-settings-panel><nav aria-label="Settings"><button aria-label="Back">Unrelated in-page Back</button><button>General</button></nav></section>';
    const back=bar.querySelector('button');
    back.disabled=true;
    requestAnimationFrame(()=>{back.disabled=false;});
    back.onclick=()=>{
     calls.push('native-back');
     original.hidden=false;
     original.dataset.appActionSidebarThreadActive='true';
     main.replaceChildren();
    };
   };
  };
  original.querySelector('button').onclick=()=>{
   original.dataset.appActionSidebarThreadActive='true';
   document.querySelector('main').replaceChildren();
  };
  const valid=await probe.runLiveWindowChecks(['host.live-appearance-setting','host.live-background-switch']);
  const idleCalls=calls.splice(0);
  document.querySelector('main').insertAdjacentHTML('beforeend','<div data-codex-composer-root><button data-testid="stop-button">Stop</button></div>');
  document.querySelector('main').insertAdjacentHTML('beforeend','<div data-above-composer-conversation-id="example-thread"></div><div data-codex-composer-root data-composer-placement="thread"><div data-codex-composer contenteditable="true">Draft<img></div></div>');
  const active=await probe.runLiveWindowChecks(['host.live-appearance-setting','host.live-background-switch']);
  const activeCalls=calls.splice(0);
  tree.checkCompatibilityAppearance=async kind=>{
    calls.push(kind);
    if(kind==='background')throw Error('Fixture failure before dependent views');
    return {status:'passed',detail:'Restored'};
  };
  const partial=await probe.runLiveWindowChecks(['host.live-appearance-setting','host.live-background-switch','host.market-scroll-action']);
  const afterFailureCalls=calls.splice(0);
  const restored=original.dataset.appActionSidebarThreadActive==='true';
  bar.hidden=true;
  const failedReturn=await probe.runLiveWindowChecks(['host.live-appearance-setting','host.market-scroll-action']);
  original.hidden=false;
  original.dataset.appActionSidebarThreadActive='true';
  document.querySelector('main').replaceChildren();
  const rail=document.createElement('nav');
  rail.dataset.appNavigationRail='true';
  rail.innerHTML='<button data-sidebar-destination="builtin:home">Home</button>';
  document.body.append(rail);
  rail.querySelector('button').onclick=()=>{
   calls.push('native-home');
   document.querySelector('main').replaceChildren();
   original.hidden=false;
  };
  const activate=original.querySelector('button').onclick;
  original.querySelector('button').onclick=()=>{
   calls.push('native-original-row');
   activate();
  };
  const homeReturn=await probe.runLiveWindowChecks(['host.live-appearance-setting']);
  const homeCalls=calls.splice(0);
  rail.remove();
  return {idleCalls,checks:valid.checks.map(c=>c.id),activeCalls,activeChecks:active.checks.length,
   afterFailureCalls,partial:partial.checks.map(({id,status})=>[id,status]),restored,
   failedReturn:failedReturn.checks.map(({id,status})=>[id,status]),homeCalls,homeReturn:homeReturn.checks.map(c=>c.status)};
 })()`);
 assert.deepEqual(liveAppearance,{idleCalls:['background','native-back','settings'],checks:['host.live-background-switch','host.live-appearance-setting'],activeCalls:['background','native-back','settings'],activeChecks:2,
  afterFailureCalls:['background','native-back','settings'],partial:[['host.market-scroll-action','manual'],['host.live-background-switch','issue'],['host.live-appearance-setting','passed']],restored:true,
  failedReturn:[['host.market-scroll-action','manual'],['host.live-appearance-setting','issue']],
  homeCalls:['native-home','native-original-row','settings'],homeReturn:['passed']});
 checks.push('The active shell Back wins over in-page buttons. When it is unavailable, native Home exposes the original conversation row and restores the exact conversation. Failed steps preserve later results.');
 const result={scope:'isolated browser fixtures; not real-host acceptance',passed:checks.length,checks};writeFileSync(resolve(out,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{await browser.close();await new Promise(r=>server.close(r));}
