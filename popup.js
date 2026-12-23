document.addEventListener('DOMContentLoaded', async () => {
  const statusMsg = document.getElementById('status-msg');
  const rowProject = document.getElementById('row-project');
  const rowState = document.getElementById('row-state');
  const valProject = document.getElementById('val-project');
  const valState = document.getElementById('val-state');
  const btnToggle = document.getElementById('btn-toggle');
  const btnDlSettings = document.getElementById('btn-dl-settings');

  btnDlSettings.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'OPEN_DOWNLOADS_SETTINGS' });
    window.close();
  });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const isFlowTab = tab?.url && (
    tab.url.startsWith('https://flow.google.com/') ||
    tab.url.startsWith('https://labs.google/fx/tools/flow')
  );

  if (!isFlowTab) {
    statusMsg.textContent = '当前标签页不是 Google Flow。请切换到 flow.google.com 项目页后使用。';
    return;
  }

  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: 'GET_PANEL_STATUS' });
    if (res?.ok) {
      statusMsg.textContent = '已连接到 Google Flow 页面';
      rowProject.style.display = 'flex';
      rowState.style.display = 'flex';
      valProject.textContent = res.projectName || '-';
      valState.textContent = res.running
        ? (res.paused ? '已请求暂停' : '批量下载中')
        : `空闲（已扫 ${res.itemCount} / 历史 ${res.downloadedCount}）`;
      btnToggle.disabled = false;
    }
  } catch (err) {
    statusMsg.textContent = '扩展刚安装或更新，请先刷新当前 Google Flow 页面再使用。';
  }

  btnToggle.addEventListener('click', async () => {
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_PANEL' });
      window.close();
    } catch (_) {
      statusMsg.textContent = '请先刷新当前 Google Flow 页面。';
    }
  });
});
