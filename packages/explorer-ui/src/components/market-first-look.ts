import type { PreviewMarketCategory } from '../contracts/explorer-model';

export const MARKET_SEEN_PLUGINS_KEY = 'code-codex:market-seen-plugins:v1';
const width = 168, height = 42;
const palette = [[86,122,238],[157,110,238],[234,106,185],[255,138,121],[255,208,145]];
const smooth = (start: number, end: number, x: number): number => {
  const f = Math.max(0, Math.min(1, (x - start) / (end - start)));
  return f * f * (3 - 2 * f);
};
function hash(x: number, y: number): number {
  let t = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
  t = Math.imul(t ^ (t >>> 13), 1274126177);
  return ((t ^ (t >>> 16)) >>> 0) / 4294967295;
}
function noise(x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = smooth(0, 1, x - ix), fy = smooth(0, 1, y - iy);
  const top = hash(ix, iy) * (1 - fx) + hash(ix + 1, iy) * fx;
  const bottom = hash(ix, iy + 1) * (1 - fx) + hash(ix + 1, iy + 1) * fx;
  return top * (1 - fy) + bottom * fy;
}
const cloud = (x: number, y: number): number =>
  .68 * noise(x, y) + .23 * noise(x * 2.12 + 9, y * 2.12) + .09 * noise(x * 4.1 + 3, y * 4.1);

function createCloudPaint(context: CanvasRenderingContext2D): (seconds: number) => void {
  const image = context.createImageData(width, height);
  return seconds => {
    const reach = .64 + .36 * smooth(0, 1, seconds);
    for (let y = 0; y < height; y++) {
      const v = y / (height - 1);
      const yFade = .54 + .46 * smooth(0, .42, Math.min(v, 1 - v) + .10);
      for (let x = 0; x < width; x++) {
        const u = x / (width - 1), i = (y * width + x) * 4;
        const warp = cloud(u * 3 + seconds * .22, v * 2.6 + 7);
        const left = cloud(u * 4.4 - seconds * .38 + warp * 2.3, v * 2.9 + warp * 1.5);
        const right = cloud((1 - u) * 4.1 - seconds * .43 + warp * 2.5, v * 3.1 + warp * 2 + 13);
        const fromLeft = (1 - smooth(.058, .49 * reach, u + (left - .48) * .25)) * (.34 + .43 * smooth(.19, .75, left));
        const fromRight = (1 - smooth(.023, .69 * reach, 1 - u + (right - .48) * .40)) * (.40 + .57 * smooth(.20, .74, right));
        const strength = fromLeft + fromRight - fromLeft * fromRight;
        const warmth = fromRight / (fromLeft + fromRight + .001);
        const color = Math.min(3.999, Math.max(0, .15 + warmth * 2.78 + (left + right - .84) * 1.76));
        const base = Math.floor(color), mix = color - base;
        for (let c = 0; c < 3; c++)
          image.data[i + c] = palette[base]![c]! * (1 - mix) + palette[base + 1]![c]! * mix;
        image.data[i + 3] = 255 * yFade * strength * .90;
      }
    }
    context.putImageData(image, 0, 0);
  };
}

type CloudLayer = { canvas: HTMLCanvasElement; draw: (seconds: number) => void; started: number };
type SeenStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function revealMarketCard(list: HTMLElement, card: HTMLElement): void {
  const tabs = list.querySelector<HTMLElement>('.preview-market-categories');
  list.scrollTop += card.getBoundingClientRect().top - list.getBoundingClientRect().top - (tabs?.offsetHeight ?? 0) - 8;
}

/** Owns the decoration and first-look state of one market popover. */
export class MarketFirstLook {
  #known = new Set<string>();
  #started = new Map<string, number>();
  #cards = new Map<HTMLElement, string>();
  #layers = new Map<HTMLElement, CloudLayer>();
  #window: Window;
  #motion: MediaQueryList;
  #frame = 0;
  #lastPaint = -Infinity;
  #open = false;
  #preview: string | undefined;
  #catalog: Set<string>;

  constructor(private list: HTMLElement, ids: Iterable<string>, private storage: SeenStorage,
    private now = () => performance.now()) {
    this.#catalog = new Set(ids);
    this.#window = list.ownerDocument.defaultView!;
    this.#motion = this.#window.matchMedia('(prefers-reduced-motion: reduce)');
  }

  #readKnown(): string[] | undefined {
    const value = this.storage.getItem(MARKET_SEEN_PLUGINS_KEY);
    if (value === null) return;
    try {
      const ids: unknown = JSON.parse(value);
      if (Array.isArray(ids)) return ids.filter((id): id is string => typeof id === 'string');
    } catch { /* Unreadable history is treated like the first run. */ }
  }

  initialize(newSincePreviousRelease: readonly string[] = []): void {
    const known = this.#readKnown();
    this.#known = new Set(known ?? [...this.#catalog].filter(id => !newSincePreviousRelease.includes(id)));
    if (!known) this.storage.setItem(MARKET_SEEN_PLUGINS_KEY, JSON.stringify([...this.#known]));
  }

  open(preview?: string): void {
    this.#preview = preview;
    const known = this.#readKnown();
    if (known) this.#known = new Set(known);
    this.#open = true;
  }

  select(category: PreviewMarketCategory, reveal = true): boolean {
    this.#clearLayers();
    if (!this.#open) return false;
    const section = this.list.querySelector<HTMLElement>(`[data-preview-market-section="${category}"]:not([hidden])`);
    for (const card of section?.querySelectorAll<HTMLElement>('.preview-extension:not([hidden])') ?? []) {
      const key = (card.dataset.appearancePlugin ?? card.dataset.previewExtension ?? card.dataset.toolPlugin)?.replace(/^code-codex\./, '');
      const iconId = card.querySelector<HTMLElement>('[data-plugin-icon]')?.dataset.pluginIcon;
      const id = [key, iconId, key?.replace(/-background$/, '')].find(id => id && this.#catalog.has(id));
      if (id && (this.#preview ? id === this.#preview : !this.#known.has(id))) this.#cards.set(card, id);
    }
    const first = this.#cards.keys().next().value;
    if (!first) return false;
    if (reveal) revealMarketCard(this.list, first);
    this.syncVisible();
    return reveal;
  }

  syncVisible(): void {
    if (!this.#cards.size) return;
    const view = this.list.getBoundingClientRect();
    const tabs = this.list.querySelector('.preview-market-categories')?.getBoundingClientRect();
    const top = Math.max(view.top, tabs?.bottom ?? view.top);
    const now = this.now();
    for (const [card, id] of this.#cards) {
      const box = card.getBoundingClientRect();
      const shown = box.height > 0 && Math.min(box.bottom, view.bottom) - Math.max(box.top, top) >= box.height / 2;
      const existing = this.#layers.get(card);
      if (!shown && existing) {
        existing.canvas.remove();
        this.#layers.delete(card);
      } else if (shown && !existing) {
        const canvas = this.list.ownerDocument.createElement('canvas');
        canvas.className = 'market-first-look-cloud';
        canvas.setAttribute('aria-hidden', 'true');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context) continue;
        const started = this.#started.get(id) ?? now;
        this.#started.set(id, started);
        const draw = createCloudPaint(context);
        draw((now - started) / 1000);
        card.prepend(canvas);
        this.#layers.set(card, { canvas, draw, started });
      }
    }
    if (!this.#frame && this.#layers.size && !this.#motion.matches)
      this.#frame = this.#window.requestAnimationFrame(this.#tick);
  }

  #tick = (): void => {
    this.#frame = 0;
    if (!this.#layers.size || this.#motion.matches) return;
    const now = this.now();
    if (now - this.#lastPaint >= 33) {
      this.#lastPaint = now;
      for (const layer of this.#layers.values()) layer.draw((now - layer.started) / 1000);
    }
    this.#frame = this.#window.requestAnimationFrame(this.#tick);
  };

  #clearLayers(): void {
    this.#window.cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#cards.clear();
    for (const layer of this.#layers.values()) layer.canvas.remove();
    this.#layers.clear();
  }

  close(): void {
    this.#open = false;
    this.#clearLayers();
    if (this.#preview) {
      this.#preview = undefined;
      this.#started.clear();
      return;
    }
    if (!this.#started.size) return;
    for (const id of this.#readKnown() ?? []) this.#known.add(id);
    for (const id of this.#started.keys()) this.#known.add(id);
    this.#started.clear();
    this.storage.setItem(MARKET_SEEN_PLUGINS_KEY, JSON.stringify([...this.#known]));
  }
}
