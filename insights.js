globalThis.Insights = (() => {
  function number(value) {
    const match=String(value??'').replaceAll(',','').match(/(\d+(?:\.\d+)?)\s*(万?)/);
    return match ? Number(match[1])*(match[2]?10000:1) : null;
  }
  function analyze(result) {
    const {seller={}}=result;
    const products=result.products.filter(p=>p.source!=='recommendation');
    const related=result.products.length-products.length;
    const prices=products.map(p=>number(p.price)).filter(Number.isFinite).sort((a,b)=>a-b);
    const n=prices.length;
    const ranking=products.map(p=>({id:p.id,title:p.title||p.description?.slice(0,40),want:number(p.wantCount),views:number(p.viewCount)}))
      .filter(p=>p.want!==null).sort((a,b)=>b.want-a.want);
    const reviews=seller.reviews?.items || [];
    const issues=[];
    const limited=products.filter(p=>result.relatedLimit && p.status==='success' && (p.recommendedIds?.length||0)<result.relatedLimit);
    if(limited.length) issues.push(limited.length+' 件主商品的推荐少于设定数量，可查看 recommendationStatus。');
    if ((result.startPage||1)===1 && Number.isInteger(seller.listingCount) && seller.listingCount>products.length+(result.stats?.skipped||0))
      issues.push('主页标注 '+seller.listingCount+' 件，本次扫描到 '+(products.length+(result.stats?.skipped||0))+' 件。');
    if(result.collectDetail) {
      const incomplete=products.filter(p=>!p.description || !p.detailImages?.length || p.imageStatus==='partial');
      if(incomplete.length) issues.push('有 '+incomplete.length+' 件商品的文案或图片未读齐，请检查 data.json 中的状态。');
    }
    if (seller.reviews?.status==='partial') issues.push('评价或配图仅部分读取，请对照页面标注数量。');
    if (seller.reviews?.missingPictureRows) issues.push('有图评价与已读取的图片记录相差 '+seller.reviews.missingPictureRows+' 条。');
    return {issues,scope:result.incremental?'本次新增或重试商品':'本次采集商品', listed:seller.listingCount??null,
      related, products:products.length,descriptions:products.filter(p=>p.description).length,
      withGallery:products.filter(p=>p.detailImages?.length).length,
      price:n?{count:n,min:prices[0],max:prices.at(-1),median:+((prices[(n-1)>>1]+prices[n>>1])/2).toFixed(2),
        average:+(prices.reduce((a,b)=>a+b,0)/n).toFixed(2)}:null,
      wantSamples:ranking.length,mostWanted:ranking.slice(0,5),
      reviewCount:reviews.length,followUps:reviews.reduce((n,r)=>n+(r.followUps?.length||0),0),
      illustratedReviews:reviews.filter(r=>r.images?.length||r.followUps?.some(x=>x.images.length)).length,
      reviewThemes:['专业','耐心','效率','速度','迅速','回复','服务'].map(term=>({term,count:reviews.filter(r=>r.text.includes(term)).length})).filter(t=>t.count),
      activities:seller.activity?.items?.length||0};
  }
  function plan({products,seller={}}) {
    const files=[];
    const add=(path,url)=>{if(url) files.push({path,url});};
    const group=(dir,urls=[])=>urls.forEach((url,i)=>add(dir+'/'+(i+1),url));
    add('seller/avatar',seller.avatarUrl);
    add('seller/background',seller.coverUrl);
    for(const p of products) {
      add('products/'+p.id+'/cover',p.coverImage);
      group('products/'+p.id+'/detail',p.detailImages);
    }
    seller.reviews?.items?.forEach((r,i)=>{
      const dir='reviews/'+(i+1);
      group(dir+'/original',r.images);
      r.followUps?.forEach((f,j)=>group(dir+'/followup-'+(j+1),f.images));
      r.replies?.forEach((f,j)=>group(dir+'/reply-'+(j+1),f.images));
    });
    seller.activity?.items?.forEach((r,i)=>group('activity/'+(i+1),r.images));
    return files;
  }
  const escape = value => String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function report(result,assets) {
    const {seller:s={},products}=result, a=analyze(result), e=escape;
    const show = (prefix) => assets.filter(x=>x.file?.startsWith(prefix)).map(x=>'<a href="'+e(x.file)+'"><img loading="lazy" src="'+e(x.file)+'"></a>').join('');
    const block=(tag,body)=>'<'+tag+'>'+e(body)+'</'+tag+'>';
    const price=a.price;
    const status={partial:'部分读取',complete:'已读齐页面标注数量',not_shown:'页面未展示入口',unavailable:'未读到列表',end_reached:'已到列表末尾',error:'读取失败'};
    const state=x=>status[x?.status]||'未采集明细';
    const stats=s.reviews||{};
    return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>商家商品分析</title><style>body{max-width:940px;margin:auto;padding:24px;font:16px/1.7 system-ui;color:#16343b}h1{border-bottom:6px solid #ffd24a;padding-bottom:14px}h2{margin-top:34px;color:#086e66}article{border-top:1px solid #d8e5e6;padding:14px 0}p{white-space:pre-wrap;overflow-wrap:anywhere}img{width:126px;height:126px;object-fit:contain;margin:4px;background:#f3f7f8;border-radius:10px}small{color:#48616b}a{color:#05685d}</style>'+
      block('h1',s.name||result.keyword||'商品分析')+show('seller/')+
      block('p',[s.region,'粉丝 '+(s.followers??'未知'),'关注 '+(s.following??'未知'),s.bio||'未读取到简介'].filter(Boolean).join('  ·  '))+
      block('p',a.issues.join(' '))+
      block('h2',a.scope+' '+a.products+' 件')+
      block('p',price?'标价中位数 ¥'+price.median+'，平均 ¥'+price.average+'，区间 ¥'+price.min+' – ¥'+price.max+'（有效标价 '+price.count+' 件）':'无可用标价')+
      block('p','读到文案 '+a.descriptions+' 件，读到详情图 '+a.withGallery+' 件。图片文件 '+assets.filter(x=>x.file).length+' 个，下载失败 '+assets.filter(x=>x.error).length+' 个。')+
      block('h2','想要人数排名')+block('small','仅统计显示人数的 '+a.wantSamples+' 件，想要人数不代表成交量。')+
      a.mostWanted.map((p,i)=>block('p',(i+1)+'. '+p.want+' 人想要　'+(p.title||p.id))).join('')+
      block('h2','评价概况')+block('p','好评 '+(stats.positive??'未知')+' · 差评 '+(stats.negative??'未知')+' · 有图 '+(stats.withImages??'未知')+' · 主页标注 '+(s.creditReviewCount??'未知')+' · 首评正文记录 '+a.reviewCount+' · 追评 '+a.followUps+' · '+state(stats))+
      block('p',a.reviewThemes.length?'首评提及次数　'+a.reviewThemes.map(t=>t.term+' '+t.count).join('　'):'')+
      block('h2','主商品与文案')+products.map((p,i)=>
        (i===a.products?block('h2','追加推荐商品 · '+a.related+' 件')+block('small','推荐可能来自其他商家，不计入上方主商品统计。'):'')+
        '<article id="item-'+e(p.id)+'">'+block('h3',p.title||p.id)+
        (p.recommendedBy?.length?'来源商品 '+p.recommendedBy.map(id=>'<a href="#item-'+e(id)+'">'+e(id)+'</a>').join('、')+'<br>':'')+
        (p.recommendedIds?block('p','发现推荐 '+p.recommendedIds.length+' 件'):'')+
        block('small','标价 '+(p.price??'未知')+'　想要 '+(p.wantCount??'未知')+'　浏览 '+(p.viewCount??'未知'))+
        '　<a href="https://www.goofish.com/item?id='+encodeURIComponent(p.id)+'">商品页</a>'+
        block('p',p.description||p.error||'未读取到详情文案')+show('products/'+p.id+'/')+'</article>').join('')+
      block('h2','评价与追评')+(stats.items||[]).map((r,i)=>{
        const dir='reviews/'+(i+1)+'/';
        return '<article>'+block('small',r.date)+block('p',r.text)+show(dir+'original/')+
          ['followUps','replies'].map((k,t)=>(r[k]||[]).map((v,j)=>block('p',(t?'回复　':'追评　')+v.text)+show(dir+(t?'reply-':'followup-')+(j+1)+'/')).join('')).join('')+'</article>';
      }).join('')+block('h2','动态 · '+state(s.activity))+(s.activity?.items||[]).map((r,i)=>block('p',r.text)+show('activity/'+(i+1)+'/')).join('')+'</html>';
  }
  return {analyze,plan,report};
})();
