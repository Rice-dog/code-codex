import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createServer} from 'node:http';
import {build} from '../packages/explorer-ui/node_modules/esbuild/lib/main.js';
import {launchFixture} from './browser-fixture.mjs';
const root=resolve(import.meta.dirname,'..'),out=resolve(root,'artifacts/host-account-acceptance');await mkdir(out,{recursive:true});
await build({stdin:{contents:`import {runAccountAcceptance} from './host-account-acceptance'; window.accept=runAccountAcceptance;`,loader:'ts',resolveDir:resolve(root,'packages/explorer-ui/src')},bundle:true,format:'iife',outfile:resolve(out,'fixture.js')});
const html='<!doctype html><meta charset="utf-8"><script src="/fixture.js"></script>';
const server=createServer(async(req,res)=>{res.setHeader('Content-Type',req.url==='/fixture.js'?'application/javascript':'text/html');res.end(req.url==='/fixture.js'?await readFile(resolve(out,'fixture.js')):html);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await launchFixture(`http://127.0.0.1:${server.address().port}`);
try{
 const result=await browser.command('Runtime.evaluate',{expression:`(async()=>{const rows=await accept();return {rows,left:document.body.children.length};})()`,returnByValue:true,awaitPromise:true});
 assert(!result.exceptionDetails,JSON.stringify(result.exceptionDetails));const {rows,left}=result.result.value;console.log(rows);assert.equal(left,0);
 assert(Object.values(rows).every(r=>r.status==='passed'));
}finally{await browser.close();server.close();}
