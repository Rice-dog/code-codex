import { MAIN_PREVIEW_TAG, NOTEBOOK_PREVIEW_MIME, registerMainPreviewElement } from './main-preview';
import type { CodeCodexMainPreviewElement, MainPreviewFileView, MainPreviewMediaView } from './main-preview';
import { connectPluginPackages, ensurePluginPackage, PLUGIN_PACKAGES } from './plugin-runtime';
import JSZip from 'jszip';

declare const __CODE_CODEX_PREVIEW_SAMPLE_VIDEO__: string;

type PreviewCheck = { id: string; version: string; status: 'passed' | 'manual' | 'issue'; detail: string };
const marker = 'Compatibility preview sample';
const encoder = new TextEncoder();

function text(name: string, content: string): MainPreviewFileView {
  return { path: name, name, kind: 'text', text: content, sizeBytes: encoder.encode(content).length, truncated: false };
}

function media(name: string, kind: MainPreviewMediaView['kind'], mimeType: string, bytes: Uint8Array): MainPreviewFileView {
  return { path: name, name, kind, mimeType, bytes, sizeBytes: bytes.length };
}

function decode(value: string): Uint8Array {
  return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}

function wave(): Uint8Array {
  const bytes = new Uint8Array(1644);
  const data = new DataView(bytes.buffer);
  bytes.set(encoder.encode('RIFF'), 0);
  data.setUint32(4, bytes.length - 8, true);
  bytes.set(encoder.encode('WAVEfmt '), 8);
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, 8000, true);
  data.setUint32(28, 16000, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  bytes.set(encoder.encode('data'), 36);
  data.setUint32(40, 1600, true);
  return bytes;
}

async function office(): Promise<MainPreviewFileView> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${marker}</w:t></w:r></w:p></w:body></w:document>`);
  return media('sample.docx','office','application/vnd.openxmlformats-officedocument.wordprocessingml.document', await zip.generateAsync({type:'uint8array'}));
}

function model(): MainPreviewFileView {
  const triangle = new Uint8Array(new Float32Array([-.5,-.5,0,.5,-.5,0,0,.5,0]).buffer);
  const bytes = encoder.encode(JSON.stringify({
    asset:{version:'2.0'}, scene:0, scenes:[{nodes:[0]}], nodes:[{mesh:0}], meshes:[{primitives:[{attributes:{POSITION:0}}]}],
    buffers:[{uri:`data:application/octet-stream;base64,${btoa(String.fromCharCode(...triangle))}`, byteLength:triangle.length}],
    bufferViews:[{buffer:0, byteLength:triangle.length}],
    accessors:[{bufferView:0, componentType:5126, count:3, type:'VEC3', min:[-.5,-.5,0], max:[.5,.5,0]}],
  }));
  return {path:'sample.gltf', name:'sample.gltf', kind:'model', mimeType:'model/gltf+json', bytes, sizeBytes:bytes.length, resources:[], version:'a'.repeat(64)};
}

function pdf(): Uint8Array {
  const content = 'BT /F1 14 Tf 15 40 Td (Compatibility preview sample) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 80] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let document = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = document.length;
    document += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  const start = document.length;
  return encoder.encode(`${document}xref\n0 6\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
}

const samples: Record<string, { make: () => MainPreviewFileView | Promise<MainPreviewFileView>; ready: (root: ShadowRoot) => boolean }> = {
  'markdown-preview': { make: () => text('sample.md', `# ${marker}`), ready: root => root.querySelector('h1')?.textContent === marker },
  'csv-preview': { make: () => text('sample.csv', `Name,Value\n${marker},42`), ready: root => [...root.querySelectorAll('td')].some(cell => cell.textContent === marker) },
  'diagram-preview': { make: () => text('sample.plantuml', `@startuml\nstart\n:${marker};\nstop\n@enduml`), ready: root => !!root.querySelector('.diagram-canvas svg') },
  'image-preview': { make: () => media('sample.png', 'image', 'image/png', decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF9sAAAAASUVORK5CYII=')), ready: root => !!root.querySelector<HTMLImageElement>('img.media-preview-image')?.naturalWidth },
  'video-preview': { make: () => media('sample.webm', 'video', 'video/webm', decode(__CODE_CODEX_PREVIEW_SAMPLE_VIDEO__)), ready: root => !!root.querySelector<HTMLVideoElement>('video.media-preview-video')?.videoWidth },
  'audio-preview': { make: () => media('sample.wav', 'audio', 'audio/wav', wave()), ready: root => (root.querySelector<HTMLAudioElement>('audio.media-preview-audio')?.duration ?? 0) > 0 },
  'pdf-preview': { make: () => media('sample.pdf', 'pdf', 'application/pdf', pdf()), ready: root => !!root.querySelector<HTMLCanvasElement>('canvas.pdf-page-canvas')?.width },
  'office-preview': { make: office, ready: root => root.querySelector('.office-preview-stage section')?.textContent?.includes(marker) === true },
  'model-preview': { make: model, ready: root => !!root.querySelector('.model-preview[aria-busy=false] canvas') },
  'notebook-preview': { make: () => media('sample.ipynb', 'notebook', NOTEBOOK_PREVIEW_MIME, encoder.encode(JSON.stringify({nbformat:4, nbformat_minor:5, metadata:{}, cells:[{cell_type:'markdown', id:'sample', metadata:{}, source:[`# ${marker}`]}]}))), ready: root => root.querySelector('.notebook-preview')?.textContent?.includes(marker) === true },
};

export async function runFilePreviews(): Promise<PreviewCheck[]> {
  registerMainPreviewElement();
  const preview = document.createElement(MAIN_PREVIEW_TAG) as CodeCodexMainPreviewElement;
  preview.style.cssText = 'position:fixed;inset:0;display:block';
  document.body.append(preview);
  connectPluginPackages(async <T>(_method: string, params?: Record<string, unknown>) => {
    const response = await fetch('packages/' + encodeURIComponent(String(params?.id)));
    if (response.status === 404) throw new DOMException(await response.text(), 'NotFoundError');
    if (!response.ok) throw Error(await response.text());
    (0, eval)(await response.text());
    return undefined as T;
  });
  const results: PreviewCheck[] = [];
  try {
    for (const {id, version} of PLUGIN_PACKAGES.filter(item => item.category === 'file-preview')) {
      const sample = samples[id];
      if (!sample) {
        results.push({id, version, status:'manual', detail:'A representative sample for this format is not available.'});
        continue;
      }
      try {
        await ensurePluginPackage(id);
        const view = await sample.make();
        preview.setState({activePath:view.path, tabs:[view], enabledPreviewers:[`code-codex.${id}`]});
        const deadline = performance.now() + 4500;
        while (!sample.ready(preview.shadowRoot!)) {
          if (performance.now() >= deadline) throw Error('The expected output was not rendered.');
          await new Promise<number>(requestAnimationFrame);
        }
        results.push({id, version, status:'passed', detail:'The production viewer rendered the sample content.'});
      } catch (error) {
        results.push({id, version, status:error instanceof DOMException && error.name === 'NotFoundError' ? 'manual' : 'issue', detail:String(error)});
      } finally {
        preview.setState({activePath:null, tabs:[]});
      }
    }
  } finally {
    preview.remove();
    connectPluginPackages(undefined);
  }
  return results;
}
