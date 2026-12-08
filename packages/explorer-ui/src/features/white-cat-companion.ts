import {
  discoverSharedDispatcher, loadHostNamespace, qualifyHostModules, rpcManagerService, validHostModulePath,
} from '../../../../resources/account-host-capabilities.js';
import { resolveActiveThread } from '../active-thread';
import { activePageElements, MAIN_SURFACE_SELECTOR } from '../adapters/codex-26.715';
import { pluginDisplayName } from '../core/localization/plugin-names';
import { parameterLanguage, t, translate } from '../i18n';
import { ensurePluginPackage } from '../plugin-load-diagnostics';
import { isPluginPackageLoaded, pluginExport } from '../plugin-runtime';
import { runtimeEvent } from '../runtime-events';
import { runtimeErrorDetails } from '../runtime-operations';

export const WHITE_CAT_ID = 'white-cat-companion';
const enabledKey = 'code-codex:white-cat-companion-enabled:v1';
const composerSelector = '[data-codex-composer-root]';
const surfaceSelector = '[data-composer-surface-variant], [data-composer-radius-variant]';
const completionMethod = 'turn/completed';
type Native = Record<string, any>;
type Cat = { dispose(): void; activity(): void; play(state: 'complete'): void };
type Mount = (anchor: HTMLElement, options: { label: string; area: HTMLElement | null }) => Cat;
const host = window as unknown as Record<symbol, Native | undefined>;
const release = (lease?: Native) => lease?.[Symbol.dispose as unknown as string]?.();

function unclippedAnchor(editor: HTMLElement): HTMLElement | undefined {
  const root = editor.closest<HTMLElement>(composerSelector)!;
  const surface = editor.closest<HTMLElement>(surfaceSelector) ?? root;
  const edge = surface.getBoundingClientRect();
  if (!edge.width || !edge.height) return;
  for (let candidate: HTMLElement | null = surface; candidate && root.contains(candidate); candidate = candidate.parentElement) {
    const style = getComputedStyle(candidate);
    if (style.position === 'static' || style.overflow !== 'visible') continue;
    const box = candidate.getBoundingClientRect();
    if (box.top === edge.top && box.right === edge.right) return candidate;
  }
}

function composerSurface(): HTMLElement | undefined {
  const surfaces = new Set(activePageElements<HTMLElement>(document, `${composerSelector} [contenteditable="true"][role="textbox"]`)
    .map(unclippedAnchor).filter((surface): surface is HTMLElement => !!surface));
  return surfaces.size === 1 ? surfaces.values().next().value : undefined;
}

/** The consumer owns only a notification lease. It never joins task admission. */
async function observeCompletion(signal: AbortSignal, update: (params: Native) => void): Promise<void> {
  const profile = host[Symbol.for('code-codex:account-host-profile:v1')];
  const hints = host[Symbol.for('code-codex:appearance-module-hints:v1')];
  const address = validHostModulePath(profile?.shared) ? profile!.shared
    : hints?.schema === 1 && hints.runtimes?.length
      ? (await qualifyHostModules({ initial: [], shared: [], runtimes: hints.runtimes })).shared : undefined;
  const namespace = address ? await loadHostNamespace(address) : undefined;
  if (signal.aborted) return;
  const service = namespace && rpcManagerService(namespace);
  if (!service) {
    const dispatcher = await discoverSharedDispatcher();
    if (signal.aborted) return;
    const stop = dispatcher.subscribe('mcp-notification', (event: Native) => {
      if (event.hostId === 'local' && event.message?.method === completionMethod) update(event.message.params);
    });
    signal.addEventListener('abort', stop, { once: true });
    return;
  }
  const registry = service.dup();
  let client: Native | undefined;
  let notifications: Native | undefined;
  let registryLease: Native | undefined;
  let generation = 0;
  const retire = () => {
    generation++;
    release(notifications);
    release(client);
    notifications = client = undefined;
  };
  const stop = () => { retire(); release(registryLease); release(registry); };
  const report = (error: unknown) => {
    if (!signal.aborted) runtimeEvent('white-cat', 'native-completion', 'unavailable', runtimeErrorDetails(error));
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    const lease = await registry.subscribe('local', (next: Native) => {
      if (signal.aborted) return;
      retire();
      if (next.status !== 'ready') return;
      const current = generation;
      client = next.manager.dup();
      void Promise.resolve(client!.subscribe({
        type: 'notification',
        key: { hostId: 'local' },
        methods: [completionMethod],
        listener: (message: Native) => {
          if (current === generation && message.method === completionMethod) update(message.params);
        },
      })).then(lease => {
        if (current === generation) {
          notifications = lease;
          runtimeEvent('white-cat', 'native-completion', 'ready');
        } else release(lease);
      }).catch(report);
    });
    if (signal.aborted) release(lease);
    else registryLease = lease;
  } catch (error) {
    signal.removeEventListener('abort', stop);
    if (!signal.aborted) stop();
    throw error;
  }
}

export function whiteCatCardMarkup(): string {
  return `<article class="preview-extension" data-tool-plugin="code-codex.${WHITE_CAT_ID}">
    <span class="preview-extension-icon" aria-hidden="true"><svg viewBox="0 0 16 16" focusable="false"><path d="M2.5 7V3l3 2h5l3-2v4a5.5 5.5 0 0 1-11 0Z" fill="none" stroke="currentColor"/><path d="M5 8h1m4 0h1" stroke="currentColor"/></svg></span>
    <div class="preview-extension-copy"><div class="preview-extension-title-row"><h4>White Cat Companion</h4><span class="preview-extension-status" id="cle-white-cat-state">Disabled</span></div></div>
    <button class="preview-extension-action" type="button" aria-describedby="cle-white-cat-state" aria-pressed="false">Enable</button>
  </article>`;
}

export class WhiteCatCompanion {
  #lifetime: AbortController | undefined;
  #surface: HTMLElement | undefined;
  #cat: Cat | undefined;
  #market: HTMLElement;

  constructor(root: ShadowRoot) {
    this.#market = root.querySelector(`[data-tool-plugin="code-codex.${WHITE_CAT_ID}"]`)!;
    this.#market.querySelector('button')!.addEventListener('click', () => {
      if (!isPluginPackageLoaded(WHITE_CAT_ID)) return;
      if (this.enabled) {
        localStorage.removeItem(enabledKey);
        this.dispose();
      } else {
        localStorage.setItem(enabledKey, 'true');
        this.#start();
      }
      this.render();
    });
  }

  get enabled(): boolean { return localStorage.getItem(enabledKey) === 'true'; }

  render(): void {
    const enabled = this.enabled && isPluginPackageLoaded(WHITE_CAT_ID);
    const heading = this.#market.querySelector('h4')!;
    const status = this.#market.querySelector<HTMLElement>('.preview-extension-status')!;
    const button = this.#market.querySelector('button')!;
    const name = pluginDisplayName(WHITE_CAT_ID);
    if (heading.textContent !== name) heading.textContent = name;
    status.textContent = translate(enabled ? 'Enabled' : 'Disabled');
    status.dataset.enabled = button.dataset.enabled = String(enabled);
    button.setAttribute('aria-pressed', String(enabled));
    button.textContent = translate(enabled ? 'Disable' : 'Enable');
    button.setAttribute('aria-label', t(enabled ? 'Disable {name}' : 'Enable {name}', { name }));
  }

  async restore(): Promise<void> {
    if (!this.enabled) return;
    await ensurePluginPackage(WHITE_CAT_ID);
    if (this.enabled && this.#market.isConnected) {
      this.#start();
      this.render();
    }
  }

  #start(): void {
    if (this.#lifetime) return;
    const lifetime = this.#lifetime = new AbortController();
    const mount = pluginExport<Mount>(WHITE_CAT_ID, 'mount');
    const sync = () => {
      const surface = composerSurface();
      if (surface === this.#surface) return;
      this.#cat?.dispose();
      this.#surface = surface;
      this.#cat = surface && mount(surface, {
        area: surface.closest<HTMLElement>(`${MAIN_SURFACE_SELECTOR}, [data-app-shell-active-page="true"]`),
        label: parameterLanguage() === 'zh'
          ? '像素白猫，点击甩头，悬停抬眼，长按拖动'
          : 'Pixel white cat. Click to shake its head, hover for a glance, or press and hold to drag.',
      });
    };
    sync();
    const observer = new MutationObserver(records => {
      if (!this.#surface?.isConnected || records.some(record => record.type === 'attributes'
        || Array.from(record.addedNodes).some(node => node instanceof Element
          && (node.matches(composerSelector) || node.querySelector(composerSelector))))) sync();
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-app-shell-active-page'] });
    const activity = (event: Event) => {
      if (this.#surface?.contains(event.target as Node)) this.#cat?.activity();
    };
    document.addEventListener('input', activity, { signal: lifetime.signal });
    lifetime.signal.addEventListener('abort', () => observer.disconnect(), { once: true });
    let lastCompletedTurn: string | undefined;
    void observeCompletion(lifetime.signal, params => {
      const turn = params?.turn;
      if (!this.#cat || document.hidden || turn?.status !== 'completed'
        || typeof turn.id !== 'string' || !turn.id || lastCompletedTurn === turn.id
        || typeof params.threadId !== 'string' || resolveActiveThread() !== params.threadId) return;
      lastCompletedTurn = turn.id;
      this.#cat.activity();
      this.#cat.play('complete');
      runtimeEvent('white-cat', 'native-completion', 'celebrated');
    }).catch(error => {
      if (!lifetime.signal.aborted) runtimeEvent('white-cat', 'native-completion', 'unavailable', runtimeErrorDetails(error));
    });
  }

  dispose(): void {
    this.#lifetime?.abort();
    this.#lifetime = undefined;
    this.#cat?.dispose();
    this.#cat = this.#surface = undefined;
  }
}
