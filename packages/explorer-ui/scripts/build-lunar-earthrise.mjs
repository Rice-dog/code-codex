import {build} from 'esbuild';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {sourcePackage} from './plugin-source-definition.mjs';

export async function buildLunarEarthrise(root, options, outputRoot) {
  const id = 'lunar-earthrise';
  const definition = sourcePackage(id);
  const asset = `CodeCodex-background-${id}-${definition.version}.js`;
  const dir = resolve(outputRoot, 'appearance', id);
  await mkdir(dir, {recursive: true});
  const rawShaders = {
    name: 'lunar-earthrise-original-shaders',
    setup(builder) {
      builder.onResolve({filter: /\.frag\?raw$/}, args =>
        ({path: resolve(args.resolveDir, args.path.slice(0, -4))}));
    },
  };
  const result = await build({
    ...options, format: 'iife', jsx: 'automatic', minify: true, sourcemap: false, metafile: true,
    plugins: [...(options.plugins ?? []), rawShaders],
    define: {...options.define, 'process.env.NODE_ENV': '"production"'},
    stdin: {resolveDir: resolve(root, 'src'), sourcefile: 'lunar-earthrise-package.ts', loader: 'ts', contents: `
      import {LunarEarthriseRenderer, mountLunarEarthriseStartup} from '../plugins/appearance/lunar-earthrise/renderer';
      const key = Symbol.for('code-codex:background-modules:v1');
      (window[key] ??= new Map()).set('lunar-earthrise', {
        id: 'lunar-earthrise', api: 1, version: ${JSON.stringify(definition.version)},
        exports: {LunarEarthriseRenderer}, startup: mountLunarEarthriseStartup,
      });
    `},
    outfile: resolve(dir, asset),
  });
  const file = await readFile(resolve(dir, asset));
  if (file.length > 4 * 1024 * 1024) throw new Error('Lunar Earthrise exceeds the verified plugin script limit.');
  const descriptor = {...definition, asset, relativePath: asset, size: file.length,
    sha256: createHash('sha256').update(file).digest('hex'), resources: [], source: 'https://github.com/Rice-dog/code-codex'};
  await writeFile(resolve(dir, `${id}.metafile.json`), JSON.stringify(result.metafile));
  await writeFile(resolve(dir, 'manifest.json'), JSON.stringify(descriptor, null, 2) + '\n');
  await writeFile(resolve(dir, 'README.md'), '# Lunar Earthrise Background\n\nUses the author’s original procedural Earth, lunar shaders and Crystal Palace Three.js model. The desktop adapter mounts the original two-canvas scene and connects the original parameter ranges to the shared Code-Codex settings.\n');
  await writeFile(resolve(dir, 'THIRD_PARTY_NOTICES_EN.md'), await readFile(resolve(root, '../../THIRD_PARTY_NOTICES_EN.md')));
  return descriptor;
}
