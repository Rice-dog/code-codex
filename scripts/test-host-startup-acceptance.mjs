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
    console.log(JSON.stringify({ mode, ...packet.startup }));
  } finally {
    clearTimeout(timeout);
    await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}
