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
