const DOT_BUTTON = 'button[data-sidebar-destination^="builtin:orbit:"]';
export const DOT_DESTINATION = `aside.app-shell-left-panel ${DOT_BUTTON}`;
const DOT_ROW = `${DOT_BUTTON}[aria-current="page"]`;
const INACTIVE = ':is([data-app-shell-active-page="false"], [inert], [hidden], [aria-hidden="true"])';
export const NATIVE_SELECTED_DOT = `aside.app-shell-left-panel ${DOT_ROW}`
  + `:not(${INACTIVE}, ${INACTIVE} *)`;
// The profile modal hides the rail from assistive technology while the selected chat stays painted.
const MODAL_MASK = ':is([inert], [aria-hidden="true"])';
export const NATIVE_MODAL_SELECTED_DOT = `:is(aside.app-shell-left-panel${MODAL_MASK}, ${MODAL_MASK} aside.app-shell-left-panel) ${DOT_ROW}`
  + `:not(${INACTIVE}, [data-app-shell-active-page="false"] *, [hidden] *, aside.app-shell-left-panel ${MODAL_MASK} *)`;

/** The Home rail remains selected in the native Dot conversation. */
export function isNativeDotView(root: ParentNode = document): boolean {
  return root.querySelector(NATIVE_SELECTED_DOT) !== null;
}
