import {createServer} from 'node:http';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {launchFixture, delay} from './browser-fixture.mjs';
import {DEFAULTS, RANGES} from '../packages/explorer-ui/plugins/appearance/lunar-earthrise/original/components/ui/options.mjs';

const root = resolve(import.meta.dirname, '..');
const catalog = JSON.parse(readFileSync(resolve(root, 'packages/explorer-ui/dist/plugins/catalog.json'), 'utf8'));
const plugin = catalog.find(entry => entry.id === 'lunar-earthrise');
const output = resolve(root, 'artifacts', `lunar-earthrise-${plugin.version}`);
mkdirSync(output, {recursive: true});
const path = resolve(root, 'packages/explorer-ui/dist/plugins/appearance/lunar-earthrise', plugin.asset);
const source = readFileSync(path);
const server = createServer((req, res) => {
  if (req.url === '/plugin.js') {
    res.setHeader('Content-Type', 'text/javascript');
    res.end(source);
  } else {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<!doctype html><style>html,body{margin:0;background:#000}#host{position:absolute;width:640px;height:360px}canvas{display:block;width:100%;height:100%}</style><div id="host"><canvas></canvas></div><script src="/plugin.js"></script>');
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
const report = {checks: [], failures: [], webOptionCount: Object.keys(DEFAULTS).length, rangeCount: Object.keys(RANGES).length};
async function check(name, condition) {
  assert.ok(await condition, name);
  report.checks.push(name);
}

try {
  const record = process.argv.includes('--record');
  browser = await launchFixture('http://127.0.0.1:' + server.address().port + '/', {allowHardwareGraphics:record});
  const evaluate = expression => browser.evaluate(expression);
  const shot = (format='png') => browser.command('Page.captureScreenshot', {format, clip:{x:0,y:0,width:640,height:360,scale:1}}).then(result => result.data);
  await browser.command('Emulation.setDeviceMetricsOverride', {width:640,height:360,deviceScaleFactor:1,mobile:false});
  await browser.command('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await evaluate(`(() => {
    const entry = window[Symbol.for('code-codex:background-modules:v1')].get('lunar-earthrise');
    window.errors = [];
    window.params = {missileRate:0,stationScale:1.74,dpr:1,paused:true};
    window.renderer = new entry.exports.LunarEarthriseRenderer(document.querySelector('#host'), document.querySelector('canvas'),
      params, message => errors.push(message));
  })()`);
  await evaluate('renderer.ready.then(() => true)');
  await check('author scene and distinct station canvas produced their first frames',
    evaluate("renderer.diagnostics.stationRendered&&renderer.diagnostics.phase==='running'&&document.querySelectorAll('[data-lunar-earthrise-original] canvas').length===2&&errors.length===0"));
  const station = await shot();
  writeFileSync(resolve(output, 'original-station.png'), Buffer.from(station, 'base64'));
  await evaluate("renderer.setSettings({...params,stationScale:0})");
  const noStation = await shot();
  await check('scale zero hides the original station canvas and changes pixels', (await evaluate("document.querySelectorAll('[data-lunar-earthrise-original] canvas')[1].style.display==='none'")) && station !== noStation);
  await evaluate("renderer.setSettings({...params,stationTilt:29,stationPitch:25})");
  const tilted=await shot();
  writeFileSync(resolve(output,'original-station-tilted.png'),Buffer.from(tilted,'base64'));
  await check('original tilt and pitch produce a distinct composition', tilted !== station && tilted !== noStation);
  await evaluate('renderer.setSettings(params)');
  await browser.command('Emulation.setEmulatedMedia', {features: []});
  const opening = "document.querySelector('[data-lunar-earthrise-original] canvas[role=presentation]')";
  const stationCanvas = "document.querySelectorAll('[data-lunar-earthrise-original] canvas')[1]";
  await evaluate(`window.originalStation=${stationCanvas};renderer.replay()`);
  await evaluate(`new Promise(resolve => {
    const mount = document.querySelector('[data-lunar-earthrise-original]');
    if (${opening}) return resolve(true);
    const observer = new MutationObserver(() => {
      if (!(${opening})) return;
      observer.disconnect();
      clearTimeout(timeout);
      resolve(true);
    });
    const timeout = setTimeout(() => { observer.disconnect(); resolve(false); }, 4000);
    observer.observe(mount, {subtree:true,childList:true});
  })`).then(mounted => assert.ok(mounted, 'opening mounted'));
  await evaluate(`${opening}.style.visibility='hidden'`);
  const behindOpening = await shot();
  await evaluate(`${stationCanvas}.style.visibility='hidden'`);
  const withoutPalace = await shot();
  await check('a fully drawn station exists underneath the live opening',
    behindOpening !== withoutPalace && await evaluate(`!!(${opening})&&originalStation===${stationCanvas}`));
  await evaluate(`${stationCanvas}.style.visibility='';${opening}.click()`);
  await check('revealing the scene keeps the already-rendered station frame', evaluate(`new Promise(resolve => requestAnimationFrame(() => {
    resolve(!(${opening}) && originalStation === ${stationCanvas} && renderer.diagnostics.stationRendered);
  }))`));
  assert.equal(await shot(), behindOpening, 'end of the opening does not insert a station fade-in');

  const firstPresentation = await evaluate(`new Promise((resolve, reject) => {
    renderer.dispose();
    const host = document.querySelector('#host');
    host.dataset.codeCodexParticleLayer = 'v1';
    host.style.opacity = '0';
    const placeholder = host.appendChild(document.createElement('canvas'));
    const hold = {active:true, layers:new Set(), next:-1, pending:new Map(), painted:new WeakSet(), openings:new WeakMap()};
    window[Symbol.for('code-codex:background-startup-hold:v1')] = hold;
    const entry = window[Symbol.for('code-codex:background-modules:v1')].get('lunar-earthrise');
    let releaseTheme;
    const theme = new Promise(resolve => { releaseTheme=resolve; });
    window.renderer = new entry.exports.LunarEarthriseRenderer(host, placeholder, params, reject);
    renderer.waitForPresentation?.(theme);
    const checkHeld = new MutationObserver(() => {
      if (host.querySelector('canvas[role=presentation]')) reject(Error('Opened before theme and startup hold were released'));
    });
    checkHeld.observe(host, {childList:true,subtree:true});
    renderer.ready.then(() => {
      const cover = host.querySelector('canvas[role=presentation]');
      const pixel = cover && [...cover.getContext('2d').getImageData(2,2,1,1).data];
      host.style.opacity = '1';
      resolve({pixel, station:renderer.diagnostics.stationRendered});
    }, reject);
    const release = () => {
      if (!renderer.diagnostics.stationRendered) return requestAnimationFrame(release);
      releaseTheme();
      requestAnimationFrame(() => {
        checkHeld.disconnect();
        hold.active=false;
        window.dispatchEvent(new Event('code-codex:background-hold-changed'));
      });
    };
    requestAnimationFrame(release);
  })`);
  await check('first visible frame contains the opaque opening with its station already prepared',
    firstPresentation.station && firstPresentation.pixel?.join(',') === '3,5,9,255');
  report.firstPresentation = firstPresentation;
  await evaluate(`${opening}?.click()`);

  if (record) {
    const clipLength = 10500;
    await browser.command('Emulation.setDeviceMetricsOverride', {width:480,height:270,deviceScaleFactor:1,mobile:false});
    await evaluate("document.querySelector('#host').style.cssText='width:480px;height:270px'");
    const frames=[];
    const start=performance.now();
    await evaluate('renderer.setSettings({stationScale:1.74,sceneBrightness:1,dpr:1.2,paused:false});renderer.replay()');
    while (performance.now()-start < clipLength) {
      const at=performance.now()-start;
      const {data:image}=await browser.command('Page.captureScreenshot',{format:'jpeg',quality:82,clip:{x:0,y:0,width:480,height:270,scale:1}});
      frames.push({at,image});
    }
    report.framesBeforeSixSeconds=frames.filter(frame=>frame.at<6000).length;
    report.framesAfterOpening=frames.filter(frame=>frame.at>=6500).length;
    assert.ok(report.framesBeforeSixSeconds >= 14, 'opening preview frame coverage');
    assert.ok(report.framesAfterOpening >= 4 && !(await evaluate(`!!(${opening})`)), 'scene preview frame coverage');
    writeFileSync(resolve(output, 'hover-opening.jpg'), Buffer.from(frames.find(frame=>frame.at>=2000).image, 'base64'));
    writeFileSync(resolve(output, 'hover-scene.jpg'), Buffer.from(frames.at(-1).image, 'base64'));
    const result=await evaluate(`(async (frames, duration) => {
      const canvas = document.createElement('canvas');
      canvas.width=480; canvas.height=270;
      const draw = canvas.getContext('2d');
      const images = await Promise.all(frames.map(async frame => {
        const image = new Image();
        image.src = 'data:image/jpeg;base64,' + frame.image;
        await image.decode();
        return image;
      }));
      renderer.dispose();
      document.body.append(canvas);
      draw.drawImage(images[0],0,0,480,270);
      const stream=canvas.captureStream(24);
      const recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8',videoBitsPerSecond:180000});
      const chunks=[];
      const stopped=new Promise((resolve,reject)=>{
        recorder.ondataavailable=event=>chunks.push(event.data);
        recorder.onerror=event=>reject(event.error);
        recorder.onstop=async ()=>{
          const reader=new FileReader();
          reader.onload=()=>resolve(reader.result.split(',')[1]);
          reader.onerror=()=>reject(reader.error);
          reader.readAsDataURL(new Blob(chunks,{type:'video/webm'}));
        };
      });
      recorder.start();
      const start=performance.now();
      for (let i=0; i<images.length; i++) {
        const target=frames[i].at-(performance.now()-start);
        if (target > 0) await new Promise(resolve=>setTimeout(resolve,target));
        draw.drawImage(images[i],0,0,480,270);
      }
      await new Promise(resolve=>setTimeout(resolve,Math.max(35,duration-(performance.now()-start))));
      recorder.stop();
      const data=await stopped;
      stream.getTracks().forEach(track=>track.stop());
      canvas.remove();
      return data;
    })(${JSON.stringify(frames)}, ${clipLength})`);
    const clip=Buffer.from(result,'base64');
    assert.ok(clip.length>4500&&clip.length<240*1024,'preview WebM size');
    writeFileSync(resolve(root,'resources/market-previews/lunar-earthrise.webm'),clip);
    report.clipBytes=clip.length;
  } else {
    const drawSizes = `[...document.querySelectorAll('[data-lunar-earthrise-original] canvas')].map(canvas=>[canvas.width,canvas.height])`;
    const nextPaint = 'new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))';
    await browser.command('Emulation.setDeviceMetricsOverride', {width:640,height:360,deviceScaleFactor:1.5,mobile:false});
    await evaluate('renderer.setSettings({...params,dpr:undefined})');
    await evaluate(nextPaint);
    assert.deepEqual(await evaluate(drawSizes), [[800,450],[800,450]]);
    await evaluate('renderer.setSettings({...params,dpr:0.5})');
    await evaluate(nextPaint);
    assert.deepEqual(await evaluate(drawSizes), [[320,180],[320,180]]);
    await evaluate(`window.retiredContexts=[...document.querySelectorAll('[data-lunar-earthrise-original] canvas')].map(canvas=>canvas.getContext('webgl2'))`);
    await evaluate('renderer.dispose()');
    await evaluate(nextPaint);
    await check('Retired lunar contexts report lost and release both drawing buffers',
      evaluate('retiredContexts.length===2 && retiredContexts.every(gl=>gl?.isContextLost() && gl.drawingBufferWidth===0 && gl.drawingBufferHeight===0)'));
    report.checks.push('Desktop default 1.25 and minimum 0.50 produce the correct actual sizes for both canvases');
  }
  await evaluate("renderer.dispose()");
  await delay(150);
  await check('disposing unmounts the original canvases and reports no errors', evaluate("!document.querySelector('[data-lunar-earthrise-original]')&&errors.length===0"));
} catch(error) {
  report.failures.push(String(error));
  if(browser) report.diagnostic=await browser.evaluate("({phase:renderer?.diagnostics,errors:window.errors})").catch(()=>null);
  throw error;
} finally {
  writeFileSync(resolve(output,'result.json'),JSON.stringify(report,null,2));
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
  console.log(JSON.stringify(report));
}
