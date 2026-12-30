import type { RendererAdapter } from "./contract";

const THREAD_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;
const TEMPORARY_LOCAL_THREAD_PREFIX = "local:client-new-thread:";
export const ACTIVE_THREAD_MARKER_SELECTOR = '[data-app-action-sidebar-thread-active="true"]';
export const ACTIVE_LOCAL_THREAD_SELECTOR = '[data-app-action-sidebar-thread-id][data-app-action-sidebar-thread-active="true"]';
export const COMPOSER_THREAD_SELECTOR = "[data-above-composer-conversation-id]";
export const RESPONSE_THREAD_SELECTOR = "[data-response-annotation-conversation]";
export const RIGHT_PANEL_SELECTOR = '[data-app-shell-focus-area="right-panel"]';
export const MAIN_SURFACE_SELECTOR = 'main:is(.main-surface, [data-app-shell-main-surface="default"])';
export const SPLIT_MAIN_VIEW_SELECTOR = '[data-app-shell-workspace-layout="split"][data-app-shell-right-panel-full-width="false"]';
export const SPLIT_MAIN_FRAME_SELECTOR = ':is([class*="MainContentFrame-"],[class*="MainContentFrame_"],div:has([data-app-shell-focus-area="main"]))';

/** Codex keeps inactive pages mounted from 26.928 onward. They are not
 * competing renderers, thread signals, or mount targets. Older shells have
 * no active-page marker and keep their existing qualification rules. */
export function activePageElements<T extends Element = Element>(root: ParentNode, selector: string): T[] {
  return [...root.querySelectorAll<T>(selector)]
    .filter((element) => !element.closest('[data-app-shell-active-page="false"]'));
}

/**
 * Return the app-shell ancestor that owns exactly one conversation surface and
 * one direct left task rail. Older Codex builds put the rail beside `main`
 * directly; later legacy builds wrap `main` once. Codex 26.924 uses a
 * separate workspace row, qualified by `qualifiedWorkspaceRowForMain` below.
 * Only the parent and grandparent are accepted here so an unrelated aside
 * cannot qualify a page.
 */
export function qualifiedAppShellForMain(
  main: Element,
  root: ParentNode = document,
): Element | null {
  if (!root.querySelector("[data-app-shell-sidebar-trigger]")) return null;
  const mainParent = main.parentElement;
  let shell = mainParent;
  for (let depth = 0; shell && depth < 5; depth += 1, shell = shell.parentElement) {
    if (shell !== mainParent && shell !== mainParent?.parentElement) continue;
    const directRails = [...shell.children].filter((child) => child.matches("aside.app-shell-left-panel"));
    if (directRails.length !== 1) continue;
    const surfaces = activePageElements(shell, MAIN_SURFACE_SELECTOR);
    if (surfaces.length === 1 && surfaces[0] === main) return shell;
  }
  return null;
}

/** Resolve the bounded native flex owner, including shells with one explicit
 * workspace container between the outer row and its rail/page children. */
export function qualifiedWorkspaceRowForMain(
  main: Element,
  root: ParentNode = document,
): { row: Element; workspace: Element } | null {
  if (!root.querySelector("[data-app-shell-sidebar-trigger]")) return null;
  const outerRow = main.closest('[data-app-shell-workspace-row="true"]');
  if (!outerRow || main.closest('[data-app-shell-active-page="false"]') ||
    activePageElements(outerRow, MAIN_SURFACE_SELECTOR).length !== 1 ||
    outerRow.querySelectorAll("aside.app-shell-left-panel").length !== 1) return null;
  let row = outerRow;
  const outerChildren = [...outerRow.children];
  if (!outerChildren.some((child) => child.matches("aside.app-shell-left-panel"))) {
    const containers = outerChildren.filter((child) => child.matches('[data-app-shell-workspace="true"]'));
    if (containers.length !== 1 || !containers[0]!.contains(main)) return null;
    row = containers[0]!;
  }
  const children = [...row.children];
  const rails = children.filter((child) => child.matches("aside.app-shell-left-panel"));
  // The Workspace can be nested inside a direct row child. Use the unique
  // child that owns `main`, not a conditional tab attribute or CSS class.
  const workspaces = children.filter((child) => child.contains(main));
  if (rails.length !== 1 || workspaces.length !== 1) return null;
  const workspace = workspaces[0]!;
  if (activePageElements(workspace, MAIN_SURFACE_SELECTOR).length !== 1 ||
    !workspace.contains(main) || children.indexOf(rails[0]!) >= children.indexOf(workspace)) return null;
  const wrapper = main.parentElement;
  const historySurface = main.matches('[data-app-shell-main-surface="default"][data-codex-history-swipe-page="true"]')
    && wrapper?.matches('div.contents');
  if (!wrapper?.className.includes("MainContentClip") && !historySurface) return null;
  return { row, workspace };
}

export function plausibleThreadId(value: unknown): value is string {
  return typeof value === "string" && THREAD_PATTERN.test(value);
}

export function isTemporaryLocalThreadAlias(value: unknown): value is string {
  return typeof value === "string" &&
    value.startsWith(TEMPORARY_LOCAL_THREAD_PREFIX) &&
    plausibleThreadId(value.slice(TEMPORARY_LOCAL_THREAD_PREFIX.length));
}

function verifiedActiveLocalThreadIds(root: ParentNode): string[] | null {
  const activeElements = activePageElements(root, ACTIVE_THREAD_MARKER_SELECTOR)
    .filter((element) => !element.closest('[inert],[aria-hidden="true"]'));
  if (!activeElements.length) return null;
  const values = activeElements.map((element) => {
    const encoded = element.getAttribute("data-app-action-sidebar-thread-id");
    if (
      element.getAttribute("data-app-action-sidebar-thread-host-id") !== "local" ||
      element.getAttribute("data-app-action-sidebar-thread-kind") !== "local" ||
      !encoded
    ) {
      return null;
    }
    return encoded;
  });
  return values.some((value) => value === null) ? null : values as string[];
}

export function activeLocalThreadId(root: ParentNode = document): string | null {
  const encodedIds = verifiedActiveLocalThreadIds(root);
  if (!encodedIds) return null;
  const values = encodedIds.map((encoded) => {
    if (!encoded.startsWith("local:")) return null;
    const stripped = encoded.slice("local:".length);
    return plausibleThreadId(stripped) ? stripped : null;
  });
  if (values.some((value) => value === null)) return null;
  const distinct = [...new Set(values as string[])];
  return distinct.length === 1 ? distinct[0] ?? null : null;
}

export function activeLocalThreadUsesTemporaryAlias(root: ParentNode = document): boolean {
  const encodedIds = verifiedActiveLocalThreadIds(root);
  if (!encodedIds || encodedIds.some((value) => !isTemporaryLocalThreadAlias(value))) return false;
  return new Set(encodedIds).size === 1;
}

export function annotationConsensusThreadId(
  root: ParentNode = document,
  allowMissingResponses = false,
): string | null {
  const composer = activePageElements(root, COMPOSER_THREAD_SELECTOR)
    .map((element) => element.getAttribute("data-above-composer-conversation-id"));
  const responses = activePageElements(root, RESPONSE_THREAD_SELECTOR)
    .map((element) => element.getAttribute("data-response-annotation-conversation"));
  if (composer.some((value) => !plausibleThreadId(value)) || responses.some((value) => !plausibleThreadId(value))) return null;
  if (composer.length !== 1 || (!allowMissingResponses && responses.length === 0)) return null;
  const composerIds = [...new Set(composer as string[])];
  const responseIds = [...new Set(responses as string[])];
  if (responseIds.length > 1) return null;
  if (responseIds.length === 1 && composerIds[0] !== responseIds[0]) return null;
  return composerIds[0] ?? null;
}

export const codex26715Adapter: RendererAdapter = Object.freeze({
  id: "codex-runtime-qualified",
  supportsVersion: (_version: string) => true,
  qualifiesRenderer: (root: ParentNode = document) => {
    const mains = activePageElements(root, MAIN_SURFACE_SELECTOR);
    const main = mains.length === 1 ? mains[0] : undefined;
    return Boolean(main && (qualifiedAppShellForMain(main, root) || qualifiedWorkspaceRowForMain(main, root)));
  },
  activeThreadId: (root: ParentNode = document) => {
    if (activePageElements(root, ACTIVE_THREAD_MARKER_SELECTOR).length) {
      return activeLocalThreadId(root) ??
        (activeLocalThreadUsesTemporaryAlias(root) ? annotationConsensusThreadId(root, true) : null);
    }
    return annotationConsensusThreadId(root);
  },
});
export const NATIVE_FIXED_TITLEBAR_SELECTOR = ':is(header:has([data-app-shell-titlebar-content]),header[data-app-shell-titlebar="true"][data-pip-obstacle="app-shell-header"])';
