import { ApplicationDialog } from './components/application-dialog';
import { getLocale, subscribeLanguage, t } from './i18n';
import { recordCaughtRuntimeError } from './runtime-operations';

const key = Symbol.for('code-codex:problem-feedback:v1');
const owner = window as unknown as Record<symbol, (() => void) | undefined>;
type Request = <T>(method: string, params: Record<string, unknown>) => Promise<T>;
type Progress =
  | { phase: 'authorize'; code: string; waitMs: number }
  | { phase: 'submit'; waitMs: number }
  | { phase: 'done'; number: number };

function readProgress(value: Progress): Progress {
  if (value?.phase === 'done' && Number.isSafeInteger(value.number) && value.number > 0) return value;
  if ((value?.phase === 'submit' || (value?.phase === 'authorize' && typeof value.code === 'string'))
      && Number.isFinite(value.waitMs) && value.waitMs > 0) return value;
  throw new Error('The feedback status is unavailable.');
}

const stages = ['login', 'authorize', 'submit', 'done'];
const css = `
  .feedback-permissions{margin-top:14px;padding:10px 12px;border-radius:8px;background:light-dark(#f2f4f7,#2b2d31)}
  .feedback-permissions strong{display:block;margin-bottom:2px}
  .feedback-steps{list-style:none;margin:16px 0 0;padding:0;counter-reset:feedback}
  .feedback-step{position:relative;display:grid;grid-template-columns:25px minmax(0,1fr);gap:0 10px;padding-bottom:12px;counter-increment:feedback}
  .feedback-step:last-child{padding-bottom:0}
  .feedback-step:not(:last-child)::after{content:'';position:absolute;left:12px;top:28px;bottom:2px;width:1px;background:light-dark(#dde1e7,#494d55)}
  .feedback-number{display:grid;place-items:center;inline-size:25px;block-size:25px;border-radius:50%;background:light-dark(#f2f4f7,#2b2d31);font-size:12px}
  .feedback-number::before{content:counter(feedback)}
  .feedback-step[aria-current] .feedback-number{background:light-dark(#edf5ff,#263c55);color:light-dark(#1258aa,#bddbff)}
  .feedback-step h3{margin:2px 0 0;font-size:14px;font-weight:600}
  .feedback-detail{grid-column:2;margin-top:3px;font-size:13px;color:light-dark(#505965,#bebfc5)}
  .feedback-thanks{margin-top:3px;color:var(--code-codex-dialog-text)}
  @media (prefers-reduced-motion:no-preference){
    .feedback-thanks{animation:feedback-thanks-in 200ms ease-out}
    @keyframes feedback-thanks-in{from{opacity:0}}
  }
  .feedback-action{display:grid;justify-items:center;gap:4px;margin-top:9px;text-align:center}
  .feedback-code{font:550 19px/1.35 Consolas,monospace;letter-spacing:.08em}
  .feedback-copy-status{min-height:1em}
  .feedback-error{margin-top:10px;font-size:13px}
  :host([data-workflow]) footer{gap:8px;margin-top:16px;padding-top:12px;border-top:1px solid light-dark(#dde1e7,#494d55)}
  :host([data-workflow]) button{min-height:40px;padding:6px 13px;border-radius:8px}
  :host([data-workflow]) [data-cancel]{font-weight:400}
  :host([data-workflow]) [data-accept]{font-weight:550}
  :host([data-workflow]) [hidden]{display:none}
`;

export function disposeProblemFeedback(): void {
  owner[key]?.();
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const end = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    signal.addEventListener('abort', end, { once: true });
  });
}

export async function openProblemFeedback(request: Request, codexVersion: string | undefined, flush: () => Promise<void>): Promise<void> {
  if (owner[key]) return;
  const dialog = new ApplicationDialog();
  const controller = new AbortController();
  const { signal } = controller;
  let session: string | undefined;
  const dispose = () => {
    if (signal.aborted) return;
    controller.abort();
    dialog.dispose();
    if (owner[key] === dispose) delete owner[key];
    if (session) void request('explorer.feedback.cancel', { session }).catch(() => {});
  };
  owner[key] = dispose;

  const content = document.createElement('div');
  const action = (kind: string) => `<div class="feedback-action"><button type="button" data-${kind}></button><p class="feedback-copy-status" data-${kind}-status role="status"></p></div>`;
  content.innerHTML = `<div class="feedback-permissions"><strong data-permissions-title></strong><p data-permissions-text></p></div>
    <ol class="feedback-steps">${stages.map((stage, index) => `<li class="feedback-step" data-step="${stage}">
      <span class="feedback-number" aria-hidden="true"></span><h3></h3>
      <div class="feedback-detail" hidden><p class="feedback-note" role="status"></p>${index === 1 ? action('code') : index === 2 ? action('logs') : stage === 'done' ? '<p class="feedback-thanks"></p>' : ''}</div>
    </li>`).join('')}</ol><p class="feedback-error" role="alert" hidden></p>`;
  const code = content.querySelector<HTMLButtonElement>('[data-code]')!;
  code.className = 'feedback-code';
  const logs = content.querySelector<HTMLButtonElement>('[data-logs]')!;
  const error = content.querySelector<HTMLElement>('.feedback-error')!;
  const thanks = content.querySelector<HTMLElement>('.feedback-thanks')!;
  const steps = [...content.querySelectorAll<HTMLElement>('[data-step]')];
  let active = '';
  let issue = 0;
  let cancel: HTMLButtonElement | undefined;
  const render = () => {
    content.querySelector('[data-permissions-title]')!.textContent = t('feedback.permissions.title');
    content.querySelector('[data-permissions-text]')!.textContent = t('feedback.permissions.text');
    for (const [index, step] of steps.entries()) {
      const stage = stages[index]!;
      const current = stage === active;
      if (current) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
      step.querySelector('h3')!.textContent = t(`feedback.${stage}.title`);
      step.querySelector<HTMLElement>('.feedback-detail')!.hidden = !current;
      if (current) step.querySelector('.feedback-note')!.textContent = t(`feedback.${stage}.detail`, { issue });
    }
    code.setAttribute('aria-label', t('feedback.copyCode'));
    logs.textContent = t('feedback.copyLogs');
    if (active === 'done') {
      thanks.textContent = t('feedback.done.thanks');
      if (cancel) cancel.textContent = t('feedback.close');
    }
  };
  const copy = async (button: HTMLButtonElement, kind: string, read: () => Promise<string>) => {
    const status = content.querySelector<HTMLElement>(`[data-${kind}-status]`)!;
    button.disabled = true;
    try {
      const value = await read();
      if (!signal.aborted) {
        await navigator.clipboard.writeText(value);
        status.textContent = t('feedback.copied');
      }
    } catch (cause) {
      recordCaughtRuntimeError('copy feedback content', cause);
      status.textContent = 'Could not copy. Please try again.';
    } finally {
      button.disabled = false;
    }
  };
  code.addEventListener('click', () => void copy(code, 'code', async () => code.textContent ?? ''));
  logs.addEventListener('click', () => void copy(logs, 'logs', async () => {
    await flush();
    if (signal.aborted) return '';
    return (await request<{ text: string }>('explorer.feedback.logs', { session })).text;
  }));
  render();
  const selector = 'dialog[data-code-codex-application-dialog]';
  const existing = new Set(document.querySelectorAll(selector));
  const modalResult = dialog.confirm('menu.problemFeedback', 'feedback.description', 'feedback.open');
  // ApplicationDialog appends its own element synchronously. Extend only this
  // instance so the optional plugins retain their locked dialog implementation.
  const modal = [...document.querySelectorAll<HTMLDialogElement>(selector)].find(element => !existing.has(element));
  const host = modal?.querySelector<HTMLElement>('[data-code-codex-dialog-content]');
  const root = host?.shadowRoot;
  const message = root?.querySelector<HTMLElement>('#code-codex-confirm-message');
  const accept = root?.querySelector<HTMLButtonElement>('[data-accept]');
  cancel = root?.querySelector<HTMLButtonElement>('[data-cancel]') ?? undefined;
  if (!modal?.open || !host || !root || !message || !accept || !cancel) {
    dispose();
    return;
  }
  const cancelButton = cancel;
  host.dataset.workflow = '';
  modal.style.width = 'min(552px,calc(100vw - 32px))';
  const style = document.createElement('style');
  style.textContent = css;
  root.append(style);
  message.after(content);
  cancelButton.after(accept);
  const unsubscribe = subscribeLanguage(render);
  try {
    accept.addEventListener('click', event => {
        event.stopImmediatePropagation();
        if (accept.hidden || signal.aborted) return;
        accept.hidden = true;
        cancelButton.focus({ preventScroll: true });
        error.hidden = true;
        active = 'login';
        render();
        void (async () => {
          await flush();
          if (signal.aborted) return;
          session = crypto.randomUUID();
          let progress = readProgress(await request<Progress>('explorer.feedback.open', { session, codexVersion, language: getLocale() }));
          while (!signal.aborted) {
            if (progress.phase === 'authorize') code.textContent = progress.code;
            if (progress.phase === 'done') issue = progress.number;
            active = progress.phase;
            render();
            if (progress.phase === 'done') return;
            await wait(progress.waitMs, signal);
            if (signal.aborted) return;
            progress = readProgress(await request<Progress>('explorer.feedback.status', { session, language: getLocale() }));
          }
        })().catch(cause => {
          if (signal.aborted) return;
          recordCaughtRuntimeError('GitHub feedback workflow', cause);
          error.textContent = cause instanceof Error ? cause.message : 'GitHub feedback could not continue.';
          error.hidden = false;
          if (active !== 'submit') accept.hidden = false;
        });
    }, { capture: true, signal });
    await modalResult;
  } finally {
    unsubscribe();
    dispose();
  }
}
