// Shadow DOM floating control panel matching Google Flow's dark UI

(() => {
  const U = window.GFHUtils;

  const STYLES = `
    :host {
      all: initial;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
    }
    * {
      box-sizing: border-box;
    }

    /* Highlight box over currently active card */
    .gfh-highlight {
      position: fixed;
      pointer-events: none;
      z-index: 2147483630;
      border: 2.5px solid #6366f1;
      border-radius: 14px;
      box-shadow: 0 0 0 4px rgba(99, 102, 241, 0.25), 0 0 24px rgba(99, 102, 241, 0.45);
      transition: all 0.2s ease;
      display: none;
    }

    /* Floating launcher pill (default sits in empty left-sidebar space above 回收站) */
    .gfh-launcher {
      position: fixed;
      left: 16px;
      bottom: 108px;
      z-index: 2147483640;
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 9px 14px;
      background: linear-gradient(135deg, #1d1f27 0%, #17181f 100%);
      color: #f3f4f6;
      border: 1px solid rgba(129, 140, 248, 0.42);
      border-radius: 999px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55);
      cursor: pointer;
      user-select: none;
      font-size: 13px;
      font-weight: 500;
      transition: transform 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
    }
    .gfh-launcher:hover {
      border-color: #818cf8;
      box-shadow: 0 10px 28px rgba(79, 70, 229, 0.35);
      transform: translateY(-1px);
    }
    .gfh-launcher .gfh-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #34d399;
      flex-shrink: 0;
    }
    .gfh-launcher.running .gfh-dot {
      background: #818cf8;
      animation: gfh-pulse 1.2s infinite;
    }
    @keyframes gfh-pulse {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.45; transform: scale(1.3); }
    }

    /* Main floating panel */
    .gfh-panel {
      position: fixed;
      left: 16px;
      bottom: 72px;
      width: 368px;
      max-height: 82vh;
      z-index: 2147483641;
      display: none;
      flex-direction: column;
      background: #141519;
      color: #e5e7eb;
      border: 1px solid #2b2e38;
      border-radius: 16px;
      box-shadow: 0 18px 48px rgba(0, 0, 0, 0.72);
      overflow: hidden;
      font-size: 13px;
    }
    .gfh-panel.open {
      display: flex;
    }

    .gfh-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 12px 14px;
      background: #1b1d24;
      border-bottom: 1px solid #272a34;
      cursor: move;
      user-select: none;
      gap: 8px;
    }
    .gfh-title-wrap {
      display: flex;
      flex-direction: column;
      min-width: 0;
    }
    .gfh-title {
      font-size: 14px;
      font-weight: 600;
      color: #ffffff;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .gfh-badge-hd {
      font-size: 10px;
      font-weight: 700;
      padding: 1px 6px;
      border-radius: 6px;
      background: rgba(99, 102, 241, 0.24);
      color: #a5b4fc;
      border: 1px solid rgba(129, 140, 248, 0.35);
    }
    .gfh-subtitle {
      font-size: 11px;
      color: #9ca3af;
      margin-top: 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .gfh-header-actions {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }

    .gfh-icon-btn {
      background: transparent;
      border: 1px solid transparent;
      color: #9ca3af;
      width: 28px;
      height: 28px;
      border-radius: 8px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      font-size: 14px;
      transition: background 0.15s, color 0.15s;
    }
    .gfh-icon-btn:hover {
      background: #272a34;
      color: #ffffff;
    }

    /* Tip banner */
    .gfh-tip {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 12px;
      background: rgba(245, 158, 11, 0.1);
      border-bottom: 1px solid rgba(245, 158, 11, 0.22);
      font-size: 11.5px;
      color: #fcd34d;
      line-height: 1.45;
    }
    .gfh-tip.hidden {
      display: none;
    }
    .gfh-tip-actions {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }
    .gfh-link-btn {
      background: rgba(245, 158, 11, 0.18);
      border: 1px solid rgba(245, 158, 11, 0.35);
      color: #fde68a;
      border-radius: 6px;
      padding: 3px 7px;
      font-size: 11px;
      cursor: pointer;
      white-space: nowrap;
    }
    .gfh-link-btn:hover {
      background: rgba(245, 158, 11, 0.3);
    }

    /* Controls bar */
    .gfh-controls {
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      border-bottom: 1px solid #242730;
      background: #16181e;
    }
    .gfh-row {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .gfh-btn {
      border: 1px solid #303442;
      background: #222530;
      color: #e5e7eb;
      border-radius: 8px;
      padding: 6px 10px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      transition: background 0.15s, border-color 0.15s, opacity 0.15s;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      white-space: nowrap;
    }
    .gfh-btn:hover:not(:disabled) {
      background: #2c3040;
      border-color: #464c61;
    }
    .gfh-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .gfh-btn.primary {
      background: linear-gradient(135deg, #4f46e5 0%, #6366f1 100%);
      border-color: #6366f1;
      color: #ffffff;
    }
    .gfh-btn.primary:hover:not(:disabled) {
      background: linear-gradient(135deg, #4338ca 0%, #4f46e5 100%);
    }
    .gfh-btn.danger {
      background: rgba(239, 68, 68, 0.16);
      border-color: rgba(239, 68, 68, 0.45);
      color: #fca5a5;
    }
    .gfh-btn.danger:hover:not(:disabled) {
      background: rgba(239, 68, 68, 0.28);
    }
    .gfh-btn.warn {
      background: rgba(245, 158, 11, 0.16);
      border-color: rgba(245, 158, 11, 0.45);
      color: #fcd34d;
    }
    .gfh-btn.small {
      padding: 4px 8px;
      font-size: 11px;
    }
    .gfh-btn.flex1 {
      flex: 1;
    }

    .gfh-select {
      background: #1f222b;
      color: #e5e7eb;
      border: 1px solid #303442;
      border-radius: 8px;
      padding: 5px 8px;
      font-size: 12px;
      outline: none;
      cursor: pointer;
    }
    .gfh-select:focus {
      border-color: #6366f1;
    }

    /* Selection toolbar */
    .gfh-select-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 7px 12px;
      border-bottom: 1px solid #232630;
      font-size: 11.5px;
      color: #9ca3af;
      background: #141519;
    }
    .gfh-select-links {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .gfh-text-btn {
      background: none;
      border: none;
      color: #93c5fd;
      cursor: pointer;
      padding: 0;
      font-size: 11.5px;
    }
    .gfh-text-btn:hover {
      text-decoration: underline;
      color: #bfdbfe;
    }

    /* Video queue list */
    .gfh-list {
      flex: 1;
      overflow-y: auto;
      padding: 8px 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      min-height: 120px;
      max-height: 300px;
    }
    .gfh-list::-webkit-scrollbar {
      width: 6px;
    }
    .gfh-list::-webkit-scrollbar-thumb {
      background: #2f3340;
      border-radius: 3px;
    }
    .gfh-empty {
      text-align: center;
      color: #6b7280;
      padding: 28px 14px;
      font-size: 12px;
      line-height: 1.6;
    }

    .gfh-item {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px 8px;
      border-radius: 10px;
      background: #1a1c23;
      border: 1px solid #252833;
      transition: border-color 0.15s, background 0.15s;
    }
    .gfh-item.running {
      border-color: #6366f1;
      background: rgba(99, 102, 241, 0.12);
    }
    .gfh-item.done {
      border-color: rgba(52, 211, 153, 0.35);
    }
    .gfh-item.failed {
      border-color: rgba(248, 113, 113, 0.45);
    }
    .gfh-item input[type="checkbox"] {
      width: 15px;
      height: 15px;
      accent-color: #6366f1;
      cursor: pointer;
      flex-shrink: 0;
    }
    .gfh-thumb {
      width: 34px;
      height: 44px;
      border-radius: 6px;
      object-fit: cover;
      background: #272a34;
      flex-shrink: 0;
    }
    .gfh-item-info {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .gfh-item-top {
      display: flex;
      align-items: center;
      gap: 5px;
      font-size: 12px;
      color: #f3f4f6;
      font-weight: 500;
    }
    .gfh-idx {
      font-size: 10.5px;
      color: #a5b4fc;
      background: rgba(99, 102, 241, 0.18);
      padding: 0 5px;
      border-radius: 4px;
      flex-shrink: 0;
    }
    .gfh-item-id {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .gfh-item-status {
      font-size: 11px;
      color: #9ca3af;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .gfh-item.running .gfh-item-status { color: #a5b4fc; }
    .gfh-item.done .gfh-item-status { color: #34d399; }
    .gfh-item.skipped .gfh-item-status { color: #fbbf24; }
    .gfh-item.failed .gfh-item-status { color: #f87171; }

    .gfh-item-actions {
      display: flex;
      flex-direction: column;
      gap: 3px;
      flex-shrink: 0;
    }
    .gfh-mini-btn {
      background: #242834;
      border: 1px solid #323747;
      color: #cbd5e1;
      border-radius: 5px;
      padding: 2px 6px;
      font-size: 10.5px;
      cursor: pointer;
    }
    .gfh-mini-btn:hover:not(:disabled) {
      background: #33384a;
      color: #ffffff;
    }
    .gfh-mini-btn:disabled {
      opacity: 0.4;
      cursor: not-allowed;
    }

    /* Settings accordion */
    .gfh-settings {
      display: none;
      padding: 10px 12px;
      border-top: 1px solid #242730;
      background: #171920;
      flex-direction: column;
      gap: 8px;
      font-size: 12px;
    }
    .gfh-settings.open {
      display: flex;
    }
    .gfh-setting-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      color: #d1d5db;
    }
    .gfh-setting-row label {
      display: flex;
      align-items: center;
      gap: 6px;
      cursor: pointer;
    }
    .gfh-num-input {
      width: 56px;
      background: #111217;
      color: #ffffff;
      border: 1px solid #303442;
      border-radius: 6px;
      padding: 3px 6px;
      font-size: 12px;
      text-align: center;
    }

    /* Logs drawer */
    .gfh-logs {
      display: none;
      max-height: 120px;
      overflow-y: auto;
      padding: 8px 10px;
      background: #0e1014;
      border-top: 1px solid #242730;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 11px;
      line-height: 1.5;
    }
    .gfh-logs.open {
      display: block;
    }
    .gfh-log-line { color: #9ca3af; word-break: break-all; }
    .gfh-log-line.success { color: #34d399; }
    .gfh-log-line.warn { color: #fbbf24; }
    .gfh-log-line.error { color: #f87171; }

    /* Footer */
    .gfh-footer {
      padding: 10px 12px;
      border-top: 1px solid #252834;
      background: #191b22;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .gfh-progress-wrap {
      display: none;
      flex-direction: column;
      gap: 4px;
    }
    .gfh-progress-wrap.show {
      display: flex;
    }
    .gfh-progress-bar {
      height: 6px;
      border-radius: 999px;
      background: #272b38;
      overflow: hidden;
    }
    .gfh-progress-fill {
      height: 100%;
      width: 0%;
      background: linear-gradient(90deg, #6366f1, #34d399);
      transition: width 0.25s ease;
    }
    .gfh-progress-meta {
      display: flex;
      justify-content: space-between;
      font-size: 11px;
      color: #9ca3af;
    }
    .gfh-footer-tools {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 11px;
      color: #9ca3af;
    }
  `;

  class FlowUI {
    constructor(callbacks) {
      this.cb = callbacks;
      this.items = []; // { id, shortId, thumbUrl, label, selected, status, detail, ... }
      this.downloadedIds = new Set();
      this.running = false;
      this.paused = false;
      this.scanning = false;
      this.logs = [];
      this.isOpen = false;
      this.tipDismissed = false;

      this.mount();
      this.bindEvents();
      this.makeDraggable(this.launcherEl, this.launcherEl);
      this.makeDraggable(this.panelEl, this.headerEl);
    }

    mount() {
      const existing = document.getElementById(U.ROOT_HOST_ID);
      if (existing) existing.remove();

      this.host = document.createElement('div');
      this.host.id = U.ROOT_HOST_ID;
      this.host.setAttribute('data-gfh-ui', 'true');
      document.documentElement.appendChild(this.host);

      this.shadow = this.host.attachShadow({ mode: 'open' });
      this.shadow.innerHTML = `
        <style>${STYLES}</style>
        <div class="gfh-highlight" id="gfh-highlight"></div>

        <button class="gfh-launcher" id="gfh-launcher" title="展开 Google Flow 批量下载面板（可拖拽）">
          <span class="gfh-dot"></span>
          <span id="gfh-launcher-text">Flow 1080p 批量下载</span>
        </button>

        <div class="gfh-panel" id="gfh-panel">
          <div class="gfh-header" id="gfh-header">
            <div class="gfh-title-wrap">
              <div class="gfh-title">
                <span>Flow 批量下载助手</span>
                <span class="gfh-badge-hd">1080p</span>
              </div>
              <div class="gfh-subtitle" id="gfh-project-name">项目加载中...</div>
            </div>
            <div class="gfh-header-actions">
              <button class="gfh-icon-btn" id="gfh-btn-settings" title="高级设置">⚙</button>
              <button class="gfh-icon-btn" id="gfh-btn-close" title="收起到悬浮球">—</button>
            </div>
          </div>

          <div class="gfh-tip" id="gfh-tip">
            <span>请先关闭 Chrome「下载前询问保存位置」；重塑时勿点右上角「关闭」。</span>
            <div class="gfh-tip-actions">
              <button class="gfh-link-btn" id="gfh-open-dl-settings">下载设置</button>
              <button class="gfh-icon-btn" id="gfh-dismiss-tip" style="width:20px;height:20px;color:#fcd34d;" title="知道了">✕</button>
            </div>
          </div>

          <div class="gfh-controls">
            <div class="gfh-row">
              <button class="gfh-btn primary flex1" id="gfh-scan-all">扫描全部视频</button>
              <button class="gfh-btn" id="gfh-scan-visible" title="仅快速扫描当前屏幕内可见卡片">仅当前页</button>
            </div>
            <div class="gfh-row">
              <select class="gfh-select" id="gfh-quality" style="flex:1;">
                <option value="1080p">1080p (高清重塑)</option>
                <option value="4k">4K (高清重塑 · 消耗点数)</option>
                <option value="720p">720p (原始尺寸)</option>
                <option value="270p">270p (GIF 动画)</option>
              </select>
              <select class="gfh-select" id="gfh-scan-mode">
                <option value="video">仅视频卡片</option>
                <option value="all">全部卡片</option>
              </select>
            </div>
          </div>

          <div class="gfh-select-bar">
            <div class="gfh-select-links">
              <button class="gfh-text-btn" id="gfh-sel-all">全选</button>
              <button class="gfh-text-btn" id="gfh-sel-none">全不选</button>
              <button class="gfh-text-btn" id="gfh-sel-new">仅未下载</button>
            </div>
            <span id="gfh-count-text">0 / 0</span>
          </div>

          <div class="gfh-list" id="gfh-list">
            <div class="gfh-empty">
              点击上方「扫描全部视频」自动识别项目中的所有视频。<br/>
              识别完成后可勾选下载，或点击单条「测1条」验证。
            </div>
          </div>

          <div class="gfh-settings" id="gfh-settings">
            <div class="gfh-setting-row">
              <label>
                <input type="checkbox" id="gfh-set-organize" checked />
                <span>按项目建文件夹并编号 (GoogleFlow/项目名)</span>
              </label>
            </div>
            <div class="gfh-setting-row">
              <label>
                <input type="checkbox" id="gfh-set-skip" checked />
                <span>自动跳过已下载的历史视频</span>
              </label>
              <button class="gfh-mini-btn" id="gfh-clear-history">清除记录</button>
            </div>
            <div class="gfh-setting-row">
              <span>单条最长等待（分钟）</span>
              <input class="gfh-num-input" type="number" id="gfh-set-timeout" min="2" max="15" value="6" />
            </div>
            <div class="gfh-setting-row">
              <span>下载间隔冷却（秒）</span>
              <input class="gfh-num-input" type="number" id="gfh-set-cooldown" min="1" max="30" value="3" />
            </div>
            <div class="gfh-setting-row">
              <span>失败自动重试次数</span>
              <input class="gfh-num-input" type="number" id="gfh-set-retries" min="0" max="5" value="2" />
            </div>
          </div>

          <div class="gfh-logs" id="gfh-logs"></div>

          <div class="gfh-footer">
            <div class="gfh-progress-wrap" id="gfh-progress-wrap">
              <div class="gfh-progress-meta">
                <span id="gfh-progress-label">准备中...</span>
                <span id="gfh-progress-nums">0 / 0</span>
              </div>
              <div class="gfh-progress-bar">
                <div class="gfh-progress-fill" id="gfh-progress-fill"></div>
              </div>
            </div>

            <div class="gfh-row" id="gfh-action-idle">
              <button class="gfh-btn primary flex1" id="gfh-start-btn" disabled>开始批量下载 (0)</button>
            </div>

            <div class="gfh-row" id="gfh-action-running" style="display:none;">
              <button class="gfh-btn warn flex1" id="gfh-pause-btn">暂停</button>
              <button class="gfh-btn danger flex1" id="gfh-stop-btn">停止</button>
            </div>

            <div class="gfh-footer-tools">
              <div style="display:flex;gap:10px;align-items:center;">
                <button class="gfh-text-btn" id="gfh-toggle-logs">显示日志 (0)</button>
                <button class="gfh-text-btn" id="gfh-copy-logs">复制日志</button>
              </div>
              <button class="gfh-text-btn" id="gfh-copy-diag" title="包含页面结构与最近日志，方便快速排查">复制诊断报告</button>
            </div>
          </div>
        </div>
      `;

      const $ = (id) => this.shadow.getElementById(id);
      this.highlightEl = $('gfh-highlight');
      this.launcherEl = $('gfh-launcher');
      this.launcherTextEl = $('gfh-launcher-text');
      this.panelEl = $('gfh-panel');
      this.headerEl = $('gfh-header');
      this.projectNameEl = $('gfh-project-name');
      this.tipEl = $('gfh-tip');
      this.scanAllBtn = $('gfh-scan-all');
      this.scanVisibleBtn = $('gfh-scan-visible');
      this.qualitySelect = $('gfh-quality');
      this.scanModeSelect = $('gfh-scan-mode');
      this.listEl = $('gfh-list');
      this.countTextEl = $('gfh-count-text');
      this.settingsEl = $('gfh-settings');
      this.logsEl = $('gfh-logs');
      this.toggleLogsBtn = $('gfh-toggle-logs');
      this.copyLogsBtn = $('gfh-copy-logs');
      this.copyDiagBtn = $('gfh-copy-diag');
      this.progressWrapEl = $('gfh-progress-wrap');
      this.progressLabelEl = $('gfh-progress-label');
      this.progressNumsEl = $('gfh-progress-nums');
      this.progressFillEl = $('gfh-progress-fill');
      this.actionIdleEl = $('gfh-action-idle');
      this.actionRunningEl = $('gfh-action-running');
      this.startBtn = $('gfh-start-btn');
      this.pauseBtn = $('gfh-pause-btn');
      this.stopBtn = $('gfh-stop-btn');

      this.setOrganizeEl = $('gfh-set-organize');
      this.setSkipEl = $('gfh-set-skip');
      this.setTimeoutEl = $('gfh-set-timeout');
      this.setCooldownEl = $('gfh-set-cooldown');
      this.setRetriesEl = $('gfh-set-retries');
    }

    bindEvents() {
      const $ = (id) => this.shadow.getElementById(id);

      this.launcherEl.addEventListener('click', () => {
        if (this.launcherEl.dataset.wasDragged === '1') {
          this.launcherEl.dataset.wasDragged = '0';
          return;
        }
        this.togglePanel();
      });

      $('gfh-btn-close').addEventListener('click', () => this.togglePanel(false));
      $('gfh-btn-settings').addEventListener('click', () => {
        this.settingsEl.classList.toggle('open');
      });

      $('gfh-open-dl-settings').addEventListener('click', () => {
        chrome.runtime.sendMessage({ type: 'OPEN_DOWNLOADS_SETTINGS' });
      });

      $('gfh-dismiss-tip').addEventListener('click', () => {
        this.tipEl.classList.add('hidden');
        chrome.storage.local.set({ gfh_tip_dismissed: true }).catch(() => {});
      });

      this.scanAllBtn.addEventListener('click', () => this.cb.onScanAll());
      this.scanVisibleBtn.addEventListener('click', () => this.cb.onScanVisible());

      this.qualitySelect.addEventListener('change', () => {
        this.cb.onSettingChange({ quality: this.qualitySelect.value });
      });
      this.scanModeSelect.addEventListener('change', () => {
        this.cb.onSettingChange({ videoOnly: this.scanModeSelect.value === 'video' });
      });

      $('gfh-sel-all').addEventListener('click', () => this.selectAll(true));
      $('gfh-sel-none').addEventListener('click', () => this.selectAll(false));
      $('gfh-sel-new').addEventListener('click', () => this.selectUndownloaded());

      this.setOrganizeEl.addEventListener('change', () => {
        this.cb.onSettingChange({ organizeFolder: this.setOrganizeEl.checked });
      });
      this.setSkipEl.addEventListener('change', () => {
        this.cb.onSettingChange({ skipDownloaded: this.setSkipEl.checked });
      });
      this.setTimeoutEl.addEventListener('change', () => {
        const v = Math.max(2, Math.min(15, Number(this.setTimeoutEl.value) || 6));
        this.setTimeoutEl.value = String(v);
        this.cb.onSettingChange({ maxWaitMinutes: v });
      });
      this.setCooldownEl.addEventListener('change', () => {
        const v = Math.max(1, Math.min(30, Number(this.setCooldownEl.value) || 3));
        this.setCooldownEl.value = String(v);
        this.cb.onSettingChange({ cooldownSeconds: v });
      });
      this.setRetriesEl.addEventListener('change', () => {
        const v = Math.max(0, Math.min(5, Number(this.setRetriesEl.value) || 0));
        this.setRetriesEl.value = String(v);
        this.cb.onSettingChange({ maxRetries: v });
      });

      $('gfh-clear-history').addEventListener('click', () => this.cb.onClearHistory());

      this.startBtn.addEventListener('click', () => {
        const selected = this.items.filter((it) => it.selected);
        if (selected.length) this.cb.onStartBatch(selected);
      });
      this.pauseBtn.addEventListener('click', () => this.cb.onTogglePause());
      this.stopBtn.addEventListener('click', () => this.cb.onStop());

      this.toggleLogsBtn.addEventListener('click', () => {
        this.logsEl.classList.toggle('open');
        this.updateLogToggleLabel();
      });

      this.copyLogsBtn.addEventListener('click', async () => {
        const text = this.logs.map((l) => `[${l.time}] ${l.text}`).join('\n') || '(暂无日志)';
        let ok = false;
        try {
          await navigator.clipboard.writeText(text);
          ok = true;
        } catch (_) {}
        const prev = this.copyLogsBtn.textContent;
        this.copyLogsBtn.textContent = ok ? '已复制 ✓' : '复制失败';
        setTimeout(() => {
          this.copyLogsBtn.textContent = prev;
        }, 1800);
      });

      this.copyDiagBtn.addEventListener('click', async () => {
        const ok = await this.cb.onCopyDiagnostic();
        const prev = this.copyDiagBtn.textContent;
        this.copyDiagBtn.textContent = ok ? '已复制到剪贴板 ✓' : '复制失败';
        setTimeout(() => {
          this.copyDiagBtn.textContent = prev;
        }, 2000);
      });

      // Delegate list events
      this.listEl.addEventListener('change', (e) => {
        const cb = e.target.closest('input[type="checkbox"][data-id]');
        if (!cb) return;
        const item = this.items.find((it) => it.id === cb.dataset.id);
        if (item) {
          item.selected = cb.checked;
          this.updateCounts();
        }
      });

      this.listEl.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const id = btn.dataset.id;
        const item = this.items.find((it) => it.id === id);
        if (!item) return;
        if (btn.dataset.action === 'locate') {
          this.cb.onLocateItem(item);
        } else if (btn.dataset.action === 'test') {
          this.cb.onTestSingle(item);
        }
      });

      // Restore dismissed tip preference
      chrome.storage.local.get('gfh_tip_dismissed').then((res) => {
        if (res.gfh_tip_dismissed) {
          this.tipEl.classList.add('hidden');
        }
      }).catch(() => {});
    }

    makeDraggable(targetEl, handleEl) {
      let dragging = false;
      let startX = 0;
      let startY = 0;
      let origLeft = 0;
      let origTop = 0;
      let moved = false;

      handleEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        if (e.target.closest('button, input, select')) {
          if (handleEl !== targetEl) return;
        }
        dragging = true;
        moved = false;
        const rect = targetEl.getBoundingClientRect();
        startX = e.clientX;
        startY = e.clientY;
        origLeft = rect.left;
        origTop = rect.top;
        handleEl.setPointerCapture?.(e.pointerId);
      });

      handleEl.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
          moved = true;
          targetEl.style.left = `${Math.max(8, Math.min(window.innerWidth - 60, origLeft + dx))}px`;
          targetEl.style.top = `${Math.max(8, Math.min(window.innerHeight - 40, origTop + dy))}px`;
          targetEl.style.bottom = 'auto';
          targetEl.style.right = 'auto';
        }
      });

      const endDrag = () => {
        if (dragging && moved) {
          targetEl.dataset.wasDragged = '1';
        }
        dragging = false;
      };
      handleEl.addEventListener('pointerup', endDrag);
      handleEl.addEventListener('pointercancel', endDrag);
    }

    togglePanel(forceState) {
      this.isOpen = typeof forceState === 'boolean' ? forceState : !this.isOpen;
      this.panelEl.classList.toggle('open', this.isOpen);
    }

    applySettings(settings) {
      this.qualitySelect.value = settings.quality || '1080p';
      this.scanModeSelect.value = settings.videoOnly ? 'video' : 'all';
      this.setOrganizeEl.checked = settings.organizeFolder !== false;
      this.setSkipEl.checked = settings.skipDownloaded !== false;
      this.setTimeoutEl.value = String(settings.maxWaitMinutes || 6);
      this.setCooldownEl.value = String(settings.cooldownSeconds || 3);
      this.setRetriesEl.value = String(settings.maxRetries ?? 2);
    }

    setProjectInfo(name, historyCount) {
      const suffix = historyCount > 0 ? ` · 已记录 ${historyCount} 条` : '';
      this.projectNameEl.textContent = `${name}${suffix}`;
    }

    setDownloadedHistory(downloadedSet) {
      this.downloadedIds = new Set(downloadedSet);
      for (const it of this.items) {
        if (this.downloadedIds.has(it.id) && it.status === 'idle') {
          it.detail = '已在下载历史中';
        } else if (!this.downloadedIds.has(it.id) && it.detail === '已在下载历史中') {
          it.detail = '待下载';
        }
      }
      this.renderList();
    }

    setScanning(isScanning, progressText = '') {
      this.scanning = isScanning;
      this.scanAllBtn.disabled = isScanning || this.running;
      this.scanVisibleBtn.disabled = isScanning || this.running;
      this.scanAllBtn.textContent = isScanning ? (progressText || '扫描中...') : '扫描全部视频';
    }

    setItems(rawItems) {
      this.items = rawItems.map((it) => {
        const inHistory = this.downloadedIds.has(it.id);
        return {
          ...it,
          selected: !inHistory,
          status: 'idle',
          detail: inHistory ? '已在下载历史中' : '待下载'
        };
      });
      this.renderList();
    }

    updateItem(id, patch) {
      const item = this.items.find((it) => it.id === id);
      if (!item) return;
      Object.assign(item, patch);

      const row = this.listEl.querySelector(`.gfh-item[data-id="${CSS.escape(id)}"]`);
      if (row) {
        row.className = `gfh-item ${item.status || 'idle'}`;
        const statusEl = row.querySelector('.gfh-item-status');
        if (statusEl) statusEl.textContent = item.detail || '';
      }

      if (this.running && item.status === 'running') {
        this.launcherTextEl.textContent = item.detail || '批量下载中...';
      }
    }

    selectAll(flag) {
      for (const it of this.items) it.selected = flag;
      this.renderList();
    }

    selectUndownloaded() {
      for (const it of this.items) {
        it.selected = !this.downloadedIds.has(it.id) && it.status !== 'done';
      }
      this.renderList();
    }

    updateCounts() {
      const total = this.items.length;
      const selected = this.items.filter((it) => it.selected).length;
      this.countTextEl.textContent = `已选 ${selected} / 共 ${total} 个`;
      this.startBtn.textContent = `开始批量下载 (${selected})`;
      this.startBtn.disabled = this.running || this.scanning || selected === 0;
    }

    renderList() {
      if (!this.items.length) {
        this.listEl.innerHTML = `
          <div class="gfh-empty">
            未发现视频卡片。<br/>
            请确保已进入 Google Flow 项目页，再点击「扫描全部视频」；<br/>
            如页面有视频却未识别，可尝试切换为「全部卡片」或点击「复制诊断报告」。
          </div>
        `;
        this.updateCounts();
        return;
      }

      const frag = document.createDocumentFragment();
      this.items.forEach((it, idx) => {
        const row = document.createElement('div');
        row.className = `gfh-item ${it.status || 'idle'}`;
        row.dataset.id = it.id;

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = !!it.selected;
        cb.disabled = this.running;
        cb.dataset.id = it.id;

        const thumb = document.createElement('img');
        thumb.className = 'gfh-thumb';
        if (it.thumbUrl) thumb.src = it.thumbUrl;
        thumb.alt = '';

        const info = document.createElement('div');
        info.className = 'gfh-item-info';

        const top = document.createElement('div');
        top.className = 'gfh-item-top';
        const idxBadge = document.createElement('span');
        idxBadge.className = 'gfh-idx';
        idxBadge.textContent = `#${idx + 1}`;
        const nameSpan = document.createElement('span');
        nameSpan.className = 'gfh-item-id';
        nameSpan.textContent = it.label || it.shortId;
        nameSpan.title = it.label || it.shortId;
        top.append(idxBadge, nameSpan);

        const status = document.createElement('div');
        status.className = 'gfh-item-status';
        status.textContent = it.detail || '待下载';
        info.append(top, status);

        const actions = document.createElement('div');
        actions.className = 'gfh-item-actions';

        const locateBtn = document.createElement('button');
        locateBtn.className = 'gfh-mini-btn';
        locateBtn.textContent = '定位';
        locateBtn.dataset.action = 'locate';
        locateBtn.dataset.id = it.id;
        locateBtn.disabled = this.running;

        const testBtn = document.createElement('button');
        testBtn.className = 'gfh-mini-btn';
        testBtn.textContent = '测1条';
        testBtn.dataset.action = 'test';
        testBtn.dataset.id = it.id;
        testBtn.disabled = this.running;

        actions.append(locateBtn, testBtn);
        row.append(cb, thumb, info, actions);
        frag.appendChild(row);
      });

      this.listEl.innerHTML = '';
      this.listEl.appendChild(frag);
      this.updateCounts();
    }

    setRunState({ running, paused, doneCount = 0, skippedCount = 0, failedCount = 0, total = 0 }) {
      this.running = running;
      this.paused = paused;

      this.launcherEl.classList.toggle('running', running);
      this.actionIdleEl.style.display = running ? 'none' : 'flex';
      this.actionRunningEl.style.display = running ? 'flex' : 'none';
      this.scanAllBtn.disabled = running || this.scanning;
      this.scanVisibleBtn.disabled = running || this.scanning;
      this.qualitySelect.disabled = running;
      this.scanModeSelect.disabled = running;

      this.pauseBtn.textContent = paused ? '继续下载' : '暂停（本条后）';

      const processed = doneCount + skippedCount + failedCount;
      if (running || total > 0) {
        this.progressWrapEl.classList.add('show');
        const pct = total > 0 ? Math.round((processed / total) * 100) : 0;
        this.progressFillEl.style.width = `${pct}%`;
        this.progressNumsEl.textContent = `${processed} / ${total}`;
        if (running) {
          this.progressLabelEl.textContent = paused
            ? '已请求暂停（等待当前条完成）'
            : `处理中 · 成功 ${doneCount} / 跳过 ${skippedCount} / 失败 ${failedCount}`;
          this.launcherTextEl.textContent = `下载中 ${processed}/${total}`;
        } else {
          this.progressLabelEl.textContent = `已完成 · 成功 ${doneCount} / 跳过 ${skippedCount} / 失败 ${failedCount}`;
          this.launcherTextEl.textContent = 'Flow 1080p 批量下载';
        }
      }

      // Update per-row disabled states
      for (const el of this.listEl.querySelectorAll('input[type="checkbox"], button[data-action]')) {
        el.disabled = running;
      }
      this.updateCounts();
    }

    highlightCard(cardEl) {
      if (!cardEl || !cardEl.isConnected) {
        this.highlightEl.style.display = 'none';
        return;
      }
      const r = cardEl.getBoundingClientRect();
      this.highlightEl.style.display = 'block';
      this.highlightEl.style.left = `${r.left - 3}px`;
      this.highlightEl.style.top = `${r.top - 3}px`;
      this.highlightEl.style.width = `${r.width + 6}px`;
      this.highlightEl.style.height = `${r.height + 6}px`;
    }

    addLog(text, level = 'info') {
      const entry = { time: U.nowTimeStr(), text, level };
      this.logs.push(entry);
      if (this.logs.length > 200) this.logs.shift();

      const line = document.createElement('div');
      line.className = `gfh-log-line ${level}`;
      line.textContent = `[${entry.time}] ${text}`;
      this.logsEl.appendChild(line);
      this.logsEl.scrollTop = this.logsEl.scrollHeight;
      this.updateLogToggleLabel();
    }

    updateLogToggleLabel() {
      const open = this.logsEl.classList.contains('open');
      this.toggleLogsBtn.textContent = `${open ? '隐藏' : '显示'}日志 (${this.logs.length})`;
    }
  }

  window.GFHUI = { FlowUI };
})();
