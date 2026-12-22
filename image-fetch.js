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
