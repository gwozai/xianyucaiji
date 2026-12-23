(()=>{
 const el=id=>document.getElementById(id);
 const local='http://127.0.0.1:8787';
 const message=s=>el('pairFeedback').textContent=s;
 let current,detected=false;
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
   el('paired').hidden=!a;el('unpaired').hidden=!!a;
   el('pairState').textContent=a?(a.label||'已连接旧版工作台'):detected?'发现本机鱼集工作台':'连接鱼集工作台';
   el('pairInfo').textContent=a?new URL(a.address).host+'　今日已处理 '+(fishCount?.day===new Date().toLocaleDateString()?fishCount.n:0)+' 件':detected?'确认后允许工作台在后台打开闲鱼页面，采集并回传公开数据。':'本机服务未启动时，可使用远程配对或独立采集。';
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
 async function pair(remote){
   try{
     const raw=el('remoteAddr').value.trim();
     const url=new URL(remote?(/^https?:\/\//i.test(raw)?raw:'http://'+raw):local);
     if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('请检查工作台地址');
     const code=remote?(url.hash.match(/^#pair=(\d{6})$/)?.[1]||el('remoteCode').value.trim()):'';
     if(remote&&!/^\d{6}$/.test(code))throw Error('请填写 6 位配对码');
     if(remote&&!await chrome.permissions.request({origins:[url.protocol+'//'+url.hostname+'/*']}))throw Error('未获得远程连接权限');
     message('正在连接…');
     const {id,token,label,version}=await request(url.origin,'/api/pair',{label:el('deviceLabel').value.trim(),code});
     if(!id||!token)throw Error('工作台不支持配对，请先升级');
     await chrome.storage.local.set({fishAgent:{id,address:url.origin,token,label},fishStatus:'正在连接…',deskVersion:version});
     el('remoteCode').value=el('remoteAddr').value='';
     message('配对成功，下次将自动连接。');await display();
   }catch(e){message(e.message==='Failed to fetch'?'连接失败，请检查服务地址和网络。':e.message)}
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
