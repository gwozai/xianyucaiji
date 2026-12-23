// Only these non-sensitive fields may cross the device boundary.
const FishConfig=(()=>{
  const defaults={mode:'full',startPage:1,pages:5,delayMs:3000,concurrentCount:2,
    collectDetail:true,related:false,relatedCount:5,exportType:'archive'};
  const fields=Object.keys(defaults);
  const prefix='fishPref.';
  async function read(){
    const data=await chrome.storage.local.get(['fishSnapshot','last','fishAgent','fishSync',...fields.map(k=>prefix+k)]);
    const snapshot=data.fishSnapshot;
    const values={...defaults,...snapshot?.values}, changes={}, stamps={};
    // Old standalone jobs stored only a subset. Never infer preferences from a single-item job.
    const last=data.last;
    if(!snapshot&&last&&!last.prefVersion&&!last.item){
      if(last.pageCount>=1&&last.pageCount<=100){
        changes.pages=last.pageCount;
        changes.startPage=last.startPage||1;
      }
      if(last.delayMs>=500&&last.delayMs<=120000)changes.delayMs=last.delayMs;
      if(typeof last.collectDetail==='boolean')changes.collectDetail=last.collectDetail;
      if(Number.isInteger(last.relatedLimit)){
        changes.related=last.relatedLimit>0;
        if(last.relatedLimit>0)changes.relatedCount=last.relatedLimit;
      }
    }
    for(const k of fields){
      const edit=data[prefix+k];
      if(!edit)continue;
      stamps[k]=edit.stamp;
      if(snapshot?.stamps?.[k]!==edit.stamp)changes[k]=edit.value;
    }
    Object.assign(values,changes);
    return {values,changes,stamps,agent:data.fishAgent,status:data.fishSync};
  }
  function save(changes){
    const stamp=crypto.randomUUID();
    return chrome.storage.local.set(Object.fromEntries(Object.entries(changes).map(([k,value])=>[prefix+k,{value,stamp}])));
  }
  return {read,save,prefix,fields};
})();
