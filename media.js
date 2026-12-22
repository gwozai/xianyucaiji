// Runs in the isolated world of the profile and product tabs.
globalThis.Media = (() => {
  function source(node) {
    if (!node) return null;
    const raw = node.dataset.original || node.dataset.src || node.currentSrc || node.src ||
      getComputedStyle(node).backgroundImage.match(/url\(["']?([^"')]+)/)?.[1];
    if (!raw || /tps-2-2\.png|^data:|^blob:/.test(raw)) return null;
    try {
      const url = new URL(raw,location.href);
      if (!/^https?:$/.test(url.protocol)) return null;
      url.protocol = 'https:';
      return url.href;
    } catch { return null; }
  }
  function unique(urls) {
    const found = new Map();
    for (const url of urls.filter(Boolean)) {
      const key = url.replace(/_(?:\d+x\d+|Q\d+)[^/]*$/i,'');
      const width = Number(url.match(/_(\d+)x\d+/)?.[1] || Infinity);
      if (!found.has(key) || width > found.get(key).width) found.set(key,{url,width});
    }
    return [...found.values()].map(x=>x.url);
  }
  const images = node => unique([...node.querySelectorAll('img')].map(source));
  const wait = ms => new Promise(done=>setTimeout(done,ms));
  async function detail() {
    const container = document.querySelector('#content') || document.body;
    const area = container.querySelector('[class*="notLoginContainer"]') || container.querySelector('[class*="item-description"]');
    const expand = [...(area?.querySelectorAll('span,button,div') || [])].find(x=>/^(展开|展开全文|查看全文)$/.test(x.innerText?.trim()));
    if (expand) { expand.click(); await wait(350); }
    const copy = area?.querySelector('[class*="main--"],[class*="main"]') || area;
    const gallery = container.querySelector('[class*="item-main-window--"],[class*="item-pic-container"],[class*="gallery" i]');
    const thumbs = [...container.querySelectorAll('[class*="item-main-window-list-item--"]')];
    const all = [];
    const collect = () => {
      if (gallery) all.push(...images(gallery));
      else for(const section of container.querySelectorAll('[class*="item-main-window-carousel"],[class*="item-main-window-list--"]')) all.push(...images(section));
    };
    collect();
    for (const thumb of thumbs) {
      thumb.scrollIntoView({block:'nearest',inline:'nearest'});
      thumb.click();
      await wait(300);
      all.push(...images(thumb));
      collect();
    }
    if (copy) {
      for (const img of copy.querySelectorAll('img')) {
        if (!source(img)) {img.scrollIntoView({block:'center'});await wait(250);}
      }
      all.push(...images(copy));
    }
    const list = unique(all);
    return {description:copy?.innerText.trim() || copy?.textContent.trim() || '',
      detailImages:list, galleryCount:thumbs.length,
      imageStatus:!list.length ? 'not_found' : list.length < thumbs.length ? 'partial' : 'observed'};
  }
  return {source,unique,images,detail,wait};
})();

// Read only the item page's recommendation feed. Keep a snapshot per ID even
// when the website recycles cards while scrolling.
globalThis.Recommendations = (() => {
  const feedSelector = '[class*="item-feeds-container"],[class*="item-feeds-list-container"],[class*="feeds-list-container"],[class*="recommend-list" i],[class*="recommendList"]';
  const links = 'a[href*="/item?"],a[href*="/item/"],a[href*="/detail?"]';
  function parseCard(a) {
    const url = new URL(a.href);
    if (url.username || url.password || url.port || !/^\/(item|detail)(\/|$)/.test(url.pathname)) return null;
    const id = Collection.productId(url.href);
    if (!id) return null;
    const img = a.querySelector('[class*="feeds-image"] img,img[class*="feeds-image"],img');
    const text = selector => a.querySelector(selector)?.innerText.trim();
    return {
      id, url:'https://www.goofish.com/item?id='+id,
      title:text('[class*="main-title"],[class*="row1-wrap-title"]') || img?.alt || '',
      coverImage:Media.source(img) || '',
      price:text('[class*="price-wrap"]')?.replace(/\s/g,'') || null,
      wantCount:a.innerText.match(/([\d.]+万?)人想要/)?.[1] || null,
      listingText:a.innerText.trim()
    };
  }

  async function collect({limit,exclude=[],delayMs=1000}) {
    const blocked = new Set([...exclude,Collection.productId(location.href)]);
    const items = new Map();
    const done = reason => ({recommendations:[...items.values()], recommendationStatus:reason});
    const wait = Math.max(500,Math.min(delayMs,3000));
    const deadline=Date.now()+Math.min(150000,15000+limit*1500);
    let stale=0;
    while (Date.now()<deadline && stale<5) {
      const before=items.size;
      const feeds=[...document.querySelectorAll(feedSelector)];
      let last;
      for (const feed of feeds) {
        for (const a of feed.querySelectorAll(links)) {
          if (!a.getClientRects().length) continue;
          last=a;
          const item=parseCard(a);
          if (!item || blocked.has(item.id)) continue;
          if (!items.has(item.id) || item.coverImage) items.set(item.id,item);
          if (items.size>=limit) return done('limit');
        }
      }
      if (feeds.some(node=>/没有更多|到底了|已加载全部/.test(node.innerText.slice(-30)))) return done('end');
      stale=items.size>before ? 0 : stale+1;
      const anchor=last || feeds.at(-1);
      if (stale>1) {
        window.scrollBy(0,-Math.max(200,window.innerHeight/2));
        await Media.wait(150);
      }
      anchor?.scrollIntoView({block:'end',behavior:'instant'});
      for(let node=anchor?.parentElement;node && node!==document.body;node=node.parentElement){
        if(node.scrollHeight>node.clientHeight && /scroll|auto/.test(getComputedStyle(node).overflowY)){
          node.scrollTop=node.scrollHeight;
          break;
        }
      }
      window.scrollTo(0,document.documentElement.scrollHeight);
      await Media.wait(wait);
    }
    return done(stale>=5?'stalled':'timeout');
  }
  return {collect};
})();
