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
    if(sellerMode!==active) {
      pageCountInput.value = active ? 100 : 5;
      $('startPage').value = 1;
    }
    sellerMode = active;
    $('bySeller').setAttribute('aria-pressed', String(active));
    $('byKeyword').setAttribute('aria-pressed', String(!active && !single));
    $('sellerPanel').hidden = !active;
    $('searchPanel').hidden = active || single;
    if (single) {
      startButton.textContent = '采集这件商品';
      $('status').textContent = '采集商品全文和详情图，不扫描商家主页';
      return;
    }
    $('begin').textContent = active ? '起始批次' : '起始页';
    $('limit').textContent = active ? '结束批次' : '结束页';
    startButton.textContent = active ? '采集商家商品' : '采集搜索结果';
    $('status').textContent = active ? '选择 ZIP 保存图片文件和离线报告' : '按关键词搜索商品';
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
    $('credentials').hidden = !$('cloud').checked;
    if (!$('cloud').checked) resetTokenInput();
  };
  $('manage').onclick = () => chrome.tabs.create({url:chrome.runtime.getURL('picui.html')});
  const hookKey = 'webhook.settings';
  function hookSettings() {
    return JSON.parse(localStorage.getItem(hookKey) || '{}');
  }
  function renderHook() {
    const {address,enabled} = hookSettings();
    $('hookRow').hidden = $('forgetHook').hidden = !address;
    $('autoHook').checked = !!enabled;
    $('hookHost').textContent = address ? (address.startsWith('http:') ? 'HTTP 明文 · ' : '') + new URL(address).host : '';
    $('hook').placeholder = address ? '已保存，输入新地址可替换' : 'https://…/webhook/…';
    $('hookStatus').textContent = address ? '已保存 · ' + $('hookHost').textContent + (enabled ? ' · 自动推送已开启' : ' · 已暂停') : '';
  }
  async function showAgent(){
    const {fishAgent,fishStatus}=await chrome.storage.local.get(['fishAgent','fishStatus']);
    $('agentEnabled').checked=!!fishAgent;
    $('agentStatus').textContent=fishAgent ? '设备 '+fishAgent.id.slice(0,8)+' · '+(fishStatus||'等待连接') : '调度未启用';
  }
  async function stopAgent(){
    await chrome.storage.local.remove(['fishAgent','fishStatus']);
    await chrome.alarms.clear('fishRefresh');
    await showAgent();
  }
  $('agentEnabled').onchange=async()=>{
    if (!$('agentEnabled').checked) return stopAgent();
    try {
      const address=hookSettings().address;
      if(!address || $('hook').value.trim() || !/^\/webhook\/xianyu\/[a-zA-Z0-9_-]+$/.test(new URL(address).pathname))
        throw Error('请先保存鱼集工作台的完整 Webhook 地址');
      await authorize(false,address);
      const id=(await chrome.storage.local.get('fishDevice')).fishDevice||crypto.randomUUID();
      await chrome.storage.local.set({fishAgent:{address,id},fishDevice:id});
      await chrome.runtime.sendMessage({action:'fishStart'});
      await showAgent();
    } catch(e){await stopAgent();$('hookStatus').textContent=e.message}
  };
  chrome.storage.onChanged.addListener(changes=>{
    if(changes.fishStatus||changes.fishAgent)showAgent();
  });
  showAgent();
  renderHook();
  window.addEventListener('storage', e => { if (e.key === hookKey) renderHook(); });
  $('saveHook').onclick = async () => {
    try {
      const address = Collection.endpoint($('hook').value.trim()).href;
      if(address!==hookSettings().address)await stopAgent();
      localStorage.setItem(hookKey, JSON.stringify({address,enabled:true}));
      $('hook').value = '';
      renderHook();
    } catch { $('hookStatus').textContent = '请检查 HTTP 或 HTTPS 地址和存储权限'; }
  };
  $('autoHook').onchange = () => {
    localStorage.setItem(hookKey, JSON.stringify({...hookSettings(),enabled:$('autoHook').checked}));
    renderHook();
  };
  $('forgetHook').onclick = async () => {
    await stopAgent();
    localStorage.removeItem(hookKey);
    $('hook').value = '';
    renderHook();
    $('hookStatus').textContent = '地址已清除，正在运行的任务不受影响';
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
      const address = send ? await authorize() : null;
      const options = await selection();
      const result = await Collection.read(chrome.storage.local, options);
      if (!result) throw Error('没有匹配的本地批次');
      if (archive) {
        if (!result.finished) throw Error('请先恢复并完成该批次');
        return await Collection.archive(result);
      }
      if (!send) return Collection.download(result);
      if (!result.finished) throw Error('任务尚未完成，请先恢复');
      const status = await postBatch(address, result);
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
      collectDetailCheckbox.checked = last.collectDetail;
      pageCountInput.value = last.pageCount;
      $('startPage').value = last.startPage || 1;
    }
    // Version 1.6.0 forced both values to zero for single items.
    const legacyItem = last.item && last.delayMs === 0;
    $('related').checked = legacyItem || last.relatedLimit !== 0;
    $('relatedCount').value = last.relatedLimit || 10;
    $('delay').value = (last.delayMs || 2000)/1000;
    syncRelated();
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

  startButton.onclick = async () => {
    if (!__OSS_OK) return log('请稍后重试或检查 NOTICE.txt');
    startButton.disabled = true;
    try {
      const cloud = $('cloud').checked;
      const secret = cloud ? readPicToken() : '';
      if (cloud && !secret) throw Error('请填入 PicUI Token');
      const hook = hookSettings();
      if ($('hook').value.trim()) throw Error('请先保存新 Webhook 地址，或清空输入框');
      const address = (hook.enabled || cloud) ? await authorize(cloud, hook.enabled ? hook.address : null) : null;
      if (sellerMode && !seller) await identify();
      const options = await selection();
      const mode = options.item ? 'full' : $('mode').value;
      const concurrentCount = options.item ? 1 : $('concurrentCount').valueAsNumber;
      let pageCount = options.item ? 1 : pageCountInput.valueAsNumber;
      let startPage = options.item ? 1 : $('startPage').valueAsNumber;
      const delayMs = $('delay').valueAsNumber * 1000;
      if (!delayMs || !$('delay').checkValidity()) throw Error('等待间隔为 0.5–120 秒，按 0.5 秒递增');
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
        $('startPage').value=startPage;
        pageCountInput.value=pageCount;
      } else if (previous && !previous.finished && !confirm('新任务会替换当前断点，继续吗？')) return;
      if(mode==='resume'){
        $('related').checked=!!previous.relatedLimit;
        $('relatedCount').value=previous.relatedLimit || 10;
        syncRelated();
      }
      if (!$('relatedCount').checkValidity()) throw Error('推荐数量为 1–100 的整数');
      options.relatedLimit=$('relatedCount').disabled ? 0 : $('relatedCount').valueAsNumber;
      Collection.validateRange(startPage,pageCount);
      await chrome.storage.local.set({last: {...options, startPage,pageCount,delayMs}});
      log('正在打开采集页，采集期间请保留该标签页');
      const tabId = await openSource(options);
      let token, uploadTicket;
      if (cloud) {
        uploadTicket=crypto.randomUUID();
        await chrome.storage.session.set({['picTicket:'+tabId]:{id:uploadTicket,secret}});
        resetTokenInput();
        $('cloud').checked=false;
        $('credentials').hidden=true;
      }
      if (address) {
        token = crypto.randomUUID();
        await chrome.storage.session.set({['delivery:' + tabId]: {
          ...options, token, tabId, address, expires: Date.now() + 86400000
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
