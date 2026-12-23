// Entry point for Google Flow 1080p Batch Downloader content script

(() => {
  if (window.__GFH_INITIALIZED__) return;
  window.__GFH_INITIALIZED__ = true;

  const U = window.GFHUtils;
  const Scanner = window.GFHScanner;
  const { FlowAutomator } = window.GFHAutomator;
  const { FlowUI } = window.GFHUI;

  let currentProjectId = '';
  let highlightTimeout = null;

  const automator = new FlowAutomator({
    onStateChange: (state) => {
      ui.setRunState(state);
    },
    onLog: (msg, level) => {
      ui.addLog(msg, level);
    },
    onHighlightCard: (cardEl) => {
      ui.highlightCard(cardEl);
    }
  });

  const ui = new FlowUI({
    onScanAll: async () => {
      if (automator.running) return;
      ui.setScanning(true, '正在滚动扫描...');
      ui.addLog('开始自动滚动扫描当前项目全部视频...', 'info');
      try {
        const res = await Scanner.scanAllVideos({
          videoOnly: automator.settings.videoOnly,
          onProgress: (count, pct) => {
            ui.setScanning(true, `扫描中 ${pct}% (已发现 ${count})`);
          }
        });
        await refreshProjectContext();
        ui.setItems(res.items);
        ui.addLog(`扫描完成：共发现 ${res.items.length} 个${automator.settings.videoOnly ? '视频' : '媒体'}卡片`, 'success');
      } catch (err) {
        ui.addLog(`扫描失败: ${err?.message || err}`, 'error');
      } finally {
        ui.setScanning(false);
      }
    },

    onScanVisible: async () => {
      if (automator.running) return;
      ui.setScanning(true, '扫描中...');
      try {
        const res = Scanner.scanVisibleCards({
          videoOnly: automator.settings.videoOnly
        });
        await refreshProjectContext();
        ui.setItems(res.items);
        ui.addLog(`当前视口扫描完成：发现 ${res.items.length} 个${automator.settings.videoOnly ? '视频' : '卡片'}`, 'success');
      } catch (err) {
        ui.addLog(`扫描失败: ${err?.message || err}`, 'error');
      } finally {
        ui.setScanning(false);
      }
    },

    onSettingChange: async (partial) => {
      await automator.saveSettings(partial);
      ui.addLog(`设置已更新`, 'info');
    },

    onClearHistory: async () => {
      await automator.clearHistory(U.getProjectId());
      ui.setDownloadedHistory(automator.downloadedIds);
      ui.setProjectInfo(U.getProjectName(), automator.downloadedIds.size);
      ui.addLog('已清除当前项目的已下载历史记录', 'warn');
    },

    onStartBatch: async (selectedItems) => {
      await automator.runQueue(selectedItems, {
        onItemUpdate: (id, patch) => ui.updateItem(id, patch),
        onQueueDone: ({ doneCount, skippedCount, failedCount, total }) => {
          ui.setDownloadedHistory(automator.downloadedIds);
          ui.setProjectInfo(U.getProjectName(), automator.downloadedIds.size);
          ui.addLog(
            `批量队列结束：总计 ${total}，成功 ${doneCount}，跳过 ${skippedCount}，失败 ${failedCount}`,
            failedCount > 0 ? 'warn' : 'success'
          );
        }
      });
    },

    onTestSingle: async (item) => {
      if (automator.running) return;
      ui.addLog(`开始单条测试下载：${item.shortId}`, 'info');
      // Temporarily allow re-testing even if item is in history
      const prevSkip = automator.settings.skipDownloaded;
      automator.settings.skipDownloaded = false;
      try {
        await automator.runQueue([item], {
          onItemUpdate: (id, patch) => ui.updateItem(id, patch),
          onQueueDone: ({ doneCount }) => {
            ui.setDownloadedHistory(automator.downloadedIds);
            ui.setProjectInfo(U.getProjectName(), automator.downloadedIds.size);
            if (doneCount > 0) {
              ui.addLog('单条测试成功！现在可以放心地全选批量下载了。', 'success');
            }
          }
        });
      } finally {
        automator.settings.skipDownloaded = prevSkip;
      }
    },

    onLocateItem: async (item) => {
      const cardEl = await Scanner.locateCardById(item, { videoOnly: false });
      if (!cardEl) {
        ui.addLog(`未能在页面中定位到 ${item.shortId}，请重新扫描`, 'warn');
        return;
      }
      cardEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      setTimeout(() => {
        ui.highlightCard(cardEl);
        clearTimeout(highlightTimeout);
        highlightTimeout = setTimeout(() => ui.highlightCard(null), 2200);
      }, 280);
    },

    onTogglePause: () => {
      if (automator.paused) {
        automator.resume();
      } else {
        automator.pause();
      }
    },

    onStop: () => {
      automator.stop();
    },

    onCopyDiagnostic: async () => {
      try {
        const report = Scanner.generateDiagnosticReport(ui.logs, automator.actionHistory);
        await navigator.clipboard.writeText(report);
        ui.addLog('已复制页面结构与最近日志诊断报告到剪贴板', 'info');
        return true;
      } catch (err) {
        console.log('[GFH Diagnostic Report]\n', Scanner.generateDiagnosticReport(ui.logs, automator.actionHistory));
        ui.addLog('剪贴板写入失败，诊断报告已输出至浏览器 Console', 'warn');
        return false;
      }
    }
  });

  async function refreshProjectContext() {
    const pid = U.getProjectId();
    const pname = U.getProjectName();
    if (pid !== currentProjectId) {
      currentProjectId = pid;
      await automator.loadHistory(pid);
      ui.setDownloadedHistory(automator.downloadedIds);
    }
    ui.setProjectInfo(pname, automator.downloadedIds.size);
  }

  // Listen for toolbar popup commands
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return false;
    if (msg.type === 'TOGGLE_PANEL') {
      ui.togglePanel();
      sendResponse({ ok: true, isOpen: ui.isOpen });
      return true;
    }
    if (msg.type === 'GET_PANEL_STATUS') {
      sendResponse({
        ok: true,
        projectName: U.getProjectName(),
        projectId: U.getProjectId(),
        itemCount: ui.items.length,
        running: automator.running,
        paused: automator.paused,
        downloadedCount: automator.downloadedIds.size
      });
      return true;
    }
    return false;
  });

  // Boot & watch SPA route transitions (e.g. switching Flow projects)
  async function init() {
    const settings = await automator.loadSettings();
    ui.applySettings(settings);
    await refreshProjectContext();

    let lastHref = location.href;
    setInterval(() => {
      if (location.href !== lastHref) {
        lastHref = location.href;
        if (!automator.running) {
          ui.setItems([]);
          setTimeout(() => refreshProjectContext(), 800);
        }
      } else {
        // Keep project title updated once Flow finishes hydrating header text
        const latestName = U.getProjectName();
        if (latestName && !latestName.startsWith('Project_')) {
          ui.setProjectInfo(latestName, automator.downloadedIds.size);
        }
      }
    }, 1500);
  }

  init();
})();
