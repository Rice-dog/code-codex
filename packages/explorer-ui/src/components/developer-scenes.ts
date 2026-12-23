import type { CodeCodexElement } from '../app/explorer-element';
import type { ApplicationDialog } from './application-dialog';
import { getBootstrapConfig } from '../bridge';
import { pluginDisplayName } from '../core/localization/plugin-names';
import { openReleaseNotes, openWelcomeFromMenu } from '../first-run-welcome';
import { parameterLanguage } from '../i18n';

export async function showDeveloperScenes(
  dialog: ApplicationDialog, previews: ReturnType<CodeCodexElement['developerPreviews']> | undefined,
  reveal: () => void, startTour: () => void
) {
  const tr = (zh: string, en: string) => parameterLanguage() === 'zh' ? zh : en;
  const panel = document.createElement('div');
  panel.className = 'scenes';
  panel.innerHTML = `<style>
    .scenes .row{display:flex;align-items:center;gap:10px;padding:11px 0}
    .scenes .row+.row{border-top:1px solid color-mix(in srgb,currentColor 10%,transparent)}
    .scenes .label{flex:1;font-weight:500}
    .scenes small{display:block;opacity:.65;font-weight:400}
    .scenes select{display:block;max-width:200px;margin-top:6px;font:inherit;color:inherit;background:var(--code-codex-dialog-surface);padding:4px 6px;border:1px solid var(--code-codex-dialog-border);border-radius:7px}
    .scenes button{min-width:0;min-height:30px;font-size:13px;padding:4px 14px;border:none;background:color-mix(in srgb,currentColor 7%,transparent)}
    .scenes button:enabled:hover{background:color-mix(in srgb,currentColor 13%,transparent)}
    .scenes button:disabled{opacity:.4;cursor:default}
    .scenes+footer{margin-top:10px}
  </style>`;
  let selected: (() => void) | undefined;
  function row(label: string, play?: () => void, reason?: string) {
    const line = document.createElement('div');
    line.className = 'row';
    const text = document.createElement('div');
    text.className = 'label';
    text.textContent = label;
    const button = document.createElement('button');
    button.textContent = tr('预览', 'Preview');
    button.setAttribute('aria-label', button.textContent + ' ' + label);
    button.disabled = !play;
    button.onclick = () => { selected = play; };
    if (!play && reason) text.appendChild(document.createElement('small')).textContent = reason;
    line.append(text, button);
    panel.append(line);
    return text;
  }
  const pulse = previews?.pulse;
  const unavailable = tr('请在对话中启用 X新闻', 'Enable X News in a conversation');
  row(tr('X新闻 · 新消息推送', 'X News · New post'), pulse?.news,
    pulse ? tr('近三天暂无缓存动态', 'No cached posts in the last three days') : unavailable);
  row(tr('X新闻 · 首次启用引导', 'X News · First use'), pulse?.guide, unavailable);
  const market = tr('插件市场 · 新插件初见', 'Plugin market · First look');
  if (previews?.plugins.length) {
    const select = document.createElement('select');
    select.setAttribute('aria-label', tr('选择插件', 'Choose a plugin'));
    for (const id of previews.plugins) select.add(new Option(pluginDisplayName(id), id));
    if (previews.plugins.includes('pulse')) select.value = 'pulse';
    row(market, () => { reveal(); previews.firstLook(select.value); }).append(select);
  } else row(market, undefined, tr('请先打开文件树', 'Open the file tree first'));
  const image = getBootstrapConfig().welcomeBanner ?? '';
  row(tr('版本更新 · 本次更新', 'Release notes · Updated'), () => openReleaseNotes(image, true));
  row(tr('首次安装 · 欢迎界面', 'First launch · Welcome'), () => openWelcomeFromMenu(image, startTour));
  if (await dialog.actions(tr('开发者面板 · 场景预览', 'Developer panel · Scene previews'), panel)) selected?.();
}
