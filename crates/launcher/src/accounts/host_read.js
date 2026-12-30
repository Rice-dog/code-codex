// Select the transport before dispatch. An unanswered request is never sent
// again through a different channel.
function accountHostReadChannel(namespace, dispatcherExport) {
 const service=rpcManagerService(namespace,['dup','open']);
 if(service){
  return {name:'native-manager',async read(method,params,timeoutMs,deadline){
   let registry,opened,client;
   try{
    registry=service.dup();
    opened=registry.open('local');
    const ready=await deadline.call(()=>opened,{timeoutMs,code:'ACCOUNT_HOST_TIMEOUT'});
    if(ready?.status!=='ready'||typeof ready.manager?.dup!=='function')return {transport:true};
    client=ready.manager.dup();
    if(typeof client?.sendRequest!=='function')return {transport:true};
    const result=await deadline.call(()=>client.sendRequest(method,params,{timeoutMs}),{timeoutMs,code:'ACCOUNT_HOST_TIMEOUT'});
    return {message:{result}};
   }catch(error){
    return error?.message==='ACCOUNT_HOST_TIMEOUT'?{timeout:true,phase:client?'manager-request':'manager-open'}:{message:{error:error??{}}};
   }finally{
    for(const value of [client,opened,registry])value?.[Symbol.dispose]?.();
   }
  }};
 }
 const dispatcher=namespace[dispatcherExport];
 return {name:'legacy-dispatcher',read(method,params,timeoutMs){
  return new Promise(resolve=>{
   const id='code-codex-read-'+crypto.randomUUID();let unsubscribe,done=false;
   const finish=value=>{if(done)return;done=true;clearTimeout(timer);unsubscribe?.();resolve(value);};
   const timer=setTimeout(()=>finish({timeout:true,phase:'dispatcher-response'}),timeoutMs);
   try{
    unsubscribe=dispatcher.subscribe('mcp-response',event=>{if(event.message?.id===id)finish({message:event.message});});
    dispatcher.dispatchMessage('mcp-request',{hostId:'local',request:{id,method,params},priority:'interactive',timeoutMs});
   }catch{finish({transport:true});}
  });
 }};
}
