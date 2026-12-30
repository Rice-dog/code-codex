declare const __CODE_CODEX_VERSION__: string;
declare const __CODE_CODEX_BUILD_ID__: string;

export const UI_VERSION = __CODE_CODEX_VERSION__;
const UI_BUILD=typeof __CODE_CODEX_BUILD_ID__==='string'&&/^[a-f0-9]{12}$/.test(__CODE_CODEX_BUILD_ID__)?`-b${__CODE_CODEX_BUILD_ID__}`:'';
export const UI_TAG_SUFFIX = `v${UI_VERSION.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}${UI_BUILD}`;
