import assert from 'node:assert/strict';
import {build} from '../packages/explorer-ui/node_modules/esbuild/lib/main.js';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const out=resolve('artifacts/account-candidate-cleanup');await mkdir(out,{recursive:true});
globalThis.window=new EventTarget();
const checks=[];
for(const active of [false,true]){
 globalThis.window=new EventTarget();
 const name=active?'active':'idle';globalThis.fixture={active,calls:[],disposed:0,mounted:0,lease:false};
 const file=resolve(out,name+'.mjs');
 await build({entryPoints:[resolve('packages/explorer-ui/src/app/composition.ts')],bundle:true,platform:'node',format:'esm',outfile:file,define:{__CODE_CODEX_VERSION__:'"0.5.80"'},plugins:[{name:'candidate-ports',setup(b){
  b.onResolve({filter:/^\.\.\/(bridge|inject|renderer-storage|features\/accounts\/legacy-handoff)$/},a=>a.importer.endsWith('/app/composition.ts')||a.importer.endsWith('\\app\\composition.ts')?{path:a.path,namespace:'candidate'}:undefined);
  b.onLoad({filter:/.*/,namespace:'candidate'},a=>({contents:a.path==='../bridge'?`export const getBootstrapConfig=()=>({token:'fixture-capability',binding:'__codeCodexLive_0_5_80_candidate'});export class ExplorerBridge extends EventTarget{connectServices(){}async request(method,p){fixture.calls.push([method,p.action]);if(method==='explorer.language.get')return{};if(p.action==='info'){fixture.lease=true;return {owner:{id:'A'}};}if(p.action==='release'){if(fixture.active)throw Error('ACCOUNT_TURN_ACTIVE');fixture.lease=false;return{released:true};}throw Error('Unexpected operation');}dispose(){fixture.disposed++;}}`:a.path.includes('legacy-handoff')?`export async function retireLegacyAccountAdapter(recovery){await recovery({action:'info'});window[Symbol.for('code-codex:application-startup:v1')].cancel();}`:a.path==='../inject'?`export const installInjector=()=>{fixture.mounted++;};`:`export const initializeRendererStorage=async()=>{};` }));
 }}]});
 delete window[Symbol.for('code-codex:application-startup:v1')];delete window[Symbol.for('code-codex:document-connection-owner:v2')];
 const {startApplication}=await import(pathToFileURL(file));startApplication();
 const released=()=>fixture.calls.filter(([,action])=>action==='release').length;
 for(let i=0;i<100&&!released();i++)await new Promise(r=>setTimeout(r,5));
 assert.equal(released(),1);assert.equal(fixture.lease,active);
 assert.equal(fixture.mounted,1);assert.equal(fixture.disposed,0);
 const owner=window[Symbol.for('code-codex:document-connection-owner:v2')];
 assert.equal(owner.nativeBinding,'__codeCodexLive_0_5_80_candidate');assert.equal(owner.pending,false);
 const retired=window[Symbol.for('code-codex:retired-document-bindings:v1')];
 assert.equal(retired.has(owner.nativeBinding),!active);
 checks.push(active?'Cancelled handoff preserves an active lease when release refuses and keeps the published UI connected':'Cancelled handoff releases its idle native lease once, retires account admission, and keeps the published UI connected');
}
await writeFile(resolve(out,'result.json'),JSON.stringify({passed:true,scope:'Production startup composition with controlled native transport; cancellation after exclusive account probe, local fixture UI lifecycle only, no real account/inference',checks},null,2));
console.log(JSON.stringify({passed:true,checks}));
