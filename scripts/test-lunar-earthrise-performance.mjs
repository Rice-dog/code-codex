import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {launchFixture, delay} from './browser-fixture.mjs';

const baselinePath = process.argv[2];
assert.ok(baselinePath, 'Supply the exact pre-change Lunar Earthrise bundle');
const gpuTimers = process.argv.includes('--gpu-timers');
const root = resolve(import.meta.dirname, '..');
const plugins = resolve(root, 'packages/explorer-ui/dist/plugins');
const catalog = JSON.parse(readFileSync(resolve(plugins, 'catalog.json'), 'utf8'));
const candidate = catalog.find(entry => entry.id === 'lunar-earthrise');
// Compare identical optics and station placement even when the shipped preset changes.
const comparisonSettings = {
  missileRate: 0, dpr: 2.5, stationScale: 1.74, stationOffsetX: -0.22,
  atmosphereIntensity: 1.2, atmosphereThickness: 1, glintIntensity: 1.25, horizonRimGlow: 1.3,
  earthshine: 0.42, sceneBrightness: 1, bloomStrength: 0.95, cursorGlitch: 1, cursorRadius: 1,
};
const bundles = {
  old: readFileSync(baselinePath),
  next: readFileSync(resolve(plugins, 'appearance/lunar-earthrise', candidate.asset)),
};
const output = resolve(root, 'artifacts/lunar-earthrise-performance');
mkdirSync(output, {recursive: true});

function installFixture(withGpuTimers) {
  let clock = 1000;
  let key = 0;
  let seed = 0x6a23b1;
  const callbacks = new Map();
  const contexts = [];
  const host = document.getElementById('host');
  const realNow = performance.now.bind(performance);
  performance.now = () => clock;
  Math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  window.requestAnimationFrame = fn => { callbacks.set(++key, fn); return key; };
  window.cancelAnimationFrame = id => callbacks.delete(id);
  function frame(ms = 1000 / 60) {
    clock += ms;
    for (const [id, fn] of [...callbacks]) {
      if (!callbacks.delete(id)) continue;
      fn(clock);
    }
  }
  const nativeGetContext = HTMLCanvasElement.prototype.getContext;
  const registered = new WeakSet();
  HTMLCanvasElement.prototype.getContext = function(type, attributes) {
    const context = nativeGetContext.call(this, type, type === 'webgl2' ? {...attributes, preserveDrawingBuffer:true} : attributes);
    if (type === 'webgl2' && context && host.contains(this) && !registered.has(context)) {
      registered.add(context);
      contexts.push(context);
    }
    return context;
  };

  let metrics;
  let timedDraws;
  let strikeConfig;
  let sawActiveStrike = false;
  const states = new WeakMap();
  const proto = WebGL2RenderingContext.prototype;
  const getUniformLocation = proto.getUniformLocation;
  proto.getUniformLocation = function(program,name) {
    const location = getUniformLocation.call(this,program,name);
    if (this === contexts[0] && name === 'uStrikeConfig') strikeConfig = location;
    return location;
  };
  function wrap(name, before) {
    const original = proto[name];
    proto[name] = function(...args) {
      let done;
      if (registered.has(this)) {
        let state = states.get(this);
        if (!state) { state = {scissorOn:false, scissor:[0,0,0,0], framebuffer:null}; states.set(this,state); }
        done = before(this,state,args);
      }
      try { return original.apply(this,args); }
      finally { done?.(); }
    };
  }
  wrap('bindFramebuffer', (gl,state,[target,fb]) => { if (target !== gl.READ_FRAMEBUFFER) state.framebuffer = fb; });
  wrap('scissor', (_gl,state,rect) => { state.scissor = rect; });
  wrap('enable', (gl,state,[what]) => { if (what === gl.SCISSOR_TEST) state.scissorOn = true; });
  wrap('disable', (gl,state,[what]) => { if (what === gl.SCISSOR_TEST) state.scissorOn = false; });
  for (const draw of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced']) {
    wrap(draw,(gl,state) => {
      if (!metrics) return;
      let timedGroup;
      if (gl === contexts[0]) {
        if (state.framebuffer) metrics.earthOffscreenDraws++;
        else metrics.earthFinalDraws++;
        timedGroup = state.framebuffer ? 'earthOffscreenMs' : 'earthCompositeMs';
      } else if (!state.framebuffer) {
        metrics.stationFinalDraws++;
        metrics.stationFinalPixels += state.scissorOn ? state.scissor[2] * state.scissor[3] : gl.drawingBufferWidth * gl.drawingBufferHeight;
        timedGroup = 'stationCompositeMs';
      }
      if (!withGpuTimers || !timedGroup) return;
      state.timer ??= gl.getExtension('EXT_disjoint_timer_query_webgl2') || false;
      if (!state.timer) return;
      const query = gl.createQuery();
      gl.beginQuery(state.timer.TIME_ELAPSED_EXT, query);
      timedDraws.push({gl,query,group:timedGroup,disjoint:state.timer.GPU_DISJOINT_EXT});
      return () => gl.endQuery(state.timer.TIME_ELAPSED_EXT);
    });
  }
  wrap('texSubImage2D',(gl,_state,args) => {
    if (metrics && gl === contexts[0] && args[4] === 192 && args[5] <= 108 && args[8] instanceof Uint8Array) {
      metrics.earthTrailBytes += args[4] * args[5] * 4;
    }
  });
  for (const uniform of ['uniform1i','uniform1f','uniform2f','uniform3f','uniform4f']) {
    wrap(uniform,(gl,_state,[location,value]) => {
      if (gl !== contexts[0]) return;
      if (metrics) metrics.earthUniformCalls++;
      if (uniform === 'uniform4f' && location && location === strikeConfig && value === 1) sawActiveStrike = true;
    });
  }
  const flush = () => { for (const gl of contexts) gl.finish(); };
  async function measure(count, pointer = false) {
    for (let i=0;i<4;i++) frame();
    flush();
    metrics = {earthOffscreenDraws:0, earthFinalDraws:0, stationFinalDraws:0, stationFinalPixels:0, earthUniformCalls:0, earthTrailBytes:0};
    timedDraws = [];
    const started = realNow();
    for (let i=0;i<count;i++) {
      if (pointer && i % 4 === 0) send('pointermove', 302 + (i % 12) * 5, 205 + (i % 16));
      frame();
    }
    flush();
    const result = {...metrics,frames:count,completedMs:realNow()-started};
    metrics = undefined;
    if (timedDraws.length) {
      const budget = realNow() + 1500;
      while (timedDraws.some(({gl,query})=>!gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE)) && realNow()<budget) {
        await new Promise(resolve=>setTimeout(resolve,20));
      }
      const totals = {};
      const disjoined = new Map();
      for (const {gl,query,group,disjoint} of timedDraws) {
        if (!disjoined.has(gl)) disjoined.set(gl,gl.getParameter(disjoint));
        const available = gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE) && !disjoined.get(gl);
        if (!available || totals[group] === null) totals[group] = null;
        else totals[group] = (totals[group] ?? 0) + gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6;
        gl.deleteQuery(query);
      }
      result.gpuDraws = totals;
    }
    return result;
  }
  function send(name,x,y) {
    host.dispatchEvent(new PointerEvent(name,{clientX:x,clientY:y,button:0,pointerId:1,bubbles:true}));
  }
  async function capture() {
    return Promise.all(contexts.map(async gl => {
      const width = gl.drawingBufferWidth;
      const height = gl.drawingBufferHeight;
      const bytes = new Uint8Array(width * height * 4);
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
      let rgb = 0;
      let alpha = 0;
      for (let i=0;i<bytes.length;i+=4) { rgb += bytes[i]+bytes[i+1]+bytes[i+2]; alpha+=bytes[i+3]; }
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
      return {width,height,sha256:[...hash].map(n=>n.toString(16).padStart(2,'0')).join(''),rgb,alpha};
    }));
  }
  window.fixture = {
    frame, measure, capture, send,
    hasActiveStrike: () => sawActiveStrike,
    gpu() {
      const gl = contexts[0];
      const extension = gl.getExtension('WEBGL_debug_renderer_info');
      return extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    },
    mount(params) {
      const {exports} = window[Symbol.for('code-codex:background-modules:v1')].get('lunar-earthrise');
      window.errors = [];
      window.effect = new exports.LunarEarthriseRenderer(host,host.querySelector('canvas'),params,error => errors.push(error));
    },
  };
}

const server = createServer((request,response) => {
  const url = new URL(request.url,'http://127.0.0.1');
  const variant = url.searchParams.get('variant') === 'old' ? 'old' : 'next';
  if (url.pathname === '/plugin.js') {
    response.setHeader('content-type','text/javascript');
    return response.end(bundles[variant]);
  }
  response.setHeader('content-type','text/html');
  response.end(`<!doctype html><style>html,body{margin:0;background:black}#host{position:absolute;inset:0}</style><div id="host"><canvas></canvas></div>
<script>(${installFixture.toString()})(${gpuTimers});</script><script src="/plugin.js?variant=${variant}"></script>`);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const address = `http://127.0.0.1:${server.address().port}/`;
const report = {candidate:candidate.version,gpuTimers,results:{}, comparisons:[], performance:[]};
let browser;

async function probe(variant, full) {
  const url = address + '?variant=' + variant;
  await browser.command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await browser.command('Page.navigate',{url});
  const e = browser.evaluate;
  for (let i=0;i<60;i++) {
    if (await e(`location.href===${JSON.stringify(url)} && !!window[Symbol.for('code-codex:background-modules:v1')]`).catch(()=>false)) break;
    await delay(30);
  }
  const fixedSettings = {...comparisonSettings, paused: true};
  await e(`fixture.mount(${JSON.stringify(fixedSettings)})`);
  const readyDeadline = Date.now() + 20000;
  while (Date.now() < readyDeadline) {
    if (await e('fixture.frame(0); effect.diagnostics.phase!=="preparing"')) break;
    await delay(40);
  }
  assert.equal(await e('effect.diagnostics.phase'), 'running', `${variant} renderer ready`);
  await e('for(let i=0;i<8;i++)fixture.frame(0)');
  const gpu = await e('fixture.gpu()');
  const sample = async () => e('fixture.capture()');
  const frames = full ? {still:await sample()} : {};
  if (full) {
    await browser.command('Page.captureScreenshot',{format:'png'}).then(({data})=>writeFileSync(resolve(output,`${variant}-full.png`),Buffer.from(data,'base64')));
    if (variant === 'next') {
      await e(`effect.setSettings(${JSON.stringify({...fixedSettings, sceneBrightness: 0.65})})`);
      await delay(90);
      await e('fixture.frame(0)');
      frames.dim=await sample();
      await e(`effect.setSettings(${JSON.stringify(fixedSettings)})`);
      await delay(90);
      await e('fixture.frame(0)');
      frames.restored=await sample();
    }
    await e(`effect.setSettings(${JSON.stringify({...fixedSettings, bloomStrength: 0})})`);
    await delay(90);
    await e('fixture.frame(0)');
    frames.zeroBloom=await sample();
  }

  await browser.command('Emulation.setEmulatedMedia',{features:[]});
  async function settings(options) {
    await e(`effect.setSettings(${JSON.stringify({...comparisonSettings, paused: false, ...options})})`);
    await delay(100);
    await e('fixture.frame(0)');
  }
  await settings({});
  const motion=await e('fixture.measure(26)');
  if (full) frames.motion=await sample();
  await settings({bloomStrength:0});
  const zeroBloom=await e('fixture.measure(24)');
  if (full) frames.motionWithoutBloom=await sample();
  await settings({rotationSpeed:0,stationOrbitSpeed:0,parallaxStrength:0});
  await e("fixture.send('pointermove',300,208);fixture.send('pointerdown',306,212);fixture.frame()");
  const pointer=await e('fixture.measure(24,true)');
  if (full) {
    frames.pointer=await sample();
    await e('for(let i=0;i<31;i++)fixture.frame()');
    frames.fade=await sample();
    await settings({rotationSpeed:0,stationOrbitSpeed:0,parallaxStrength:0,stationScale:0});
    frames.hidden=await e('({display:document.querySelectorAll("#host canvas")[1].style.display,errors:[...errors]})');
    await settings({missileRate:2.5,parallaxStrength:0});
    await e('for(let i=0;i<150&&!fixture.hasActiveStrike();i++)fixture.frame()');
    assert.ok(await e('fixture.hasActiveStrike()'), 'A live orbit strike was rendered');
    await e('for(let i=0;i<24;i++)fixture.frame()');
    frames.strike=await sample();
  }
  return {gpu,motion,zeroBloom,pointer,frames};
}

try {
  browser = await launchFixture(address,{allowHardwareGraphics:true});
  await browser.command('Emulation.setDeviceMetricsOverride',{width:960,height:540,deviceScaleFactor:1.5,mobile:false});
  report.results.old=await probe('old',true);
  report.results.next=await probe('next',true);
  report.performance.push(await probe('next',false),await probe('old',false));
  const {old,next} = report.results;
  for (const name of ['still','zeroBloom','motion','motionWithoutBloom','pointer','fade','strike','hidden']) {
    report.comparisons.push({name, match:JSON.stringify(old.frames[name])===JSON.stringify(next.frames[name])});
  }
  report.comparisons.push({name:'brightness reset', match:JSON.stringify(next.frames.still)===JSON.stringify(next.frames.restored)});
  report.comparisons.push({name:'brightness lowers both rendered layers without changing alpha',match:next.frames.dim.every((frame,i)=>frame.rgb < next.frames.still[i].rgb && frame.alpha === next.frames.still[i].alpha)});
  assert.deepEqual(next.frames.hidden,{display:'none',errors:[]});
  assert.ok(next.zeroBloom.earthOffscreenDraws < old.zeroBloom.earthOffscreenDraws);
  assert.ok(next.motion.stationFinalPixels < old.motion.stationFinalPixels);
  assert.ok(next.pointer.earthTrailBytes > 0 && next.pointer.earthTrailBytes < old.pointer.earthTrailBytes);
  assert.ok(next.pointer.earthOffscreenDraws < old.pointer.earthOffscreenDraws);
  assert.ok(next.motion.earthUniformCalls < old.motion.earthUniformCalls);
  assert.ok(report.comparisons.every(entry=>entry.match),JSON.stringify(report.comparisons));
} catch(error) {
  report.failure=String(error);
  throw error;
} finally {
  writeFileSync(resolve(output,gpuTimers?'gpu-comparison.json':'comparison.json'),JSON.stringify(report,null,2)+'\n');
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
console.log(JSON.stringify(report.comparisons));
