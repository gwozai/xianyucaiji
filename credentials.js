// Only extension pages can migrate the legacy extension-origin localStorage.
const Vault=(()=>{
  let state={};
  function apply(v){
    state=v;
    window.dispatchEvent(new Event('vaultChange'));
  }
  async function edit(changes,enabled,legacy=false){
    const reply=await chrome.runtime.sendMessage({action:'vaultEdit',changes,enabled,legacy});
    if(!reply?.ok)throw Error('保存失败，请检查格式与本机存储');
    apply(reply.v);
  }
  async function init(){
    const {fishVault}=await chrome.storage.local.get('fishVault');
    if(fishVault?.migrated)apply(fishVault);
    else{
      const hook=JSON.parse(localStorage.getItem('webhook.settings')||'{}');
      const token=localStorage.getItem('picui.savedToken');
      const changes={};
      if(token)changes.picToken=token;
      if(hook.address)changes.webhook=hook.address;
      await edit(changes,!!hook.enabled,true);
    }
    localStorage.removeItem('picui.savedToken');
    localStorage.removeItem('webhook.settings');
  }
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='local'&&changes.fishVault)apply(changes.fishVault.newValue||{});
  });
  const ready=init().catch(()=>{
    const hint=document.getElementById('tokenHint');
    if(hint)hint.textContent='读取配置失败，请重新加载插件';
    return false;
  });
  return {get state(){return state},edit,ready};
})();

function bindPicToken(input){
  const save=document.getElementById('saveToken'),forget=document.getElementById('forgetToken'),hint=document.getElementById('tokenHint');
  function refresh(){
    const present=!!Vault.state.picToken;
    input.placeholder=present?'已保存 · 留空自动使用，输入新密钥可替换':'输入 PicUI Token';
    save.textContent=present?'更新密钥':'保存密钥';
    save.disabled=!input.value.trim();
    forget.hidden=!present;
    hint.textContent=present?'已保存，采集和管理共用':'不保存也可临时使用';
  }
  async function write(value){
    try{
      await Vault.edit({picToken:value});
      input.value='';
      refresh();
    }catch(e){hint.textContent=e.message}
  }
  save.onclick=()=>write(input.value.trim());
  forget.onclick=()=>write(null);
  input.addEventListener('input',refresh);
  window.addEventListener('vaultChange',refresh);
  refresh();
  return ()=>input.value.trim()||Vault.state.picToken||'';
}
