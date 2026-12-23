import type {Post} from './pulse-feed';

export type Target='zh'|'en';
type Model={translate(text:string):Promise<string>,destroy():void};
type Factory={create(options:{sourceLanguage:string,targetLanguage:string,signal:AbortSignal}):Promise<Model>};

export function texts(posts:Post[]){
 return posts.flatMap(p=>p.quote?[p,p.quote]:[p]);
}

function source(p:Post){
 const plain=p.text.replace(/https?:\/\/\S+|@\w+/g,'');
 if(!/\p{L}/u.test(plain))return '';
 if(p.lang&&p.lang!=='und'&&p.lang!=='zxx')return p.lang.split('-')[0]!;
 // Earlier cached posts have no X language hint.
 return /[\u3040-\u30ff]/u.test(plain)?'ja':/\p{Script=Han}/u.test(plain)?'zh':/[가-힣]/u.test(plain)?'ko':'en';
}

export function translator(){
 const api=(window as Window&{Translator?:Factory}).Translator;
 const models=new Map<string,Promise<Model>>();
 const controller=new AbortController();
 function model(from:string,to:Target){
  const key=from+':'+to;
  let current=models.get(key);
  if(!current&&api){
   current=api.create({sourceLanguage:from,targetLanguage:to,signal:controller.signal});
   models.set(key,current);
   current.catch(()=>models.delete(key));
  }
  return current;
 }
 return {
  prime(to:Target){model(to==='zh'?'en':'zh',to);},
  async translate(posts:Post[],to:Target,active:()=>boolean){
   const results=new Map<string,string>();
   let complete=true;
   const groups=new Map<string,Post[]>();
   for(const p of texts(posts)){
    if(p.translations?.[to])continue;
    const from=source(p);
    if(!from||from===to)continue;
    const group=groups.get(from)??[];
    group.push(p);groups.set(from,group);
   }
   // Request models before the first await so the toolbar click can authorize creation.
   await Promise.all([...groups].map(async([from,items])=>{
    const engine=await model(from,to)?.catch(()=>undefined);
    if(!engine){complete=false;return;}
    for(const p of items){
     if(!active()){complete=false;break;}
     if(results.has(p.id))continue;
     try{
      const text=await engine.translate(p.text);
      if(text.trim())results.set(p.id,text);else complete=false;
     }catch{complete=false;}
    }
   }));
   return {result:results,complete};
  },
  close(){
   controller.abort();
   for(const engine of models.values())void engine.then(t=>t.destroy(),()=>{});
   models.clear();
  }
 };
}
