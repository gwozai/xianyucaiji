const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../outbox.js'),'utf8');
function worker(data,send){
  const chrome={storage:{local:{
    get:async k=>({[k]:data[k]}),getKeys:async()=>Object.keys(data),
    set:async obj=>Object.assign(data,obj),remove:async k=>delete data[k]
  },onChanged:{addListener(){}}}};
  return Function('chrome','deliverBatch',source+';return {enqueueResult,drainResults}')(chrome,send);
}
test('lost response survives worker restart with same delivery ID and device isolation',async()=>{
  const a={id:'test-a',returnResults:true,token:'secret-test'};
  const data={fishAgent:a};
  const sent=[];
  const w=worker(data,async t=>{sent.push(t.delivery);throw Error('offline')});
  await w.enqueueResult({deskId:a.id},{batchId:'batch',event:'product.saved'});
  await w.drainResults();
  const key=Object.keys(data).find(k=>k.startsWith('fishOut:'));
  assert(key);assert(!JSON.stringify(data[key]).includes(a.token));
  const next=worker(data,async t=>sent.push(t.delivery));
  data.fishAgent={...a,id:'other'};
  await next.drainResults(true);assert(data[key]);
  data.fishAgent=a;
  await next.drainResults(true);
  assert.equal(sent[0],sent.at(-1));assert(!data[key]);
});
test('blocked product holds batch completion without blocking unrelated batches',async()=>{
  const data={fishAgent:{id:'device',returnResults:true,token:'token'}};
  for(const [n,id] of ['a','a','b'].entries())data['fishOut:device:'+n]={delivery:String(n),result:{batchId:id}};
  const sent=[];
  await worker(data,async t=>{
    sent.push(t.delivery);
    if(t.delivery==='0')throw Object.assign(Error('large'),{status:413});
  }).drainResults();
  assert.deepEqual(sent,['0','2']);
  assert(data['fishOut:device:1']);
});
