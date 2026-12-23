// Only the service worker drains the queue. Store a snapshot, never an agent token.
// Preserve order within a device so completion follows all its product events.
let flushing,again=false,backoff=0;
async function enqueueResult(target,result){
  if(!target.deskId)return deliverBatch(target,result);
  const delivery=crypto.randomUUID();
  const key='fishOut:'+target.deskId+':'+String(Date.now()).padStart(15,'0')+':'+(result.event==='batch.completed'?1:0)+':'+delivery;
  await chrome.storage.local.set({[key]:{delivery,result}});
  drainResults();
  return 202;
}
function drainResults(force=false){
  if(force)backoff=0;
  if(flushing){again=true;return flushing}
  if(Date.now()<backoff)return;
  flushing=flushResults().catch(()=>{backoff=Date.now()+15000}).finally(()=>{
    flushing=null;
    if(again){again=false;drainResults()}
  });
  return flushing;
}
async function flushResults(){
  const store=chrome.storage.local;
  const {fishAgent:a}=await store.get('fishAgent');
  if(!a?.token||!a.returnResults)return;
  const keys=store.getKeys?await store.getKeys():Object.keys(await store.get(null));
  const list=keys.filter(k=>k.startsWith('fishOut:'+a.id+':')).sort();
  const blocked=new Set();
  for(const key of list){
    const entry=(await store.get(key))[key];
    if(!entry||blocked.has(entry.result.batchId))continue;
    try{
      await deliverBatch({deskId:a.id,delivery:entry.delivery},entry.result);
      await store.remove(key);
    }catch(e){
      backoff=Date.now()+15000;
      await store.set({fishDeliveryError:{id:a.id,message:e.message}});
      if(![400,413,422].includes(e.status))return;
      blocked.add(entry.result.batchId);
    }
  }
  if(!blocked.size)await store.remove('fishDeliveryError');
}
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area==='local'&&(changes.fishAgent||changes.fishSyncRequest))drainResults(true);
});
