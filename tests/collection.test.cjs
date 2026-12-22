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
  assert.throws(() => endpoint('http://example.com'));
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
