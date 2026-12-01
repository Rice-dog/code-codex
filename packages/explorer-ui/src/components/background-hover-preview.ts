import type { WorkspaceBridge } from '../contracts/bridge';
import { LatestIntent, ResourceScope } from '../core/lifecycle/resource-scope';
import { PLUGIN_PACKAGES } from '../plugin-runtime';
import { runtimeEvent } from '../runtime-events';

const backgroundIds = new Set(PLUGIN_PACKAGES.filter(plugin => plugin.id !== 'custom-background' && plugin.capabilities?.includes('background')).map(plugin => plugin.id));
const iconSelector = '.preview-extension-icon[data-plugin-icon]';

export class BackgroundHoverPreview {
  #intent = new LatestIntent();
  #anchor: HTMLElement | undefined;
  #timer?: ReturnType<typeof setTimeout>;
  #video: HTMLVideoElement | undefined;

  constructor(private market: HTMLElement, private bridge: WorkspaceBridge, scope: ResourceScope) {
    market.dataset.backgroundHoverPreview = 'ready';
    scope.listen(market, 'pointerover', this.#enter);
    scope.listen(market, 'pointerout', this.#leave);
    scope.listen(market, 'scroll', this.close, { capture: true, passive: true });
    scope.listen(window, 'resize', this.close);
    scope.listen(window, 'blur', this.close);
    scope.listen(document, 'visibilitychange', this.close);
    scope.own(this.close);
    scope.own(() => { delete market.dataset.backgroundHoverPreview; });
  }

  #eligible(icon: HTMLElement): boolean {
    return !this.market.hidden && icon.isConnected && backgroundIds.has(icon.dataset.pluginIcon ?? '') &&
      icon.closest('.preview-extension')?.matches('[data-package-installed="true"][data-package-pending="false"]') === true &&
      !icon.closest('[hidden]');
  }

  #enter = (event: Event) => {
    const pointer = event as PointerEvent;
    if (pointer.pointerType === 'touch') return;
    const icon = (pointer.target as Element)?.closest<HTMLElement>(iconSelector);
    if (!icon || icon === this.#anchor || !this.#eligible(icon)) return;
    this.close();
    this.#anchor = icon;
    const generation = this.#intent.begin();
    this.#timer = setTimeout(() => void this.#show(icon, generation), 120);
  };

  #leave = (event: Event) => {
    const pointer = event as PointerEvent;
    if (this.#anchor?.contains(pointer.target as Node) && !this.#anchor.contains(pointer.relatedTarget as Node | null)) this.close();
  };

  async #show(icon: HTMLElement, generation: number): Promise<void> {
    if (!this.#intent.current(generation)) return;
    if (!this.#eligible(icon)) { this.close(); return; }
    try {
      const { data } = await this.bridge.request<{ data: string }>('explorer.plugins.preview', { id: icon.dataset.pluginIcon }, 4000);
      if (!this.#intent.current(generation) || !this.#eligible(icon)) return;
      const video = document.createElement('video');
      video.className = 'background-hover-preview';
      video.popover = 'manual';
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.setAttribute('aria-hidden', 'true');
      this.#video = video;
      this.market.append(video);
      const bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0));
      video.src = URL.createObjectURL(new Blob([bytes], { type: 'video/webm' }));
      await video.play();
      if (!this.#intent.current(generation)) return;
      const card = icon.closest('.preview-extension')?.getBoundingClientRect();
      if (!card) { this.close(); return; }
      const edge = 8;
      const gap = 4;
      const ratio = 16 / 9;
      const preferredHeight = Math.min(272, card.width, innerWidth - 2 * edge) / ratio;
      const above = card.top - gap - edge;
      const below = innerHeight - card.bottom - gap - edge;
      const placeAbove = above >= Math.min(96, preferredHeight) || above >= below;
      const height = Math.min(preferredHeight, placeAbove ? above : below);
      if (height <= 0) { this.close(); return; }
      const width = height * ratio;
      const left = card.left + (card.width - width) / 2;
      video.style.width = `${width}px`;
      video.style.height = `${height}px`;
      video.style.left = `${Math.max(edge, Math.min(left, innerWidth - width - edge))}px`;
      video.style.top = `${placeAbove ? card.top - height - gap : card.bottom + gap}px`;
      video.showPopover();
    } catch (error) {
      if (!this.#intent.current(generation)) return;
      runtimeEvent('plugin-market', 'background hover preview', 'failed', { id: icon.dataset.pluginIcon, reason: String(error) });
      this.close();
    }
  }

  refresh(): void {
    if (this.#anchor && !this.#eligible(this.#anchor)) this.close();
  }

  close = (): void => {
    this.#intent.cancel();
    clearTimeout(this.#timer);
    this.#anchor = undefined;
    const video = this.#video;
    this.#video = undefined;
    if (video) {
      const source = video.getAttribute('src');
      video.pause();
      if (video.matches(':popover-open')) video.hidePopover();
      video.removeAttribute('src');
      video.load();
      video.remove();
      if (source) URL.revokeObjectURL(source);
    }
  };
}
