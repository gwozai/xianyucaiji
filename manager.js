const $=id=>document.getElementById(id);
const readPicToken=bindPicToken($('token'));
async function authorize() {
  const token=readPicToken();
  if (!token) throw Error('请填写 PicUI Token');
  if (!await chrome.permissions.request({origins:['https://picui.cn/*']})) throw Error('未授权访问 PicUI');
  return token;
}
async function run(button,fn){
  button.disabled=true;
  try{await fn();}catch(e){$('status').textContent=e.message;}
  finally{button.disabled=false;}
}
async function render(){
  const store=chrome.storage.local;
  const keys=store.getKeys ? await store.getKeys() : Object.keys(await store.get(null));
  const data=await store.get(keys.filter(k=>k.startsWith('picui:')));
  $('list').replaceChildren();
  const rows=Object.entries(data).filter(([,v])=>v.key && v.name?.startsWith('xianyu_')).sort((a,b)=>b[1].createdAt-a[1].createdAt);
  $('heading').textContent='上传记录 · '+rows.length;
  for(const [id,record] of rows) {
    const article=document.createElement('article'),link=document.createElement('a'),del=document.createElement('button');
    link.textContent=record.name;
    if(/^https?:\/\//.test(record.url)) link.href=record.url;
    link.target='_blank'; link.rel='noopener noreferrer';
    del.textContent='删除';
    del.onclick=()=>run(del,async()=>{
      if(!confirm('确定从 PicUI 永久删除 '+record.name+' 吗？')) return;
      const token=await authorize();
      await PicUI.remove(token,record);
      await store.remove(id);
      $('status').textContent='已删除 '+record.name;
      await render();
    });
    article.append(link,del);
    $('list').append(article);
  }
}
$('upload').onclick=()=>run($('upload'),async()=>{
  const file=$('file').files[0];
  const ext=({'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','image/avif':'avif'})[file?.type];
  if(!ext) throw Error('请选择支持的图片');
  const token=await authorize();
  const id=crypto.randomUUID();
  const record=await PicUI.upload(token,file,'xianyu_manual_'+id+'.'+ext);
  await chrome.storage.local.set({['picui:manual:'+id]:record});
  $('file').value='';
  $('status').textContent='已上传 '+record.name;
  await render();
});
$('refresh').onclick=render;
render();
