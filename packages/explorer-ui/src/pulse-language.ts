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
 if(p.lang&&p.lang!=='und'&&p.lang!=='zxx'&&p.lang!=='qst')return p.lang.split('-')[0]!;
 // Earlier cached posts have no X language hint.
 return /[\u3040-\u30ff]/u.test(plain)?'ja':/\p{Script=Han}/u.test(plain)?'zh':/[가-힣]/u.test(plain)?'ko':'en';
}

export type TranslationLog=(outcome:string,details:Record<string,unknown>)=>void;

export function translator(log?:TranslationLog){
 const api=(window as Window&{Translator?:Factory}).Translator;
 const models=new Map<string,Promise<Model|undefined>>();
 const controller=new AbortController();
 const failures=new Map<string,string>();
 function model(from:string,to:Target){
  const key=from+':'+to;
  const current=models.get(key);
  if(current)return current;
  if(!api){
   if(!failures.has(key))log?.('unavailable',{key,stage:'api'});
   failures.set(key,'unavailable');
   return;
  }
  const started=performance.now();
  const next=api.create({sourceLanguage:from,targetLanguage:to,signal:controller.signal}).then(engine=>{
   failures.delete(key);
   log?.('ready',{key,elapsedMs:Math.round(performance.now()-started)});
   return engine;
  },(e:Error)=>{
   models.delete(key);
   if(!controller.signal.aborted&&failures.get(key)!==e.name){
    failures.set(key,e.name);
    log?.('failed',{key,stage:'create',error:e.name,gesture:navigator.userActivation.isActive});
   }
   return undefined;
  });
  models.set(key,next);
  return next;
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
    const key=from+':'+to;
    let session=model(from,to);
    let engine=await session;
    let recovered=false;
    for(const p of items){
     if(results.has(p.id))continue;
     while(true){
      if(!engine||!active()){complete=false;return;}
      try{
       const text=await engine.translate(p.text);
       if(text.trim())results.set(p.id,text);else complete=false;
       break;
      }catch(e){
       if(!active())return;
       // Concurrent feeds share one replacement, even when destroying the old model cancels a call.
       if(models.get(key)===session){
        const error=(e as Error).name;
        if(error!=='UnknownError'){
         log?.('failed',{key,stage:'translate',error});complete=false;break;
        }
        models.delete(key);
        engine.destroy();
        log?.(recovered?'failed':'recovering',{key,stage:'translate',error});
        if(!recovered)model(from,to);
       }
       if(recovered){complete=false;return;}
       recovered=true;
       session=models.get(key);
       engine=await session;
      }
     }
    }
   }));
   return {result:results,complete};
  },
  close(){
   controller.abort();
   for(const engine of models.values())void engine.then(t=>t?.destroy(),()=>{});
   models.clear();
  }
 };
}
