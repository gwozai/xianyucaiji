// Runs only in extension pages and the service worker.
globalThis.PicUI = (() => {
  async function request(path, method, secret, body) {
    if (!secret?.trim()) throw Error('请填写 PicUI Token');
    const response=await fetch('https://picui.cn/api/v1/'+path,{
      method, credentials:'omit',redirect:'error',signal:AbortSignal.timeout(24000),
      headers:{Accept:'application/json',Authorization:'Bearer '+secret.trim()},body
    });
    const obj=await response.json().catch(()=>null);
    if (!response.ok || obj?.status!==true) {
      const error=Error('PicUI '+response.status+' '+({401:'授权失败',403:'无权限',429:'请求过多，请稍后重试'}[response.status]||'请求失败'));
      error.stop=[401,403,429].includes(response.status);
      throw error;
    }
    return obj.data;
  }
  async function upload(secret,image,filename) {
    if (!/^xianyu_[a-z0-9_.-]+$/i.test(filename)) throw Error('图片名称无效');
    const form=new FormData();
    form.append('file',image,filename);
    form.append('permission','0');
    const obj=await request('upload','POST',secret,form);
    if (!obj?.key || !obj.links?.url) throw Error('图床响应缺少图片信息');
    return {key:obj.key,url:obj.links.url,name:filename,createdAt:Date.now()};
  }
  async function remove(secret,record) {
    if (!record?.key || !record.name?.startsWith('xianyu_')) throw Error('不是本插件上传的图片');
    await request('images/'+encodeURIComponent(record.key),'DELETE',secret);
  }
  async function send(req,sender) {
    const slot='picTicket:'+sender.tab?.id;
    const ticket=(await chrome.storage.session.get(slot))[slot];
    if (!ticket || ticket.id!==req.ticket) throw Error('本次图床授权已失效');
    if(req.action==='closeUpload') {
      await chrome.storage.session.remove(slot);
      return {ok:true};
    }
    const ref=Collection.imageRef(req.batchId,req.asset.url);
    const previous=(await chrome.storage.local.get(ref))[ref];
    if(previous?.url) return {ok:true};
    const {bytes,ext}=await fetchImage(req.asset.url);
    const filename=Collection.imageName(req.batchId,req.asset.path,ext);
    const blob=new Blob([bytes],{type:'image/'+(ext==='jpg'?'jpeg':ext)});
    const record=await upload(ticket.secret,blob,filename);
    await chrome.storage.local.set({[ref]:record});
    return {ok:true};
  }
  return {upload,remove,send};
})();
