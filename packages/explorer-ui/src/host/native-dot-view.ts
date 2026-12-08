const DOT_ROW = 'button[data-sidebar-cycle-item][data-sidebar-destination^="builtin:orbit:"][aria-current="page"]';
const INACTIVE = ':is([data-app-shell-active-page="false"], [inert], [hidden], [aria-hidden="true"])';
export const NATIVE_SELECTED_DOT = `aside.app-shell-left-panel ${DOT_ROW}`
  + `:not(${INACTIVE}, ${INACTIVE} *)`;
// The profile modal hides the rail from assistive technology while the selected chat stays painted.
const INACTIVE_MODAL_RAIL = ':is([data-app-shell-active-page="false"], [inert], [hidden])';
export const NATIVE_MODAL_SELECTED_DOT = `aside.app-shell-left-panel[aria-hidden="true"] ${DOT_ROW}`
  + `:not(${INACTIVE}, ${DOT_ROW}:is(${INACTIVE_MODAL_RAIL} *), aside.app-shell-left-panel *[aria-hidden="true"] *)`;

/** The Home rail remains selected in the native Dot conversation. */
export function isNativeDotView(root: ParentNode = document): boolean {
  return root.querySelector(NATIVE_SELECTED_DOT) !== null;
}
