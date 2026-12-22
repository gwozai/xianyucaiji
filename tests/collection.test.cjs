const test = require('node:test');
const assert = require('node:assert/strict');
require('../collection.js');
const {run, read, productId, endpoint} = Collection;
const options = {keyword: '示例', collectDetail: true, pageCount: 2, concurrentCount: 2, mode: 'incremental'};
const item = id => ({url: 'https://www.goofish.com/item?id=' + id, coverImage: ''});
function fixture() {
  const data = {};
  return {
    store: {
      async get(keys) { return structuredClone(Object.fromEntries([keys].flat().map(k => [k, data[k]]))); },
      async set(patch) { Object.assign(data, structuredClone(patch)); }
    },
    progress() {},
    async *scan() {
      yield {page: 1, links: [item('1234567890123456789'), item('2')]};
      yield {page: 2, links: [item('2&tracking=b'), item('3')]};
    },
    async detail(url) { return {status:'success', price: '¥20'}; }
  };
}

test('ID 去重、增量、模式隔离、全量重新采集', async () => {
  const env = fixture();
  const a = await run(options, env);
  assert.deepEqual(a.products.map(p => p.id), ['1234567890123456789','2','3']);
  assert.equal((await run(options, env)).stats.skipped, 3);
  assert.equal((await run({...options, collectDetail:false}, env)).stats.success, 3);
  assert.equal((await run({...options, mode:'full'}, env)).stats.success, 3);
});

test('列表中断后保留断点，失败可单项重试', async () => {
  const env = fixture();
  await assert.rejects(run(options, {...env, async *scan() {
    yield {page:1, links:[item('1')]};
    throw Error('closed');
  }}), /closed/);
  const resume = {...options, mode:'resume'};
  const first = await read(env.store, options);
  assert.equal(first.stats.pending, 1);
  const second = await run(resume, {...env, async *scan(limit, saved) {
    assert.equal(saved, 1);
    yield {page:2, links:[item('2')]};
  }, async detail(url) {
    if (url.endsWith('2')) throw Error('timeout');
    return {status:'success'};
  }});
  assert.equal(second.products[1].error, 'timeout');
  assert.equal(second.stats.failed, 1);
  const calls = [];
  const last = await run(resume, {...env, async detail(url) {
    calls.push(url); return {status:'success'};
  }});
  assert.deepEqual(calls, [item('2').url]);
  assert.equal(last.batchId, first.batchId);
  assert.equal(last.stats.success, 2);
});

test('详情写入中断后不重复获取已落盘的记录', async () => {
  const env = fixture(), set = env.store.set;
  env.store.set = async patch => {
    if (Object.values(patch).some(p => p.status === 'success' && p.id === '2')) throw Error('interrupted');
    await set(patch);
  };
  await assert.rejects(run({...options,concurrentCount:1},env), /interrupted/);
  env.store.set = set;
  const calls = [];
  const last = await run({...options,mode:'resume'}, {...env, async detail(url) {
    calls.push(url); return {status:'success'};
  }});
  assert.equal(calls.length,2);
  assert.equal(last.stats.success,3);
});

test('限制目标地址', () => {
  assert.equal(productId('https://goofish.com.example.com/item?id=1'), null);
  assert.equal(endpoint('http://example.com:5678/hook').port,'5678');
  assert.equal(endpoint('http://192.168.1.10/hook').hostname,'192.168.1.10');
  assert.throws(() => endpoint('ftp://example.com'));
  assert.throws(() => endpoint('http://user:pass@example.com'));
  assert.throws(() => endpoint('https://u:p@example.com'));
  assert.equal(endpoint('http://localhost:5678/hook').port,'5678');
});

require('../seller.js');
test('商家分享文本、直链以及无关地址',async () => {
  assert.equal(Seller.parse('【闲鱼】https\\://m.tb.cn/h.abc?tk=xx 口令').short,'https://m.tb.cn/h.abc?tk=xx');
  assert.equal(Seller.parse('https://pages.goofish.com/sharexy?userid=123&bft=personal').url,'https://www.goofish.com/personal?userId=123');
  assert.throws(()=>Seller.parse('https://example.com/personal?userId=123'));
  assert.throws(()=>Seller.parse('https://pages.goofish.com/sharexy?userid=123&bft=item'));
  assert.deepEqual(Seller.reviewStats('有图 3\n好评 72\n差评 1\n来自买家 77'),{positive:72,negative:1,withImages:3,fromBuyers:77});
});
test('店铺按 ID 隔离，同店不同分享链接复用增量记录',async () => {
  const env = fixture();
  const task = {...options,seller:{id:'123'}};
  assert.equal((await run(task,env)).stats.success,3);
  assert.equal((await run({...task,seller:{id:'123',label:'新名称'}},env)).stats.skipped,3);
  assert.equal((await run({...task,seller:{id:'456'}},env)).stats.success,3);
  assert.equal((await run(options,env)).stats.success,3);
});

require('../insights.js');
require('../media.js');
test('报告按有效价格统计，保留零值并转义文案',()=>{
  const r={products:[{id:'1',price:'¥10',wantCount:'1.2万人想要',description:'<script>alert(1)</script>'},{price:'20',wantCount:0},{price:null}]};
  const a=Insights.analyze(r);
  assert.equal(a.price.median,15);
  assert.equal(a.wantSamples,2);
  assert.equal(a.mostWanted[0].want,12000);
  assert.ok(!Insights.report(r,[]).includes('<script>'));
});
test('封面、商品、评价、追评、回复和动态按来源隔离',()=>{
  const r={seller:{reviews:{items:[{images:['a'],followUps:[{images:['b']}],replies:[{images:['c']}]}]},activity:{items:[{images:['d']}]}},products:[{id:'1',coverImage:'e',detailImages:['f']}]};
  assert.deepEqual(Insights.plan(r).map(f=>f.path),['products/1/cover','products/1/detail/1','reviews/1/original/1','reviews/1/followup-1/1','reviews/1/reply-1/1','activity/1/1']);
});
test('同一张图片保留已展示的较大尺寸',()=>{
  const images=['a.jpg_220x100.jpg','b.jpg','a.jpg_800x800.jpg','a.jpg_240x200.jpg'];
  assert.deepEqual(Media.unique(images),[images[2],images[1]]);
});

test('商品范围包含两个端点，跳过前序页，恢复时保留范围',async()=>{
  const env=fixture();
  const scan=async function*(end,saved,ms){
    assert.equal(end,3);
    assert.equal(saved,1);
    assert.equal(ms,500);
    for (let page=1;page<=4;page++) yield {page,links:[item(page)]};
  };
  const config={...options,startPage:2,pageCount:3,delayMs:500,collectDetail:false};
  const result=await run(config,{...env,scan});
  assert.deepEqual(result.products.map(p=>p.id),['2','3']);
  const restored=await run({...config,startPage:1,pageCount:1,mode:'resume',delayMs:1000},env);
  assert.equal(restored.startPage,2);
  assert.equal(restored.pageCount,3);
  assert.equal(restored.delayMs,1000);
  for(const [a,b] of [[3,2],[0,2],[1,101],[1.5,3]]) assert.throws(()=>Collection.validateRange(a,b));
});

test('范围未到达时不覆盖旧记录',async()=>{
  const env=fixture();
  const first=await run(options,env);
  await assert.rejects(run({...options,startPage:3,pageCount:3},env),/未到达/);
  assert.equal((await read(env.store,options)).batchId,first.batchId);
});

require('../picui.js');
test('PicUI 使用私有 multipart、文件名前缀和按 key 删除',async t=>{
  const calls=[];
  t.mock.method(globalThis,'fetch',async (url,req)=>{
    calls.push({url,req});
    return Response.json({status:true,data:{key:'k1',links:{url:'https://example.org/test.png'}}});
  });
  const name=Collection.imageName('batch','products/123/detail/1','png');
  assert.equal(name,'xianyu_batch_products_123_detail_1.png');
  const record=await PicUI.upload('example',new Blob(['test']),name);
  assert.equal(calls[0].req.body.get('permission'),'0');
  assert.equal(calls[0].req.body.get('file').name,name);
  assert.equal(calls[0].req.headers.Authorization,'Bearer example');
  await PicUI.remove('example',record);
  assert.equal(calls[1].url,'https://picui.cn/api/v1/images/k1');
  assert.equal(calls[1].req.method,'DELETE');
  await assert.rejects(PicUI.remove('example',{name:'other.png',key:'k1'}));
  assert.equal(calls.length,2);
});

test('PicUI 导出不含 Token、删除 key 和删除链接',async()=>{
  const env=fixture();
  const result=await run({...options,collectDetail:false,uploadTicket:'demo-ticket'},{
    ...env,async *scan(){yield {page:1,links:[{...item(1),coverImage:'https://img.alicdn.com/test.jpg'}]};}
  });
  const ref=Collection.imageRef(result.batchId,result.products[0].coverImage);
  await env.store.set({[ref]:{name:'xianyu_test.jpg',key:'private-key',url:'https://example.org/test.jpg',delete_url:'private-link'}});
  const report=await read(env.store,result);
  assert.equal(report.picui[0].hostedUrl,'https://example.org/test.jpg');
  assert.doesNotMatch(JSON.stringify(report),/private-key|private-link|demo-ticket/);
});

test('并发 3 时，相邻详情任务仍按 0.5 秒间隔启动',async()=>{
  const calls=[];
  await run({...options,concurrentCount:3,delayMs:500},{
    ...fixture(),
    async detail(){calls.push(performance.now());return {status:'success'};}
  });
  assert.equal(calls.length,3);
  for (let i=1;i<calls.length;i++) assert.ok(calls[i]-calls[i-1]>=475);
});

test('默认每件 10 个推荐，过滤主商品和重复卡片，共享来源且只追加一层',async()=>{
  const env=fixture(), calls=[];
  const r=await run(options,{...env,async detail(url,feed){
    const id=productId(url);
    calls.push([id,feed?.limit]);
    return {status:'success',price:feed?'20':'100',recommendations:feed?
      [item('2'),item('4'),item('4'),...Array.from({length:13},(_,i)=>item(5+i))]:[item(999)]};
  }});
  assert.equal(r.stats.primary,3);
  assert.equal(r.stats.related,10);
  assert.equal(r.products.length,13);
  assert.equal(calls.filter(([,n])=>n===10).length,3);
  assert.equal(calls.filter(([,n])=>!n).length,10);
  assert.deepEqual(r.products[3].recommendedBy,['1234567890123456789','2','3']);
  assert.ok(!r.products.some(p=>p.id==='999'));
  assert.equal(r.analysis.price.average,20);
  assert.equal(r.analysis.related,10);
  assert.match(Insights.report(r,[]),/追加推荐商品/);
});

test('指定每件上限，断点只重试失败的追加商品，不读二级推荐',async()=>{
  const env=fixture();
  const a=await run({...options,relatedLimit:1},{...env,async detail(url,feed){
    if(!feed) throw Error('未加载');
    return {status:'success',recommendations:[item(77),item(88)]};
  }});
  assert.equal(a.stats.failed,1);
  assert.equal(a.stats.related,1);
  const calls=[];
  const b=await run({...options,mode:'resume',relatedLimit:9},{...env,async detail(url,feed){
    calls.push([productId(url),feed]);
    return {status:'success'};
  }});
  assert.deepEqual(calls,[['77',null]]);
  assert.equal(b.stats.success,4);
  assert.equal(b.relatedLimit,1);
  assert.equal(b.products.at(-1).recommendedBy.length,3);
});

test('禁用追加或只抓列表时不扩展，非法上限被拒绝',async()=>{
  for(const config of [{relatedLimit:0},{collectDetail:false,relatedLimit:10}]){
    const r=await run({...options,...config},{...fixture(),async detail(url,feed){
      assert.equal(feed,null);
      return {status:'success',recommendations:[item(42)]};
    }});
    assert.equal(r.stats.related,0);
    assert.equal(r.stats.success,3);
  }
  await assert.rejects(run({...options,relatedLimit:101},fixture()),/推荐数量/);
});

test('推荐列表按滚动更新，达到上限停止，无新增也能退出',async t=>{
  let scrolls=0, ids=['1'], next=2;
  const feed={innerText:'推荐',querySelectorAll:()=>ids.map(id=>({
    href:item(id).url,innerText:'推荐商品',getClientRects:()=>[{}],
    querySelector:()=>null,scrollIntoView(){}
  }))};
  const before=['window','document','location'].map(k=>[k,globalThis[k]]);
  t.after(()=>{for(const [k,v] of before) if(v===undefined) delete globalThis[k]; else globalThis[k]=v;});
  globalThis.location={href:item(1).url};
  globalThis.document={documentElement:{scrollHeight:123},querySelectorAll:()=>[feed]};
  globalThis.window={scrollBy(){},scrollTo(){scrolls++;if(next<6) ids=[String(next++)];}};
  t.mock.method(Media,'wait',async()=>{});
  const first=await Recommendations.collect({limit:3,exclude:['2']});
  assert.deepEqual(first.recommendations.map(p=>p.id),['3','4','5']);
  assert.equal(first.recommendationStatus,'limit');
  assert.equal(scrolls,4);
  const stalled=await Recommendations.collect({limit:10});
  assert.equal(stalled.recommendationStatus,'stalled');
  assert.equal(stalled.recommendations.length,1);
  assert.ok(scrolls<=10);
});

test('单件商品保留长 ID，去除跟踪参数，拒绝商家和站外链接', async () => {
  const id='1234567890123456789';
  const target={id,url:item(id).url};
  assert.deepEqual(await Seller.resolve('【闲鱼】'+target.url+'&spm=abc 「商品」',true),target);
  assert.deepEqual(Seller.parse('https://pages.goofish.com/sharexy?bft=item&itemId='+id,true),target);
  for(const link of ['https://www.goofish.com/personal?id=123','https://example.org/item?id=123','https://www.goofish.com/item?id=abc'])
    assert.throws(()=>Seller.parse(link,true));
});

test('单件采集跳过列表和推荐，历史与同名关键词隔离',async () => {
  const env=fixture();
  const task={...options,relatedLimit:0,item:{id:'123',...item('123')},keyword:'商品-123',mode:'full',pageCount:1};
  env.scan=()=>assert.fail('不应访问列表');
  let feed;
  env.detail=async (url,related)=>{feed=related;return {status:'success',description:'详情',detailImages:['a','b']}};
  const result=await run(task,env);
  assert.equal(feed,null);
  assert.deepEqual(result.products.map(p=>p.id),['123']);
  assert.equal(result.stats.related,0);
  assert.deepEqual((await read(env.store,task)).products[0].detailImages,['a','b']);
  assert.equal(await read(env.store,{...task,item:null}),null);
});

test('单件默认追加 10 件，排除自身和重复项，推荐商品不递归',async () => {
  const env=fixture();
  const task={...options,item:{id:'123',...item('123')},keyword:'商品-123',mode:'full',pageCount:1};
  const calls=[];
  env.detail=async (url,feed)=>{
    calls.push([productId(url),feed?.limit]);
    return {status:'success',recommendations:[item('123'),item('1'),...Array.from({length:12},(_,i)=>item(i+1))]};
  };
  const result=await run(task,env);
  assert.deepEqual(calls[0],['123',10]);
  assert.equal(calls.length,11);
  assert.ok(calls.slice(1).every(([,limit])=>limit===undefined));
  assert.equal(result.stats.related,10);
  assert.equal(new Set(result.products.map(p=>p.id)).size,11);
  assert.deepEqual(result.products[1].recommendedBy,['123']);
});

test('列表逐件通知在落盘后触发，增量跳过已保存商品',async()=>{
  const env=fixture(), ids=[];
  const task={...options,collectDetail:false};
  env.onProduct=async(batch,id,related)=>{
    const record=(await env.store.get(Collection.rowKey(task,id)))[Collection.rowKey(task,id)];
    assert.equal(record.status,'success');
    assert.equal(related,false);
    ids.push(id);
  };
  await run(task,env);
  await run(task,env);
  assert.deepEqual(ids,['1234567890123456789','2','3']);
});

test('单件详情及推荐通知排除失败记录，恢复后只通知新成功的商品',async()=>{
  const env=fixture(), events=[];
  const task={...options,item:{id:'123',...item('123')},keyword:'商品-123',mode:'full',pageCount:1};
  env.onProduct=async(batch,id,related)=>events.push([id,related]);
  env.detail=async url=>productId(url)==='2'?{status:'failed'}:{status:'success',recommendations:[item('1'),item('2')]};
  await run(task,env);
  assert.deepEqual(events,[['123',false],['1',true]]);
  env.detail=async()=>({status:'success'});
  await run({...task,mode:'resume'},env);
  assert.deepEqual(events,[['123',false],['1',true],['2',true]]);
});

test('逐件图床结果仅含当前商品，保留失败信息且不泄露删除密钥',async()=>{
  const {store}=fixture();
  const batch='demo';
  await store.set({
    [Collection.imageRef(batch,'cover')]:{url:'https://example.org/1',key:'private',name:'xianyu_1.jpg'},
    [Collection.imageRef(batch,'detail')]:{error:'HTTP 503'},
    [Collection.imageRef(batch,'other')]:{url:'https://example.org/2'}
  });
  const links=await Collection.imageLinks(store,batch,{products:[{id:'123',coverImage:'cover',detailImages:['detail']}]});
  assert.deepEqual(links.map(p=>p.path),['products/123/cover','products/123/detail/1']);
  assert.equal(links[0].hostedUrl,'https://example.org/1');
  assert.equal(links[1].hostedUrl,null);
  assert.equal(links[1].error,'HTTP 503');
  assert.ok(!JSON.stringify(links).includes('private'));
});
