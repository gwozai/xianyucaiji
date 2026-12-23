(()=>{
 const el=id=>document.getElementById(id);
 const local='http://127.0.0.1:8787';
 const message=s=>{el('connectFeedback').textContent=el('pairFeedback').textContent=s};
 let current,editing=false;
 el('connectDesk').onclick=()=>{
   el('prefsBtn').click();el('connection').closest('details').open=true;
 };
 async function pending(){
   const store=chrome.storage.local;
   const keys=store.getKeys?await store.getKeys():Object.keys(await store.get(null));
   const all=keys.filter(k=>k.startsWith('fishOut:'));
   const n=all.filter(k=>k.startsWith('fishOut:'+current?.id+':')).length;
   const {fishDeliveryError:err}=await store.get('fishDeliveryError');
   el('pending').textContent=all.length?'待传 '+n+' 条'+(all.length>n?' · 其他设备暂存 '+(all.length-n)+' 条':'')+(err?.id===current?.id&&n?' · '+err.message:''):'';
 }
 async function availability(){
   const a=current;
   let online=false;
   if(a?.token)try{
     const r=await fetch(new URL('/api/discover',a.address),{credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(1800)});
     online=(await r.json()).service==='fishdesk';
   }catch{}
   if(current?.id!==a?.id)return;
   el('liveStatus').hidden=!!a&&!online;
   el('pairState').textContent=!a?'本机采集':!a.returnResults?'本机采集 · 已暂停回传':online?'工作台在线':'离线采集 · 联网后补传';
 }
 setInterval(availability,12000);
 el('deviceLabel').value=(navigator.platform.includes('Mac')?'Mac':navigator.platform.includes('Win')?'Windows':'我的')+' Chrome';
 async function display(){
   const {fishAgent:a,fishStatus,deskVersion,fishCount}=await chrome.storage.local.get(['fishAgent','fishStatus','deskVersion','fishCount']);
   current=a;
   el('linkBox').hidden=!!a&&!editing;
   el('deskReturn').checked=!!a?.returnResults;
   el('deskReturn').disabled=!a?.token;
   el('upgradeLink').textContent=editing?'取消更新':'使用授权链接更新权限';
   el('paired').hidden=!a;el('unpaired').hidden=!!a;
   el('goDesk').hidden=!a;el('connectDesk').hidden=!!a;
   el('pairInfo').textContent=a?new URL(a.address).host+' · 今日 '+(fishCount?.day===new Date().toLocaleDateString()?fishCount.n:0)+' 件':'无需配对即可使用';
   el('liveStatus').textContent=a?(fishStatus||'正在连接…'):'';
   pending();availability();
   el('deskUpdate').textContent=deskVersion&&deskVersion!==chrome.runtime.getManifest().version?'工作台版本 '+deskVersion+'，请检查更新。':'';
 }
 async function request(origin,path,values,token){
   const r=await fetch(origin+path,{method:'POST',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(9000),
     headers:{'Content-Type':'application/json','X-Fish-Desk':'1',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(values)});
   const data=await r.json().catch(()=>({}));
   if(!r.ok)throw Error(data.error||'连接失败，请检查版本和授权');
   return data;
 }
 function parseLink(){
   const url=new URL(el('remoteAddr').value.trim());
   const ticket=url.hash.match(/^#authorize=([A-Za-z0-9_-]{43})$/)?.[1];
   const code=url.hash.match(/^#pair=(\d{6})$/)?.[1];
   if(!(ticket||code)||!['https:','http:'].includes(url.protocol)||url.username||url.password||url.search||url.pathname!=='/')throw Error('请粘贴完整的一次性授权链接');
   if(current&&new URL(current.address).origin!==url.origin){
     // An existing loopback connection can redeem its own server's Tailscale link locally.
     if(ticket&&new URL(current.address).origin===local)return {url:new URL(local),ticket};
     throw Error('工作台地址不同，请先在设置中断开旧设备');
   }
   if(current&&!ticket)throw Error('请使用新版授权链接');
   return {url,ticket,code};
 }
 el('remoteAddr').oninput=()=>{
   el('remotePair').disabled=true;
   try{
     const {url}=parseLink();
     el('linkInfo').textContent='允许 '+url.origin+' 调度闲鱼采集、接收结果、同步配置及已授权密钥。请确认这是你的可信工作台。';
     el('remotePair').disabled=false;
   }catch(e){el('linkInfo').textContent=e.message.includes('工作台地址不同')?e.message:'请粘贴工作台生成的完整链接'}
 };
 el('upgradeLink').onclick=()=>{editing=!editing;el('remoteAddr').value='';el('remoteAddr').oninput();display()};
 el('deskReturn').onchange=async()=>{
   if(current)await chrome.storage.local.set({fishAgent:{...current,returnResults:el('deskReturn').checked}});
 };
 async function pair(remote){
   el('remotePair').disabled=el('localPair').disabled=true;
   try{
     const {url,ticket,code}=remote?parseLink():{url:new URL(local)};
     const existing=current?.token?current:null;
     if(remote&&!await chrome.permissions.request({origins:[url.protocol+'//'+url.hostname+'/*']}))throw Error('未获得远程连接权限');
     message('正在连接…');
     const {id,token,label,version,full}=await request(url.origin,'/api/pair',{label:el('deviceLabel').value.trim(),ticket,code,existing:existing?.id},existing?.token);
     if(!id||!token)throw Error('工作台不支持配对，请先升级');
     const data={fishAgent:{id,address:url.origin,token,label,returnResults:true},deskVersion:version,fishSyncRequest:Date.now()};
     if(!existing)data.fishStatus='正在连接…';
     if(full&&ticket)data.fishTrust=id;
     editing=false;
     await chrome.storage.local.set(data);
     el('remoteAddr').value='';
     message('已连接，任务和结果自动同步。');await display();el('prefsBtn').click();message('');
   }catch(e){message(e.message==='Failed to fetch'?'连接失败，请检查服务地址和网络。':e.message)}
   finally{el('localPair').disabled=false;el('remoteAddr').oninput()}
 }
 async function loginHint(){
   const tabs=await chrome.tabs.query({url:'https://www.goofish.com/*'});
   const tab=tabs.find(t=>t.active)||tabs[0];
   if(!tab)return;
   try{
     const [{result}]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>{
       const head=document.querySelector('header,[class*="header--"],[class*="header-container"]');
       if(!head)return '';
       if(/登录|注册/.test(head.innerText))return '闲鱼页面提示登录';
       if(head.querySelector('a[href*="/personal?"], [class*="avatar"] img'))return '闲鱼页已显示账号';
       return '';
     }});
     if(result)el('loginHint').textContent=result;
   }catch{}
 }
 loginHint();
 el('localPair').onclick=()=>pair(false);el('remotePair').onclick=()=>pair(true);
 el('stopPair').onclick=async()=>{
   if(!current)return;
   if(current.token){
     try{await request(current.address,'/api/device/self-remove',{agent:current.id},current.token)}
     catch{if(!confirm('工作台不可达。仅清除本机连接？请稍后在工作台解绑。'))return}
   }
   await chrome.storage.local.remove(['fishAgent','fishStatus','deskVersion']);message('已断开连接');
 };
 el('goDesk').onclick=()=>chrome.tabs.create({url:new URL(current.address).origin+'/#collect'});
 async function quick(kind){
   try{
     const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
     const page=new URL(tab.url);
     if(!/(^|\.)goofish\.com$/.test(page.hostname))throw Error('请先打开闲鱼网页');
     let target=page.href;
     if(kind==='seller'&&page.pathname!=='/personal'){
       const [{result}]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>document.querySelector('[class*="item-user"] a[href*="/personal?"],a[href*="/personal?userId="]')?.href});
       target=result||'';
     }
     const parsed=Seller.parse(target,kind==='item');
     if(!parsed.id)throw Error('请打开对应的闲鱼页面');
     el(kind==='item'?'byItem':'bySeller').click();
     const field=el(kind==='item'?'itemLink':'share');
     field.value=target;field.dispatchEvent(new Event('input'));
     el('startCollect').click();
   }catch(e){message(e.message)}
 }
 el('pageItem').onclick=()=>quick('item');el('pageSeller').onclick=()=>quick('seller');
 chrome.storage.onChanged.addListener(changes=>{
   if(changes.fishAgent||changes.deskVersion||changes.fishCount)display();
   if(changes.fishStatus)el('liveStatus').textContent=changes.fishStatus.newValue||'';
   if(changes.fishDeliveryError||Object.keys(changes).some(k=>k.startsWith('fishOut:')))pending();
 });
 display();
})();
