(()=>{
 const el=id=>document.getElementById(id);
 const local='http://127.0.0.1:8787';
 const message=s=>el('pairFeedback').textContent=s;
 let current,detected=false,editing=false;
 function mode(solo){
   el('standalone').hidden=!solo;el('pairPanel').hidden=solo;
   el('soloMode').setAttribute('aria-pressed',solo);el('deskMode').setAttribute('aria-pressed',!solo);
   localStorage.setItem('fishMode',solo?'solo':'desk');
 }
 el('soloMode').onclick=()=>mode(true);
 el('deskMode').onclick=()=>mode(false);
 mode(localStorage.getItem('fishMode')==='solo');
 el('deviceLabel').value=(navigator.platform.includes('Mac')?'Mac':navigator.platform.includes('Win')?'Windows':'我的')+' Chrome';
 async function display(){
   const {fishAgent:a,fishStatus,deskVersion,fishCount}=await chrome.storage.local.get(['fishAgent','fishStatus','deskVersion','fishCount']);
   current=a;
   el('linkBox').hidden=!!a&&!editing;
   el('deskReturn').checked=!!a?.returnResults;
   el('deskReturn').disabled=!a?.token;
   el('upgradeLink').textContent=editing?'取消更新':'使用授权链接更新权限';
   el('paired').hidden=!a;el('unpaired').hidden=!!a;
   el('pairState').textContent=a?(a.label||'已连接旧版工作台'):detected?'发现本机鱼集工作台':'连接鱼集工作台';
   el('pairInfo').textContent=a?new URL(a.address).host+'　今日已处理 '+(fishCount?.day===new Date().toLocaleDateString()?fishCount.n:0)+' 件':detected?'确认后允许工作台在后台打开闲鱼页面，采集并回传公开数据。':'粘贴一次链接，自动接收采集任务并回传结果。';
   el('liveStatus').textContent=a?(fishStatus||'正在连接…'):'';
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
     const data={fishAgent:{id,address:url.origin,token,label,returnResults:!!ticket},deskVersion:version,fishSyncRequest:Date.now()};
     if(!existing)data.fishStatus='正在连接…';
     if(full&&ticket)data.fishTrust=id;
     editing=false;
     await chrome.storage.local.set(data);
     el('remoteAddr').value='';
     message(ticket?'已授权，任务和结果自动同步。':'配对成功，下次将自动连接。');await display();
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
     const url=new URL(current.address);
     const r=await request(url.origin,'/api/collections',{kind,target:parsed.id,agent:current.id},current.token||url.pathname.split('/').at(-1));
     message('任务 #'+r.id+(r.duplicate?' 已在队列':' 已提交'));
   }catch(e){message(e.message)}
 }
 el('pageItem').onclick=()=>quick('item');el('pageSeller').onclick=()=>quick('seller');
 chrome.storage.onChanged.addListener(changes=>{if(changes.fishAgent||changes.fishStatus||changes.deskVersion)display()});
 display();
 fetch(local+'/api/discover',{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(1500)}).then(r=>r.json()).then(data=>{detected=data.service==='fishdesk';display()}).catch(()=>{});
})();
