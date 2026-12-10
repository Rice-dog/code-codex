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
// Separate embedded entry: not evaluated by renderer startup, switching or Send.
await build({absWorkingDir:root,bundle:true,target:'es2022',platform:'browser',format:'iife',globalName:'codeCodexHostUpdateProbe',minify:true,define:{__CODE_CODEX_VERSION__:JSON.stringify(version)},entryPoints:['src/host-update-probes.ts'],outfile:'dist/host-update-probes.js'});

await build({absWorkingDir:root,bundle:true,target:'es2022',platform:'browser',format:'iife',minify:true,
  define:{__CODE_CODEX_VERSION__:JSON.stringify(version),__CODE_CODEX_PLUGIN_CATALOG__:catalog,__CODE_CODEX_PREVIEW_SAMPLE_VIDEO__:JSON.stringify(sampleVideo),
    __CODE_CODEX_STARTUP_COMPOSITION_MARK__:JSON.stringify(compositionMark)},
  entryPoints:['src/host-background-acceptance.ts'],outfile:'dist/host-background-acceptance.js'});
