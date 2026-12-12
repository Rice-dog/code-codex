import {activePageElements} from '../adapters/codex-26.715';
import {isHomeWorkspaceView} from '../home-view';

export const SIDEBAR_NAV = 'aside.app-shell-left-panel #app-shell-sidebar nav[role="navigation"]';
export const NATIVE_NAV = `:is([data-app-navigation-rail], ${SIDEBAR_NAV})`;

export function isWorkspaceDestination(root: ParentNode = document): boolean {
  return isHomeWorkspaceView(root) && !activePageElements(root,
    `${SIDEBAR_NAV} [data-sidebar-destination^="builtin:"][aria-current="page"]`)
    .some(entry => !entry.closest('[inert], [hidden]'));
}
