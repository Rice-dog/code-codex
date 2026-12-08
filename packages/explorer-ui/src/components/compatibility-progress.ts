import {t} from '../i18n';

const key = Symbol.for('code-codex:compatibility-progress:v1');
type Progress = (step: string) => void;

export function updateCompatibilityProgress(step: string): void {
  (Reflect.get(window, key) as Progress | undefined)?.(step);
}

export function showCompatibilityProgress(origin?: DOMRect) {
  const indicator = document.createElement('div');
  indicator.dataset.compatibilityProgress = '';
  indicator.setAttribute('role', 'status');
  const shadow = indicator.attachShadow({mode:'open'});
  shadow.innerHTML = `<style>
    :host{position:fixed;z-index:2147483647;top:42px;left:50%;translate:-50%;
      pointer-events:none;color:CanvasText;background:Canvas;border:1px solid color-mix(in srgb,CanvasText 15%,transparent);
      border-radius:999px;box-shadow:0 3px 16px #0002;padding:8px 14px;font:500 12px system-ui}
    .row{display:flex;align-items:center;gap:8px;white-space:nowrap}
    i{width:12px;height:12px;border:1.5px solid currentColor;border-right-color:transparent;border-radius:50%;
      animation:spin 800ms linear infinite}
    i.settled{animation:none;border:0;font-style:normal;text-align:center}
    @keyframes spin{to{rotate:360deg}}
    @media(prefers-reduced-motion:reduce){i{animation:none}}
  </style><span class="row"><i aria-hidden="true"></i><span></span></span>`;
  const label = shadow.querySelector('.row span')!;
  const icon = shadow.querySelector('i')!;
  const update = (step:string) => { label.textContent=t(step); };
  Reflect.set(window,key,update);
  update('compatibility.progressWaiting');
  document.body.append(indicator);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (origin && !reduced) {
    const target = indicator.getBoundingClientRect();
    const dx = origin.x + origin.width / 2 - target.x - target.width / 2;
    const dy = origin.y + origin.height / 2 - target.y - target.height / 2;
    indicator.animate([{transform:`translate(${dx}px,${dy}px) scale(1.45)`,opacity:.55},
      {transform:'translate(0,0) scale(1)',opacity:1}], {duration:430,easing:'cubic-bezier(.2,.8,.2,1)'});
  }
  const remove = () => {
    if (Reflect.get(window,key)===update) Reflect.deleteProperty(window,key);
    indicator.remove();
    window.removeEventListener('pagehide',remove);
  };
  window.addEventListener('pagehide',remove,{once:true});
  return (outcome:'complete'|'pending'|'error') => {
    icon.classList.add('settled');
    icon.textContent = outcome==='complete'?'✓':outcome==='error'?'!':'–';
    update(outcome==='complete'?'compatibility.progressDone':outcome==='error'?'compatibility.progressError':'compatibility.progressPending');
    const animation = indicator.animate(reduced ? [{opacity:1},{opacity:1}] :
      [{opacity:1},{opacity:.6},{opacity:1},{opacity:.64},{opacity:1},{opacity:0}], {duration:2200,fill:'forwards'});
    void animation.finished.then(remove,remove);
  };
}
