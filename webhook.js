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
