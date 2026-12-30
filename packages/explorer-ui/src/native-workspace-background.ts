import {BACKGROUND_SURFACE_ATTRIBUTES} from './components/styles/background-surfaces';
import {MAIN_SURFACE_SELECTOR} from './adapters/codex-26.715';
import {NATIVE_MODAL_SELECTED_DOT,NATIVE_SELECTED_DOT} from './host/native-dot-view';

export const NATIVE_WORKSPACE_SELECTOR =
  ':is([data-app-shell-workspace="true"],[data-app-shell-workspace-row="true"])';
export const NATIVE_WORKSPACE_BACKING_SELECTOR =
  '[data-app-shell-surface-backing="true"]';
export const NATIVE_PAGE_FRAME_SELECTOR =
  '[data-app-shell-frame="true"][data-app-shell-page-surface="true"]';
export const NATIVE_TURN_CHANGE_HEADER = '[class~="group/turn-diff-header"]';
export const NATIVE_TURN_CHANGE_CARD_SELECTOR =
  `${MAIN_SURFACE_SELECTOR} div:has(> ${NATIVE_TURN_CHANGE_HEADER})`;
const TURN_CHANGE_ROWS = `${NATIVE_TURN_CHANGE_CARD_SELECTOR} [class~="group/turn-diff-file-row"]`;
export const NATIVE_TURN_CHANGE_ROW_SELECTOR =
  `${TURN_CHANGE_ROWS} > :is(.contents,[data-state]) > button`;
const WRAPPED_TURN_CHANGE_ROW = `${MAIN_SURFACE_SELECTOR} [class~="group/turn-diff-file-row"] > [data-state]:not(.contents) > button`;
const MASK_SCOPE = 'html[data-code-codex-ui-mask-active]';
export const NATIVE_SECONDARY_LAYOUT = '[data-app-shell-main-content-layout]:is([data-app-shell-main-content-layout="default"],[data-app-shell-main-content-layout="full-bleed"])';
export const NATIVE_SECONDARY_STICKY_HEADER = `${MAIN_SURFACE_SELECTOR} [data-app-shell-focus-area="main"] [data-app-shell-inline-page-header] [data-sticky]:is([data-collapsible],[data-expand-search])`;
export const NATIVE_SHELL_FADE = '[data-app-shell-fade="true"]';
export const NATIVE_DOT_TOP_FADE = '.pointer-events-none[aria-hidden="true"][class*="anchor-size(width)"][class*="--app-shell-content-fade"]';
const legacySecondaryFade = `${MAIN_SURFACE_SELECTOR} ${NATIVE_SECONDARY_LAYOUT} .pointer-events-none.absolute.top-0[class*="--app-shell-content-fade"]`;
export const NATIVE_SECONDARY_TOP_FADE = `:is(${legacySecondaryFade}, ${MAIN_SURFACE_SELECTOR}:not(:has([data-codex-composer-root],.messaging-embedded)) ${NATIVE_SHELL_FADE})`;
export const NATIVE_SECONDARY_CONTENT_BACKING = `:is(
  ${MAIN_SURFACE_SELECTOR} [data-app-shell-main-content-layout="full-bleed"] [data-app-shell-focus-area="main"] main.bg-surface.flex.h-full,
  ${MAIN_SURFACE_SELECTOR} [data-app-shell-main-pane] [data-app-shell-focus-area="main"] .contents > main.bg-surface.flex.h-full:has(> canvas):not([role="dialog"] *,[popover] *))`;
export const NATIVE_SECONDARY_PAINT_SCOPE = `:is(${BACKGROUND_SURFACE_ATTRIBUTES.map(attribute=>`[${attribute}]`).join(',')},[data-code-codex-transparent-background])`;
export const NATIVE_DOT_TRANSCRIPT = `${MAIN_SURFACE_SELECTOR} :is([data-app-shell-focus-area="main"],[data-app-shell-main-pane]) .messaging-root.messaging-embedded:not(.messaging-root *,[data-app-shell-active-page="false"] *,[hidden] *,[inert],[aria-hidden="true"])`;
export const NATIVE_DOT_BACKINGS = `:is(${NATIVE_DOT_TRANSCRIPT}, ${NATIVE_DOT_TRANSCRIPT} :is(.messaging-root.messaging-embedded, .thread-pane))`;
const dotComposerFade = `${NATIVE_DOT_TRANSCRIPT} [data-codex-composer-root] > .pointer-events-none:is([class^="transcriptBackdrop-"],[class*=" transcriptBackdrop-"])`;
export const NATIVE_DOT_COMPOSER_PAINT = `:is(${dotComposerFade}, ${dotComposerFade} > .pointer-events-none[aria-hidden="true"])`;
export const NATIVE_DOT_COMPOSER_INSET = `${NATIVE_DOT_TRANSCRIPT} .composer-wrap:has([data-codex-composer-root])`;
export const NATIVE_DOT_PROFILE_PAINT = `${MAIN_SURFACE_SELECTOR} [class~="group/orbit-profile"]:has(> [data-orbit-profile-trigger]) .isolate > span.pointer-events-none.absolute.bg-surface[aria-hidden="true"]`;
const profileTrigger = `${MAIN_SURFACE_SELECTOR} [data-orbit-profile-trigger][aria-expanded="true"]:not([data-app-shell-active-page="false"] *)`;
const editorDialog = '.codex-dialog[role="dialog"][data-state="open"]';
const editorOverlay = '.codex-dialog-overlay[data-state="open"]';
const characterOption = '[role="group"] > button[aria-pressed]';
export const NATIVE_DOT_EDITOR = `${editorDialog}:has(${characterOption})`;
export const NATIVE_DOT_EDITOR_SCRIM = `${editorOverlay}:has(${editorDialog} ${characterOption})`;
// The current character picker closes Activity before opening its own modal.
export const NATIVE_DOT_EDIT_ACTION = 'button[class~="group/edit-appearance"]';
const closedProfile = `${MAIN_SURFACE_SELECTOR} [class~="group/orbit-profile"] > [data-orbit-profile-trigger][aria-expanded="false"]:not([data-app-shell-active-page="false"] *)`;
const characterGrid = '.grid[role="group"][aria-label] > button[aria-pressed] ~ button[aria-pressed]';
const editingDot = `:is(:has(${profileTrigger}):has(${editorOverlay} ${editorDialog} ${characterOption}),:has(${closedProfile}):has(${MAIN_SURFACE_SELECTOR} [class~="group/orbit-profile"] ${NATIVE_DOT_EDIT_ACTION}):has(${editorOverlay} ${editorDialog} ${characterGrid}))`;
export const NATIVE_DOT_PAINT_SCOPE = `html${NATIVE_SECONDARY_PAINT_SCOPE}:is(:has(${NATIVE_SELECTED_DOT}),:has(${NATIVE_MODAL_SELECTED_DOT})${editingDot})`;
const dotBackground = `${NATIVE_DOT_PAINT_SCOPE} body`;
const dotEditor = `${NATIVE_DOT_PAINT_SCOPE}${editingDot} body`;
// Dot Activity uses the shared Summary surface in docked and popover layouts.
export const NATIVE_DOT_CUSTOMIZE = ':is([data-orbit-profile] [data-summary-panel-variant="dynamic-isle"], [data-summary-panel-variant="summary"]:is([data-dot-sidebar],[role="region"][id], [role="dialog"][id] *))[data-summary-panel-density]';
export const DOT_SETUP_MARKERS = '[data-dot-copy],[data-dot-computer-preview],[data-dot-greeting],#dot-connector-title,#dot-notifications-title,#orbit-introduction-title';
export const DOT_SETUP_LAYERS = `:is(div.isolate.h-full.w-full.overflow-hidden,section.h-full[aria-labelledby]):has(${DOT_SETUP_MARKERS})`;
const setupPaint = `:is(${DOT_SETUP_LAYERS},${DOT_SETUP_LAYERS} footer.bg-surface):not([role="dialog"] *,[popover] *)`;
export const SUMMARY_PANEL = '[data-summary-panel-variant="summary"][data-summary-panel-density]';
const dotBrowser = 'aside[data-app-shell-focus-area="right-panel"]';
export const NATIVE_DOT_BROWSER_BACKING = `${dotBrowser} [role="tabpanel"] .bg-surface.flex.size-full.flex-col:has(> [data-codex-cloud-computer])`;
const toolPaint = ':is(header.sticky,.pointer-events-none.sticky.bg-surface-elevated-secondary,.pointer-events-none.from-surface-elevated-secondary)';
export const SUMMARY_DECORATION = `${SUMMARY_PANEL} ${toolPaint}`;
export const NATIVE_DOT_TOOL_DECORATION = `:is(${NATIVE_DOT_CUSTOMIZE},${SUMMARY_PANEL}) ${toolPaint}`;
// Dot can open with no mounted file tree or workspace stylesheet.
export const NATIVE_DOT_BACKGROUND_CSS = `
html${NATIVE_SECONDARY_PAINT_SCOPE} body ${setupPaint},
${[NATIVE_DOT_TOP_FADE, NATIVE_DOT_BACKINGS, NATIVE_DOT_COMPOSER_PAINT, NATIVE_DOT_PROFILE_PAINT, NATIVE_DOT_BROWSER_BACKING, NATIVE_DOT_TOOL_DECORATION].flatMap(selector =>
  ['', '::before', '::after'].map(pseudo => `${dotBackground} ${selector}${pseudo}`)).join(',\n')} {
  background-color: transparent !important;
  background-image: none !important;
}
${dotBackground} ${NATIVE_DOT_PROFILE_PAINT} {
  --tw-shadow: 0 0 transparent !important;
}
${dotBackground} ${NATIVE_DOT_COMPOSER_INSET} {
  border-bottom-color: transparent !important;
}
${dotBackground} ${NATIVE_DOT_CUSTOMIZE},
${dotEditor} ${NATIVE_DOT_EDITOR} {
  background-color: rgba(16,17,20,var(--code-codex-mask-utility,.66)) !important;
  background-image: none !important;
}
${dotEditor} ${NATIVE_DOT_EDITOR_SCRIM} {
  background-color: transparent !important;
  background-image: none !important;
}
`;
const EDGE_SCROLL_LAYOUT = '[data-app-shell-main-content-layout="thread-edge-scroll"]';
export const CONVERSATION_TRANSPARENCY_SELECTOR =
  `:is([data-code-codex-ui-mask-active],${NATIVE_SECONDARY_PAINT_SCOPE})`;
export const NATIVE_CONVERSATION_TOP_FADE_SELECTOR = `${MAIN_SURFACE_SELECTOR} :is(
  ${NATIVE_SHELL_FADE},
  [class*="MainContentTopFade"],
  ${EDGE_SCROLL_LAYOUT} .pointer-events-none.absolute.top-0[class*="--app-shell-content-fade"]
)`;

// The backing can belong to the workspace or to each cached page.
// The latter paints its fill on ::before and its native outline on ::after.
const workspaceBacking = `html${NATIVE_SECONDARY_PAINT_SCOPE} :is(${NATIVE_WORKSPACE_SELECTOR},${NATIVE_WORKSPACE_SELECTOR} [data-app-shell-page-surface="true"]) > ${NATIVE_WORKSPACE_BACKING_SELECTOR}.pointer-events-none`;
export const NATIVE_WORKSPACE_BACKGROUND_CSS = `
${workspaceBacking}, ${workspaceBacking}::before {
  background: transparent !important;
}
${MASK_SCOPE} body ${NATIVE_PAGE_FRAME_SELECTOR} {
  background-image: none !important;
}
${MASK_SCOPE} body ${WRAPPED_TURN_CHANGE_ROW} {
  background-color: transparent !important;
}
${MASK_SCOPE} body ${WRAPPED_TURN_CHANGE_ROW}:hover {
  background-color: color-mix(in srgb,var(--color-background-primary-ghost-hover,rgba(128,128,128,.12)) 60%,transparent) !important;
}
${['', '::before', '::after'].map(pseudo => `html${CONVERSATION_TRANSPARENCY_SELECTOR} body ${NATIVE_CONVERSATION_TOP_FADE_SELECTOR}${pseudo}`).join(',\n')} {
  box-shadow: none !important;
  background-color: transparent !important;
  background-image: none !important;
}
html${NATIVE_SECONDARY_PAINT_SCOPE} body :is(${NATIVE_SECONDARY_STICKY_HEADER},
  ${legacySecondaryFade},${NATIVE_SECONDARY_CONTENT_BACKING}),
html${NATIVE_SECONDARY_PAINT_SCOPE} body ${NATIVE_SECONDARY_STICKY_HEADER}::before {
  background-color: transparent !important;
  background-image: none !important;
}
`;
