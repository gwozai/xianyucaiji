importScripts('collection.js', 'webhook.js', 'insights.js','image-fetch.js','picui.js');
chrome.tabs.onRemoved.addListener(tabId=>chrome.storage.session.remove(['picTicket:'+tabId,'delivery:'+tabId]));
let activeTabs = new Set();

const __OSS_TOKEN = "OSS-NOTICE-3E5F8A7C-2025-09";
let __OSS_OK = false;
const ready = (async function __verifyOssNoticeBG() {
  try {
    const mf = chrome.runtime && chrome.runtime.getManifest ? chrome.runtime.getManifest() : null;
    if (!mf || mf.x_oss_notice !== __OSS_TOKEN) throw new Error("manifest x_oss_notice missing or changed");
    const res = await fetch(chrome.runtime.getURL("NOTICE.txt"));
    const txt = await res.text();
    if (!txt || !txt.includes(__OSS_TOKEN)) throw new Error("NOTICE token mismatch");
    __OSS_OK = true;
  } catch (e) {
    console.error("OSS Notice verification failed (background):", e && e.message ? e.message : e);
    __OSS_OK = false;
  }
})();

function handleRequest(request, sender, sendResponse) {
  if (request.action==='uploadPic' || request.action==='closeUpload') {
    PicUI.send(request,sender).then(sendResponse,e=>sendResponse({error:e.message,stop:!!e.stop}));
    return true;
  }
  if (request.action === 'archive') {
    const hash=encodeURIComponent(Collection.key(request));
    const url=chrome.runtime.getURL('archive.html?batch='+encodeURIComponent(request.batchId)+'#'+hash);
    chrome.tabs.create({url}).then(()=>sendResponse({ok:true}),e=>sendResponse({error:e.message}));
    return true;
  }
  if (request.action === 'deliver') {
    (async () => {
      await ready;
      if (!__OSS_OK) throw Error('NOTICE 校验失败');
      const token = 'delivery:' + sender.tab?.id;
      const target = (await chrome.storage.session.get(token))[token];
      if (!target || target.token !== request.token || target.tabId !== sender.tab?.id || target.expires < Date.now()) throw Error('发送授权已过期，请手动发送');
      if (request.productId) {
        const id = request.productId;
        if (!/^\d+$/.test(id)) throw Error('无效商品 ID');
        const name = Collection.key(target);
        const key = request.related ? Collection.relatedKey(target,id) : Collection.rowKey(target,id);
        const records = await chrome.storage.local.get([name,key]);
        const job = records[name], row = records[key];
        if (job?.batchId !== request.batchId || row?.status !== 'success' ||
            !(request.related ? job.relatedIds : job.ids)?.includes(id)) throw Error('商品记录已变化');
        const {recommendations,...product} = row;
        if (recommendations) product.recommendedIds = recommendations.map(p=>p.id);
        return postBatch(target.address, {
          event:'product.saved', batchId:job.batchId, keyword:job.keyword,
          seller:job.seller && {id:job.seller.id,name:job.seller.name},
          products:[product],
          picui:job.picRequested ? await Collection.imageLinks(chrome.storage.local,job.batchId,{products:[product]}) : undefined
        });
      }
      await chrome.storage.session.remove(token);
      const result = await Collection.read(chrome.storage.local, target);
      if (!result?.finished || result.batchId !== request.batchId) throw Error('批次已变更或未完成');
      return postBatch(target.address, {...result,event:'batch.completed',products:[]});
    })().then(status => sendResponse({status}), e => sendResponse({error: e.message}));
    return true;
  }
  if (request.action === 'cleanup') {
    cleanupAll();
  }
  if (request.action === 'fetchDetail') {
    let responseReceived = false;
    let timeoutId = null;

    const cleanup = (tab) => {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
      if (tab && tab.id) {
        activeTabs.delete(tab.id);
        chrome.tabs.remove(tab.id).catch(() => {});
      }
    };

    const waitForFullLoad = async (tabId) => {
      // 等待页面基本加载完成
      await new Promise((resolve, reject) => {
        const finish = error => {
          clearTimeout(timer);
          chrome.tabs.onUpdated.removeListener(listener);
          if (error) reject(error);
          else resolve();
        };
        const listener = (id, info) => {
          if (id === tabId && info.status === 'complete') finish();
        };
        const timer = setTimeout(() => finish(new Error('页面加载超时')), 15000);
        chrome.tabs.onUpdated.addListener(listener);
        chrome.tabs.get(tabId).then(tab => listener(tab.id, tab), finish);
      });

      // 等待关键元素出现
      await chrome.scripting.executeScript({
        target: { tabId },
        func: () => {
          return new Promise((resolve, reject) => {
            let attempts = 0;
            const maxAttempts = 20;
            const checkElements = () => {
              const price = document.querySelector('[class*="price"]');
              const userInfo = document.querySelector('[class*="user-info"]');
              const mainContent = document.querySelector('#content');
              const description = document.querySelector('[class*="notLoginContainer"] [class*="main"]');

              if (mainContent && (description || document.querySelector('[class*="item-description"]'))) {
                resolve();
              } else {
                attempts++;
                if (attempts >= maxAttempts) {
                  reject(new Error('关键元素加载超时'));
                } else {
                  setTimeout(checkElements, 500);
                }
              }
            };
            checkElements();
          });
        }
      });

      // 额外等待以确保动态内容加载完成
      await new Promise(resolve => setTimeout(resolve, 2000));
    };

    async function createTab(url) {
      return chrome.tabs.create({
        url: url,
        active: false
      });
    }

    (async () => {
      let tab = null;
      try {
        const related=request.related;
        const extraTime=related?.limit ? Math.min(150000,15000+related.limit*1500)+5000 : 0;
        await ready;
        if (!__OSS_OK) throw Error("NOTICE 校验失败");
        timeoutId = setTimeout(() => {
          if (!responseReceived) {
            cleanup(tab);
            responseReceived = true;
            sendResponse({ success: false, error: '获取详情超时' });
          }
        }, 55000+extraTime);

        // 创建新标签页
        if (!Collection.productId(request.url)) throw Error('无效商品地址');
        // A single-item task already runs in the target tab. Leave it open for export.
        const reuse = sender.tab?.url === request.url;
        if (!reuse) {
          tab = await createTab(request.url);
          activeTabs.add(tab.id);
        }
        const tabId = reuse ? sender.tab.id : tab.id;

        // 等待页面完全加载
        await waitForFullLoad(tabId);

        // 执行数据采集脚本
        const [result] = await chrome.scripting.executeScript({
          target: { tabId },
          args:[related || null, Collection.productId(request.url),request.metricsOnly===true],
          func: async (related, expectedId, metricsOnly) => {
            if (Collection.productId(location.href) !== expectedId) throw Error('商品页面已切换，请重试');
            const selectors = {
              location: {
                primary: '#content > div.item-container--yLJD5VZj > div.item-user-container--fbTUeNre > a > div > div.item-user-info-text--tKOlwunK > div.item-user-info-intro--ZN1A0_8Y > div:nth-child(1)',
                backup: [
                  '[class*="item-user-info-intro"] div:first-child',
                  '[class*="user-info"] [class*="location"]'
                ]
              },
			   coverImage: {
			      primary: '#content > div.item-container--yLJD5VZj > div.item-main-container--jhpFKlaS > div.item-pic-container--G6nYF3fX > div > img',
			      backup: [
			        '[class*="item-pic-container"] img',
			        '[class*="main-img"]',
			        'img[src*="item_pic"]'
			      ]
			    },
              wantCount: {
                primary: '#content > div.item-container--yLJD5VZj > div.item-main-container--jhpFKlaS > div.item-main-info--ExVwW2NW > div.tips--bJdC_yBS > div.want--ecByv3Sr > div:nth-child(1)',
                backup: [
                  '[class*="tips"] [class*="want"] > div:first-child',
                  'div[class*="want"] > div:first-child'
                ]
              },
              viewCount: {
                primary: '#content > div.item-container--yLJD5VZj > div.item-main-container--jhpFKlaS > div.item-main-info--ExVwW2NW > div.tips--bJdC_yBS > div.want--ecByv3Sr > div:nth-child(3)',
                backup: [
                  '[class*="tips"] [class*="want"] > div:nth-child(3)',
                  'div[class*="want"] > div:nth-child(3)'
                ]
              },
              price: {
                primary: '#content > div.item-container--yLJD5VZj > div.item-main-container--jhpFKlaS > div.item-main-info--ExVwW2NW > div:nth-child(1) > div > div.price--OEWLbcxC.windows--oJroL99y',
                backup: [
                  '[class*="price"]',
                  'div[class*="price"]'
                ]
              },
              shopName: {
                primary: '#content > div.item-container--yLJD5VZj > div.item-user-container--fbTUeNre > a > div > div.item-user-info-text--tKOlwunK > div.item-user-info-main--iHQtqVC2 > div.item-user-info-nick--rtpDhkmQ',
                backup: [
                  '[class*="user-info-nick"]',
                  '[class*="nick"]'
                ]
              },
              description: {
                primary: '#content > div.item-container--yLJD5VZj > div.item-main-container--jhpFKlaS > div.item-main-info--ExVwW2NW > div.notLoginContainer--hQCDYhxp > div.main--Nu33bWl6.open--gEYf_BQc > div',
                backup: [
                  '[class*="notLoginContainer"] [class*="main"] > div',
                  '[class*="main"] > div'
                ]
              }
            };

            function findElement(selectorConfig) {
              let element = document.querySelector(selectorConfig.primary);
              if (element) {
                console.log('使用主选择器成功');
                return element;
              }

              for (const backupSelector of selectorConfig.backup) {
                element = document.querySelector(backupSelector);
                if (element) {
                  console.log('使用备用选择器成功:', backupSelector);
                  return element;
                }
              }

              console.log('所有选择器都失败');
              return null;
            }

            const details = {};
            for (const [key, selectorConfig] of Object.entries(selectors)) {
              const element = findElement(selectorConfig);
              details[key] = element ? element.textContent.trim() : '';
              console.log(`${key}:`, details[key] || '未找到');
            }

            if (metricsOnly) {
              const text=document.querySelector('[class*="item-main-info"] [class*="tips"], [class*="tips"] [class*="want"]')?.innerText||'';
              details.viewCount=text.match(/[\d.,，]+[万亿wWkK]?\+?\s*次?浏览量?/)?.[0]||details.viewCount;
              details.wantCount=text.match(/[\d.,，]+[万亿wWkK]?\+?\s*人?想要/)?.[0]||details.wantCount;
              const price=details.price.replace(/[￥¥\s,]/g,'');
              return {viewCount:details.viewCount,wantCount:details.wantCount,
                      price:/^\d+(\.\d+)?$/.test(price)?price:null};
            }
            const extra = await globalThis.Media.detail();
            if (!extra.description) throw Error('未读取到完整商品文案');
            if(related?.limit) {
              try { Object.assign(extra,await globalThis.Recommendations.collect(related)); }
              catch { extra.recommendationStatus='error'; }
            }
            if (Collection.productId(location.href) !== expectedId) throw Error('商品页面已切换，请重试');
            return {...details, ...extra};
          }
        });

        if (!result?.result) throw Error('详情页不可读，请检查访问状态');
        if (!responseReceived) {
          responseReceived = true;
          sendResponse({ success: true, details: result.result });
        }

        cleanup(tab);
      } catch (error) {
        console.error('获取详情失败:', error);
        if (!responseReceived) {
          responseReceived = true;
          sendResponse({ success: false, error: error.message });
        }
        cleanup(tab);
      }
    })();

    return true; // 保持消息通道开启
  }
}
chrome.runtime.onMessage.addListener(handleRequest);

function cleanupAll() {
  for (const tabId of activeTabs) {
    chrome.tabs.remove(tabId).catch(() => {});
  }
  activeTabs.clear();
}

chrome.runtime.onSuspend.addListener(cleanupAll);
// Flask never supplies an arbitrary URL or script. Only a numeric item ID is accepted.
let polling=false;
async function pollFish() {
  if(polling)return;
  polling=true;
  try{
    const {fishAgent}=await chrome.storage.local.get('fishAgent');
    if(!fishAgent||activeTabs.size)return;
    const url=Collection.endpoint(fishAgent.address);
    const match=url.pathname.match(/^\/webhook\/xianyu\/([a-zA-Z0-9_-]+)$/);
    if(!match)throw Error('请检查工作台地址');
    async function send(action,fields={}){
      const response=await fetch(url.origin+'/api/agent',{
        method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+match[1]},
        credentials:'omit',redirect:'error',signal:AbortSignal.timeout(12000),
        body:JSON.stringify({action,agent:fishAgent.id,...fields})
      });
      if(!response.ok)throw Error('连接失败 HTTP '+response.status);
      return response.json();
    }
    const {job,paused}=await send('claim');
    let status=paused?'队列暂停':'在线 · 等待任务';
    if(job){
      if(!/^[0-9]{1,24}$/.test(job.pid))throw Error('商品编号无效');
      const url='https://www.goofish.com/item?id='+job.pid;
      await chrome.storage.local.set({fishStatus:'更新中 · '+job.pid});
      const result=await new Promise(resolve=>handleRequest({action:'fetchDetail',url,metricsOnly:true},{},resolve));
      const reply=await send('finish',{id:job.id,lease:job.lease,
        ...(result.success?{values:result.details}:{error:result.error||'页面不可读'})});
      status=reply.ok?'已更新 '+job.pid:'采集失败，请检查登录和任务记录';
    }
    await chrome.storage.local.set({fishStatus:status+' · '+new Date().toLocaleTimeString()});
  }catch(e){
    await chrome.storage.local.set({fishStatus:'连接异常，请检查地址和授权'});
  }finally{polling=false}
}
async function enablePolling(){
  if(!(await chrome.storage.local.get('fishAgent')).fishAgent)return;
  await chrome.alarms.create('fishRefresh',{periodInMinutes:1});
  await pollFish();
}
chrome.alarms.onAlarm.addListener(a=>{if(a.name==='fishRefresh')pollFish()});
chrome.runtime.onStartup.addListener(enablePolling);
chrome.runtime.onInstalled.addListener(enablePolling);
chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
  if(msg.action!=='fishStart'||sender.url!==chrome.runtime.getURL('popup.html'))return;
  enablePolling().catch(()=>{});
  respond({ok:true});
});
