import {runAccountAcceptance} from './host-account-acceptance';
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
  // Keep the full scene and intro on the software renderer, at the supported low graphics budget.
  localStorage.setItem('code-codex:shallow-ocean-background:v1', JSON.stringify({ performanceMode: 1 }));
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
    if (id==='shallow-ocean') sample.style.cssText += 'width:240px;height:135px';
    stage.replaceChildren(sample);
    document.body.append(stage);
    let renderer: Preview | undefined;
    let result: Result;
    let releaseFailure: string | undefined;
    const started = performance.now();
    let phase = 'first frame';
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
        phase = 'opening';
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
        detail: usable && ready ? 'Production background preview reported its first frame and a mounted rendering surface in '+Math.round(performance.now()-started)+' ms.'+(id==='shallow-ocean'?' Low graphics budget, 240x135.':'')
          : 'The preview did not expose both a ready receipt and a measurable rendering surface.',
      };
    } catch (error) {
      const detail = phase+' after '+Math.round(performance.now()-started)+' ms: '+String(error);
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

// Only this isolated package receives a deterministic animation clock. No global timers change.
async function companionActions() {
  const stage=document.createElement('div');
  const results:Record<string,{status:string;detail:string}>={};
  try {
    if(document.hidden||matchMedia('(prefers-reduced-motion: reduce)').matches)return results;
    const response=await fetch('packages/white-cat-companion');
    if(response.status===404)return results;
    if(!response.ok)throw Error('Companion package integrity check failed.');
    const timers=new Map<number,{step:()=>void;ms:number}>();
    let sequence=0;
    const schedule=(step:()=>void,ms:number)=>{timers.set(++sequence,{step,ms});return sequence;};
    new Function('setTimeout','clearTimeout',await response.text())(schedule,(n:number)=>timers.delete(n));
    const module=Reflect.get(window,Symbol.for('code-codex:plugin-modules:v1')).get('white-cat-companion');
    document.body.append(stage);
    for(const [character,click] of Object.entries({cat:290,claude:700,deepseek:800,chatgpt:650,naiwa:900})){
      const actor=module.exports.mount(stage,{character});
      try {
        const host=stage.querySelector<HTMLElement>('[data-pixel-companion]')!;
        const state=()=>host.dataset.state,rest=host.dataset.frame;
        actor.setWorking(true);
        for(const [action,duration] of Object.entries({click,complete:2500,held:0,awake:0})){
          try {
            if(action==='click')host.shadowRoot!.querySelector('button')!.click();else actor.play(action);
            if(state()!==(action==='click'?'shake':action))throw Error('Action did not start.');
            if(action==='held'){
              if(host.dataset.frame===rest)throw Error('Lifted pose missing.');
              actor.play('rest');
            }else{
              let elapsed=0,changed=false;
              while(state()!=='rest'){
                const tick=timers.get(sequence);
                if(!tick||!(tick.ms>0)||elapsed>2500)throw Error('Invalid frame sequence.');
                changed ||= host.dataset.frame!==rest;
                elapsed+=tick.ms;timers.delete(sequence);tick.step();
              }
              if(!changed||duration&&elapsed!==duration)throw Error('Pose or duration mismatch.');
              if(action==='awake')actor.play('sleep');
            }
            if(state()!=='rest')throw Error('Did not return to awake rest.');
            results[action]??={status:'passed',detail:`All five installed sprites: ${action} pose and return to rest on an isolated clock. No live gesture or task.`};
          }catch(error){results[action]={status:'issue',detail:`${character} ${action}: ${String(error)}`};}
        }
      }finally{actor.dispose();}
    }
  }catch(error){for(const name of ['click','complete','held','awake'])results[name]={status:'issue',detail:String(error)};}
  finally{stage.remove();}
  return results;
}

void (async () => {
  try {
    const catalog = await (await fetch('catalog')).json() as { backgrounds: Package[]; startupVersion: string | null };
    const startup = await runStartupAcceptance(catalog.startupVersion);
    const results = await run(catalog.backgrounds);
    const previews = await runFilePreviews();
    const accounts = await runAccountAcceptance();
    const companions = await companionActions();
    await fetch('result', { method: 'POST', body: JSON.stringify({results, previews, startup, accounts, companions}) });
  } catch (error) {
    await fetch('result', { method: 'POST', body: JSON.stringify({error: String(error)}) });
  }
})();
