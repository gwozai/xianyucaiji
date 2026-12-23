// Shared by the search tab and the popup. Each keyword/mode owns one resumable batch.
globalThis.Collection = (() => {
  const localKey = ({keyword, collectDetail, seller, item}) => item ? "item:" + item.id : seller ? "seller:" + seller.id + ":" + !!collectDetail : 'job:' + JSON.stringify([keyword.trim(), !!collectDetail]);
  const key = job => (job.remote ? 'desk:' : '')+localKey(job);
  const rowKey = (job, id) => key(job) + ':' + id;

  const relatedKey=(job,id)=>key(job)+':related:'+id;
  const imageRef=(batchId,url)=>'picui:'+batchId+':'+url;
  function imageName(batchId,path,ext) {
    return 'xianyu_'+batchId+'_'+path.replace(/[^a-zA-Z0-9_-]/g,'_')+'.'+ext;
  }
  function validateRange(start,end) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start<1 || end>100 || start>end)
      throw Error('范围须在 1–100 内，起始值不能大于结束值');
  }

  function productId(href) {
    const url = new URL(href);
    if (!/^https?:$/.test(url.protocol) || !/(^|\.)(goofish\.com|idle\.fish)$/.test(url.hostname)) return null;
    const id = url.searchParams.get('id') || url.searchParams.get('itemId') ||
      url.pathname.match(/\/(?:item|detail)\/(\d+)/)?.[1];
    return /^\d+$/.test(id) ? id : null;
  }

  async function imageLinks(store,batchId,scope) {
    const assets=Insights.plan(scope);
    const records=await store.get(assets.map(a=>imageRef(batchId,a.url)));
    return assets.map(({path,url})=>{
      const row=records[imageRef(batchId,url)];
      return {path,source:url,name:row?.name,hostedUrl:row?.url||null,error:row?.error};
    });
  }

  async function read(store, options) {
    const name = key(options);
    const job = (await store.get(name))[name];
    if (!job) return null;
    const keys = [...job.ids.map(id=>rowKey(job,id)),...(job.relatedIds||[]).map(id=>relatedKey(job,id))];
    const rows = await store.get(keys);
    const products = keys.map(k=>{
      const {recommendations,...row}=rows[k];
      if (recommendations) row.recommendedIds=recommendations.map(p=>p.id);
      return row;
    });
    const failed = products.filter(p => p.status === 'failed').length;
    const success = products.filter(p => p.status === 'success').length;
    const total = products.length;
    const stats = {total, success, failed, pending: total - success - failed, skipped: job.skipped.length};
    stats.primary=job.ids.length;
    stats.related=job.relatedIds?.length||0;
    const {ids, skipped, relatedIds, ...metadata} = job;
    const result = {...metadata, stats, products};
    if (globalThis.Insights) {
      result.analysis = Insights.analyze(result);
      if (job.picRequested) result.picui = await imageLinks(store,job.batchId,result);
    }
    return result;
  }

  async function run(options, {store, scan, detail, progress, reviews, onProduct}) {
    const name = key(options);
    const previous = (await store.get(name))[name];
    const resume = options.mode === 'resume';
    if (resume && !previous) throw Error('该关键词和采集模式没有断点');
    const job = resume ? previous : {
      ...(options.remote?{remote:true}:{}), batchId: options.remoteBatch || crypto.randomUUID(), ...(options.item ? {item:options.item} : {}), ...(options.seller ? {seller:options.seller} : {}), keyword: options.keyword, collectDetail: !!options.collectDetail,
      incremental: options.mode === 'incremental', pageCount: options.pageCount,
      page: 0, scanned: false, ids: [], skipped: [], finished: false
    };
    job.relatedLimit ??= !resume && job.collectDetail ? (options.relatedLimit ?? 10) : 0;
    if (!Number.isInteger(job.relatedLimit) || job.relatedLimit<0 || job.relatedLimit>100) throw Error('推荐数量无效');
    job.startPage ??= resume ? 1 : (options.startPage ?? 1);
    if(options.uploadTicket) job.picRequested=true;
    validateRange(job.startPage,job.pageCount);
    job.delayMs = options.delayMs ?? job.delayMs ?? 0;
    if (!Number.isFinite(job.delayMs) || job.delayMs<0 || job.delayMs>120000) throw Error('等待间隔无效');
    const save = (changes = {}) => store.set({...changes, [name]: job});
    job.finished = false;
    if (resume) await save();
    if (!job.scanned) {
      const known = new Set([...job.ids, ...job.skipped]);
      const pages = job.item ? [{page:1, links:[job.item]}]
        : scan(job.pageCount, Math.max(job.page,job.startPage-1),job.delayMs);
      for await (const {page, links, seller} of pages) {
        if(page<job.startPage || page<=job.page) continue;
        if(page>job.pageCount) break;
        const unique = new Map();
        for (const link of links) {
          const id = productId(link.url);
          if (id) unique.set(id, {...link, id});
        }
        if (!unique.size && seller?.listingCount!==0) throw Error('没有识别到商品 ID，请检查登录和搜索结果后恢复');
        const old = await store.get([...unique.keys()].map(id => rowKey(job, id)));
        const changes = {};
        for (const [id, item] of unique) {
          if (known.has(id)) continue;
          known.add(id);
          const k = rowKey(job, id);
          if (job.incremental && old[k]?.status === 'success' &&
              (!job.collectDetail || !job.seller || Array.isArray(old[k].detailImages))) {
            job.skipped.push(id);
            continue;
          }
          job.ids.push(id);
          changes[k] = {...item, status: job.collectDetail ? 'pending' : 'success'};
        }
        if (seller) job.seller = seller;
        job.page = page;
        await save(changes);
        if (!job.collectDetail && onProduct) {
          for (const row of Object.values(changes)) await onProduct(job.batchId,row.id,false,row);
        }
      }
      if (job.page < job.startPage) throw Error('未到达起始页或批次，请检查范围和页面加载情况');
      job.scanned = true;
      await save();
    }
    if (job.seller && reviews && (options.feeds?.reviews!==false||options.feeds?.activity!==false)) {
      progress(1, 1, '读取信用及评价');
      await reviews(job.seller,progress,()=>save(),job.delayMs);
      await save();
    }
    const excluded=[...job.ids,...job.skipped];
    const primaryIds=new Set(excluded);
    const optionsForFeed={limit:job.relatedLimit,exclude:excluded,delayMs:job.delayMs};
    const count=Math.min(5,Math.max(1,options.concurrentCount||1));
    let nextLaunch=0;
    async function processRows(items,isRelated) {
      const queue=items.filter(p=>p.status!=='success');
      let completed=items.length-queue.length,cursor=0,fatal;
      const label=isRelated?'采集追加商品详情':'采集主商品详情';
      async function worker() {
        while (!fatal && cursor<queue.length) {
          const item=queue[cursor++];
          const now=Date.now(),launch=Math.max(now,nextLaunch);
          nextLaunch=launch+job.delayMs;
          if (launch>now) await new Promise(resolve=>setTimeout(resolve,launch-now));
          if (fatal) return;
          let data;
          try {
            data=await detail(item.url,!isRelated && job.relatedLimit ? optionsForFeed : null);
            if(data.status!=='success') throw Error(data.error || '详情字段为空');
          } catch(e) { data={status:'failed',error:e.message}; }
          const {recommendations,...details}=data;
          const row={...details,id:item.id,url:item.url,coverImage:item.coverImage || details.detailImages?.[0] || '',
            attemptedAt:new Date().toISOString(),source:isRelated?'recommendation':'primary'};
          if(job.seller || isRelated || item.title || item.listingText) {
            row.title=item.title;
            row.listingText=item.listingText;
            row.detailImages ||= [];
            row.price ||= item.price;
            row.wantCount ||= item.wantCount;
          }
          if(isRelated) {
            row.recommendedBy=item.recommendedBy;
            row.batchId=job.batchId;
          } else if(job.relatedLimit && data.status==='success') {
            const unique=new Map();
            for(const card of recommendations||[]) {
              let id;
              try {id=productId(card.url);} catch {continue;}
              if(!id || primaryIds.has(id)) continue;
              unique.set(id,{...card,id});
              if(unique.size===job.relatedLimit) break;
            }
            row.recommendations=[...unique.values()];
          }
          try {
            const k=(isRelated?relatedKey:rowKey)(job,item.id);
            await store.set({[k]:row});
            progress(++completed,items.length,label);
            if (onProduct && row.status==='success') await onProduct(job.batchId,row.id,isRelated,row);
          } catch(e) { fatal=e; }
        }
      }
      await Promise.all(Array.from({length:count},worker));
      if(fatal) throw fatal;
    }
    const primaryKeys=job.ids.map(id=>rowKey(job,id));
    const initial=await store.get(primaryKeys);
    await processRows(primaryKeys.map(k=>initial[k]),false);
    if(job.relatedLimit) {
      // Build a separate queue only from primary rows. A recommended item can
      // become a primary item in a later run without losing its own feed.
      const primary=await store.get(primaryKeys);
      const candidates=new Map();
      for(const k of primaryKeys) {
        const parent=primary[k];
        for(const card of parent.recommendations||[]) {
          if(!candidates.has(card.id)) candidates.set(card.id,{...card,recommendedBy:[]});
          candidates.get(card.id).recommendedBy.push(parent.id);
        }
      }
      const stored=await store.get([...candidates.keys()].map(id=>relatedKey(job,id)));
      const changes={},children=[];
      for(const card of candidates.values()) {
        const k=relatedKey(job,card.id),old=stored[k];
        if(job.incremental && old?.status==='success' && old.batchId!==job.batchId) continue;
        const child=old?.batchId===job.batchId ? {...old,recommendedBy:card.recommendedBy} :
          {...card,source:'recommendation',batchId:job.batchId,status:'pending'};
        children.push(child);
        changes[k]=child;
      }
      job.relatedIds=children.map(p=>p.id);
      await save(changes);
      await processRows(children,true);
    }
    job.finished = true;
    await save();
    return read(store, job);
  }

  function endpoint(value) {
    const url = new URL(value);
    if (url.username || url.password || !['https:', 'http:'].includes(url.protocol))
      throw Error('请使用 HTTP 或 HTTPS 地址，不能包含用户名密码');
    return url;
  }

  async function archive(result) {
    const response=await chrome.runtime.sendMessage({action:'archive',keyword:result.keyword,
      item:result.item, seller:result.seller && {id:result.seller.id},collectDetail:result.collectDetail,batchId:result.batchId});
    if(!response?.ok) throw Error(response?.error || '无法打开档案页');
  }
  function download(result) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], {type: 'application/json'}));
    a.download = '闲鱼-' + result.keyword + '-' + result.batchId + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  return {key, rowKey, relatedKey, imageRef, imageLinks, imageName, validateRange, productId, run, read, endpoint, archive, download};
})();
