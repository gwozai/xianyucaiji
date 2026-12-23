importScripts('seller.js');
// WebSocket is a low latency control channel. Results always use authenticated HTTP.
let client=null, task=null, nextTime=0;
const report=text=>chrome.storage.local.set({fishStatus:text});
const later=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function http(c,action,fields={}){
  const res=await fetch(c.origin+'/api/agent',{
    method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+c.token},
    credentials:'omit',redirect:'error',signal:AbortSignal.timeout(25000),
    body:JSON.stringify({...fields,action,agent:c.id,protocol:23})
  });
  if(!res.ok)throw Error('工作台请求失败 HTTP '+res.status);
  return res.json();
}

function drop(c){
  if(!c)return;
  clearInterval(c.interval);
  clearTimeout(c.retry);
  c.socket?.close();
}
function connect(c){
  if(client!==c||c.socket)return;
  const s=c.socket=new WebSocket(c.origin.replace(/^http/,'ws')+'/ws/agent');
  c.last=Date.now();
  s.onopen=()=>s.send(JSON.stringify({agent:c.id,token:c.token,protocol:23}));
  s.onmessage=event=>{
    if(c!==client||c.socket!==s)return;
    c.last=Date.now();
    const msg=JSON.parse(event.data);
    if(msg.type==='registered'){
      c.live=true;c.failures=0;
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
    if(client===c&&result.job)runTask(c,result.job);
    else if(!c.live)report(result.paused?'队列暂停':'HTTP 兜底 · 等待重连');
  }catch{report('连接失败，请检查工作台地址和授权')}
  finally{c.claiming=false;if(c.live)pulse(c)}
}
function pulse(c){
  if(c!==client)return;
  if(c.socket&&Date.now()-c.last>50000)c.socket.close();
  const live=c.live&&c.socket?.readyState===WebSocket.OPEN;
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
    await report(result.ok?'任务完成 · #'+job.id:'采集失败，请查看任务记录');
  }catch{await report('结果回传失败，等待工作台重新调度')}
  finally{
    if(t.tabId)await chrome.tabs.remove(t.tabId).catch(()=>{});
    task=null;
    nextTime=Date.now()+3000;
    setTimeout(()=>{if(client)pulse(client)},3100);
  }
}
async function configureAgent(){
  const {fishAgent:a}=await chrome.storage.local.get('fishAgent');
  if(a&&client?.id===a.id&&client.address===a.address){pulse(client);return}
  const old=client;client=null;drop(old);
  if(!a)return;
  const url=Collection.endpoint(a.address);
  const match=url.pathname.match(/^\/webhook\/xianyu\/([a-zA-Z0-9_-]+)$/);
  if(!match)return;
  const c=client={...a,origin:url.origin,token:match[1],lastHttp:0,failures:0};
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
  const {kind,target}=spec;
  if(!['item','seller','keyword'].includes(kind)||typeof target!=='string'||target.length>2000)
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
    const item=kind==='item';
    const input=/^\d{1,24}$/.test(target)?'https://www.goofish.com/'+(item?'item?id=':'personal?userId=')+target:target;
    opts[kind]=await Seller.resolve(input,item);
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
