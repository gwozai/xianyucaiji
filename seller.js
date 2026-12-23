globalThis.Seller = (() => {
  function parse(text, single = false) {
    const clean = text.replaceAll('\\:', ':').replaceAll('&amp;', '&');
    const raw = clean.match(/https?:\/\/[^\s「」【】。，]+/i)?.[0];
    if (!raw && single) throw Error('请粘贴闲鱼商品链接或分享文字');
    if (!raw) throw Error('请粘贴闲鱼号分享口令或商家主页链接');
    const url = new URL(raw);
    if (url.username || url.password || url.port) throw Error('无效的分享地址');
    url.protocol = 'https:';
    if (url.hostname === 'm.tb.cn' && /^\/h\.[\w-]+$/.test(url.pathname)) return {short: url.href};
    if (single) {
      const share = url.hostname === 'pages.goofish.com' && url.pathname === '/sharexy';
      const detail = /^(www\.|m\.)?(goofish\.com|idle\.fish)$/.test(url.hostname)
        && /^\/(item|detail)(\/\d+)?\/?$/.test(url.pathname);
      const id = url.searchParams.get('itemId') || url.searchParams.get('itemid') ||
        url.searchParams.get('id') || url.pathname.match(/\/(\d+)\/?$/)?.[1];
      if ((!share && !detail) || url.searchParams.get('bft') === 'personal' || !/^\d+$/.test(id))
        throw Error('未识别为单件商品，请复制闲鱼网页版商品详情页链接');
      return {id, url:'https://www.goofish.com/item?id=' + id};
    }
    const id = url.searchParams.get('userId') || url.searchParams.get('userid');
    if (!['www.goofish.com/personal','goofish.com/personal','pages.goofish.com/sharexy'].includes(url.hostname + url.pathname)
      || !/^\d+$/.test(id) || (url.searchParams.has('bft') && url.searchParams.get('bft') !== 'personal'))
      throw Error('未识别为商家主页，请使用闲鱼号分享链接');
    return {id, url: 'https://www.goofish.com/personal?userId=' + id};
  }

  async function resolveAny(text) {
    const value=parse(text);
    if(!value.short)return {kind:'seller',value};
    const target=await expand(value.short);
    try{return {kind:'seller',value:parse(target)}}catch{return {kind:'item',value:parse(target,true)}}
  }

  async function resolve(text, single = false) {
    const input = parse(text, single);
    const label = text.match(/「([^」\n]+?)的闲鱼号/)?.[1] || '';
    if (input.id) return single ? input : {...input, label};
    const target = await expand(input.short);
    if (single) {
      const item = parse(target.replaceAll('\\/', '/').replaceAll('\\u0026', '&'), true);
      if (!item.id) throw Error('短链已失效，请复制网页版商品详情页链接');
      return item;
    }
    const seller = parse(target);
    if (!seller.id) throw Error('短链已失效，请粘贴网页版商家主页地址');
    return {...seller, label, shareUrl: input.short};
  }

  async function expand(short) {
    const response = await fetch(short, {credentials:'omit', signal:AbortSignal.timeout(10000)});
    if (!response.ok) throw Error('短链访问失败，请改用网页版链接');
    const html = await response.text();
    const target = html.match(/\bvar\s+url\s*=\s*['"]([^'"]+)['"]/)?.[1] || response.url;
    const canonical=target.replaceAll('\\/', '/').replaceAll('\\u0026', '&');
    if(new URL(canonical).hostname==='m.tb.cn')throw Error('短链未解析，请粘贴网页链接');
    return canonical;
  }

  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const textOf = node => node?.innerText?.trim() || null;
  const root = () => document.querySelector('[class*="personalWrap--"],[class*="personal--"]');
  function profile(seller) {
    const box = root();
    const avatar = box?.querySelector('[class*="avatarWrapper--"] img');
    const header = avatar?.closest('[class*="avatarWrapper--"]')?.parentElement || box;
    const info = header?.querySelector('[class*="infoTop--"]')?.parentElement || header;
    const cover = box?.querySelector('[class*="banner" i] img,[class*="cover" i] img,[class*="background" i] img');
    const backdrop = box?.querySelector('[class*="profile-bg" i],[class*="banner" i],[class*="cover" i],[class*="background" i]');
    const bio = box?.querySelector('[class*="bio--"],[class*="signature" i],[class*="intro--"],[class*="userDesc" i],[class*="profile-desc" i]');
    const more = [...(bio?.querySelectorAll('button,span') || [])].find(node=>node.innerText==='展开');
    more?.click();
    const labels = [...(box?.querySelectorAll('[class*="tabWrap--"] :is(li,[class*="li--"])') || [])].map(textOf).filter(Boolean);
    const fields = [...(info?.querySelectorAll('[class*="infoCenterText--"]') || [])].map(textOf).filter(Boolean);
    const count = label => {
      const tab = labels.find(s => s.includes(label));
      const digits = tab?.match(/[\d.]+万?\+?/);
      return digits ? quantity(digits[0]) : null;
    };
    return {...seller,
      region: fields.find(s => !/粉丝|关注/.test(s)) || null,
      followers: quantity(fields.find(s => s.includes('粉丝'))),
      following: quantity(fields.find(s => s.includes('关注'))),
      listingCount: count('宝贝'), creditReviewCount: count('信用及评价'),
      name: textOf(info?.querySelector('[class*="nick--"]')),
      avatarUrl: avatar?.currentSrc || avatar?.src || null,
      coverUrl: Media.source(cover) || Media.source(backdrop) || Media.source(header),
      bio: textOf(bio),
      publicInfo: textOf(info),
      tabs: labels,
      capturedAt: new Date().toISOString()
    };
  }

  function quantity(value) {
    const digits = value?.match(/[\d.]+万?\+?/)?.[0];
    if (!digits) return null;
    return /^\d+$/.test(digits) ? Number(digits) : digits;
  }

  function reviewStats(text) {
    const count = label => quantity(text.match(new RegExp(label + '\\s*([0-9.]+万?\\+?)'))?.[1]);
    return {positive:count('好评'), negative:count('差评'), withImages:count('有图'), fromBuyers:count('来自买家')};
  }

  async function reviews(seller, progress, checkpoint, delayMs, flags={}) {
    for (const type of ['reviews','activity']) {
      if (flags[type]===false) continue;
      if (seller[type]?.status === 'complete') continue;
      const expected = type==='reviews' ? seller.creditReviewCount : null;
      const previous = seller[type];
      const persist = async feed => {
        if ((previous?.items?.length || 0) > feed.items.length) return;
        seller[type] = feed;
        await checkpoint();
      };
      try {
        const result=await Timeline.feed(root,type,expected,progress,persist,delayMs);
        await persist(result);
      } catch(e) {
        seller[type]={...seller[type],status:'error',error:e.message};
        await checkpoint();
      }
    }
  }

  function listings() {
    const box = root();
    if (!box) return [];
    return [...box.querySelectorAll('a[href*="/item?"],a[href*="/item/"],a[href*="/detail?"]')]
      .filter(a => a.getClientRects().length && !a.closest('[class*="recommend" i],[class*="rateList--"]') && Collection.productId(a.href))
      .map(a => {
        const img = a.querySelector('img');
        const source = img?.dataset.src || img?.currentSrc || img?.src || '';
        return {url:a.href, coverImage:source.includes('tps-2-2.png') ? '' : source,
          wantCount: textOf(a)?.match(/([\d.]+万?)人想要/)?.[1] || null,
          title:textOf(a.querySelector('[class*="main-title"]')) || img?.alt || '',
          listingText:textOf(a), price:textOf(a.querySelector('[class*="price-wrap"]'))?.replace(/\s/g,'') || null};
      });
  }

  async function* scan(seller, limit, saved, progress, delayMs=0) {
    const check = () => {
      if (location.pathname !== '/personal' || new URL(location.href).searchParams.get('userId') !== seller.id)
        throw Error('商家主页已切换，请重新开始');
      if (/非法访问|请完成安全验证|请使用正常浏览器/.test(document.body.innerText.slice(0,300)))
        throw Error('主页访问受限，请在 Chrome 中检查登录和验证状态');
    };
    for (let i=0; i<30; i++) {
      check();
      if (listings().length) break;
      await pause(500);
    }
    if(!listings().length && profile(seller).listingCount===0) {
      yield {page:1,links:[],seller:profile(seller)};
      return;
    }
    const seen = new Set();
    for (let page=1;page<=limit;page++) {
      check();
      progress(page, limit, page<=saved?'定位目标批次':'读取商家在售商品');
      let links = [];
      for (let i=0;i<16;i++) {
        check();
        links = listings().filter(item => !seen.has(Collection.productId(item.url)));
        if (links.length) break;
        await pause(500);
      }
      if (!links.length) {
        if (page === 1 || page <= saved) throw Error('未读取到在售商品，请查看商家页是否已登录或有商品');
        break;
      }
      // Force lazy images into view before checkpointing the listing cards.
      const cards = [...root().querySelectorAll('a[href*="/item?"]')];
      for (const card of cards) {
        if (seen.has(Collection.productId(card.href))) continue;
        const image = card.querySelector('img');
        if (!image || (image.src && !image.src.includes('tps-2-2.png'))) continue;
        card.scrollIntoView({block:'center'});
        await pause(350);
      }
      check();
      const current = new Map(listings().map(item => [Collection.productId(item.url),item]));
      links = links.map(item => current.get(Collection.productId(item.url)) || item);
      links.forEach(item => seen.add(Collection.productId(item.url)));
      if (page > saved) yield {page, links, seller:profile(seller)};
      const total = profile(seller).listingCount;
      if (page === limit || (typeof total === 'number' && total > 0 && seen.size >= total)) return;
      const next = root().querySelector('button[aria-label="下一页"],button[class*="next" i],[class*="pagination"] button:last-child');
      if (next?.disabled) return;
      await pause(delayMs);
      if (next) next.click();
      else window.scrollTo(0, document.documentElement.scrollHeight);
      await pause(1200);
    }
  }
  return {parse, resolveAny, resolve, scan, profile, reviews, reviewStats};
})();
