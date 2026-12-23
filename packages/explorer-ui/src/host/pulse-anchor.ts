import {activePageElements,NATIVE_FIXED_TITLEBAR_SELECTOR} from '../adapters/codex-26.715';

export const SHARE_SELECTOR='button:is([aria-label="Share"],[aria-label="分享"],[data-testid="share-button"])';
export const PULSE_ENABLED='code-codex:pulse-enabled:v1';
export function shareAnchor(doc:Document){
 const buttons=activePageElements<HTMLButtonElement>(doc,
  `:is([data-app-shell-header-toolbar],${NATIVE_FIXED_TITLEBAR_SELECTOR},header) ${SHARE_SELECTOR}`)
  .filter(b=>b.offsetWidth>0 && b.checkVisibility({checkVisibilityCSS:true}));
 return buttons.length===1 ? buttons[0] : undefined;
}

// React can insert or replace Share alone without a page transition.
export function observeShareAnchor(attach:()=>void){
 const observer=new MutationObserver(records=>{
  for(const record of records){
   if(record.type==='attributes')return attach();
   for(const node of [...record.addedNodes,...record.removedNodes]){
    if(node instanceof Element&&(node.matches(SHARE_SELECTOR)||node.querySelector(SHARE_SELECTOR)))return attach();
   }
  }
 });
 observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['data-app-shell-active-page']});
 return observer;
}
