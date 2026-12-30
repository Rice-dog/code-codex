import {parameterLanguage, subscribeLanguage} from '../i18n';
import {pluginDisplayName} from '../core/localization/plugin-names';

type Guide = {id:string; preview?:boolean; target:()=>HTMLElement|null; hint:()=>string};

export class FirstEnableGuide {
 private pending:Guide|undefined;
 private active:{target:HTMLElement; close:()=>void; render:()=>void}|undefined;

 constructor(private market:HTMLElement){}

 request(guide:Guide){
  this.dismiss();
  this.pending=guide;
  this.sync();
 }

 dismiss(id?:string){
  if(id && this.pending?.id!==id)return;
  this.active?.close();
  this.active=undefined;
  this.pending=undefined;
 }

 sync=()=>{
  const guide=this.pending;
  if(!guide)return;
  if(!this.market.hidden){
   if(this.active)this.dismiss();
   return;
  }
  const target=guide.target();
  if(this.active){
   if(this.active.target!==target)this.dismiss(); else this.active.render();
   return;
  }
  if(!target?.checkVisibility({checkVisibilityCSS:true}))return;
  const key='code-codex:first-enable:'+guide.id;
  if(!guide.preview&&localStorage.getItem(key))return this.dismiss();

  const tip=document.createElement('button');
  tip.type='button';
  tip.className='first-enable-guide';
  tip.popover='manual';
  tip.innerHTML='<i aria-hidden="true"></i><strong></strong><span></span>';
  const render=()=>{
   const name=pluginDisplayName(guide.id);
   tip.querySelector('strong')!.textContent=parameterLanguage()==='zh'?name+'已启用':name+' enabled';
   tip.querySelector('span')!.textContent=guide.hint();
   const rect=target.getBoundingClientRect();
   const center=rect.left+rect.width/2;
   const left=Math.max(10,Math.min(center-tip.offsetWidth/2,innerWidth-tip.offsetWidth-10));
   tip.style.left=left+'px';
   tip.style.top=rect.bottom+9+'px';
   tip.style.setProperty('--point',center-left-1+'px');
   tip.style.setProperty('--ring-y',-rect.height/2-10+'px');
  };
  this.market.after(tip);
  tip.showPopover();
  render();
  if(!guide.preview)localStorage.setItem(key,'1');
  const unsubscribe=subscribeLanguage(render);
  const fade=matchMedia('(prefers-reduced-motion: reduce)').matches?0:180;
  const lifetime=tip.animate([{opacity:1},{opacity:0}],{delay:6000,duration:fade,fill:'forwards'});
  const close=()=>this.dismiss();
  lifetime.onfinish=close;
  const hover=()=>lifetime.pause();
  const leave=()=>lifetime.play();
  target.addEventListener('click',close);
  target.addEventListener('pointerenter',hover);
  target.addEventListener('pointerleave',leave);
  tip.onpointerenter=hover;
  tip.onpointerleave=leave;
  tip.onclick=()=>target.click();
  window.addEventListener('resize',render);
  this.active={target,render,close:()=>{
   lifetime.cancel();
   unsubscribe();
   target.removeEventListener('click',close);
   target.removeEventListener('pointerenter',hover);
   target.removeEventListener('pointerleave',leave);
   window.removeEventListener('resize',render);
   tip.remove();
  }};
 };
}
