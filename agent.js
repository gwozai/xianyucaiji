importScripts('seller.js','config.js');
// WebSocket is a low latency control channel. Results always use authenticated HTTP.
let client=null, task=null, nextTime=0;
const report=text=>chrome.storage.local.set({fishStatus:text});
const later=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function http(c,action,fields={}){
  const res=await fetch(c.origin+'/api/agent',{
    method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+c.token},
    credentials:'omit',redirect:'error',signal:AbortSignal.timeout(25000),
    body:JSON.stringify({...fields,action,agent:c.id,protocol:24,version:chrome.runtime.getManifest().version})
  });
  if(res.status===403&&client===c)await chrome.storage.local.remove(['fishAgent','fishStatus']);
  if(!res.ok)throw Error('工作台请求失败 HTTP '+res.status);
  return res.json();
}

function drop(c){
  if(!c)return;
  clearInterval(c.interval);
  clearTimeout(c.retry);
  clearTimeout(c.syncTimer);
  c.socket?.close();
}
function connect(c){
  if(client!==c||c.socket)return;
  const s=c.socket=new WebSocket(c.origin.replace(/^http/,'ws')+'/ws/agent');
  c.last=Date.now();
  s.onopen=()=>s.send(JSON.stringify({agent:c.id,token:c.token,protocol:24,version:chrome.runtime.getManifest().version}));
  s.onmessage=event=>{
    if(c!==client||c.socket!==s)return;
    c.last=Date.now();
    const msg=JSON.parse(event.data);
    if(msg.type==='revoked'){
      if(task?.c===c)lostLease(task);
      chrome.storage.local.remove(['fishAgent','fishStatus']);
      return;
    }
    if(msg.type==='registered'){
      chrome.storage.local.set({deskVersion:msg.version||''});
      c.live=true;c.failures=0;drainResults(true);
      queueSync(c);
      pulse(c);
    }else if(msg.type==='offer'){
      if(msg.job)runTask(c,msg.job);
      else if(!task)report(msg.paused?'队列已暂停':'WebSocket 在线 · 等待任务');
    }else if(msg.type==='pong'&&!msg.ok&&task)lostLease(task);
  };
  s.onclose=()=>{
    if(c!==client||c.socket!==s)return;
    c.socket=null;c.live=false;
    c.retry=setTimeout(()=>connect(c),[2000,5000,10000,30000,60000][Math.min(c.failures++,4)]);
    if(!task){report('WebSocket 已断开 · 正在重连');fallback(c)}
  };
}
function lostLease(t){
  t.lost=true;
  if(t.tabId)chrome.tabs.remove(t.tabId).catch(()=>{});
}
async function fallback(c){
  if(client!==c||c.live||task||c.claiming||activeTabs.size||Date.now()<nextTime||Date.now()-c.lastHttp<55000)return;
  c.claiming=true;c.lastHttp=Date.now();
  try{
    const result=await http(c,'claim');
    drainResults(true);
    queueSync(c);
    if(client===c&&result.job)runTask(c,result.job);
    else if(!c.live)report(result.paused?'队列暂停':'HTTP 兜底 · 等待重连');
  }catch{
    if(client===c&&!c.live){
      report('连接失败，请检查工作台地址和授权');
      chrome.storage.local.set({fishSync:{id:c.id,reason:'离线 · 本机保存'}});
    }
  }
  finally{c.claiming=false;if(c.live)pulse(c)}
}
function pulse(c){
  if(c!==client)return;
  if(c.socket&&Date.now()-c.last>50000)c.socket.close();
  const live=c.live&&c.socket?.readyState===WebSocket.OPEN;
  if(live&&(!c.nextDrain||Date.now()>=c.nextDrain)){c.nextDrain=Date.now()+18000;drainResults()}
  if(live&&c.nextSync&&Date.now()>=c.nextSync)queueSync(c);
  if(task){
    if(task.c!==c||task.lost)return;
    const body={...task.auth,progress:task.progress};
    if(live)c.socket.send(JSON.stringify({action:'heartbeat',...body}));
    else {
      const current=task;
      http(c,'heartbeat',body).then(r=>{if(!r.ok&&task===current)lostLease(current)}).catch(()=>{});
    }
  }else if(live){
    if(!c.claiming&&!activeTabs.size&&Date.now()>=nextTime)c.socket.send('{"action":"claim"}');
  }else if(!c.socket||Date.now()-c.last>8000)fallback(c);
}
async function refreshMetrics(job){
  if(!/^[0-9]{1,24}$/.test(job.pid))throw Error('商品编号无效');
  const url='https://www.goofish.com/item?id='+job.pid;
  await report('更新中 · '+job.pid);
  const result=await new Promise(resolve=>handleRequest({action:'fetchDetail',url,metricsOnly:true},{},resolve));
  if(!result.success)throw Error(result.error||'页面不可读');
  return {values:result.details};
}
async function runTask(c,job){
  if(task||client!==c)return;
  const t=task={c,job,auth:{id:job.id,lease:job.lease}};
  pulse(c);
  try{
    let payload;
    try{payload=job.spec?await collectRemote(t):await refreshMetrics(job)}
    catch(e){payload={error:e.message||'采集异常'}}
    if(t.lost)return;
    const result=await http(c,'finish',{...t.auth,...payload});
    if(result.ok){
      const day=new Date().toLocaleDateString(),saved=(await chrome.storage.local.get('fishCount')).fishCount;
      const n=(saved?.day===day?saved.n:0)+(payload.summary?.stats?.success??1);
      await chrome.storage.local.set({fishCount:{day,n}});
    }
    await report(result.ok?'任务完成 · #'+job.id:'采集失败，请查看任务记录');
  }catch{await report('结果回传失败，等待工作台重新调度')}
  finally{
    if(t.tabId)await chrome.tabs.remove(t.tabId).catch(()=>{});
    task=null;
    nextTime=Date.now()+3000;
    setTimeout(()=>{if(client)pulse(client)},3100);
  }
}
let upgrading=false;
async function configureAgent(){
  if(upgrading)return;
  const {fishAgent:a}=await chrome.storage.local.get('fishAgent');
  if(a&&client?.id===a.id&&client.address===a.address){pulse(client);return}
  const old=client;client=null;drop(old);
  if(!a){chrome.alarms.clear('fishRefresh');return;}
  const url=Collection.endpoint(a.address);
  const match=url.pathname.match(/^\/webhook\/xianyu\/([a-zA-Z0-9_-]+)$/);
  if(!match&&!a.token)return;
  if(!a.token&&match&&!task){
    upgrading=true;
    try{
      const reply=await fetch(url.origin+'/api/pair',{method:'POST',credentials:'omit',redirect:'error',
        headers:{'Content-Type':'application/json','X-Fish-Desk':'1',Authorization:'Bearer '+match[1]},
        body:JSON.stringify({upgrade:a.id,label:'Chrome '+a.id.slice(0,8)}),signal:AbortSignal.timeout(6000)});
      if(reply.ok){
        const {id,label,token}=await reply.json();
        if(token&&id===a.id){
          Object.assign(a,{address:url.origin,token,label});
          await chrome.storage.local.set({fishAgent:a});
        }
      }
    }catch{}finally{upgrading=false}
  }
  const c=client={...a,origin:url.origin,token:a.token||match[1],lastHttp:0,failures:0};
  chrome.alarms.create('fishRefresh',{periodInMinutes:1});
  if(client!==c)return;
  c.interval=setInterval(()=>pulse(c),20000);
  connect(c);
}
chrome.alarms.onAlarm.addListener(a=>{if(a.name==='fishRefresh')configureAgent()});
chrome.runtime.onStartup.addListener(configureAgent);
chrome.runtime.onInstalled.addListener(configureAgent);
chrome.storage.onChanged.addListener(changes=>{if(changes.fishAgent)configureAgent()});
chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
  if(msg.action!=='fishStart'||sender.url!==chrome.runtime.getURL('popup.html'))return;
  configureAgent();respond({ok:true});
});
configureAgent();

function progress(t,text){
  t.progress=String(text).slice(0,180);
  if(!t.flush)t.flush=setTimeout(()=>{
    t.flush=null;
    if(t===task&&!t.lost)pulse(t.c);
  },800);
  if(Date.now()-(t.reported||0)>750){
    t.reported=Date.now();
    pulse(t.c);
  }
}
chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
  const t=task;
  if(!t?.tabId||t.tabId!==sender.tab?.id||t.lost)return;
  if(msg.action==='progress'){
    progress(t,msg.status+' · '+msg.current+'/'+msg.total);
    return;
  }
  if(msg.action!=='remotePart'||msg.batchId!==t.job.batch)return;
  http(t.c,'part',{...t.auth,products:[msg.product]}).then(()=>{
    t.delivered.add(String(msg.product.id));respond(true);
  },()=>respond(false));
  return true;
});

async function collectRemote(t){
  await ready;
  if(!__OSS_OK)throw Error('NOTICE 校验失败');
  const {spec,batch}=t.job;
  let {kind,target}=spec;
  if(!['auto','item','seller','keyword'].includes(kind)||typeof target!=='string'||target.length>2000)
    throw Error('任务类型或输入无效');
  Collection.validateRange(spec.startPage,spec.pageCount);
  const opts={remote:true,remoteBatch:batch,mode:spec.mode==='incremental'?'incremental':'full',
    collectDetail:!!spec.collectDetail,startPage:spec.startPage,pageCount:spec.pageCount,
    delayMs:Math.max(500,spec.delayMs),relatedLimit:spec.relatedLimit,
    feeds:{reviews:spec.reviews,activity:spec.activity},concurrentCount:1,exportType:'none'};
  await report('正在采集 · #'+t.job.id);
  progress(t,'正在识别采集目标');
  if(kind==='keyword')opts.keyword=target.trim();
  else{
    let resolved;
    if(kind==='auto'){
      resolved=await Seller.resolveAny(target);
      kind=resolved.kind;
      if(kind==='item'){opts.collectDetail=true;opts.pageCount=1;opts.mode='full'}
    }
    const item=kind==='item';
    const input=/^\d{1,24}$/.test(target)?'https://www.goofish.com/'+(item?'item?id=':'personal?userId=')+target:target;
    opts[kind]=resolved?.value||await Seller.resolve(input,item);
    opts.keyword=(item?'商品-':'商家-')+opts[kind].id;
  }
  const key=Collection.key(opts);
  const previous=(await chrome.storage.local.get(key))[key];
  if(previous?.batchId===batch)opts.mode='resume';
  t.delivered=new Set();
  if(!previous?.finished||previous.batchId!==batch){
    const url=opts.item?.url||opts.seller?.url||'https://www.goofish.com/search?q='+encodeURIComponent(opts.keyword);
    const expected=new URL(url);
    if(expected.origin!=='https://www.goofish.com')throw Error('采集地址无效');
    if(t.lost)throw Error('任务已过期');
    const tab=await chrome.tabs.create({url,active:false});
    t.tabId=tab.id;
    progress(t,'正在打开闲鱼页面');
    let loaded=false;
    for(let i=0;i<100;i++){
      await later(300);
      const current=await chrome.tabs.get(tab.id);
      if(current.status!=='complete'||!current.url)continue;
      const check=new URL(current.url);
      if(check.origin!==expected.origin||check.pathname!==expected.pathname||
        [...expected.searchParams].some(([k,v])=>check.searchParams.get(k)!==v))continue;
      try{
        if((await chrome.tabs.sendMessage(tab.id,{action:'ping'}))?.status==='ok'){loaded=true;break}
      }catch{}
    }
    if(!loaded)throw Error('页面未就绪，请检查闲鱼登录和访问权限');
    const reply=await chrome.tabs.sendMessage(tab.id,{action:'collect',...opts});
    if(!reply?.success||reply.batchId!==batch)throw Error(reply?.error||'采集标签页已中断');
  }
  const result=await Collection.read(chrome.storage.local,opts);
  if(!result?.finished||result.batchId!==batch)throw Error('批次已变更');
  const {products,...summary}=result;
  const missing=products.filter(p=>!t.delivered.has(String(p.id)));
  for(let i=0;i<missing.length;i+=20){
    if(t.lost)throw Error('任务已过期');
    await http(t.c,'part',{...t.auth,products:missing.slice(i,i+20)});
  }
  return {summary};
}

// Acknowledge only edits included in this request. Newer offline edits keep their own stamps.
function queueSync(c,delay=0){
  if(!c||!c.token)return;
  clearTimeout(c.syncTimer);
  c.syncTimer=setTimeout(()=>syncPreferences(c),delay);
}
async function syncPreferences(c){
  if(c!==client)return;
  if(c.syncing){c.again=true;return}
  c.syncing=true;
  c.nextSync=Date.now()+60000;
  let reason='连接中断';
  try{
    const {agent,changes,stamps}=await FishConfig.read();
    if(agent?.id!==c.id||!agent.token||c!==client)return;
    const response=await fetch(c.origin+'/api/device/sync',{
      method:'POST',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8000),
      headers:{'Content-Type':'application/json','X-Fish-Desk':'1',Authorization:'Bearer '+c.token},
      body:JSON.stringify({agent:c.id,changes})
    });
    if(!response.ok){
      reason=({400:'请检查采集范围',403:'请重新配对',404:'请升级工作台'})[response.status]||'同步失败';
      throw Error();
    }
    const {values,vaultAllowed}=await response.json();
    if(!FishConfig.fields.every(k=>Object.hasOwn(values,k)))throw Error();
    const vault=await syncVault(c,vaultAllowed).catch(()=>'error');
    if(c===client)await chrome.storage.local.set({
      fishSnapshot:{values,stamps},fishSync:{id:c.id,vault,time:Date.now(),sent:Object.keys(changes).length}
    });
  }catch{
    if(c===client)await chrome.storage.local.set({fishSync:{id:c.id,reason}});
  }finally{
    c.syncing=false;
    if(c.again){c.again=false;queueSync(c)}
  }
}
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area==='local'&&Object.keys(changes).some(k=>k.startsWith(FishConfig.prefix)||k==='fishSyncRequest'))
    queueSync(client,300);
});

// Serialize local edits with acknowledgements so closing the popup or editing during
// a request cannot lose a pending change. Never include secrets in fishSnapshot.
let vaultWriter=Promise.resolve();
function updateVault(edit){
  const result=vaultWriter.then(async()=>{
    const {fishVault:v={dirty:{}}}=await chrome.storage.local.get('fishVault');
    if(edit(v))await chrome.storage.local.set({fishVault:v});
    return v;
  });
  vaultWriter=result.catch(()=>{});
  return result;
}
chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
  if(msg.action!=='vaultEdit'||!['popup.html','picui.html'].some(p=>sender.url===chrome.runtime.getURL(p)))return;
  updateVault(v=>{
    const {changes={},legacy,enabled}=msg;
    if(legacy&&v.migrated)return false;
    if(legacy)v.migrated=true;
    for(const k of ['picToken','webhook']){
      if(!Object.hasOwn(changes,k)||(legacy&&Object.hasOwn(v,k)))continue;
      const value=changes[k];
      if(value!==null&&(typeof value!=='string'||!value||value.length>4096||/\s/.test(value)))throw Error();
      v[k]=k==='webhook'&&value?Collection.endpoint(value).href:value;
      v.dirty[k]=crypto.randomUUID();
    }
    if(typeof enabled==='boolean')v.enabled=!!v.webhook&&enabled;
    return true;
  }).then(v=>{
    respond({ok:true,v});
    if(Object.keys(v.dirty).length||msg.legacy)queueSync(client,300);
  },()=>respond({ok:false}));
  return true;
});

async function syncVault(c,allowed){
  if(!allowed)return 'locked';
  const {fishVault:v,fishTrust}=await chrome.storage.local.get(['fishVault','fishTrust']);
  if(!v?.migrated)return 'migration';
  const url=new URL(c.origin);
  const [a,b]=url.hostname.split('.').map(Number);
  const local=['localhost','127.0.0.1'].includes(url.hostname);
  if(url.protocol!=='https:'&&!local&&!(a===100&&b>=64&&b<=127&&/^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)))return 'transport';
  if(!local&&fishTrust!==c.id)return 'confirm';
  if(c!==client)return;
  const changes=Object.fromEntries(Object.keys(v.dirty).map(k=>[k,v[k]]));
  const response=await fetch(c.origin+'/api/device/vault',{
    method:'POST',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{'Content-Type':'application/json','X-Fish-Desk':'1',Authorization:'Bearer '+c.token},
    body:JSON.stringify({agent:c.id,changes})
  });
  if(!response.ok)return response.status===403?'locked':'error';
  const {values}=await response.json();
  await updateVault(latest=>{
    if(c!==client)return false;
    for(const k of ['picToken','webhook']){
      if(!Object.hasOwn(values,k)||latest.dirty[k]!==v.dirty[k])continue;
      const raw=values[k];
      if(raw!==null&&(typeof raw!=='string'||!raw||raw.length>4096||/\s/.test(raw)))throw Error();
      const value=k==='webhook'&&raw?Collection.endpoint(raw).href:raw;
      if(k==='webhook'&&latest.webhook!==value)latest.enabled=false;
      latest[k]=value;
      delete latest.dirty[k];
    }
    return true;
  });
  return 'synced';
}
