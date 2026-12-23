document.addEventListener('DOMContentLoaded', () => {
  const __OSS_TOKEN = "OSS-NOTICE-3E5F8A7C-2025-09";
  let __OSS_OK = false;
  async function __verifyOssNotice() {
    try {
      const mf = chrome.runtime && chrome.runtime.getManifest ? chrome.runtime.getManifest() : null;
      if (!mf || mf.x_oss_notice !== __OSS_TOKEN) throw new Error('manifest x_oss_notice missing or changed');
      const res = await fetch(chrome.runtime.getURL('NOTICE.txt'));
      const txt = await res.text();
      if (!txt || !txt.includes(__OSS_TOKEN)) throw new Error('NOTICE token mismatch');
      __OSS_OK = true;
    } catch (e) {
      __OSS_OK = false;
    }
  }
  __verifyOssNotice().then(() => {
    if (!__OSS_OK) {
      const btn = document.getElementById('startCollect');
      const out = document.getElementById('logOutput');
      if (btn) btn.disabled = true;
      if (out) {
        const ts = new Date().toLocaleTimeString();
        out.value += `[${ts}] 开源告知校验失败，扩展已禁用\n`;
      }
    }
  });
  const startButton = document.getElementById('startCollect');
  const keywordInput = document.getElementById('keyword');
  const pageCountInput = document.getElementById('pageCount');
  const collectDetailCheckbox = document.getElementById('collectDetail');
  const progressContainer = document.getElementById('progress');
  const progressText = document.querySelector('.progress-text');
  const progressStatus = document.querySelector('.progress-status');
  const progressFill = document.querySelector('.progress-fill');
  const logOutput = document.getElementById('logOutput');
  const clearLogButton = document.getElementById('clearLog');

  function updateProgress(current, total, status = '') {
    progressContainer.hidden = false;
    progressStatus.textContent = `${current}/${total}`;
    const percent = total > 0 ? Math.floor((current / total) * 100) : 0;
    progressFill.style.width = `${percent}%`;
    if (status) {
      progressText.textContent = status;
    }
  }

  function log(message) {
    const timestamp = new Date().toLocaleTimeString();
    logOutput.value += `[${timestamp}] ${message}\n`;
    $('status').textContent = message;
    logOutput.scrollTop = logOutput.scrollHeight;
  }

  clearLogButton.addEventListener('click', () => {
    logOutput.value = '';
  });

  const $ = id => document.getElementById(id);
  let sellerMode = true, single = false, seller;
  function setSource(active, itemMode = false) {
    single = itemMode;
    syncRelated();
    document.querySelector('main').classList.toggle('single', single);
    $('byItem').setAttribute('aria-pressed', String(single));
    $('itemPanel').hidden = !single;
    sellerMode = active;
    $('bySeller').setAttribute('aria-pressed', String(active));
    $('byKeyword').setAttribute('aria-pressed', String(!active && !single));
    $('sellerPanel').hidden = !active;
    $('searchPanel').hidden = active || single;
    window.dispatchEvent(new Event('sourceChanged'));
    if (single) {
      startButton.textContent = '采集这件商品';
      $('status').textContent = '采集商品全文和详情图，不扫描商家主页';
      return;
    }
    startButton.textContent = active ? '采集商家商品' : '采集搜索结果';
    $('status').textContent = active ? '可直接粘贴完整分享口令' : '按关键词搜索商品';
  }
  function display(value) {
    seller = value;
    $('identity').hidden = !seller;
    if (!seller) return;
    $('name').textContent = seller.name || seller.label || '闲鱼商家';
    $('sellerId').textContent = 'ID ' + seller.id;
    $('profile').href = seller.url;
  }
  $('bySeller').onclick = () => setSource(true);
  $('byItem').onclick = () => setSource(false, true);
  $('byKeyword').onclick = () => setSource(false);
  $('share').oninput = () => display(null);
  async function identify() {
    const input = $('share').value;
    log('正在识别商家…');
    const result = await Seller.resolve(input);
    if ($('share').value !== input || !sellerMode) throw Error('输入已变化，请重新识别');
    display(result);
    await chrome.storage.local.set({lastSeller:result});
    log('已保存商家链接，可开始采集');
  }
  $('resolve').onclick = () => identify().catch(e => log(e.message));
  async function selection() {
    if (single) {
      const text = $('itemLink').value;
      const item = await Seller.resolve(text, true);
      if (!single || text !== $('itemLink').value) throw Error('输入已变化，请重新采集');
      $('itemLink').value = item.url;
      return {item, keyword:'商品-' + item.id, collectDetail:true};
    }
    if (sellerMode) {
      if (!seller) throw Error('请先识别商家');
      return {seller, keyword:'商家-' + seller.id, collectDetail: collectDetailCheckbox.checked};
    }
    const keyword = keywordInput.value.trim();
    if (!keyword) throw Error('请输入关键词');
    return {keyword, collectDetail: collectDetailCheckbox.checked};
  }

  function syncRelated() {
    $('related').disabled=!single && !collectDetailCheckbox.checked;
    $('relatedCount').disabled=$('related').disabled || !$('related').checked;
    $('relatedHint').textContent=$('related').disabled ? '开启逐件详情后可追加推荐' :
      $('related').checked ? '只追加一层，重复商品只采一次' : single ? '仅采集链接中的商品' : '仅采集原列表商品';
  }
  $('related').onchange=collectDetailCheckbox.onchange=syncRelated;
  const readPicToken=bindPicToken($('picToken'));
  function resetTokenInput() {
    $('picToken').value='';
    $('picToken').dispatchEvent(new Event('input'));
  }
  $('cloud').onchange = () => {
    if (!$('cloud').checked) resetTokenInput();
  };
  $('manage').onclick = () => chrome.tabs.create({url:chrome.runtime.getURL('picui.html')});
  function hookSettings() {
    return {address:Vault.state.webhook,enabled:Vault.state.enabled};
  }
  function renderHook() {
    const {address,enabled} = hookSettings();
    $('hookBrief').textContent=enabled?'已启用':address?'已暂停':'未配置';
    $('hookRow').hidden = $('forgetHook').hidden = !address;
    $('autoHook').checked = !!enabled;
    $('hookHost').textContent = address ? (address.startsWith('http:') ? 'HTTP 明文 · ' : '') + new URL(address).host : '';
    $('hook').placeholder = address ? '已保存，输入新地址可替换' : 'https://…/webhook/…';
    $('hookStatus').textContent = address ? '已保存 · ' + $('hookHost').textContent + (enabled ? ' · 自动推送已开启' : ' · 已暂停') : '';
  }
  renderHook();
  window.addEventListener('vaultChange',renderHook);
  $('saveHook').onclick = async () => {
    try {
      const address=Collection.endpoint($('hook').value.trim()).href;
      await Vault.edit({webhook:address},true);
      $('hook').value='';
    } catch { $('hookStatus').textContent='请检查 HTTP 或 HTTPS 地址和存储权限'; }
  };
  $('autoHook').onchange = async () => {
    try{await Vault.edit({},$('autoHook').checked)}
    catch(e){renderHook();$('hookStatus').textContent=e.message}
  };
  $('forgetHook').onclick = async () => {
    try{
      await Vault.edit({webhook:null},false);
      $('hook').value='';
      $('hookStatus').textContent='地址已清除，正在运行的任务不受影响';
    }catch(e){$('hookStatus').textContent=e.message}
  };
  $('testHook').onclick = async () => {
    $('testHook').disabled = true;
    try {
      const address = await authorize();
      const status = await postBatch(address,{event:'webhook.test',products:[]});
      $('hookStatus').textContent = '测试成功 · HTTP ' + status;
    } catch(e) { $('hookStatus').textContent = '测试失败 · ' + e.message; }
    finally { $('testHook').disabled = false; }
  };
  async function authorize(cloud=false, address=$('hook').value.trim() || hookSettings().address) {
    const url = address ? Collection.endpoint(address) : null;
    if (!url && !cloud) throw Error('请填写 Webhook 地址');
    const origins = url ? [url.protocol + '//' + url.hostname + '/*'] : [];
    if (cloud) origins.push('https://picui.cn/*');
    if (!await chrome.permissions.request({origins})) throw Error('未授权接收地址');
    return url?.href;
  }

  function summary({stats: s}) {
    return (s.related ? '主商品 '+s.primary+' 件，追加 '+s.related+' 件，' : '') + '成功 ' + s.success + '，失败 ' + s.failed + '，待处理 ' + s.pending + '，跳过 ' + s.skipped;
  }

  async function history(send,archive=false) {
    try {
      const desk=send?(await chrome.storage.local.get('fishAgent')).fishAgent:null;
      const deskId=desk?.returnResults&&desk.token?desk.id:null;
      const address=send&&!deskId?await authorize():null;
      const options = await selection();
      const result = await Collection.read(chrome.storage.local, options);
      if (!result) throw Error('没有匹配的本地批次');
      if (archive) {
        if (!result.finished) throw Error('请先恢复并完成该批次');
        return await Collection.archive(result);
      }
      if (!send) return Collection.download(result);
      if (!result.finished) throw Error('任务尚未完成，请先恢复');
      const status = await deliverBatch({address,deskId},result);
      log('已发送 HTTP ' + status + '，' + summary(result));
    } catch (e) { log(e.message); }
  }
  $('saveArchive').onclick = () => history(false,true);
  $('saveLast').onclick = () => history(false);
  $('sendLast').onclick = () => history(true);

  chrome.storage.local.get(['last','lastSeller']).then(async ({last,lastSeller}) => {
    if (single || keywordInput.value || $('share').value) return;
    if (lastSeller) {
      $('share').value = lastSeller.shareUrl || lastSeller.url;
      display(lastSeller);
    }
    if (!last || (last.seller && last.seller.id !== lastSeller?.id)) return;
    setSource(!!last.seller, !!last.item);
    if (last.item) $('itemLink').value = last.item.url;
    if (!last.item) {
      if (!last.seller) keywordInput.value = last.keyword;
    }
    const name = Collection.key(last);
    const receipt = 'receipt:' + name;
    const saved = await chrome.storage.local.get([name, receipt]);
    const job = saved[name];
    if (!job) return;
    log('最近任务：' + (job.finished ? '已完成' : '可恢复') + '，已保存 ' + job.page + ' 页');
    if (job.finished) log(summary(await Collection.read(chrome.storage.local, last)));
    if (saved[receipt]?.batchId === job.batchId) log(saved[receipt].message);
  });

  async function openSource({keyword,seller,item}) {
    const url = item?.url || seller?.url || 'https://www.goofish.com/search?q=' + encodeURIComponent(keyword);
    const tab = await chrome.tabs.create({url, active: false});
    for (let i = 0; i < 100; i++) {
      await new Promise(resolve => setTimeout(resolve, 300));
      const current = await chrome.tabs.get(tab.id);
      if (current.status !== 'complete') continue;
      const loaded = new URL(current.url);
      if (loaded.origin !== 'https://www.goofish.com' || (item ? loaded.pathname !== '/item' || loaded.searchParams.get('id') !== item.id : seller ? loaded.searchParams.get('userId') !== seller.id : loaded.searchParams.get('q') !== keyword)) continue;
      try {
        if ((await chrome.tabs.sendMessage(tab.id, {action:'ping'}))?.status === 'ok') return tab.id;
      } catch {}
    }
    throw Error('页面未就绪，请检查新标签页、登录状态和插件权限');
  }

  $('resumeJob').onclick=()=>{if(!startButton.disabled)run(true)};
  startButton.onclick=()=>run(false);
  async function run(resume) {
    if (!__OSS_OK) return log('请稍后重试或检查 NOTICE.txt');
    startButton.disabled = true;
    try {
      if(await Vault.ready===false)throw Error('读取配置失败，请重新加载插件');
      const cloud = $('cloud').checked;
      const secret = cloud ? readPicToken() : '';
      if (cloud && !secret) throw Error('请填入 PicUI Token');
      const hook = hookSettings();
      const {fishAgent:desk}=await chrome.storage.local.get('fishAgent');
      const deskId=desk?.returnResults&&desk.token?desk.id:null;
      if(deskId){
        hook.enabled=false;
        if(!resume&&!cloud){
          let online=false;
          try{
            const probe=await fetch(desk.address+'/api/discover',{redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(2000)});
            online=(await probe.json()).service==='fishdesk';
          }catch{}
          if(online){
            const kind=single?'item':sellerMode?'seller':'keyword';
            const target=single?$('itemLink').value:sellerMode?$('share').value:keywordInput.value;
            if(!target.trim())throw Error('请先填写采集目标');
            const body={agent:desk.id,kind,target,mode:$('mode').value,
              pageCount:+$('pageCount').value,startPage:+$('startPage').value,
              delayMs:Math.round(1000*+$('delay').value),collectDetail:single||collectDetailCheckbox.checked,
              relatedLimit:$('relatedCount').disabled?0:+$('relatedCount').value};
            log('正在提交到工作台…');
            const r=await fetch(desk.address+'/api/collections',{method:'POST',redirect:'error',credentials:'omit',
              headers:{'Content-Type':'application/json','X-Fish-Desk':'1',Authorization:'Bearer '+desk.token},
              body:JSON.stringify(body),signal:AbortSignal.timeout(9000)})
              .catch(()=>{throw Error('提交未确认，请在工作台检查任务，避免重复采集')});
            const data=await r.json().catch(()=>({}));
            if(!r.ok||!data.id)throw Error(data.error||'工作台拒绝任务，请检查设备权限');
            return log('任务 #'+data.id+(data.duplicate?' 已在队列':' 已提交至工作台')+' · 结果自动入库');
          }
          log('工作台离线，先在本机采集，恢复连接后自动补传');
        }
      }
      if ($('hook').value.trim()) throw Error('请先保存新 Webhook 地址，或清空输入框');
      const address = (hook.enabled || cloud) ? await authorize(cloud, hook.enabled ? hook.address : null) : null;
      if (sellerMode && !seller) await identify();
      const options = await selection();
      const mode = options.item ? 'full' : resume ? 'resume' : $('mode').value;
      const concurrentCount = options.item ? 1 : $('concurrentCount').valueAsNumber;
      let pageCount = options.item ? 1 : pageCountInput.valueAsNumber;
      let startPage = options.item ? 1 : $('startPage').valueAsNumber;
      const delayMs = $('delay').valueAsNumber * 1000;
      if (!delayMs || !$('delay').checkValidity()) throw Error('等待间隔为 0.5–120 秒，最多三位小数');
      if (!options.item) {
        if (!$('concurrentCount').checkValidity() || !concurrentCount ||
            !pageCountInput.checkValidity() || !pageCount) throw Error('页数应为 1–100，并发数为 1–5');
      }
      const exportType = $('exportType').value;
      const name = Collection.key(options);
      const previous = (await chrome.storage.local.get(name))[name];
      if (mode === 'resume') {
        if (!previous) throw Error('当前关键词和详情选项没有断点');
        pageCount = previous.pageCount;
        startPage = previous.startPage || 1;
      } else if (previous && !previous.finished && !confirm('新任务会替换当前断点，继续吗？')) return;
      if (!$('relatedCount').checkValidity()) throw Error('推荐数量为 1–100 的整数');
      options.relatedLimit=resume && !options.item ? previous.relatedLimit||0 : $('relatedCount').disabled ? 0 : $('relatedCount').valueAsNumber;
      Collection.validateRange(startPage,pageCount);
      await chrome.storage.local.set({last: {...options, startPage,pageCount,delayMs,prefVersion:25}});
      log('正在打开采集页，采集期间请保留该标签页');
      const tabId = await openSource(options);
      let token, uploadTicket;
      if (cloud) {
        uploadTicket=crypto.randomUUID();
        await chrome.storage.session.set({['picTicket:'+tabId]:{id:uploadTicket,secret}});
        resetTokenInput();
        $('cloud').checked=false;
        $('cloud').dispatchEvent(new Event('change'));
      }
      if (address||deskId) {
        token = crypto.randomUUID();
        await chrome.storage.session.set({['delivery:' + tabId]: {
          ...options, token, tabId, deskId, address, expires: Date.now() + 86400000
        }});
        $('hook').value = '';
      }
      const reply = await chrome.tabs.sendMessage(tabId, {
        action: 'collect', ...options, mode, startPage, pageCount, delayMs, concurrentCount, token, uploadTicket,
        exportType
      });
      if (!reply?.success) throw Error(reply?.error || '任务中断，请选择恢复');
      updateProgress(1, 1, '已完成');
      if (reply.result.seller && seller?.id === reply.result.seller.id) display(reply.result.seller);
      log(summary(reply.result));
      reply.outputs.forEach(log);
    } catch (e) { log(e.message); }
    finally { startButton.disabled = false; }
  };
  chrome.runtime.onMessage.addListener(request => {
    if (request.action === 'progress') updateProgress(request.current, request.total, request.status);
  });
});
