import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { launchFixture, delay } from './browser-fixture.mjs';

const ui = resolve('packages/explorer-ui');
const { version } = JSON.parse(readFileSync(resolve(ui, 'package.json'), 'utf8'));
const catalog = JSON.parse(readFileSync('resources/plugin-definitions.json', 'utf8')).plugins;
const backgrounds = catalog.filter(plugin => plugin.id !== 'custom-background' && plugin.capabilities.includes('background')).map(plugin => plugin.id).sort();
const clipDir = resolve('resources/market-previews');
const clips = Object.fromEntries(['shallow-ocean', 'particle-image', 'lunar-earthrise'].map(id => [id, readFileSync(resolve(clipDir, `${id}.webm`)).toString('base64')]));
assert.deepEqual(readdirSync(clipDir).filter(file => file.endsWith('.webm')).map(file => file.slice(0, -5)).sort(), backgrounds);
for (const id of backgrounds) {
  const clip = readFileSync(resolve(clipDir, `${id}.webm`));
  assert.equal(clip.subarray(0, 4).toString('hex'), '1a45dfa3', id);
  assert.ok(clip.length > 1000 && clip.length < 180 * 1024, id);
}

const { build } = createRequire(resolve(ui, 'package.json'))('esbuild');
const source = (await build({
  stdin: { contents: "export {BackgroundHoverPreview} from './components/background-hover-preview';export {style4} from './components/styles/status-and-market';export {ResourceScope} from './core/lifecycle/resource-scope';export {inspectBackgroundHoverPreview,exerciseMarket} from './host-update-probes';", loader: 'ts', resolveDir: resolve(ui, 'src') },
  bundle: true, format: 'iife', globalName: 'fixture', write: false,
  define: {
    __CODE_CODEX_PLUGIN_CATALOG__: JSON.stringify(catalog),
    __CODE_CODEX_VERSION__: JSON.stringify(version),
    __CODE_CODEX_BUILD_ID__: JSON.stringify('hover-fixture'),
  },
})).outputFiles[0].text;
const card = (id, installed) => `<article class="preview-extension" data-package-installed="${installed}" data-package-pending="${!installed}"><span class="preview-extension-icon" data-plugin-icon="${id}" style="display:inline-flex;width:40px;height:40px"><svg width="18" height="18"><circle cx="9" cy="9" r="5"/></svg></span><h4>Background ${id}</h4><button>Enable</button></article>`;
const markup = `<div class="preview-market-popover" style="bottom:auto;left:300px;top:240px"><div class="preview-market-list" style="height:320px">${card('liquid-ascii', false)}${card('shallow-ocean', true)}${card('git-history', true)}${card('custom-background', true)}<div style="height:200px"></div></div></div>`;
const page = `<html><script>window.fixtureErrors=[];addEventListener('error',event=>fixtureErrors.push(event.message));</script><script src="/fixture.js"></script><body><div data-code-codex-owned="true"></div><script>
const root = document.querySelector('[data-code-codex-owned]').attachShadow({mode:'open'});
root.innerHTML = '<style>'+fixture.style4+'</style>'+${JSON.stringify(markup)};
const market = root.querySelector('.preview-market-popover');
const scope = new fixture.ResourceScope(error=>{throw error});
let requests=[], release;
new fixture.BackgroundHoverPreview(market, {request:async(method,{id})=>{
  if(!/^[a-z.]{1,128}$/.test(method))throw Error('Native bridge method format is invalid');
  requests.push([method,id]);
  if(window.hold) await new Promise(resolve=>release=resolve);
  return {data:${JSON.stringify(clips)}[id]};
}}, scope);
const video = () => root.querySelector('video');
</script></body></html>`;
const server = createServer((req, res) => {
  res.setHeader('Content-Type', req.url === '/fixture.js' ? 'text/javascript' : 'text/html');
  res.end(req.url === '/fixture.js' ? source : page);
});
await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
let browser;
try {
  browser = await launchFixture(`http://127.0.0.1:${server.address().port}/`);
  const evaluate = browser.evaluate;
  assert.deepEqual(await evaluate('fixtureErrors'), []);
  const move = (x, y) => browser.command('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  const point = async selector => evaluate(`(()=>{const r=root.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2];})()`);
  const hover = async selector => move(...await point(selector));
  const until = async (expression, label) => {
    for (let attempt = 0; attempt < 45; attempt++) { if (await evaluate(expression)) return; await delay(40); }
    throw Error(label);
  };
  assert.equal(await evaluate('fixture.inspectBackgroundHoverPreview(document).status'), 'passed');
  for (const target of ['[data-plugin-icon="liquid-ascii"]', '[data-plugin-icon="git-history"]', '[data-plugin-icon="custom-background"]', 'article:nth-child(2) h4']) {
    await hover(target);
    await delay(170);
    assert.equal(await evaluate('requests.length'), 0, target);
  }
  const ocean = '[data-plugin-icon="shallow-ocean"]';
  await hover(ocean);
  await until('video()?.matches(":popover-open") && video().currentTime > 0.1', 'downloaded disabled background plays');
  assert.deepEqual(await evaluate('requests'), [['explorer.plugins.preview', 'shallow-ocean']]);
  assert.ok(await evaluate('video().muted && video().loop && video().videoWidth > 0 && getComputedStyle(video()).pointerEvents === "none"'));
  assert.ok(await evaluate(`(()=>{
    const card=root.querySelector('${ocean}').closest('article').getBoundingClientRect(), v=video().getBoundingClientRect();
    return Math.abs(card.top-v.bottom-4)<1 && Math.abs((card.left+card.right)-(v.left+v.right))<1;
  })()`), 'the preview is centered four pixels above the hovered card');
  await move(1, 1);
  await until('!video()', 'leaving the icon stops playback');
  await evaluate(`market.style.top='0px';root.querySelector('.preview-market-list').scrollTop=root.querySelector('${ocean}').closest('article').offsetTop;new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  await hover(ocean);
  await until('video()?.matches(":popover-open")', 'preview reopens with little space above');
  assert.ok(await evaluate(`(()=>{
    const card=root.querySelector('${ocean}').closest('article').getBoundingClientRect(), v=video().getBoundingClientRect();
    return Math.abs(v.top-card.bottom-4)<1 && v.bottom<=innerHeight;
  })()`), 'a card near the top gets an adjacent preview below it');
  const [x, y] = await point(ocean);
  await browser.command('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaY: 30, deltaX: 0 });
  await until('!video()', 'scrolling stops playback');
  await evaluate('market.style.top="240px";root.querySelector(".preview-market-list").scrollTop=0;hold=true');
  await move(1, 1);
  await hover(ocean);
  await until('typeof release === "function"', 'holds a pending bridge request');
  await move(1, 1);
  await evaluate('release();hold=false');
  await delay(200);
  assert.equal(await evaluate('!!video()'), false, 'late bytes cannot resurrect the preview');
  await evaluate(`root.querySelector('${ocean}').dataset.pluginIcon='particle-image'`);
  await hover('[data-plugin-icon="particle-image"]');
  await until('video()?.matches(":popover-open") && video().currentTime > 0.1', 'the actual particle clip plays before disposal');
  assert.ok(await evaluate('video().duration>=4.99 && video().duration<=5.01'), 'the particle image preview retains its five-second scene');
  await move(1, 1);
  await evaluate(`root.querySelector('[data-plugin-icon="particle-image"]').dataset.pluginIcon='lunar-earthrise'`);
  await hover('[data-plugin-icon="lunar-earthrise"]');
  await until('video()?.matches(":popover-open") && video().currentTime > 0.1', 'the actual Lunar Earthrise clip plays');
  const dimensions = await evaluate('[video().videoWidth, video().videoHeight]');
  assert.ok(dimensions[0] <= 800 && Math.abs(dimensions[0] / dimensions[1] - 16 / 9) < 0.025, `Lunar Earthrise retains the bounded 16:9 preview composition: ${dimensions.join('x')}`);
  await evaluate('video().currentTime=7.4');
  await until('!video().seeking && video().currentTime>=7.4 && video().readyState>=2', 'the Lunar Earthrise preview continues into the scene after the six-second opening');
  await evaluate(`(()=>{
    market.dispatchEvent(new Event('scroll'));
    root.querySelector('[data-plugin-icon="lunar-earthrise"]').dataset.pluginIcon='shallow-ocean';
    const close=document.createElement('button');
    close.className='preview-market-close';
    close.onclick=()=>market.hidden=true;
    market.append(close);
    market.hidden=true;
    root.host.openPreviewMarket=allow=>{if(allow)throw Error('First look consumed');market.hidden=false;};
    root.querySelector('.preview-market-list').lastElementChild.style.height='900px';
  })()`);
  const result=await evaluate('fixture.exerciseMarket(()=>true,true)');
  assert.equal(result.scroll.status,'passed',JSON.stringify(result));
  assert.equal(result.hover.status,'passed',JSON.stringify(result));
  assert.ok(await evaluate('market.hidden&&!video()'));
  await evaluate('market.hidden=false;scope.dispose()');
  assert.equal(await evaluate('!!video()'), false);
  assert.equal(await evaluate('fixture.inspectBackgroundHoverPreview(document).status'), 'issue');
  await evaluate('market.hidden=true');
  assert.equal(await evaluate('fixture.inspectBackgroundHoverPreview(document).status'), 'manual');
  console.log(`All ${backgrounds.length} built-in clips, card-top placement, viewport fallback, custom-background exclusion, five-second particle playback and cleanup passed.`);
} finally {
  await browser?.close();
  await new Promise(resolveClose => server.close(resolveClose));
}
