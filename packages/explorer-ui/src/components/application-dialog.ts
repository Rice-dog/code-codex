import { getLocale, subscribeLanguage, t } from '../i18n';
import { icons } from '../icons';
import type releaseNotes from '../release-notes.json';

type BannerDialog = { image: string } & (
  { kind: 'welcome'; consume: () => Promise<boolean>; onQuickTour: () => void }
  | { kind: 'release-notes'; version: string; notes: typeof releaseNotes | undefined }
);

/** App-owned modal: localized content, native focus isolation and cleanup. */
export class ApplicationDialog {
  private dialog: HTMLDialogElement | undefined;
  private finish: ((accepted: boolean) => void) | undefined;

  confirm(titleKey: string, messageKey: string, acceptKey = 'dialog.confirm'): Promise<boolean> {
    return this.open(titleKey, messageKey, acceptKey);
  }

  async confirmWithCheckbox(titleKey: string, messageKey: string, acceptKey: string, checkboxKey: string) {
    const choice = { label: checkboxKey, checked: false };
    const accepted = await this.open(titleKey, messageKey, acceptKey, undefined, choice);
    return { accepted, checked: accepted && choice.checked };
  }

  welcome(image: string, consume: () => Promise<boolean>, onQuickTour: () => void): Promise<boolean> {
    return this.open('welcome.title', 'welcome.description', 'welcome.start', { kind: 'welcome', image, consume, onQuickTour });
  }

  releaseNotes(image: string, version: string, notes: typeof releaseNotes | undefined, updated: boolean): Promise<boolean> {
    return this.open(updated ? 'releaseNotes.updated' : 'releaseNotes.title', 'releaseNotes.unavailable', '',
      { kind: 'release-notes', image, version, notes });
  }

  actions(title: string, content: HTMLElement): Promise<boolean> {
    return this.open(title, '', '', undefined, undefined, content);
  }

  private open(titleKey: string, messageKey: string, acceptKey: string,
    banner?: BannerDialog,
    choice?: { label: string; checked: boolean }, content?: HTMLElement): Promise<boolean> {
    this.dispose();
    const previous = document.activeElement;
    const dialog = document.createElement('dialog');
    this.dialog = dialog;
    dialog.dataset.codeCodexApplicationDialog = 'true';
    const container = document.createElement('div');
    container.dataset.codeCodexDialogContent = 'true';
    dialog.append(container);
    // Codex resets dialog margins to zero; never rely on UA auto-centering.
    dialog.style.cssText = 'position:fixed;inset:50% auto auto 50%;margin:0;transform:translate(-50%,-50%);max-height:calc(100dvh - 32px);overflow:auto;box-sizing:border-box;width:min(448px,calc(100vw - 32px));padding:20px;border:1px solid var(--code-codex-dialog-border);border-radius:9px;background:var(--code-codex-dialog-surface);color:var(--code-codex-dialog-text);box-shadow:0 2px 8px #00000012;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif';
    const welcome = banner?.kind === 'welcome' ? banner : undefined;
    const notes = banner?.kind === 'release-notes' ? banner : undefined;
    if (banner) {
      dialog.dataset.codeCodexBanner = 'true';
      if (welcome) {
        dialog.dataset.codeCodexWelcome = 'true';
        container.dataset.welcome = 'true';
      }
      else dialog.dataset.codeCodexReleaseNotes = 'true';
      dialog.style.cssText += ';width:min(480px,calc(100vw - 32px));border:0;border-radius:16px;padding:0;box-shadow:0 20px 25px -5px #0003';
      if (welcome) dialog.style.visibility = 'hidden';
      container.dataset.banner = banner.kind;
      const style = document.createElement('style');
      style.textContent = 'dialog[data-code-codex-banner]::backdrop{background:transparent;backdrop-filter:none}';
      dialog.append(style);
    }
    // Host tokens can disappear independently after an official update. Own a
    // paired palette so a missing surface can never produce white-on-white.
    const preference = window.matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      const html = document.documentElement;
      const explicitLight = html.dataset.theme === 'light' || html.classList.contains('light') || html.classList.contains('electron-light');
      const explicitDark = html.dataset.theme === 'dark' || html.classList.contains('dark') || html.classList.contains('electron-dark');
      const scheme = getComputedStyle(html).colorScheme.replace(/\bonly\b/g, '').trim();
      const dark = !explicitLight && (explicitDark || scheme === 'dark' || (scheme !== 'light' && preference.matches));
      const palette = dark
        ? { surface: '#202123', text: '#f5f5f5', border: '#62656a', action: '#f5f5f5', actionText: '#161616', focus: '#8ab4ff' }
        : { surface: '#ffffff', text: '#161616', border: '#767676', action: '#161616', actionText: '#ffffff', focus: '#0866d9' };
      dialog.style.colorScheme = dark ? 'dark' : 'light';
      for (const [name, value] of Object.entries(palette)) dialog.style.setProperty(`--code-codex-dialog-${name}`, value);
    };
    applyTheme();
    const themeObserver = new MutationObserver(applyTheme);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });
    preference.addEventListener('change', applyTheme);
    const root = container.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>
      :host{display:block;color:var(--code-codex-dialog-text)}
      h2{margin:0 0 12px;font-size:17px;font-weight:600;line-height:1.4}p{margin:0;white-space:pre-line;overflow-wrap:anywhere}
      footer{display:flex;justify-content:flex-end;gap:12px;margin-top:32px}
      .checkbox{display:flex;align-items:center;gap:8px;margin-top:16px;width:max-content;max-width:100%}
      .checkbox input{margin:0;accent-color:var(--code-codex-dialog-focus)}
      button{box-sizing:border-box;min-width:78px;min-height:34px;padding:6px 18px;border:1px solid var(--code-codex-dialog-border);border-radius:999px;background:var(--code-codex-dialog-surface);color:var(--code-codex-dialog-text);font:600 14px/20px -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;cursor:pointer}
      button[data-accept]{background:var(--code-codex-dialog-action);color:var(--code-codex-dialog-actionText);border-color:transparent}
      button:focus-visible{outline:2px solid var(--code-codex-dialog-focus);outline-offset:3px}
      :host([data-banner]){position:relative}
      :host([data-banner]) img{display:block;width:100%;height:214px;object-fit:cover}
      :host([data-banner]) h2{font-size:23px;line-height:1.25;margin:0 0 14px}
      :host([data-banner]) .content{padding:24px clamp(18px,5vw,32px) 30px;text-align:center}
      :host([data-banner="welcome"]) p{font-size:16px;line-height:1.45;opacity:.8}
      :host([data-banner="welcome"]) footer{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:16px}
      :host([data-banner="welcome"]) footer button{min-width:0;min-height:44px;padding-inline:8px}
      :host([data-banner]) button[data-cancel]{position:absolute;top:8px;right:8px;display:grid;place-items:center;width:44px;min-width:0;height:44px;padding:0;color:#fff;background:transparent;border:0}
      :host([data-banner]) button[data-cancel] svg{display:block;width:18px;height:18px;pointer-events:none}
      :host([data-banner]) button[data-cancel]:hover{background:#ffffff25}
      :host([data-banner="release-notes"]) button[data-cancel]{background:#e5e7eb26}
      :host([data-banner="release-notes"]) button[data-cancel]:hover{background:#e5e7eb40}
      :host([data-banner="release-notes"]) button[data-cancel] svg{fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round}
      :host([data-banner="release-notes"]) h2{margin-bottom:5px}
      .release-baseline{opacity:.78}
      .release-list{margin:16px 0 0;padding:0;list-style:none;text-align:start}
      .release-list li+li{margin-top:10px;padding-top:10px;border-top:1px solid color-mix(in srgb,currentColor 12%,transparent)}
      .release-list p{margin-top:2px;opacity:.82}
      @media(max-width:440px){:host([data-banner]) img{height:180px}}
    </style><h2 id="code-codex-confirm-title"></h2><p id="code-codex-confirm-message"></p><footer><button type="button" data-accept></button><button type="button" data-cancel autofocus></button></footer>`;
    const title = root.querySelector('h2')!;
    const message = root.querySelector('p')!;
    const accept = root.querySelector<HTMLButtonElement>('[data-accept]')!;
    const cancel = root.querySelector<HTMLButtonElement>('[data-cancel]')!;
    if (content) {
      message.replaceWith(content);
      accept.remove();
      content.addEventListener('click', event => {
        if ((event.target as Element).closest('button')) this.finish?.(true);
      });
    }
    const checkboxLabel = choice ? document.createElement('span') : undefined;
    if (choice && checkboxLabel) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.addEventListener('change', () => { choice.checked = input.checked; });
      label.className = 'checkbox';
      label.append(input, checkboxLabel);
      message.after(label);
    }
    let quickTour: HTMLButtonElement | undefined;
    const list = notes?.notes ? document.createElement('ul') : undefined;
    if (banner) {
      cancel.innerHTML = icons.close;
      const image = document.createElement('img');
      image.alt = '';
      image.src = banner.image;
      const content = document.createElement('div');
      content.className = 'content';
      const footer = accept.parentElement!;
      content.append(title, message);
      if (welcome) {
        quickTour = document.createElement('button');
        quickTour.type = 'button';
        quickTour.dataset.quickTour = 'true';
        footer.append(quickTour);
        content.append(footer);
      } else {
        footer.remove();
        if (list) {
          message.className = 'release-baseline';
          list.className = 'release-list';
          content.append(list);
        }
      }
      root.append(image, content, cancel);
    }
    const render = () => {
      const locale = getLocale();
      title.textContent = content ? titleKey : notes ? t(titleKey, { version: notes.version }) : t(titleKey);
      if (!content) message.textContent = notes?.notes ? t('releaseNotes.since', { version: notes.notes.previousVersion }) : t(messageKey);
      if (list && notes?.notes) {
        list.replaceChildren(...notes.notes[locale].map(([label, detail]) => {
          const item = document.createElement('li');
          const heading = document.createElement('strong');
          const copy = document.createElement('p');
          heading.textContent = label!;
          copy.textContent = detail!;
          item.append(heading, copy);
          return item;
        }));
      }
      dialog.setAttribute('aria-label', title.textContent);
      if (!content) dialog.setAttribute('aria-description', message.textContent);
      if (!notes && !content) accept.textContent = t(acceptKey);
      if (quickTour) quickTour.textContent = t('welcome.quickTour');
      if (banner) cancel.setAttribute('aria-label', t(notes ? 'releaseNotes.close' : 'welcome.close'));
      else cancel.textContent = t('dialog.cancel');
      if (choice && checkboxLabel) checkboxLabel.textContent = t(choice.label);
      dialog.lang = locale;
    };
    render();
    const unsubscribe = subscribeLanguage(render);
    document.body.append(dialog);
    return new Promise<boolean>(resolve => {
      let complete = false;
      const finish = (accepted: boolean) => {
        if (complete) return;
        complete = true;
        unsubscribe();
        themeObserver.disconnect();
        preference.removeEventListener('change', applyTheme);
        this.finish = undefined;
        this.dialog = undefined;
        if (dialog.open) dialog.close();
        dialog.remove();
        if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
        resolve(accepted);
      };
      this.finish = finish;
      accept.addEventListener('click', () => finish(true));
      quickTour?.addEventListener('click', () => {
        finish(true);
        welcome?.onQuickTour();
      });
      cancel.addEventListener('click', () => finish(false));
      dialog.addEventListener('cancel', event => { event.preventDefault(); finish(false); });
      dialog.addEventListener('close', () => finish(false));
      try {
        dialog.showModal();
        if (welcome) {
          void welcome.consume().then(consumed => {
            if (complete) return;
            if (!consumed) { finish(false); return; }
            dialog.style.visibility = '';
            cancel.focus({ preventScroll: true });
          }).catch(() => finish(false));
        } else cancel.focus();
      }
      catch { finish(false); }
    });
  }

  dispose(): void { this.finish?.(false); this.dialog?.remove(); this.dialog = undefined; }

  containsEvent(event: Event): boolean {
    return this.dialog !== undefined && event.composedPath().includes(this.dialog);
  }
}
