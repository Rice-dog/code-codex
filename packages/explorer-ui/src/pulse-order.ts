// Keep capture on the rail: the pressed button changes siblings while dragging.
export function sortableRail(rail:HTMLElement,save:(ids:string[])=>boolean){
 const buttons=()=>Array.from(rail.querySelectorAll<HTMLButtonElement>('button[data-profile]'));
 const commit=()=>save(buttons().map(b=>b.dataset.profile!));
 let cancel:(()=>void)|undefined;
 rail.ondragstart=()=>false;
 rail.onkeydown=e=>{
  if(!e.altKey||cancel||!['ArrowLeft','ArrowRight'].includes(e.key))return;
  const row=e.target as HTMLButtonElement;
  const left=e.key==='ArrowLeft',next=left?row.previousElementSibling:row.nextElementSibling;
  if(!next)return;
  e.preventDefault();
  if(left)next.before(row);else next.after(row);
  if(!commit()){if(left)next.after(row);else next.before(row);}
  row.focus();row.scrollIntoView({block:'nearest',inline:'nearest'});
 };
 rail.onpointerdown=e=>{
  const row=(e.target as Element).closest<HTMLButtonElement>('button[data-profile]');
  if(!row||!e.isPrimary||e.button!==0||cancel||rail.childElementCount<2)return;
  const scope=new AbortController(),{signal}=scope;
  const original=buttons().indexOf(row);
  const motion=!matchMedia('(prefers-reduced-motion:reduce)').matches;
  const slide={duration:210,easing:'cubic-bezier(.22,.8,.28,1)'};
  let x=e.clientX,y=e.clientY,frame=0,last=0,slot=original;
  let ghost:HTMLElement|undefined;
  function shift(to:number){
   const target=rail.children[to]!;
   const moved=motion?buttons().slice(Math.min(slot,to),Math.max(slot,to)+1).filter(b=>b!==row):[];
   // Reverse from the visible position, even halfway through a previous slide.
   const before=moved.map(b=>b.getBoundingClientRect().left);
   for(const b of moved)b.getAnimations().find(a=>a.id==='pulse-shift')?.cancel();
   if(slot<to)target.after(row!);else target.before(row!);
   slot=to;
   const offsets=moved.map((b,i)=>before[i]!-b.getBoundingClientRect().left);
   moved.forEach((b,i)=>b.animate({transform:['translateX('+offsets[i]+'px)','none']},{...slide,id:'pulse-shift'}));
  }
  function place(now:number){
   frame=0;
   const box=rail.getBoundingClientRect(),width=row!.getBoundingClientRect().width;
   const edge=Math.min(40,width/2);
   const speed=Math.min(1,Math.max(-1,(Math.max(0,x-box.right+edge)-Math.max(0,box.left+edge-x))/edge));
   const scroll=rail.scrollLeft;
   if(speed)rail.scrollLeft+=speed*Math.min(32,now-last)*.48;
   last=now;
   const index=Math.max(0,Math.min(rail.childElementCount-1,Math.floor((x-box.left+rail.scrollLeft)/width)));
   if(index!==slot)shift(index);
   ghost!.style.translate=x+'px '+y+'px';
   if(rail.scrollLeft!==scroll)frame=requestAnimationFrame(place);
  }
  const timer=window.setTimeout(()=>{
   rail.setPointerCapture(e.pointerId);
   rail.classList.add('sorting');
   ghost=row.querySelector<HTMLElement>('.avatar')!.cloneNode(true) as HTMLElement;
   ghost.classList.add('lifted');ghost.ariaHidden='true';
   rail.parentElement!.append(ghost);row.classList.add('slot');
   if(motion)ghost.animate({transform:['translate(-50%,-50%) scale(1)','translate(-50%,-60%) scale(1.12)']},{...slide,duration:140});
   last=performance.now();frame=requestAnimationFrame(place);
  },420);
  function finish(drop=false){
   clearTimeout(timer);cancelAnimationFrame(frame);scope.abort();cancel=undefined;
   if(!ghost)return;
   const start=motion&&drop?ghost.getBoundingClientRect():null;
   ghost.remove();row!.classList.remove('slot');
   if(rail.hasPointerCapture(e.pointerId))rail.releasePointerCapture(e.pointerId);
   if(slot!==original&&(!drop||!commit()))shift(original);
   rail.classList.remove('sorting');
   if(start){
    const face=row!.querySelector<HTMLElement>('.avatar')!,end=face.getBoundingClientRect();
    const dx=start.left-end.left+(start.width-end.width)/2,dy=start.top-end.top+(start.height-end.height)/2;
    face.animate({transform:['translate('+dx+'px,'+dy+'px) scale('+(start.width/end.width)+')','none']},slide);
   }
  }
  cancel=()=>finish();
  window.addEventListener('pointermove',m=>{
   if(m.pointerId!==e.pointerId)return;
   x=m.clientX;y=m.clientY;
   if(!ghost){if(Math.hypot(x-e.clientX,y-e.clientY)>7)finish();return;}
   if(!frame)frame=requestAnimationFrame(place);
  },{signal});
  window.addEventListener('pointerup',up=>{
   if(up.pointerId!==e.pointerId)return;
   if(ghost&&frame){cancelAnimationFrame(frame);place(performance.now());}
   finish(true);
  },{signal});
  window.addEventListener('pointercancel',cancel,{signal});
  window.addEventListener('blur',cancel,{signal});
  rail.addEventListener('lostpointercapture',cancel,{signal});
 };
 return {get active(){return !!cancel;},cancel:()=>cancel?.()};
}
