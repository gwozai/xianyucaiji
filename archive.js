const byId = id=>document.getElementById(id);
async function fetchImage(raw) {
  const url=new URL(raw);
  if (!/^https?:$/.test(url.protocol) || url.port || url.username || url.password ||
      !/(^|\.)(alicdn\.com|tbcdn\.cn|taobaocdn\.com|goofish\.com|idle\.fish)$/i.test(url.hostname)) throw Error('不支持的图片来源');
  url.protocol='https:';
  const response=await fetch(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!response.ok) throw Error('HTTP '+response.status);
  const bytes=new Uint8Array(await response.arrayBuffer());
  const ascii=(i,n)=>String.fromCharCode(...bytes.slice(i,i+n));
  const ext=bytes[0]===255&&bytes[1]===216?'jpg':ascii(1,3)==='PNG'?'png':ascii(8,4)==='WEBP'?'webp':
    ascii(0,3)==='GIF'?'gif':ascii(4,8)==='ftypavif'?'avif':/^ftyp(heic|heix|mif1)/.test(ascii(4,8))?'heic':null;
  if(!ext || bytes.length<24) throw Error('返回内容不是支持的图片');
  return {ext,bytes};
}
async function start() {
  const hash=decodeURIComponent(location.hash.slice(1));
  const task=(await chrome.storage.local.get(hash))[hash];
  if(!task || Collection.key(task)!==hash) throw Error('未找到任务');
  const result=await Collection.read(chrome.storage.local,task);
  if(!result.finished || result.batchId!==new URLSearchParams(location.search).get('batch')) throw Error('批次已变化，请从历史结果重新导出');
  const assets=Insights.plan(result), cache=new Map();
  const bar=byId('bar'), message=byId('message'), save=byId('save'),retry=byId('retry');
  byId('subject').textContent=(result.seller?.name||result.keyword)+' · '+result.products.length+' 件商品';
  async function build(){
    retry.hidden=true;
    if(save.href) URL.revokeObjectURL(save.href);
    save.hidden=true;
    let cursor=0, complete=0;
    bar.max=assets.length||1;
    async function worker(){
      while(cursor<assets.length){
        const asset=assets[cursor++];
        try{
          if(!cache.has(asset.url)) cache.set(asset.url,fetchImage(asset.url));
          const {ext}=await cache.get(asset.url);
          asset.file=asset.path+'.'+ext;
          delete asset.error;
        }catch(e){cache.delete(asset.url);asset.error=e.message;}
        bar.value=++complete;
        message.textContent='正在保存图片 '+complete+' / '+assets.length;
      }
    }
    await Promise.all([worker(),worker(),worker()]);
    const files=[];
    for(const asset of assets) if(asset.file) files.push({path:asset.file,bytes:(await cache.get(asset.url)).bytes});
    const add=(path,str)=>files.push({path,bytes:new TextEncoder().encode(str)});
    const failed=assets.filter(x=>x.error).length;
    add('data.json',JSON.stringify({...result,analysis:Insights.analyze(result),assets},null,2));
    add('report.html',Insights.report(result,assets));
    add('failed.json',JSON.stringify(assets.filter(x=>x.error),null,2));
    if(files.length>=65535 || files.reduce((n,f)=>n+f.bytes.length,0)>1500000000) throw Error('档案过大，请分批采集');
    save.href=URL.createObjectURL(new Blob([XlsxLite.buildZip(files)],{type:'application/zip'}));
    save.download='闲鱼档案-'+result.keyword+'-'+result.batchId+'.zip';
    save.hidden=false;
    retry.hidden=!failed;
    bar.value=bar.max;
    message.textContent='已打包 '+(assets.length-failed)+' 张图片，失败 '+failed+' 张。'+(failed?'可重试失败图片。':'');
    save.click();
  }
  retry.onclick=()=>build().catch(e=>message.textContent=e.message);
  await build();
}
start().catch(e=>byId('message').textContent=e.message);
