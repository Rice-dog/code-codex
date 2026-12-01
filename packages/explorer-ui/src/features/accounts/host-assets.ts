import {dispatcherRole,loadHostNamespace,validHostModulePath} from '../../../../../resources/account-host-capabilities.js';
import {rpcManagerService} from './rpc-observation';
import {runtimeEvent} from '../../runtime-events';
type Native=Record<string,any>;
export async function hostProfileQuotaRead(path:string,load:(path:string)=>Promise<Native>=path=>import(/* @vite-ignore */path)):Promise<unknown>{
 if(!validHostModulePath(path))throw Error('ACCOUNT_HOST_UNSUPPORTED: Invalid quota host profile.');
 return readHostQuota(await loadHostNamespace(path,load));
}
export async function consumeHostReset(client:Native,cardId:string,key:string,current:()=>boolean):Promise<{outcome:string}>{
 if(!current())throw Error('ACCOUNT_RESET_STALE: The primary account changed before confirmation. No redemption was sent.');
 const opts={
  requestBody:{credit_id:cardId,redeem_request_id:key},
  signal:AbortSignal.timeout(12000),
  assertRequestCurrent:()=>{if(!current())throw Error('The primary account session ended.');},
 };
 let result:unknown;
 try{result=await client.safePost('/wham/rate-limit-reset-credits/consume',opts);}
 catch(error){
  const detail=error as Native|undefined;
  runtimeEvent('accounts','account.assets','failed',{stage:'manual-reset-request',accountOrdinal:1,httpStatus:Number.isSafeInteger(detail?.status)?detail!.status:null,taskSent:false});
  throw Error('ACCOUNT_RESET_OUTCOME_UNKNOWN: The official reset result could not be confirmed.');
 }
 const code=result&&typeof result==='object'&&'code' in result?result.code:undefined;
 switch(code){
  case 'reset': return {outcome:'reset'};
  case 'already_redeemed': return {outcome:'alreadyRedeemed'};
  case 'nothing_to_reset': return {outcome:'nothingToReset'};
  case 'no_credit': return {outcome:'noCredit'};
  default: throw Error('ACCOUNT_RESET_OUTCOME_UNKNOWN: The official reset response was unrecognized.');
 }
}
const release=(value:Native|undefined)=>{try{value?.[Symbol.dispose as unknown as string]?.();}catch{}};
/** One read through the owned native manager, with the qualified legacy dispatcher as an alternative. */
export async function readHostQuota(namespace:Native,timeoutMs=30000):Promise<unknown>{
 const method='account/rateLimits/read',params={},service=rpcManagerService(namespace,['dup','open']);
 const started=performance.now();let stage='manager-open';
 const expired=()=>{runtimeEvent('accounts','account.quota','native-timeout',{stage,mutating:false,durationMs:Math.round(performance.now()-started),taskSent:false});return Error('ACCOUNT_USAGE_TIMEOUT: The native quota read timed out. Sign-in expiration was not inferred.');};
 if(typeof service?.open==='function'){
  let registry:Native|undefined,opened:Native|undefined,client:Native|undefined,ended=false,timer:ReturnType<typeof setTimeout>|undefined;
  try{
   registry=service.dup();opened=registry!.open('local');
   const operation=(async()=>{
    const ready=await opened;
    if(ended)return;
    if(ready?.status!=='ready'||typeof ready.manager?.sendRequest!=='function')throw Error('ACCOUNT_USAGE_HOST: The native account backend is not ready. No request was sent.');
    client=ready.manager.dup();
    stage='official-response';
    return client!.sendRequest(method,params,{timeoutMs});
   })();
   return await Promise.race([operation,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(expired()),timeoutMs);})]);
  }finally{ended=true;clearTimeout(timer);release(client);release(opened);release(registry);}
 }
 // Legacy hosts expose only the qualified dispatcher. Never fall back after dispatch.
 const dispatcher=dispatcherRole(namespace).value;
 if(typeof dispatcher?.subscribe!=='function'||typeof dispatcher.dispatchMessage!=='function')throw Error('ACCOUNT_USAGE_HOST: The qualified quota capability is unavailable.');
 const id='code-codex-quota-'+crypto.randomUUID();
 stage='dispatcher-response';
 return await new Promise((resolve,reject)=>{
  let unsubscribe:(()=>void)|undefined;
  const finish=()=>{clearTimeout(timer);unsubscribe?.();};
  const timer=setTimeout(()=>{finish();reject(expired());},timeoutMs);
  unsubscribe=dispatcher.subscribe('mcp-response',(event:Native)=>{if(event.message?.id!==id)return;finish();if(event.message.error)reject(Error('ACCOUNT_USAGE_UNAVAILABLE: The official quota read failed.'));else resolve(event.message.result);});
  try{dispatcher.dispatchMessage('mcp-request',{hostId:'local',request:{id,method,params},priority:'interactive',timeoutMs});}catch(error){finish();reject(error);}
 });
}
