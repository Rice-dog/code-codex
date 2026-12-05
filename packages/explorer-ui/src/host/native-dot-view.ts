import { activePageElements } from '../adapters/codex-26.715';

const SELECTED_DOT = 'aside.app-shell-left-panel button[data-sidebar-cycle-item][data-sidebar-destination^="builtin:orbit:"][aria-current="page"]';

/** The Home rail remains selected in the native Dot conversation. */
export function isNativeDotView(root: ParentNode = document): boolean {
  return activePageElements(root, SELECTED_DOT)
    .some(row => !row.closest('[inert], [hidden], [aria-hidden="true"]'));
}
