// Loaded only by the two extension pages. The extension origin's localStorage
// is separate from the storage of the visited pages and the collection database.
function bindPicToken(input) {
  const key = 'picui.savedToken';
  const save = document.getElementById('saveToken');
  const forget = document.getElementById('forgetToken');
  const hint = document.getElementById('tokenHint');

  function saved() {
    try { return localStorage.getItem(key) || ''; }
    catch { return ''; }
  }

  function refresh() {
    const present = !!saved();
    input.placeholder = present ? '已保存 · 留空自动使用，输入新密钥可替换' : '输入 PicUI Token';
    save.textContent = present ? '更新密钥' : '保存密钥';
    save.disabled = !input.value.trim();
    forget.hidden = !present;
    hint.textContent = present ? '已保存在本机，采集和管理共用' : '不保存也可临时使用';
  }

  save.onclick = () => {
    const value = input.value.trim();
    if (!value) return;
    try {
      localStorage.setItem(key, value);
      input.value = '';
      refresh();
    } catch { hint.textContent = '无法保存，请检查浏览器存储权限'; }
  };
  forget.onclick = () => {
    try {
      localStorage.removeItem(key);
      input.value = '';
      refresh();
      hint.textContent = '已清除本机密钥';
    } catch { hint.textContent = '清除失败，请检查浏览器存储权限'; }
  };
  input.addEventListener('input', refresh);
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) refresh();
  });
  refresh();
  return () => input.value.trim() || saved();
}
