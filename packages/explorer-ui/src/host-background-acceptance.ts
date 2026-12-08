import { runFilePreviews } from './host-file-preview-acceptance';
import { runStartupAcceptance } from './host-startup-acceptance';

type Package = { id: string; version: string };
type Result = Package & { status: 'passed' | 'manual' | 'issue'; detail: string };
type Preview = { ready?: Promise<void>; openingComplete?: Promise<void>; dispose(): void };
type Render = (target: HTMLElement, onError: (message?: string) => void) => Preview;

function untilAborted<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) { abort(); return; }
    signal.addEventListener('abort', abort, { once: true });
    void operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

function saveMedia<T extends { id: string }>(database: string, store: string, record: T): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(store, { keyPath: 'id' });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction(store, 'readwrite');
      transaction.objectStore(store).put(record);
      transaction.oncomplete = () => { db.close(); resolve(); };
      transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  });
}

async function seedMedia(): Promise<void> {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#04a8ce';
  ctx.fillRect(0, 0, 128, 96);
  ctx.fillStyle = '#fca00f';
  ctx.fillRect(15, 20, 65, 40);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value =>
    value ? resolve(value) : reject(Error('The sample image could not be encoded.'))));
  const id = 'compatibility-sample';
  await saveMedia('code-codex-custom-background', 'media', { id, name: 'sample.png', kind: 'image', blob, parameters: {} });
  const image = { id, name: 'sample.png', type: 'image/png', size: blob.size, createdAt: 1, blob, thumbnail: blob, positionX: 50, positionY: 50, zoom: 1 };
  await saveMedia('code-codex-particle-image-background', 'images', image);
  localStorage.setItem('code-codex:custom-background:v1', JSON.stringify({ selected: id }));
  localStorage.setItem('code-codex:particle-image-background:v1', JSON.stringify({
    particleCount: 10000, selectedImageIds: [id], activeImageId: id, showSourceImage: true, autoSwitch: false,
  }));
  // Exercise the full opening and first frame with the supported minimum
  // resolution and opening duration in the disposable software renderer.
  localStorage.setItem('code-codex:lunar-earthrise-background:v2', JSON.stringify({ dpr: 0.5, introDuration: 1.2 }));
}

async function run(packages: Package[]): Promise<Result[]> {
  await seedMedia();
  const results: Result[] = [];
  const stage = document.createElement('div');
  stage.style.cssText = 'position:fixed;inset:0 auto auto 0;width:480px;height:270px;overflow:hidden;contain:strict';
  for (const { id, version } of packages) {
    let rendererModule: { version: string; startup: Render };
    try {
      const response = await fetch('packages/' + encodeURIComponent(id));
      if (!response.ok) {
        results.push({ id, version, status: response.status === 404 ? 'manual' : 'issue', detail: await response.text() });
        continue;
      }
      (0, eval)(await response.text());
      rendererModule = Reflect.get(window, Symbol.for('code-codex:background-modules:v1'))?.get(id);
      if (rendererModule?.version !== version || typeof rendererModule.startup !== 'function') {
        throw Error('The verified package did not register its preview renderer.');
      }
    } catch (error) {
      results.push({ id, version, status: 'issue', detail: String(error) });
      continue;
    }
    const sample = document.createElement('div');
    sample.style.cssText = 'position:absolute;inset:0;overflow:hidden';
    stage.replaceChildren(sample);
    document.body.append(stage);
    let renderer: Preview | undefined;
    let result: Result;
    let releaseFailure: string | undefined;
    const limit = AbortSignal.timeout(45_000);
    try {
      let fail!: (reason: Error) => void;
      const failed = new Promise<never>((_, reject) => { fail = reject; });
      // A constructor can call its error callback synchronously.
      void failed.catch(() => {});
      renderer = rendererModule.startup(sample, detail => { if (detail) fail(new Error(detail)); });
      const ready = renderer.ready;
      if (ready) {
        await untilAborted(Promise.race([ready, failed]), limit);
        if (renderer.openingComplete) await untilAborted(Promise.race([renderer.openingComplete, failed]), limit);
      } else {
        await untilAborted(Promise.race([new Promise<void>(resolve => requestAnimationFrame(() => resolve())), failed]), limit);
      }
      const usable = Array.from(sample.querySelectorAll('canvas, video, img, svg, [data-glow-horizon-arc]')).some(content => {
        const frame = content.getBoundingClientRect();
        return frame.width > 0 && frame.height > 0
          && (!(content instanceof HTMLCanvasElement) || content.width > 0 && content.height > 0)
          && (!(content instanceof HTMLVideoElement) || content.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA)
          && (!(content instanceof HTMLImageElement) || content.naturalWidth > 0);
      });
      result = {
        id, version, status: usable && ready ? 'passed' : 'manual',
        detail: usable && ready ? 'Production background preview reported its first frame and a mounted rendering surface.'
          : 'The preview did not expose both a ready receipt and a measurable rendering surface.',
      };
    } catch (error) {
      const detail = String(error);
      result = { id, version, status: 'issue', detail };
    } finally {
      try { renderer?.dispose(); }
      catch (error) { releaseFailure = `Renderer disposal failed. ${String(error)}`; }
      finally { stage.remove(); stage.replaceChildren(); }
    }
    results.push(releaseFailure ? { ...result, status: 'issue', detail: `${result.detail} ${releaseFailure}` } : result);
  }
  return results;
}

void (async () => {
  try {
    const catalog = await (await fetch('catalog')).json() as { backgrounds: Package[]; startupVersion: string | null };
    const startup = await runStartupAcceptance(catalog.startupVersion);
    const results = await run(catalog.backgrounds);
    const previews = await runFilePreviews();
    await fetch('result', { method: 'POST', body: JSON.stringify({results, previews, startup}) });
  } catch (error) {
    await fetch('result', { method: 'POST', body: JSON.stringify({error: String(error)}) });
  }
})();
