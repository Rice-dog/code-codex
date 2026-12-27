import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createServer} from 'node:http';
import {build} from '../packages/explorer-ui/node_modules/esbuild/lib/main.js';
import {launchFixture} from './browser-fixture.mjs';

const root=resolve(import.meta.dirname,'..'),out=resolve(root,'artifacts/account-composer-continuity');
await mkdir(out,{recursive:true});
const catalogs=Object.fromEntries(await Promise.all(['en','zh-CN'].map(async locale=>[locale,JSON.parse(await readFile(resolve(root,`resources/localization/plugins/${locale}.json`),'utf8'))])));
await build({stdin:{contents:`import {ComposerAccountSelector} from './features/accounts/composer-selector';
const catalogs=${JSON.stringify(catalogs)},listeners=new Set();window.locale='en';
window[Symbol.for('code-codex:language-service:v1')]={getLocale:()=>locale,t:key=>catalogs[locale][key]??key,subscribeLanguage:fn=>{listeners.add(fn);return()=>listeners.delete(fn)}};
window.changeLocale=value=>{locale=value;for(const fn of listeners)fn()};
window.state={selected:'B',conversationId:'thread-fixture',busy:false,supported:true};window.selections=[];
window.account={info:{owner:{label:'owner@example.test'},connections:[{id:'B',email:'child@example.test',label:'Child'}]},status:()=>state,select:async id=>{if(state.busy||state.preparing)throw Error('ACCOUNT_TURN_ACTIVE');selections.push(id);state.selected=id;}};
window.notices=[];window.selector=new ComposerAccountSelector(account,message=>notices.push(message));`,loader:'ts',resolveDir:resolve(root,'packages/explorer-ui/src')},bundle:true,format:'iife',outfile:resolve(out,'fixture.js')});
const html=`<!doctype html><meta charset="utf-8"><style>body{font:14px Arial;background:var(--surface,white);color:var(--ink,#171717)}[data-codex-composer-root]{border:1px solid #bbb;padding:12px;border-radius:16px}#toolbar{display:flex;align-items:center;gap:4px}button{font:inherit;color:inherit;background:transparent;border:0}textarea{display:block;width:90%}</style><main data-app-shell-active-page="true"><section id="composer" data-codex-composer-root><textarea id="editor">Preserved draft</textarea><div id="toolbar"><span id="model-wrap"><button data-codex-intelligence-trigger="true" data-composer-navigation-target="reasoning">Model</button></span><button id="send" aria-label="Send message">Send</button></div></section></main><script src="/fixture.js"></script>`;
const server=createServer(async(req,res)=>{res.setHeader('Content-Type',req.url==='/fixture.js'?'application/javascript':'text/html');res.end(req.url==='/fixture.js'?await readFile(resolve(out,'fixture.js')):html)});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await launchFixture(`http://127.0.0.1:${server.address().port}`),checks=[];
const settle='for(let frame=0;frame<4;frame++)await new Promise(r=>requestAnimationFrame(r));';
async function check(name,expression){const value=await browser.evaluate(expression);if(value!==true)await writeFile(resolve(out,'failure.json'),JSON.stringify({name,value,dom:await browser.evaluate('document.body.innerHTML')},null,2));assert.equal(value,true,name);checks.push(name)}
async function screenshot(name){const image=await browser.command('Page.captureScreenshot',{format:'png'});await writeFile(resolve(out,name),Buffer.from(image.data,'base64'))}
try{
 await check('Verified initial composer has exactly one visible account control',`(async()=>{${settle}window.host=document.querySelector('[data-code-codex-account-selector]');return host.checkVisibility()&&document.querySelectorAll('[data-account-trigger]').length===1;})()`);
 await check('Side chat never owns the main selector or its send lock',`(async()=>{
  const side=document.createElement('aside');side.dataset.appShellFocusArea='right-panel';
  side.innerHTML='<section data-codex-composer-root><textarea>Side draft</textarea><button data-composer-navigation-target="reasoning">Model</button><button aria-label="Send message">Send</button></section>';
  composer.before(side);side.querySelector('textarea').focus();state.preparing=true;${settle}
  const mainOnly=host.checkVisibility()&&composer.contains(host)&&send.inert&&!side.querySelector('[data-account-trigger]')&&!side.querySelector('button[aria-label]').inert;
  state.preparing=false;selector.update();side.hidden=true;${settle}side.hidden=false;${settle}
  const replacement=document.querySelector('#model-wrap').cloneNode(true);
  document.querySelector('#model-wrap').replaceWith(replacement);${settle}
  const kept=host.checkVisibility()&&host.nextElementSibling===replacement&&!send.inert;
  side.removeAttribute('data-app-shell-focus-area');${settle}const ambiguous=!host.isConnected;
  side.dataset.appShellFocusArea='right-panel';${settle}const restored=host.checkVisibility();
  side.remove();${settle}
  return mainOnly&&kept&&ambiguous&&restored&&host.checkVisibility()&&editor.value==='Preserved draft'&&state.selected==='B'&&!selections.length;
 })()`);
 await check('Removing only the injected node remounts it without an account notification',`(async()=>{host.remove();${settle}return host.isConnected&&host.nextElementSibling.id==='model-wrap';})()`);
 await check('Send-to-thinking marker gap keeps the selected account visible and draft unchanged',`(async()=>{state.busy=true;selector.update();window.model=document.querySelector('[data-composer-navigation-target=reasoning]');model.removeAttribute('data-composer-navigation-target');model.removeAttribute('data-codex-intelligence-trigger');composer.removeAttribute('data-codex-composer-root');${settle}return host.checkVisibility()&&host.querySelector('.account-email').textContent==='child@example.test'&&editor.value==='Preserved draft'&&state.selected==='B';})()`);
 await check('Busy retained control opens a readable menu without changing account identity',`(()=>{host.querySelector('button').click();const menu=document.querySelector('[data-code-codex-account-popup]');return menu.querySelector('[data-account-id=host]').getAttribute('aria-disabled')==='true'&&menu.matches(':popover-open')&&state.selected==='B'&&selections.length===0;})()`);
 await check('New unqualified model subtree and removed injection retain the verified toolbar',`(async()=>{selector.close();document.querySelector('#model-wrap').outerHTML='<span id="replacement"><button>Model replacement</button></span>';host.remove();${settle}return host.checkVisibility()&&host.parentElement===document.getElementById("toolbar")&&state.selected==='B';})()`);
 await check('Thinking qualification reattaches the same control before the new native model',`(async()=>{replacement.querySelector('button').dataset.composerNavigationTarget='reasoning';composer.dataset.codexComposerRoot='';${settle}return host.checkVisibility()&&host.nextElementSibling===replacement&&document.querySelectorAll('[data-account-trigger]').length===1;})()`);
 await check('Entire native toolbar replacement remounts once inside the same composer',`(async()=>{document.getElementById("toolbar").outerHTML='<div id="toolbar"><span id="replacement"><button data-composer-navigation-target="reasoning">Model ready</button></span><button id="send" aria-label="Send message">Send</button></div>';${settle}return host.checkVisibility()&&host.parentElement===document.getElementById("toolbar")&&host.nextElementSibling===replacement&&document.querySelectorAll('[data-account-trigger]').length===1;})()`);
 await check('First conversion appends a same-style localized status suffix',`(()=>{state.busy=false;state.preparing=true;state.selectionTarget={id:'B',conversationId:state.conversationId};state.preparation={phase:'native-first-transport',elapsedMs:2000};selector.update();selector.open();const row=document.querySelector('[data-account-id=B]'),feedback=row.querySelector('.account-feedback');return feedback.hasAttribute('data-first-switch')&&feedback.textContent.includes('First-time connection setup may take longer')&&feedback.textContent.startsWith('Preparing')&&getComputedStyle(feedback).color===getComputedStyle(row.querySelector('[data-account-check]')).color;})()`);
 await screenshot('first-preparation-en.png');
 await check('Normal switching and first use of another account on an existing route omit the first suffix',`(()=>{state.preparation.phase='native-transport';selector.update();const feedback=document.querySelector('[data-account-id=B] .account-feedback');return !feedback.hasAttribute('data-first-switch')&&!feedback.textContent.includes('First-time');})()`);
 await check('Chinese first-setup hint uses the same existing progress line',`(async()=>{state.preparation.phase='native-first-transport';changeLocale('zh-CN');${settle}const feedback=document.querySelector('[data-account-id=B] .account-feedback');return feedback.textContent==='正在准备对话… 首次切换需要一些时间'&&feedback.hasAttribute('data-first-switch');})()`);
 await screenshot('first-preparation-zh.png');
 await check('Narrow progress hint wraps without clipping or reducing the font',`(()=>{const feedback=document.querySelector('[data-account-id=B] .account-feedback');feedback.style.width='130px';return getComputedStyle(feedback).whiteSpace==='normal'&&feedback.getBoundingClientRect().height>parseFloat(getComputedStyle(feedback).lineHeight)&&feedback.scrollWidth<=feedback.clientWidth+1;})()`);
 await screenshot('first-preparation-narrow.png');
 await check('Failure/ready cleanup removes the first-time hint and restores the normal row',`(()=>{state.preparing=false;delete state.preparation;delete state.selectionTarget;selector.update();const feedback=document.querySelector('[data-account-id=B] .account-feedback');return feedback.textContent===''&&!feedback.hasAttribute('data-first-switch')&&state.selected==='B';})()`);
 await check('Ambiguous native controls do not retain a guessed account mount',`(async()=>{selector.close();const duplicate=replacement.cloneNode(true);duplicate.id='duplicate';document.getElementById("toolbar").append(duplicate);${settle}const rejected=!host.isConnected;duplicate.remove();${settle}return rejected&&host.isConnected;})()`);
 await check('A hidden/inactive page never retains the previous account control',`(async()=>{const page=document.querySelector('main');page.dataset.appShellActivePage='false';${settle}const hidden=!host.isConnected;page.dataset.appShellActivePage='true';${settle}return hidden&&host.checkVisibility();})()`);
 await check('A different conversation cannot inherit an unqualified old toolbar lease',`(async()=>{replacement.querySelector('button').removeAttribute('data-composer-navigation-target');state.conversationId='thread-different';selector.requestUpdate();${settle}const cleared=!host.isConnected;replacement.querySelector('button').dataset.composerNavigationTarget='reasoning';${settle}return cleared&&host.isConnected&&state.selected==='B'&&selections.length===0;})()`);
 await check('Unrelated response streaming does not schedule composer updates',`(async()=>{${settle}let updates=0;const original=selector.update;selector.update=()=>{updates++;original()};try{const response=document.createElement('article');document.body.append(response);for(let i=0;i<100;i++)response.append(document.createElement('p'));${settle}response.remove();return updates===0;}finally{selector.update=original;}})()`);
 await check('Disposal releases retained control and prevents late remounting',`(async()=>{selector.dispose();replacement.querySelector('button').removeAttribute('data-composer-navigation-target');${settle}return !host.isConnected&&!document.querySelector('[data-code-codex-account-popup]');})()`);
 await writeFile(resolve(out,'result.json'),JSON.stringify({passed:true,scope:'Production selector in Chromium with synthetic native composer lifecycle and real locale catalogs; no inference',checks},null,2));
 console.log(JSON.stringify({passed:true,checks}));
}finally{await browser.close();await new Promise(r=>server.close(r))}
