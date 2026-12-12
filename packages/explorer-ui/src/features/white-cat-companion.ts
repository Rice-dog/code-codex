import {
  discoverSharedDispatcher, loadHostNamespace, qualifyHostModules, rpcManagerService, validHostModulePath,
} from '../../../../resources/account-host-capabilities.js';
import { ActiveThreadTracker, resolveActiveThread } from '../active-thread';
import { activePageElements } from '../adapters/codex-26.715';
import { pluginDisplayName } from '../core/localization/plugin-names';
import { parameterLanguage, t, translate } from '../i18n';
import { ensurePluginPackage } from '../plugin-load-diagnostics';
import { isPluginPackageLoaded, pluginExport } from '../plugin-runtime';
import { runtimeEvent } from '../runtime-events';
import { runtimeErrorDetails } from '../runtime-operations';
import { positionPluginPanel } from '../core/layout/plugin-panel';
import { pluginIconMarkup } from '../components/plugin-icons';
import { icons } from '../icons';
import catalog from '../effects/pixel-companions/catalog.json';

export const WHITE_CAT_ID = 'white-cat-companion';
const enabledKey = 'code-codex:white-cat-companion-enabled:v1';
const characterKey = 'code-codex:pixel-companion-character:v1';
const characters = catalog.characters;
type Character = keyof typeof characters;
const isCharacter = (value: string): value is Character => Object.hasOwn(characters, value);
function readCharacters(value: string | null): Set<Character> {
  // Preserve the earlier single-value preference. An empty stored string means all are off.
  return new Set((value ?? catalog.default).split(',').filter(isCharacter));
}
const composerSelector = '[data-codex-composer-root]';
const surfaceSelector = '[data-composer-surface-variant], [data-composer-radius-variant]';
const layoutSelector = `${composerSelector}, ${surfaceSelector}`;
const completionMethod = 'turn/completed';
const startedMethod = 'turn/started';
const turnMethods = [startedMethod, completionMethod];
type Native = Record<string, any>;
type Cat = { dispose(): void; activity(): void; setWorking?(working: boolean): void; play(state: 'complete'): void };
type Mount = (anchor: HTMLElement, options: { label: string; character: Character; dock: HTMLElement }) => Cat;
type Preview = (canvas: HTMLCanvasElement, character: Character) => void;
const host = window as unknown as Record<symbol, Native | undefined>;
const release = (lease?: Native) => lease?.[Symbol.dispose as unknown as string]?.();

function unclippedAnchor(surface: HTMLElement, root: HTMLElement): HTMLElement | undefined {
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
  const anchors = new Set<HTMLElement>();
  for (const root of activePageElements<HTMLElement>(document, composerSelector)) {
    const surfaces = activePageElements<HTMLElement>(root, surfaceSelector)
      .filter(surface => surface.closest(composerSelector) === root);
    if (!surfaces.length && root.querySelector('[contenteditable="true"][role="textbox"]')
      ?.checkVisibility({ visibilityProperty: true })) surfaces.push(root);
    for (const surface of surfaces) {
      if (!surface.checkVisibility({ visibilityProperty: true })) continue;
      const anchor = unclippedAnchor(surface, root);
      if (anchor) anchors.add(anchor);
    }
  }
  return anchors.size === 1 ? anchors.values().next().value : undefined;
}

/** The consumer owns only a notification lease. It never joins task admission. */
async function observeTurns(signal: AbortSignal, update: (method: string, params: Native) => void,
  onStateReader: (read?: (id: string) => Promise<Native | null>) => void): Promise<void> {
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
      if (event.hostId === 'local' && turnMethods.includes(event.message?.method)) update(event.message.method, event.message.params);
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
    onStateReader();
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
        methods: turnMethods,
        listener: (message: Native) => {
          if (current === generation && turnMethods.includes(message.method)) update(message.method, message.params);
        },
      })).then(lease => {
        if (current === generation) {
          notifications = lease;
          const reader = client;
          if (typeof reader?.getThreadExecutionState === 'function') onStateReader(id => reader.getThreadExecutionState(id));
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
  return `<article class="preview-extension appearance-extension" data-appearance-plugin="code-codex.${WHITE_CAT_ID}">
    <span class="preview-extension-icon" aria-hidden="true">${pluginIconMarkup(WHITE_CAT_ID)}</span>
    <div class="preview-extension-copy"><div class="preview-extension-title-row"><h4>Pixel Companions</h4><span class="preview-extension-status" id="cle-white-cat-state">Disabled</span></div></div>
    <div class="preview-extension-actions">
      <button class="preview-extension-action" type="button" aria-describedby="cle-white-cat-state" aria-pressed="false">Enable</button>
      <button class="particle-settings-trigger" type="button" aria-label="Configure Pixel Companions" aria-haspopup="dialog" aria-expanded="false" aria-controls="cle-pixel-companions-settings">${icons.sliders}</button>
    </div>
  </article>`;
}

export function pixelCompanionPanelMarkup(): string {
  return `<section id="cle-pixel-companions-settings" class="particle-settings-panel" popover="auto" role="dialog" aria-labelledby="cle-pixel-companions-title">
    <header class="particle-settings-header"><div class="particle-settings-heading"><p>Appearance</p><h3 id="cle-pixel-companions-title">Pixel Companions</h3></div>
      <div class="particle-settings-header-actions"><button type="button" class="particle-settings-close" aria-label="Close settings">${icons.close}</button></div></header>
    <style>
      .pixel-companion-gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(78px,100%),1fr));gap:8px}
      .pixel-companion-gallery .particle-library-select{text-align:center;justify-items:center;padding:6px;color:var(--cle-ink)}
      .pixel-companion-gallery canvas{width:100%;max-width:64px;height:auto;image-rendering:pixelated;scale:var(--companion-preview-scale);translate:0 var(--companion-preview-shift);transform-origin:center 90%}
      .pixel-companion-gallery .particle-library-name{font:inherit;padding:0;white-space:normal}
    </style>
    <div class="particle-settings-scroll"><div class="pixel-companion-gallery">
      ${Object.entries(characters).map(([id, { name, size, previewOffsetY }]) => `<div class="particle-library-item">
        <button type="button" class="particle-library-select" data-pixel-character="${id}" aria-pressed="false">
          <canvas width="32" height="30" aria-hidden="true" style="--companion-preview-scale:${size / 48};--companion-preview-shift:${previewOffsetY}px"></canvas><span class="particle-library-name">${name}</span>
        </button>
      </div>`).join('')}
    </div></div>
  </section>`;
}

export class WhiteCatCompanion {
  #lifetime: AbortController | undefined;
  #surface: HTMLElement | undefined;
  #partners = new Map<Character, Cat>();
  #dock: HTMLElement | undefined;
  #market: HTMLElement;
  #panel: HTMLElement;
  #trigger: HTMLButtonElement;
  #choices: NodeListOf<HTMLButtonElement>;
  #characters = readCharacters(localStorage.getItem(characterKey));
  #previewsPainted = false;

  constructor(root: ShadowRoot, closeOthers: () => void) {
    this.#market = root.querySelector(`[data-appearance-plugin="code-codex.${WHITE_CAT_ID}"]`)!;
    this.#panel = root.querySelector('#cle-pixel-companions-settings')!;
    this.#trigger = this.#market.querySelector('.particle-settings-trigger')!;
    this.#choices = this.#panel.querySelectorAll<HTMLButtonElement>('[data-pixel-character]');
    this.#trigger.addEventListener('click', () => {
      if (this.open) { this.close(true); return; }
      closeOthers();
      this.#panel.showPopover();
      this.position();
      if (!this.#previewsPainted) {
        const preview = pluginExport<Preview>(WHITE_CAT_ID, 'preview');
        for (const card of this.#choices) preview(card.querySelector('canvas')!, card.dataset.pixelCharacter as Character);
        this.#previewsPainted = true;
      }
      (Array.from(this.#choices).find(card => card.ariaPressed === 'true') ?? this.#choices[0])?.focus();
    });
    this.#panel.addEventListener('toggle', () => this.#trigger.setAttribute('aria-expanded', String(this.open)));
    this.#panel.querySelector('button')!.addEventListener('click', () => this.close(true));
    for (const card of this.#choices) card.addEventListener('click', () => {
      const character = card.dataset.pixelCharacter as Character;
      if (!this.#characters.delete(character)) this.#characters.add(character);
      localStorage.setItem(characterKey, [...this.#characters].join(','));
      card.ariaPressed = String(this.#characters.has(character));
      if (this.#lifetime) this.#sync();
    });
    this.#market.querySelector('.preview-extension-action')!.addEventListener('click', () => {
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
  get open(): boolean { return this.#panel.matches(':popover-open'); }
  containsEvent(event: Event): boolean { return event.composedPath().includes(this.#panel); }
  position(): void { positionPluginPanel(this.#panel, this.#trigger); }
  close(focus = false): void {
    if (!this.open) return;
    this.#panel.hidePopover();
    if (focus) this.#trigger.focus();
  }

  render(): void {
    const enabled = this.enabled && isPluginPackageLoaded(WHITE_CAT_ID);
    const heading = this.#market.querySelector('h4')!;
    const status = this.#market.querySelector<HTMLElement>('.preview-extension-status')!;
    const button = this.#market.querySelector<HTMLButtonElement>('.preview-extension-action')!;
    const name = pluginDisplayName(WHITE_CAT_ID);
    if (heading.textContent !== name) heading.textContent = name;
    status.textContent = translate(enabled ? 'Enabled' : 'Disabled');
    status.dataset.enabled = button.dataset.enabled = String(enabled);
    button.setAttribute('aria-pressed', String(enabled));
    button.textContent = translate(enabled ? 'Disable' : 'Enable');
    button.setAttribute('aria-label', t(enabled ? 'Disable {name}' : 'Enable {name}', { name }));
    const chinese = parameterLanguage() === 'zh';
    this.#panel.querySelector('h3')!.textContent = name;
    this.#panel.querySelector('button')!.setAttribute('aria-label', translate('Close settings'));
    this.#trigger.setAttribute('aria-label', chinese ? `设置 ${name}` : `Configure ${name}`);
    for (const card of this.#choices) {
      const character = card.dataset.pixelCharacter as Character;
      card.ariaPressed = String(this.#characters.has(character));
      const label = card.querySelector('.particle-library-name')!;
      const displayName = chinese ? characters[character].nameZh : characters[character].name;
      if (label.textContent !== displayName) label.textContent = displayName;
    }
  }

  async restore(): Promise<void> {
    if (!this.enabled) return;
    await ensurePluginPackage(WHITE_CAT_ID);
    if (this.enabled && this.#market.isConnected) {
      this.#start();
      this.render();
    }
  }

  #sync(): void {
    const surface = composerSurface();
    if (surface !== this.#surface) {
      this.#clearDock();
      this.#surface = surface;
    }
    if (!surface) return;
    for (const [character, partner] of this.#partners) {
      if (this.#characters.has(character)) continue;
      partner.dispose();
      this.#partners.delete(character);
    }
    if (!this.#characters.size) return;
    if (!this.#dock) {
      this.#dock = document.createElement('div');
      this.#dock.dataset.pixelCompanionDock = '';
      this.#dock.style.cssText = 'position:absolute;right:20px;bottom:100%;display:flex;flex-flow:row-reverse wrap-reverse;gap:6px;max-width:calc(100% - 20px);pointer-events:none;z-index:1';
      surface.append(this.#dock);
    }
    const mount = pluginExport<Mount>(WHITE_CAT_ID, 'mount');
    for (const character of this.#characters) {
      if (this.#partners.has(character)) continue;
      const { name, nameZh } = characters[character];
      const partner = mount(surface, {
        dock: this.#dock,
        character,
        label: parameterLanguage() === 'zh'
          ? `${nameZh}，点击或悬停互动，长按左右拖动`
          : `${name}. Click or hover to interact. Press and hold to move sideways.`,
      });
      partner.setWorking?.(this.#working);
      this.#partners.set(character, partner);
    }
  }

  #working = false;

  #start(): void {
    if (this.#lifetime) return;
    const lifetime = this.#lifetime = new AbortController();
    this.#sync();
    const observer = new MutationObserver(records => {
      if (!this.#surface?.isConnected || records.some(record => record.type === 'attributes'
        || [...record.addedNodes, ...record.removedNodes].some(node => node instanceof Element
          && (node.matches(layoutSelector) || node.querySelector(layoutSelector))))) this.#sync();
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-app-shell-active-page'] });
    const activity = (event: Event) => {
      if (this.#surface?.contains(event.target as Node)) for (const partner of this.#partners.values()) partner.activity();
    };
    document.addEventListener('input', activity, { signal: lifetime.signal });
    lifetime.signal.addEventListener('abort', () => observer.disconnect(), { once: true });
    const turns = new Map<string, string | null>();
    const tracker = new ActiveThreadTracker();
    let thread = resolveActiveThread(), revision = 0;
    let readState: ((id: string) => Promise<Native | null>) | undefined;
    let lastCompletedTurn: string | undefined;
    const setWorking = (active: boolean) => {
      this.#working = active;
      for (const partner of this.#partners.values()) partner.setWorking?.(active);
    };
    const syncTurn = () => {
      const id = thread;
      const read = readState;
      const current = ++revision;
      setWorking(id !== null && turns.has(id));
      if (!id || !read || turns.has(id)) return;
      void read(id).then(value => {
        if (lifetime.signal.aborted || current !== revision || value?.inProgress !== true) return;
        turns.set(id, typeof value.activeTurnId === 'string' ? value.activeTurnId : null);
        setWorking(true);
      }).catch(error => {
        if (!lifetime.signal.aborted && current === revision) runtimeEvent('white-cat', 'native-turn-state', 'unavailable', runtimeErrorDetails(error));
      });
    };
    tracker.start(id => { if (id !== thread) { thread = id; syncTurn(); } });
    lifetime.signal.addEventListener('abort', () => tracker.stop(), { once: true });
    void observeTurns(lifetime.signal, (method, params) => {
      const turn = params?.turn;
      const id = params?.threadId;
      if (typeof id !== 'string' || typeof turn?.id !== 'string' || !turn.id) return;
      if (method === startedMethod) {
        turns.set(id, turn.id);
        if (id === thread) { revision++; setWorking(true); }
        return;
      }
      const activeTurn = turns.get(id);
      if (activeTurn && activeTurn !== turn.id) return;
      turns.delete(id);
      if (id !== thread || lastCompletedTurn === turn.id) return;
      revision++;
      lastCompletedTurn = turn.id;
      const wasWorking = this.#working;
      setWorking(false);
      if (document.hidden) return;
      if (!wasWorking) for (const partner of this.#partners.values()) partner.activity();
      if (turn.status !== 'completed') return;
      for (const partner of this.#partners.values()) {
        partner.play('complete');
      }
      runtimeEvent('white-cat', 'native-completion', 'celebrated');
    }, read => { readState = read; if (read) syncTurn(); else revision++; }).catch(error => {
      if (!lifetime.signal.aborted) runtimeEvent('white-cat', 'native-completion', 'unavailable', runtimeErrorDetails(error));
    });
  }

  dispose(): void {
    this.close();
    this.#lifetime?.abort();
    this.#lifetime = undefined;
    this.#working = false;
    this.#clearDock();
    this.#surface = undefined;
  }

  #clearDock(): void {
    for (const partner of this.#partners.values()) partner.dispose();
    this.#partners.clear();
    this.#dock?.remove();
    this.#dock = undefined;
  }
}
