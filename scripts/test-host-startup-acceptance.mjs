import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { launchFixture } from './browser-fixture.mjs';
import { verifiedPluginSources } from './plugin-package-files.mjs';

const dist = resolve('packages/explorer-ui/dist');
const id = 'codex-startup-transition';
const catalog = JSON.parse(readFileSync(resolve(dist, 'plugins/catalog.json')));
const startup = catalog.find(entry => entry.id === id);
assert.ok(startup);
const bundle = readFileSync(resolve(dist, 'host-background-acceptance.js'));
const source = verifiedPluginSources(resolve(dist, 'plugins'), startup).join('\n');

for (const mode of ['available', 'missing', 'broken']) {
  let complete;
  const result = new Promise(resolve => { complete = resolve; });
  const server = createServer(async (req, res) => {
    if (req.url === '/catalog') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ backgrounds: [], startupVersion: startup.version }));
    } else if (req.url === '/run.js') {
      res.setHeader('Content-Type', 'application/javascript');
      res.end(bundle);
    } else if (req.url === '/packages/' + id && mode !== 'missing') {
      res.end(mode === 'available' ? source : '/* corrupted registration */');
    } else if (req.url === '/result') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      complete(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      res.writeHead(204).end();
    } else if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html');
      res.end('<!doctype html><script src=run.js defer></script>');
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await launchFixture(`http://127.0.0.1:${server.address().port}/`);
  let timeout;
  try {
    const packet = await Promise.race([result, new Promise((_, reject) => {
      timeout = setTimeout(() => reject(Error('The published browser harness did not report.')), 20_000);
    })]);
    assert.equal(packet.startup?.status, { available: 'passed', missing: 'manual', broken: 'issue' }[mode],
      JSON.stringify(packet.startup ?? packet.error));
    assert.equal(packet.results.length, 0);
    assert.ok(packet.previews.length > 0, 'Other compatibility checks must still execute.');
    if (mode === 'available') {
      const loop = await browser.evaluate(`(async()=>{
        const player=window[Symbol.for('code-codex:plugin-modules:v1')].get('codex-startup-transition').exports;
        const events=window[Symbol.for('code-codex:runtime-events:v1')].events;
        const mount=()=>player.mountStartupTransition({target:document.body,videoSrc:'fixture',clipStart:1,clipEnd:3,minimumVisiblePercent:0,fadeDurationMs:250});
        const ctl=mount(),video=document.querySelector('.code-codex-startup-host').shadowRoot.querySelector('video');
        let reject,plays=0;
        Object.defineProperties(video,{readyState:{value:HTMLMediaElement.HAVE_CURRENT_DATA},currentTime:{value:3,writable:true},play:{value:()=>{plays++;return new Promise((_,r)=>reject=r);}}});
        video.dispatchEvent(new Event('ended'));
        const looped=video.currentTime===1&&plays===1;
        ctl.markRevealed();ctl.signalReady();
        video.currentTime=3;
        video.dispatchEvent(new Event('timeupdate'));
        video.dispatchEvent(new Event('ended'));
        const held=[ctl.phase,video.currentTime,plays];
        const start=events.length;
        ctl.dispose();
        reject(new DOMException('Disposed','AbortError'));
        await Promise.resolve();
        return {looped,held,failed:events.slice(start).some(e=>e.action==='video play'&&e.outcome==='failed')};
      })()`);
      assert.deepEqual(loop,{looped:true,held:['exiting',3,1],failed:false});
      console.log('PASS loading loop, exit frame and disposal');
    }
    console.log(JSON.stringify({ mode, ...packet.startup }));
  } finally {
    clearTimeout(timeout);
    await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}
