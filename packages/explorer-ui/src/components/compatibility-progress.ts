import {t,parameterLanguage} from '../i18n';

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
      width:max-content;pointer-events:none}
    .row{display:flex;align-items:center;gap:8px;box-sizing:border-box;min-height:32px;max-width:calc(100vw - 24px);
      padding:7px 14px;background:Canvas;color:CanvasText;border:1px solid color-mix(in srgb,CanvasText 10%,transparent);
      border-radius:18px;box-shadow:0 3px 12px #00000014;font:500 12px/18px system-ui}
    i{display:grid;place-items:center;flex:none;line-height:12px;width:12px;height:12px;border:1.5px solid currentColor;border-right-color:transparent;border-radius:50%;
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
  return (outcome:'complete'|'pending'|'error'|'skipped'|'unsaved',checked?:number,total?:number,reason?:string) => {
    icon.classList.add('settled');
    icon.textContent = outcome==='complete'?'✓':outcome==='error'||outcome==='unsaved'?'!':'–';
    const step={complete:'Done',pending:'Pending',error:'Error',skipped:'Skipped',unsaved:'Unsaved'}[outcome];
    label.textContent=t('compatibility.progress'+step);
    if(outcome==='pending' && reason){
      const zh=parameterLanguage()==='zh';
      const why=reason==='draft'?(zh?'有未绑定的草稿或附件':'Unbound draft or attachment')
        :reason==='focus'?(zh?'窗口失焦或有弹窗':'Window inactive or dialog open')
        :reason==='thread'?(zh?'侧栏没有可用本地对话':'No visible local chat')
        :reason==='workspace'?(zh?'工作区尚未就绪':'Workspace not ready')
        :reason.includes('preview')?(zh?'预览条件未满足':'Preview unavailable')
        :/market|hover/.test(reason)?(zh?'市场或预览图标不可用':'Market or icon unavailable')
        :reason.includes('dot')?(zh?'Dot 页面或控件未就绪':'Dot view or controls unavailable')
        :/setting|appearance/.test(reason)?(zh?'设置页或返回入口不可用':'Settings or return target unavailable')
        :(zh?'背景检测条件未满足':'Background unavailable');
      label.textContent+=' · '+why;
    }
    if(total)label.textContent+=' · '+checked+'/'+total;
    const duration=outcome==='complete'?5000:9000;
    const animation = indicator.animate([{opacity:1,offset:1-250/duration},{opacity:reduced?1:0}],
      {duration,fill:'forwards'});
    void animation.finished.then(remove,remove);
  };
}
