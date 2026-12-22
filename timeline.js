// Read only the public review body and its attachments. Never collect reviewer avatars.
globalThis.Timeline = (() => {
  const text = node => node?.innerText.trim() || '';
  const append = '[class*="appendRate--"]', reply = '[class*="reply--"]';
  function review(node) {
    const parts = selector => [...node.querySelectorAll(selector)].map(n=>({
      text:text(n.querySelector('[class*="feedback--"]')) || text(n), images:Media.images(n)
    }));
    const main = [...node.querySelectorAll('[class*="feedback--"]')].filter(n=>!n.closest(append+','+reply));
    const pictures = [...node.querySelectorAll('[class*="imgList--"] img,img[class*="rateImg--"],[class*="rateImg--"] img')]
      .filter(n=>!n.closest(append+','+reply));
    return {text:main.map(text).join('\n'), date:text(node.querySelector('[class*="timeIp--"]')).match(/\d{4}-\d\d-\d\d(?: \d\d:\d\d:\d\d)?/)?.[0] || null,
      positive:node.querySelector('[class*="goodRate--"]') ? true : null,
      images:Media.unique(pictures.map(Media.source)), followUps:parts(append), replies:parts(reply)};
  }
  async function feed(root, type, expected, progress, onPage, delayMs=0) {
    const isReview = type === 'reviews';
    const label = isReview ? '评价' : '动态';
    const tab = [...root().querySelectorAll('[class*="tabWrap--"] :is(li,[class*="li--"]),[role="tab"]')]
      .find(el=>text(el).includes(label));
    const items = [], result = {status:'not_shown',items};
    if (!tab) return result;
    const initial = location.href;
    const selector = isReview ? '[class*="rateItem--"]' :
      '[class*="dynamicItem" i],[class*="dynamic-item" i],[class*="activityItem" i],[class*="post-item" i],[class*="momentItem" i]';
    const rows = () => [...(root()?.querySelectorAll(selector) || [])].filter(n=>n.getClientRects().length);
    tab.click();
    const seen = new Set();
    let page = 1;
    const opened = new WeakSet();
    for (;;) {
      if (new URL(location.href).searchParams.get('userId') !== new URL(initial).searchParams.get('userId')) throw Error('商家页面已变化');
      let nodes = rows();
      for (let i=0;i<16 && !nodes.length;i++) {await Media.wait(400);nodes = rows();}
      if (isReview) {
        const panel = root()?.querySelector('[class*="rate--"]');
        if (panel) Object.assign(result,Seller.reviewStats(text(panel.querySelector('[class*="filterTab--"]') || panel).slice(0,160)));
      }
      if (!nodes.length) { result.status = expected===0 ? 'complete' : 'unavailable';break; }
      const fold = root()?.querySelector('[class*="foldableNum--"]');
      if (isReview && fold && !opened.has(fold) && !fold.parentElement.querySelector(selector)) {
        opened.add(fold);
        fold.click();
        await Media.wait(350);
        nodes=rows();
      }
      const before = items.length;
      const repeats = new Map();
      for (const node of nodes) {
        for (const img of node.querySelectorAll('img')) {
          if (!Media.source(img)) {img.scrollIntoView({block:'center'});await Media.wait(250);}
        }
        const entry = isReview ? review(node) : {text:text(node),images:Media.images(node)};
        const base = node.dataset.id || JSON.stringify([entry.date,entry.text,entry.followUps?.map(x=>x.text)]);
        const occurrence = (repeats.get(base)||0)+1;
        repeats.set(base,occurrence);
        const key = base+'#'+occurrence;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push(entry);
      }
      progress(items.length,Number.isInteger(expected)?expected:items.length,'已读取'+items.length+'条'+label);
      result.status='partial';
      await onPage(result);
      if (Number.isInteger(expected) && expected>0 && items.length>=expected) {result.status='complete';break;}
      if (before === items.length) break;
      const panel = nodes.at(-1).closest('[class*="rate--"],[class*="dynamic--"]') || root();
      const next = panel.querySelector('button[aria-label="下一页"],button[class*="next" i]');
      if (next?.disabled || /没有更多|到底了|已加载全部/.test(text(panel).slice(-40))) {
        if (!Number.isInteger(expected)) result.status='end_reached';
        break;
      }
      await Media.wait(delayMs);
      const last = nodes.at(-1);
      const more=[...panel.querySelectorAll('button,[role="button"]')].find(el=>/^(加载更多|查看更多评价|更多动态)$/.test(text(el)));
      if (next || more) (next || more).click();
      else {
        last.scrollIntoView({block:'end'});
        let scroller=last.parentElement;
        while(scroller && scroller!==document.body) {
          if (scroller.scrollHeight>scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY)) {
            scroller.scrollTop=scroller.scrollHeight;
            break;
          }
          scroller=scroller.parentElement;
        }
        window.scrollTo(0,document.documentElement.scrollHeight);
      }
      const signature=text(last);
      for(let i=0;i<16;i++){
        await Media.wait(400);
        const updated=rows();
        if(updated.length && (updated.length!==nodes.length || text(updated.at(-1))!==signature)) break;
      }
      if (++page>1000) break;
    }
    if(isReview) {
      result.missingPictureRows = Number.isInteger(result.withImages) ?
        Math.max(0,result.withImages-items.filter(r=>r.images.length||r.followUps.some(x=>x.images.length)).length) : null;
      if (result.missingPictureRows>0 && result.status==='complete') result.status='partial';
    }
    return result;
  }
  return {feed,review};
})();
