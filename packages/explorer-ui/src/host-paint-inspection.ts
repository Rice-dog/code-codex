const isTransparent=(color:string)=>color==='transparent'||/rgba\([^)]*,\s*0(?:\.0+)?\)$/.test(color)||/\/\s*0(?:\.0+)?\s*\)$/.test(color);

// Shared read-only paint inspection. Targets are supplied by each surface contract.
export function unexpectedPaint(nodes:Iterable<Element>,includeBottomBorder=false,includeShadow=false):string[]{
 const painted:string[]=[];
 for(const node of new Set(nodes))for(const pseudo of [null,'::before','::after']){
  const s=node.ownerDocument.defaultView!.getComputedStyle(node,pseudo);
  if(s.display==='none'||s.visibility==='hidden'||Number(s.opacity)===0||(pseudo&&(s.content==='none'||s.content==='normal')))continue;
  const element=`${node.tagName.toLowerCase()}${pseudo??''}`;
  if(s.backgroundImage!=='none'||!isTransparent(s.backgroundColor))painted.push(`${element}: ${s.backgroundColor}; ${s.backgroundImage}`);
  if(includeShadow&&s.boxShadow!=='none')painted.push(`${element}: shadow ${s.boxShadow}`);
  if(includeBottomBorder&&parseFloat(s.borderBottomWidth)>0&&!isTransparent(s.borderBottomColor)) {
   painted.push(`${element}: bottom border ${s.borderBottomWidth} ${s.borderBottomColor}`);
  }
 }
 return painted;
}
