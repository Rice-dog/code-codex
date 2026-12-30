import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
const root=resolve(import.meta.dirname,'../packages/explorer-ui');
const {build}=createRequire(resolve(root,'package.json'))('esbuild');
const {version}=JSON.parse(readFileSync(resolve(root,'package.json'),'utf8'));
const catalog=readFileSync(resolve(root,'dist/plugins/catalog.json'),'utf8');
const sampleVideo=readFileSync(resolve(root,'../../resources/market-previews/glow-horizon.webm')).toString('base64');
const nativeStartup=readFileSync(resolve(root,'../../crates/launcher/src/early_startup.rs'),'utf8');
const compositionMark=nativeStartup.match(/const MARK_COMPOSITION: &str = r#"([\s\S]*?)"#;/)?.[1];
if(!compositionMark) throw new Error('Missing the native startup composition probe.');
// Ship only results of source-only checks. They never replace host or hardware acceptance.
const read=path=>readFileSync(resolve(root,path),'utf8');
const accounts=file=>read('../../crates/launcher/src/accounts/'+file);
const backend=accounts('startup_backend.rs'), relay=accounts('relay.rs'), startup=accounts('startup.rs');
const helper=read('../../crates/launcher/src/process_guard.rs').split('const PACKAGE_ACTIVATION_SCRIPT:')[1]?.split('"#;')[0]??'';
const shader=read('plugins/appearance/lunar-earthrise/original/shaders/scene.frag');
const spectral=read('src/effects/spectral-drape/renderer.js');
const health=read('src/runtime-health.ts');
const contains=(source,...terms)=>terms.every(term=>source.includes(term));
const recovery=read('../../crates/launcher/src/startup_conflict.ps1').split('function Invoke-RestartRecovery(')[1]??'';
const launch=read('../../crates/launcher/src/app/runtime.rs');
const sourceChecks={
 'restart-handoff':contains(recovery,'Wait-RestartProcessExit $candidate','old-exited','$candidate.Process.Dispose()') &&
   !recovery.split('Wait-RestartProcessExit $candidate').at(-1).includes('Get-RestartCandidate') &&
   /resolve_after_update[\s\S]+process_preflight::after_restart[\s\S]+if remaining\s*\{\s*return Err\(AppError::AlreadyRunning\)/.test(launch),
 'lunar-sampling':contains(shader,'baseMacro + 0.075 > mEdge0 || 1.006 * spkMod > spkLo','lunarSample.a > 0.98','mix(col, lunarSample.rgb, lunarSample.a)')&&shader.split('texture(uLunarTex,').length===2,
 'spectral-ndc':contains(spectral,'clip.xy / clip.w','e.clientX - rect.left','e.clientY - rect.top','2 * pointer.x - 1','2 * pointer.y - 1'),
 'health-events':contains(health,'observeNativeStructure(schedule)','visibilitychange','resize','longtask','network hint')&&!health.includes('setInterval('),
 'activation-helper':contains(helper,'[Reflection.Assembly]::Load','CLE_PACKAGE_HELPER','BeginRead')&&!helper.includes('Add-Type')&&read('../../crates/launcher/build.rs').includes('package-activation.dll'),
 'executor-stdio':contains(backend,'.stderr(Stdio::inherit())','.stdin(Stdio::inherit())','.stdout(Stdio::inherit())','child.wait().await','exit.code()'),
 'mcp-cwd':contains(backend,'browser_mcp_launch_args(&p).await','node-repl-path','--plugin-mcp-launch-cwd','--mcp-launch-cwd','.arg("--help")','unsupported-cli'),
 'shared-routes':contains(relay,'self.shared.lock().await','shared.client.clone(), shared.authority.clone(), super::nonce()','shared.routes.lock()','Arc::downgrade(&route)'),
 'route-close':contains(relay,'remove(&self.key)','route.cancel.cancelled()','get(key).and_then(Weak::upgrade)','reject(&mut io, 403','hub.probed.load('),
 'descriptor-reuse':contains(startup,'Ok(Some((v,client)))','ready_descriptor(endpoint).await','control(&client,&v','bind(&client,&v','ACCOUNT_TURN_ACTIVE'),
 'window-alpha':contains(read('src/transparent-background-runtime.ts'),'applyPresentation','clearPresentation','removeAttribute(ATTRIBUTE)','removeProperty(COLOR)'),
};
// Separate embedded entry: not evaluated by renderer startup, switching or Send.
await build({absWorkingDir:root,bundle:true,target:'es2022',platform:'browser',format:'iife',globalName:'codeCodexHostUpdateProbe',minify:true,define:{__CODE_CODEX_VERSION__:JSON.stringify(version),__UPDATE_SOURCE_CHECKS__:JSON.stringify(sourceChecks)},entryPoints:['src/host-update-probes.ts'],outfile:'dist/host-update-probes.js'});

await build({absWorkingDir:root,bundle:true,target:'es2022',platform:'browser',format:'iife',minify:true,
  define:{__CODE_CODEX_VERSION__:JSON.stringify(version),__CODE_CODEX_PLUGIN_CATALOG__:catalog,__CODE_CODEX_PREVIEW_SAMPLE_VIDEO__:JSON.stringify(sampleVideo),
    __CODE_CODEX_STARTUP_COMPOSITION_MARK__:JSON.stringify(compositionMark)},
  entryPoints:['src/host-background-acceptance.ts'],outfile:'dist/host-background-acceptance.js'});
