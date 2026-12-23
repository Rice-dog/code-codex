import { activePageElements, MAIN_SURFACE_SELECTOR, NATIVE_FIXED_TITLEBAR_SELECTOR } from '../adapters/codex-26.715';
import type { ProbeResult } from '../host-update-background';

export const compatibilityPreviewFile = (path: string) => /[.](txt|json|toml|md|markdown)$/i.test(path);

export const NATIVE_PREVIEW_TAB_HEIGHT = 42;

export const NATIVE_PREVIEW_RESERVATION_CSS = `
main:has(> [data-code-codex-owned="true"][data-native-header-separated]) > div > [data-app-shell-workspace-layout] {
  margin-block-start: ${NATIVE_PREVIEW_TAB_HEIGHT}px;
}
`;

export function nativeAppShellHeader(main: Element): HTMLElement | null {
  const page = main.closest('[data-app-shell-page-surface="true"], [data-app-shell-active-page="true"]') ?? main.ownerDocument;
  const headers = activePageElements<HTMLElement>(page, NATIVE_FIXED_TITLEBAR_SELECTOR)
    .filter(header => header.matches('[data-pip-obstacle="app-shell-header"]') &&
      header.checkVisibility() && header.getBoundingClientRect().height > 0);
  return headers.length === 1 ? headers[0]! : null;
}

export function inspectPreviewTitlebarClearance(doc: Document): ProbeResult {
  const mains = activePageElements(doc, MAIN_SURFACE_SELECTOR).filter(main => main.checkVisibility());
  const main = mains.length === 1 ? mains[0] : undefined;
  const preview = main && [...main.children].find(child => child.localName.startsWith('code-codex-main-preview-v') && child.checkVisibility());
  const strip = preview?.shadowRoot?.querySelector('.tab-strip');
  const header = main && nativeAppShellHeader(main);
  if (!header || !strip?.querySelector('[data-tab-kind="file"]') || !main) {
    return {status: 'manual', detail: 'A mounted preview and a unique visible native app-shell header are required.'};
  }
  const row = strip.getBoundingClientRect();
  const bounds = main.getBoundingClientRect();
  const separated = row.top + 1 >= header.getBoundingClientRect().bottom;
  const fits = row.width > 0 && row.height > 0 && row.left >= bounds.left - 1 && row.right <= bounds.right + 1;
  const nativeVisible = header.checkVisibility({opacityProperty: true, visibilityProperty: true}) && !header.closest('[inert]');
  return separated && fits && nativeVisible
    ? {status: 'passed', detail: 'The file tab strip fits its main view below the visible native title and actions.'}
    : {status: 'issue', detail: 'The file tab strip overlaps the native header, exceeds its main view, or obscures native titlebar access.'};
}
