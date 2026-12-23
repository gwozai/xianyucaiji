(()=>{
  const el=id=>document.getElementById(id);
  const input=k=>el(({pages:'pageCount',delayMs:'delay'})[k]||k);
  function show(open){
    el('home').hidden=open;
    el('prefsPane').hidden=!open;
    el('prefsBtn').setAttribute('aria-expanded',open);
    el('prefsBtn').textContent=open?'返回':'设置';
    recap();
    window.scrollTo(0,0);
  }
  el('prefsBtn').onclick=()=>{
    if(el('prefsPane').hidden)el('prefsPane').querySelectorAll('details').forEach(d=>d.open=false);
    show(el('prefsPane').hidden);
  };
  el('recapBtn').onclick=()=>{el('prefsPane').querySelector('details').open=true;show(true)};

  function recap(){
    const single=el('byItem').getAttribute('aria-pressed')==='true';
    el('resumeJob').hidden=single;
    const opts=single?['单件详情']:[el('mode').selectedOptions[0].text,el('startPage').value+'–'+el('pageCount').value+' 页 / 批'];
    opts.push(el('deskReturn').checked&&!el('cloud').checked?'自动入库':el('exportType').selectedOptions[0].text.split(' · ')[0]);
    el('prefRecap').textContent=opts.join('  ·  ');
    el('prefBrief').textContent=el('mode').selectedOptions[0].text+' · '+el('delay').value+' 秒 · '+opts.at(-1);
    el('destinations').textContent=[el('deskReturn').checked&&!el('cloud').checked?'在线交给工作台，离线自动补传':'',el('cloud').checked?'本次上传 PicUI':'',!el('deskReturn').checked&&el('autoHook').checked?'推送至 '+el('hookHost').textContent:''].filter(Boolean).join('  /  ');
  }
  for(const id of ['bySeller','byKeyword','byItem','cloud'])el(id).addEventListener('click',recap);
  el('cloud').addEventListener('change',recap);
  let sequence=0;
  el('trustVault').onclick=async()=>{
    const {fishAgent:a}=await chrome.storage.local.get('fishAgent');
    if(!a||!confirm('仅在可信网络中继续。将与 '+new URL(a.address).origin+' 双向同步已保存的 PicUI 密钥和 Webhook 地址，其他获授权设备也能读取。HTTP 本身未加密，请确认正在使用可信加密隧道。'))return;
    await chrome.storage.local.set({fishTrust:a.id,fishSyncRequest:Date.now()});
  };
  window.addEventListener('vaultChange',()=>{recap();refresh()});
  async function refresh(){
    const seq=++sequence;
    const {values,agent,status,changes}=await FishConfig.read();
    if(seq!==sequence)return;
    for(const k of FishConfig.fields){
      const node=input(k);
      if(dirty.has(k))continue;
      if(node.type==='checkbox')node.checked=values[k];
      else node.value=k==='delayMs'?values[k]/1000:values[k];
    }
    el('deskReturn').checked=!!agent?.returnResults;
    el('related').onchange();
    recap();
    const pending=Object.keys(changes).length;
    const current=agent&&status?.id===agent.id?status:null;
    if(current?.time&&Date.now()-current.time>130000)current.reason='同步超时 · 本机保存';
    el('syncState').textContent=!agent?'离线 · 本机保存':current?.reason|| (pending?'等待同步':current?'已同步':'正在连接');
    el('syncNote').textContent=pending?pending+' 项修改待上传':!agent?'配对后自动同步':current?.time?'上次同步 '+new Date(current.time).toLocaleTimeString():'设置已保存在本机';
    const unsent=Object.keys(Vault.state.dirty||{}).length;
    const notes={
      synced:unsent?'本机修改待同步。':'已核对数据库。清除操作也会同步。',
      locked:'密钥和地址仅保存在本机。请在工作台「系统设置 → 设备连接」授权此设备，再点立即同步。',
      confirm:'工作台已授权。请确认是否同步密钥与地址。',
      transport:'密钥和地址仅保存在本机。远程同步请使用 HTTPS 或可信的 Tailscale 地址。',
      migration:'正在迁移本机配置…',
      error:'密钥与地址同步失败，已保留本机设置，请检查工作台。'
    };
    el('credentialStatus').textContent='PicUI '+(Vault.state.picToken?'已配置':'未配置')+'　外部 Webhook '+(Vault.state.webhook?'已配置':'未配置')+'　待同步 '+unsent+' 项';
    el('vaultNote').textContent=notes[current?.vault]||'离线修改自动保存在本机。授权后同步已保存的密钥与地址。';
    el('trustVault').hidden=current?.vault!=='confirm';
    if(current?.reason)el('vaultNote').textContent='连接不可用，配置保存在本机。';
    else if(current?.vault==='error')el('syncState').textContent='部分同步失败';
    else if(current?.vault==='synced'&&unsent)el('syncState').textContent='等待同步';
    else if(current?.vault&&current.vault!=='synced'&&!pending)el('syncState').textContent='采集参数已同步';
    el('syncNow').hidden=el('stopPair').hidden=!agent;
    el('deviceBrief').textContent=agent?.label||'未配对';
    el('deviceInfo').textContent=agent?new URL(agent.address).host:'可一键连接本机，或使用授权链接连接另一台电脑。';
  }
  el('syncNow').onclick=async()=>{
    el('syncState').textContent='正在同步…';
    await chrome.storage.local.set({fishSyncRequest:Date.now()});
    setTimeout(refresh,9000);
  };
  const dirty=new Set();
  function edit(k){
    dirty.add(k);
    const range=k==='startPage'||k==='pages';
    const keys=range?['startPage','pages']:[k];
    const error=el('prefError');
    if(keys.some(key=>!input(key).checkValidity()||!input(key).value)){
      error.textContent='数值超出范围或未填写，暂未保存';return;
    }
    if(range&&+input('startPage').value>+input('pages').value){
      error.textContent='起始页不能超过结束页，暂未保存';return;
    }
    error.textContent='';
    const patch={};
    for(const key of keys){
      if(!dirty.has(key))continue;
      dirty.delete(key);
      const n=input(key);
      patch[key]=n.type==='checkbox'?n.checked:n.type==='number'?n.valueAsNumber:n.value;
      if(key==='delayMs')patch[key]=Math.round(patch[key]*1000);
    }
    FishConfig.save(patch).catch(()=>{error.textContent='保存失败，请检查本机存储空间'});
    recap();
  }
  for(const k of FishConfig.fields)input(k).addEventListener('input',()=>edit(k));
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='local'&&Object.keys(changes).some(k=>k.startsWith(FishConfig.prefix)||['fishAgent','fishSnapshot','fishSync'].includes(k)))refresh();
  });
  window.addEventListener('sourceChanged',recap);
  refresh();
})();
