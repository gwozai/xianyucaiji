const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
function fixture(data={}){
  const chrome={storage:{local:{
    get:async keys=>Object.fromEntries(keys.map(k=>[k,data[k]])),
    set:async changes=>Object.assign(data,changes)
  }}};
  const config=Function('chrome',fs.readFileSync(require.resolve('../config.js'),'utf8')+';return FishConfig;')(chrome);
  return {data,config};
}
test('A new browser does not upload its UI defaults',async()=>{
  const {config}=fixture();
  assert.deepEqual((await config.read()).changes,{});
});
test('Migrate legacy list settings without sending the source, credentials or job',async()=>{
  const {config}=fixture({last:{startPage:2,pageCount:7,keyword:'local',delayMs:1500,relatedLimit:0},fishAgent:{token:'local'}});
  assert.deepEqual((await config.read()).changes,{startPage:2,pages:7,delayMs:1500,related:false});
});
test('An older acknowledgment cannot clear a later edit; pulled settings are not pushed back',async()=>{
  const {config,data}=fixture();
  await config.save({collectDetail:false,mode:'incremental'});
  const first=await config.read();
  assert.equal(first.changes.collectDetail,false);
  await config.save({mode:'full'});
  data.fishSnapshot={values:{...first.values,pages:7},stamps:first.stamps};
  const next=await config.read();
  assert.deepEqual(next.changes,{mode:'full'});
  assert.equal(next.values.pages,7);
  data.fishSnapshot={values:{...next.values,mode:'incremental'},stamps:next.stamps};
  assert.deepEqual((await config.read()).changes,{});
  assert.equal((await config.read()).values.mode,'incremental');
});
