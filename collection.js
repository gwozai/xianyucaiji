// Shared by the search tab and the popup. Each keyword/mode owns one resumable batch.
globalThis.Collection = (() => {
  const key = ({keyword, collectDetail, seller}) => seller ? "seller:" + seller.id + ":" + !!collectDetail : 'job:' + JSON.stringify([keyword.trim(), !!collectDetail]);
  const rowKey = (job, id) => key(job) + ':' + id;

  function productId(href) {
    const url = new URL(href);
    if (!/^https?:$/.test(url.protocol) || !/(^|\.)(goofish\.com|idle\.fish)$/.test(url.hostname)) return null;
    const id = url.searchParams.get('id') || url.searchParams.get('itemId') ||
      url.pathname.match(/\/(?:item|detail)\/(\d+)/)?.[1];
    return /^\d+$/.test(id) ? id : null;
  }

  async function read(store, options) {
    const name = key(options);
    const job = (await store.get(name))[name];
    if (!job) return null;
    const rows = await store.get(job.ids.map(id => rowKey(job, id)));
    const products = job.ids.map(id => rows[rowKey(job, id)]);
    const failed = products.filter(p => p.status === 'failed').length;
    const success = products.filter(p => p.status === 'success').length;
    const total = products.length;
    const stats = {total, success, failed, pending: total - success - failed, skipped: job.skipped.length};
    const {ids, skipped, ...metadata} = job;
    const result = {...metadata, stats, products};
    if (globalThis.Insights) result.analysis = Insights.analyze(result);
    return result;
  }

  async function run(options, {store, scan, detail, progress, reviews}) {
    const name = key(options);
    const previous = (await store.get(name))[name];
    const resume = options.mode === 'resume';
    if (resume && !previous) throw Error('该关键词和采集模式没有断点');
    const job = resume ? previous : {
      batchId: crypto.randomUUID(), ...(options.seller ? {seller:options.seller} : {}), keyword: options.keyword, collectDetail: !!options.collectDetail,
      incremental: options.mode === 'incremental', pageCount: options.pageCount,
      page: 0, scanned: false, ids: [], skipped: [], finished: false
    };
    const save = (changes = {}) => store.set({...changes, [name]: job});
    job.finished = false;
    if (resume) await save();
    if (!job.scanned) {
      const known = new Set([...job.ids, ...job.skipped]);
      for await (const {page, links, seller} of scan(job.pageCount, job.page)) {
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
      }
      job.scanned = true;
      await save();
    }
    if (job.seller && reviews) {
      progress(1, 1, '读取信用及评价');
      await reviews(job.seller,progress,()=>save());
      await save();
    }
    const {products, stats} = await read(store, job);
    const queue = products.filter(p => p.status !== 'success');
    let completed = stats.success, cursor = 0, fatal;
    async function worker() {
      while (!fatal && cursor < queue.length) {
        const item = queue[cursor++];
        const {id, url, coverImage} = item;
        let data;
        try {
          data = await detail(url);
          if (data.status !== 'success') throw Error(data.error || '详情字段为空');
        } catch (e) {
          data = {status: 'failed', error: e.message};
        }
        const row = {...data, id, url, coverImage, attemptedAt: new Date().toISOString()};
        if (job.seller) {
          row.title = item.title;
          row.detailImages ||= [];
          row.listingText = item.listingText;
          row.price ||= item.price;
          row.wantCount ||= item.wantCount;
        }
        try {
          await store.set({[rowKey(job, id)]: row});
          progress(++completed, products.length, '采集商品详情');
        } catch (e) { fatal = e; }
      }
    }
    const count = Math.min(5, Math.max(1, options.concurrentCount || 1));
    await Promise.all(Array.from({length: count}, worker));
    if (fatal) throw fatal;
    job.finished = true;
    await save();
    return read(store, job);
  }

  function endpoint(value) {
    const url = new URL(value);
    const local = ['localhost', '127.0.0.1'].includes(url.hostname);
    if (url.username || url.password || !(url.protocol === 'https:' || (local && url.protocol === 'http:')))
      throw Error('请使用 HTTPS 或本机 HTTP 地址，不能包含用户名密码');
    return url;
  }

  async function archive(result) {
    const response=await chrome.runtime.sendMessage({action:'archive',keyword:result.keyword,
      seller:result.seller && {id:result.seller.id},collectDetail:result.collectDetail,batchId:result.batchId});
    if(!response?.ok) throw Error(response?.error || '无法打开档案页');
  }
  function download(result) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], {type: 'application/json'}));
    a.download = '闲鱼-' + result.keyword + '-' + result.batchId + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  return {key, productId, run, read, endpoint, archive, download};
})();
