async function postBatch(address, result) {
  const url = Collection.endpoint(address);
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', credentials: 'omit',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(result), signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw Error('Webhook HTTP ' + response.status);
  return response.status;
}

// Resolve the paired device at send time. Never forward its token to an external hook.
async function deliverBatch(target,result){
  if(!target.deskId)return postBatch(target.address,result);
  const {fishAgent:a}=await chrome.storage.local.get('fishAgent');
  if(!a?.token||a.id!==target.deskId||!a.returnResults)throw Error('工作台已断开或已停止回传');
  const response=await fetch(new URL('/api/device/events',a.address),{
    method:'POST',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(20000),
    headers:{'Content-Type':'application/json','X-Fish-Desk':'1','X-Fish-Device':a.id,...(target.delivery?{'X-Fish-Delivery':target.delivery}:{}),Authorization:'Bearer '+a.token},
    body:JSON.stringify(result)
  });
  if(!response.ok)throw Object.assign(Error('工作台回传失败 HTTP '+response.status),{status:response.status});
  if(!(await response.json()).ok)throw Error('工作台未确认入库');
  return target.address?postBatch(target.address,result):response.status;
}
