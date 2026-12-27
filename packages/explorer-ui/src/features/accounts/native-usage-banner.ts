import {activePageElements, COMPOSER_THREAD_SELECTOR, RIGHT_PANEL_SELECTOR} from '../../adapters/codex-26.715';
import {runtimeEvent} from '../../runtime-events';
import {nativeFiberChain} from './native-model-menu';

type Fiber = Record<string, any>;

const COMPOSER = '[data-codex-composer-root]';
const INACTIVE = RIGHT_PANEL_SELECTOR + ',[data-app-shell-active-page="false"],[aria-hidden="true"],[inert]';
const LEGACY_HIDDEN = 'data-code-codex-usage-banner-hidden';
const HIDDEN = 'data-code-codex-usage-banner-suppressed';

function subtree(root: Fiber, budget: number): Fiber[] {
  const result: Fiber[] = [];
  const stack = [root];
  while (stack.length) {
    const fiber = stack.pop()!;
    if (result.length >= budget) throw Error('tree-budget');
    result.push(fiber);
    if (fiber !== root && fiber.sibling) stack.push(fiber.sibling);
    if (fiber.child) stack.push(fiber.child);
  }
  return result;
}

function exhaustedUsage(fiber: Fiber): boolean {
  if (typeof fiber.type !== 'function') return false;
  const props = fiber.memoizedProps;
  if (typeof props?.sendBlocked !== 'boolean' || props.imageGenerationLimit) return false;
  const current = props.rateLimitStatus;
  const status = typeof props.canShowUsageBanners === 'boolean' ? props.rateLimit :
    props.banner && props.banner === current?.rate_limit_upsell ? current : undefined;
  const banner = status?.rate_limit_upsell;
  return typeof banner?.banner_type === 'string' &&
    /(?:^|_)rate_limit_reached$/.test(banner.banner_type) && Array.isArray(banner.ctas);
}

function isUsageMutation(node: Element | null): boolean {
  if (!node) return false;
  const key = Object.keys(node).find(key => key.startsWith('__reactFiber$'));
  let fiber = key ? (node as unknown as Fiber)[key] : undefined;
  for (let depth = 0; fiber && depth < 64; depth++, fiber = fiber.return) {
    if (exhaustedUsage(fiber) || (fiber.alternate && exhaustedUsage(fiber.alternate))) return true;
  }
  return false;
}

function findBanners(composer: HTMLElement, result: Set<HTMLElement>): void {
  const chain = nativeFiberChain(composer);
  const thread = composer.querySelector(COMPOSER_THREAD_SELECTOR)
    ?.getAttribute('data-above-composer-conversation-id');
  const root = (thread && chain.filter(fiber =>
    typeof fiber.type === 'function' && fiber.memoizedProps?.conversationId === thread).at(-1)) || chain[0];

  for (const fiber of subtree(root, 20_000)) {
    if (!exhaustedUsage(fiber)) continue;
    const cards = subtree(fiber, 512).filter(child => {
      const props = child.memoizedProps;
      return typeof child.type === 'function' && typeof props?.stackOnNarrow === 'boolean' &&
        'title' in props && 'content' in props && 'customCtas' in props;
    });
    if (cards.length !== 1) continue;
    // Skip display:contents providers and retain the rendered native card.
    const node = subtree(cards[0]!, 256).map(child => child.stateNode).find(node =>
      node instanceof HTMLElement && node.isConnected &&
      (node.hasAttribute(HIDDEN) || node.hasAttribute(LEGACY_HIDDEN) || node.getClientRects().length > 0));
    if (!(node instanceof HTMLElement) || node.closest(INACTIVE)) continue;
    const ownComposer = node.closest(COMPOSER);
    if (!ownComposer || ownComposer === composer) result.add(node);
  }
}

/** Controls presentation for the lifetime of the multi-account plugin switch. */
export class NativeUsageBanner {
  #observer: MutationObserver | undefined;
  #style: HTMLStyleElement | undefined;
  #hidden = new Set<HTMLElement>();
  #error = '';

  setEnabled(enabled: boolean): void {
    if (enabled === !!this.#observer) return;
    if (!enabled) {
      this.#observer?.disconnect();
      this.#observer = undefined;
      this.#style?.remove();
      this.#style = undefined;
      for (const card of this.#hidden) card.removeAttribute(HIDDEN);
      this.#hidden.clear();
      this.#error = '';
      return;
    }
    this.#observer = new MutationObserver(records => {
      if (records.some(record => record.type === 'attributes' ||
        isUsageMutation(record.target instanceof Element ? record.target : null) ||
        [...record.addedNodes, ...record.removedNodes].some(node => node instanceof Element &&
          (node.matches(COMPOSER) || node.querySelector(COMPOSER) || isUsageMutation(node))))) {
        this.#sync();
      }
    });
    this.#observer.observe(document.body, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ['data-app-shell-active-page', 'data-app-shell-focus-area', 'data-codex-composer-root'],
    });
    this.#sync();
  }

  #sync(): void {
    const current = new Set<HTMLElement>();
    let failure = '';
    for (const composer of activePageElements<HTMLElement>(document, COMPOSER)) {
      if (composer.closest(INACTIVE)) continue;
      try { findBanners(composer, current); } catch (error) { failure = String(error); }
    }
    if (failure && failure !== this.#error) {
      runtimeEvent('accounts', 'account.usage-banner', 'unavailable', {
        stage: 'native-banner-contract', taskSent: false,
      });
    }
    this.#error = failure;
    for (const card of this.#hidden) {
      if (!current.has(card)) card.removeAttribute(HIDDEN);
    }
    if (current.size && !this.#style) {
      const style = this.#style = document.createElement('style');
      style.textContent = `[${HIDDEN}]{display:none!important}`;
      document.head.append(style);
    }
    for (const card of current) {
      if (!this.#hidden.has(card)) card.setAttribute(HIDDEN, '');
    }
    this.#hidden = current;
  }
}
