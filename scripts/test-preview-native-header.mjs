import assert from 'node:assert/strict';
import {mkdirSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from '../packages/explorer-ui/node_modules/esbuild/lib/main.js';
import {launchFixture} from './browser-fixture.mjs';

const work = resolve('artifacts/preview-native-header');
mkdirSync(work, {recursive: true});
const bundle = await build({
  stdin: {
    contents: `import {registerMainPreviewElement} from './app/main-preview-element';
      import {NATIVE_PREVIEW_RESERVATION_CSS,inspectPreviewTitlebarClearance} from './host/native-preview-titlebar';
      registerMainPreviewElement(); window.reserve = NATIVE_PREVIEW_RESERVATION_CSS;
      window.inspect = () => inspectPreviewTitlebarClearance(document).status;`,
    resolveDir: resolve('packages/explorer-ui/src'), loader: 'ts',
  },
  bundle: true, write: false,
  define: {__CODE_CODEX_VERSION__: '"0.6.82"', __CODE_CODEX_PLUGIN_CATALOG__: '[]'},
});
const html = resolve(work, 'fixture.html');
writeFileSync(html, `<!doctype html><style>
  body{margin:0;font:13px Segoe UI}.page{display:flex;width:980px;height:650px;margin:36px 0 0 60px}
  main{position:relative;flex:1;min-width:0;display:flex;isolation:isolate}.frame{min-width:0;flex:1;display:flex;flex-direction:column;padding-top:46px}
  .native-view{min-height:0;flex:1}header{position:fixed;z-index:30;top:36px;left:60px;width:980px;height:46px;display:flex;align-items:center;justify-content:space-between}
  .right-pane{width:0;flex:none}
</style><div class="page" data-app-shell-page-surface="true">
  <header data-app-shell-titlebar="true" data-pip-obstacle="app-shell-header"><span id="title">A long native conversation title</span><div><button id="chat">Chat actions</button><button id="share">Share</button><button id="summary">Summary</button><button id="tabs">Tabs</button></div></header>
  <main data-app-shell-main-surface="default"><div class="frame"><div class="native-view" data-app-shell-workspace-layout="split"><button id="composer">Native conversation content</button></div></div></main><aside class="right-pane"></aside>
</div>`);
const browser = await launchFixture(pathToFileURL(html).href);
try {
  await browser.evaluate(`window.__CODE_CODEX_BOOTSTRAP__={token:'fixture',codexVersion:'26.1120.6357.0'};${bundle.outputFiles[0].text}`);
  await browser.evaluate(`window.main=document.querySelector('main');window.header=document.querySelector('header');
    window.view=document.querySelector('.native-view');window.putPreview=()=>{
      const node=document.createElement('code-codex-main-preview-v0-6-82');node.dataset.codeCodexOwned='true';main.append(node);return node;
    };window.preview=putPreview();window.files=Array.from({length:8},(_,i)=>({path:'long-file-name-'+i+'.ts',kind:'loading'}));
    window.showFiles=(n,conversation=false)=>preview.setState({activePath:conversation||!n?null:files[n-1].path,tabs:files.slice(0,n)});
    window.measure=()=>{const r=e=>e.getBoundingClientRect(),s=preview.shadowRoot.querySelector('.tab-strip');
      return {strip:[r(s).top,r(s).bottom,r(s).left,r(s).right],header:r(header).bottom,
      main:r(main).right,view:r(view).top,scrollable:s.scrollWidth>s.clientWidth,nativeInert:view.inert,
      accessible:['title','chat','share','summary','tabs'].every(id=>{const e=document.getElementById(id),b=r(e);return e.checkVisibility({opacityProperty:true})&&!e.closest('[inert]')&&document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)===e;})};
    };const style=document.createElement('style');style.textContent=reserve;document.head.append(style);`);
  assert.equal(await browser.evaluate('inspect()'), 'manual');
  assert.equal(await browser.evaluate(`showFiles(1);preview.style.setProperty('--cle-native-preview-inset','0px');inspect()`), 'issue');
  for (const [count, split] of [[1, false], [8, false], [8, true]]) {
    const result = await browser.evaluate(`(async()=>{
      document.querySelector('.right-pane').style.width='${split ? 450 : 0}px';showFiles(${count});
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      return {...measure(),probe:inspect()};})();`);
    assert.equal(result.probe, 'passed');
    assert(result.strip[0] >= result.header - 1 && result.strip[3] <= result.main + 1);
    assert(result.accessible && result.nativeInert);
    if (count > 1) assert(result.scrollable);
  }
  const conversation = await browser.evaluate('showFiles(8,true);measure()');
  assert(!conversation.nativeInert && conversation.view >= conversation.strip[1] - 1);
  const resized = await browser.evaluate(`(async()=>{header.style.height='62px';
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    return measure();})();`);
  assert(resized.strip[0] >= resized.header - 1);
  const closed = await browser.evaluate('showFiles(0);({inert:view.inert,margin:getComputedStyle(view).marginTop,inset:preview.style.getPropertyValue("--cle-native-preview-inset")})');
  assert.deepEqual(closed, {inert: false, margin: '0px', inset: ''});
  const legacy = await browser.evaluate(`preview.remove();header.removeAttribute('data-pip-obstacle');
    header.querySelector('#title').setAttribute('data-app-shell-titlebar-content','');preview=putPreview();showFiles(1);
    ({separated:preview.hasAttribute('data-native-header-separated'),titleInert:header.querySelector('#title').inert,
      label:preview.shadowRoot.querySelector('[data-tab-kind=conversation] .tab-label').textContent})`);
  assert.deepEqual(legacy, {separated: false, titleInert: true, label: 'A long native conversation title'});
  console.log('Preview titlebar checks passed: overlap negative, single/many tabs, split and scroll, native actions, conversation, resize, close, legacy.');
} finally {
  await browser.close();
}
