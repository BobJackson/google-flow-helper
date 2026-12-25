// Core automation engine: hover -> "..." menu -> "下载" submenu -> "1080p" -> dual-signal completion wait

(() => {
  const U = window.GFHUtils;
  const Scanner = window.GFHScanner;

  const HISTORY_PREFIX = 'gfh_downloaded_';

  const UPSCALE_TOAST_PATTERNS = [
    /正在对视频进行高清重塑/,
    /正在.*高清重塑/,
    /不要同时启动多个高清重塑/,
    /正在.*放大/,
    /upscaling\s+(your\s+)?video/i,
    /avoid\s+starting\s+multiple\s+upscal/i,
    /enhancing\s+(your\s+)?video/i
  ];

  const ERROR_TOAST_PATTERNS = [
    /高清重塑失败/,
    /重塑失败/,
    /下载失败/,
    /无法下载/,
    /出了点问题/,
    /请求过多/,
    /请稍后再试/,
    /upscal(e|ing)\s+failed/i,
    /download\s+failed/i,
    /couldn['’]?t\s+(upscale|download)/i,
    /something\s+went\s+wrong/i,
    /too\s+many\s+(requests|upscale)/i
  ];

  class FlowAutomator {
    constructor({ onStateChange, onLog, onHighlightCard }) {
      this.onStateChange = onStateChange || (() => {});
      this.onLog = onLog || (() => {});
      this.onHighlightCard = onHighlightCard || (() => {});

      this.port = null;
      this.pingTimer = null;
      this.pendingDownloadResolvers = new Map(); // requestId -> handler
      this.pendingExpectAcks = new Map();        // requestId -> resolve

      this.running = false;
      this.paused = false;
      this.abortController = null;
      this.currentItemId = null;
      this.currentStage = '';
      this.currentStageStart = 0;
      this.queueStats = { doneCount: 0, skippedCount: 0, failedCount: 0, total: 0 };
      this.lastActionTrace = {};
      this.actionHistory = [];

      // Per-batch isolation guards to prevent wrong-card / duplicate downloads
      this.batchId = '';
      this.lastCardEl = null;
      this.usedCardElements = new Set();
      this.queueItemIds = new Set();

      this.settings = {
        quality: '1080p',          // '4k' | '1080p' | '720p' | '270p'
        videoOnly: true,
        organizeFolder: true,
        folderRoot: 'GoogleFlow',
        skipDownloaded: true,
        maxWaitMinutes: 6,
        cooldownSeconds: 3,
        maxRetries: 2
      };

      this.downloadedIds = new Set();
      this.connectPort();

      // Receive fallback messages sent via chrome.tabs.sendMessage when the MV3 SW port reconnects
      try {
        chrome.runtime.onMessage.addListener((msg) => {
          if (!msg || !msg.type) return false;
          if (msg.type.startsWith('DOWNLOAD_') || msg.type === 'EXPECT_ACK') {
            this.handleBackgroundMessage(msg);
          }
          return false;
        });
      } catch (_) {}
    }

    connectPort() {
      try {
        if (this.port) {
          try { this.port.disconnect(); } catch (_) {}
        }
        this.port = chrome.runtime.connect({ name: 'gfh-tab-port' });
        this.port.onMessage.addListener((msg) => this.handleBackgroundMessage(msg));
        this.port.onDisconnect.addListener(() => {
          this.port = null;
          // Auto-reconnect shortly if extension context is still valid
          setTimeout(() => {
            if (chrome.runtime?.id) {
              this.connectPort();
            }
          }, 1000);
        });

        if (this.pingTimer) clearInterval(this.pingTimer);
        this.pingTimer = setInterval(() => {
          if (this.running && this.port) {
            try {
              this.port.postMessage({ type: 'PING' });
            } catch (_) {}
          }
        }, 20000);
      } catch (err) {
        console.warn('[GFH] Port connect error:', err);
      }
    }

    postToBackground(msg) {
      if (!this.port) {
        this.connectPort();
      }
      try {
        this.port?.postMessage(msg);
      } catch (err) {
        this.connectPort();
        try {
          this.port?.postMessage(msg);
        } catch (_) {}
      }
    }

    handleBackgroundMessage(msg) {
      if (!msg || !msg.type) return;
      if (msg.type === 'PONG') return;
      if (msg.type === 'EXPECT_ACK') {
        const resolveAck = this.pendingExpectAcks.get(msg.requestId);
        if (resolveAck) {
          this.pendingExpectAcks.delete(msg.requestId);
          resolveAck(true);
        }
        return;
      }

      const handler = this.pendingDownloadResolvers.get(msg.requestId);
      if (handler) {
        handler(msg);
      }
    }

    async armExpectation(payload, signal) {
      const { requestId } = payload;
      const ackPromise = new Promise((resolve) => {
        const timer = setTimeout(() => {
          this.pendingExpectAcks.delete(requestId);
          resolve(false);
        }, 700);
        this.pendingExpectAcks.set(requestId, (ok) => {
          clearTimeout(timer);
          resolve(ok);
        });
      });

      this.postToBackground({ type: 'EXPECT_DOWNLOAD', ...payload });
      const acked = await ackPromise;
      if (acked) return true;
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

      // Fallback via one-off runtime message (wakes MV3 service worker reliably even if port reconnecting)
      try {
        const res = await chrome.runtime.sendMessage({ type: 'EXPECT_DOWNLOAD', ...payload });
        return Boolean(res?.ok);
      } catch (_) {
        return false;
      }
    }

    async notifyBatchLifecycle(type, batchId) {
      this.postToBackground({ type, batchId });
      try {
        await chrome.runtime.sendMessage({ type, batchId });
      } catch (_) {}
    }

    async loadSettings() {
      try {
        const res = await chrome.storage.local.get('gfh_settings');
        if (res.gfh_settings) {
          this.settings = { ...this.settings, ...res.gfh_settings };
        }
      } catch (_) {}
      return this.settings;
    }

    async saveSettings(partial) {
      this.settings = { ...this.settings, ...partial };
      try {
        await chrome.storage.local.set({ gfh_settings: this.settings });
      } catch (_) {}
      return this.settings;
    }

    async loadHistory(projectId = U.getProjectId()) {
      try {
        const key = `${HISTORY_PREFIX}${projectId}`;
        const res = await chrome.storage.local.get(key);
        this.downloadedIds = new Set(Array.isArray(res[key]) ? res[key] : []);
      } catch (_) {
        this.downloadedIds = new Set();
      }
      return this.downloadedIds;
    }

    async markDownloaded(videoId, projectId = U.getProjectId()) {
      this.downloadedIds.add(videoId);
      try {
        const key = `${HISTORY_PREFIX}${projectId}`;
        await chrome.storage.local.set({ [key]: Array.from(this.downloadedIds) });
      } catch (_) {}
    }

    async clearHistory(projectId = U.getProjectId()) {
      this.downloadedIds.clear();
      try {
        const key = `${HISTORY_PREFIX}${projectId}`;
        await chrome.storage.local.remove(key);
      } catch (_) {}
    }

    updateBadge(text, color = '#4f46e5') {
      this.postToBackground({ type: 'UPDATE_BADGE', text, color });
    }

    // --- DOM Menu & Toast Helpers ---

    getVisibleMenus() {
      const selectors = [
        '[role="menu"]',
        '[role="listbox"]',
        '.mat-mdc-menu-panel',
        '.mat-menu-panel',
        '.cdk-overlay-pane',
        '[data-radix-menu-content]',
        '[data-radix-popper-content-wrapper] > div'
      ];
      const set = new Set();
      for (const sel of selectors) {
        for (const el of document.querySelectorAll(sel)) {
          if (U.isInsideExtensionUI(el)) continue;
          if (!U.isElementVisible(el)) continue;
          // Ignore non-menu overlay panes (e.g. tooltips / toasts with no menu items or quality text)
          if (el.classList.contains('cdk-overlay-pane')) {
            const inner = el.querySelector('[role="menu"], [role="listbox"], .mat-mdc-menu-panel, .mat-menu-panel');
            if (inner && U.isElementVisible(inner)) {
              set.add(inner);
              continue;
            }
            const hasMenuSignals =
              el.querySelector('[role="menuitem"], [role="option"]') ||
              /4k|1080p|720p|270p|下载|download|移至回收站/i.test(el.textContent || '');
            if (!hasMenuSignals) continue;
          }
          const innerMenu = el.matches('[role="menu"], [data-radix-menu-content], .mat-mdc-menu-panel, .mat-menu-panel')
            ? el
            : el.querySelector('[role="menu"], [data-radix-menu-content], .mat-mdc-menu-panel, .mat-menu-panel');
          set.add(innerMenu || el);
        }
      }
      return Array.from(set);
    }

    async closeAllMenus(signal) {
      for (let i = 0; i < 4; i++) {
        const backdrops = Array.from(document.querySelectorAll('.cdk-overlay-backdrop')).filter(
          (b) => !U.isInsideExtensionUI(b) && U.isElementVisible(b, { allowZeroOpacity: true })
        );
        const open = this.getVisibleMenus();
        if (!open.length && !backdrops.length) return;

        // Click Angular CDK backdrop first (cleanest official dismissal for mat-menu)
        if (backdrops.length) {
          for (const bd of backdrops) {
            try { bd.click(); } catch (_) {}
          }
          await U.sleep(160, signal);
          if (!this.getVisibleMenus().length) return;
        }

        // Dispatch Escape with proper keyCode=27 for Angular CDK + Radix
        U.dispatchKey(document.activeElement || document.body, 'Escape', 'Escape');
        U.dispatchKey(document.body, 'Escape', 'Escape');
        await U.sleep(180, signal);
      }
    }

    // Score buttons inside (or floating over) a video card to find the "..." (更多选项 / more_vert) trigger
    findMoreButton(cardEl) {
      const cardRect = cardEl.getBoundingClientRect();
      const candidates = [];

      // Collect buttons strictly inside card first
      const innerBtns = Array.from(cardEl.querySelectorAll('button, [role="button"]')).filter(
        (btn) => !U.isInsideExtensionUI(btn)
      );
      for (const btn of innerBtns) {
        candidates.push(btn);
      }

      // Only inspect external floating overlay triggers strictly inside cardRect (no bleed from adjacent cards)
      const innerBtnSet = new Set(innerBtns);
      const allPopupTriggers = document.querySelectorAll(
        'button[aria-haspopup="menu"], button[aria-haspopup="true"], [role="button"][aria-haspopup="menu"], button.mat-mdc-menu-trigger, button.mat-menu-trigger'
      );
      for (const btn of allPopupTriggers) {
        if (U.isInsideExtensionUI(btn) || innerBtnSet.has(btn)) continue;
        const r = btn.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        if (cx >= cardRect.left + 2 && cx <= cardRect.right - 2 && cy >= cardRect.top + 2 && cy <= cardRect.bottom - 2) {
          candidates.push(btn);
        }
      }

      const isMenuPopupTrigger = (btn) => {
        const hp = btn.getAttribute('aria-haspopup');
        return (
          hp === 'menu' ||
          hp === 'true' ||
          btn.classList.contains('mat-mdc-menu-trigger') ||
          btn.classList.contains('mat-menu-trigger')
        );
      };

      // Fast path: exact match for Google Flow's "更多选项" / "more_vert" / aria-haspopup="menu" button
      // Evaluated regardless of CSS :hover hidden state so we NEVER accidentally click play_circle!
      for (const btn of candidates) {
        if (U.isElementDisabled(btn)) continue;
        const ariaLabel = (btn.getAttribute('aria-label') || '').trim();
        const rawText = (btn.textContent || '').trim();
        const hasMenuPopup = isMenuPopupTrigger(btn);
        const isMoreIcon = /^(more_vert|more_horiz|⋯|⋮|\.\.\.|…)$/i.test(rawText);
        const isMoreLabel = /^(更多选项|更多|更多操作|操作菜单|more options|more actions|more)$/i.test(ariaLabel);

        if (hasMenuPopup && (isMoreIcon || isMoreLabel)) {
          return btn;
        }
      }

      let bestBtn = null;
      let bestScore = -1;

      const evaluateCandidates = (allowHidden) => {
        for (const btn of candidates) {
          const style = window.getComputedStyle(btn);
          if (!allowHidden && style.display === 'none') continue;
          if (U.isElementDisabled(btn)) continue;

          const r = btn.getBoundingClientRect();
          if (!allowHidden && (r.width < 12 || r.height < 12)) continue;

          const ariaLabel = (btn.getAttribute('aria-label') || '').trim();
          const rawText = (btn.textContent || '').trim();
          const hasMenuPopup = isMenuPopupTrigger(btn);
          const label = [
            ariaLabel,
            btn.getAttribute('title'),
            btn.getAttribute('data-testid'),
            rawText
          ].filter(Boolean).join(' ').trim();

          // Strictly reject known non-menu tile buttons (play_circle preview, favorite, redo, direct download)
          const isPlayPreview =
            /play_circle|play_arrow|smart_display|pause_circle/i.test(rawText) ||
            /^(播放|暂停|play|pause)$/i.test(ariaLabel);
          if (isPlayPreview) continue;

          const isOtherTileAction =
            /^(收藏|取消收藏|喜欢|重复使用提示|下载|选择|取消选择|favorite|favourite|heart|unfavorite|like|redo|reuse prompt|download|select)$/i.test(ariaLabel) ||
            /^(favorite|favorite_border|redo|download|file_download|check|check_circle)$/i.test(rawText);
          if (isOtherTileAction && !hasMenuPopup) {
            continue;
          }

          const hasExplicitMenuSignal =
            hasMenuPopup ||
            /更多选项|更多操作|操作菜单|更多|菜单|more options|more actions|\bmore\b/i.test(label) ||
            /^(more_vert|more_horiz|⋯|⋮|\.\.\.|…)$/i.test(rawText) ||
            btn.querySelectorAll('svg circle').length === 3;

          if (!hasExplicitMenuSignal && !allowHidden) {
            const relBottom = cardRect.bottom - r.bottom;
            if (relBottom < cardRect.height * 0.3) continue;
          }

          let score = 0;
          if (hasMenuPopup) score += 140;
          if (/更多选项|更多操作|操作菜单|更多|more options|more actions|\bmore\b/i.test(ariaLabel)) score += 110;
          if (/^(more_vert|more_horiz|⋯|⋮|\.\.\.|…)$/i.test(rawText)) score += 110;
          if (btn.hasAttribute('aria-expanded') && hasMenuPopup) score += 40;
          if (/^radix-/i.test(btn.id || '')) score += 25;

          const circles = btn.querySelectorAll('svg circle');
          if (circles.length === 3) score += 80;

          if (!allowHidden) {
            const relTop = r.top - cardRect.top;
            const relLeft = r.left - cardRect.left;
            // New Flow layout puts the "..." trigger at top-left; older layout put it at top-right
            if (relTop >= -6 && relTop <= cardRect.height * 0.4) score += 20;
            if (relLeft <= cardRect.width * 0.38 || relLeft >= cardRect.width * 0.55) score += 15;
            if (parseFloat(style.opacity) > 0.1) score += 10;
          }

          if (score > bestScore) {
            bestScore = score;
            bestBtn = btn;
          }
        }
      };

      // Check explicit menu signals across all buttons first (even if CSS :hover hides toolbar)
      evaluateCandidates(true);
      if (bestScore < 60) {
        bestBtn = null;
        bestScore = -1;
        evaluateCandidates(false);
      }

      return bestBtn;
    }

    async hoverCardDeeply(cardEl, signal) {
      // Dispatch hover across card, parent, and all non-button descendants so any framework listener mounts the action toolbar
      const targets = [cardEl];
      if (cardEl.parentElement && !U.isInsideExtensionUI(cardEl.parentElement)) {
        targets.push(cardEl.parentElement);
      }
      const descendants = cardEl.querySelectorAll('div, section, article, figure, video, img, span');
      let added = 0;
      for (const el of descendants) {
        if (el.closest('button, [role="button"]')) continue;
        targets.push(el);
        added++;
        if (added >= 36) break;
      }

      for (const t of targets) {
        U.dispatchHover(t, 0.5, 0.35);
      }
      await U.sleep(120, signal);
      // Cover both top-left (new Flow UI) and top-right (legacy Flow UI) action button corners
      U.dispatchHover(cardEl, 0.14, 0.12);
      U.dispatchHover(cardEl, 0.85, 0.12);
      // Also try focusin on card/inner focusable wrapper in case toolbar mounts on :focus-within
      try {
        cardEl.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
      } catch (_) {}
      await U.sleep(140, signal);
    }

    describeElement(el) {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        tag: el.tagName,
        role: el.getAttribute('role'),
        ariaLabel: el.getAttribute('aria-label'),
        hasPopup: el.getAttribute('aria-haspopup'),
        expanded: el.getAttribute('aria-expanded'),
        className: (typeof el.className === 'string' ? el.className : '').slice(0, 80),
        text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60),
        rect: `${Math.round(r.width)}x${Math.round(r.height)}`
      };
    }

    async openCardMoreMenu(cardEl, signal) {
      await this.closeAllMenus(signal);
      await U.sleep(150, signal);

      const beforeMenus = new Set(this.getVisibleMenus());
      const findActionMenu = () => {
        const menus = this.getVisibleMenus().filter((m) => !beforeMenus.has(m));
        // Require the freshly opened menu to actually contain the "下载" / "Download" action item
        const withDownload = menus.find((m) => Boolean(this.findDownloadMenuItem(m)));
        if (withDownload) return withDownload;
        return null;
      };

      const findAnyFreshMenu = () => {
        const menus = this.getVisibleMenus();
        return menus.find((m) => !beforeMenus.has(m)) || menus[0] || null;
      };

      let menu = null;

      // Strategy 1: If the tile itself is an Angular Material mat-context-menu-trigger (always visibility: visible!),
      // hover it briefly first so any shared hover state points to this exact tile, then trigger contextmenu.
      const isContextMenuTrigger =
        cardEl.classList.contains('mat-context-menu-trigger') ||
        cardEl.tagName === 'FLOW-GRID-TILE-CONTAINER';

      const tryContextMenu = async (targetEl) => {
        U.dispatchHover(targetEl, 0.5, 0.5);
        await U.sleep(50, signal);
        const { x, y } = U.getElementPoint(targetEl, 0.5, 0.5);
        try {
          targetEl.dispatchEvent(new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            composed: true,
            view: window,
            button: 2,
            buttons: 2,
            clientX: x,
            clientY: y
          }));
        } catch (_) {}
        return U.waitFor(findActionMenu, { timeout: 950, interval: 80, signal });
      };

      if (isContextMenuTrigger) {
        menu = await tryContextMenu(cardEl);
        if (menu) {
          this.lastActionTrace.openedVia = 'mat-context-menu';
          this.lastActionTrace.rootMenu = this.describeElement(menu);
          this.onLog(`已通过右键菜单打开操作菜单 (${menu.querySelectorAll('[role="menuitem"], button').length} 项)`, 'info');
          return menu;
        }
        // Clean up if contextmenu opened something unexpected
        await this.closeAllMenus(signal);
      }

      // Strategy 2: Hover + click "更多选项 (more_vert)" button
      await this.hoverCardDeeply(cardEl, signal);

      const moreBtn = await U.waitFor(() => this.findMoreButton(cardEl), {
        timeout: 1200,
        interval: 100,
        signal
      });

      this.lastActionTrace.moreBtn = this.describeElement(moreBtn);

      if (!moreBtn) {
        // Strategy 3 fallback: try right-click contextmenu on card or its media child
        if (!isContextMenuTrigger) {
          const mediaTarget = cardEl.querySelector('video, img') || cardEl;
          menu = await tryContextMenu(mediaTarget);
          if (menu) {
            this.lastActionTrace.openedVia = 'fallback-context-menu';
            this.lastActionTrace.rootMenu = this.describeElement(menu);
            this.onLog('已通过右键菜单兜底打开操作菜单', 'info');
            return menu;
          }
          await this.closeAllMenus(signal);
        }
        throw new Error('未在视频卡片上找到「更多选项 (...)」按钮（可点击「复制诊断报告」排查）');
      }

      if (moreBtn.getAttribute('aria-expanded') === 'true') {
        await this.closeAllMenus(signal);
        await U.sleep(180, signal);
      }

      const btnLabel = moreBtn.getAttribute('aria-label') || (moreBtn.textContent || '').trim().slice(0, 20);
      const isAngularTile =
        cardEl.tagName === 'FLOW-GRID-TILE-CONTAINER' ||
        /more_vert|more_horiz/i.test(moreBtn.textContent || '');

      if (isAngularTile) {
        U.dispatchHover(moreBtn, 0.5, 0.5);
        moreBtn.click();
        menu = await U.waitFor(findActionMenu, { timeout: 1300, interval: 80, signal });

        if (!menu) {
          await this.closeAllMenus(signal);
          await U.sleep(120, signal);
          U.dispatchRadixClick(moreBtn);
          menu = await U.waitFor(findActionMenu, { timeout: 1100, interval: 80, signal });
        }
      } else {
        U.dispatchRadixClick(moreBtn);
        menu = await U.waitFor(findActionMenu, { timeout: 1300, interval: 80, signal });

        if (!menu) {
          await this.closeAllMenus(signal);
          await U.sleep(120, signal);
          moreBtn.click();
          menu = await U.waitFor(findActionMenu, { timeout: 1100, interval: 80, signal });
        }
      }

      // Keyboard fallback (Enter / Space with real keyCode)
      if (!menu) {
        try { moreBtn.focus({ preventScroll: true }); } catch (_) {}
        U.dispatchKey(moreBtn, 'Enter', 'Enter');
        menu = await U.waitFor(findActionMenu, { timeout: 900, interval: 80, signal });
      }

      // Fallback right-click if clicking moreBtn didn't open the action menu
      if (!menu && !isContextMenuTrigger) {
        await this.closeAllMenus(signal);
        const mediaTarget = cardEl.querySelector('video, img') || cardEl;
        menu = await tryContextMenu(mediaTarget);
        if (menu) {
          this.lastActionTrace.openedVia = 'fallback-context-menu';
          this.lastActionTrace.rootMenu = this.describeElement(menu);
          this.onLog('已通过右键菜单兜底打开操作菜单', 'info');
          return menu;
        }
      }

      if (!menu) {
        const stray = findAnyFreshMenu();
        this.lastActionTrace.strayMenu = this.describeElement(stray);
        const strayDesc = stray ? ` [当前可见弹窗: ${(stray.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60)}]` : '';
        throw new Error(`已点击「${btnLabel}」按钮，但未检测到包含「下载」的操作菜单${strayDesc}`);
      }

      this.lastActionTrace.openedVia = 'moreBtn';
      this.lastActionTrace.rootMenu = this.describeElement(menu);
      this.onLog(`已通过「${btnLabel}」打开操作菜单`, 'info');
      return menu;
    }

    findDownloadMenuItem(rootMenu) {
      const items = rootMenu.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"], button, li');
      for (const el of items) {
        if (!U.isElementVisible(el)) continue;
        // Skip wrapper elements that contain nested menu items
        if (el.querySelector('[role="menuitem"], button')) continue;
        const clean = U.getCleanMenuText(el);
        const raw = (el.textContent || '').trim();
        if (/^(下载|download)$/i.test(clean)) return el;
        if (/^(下载|download)\b/i.test(clean) && !/1080p|720p|270p|4k/i.test(clean)) return el;
        if (/下载/.test(raw) && raw.length <= 40 && !/1080p|720p|270p|4k/i.test(raw)) return el;
      }
      return null;
    }

    findQualityMenuItem(quality, excludeMenu, preExistingMenus = null) {
      const qLower = (quality || '1080p').toLowerCase();
      const targetRegex =
        qLower === '4k' ? /(?:^|[^\d])4k(?![\da-z])/i :
        qLower === '1080p' ? /(?:^|[^\d])1080p(?![\da-z])/i :
        qLower === '720p' ? /(?:^|[^\d])720p(?![\da-z])/i :
        /(?:^|[^\d])270p(?![\da-z])|\bgif\b/i;

      const allMenus = this.getVisibleMenus();
      // Search freshly opened submenu overlays first
      const orderedMenus = [
        ...allMenus.filter((m) => m !== excludeMenu && (!preExistingMenus || !preExistingMenus.has(m))),
        ...allMenus.filter((m) => m !== excludeMenu && preExistingMenus && preExistingMenus.has(m)),
        ...allMenus.filter((m) => m === excludeMenu)
      ];

      const searchInRoot = (root, selector = '[role="menuitem"], [role="option"], button, a, li') => {
        const items = root.querySelectorAll(selector);
        for (const el of items) {
          if (U.isInsideExtensionUI(el)) continue;
          if (!U.isElementVisible(el)) continue;
          if (excludeMenu && root === document && excludeMenu.contains(el)) continue;
          // Ignore outer wrappers containing multiple resolution rows
          const raw = (el.textContent || '').trim();
          const resMatches = (raw.match(/270p|720p|1080p|4k/gi) || []);
          if (new Set(resMatches.map((s) => s.toLowerCase())).size > 1) continue;

          const text = U.getCleanMenuText(el) || raw;
          if (!targetRegex.test(text)) continue;
          if (/升级|upgrade/i.test(text) && qLower !== '4k') continue;
          return { el, menu: root, text, disabled: U.isElementDisabled(el) };
        }
        return null;
      };

      for (const menu of orderedMenus) {
        const hit = searchInRoot(menu);
        if (hit) return hit;
      }

      // Broad fallback inside Angular CDK overlay container in case submenu has custom markup
      const cdkContainer = document.querySelector('.cdk-overlay-container');
      if (cdkContainer) {
        const hit = searchInRoot(cdkContainer);
        if (hit) return hit;
      }

      // Portal-agnostic fallback for any visible ARIA menuitem/option outside the root menu
      const globalHit = searchInRoot(document, '[role="menuitem"], [role="option"]');
      if (globalHit) return globalHit;

      return null;
    }

    hasAnyVideoQualityOption(excludeMenu) {
      return Boolean(
        this.findQualityMenuItem('4k', excludeMenu) ||
        this.findQualityMenuItem('1080p', excludeMenu) ||
        this.findQualityMenuItem('720p', excludeMenu) ||
        this.findQualityMenuItem('270p', excludeMenu)
      );
    }

    async openDownloadSubmenuAndFindQuality(rootMenu, quality, signal) {
      const downloadItem = await U.waitFor(() => this.findDownloadMenuItem(rootMenu), {
        timeout: 1000,
        interval: 80,
        signal
      });
      if (!downloadItem) {
        const preview = (rootMenu.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        throw new Error(`操作菜单中未找到「下载」选项 [菜单文本: ${preview}]`);
      }

      const preExistingMenus = new Set(this.getVisibleMenus());
      const checkQuality = () => this.findQualityMenuItem(quality, rootMenu, preExistingMenus);

      // Attempt 1: Hover + pointermove + focus (triggers both Angular Material & Radix submenus)
      try { downloadItem.focus({ preventScroll: true }); } catch (_) {}
      U.dispatchHover(downloadItem, 0.5, 0.5);
      await U.sleep(100, signal);
      U.dispatchPointerMove(downloadItem, 8, 0);
      await U.sleep(100, signal);
      U.dispatchPointerMove(downloadItem, 14, 1);

      let found = await U.waitFor(checkQuality, { timeout: 900, interval: 80, signal });

      // Attempt 2: Keyboard ArrowRight (with real keyCode=39 for Angular CDK & Radix)
      if (!found) {
        try { downloadItem.focus({ preventScroll: true }); } catch (_) {}
        await U.sleep(80, signal);
        U.dispatchKey(downloadItem, 'ArrowRight', 'ArrowRight');
        found = await U.waitFor(checkQuality, { timeout: 850, interval: 80, signal });
      }

      // Attempt 3: Native .click() (Angular Material nested matMenuTriggerFor opens on click!)
      if (!found) {
        downloadItem.click();
        found = await U.waitFor(checkQuality, { timeout: 900, interval: 80, signal });
      }

      // Attempt 4: Full Radix pointerdown+click sequence
      if (!found) {
        U.dispatchRadixClick(downloadItem);
        found = await U.waitFor(checkQuality, { timeout: 900, interval: 80, signal });
      }

      if (!found) {
        const menus = this.getVisibleMenus();
        const subMenu = menus.find((m) => m !== rootMenu);
        if (subMenu && !this.hasAnyVideoQualityOption(rootMenu)) {
          return { notVideoCard: true, subMenuText: (subMenu.textContent || '').trim().slice(0, 80) };
        }
        throw new Error(`未能在「下载」子菜单中找到「${quality}」选项`);
      }

      if (found.disabled) {
        throw new Error(`「${quality}」选项当前不可用（被禁用或需升级套餐）`);
      }

      this.lastActionTrace.downloadItem = this.describeElement(downloadItem);
      this.lastActionTrace.qualityItem = this.describeElement(found.el);
      return found;
    }

    detectPageToast() {
      let upscalingText = '';
      let errorText = '';

      const inspectElement = (el, requireTopRight = false) => {
        if (U.isInsideExtensionUI(el)) return;
        if (el.closest('[role="menu"], [data-radix-menu-content]')) return;
        const rawText = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!rawText || rawText.length < 6 || rawText.length > 320) return;

        const isUpscale = !upscalingText && UPSCALE_TOAST_PATTERNS.some((re) => re.test(rawText));
        const isErr = !errorText && ERROR_TOAST_PATTERNS.some((re) => re.test(rawText));
        if (!isUpscale && !isErr) return;

        // Only measure layout after text already matched (zero reflow on non-matching nodes)
        if (!U.isElementVisible(el)) return;
        if (requireTopRight) {
          const r = el.getBoundingClientRect();
          if (r.width < 120 || r.width > 680 || r.height < 28 || r.height > 300) return;
          const isNearTop = r.top >= -10 && r.top <= window.innerHeight * 0.48;
          const isNearBottom = r.bottom >= window.innerHeight * 0.65 && r.bottom <= window.innerHeight + 16;
          if (!isNearTop && !isNearBottom) return;
        }

        if (isUpscale) upscalingText = rawText;
        if (isErr) errorText = rawText;
      };

      // Fast pass: semantic toast/alert/live regions & Angular Material snackbars
      const semantic = document.querySelectorAll(
        '[role="status"], [role="alert"], [aria-live], [data-sonner-toast], [data-radix-toast-viewport] li, [data-toast], mat-snack-bar-container, simple-snack-bar, [class*="toast"], [class*="snackbar"]'
      );
      for (const el of semantic) {
        inspectElement(el, false);
        if (upscalingText && errorText) break;
      }

      // Secondary pass: non-semantic floating top-right toast containers
      if (!upscalingText || !errorText) {
        const nodes = document.querySelectorAll('div, section, aside, li, p, span');
        for (const el of nodes) {
          inspectElement(el, true);
          if (upscalingText && errorText) break;
        }
      }

      return {
        upscaling: Boolean(upscalingText),
        upscalingText,
        error: Boolean(errorText),
        errorText
      };
    }

    isMenuClosing(el) {
      if (!el || !el.isConnected) return true;
      const menu = el.closest('[role="menu"], .mat-mdc-menu-panel, .mat-menu-panel, [data-radix-menu-content]') || el;
      const state = menu.getAttribute('data-state') || el.getAttribute('data-state') || '';
      if (state === 'closed') return true;
      if (menu.classList.contains('ng-animating') || menu.classList.contains('ng-leave')) return true;
      const style = window.getComputedStyle(menu);
      if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') return true;
      if (parseFloat(style.opacity) < 0.85) return true;
      return false;
    }

    async queryFallbackDownloadStatus(requestId, sinceTs, { batchId = '', videoId = '', index = 0, downloadId = null } = {}) {
      try {
        const res = await chrome.runtime.sendMessage({
          type: 'CHECK_DOWNLOAD_STATUS',
          requestId,
          batchId: batchId || this.batchId,
          videoId,
          index,
          downloadId,
          since: sinceTs
        });
        return res?.download || null;
      } catch (_) {
        return null;
      }
    }

    async waitForUpscaleAndDownload({ requestId, videoId, index, quality, clickTime, dlState, onTick, signal }) {
      const maxWaitMs = Math.max(60_000, (this.settings.maxWaitMinutes || 6) * 60 * 1000);
      const noSignalFastFailMs = (quality === '1080p' || quality === '4k') ? 35_000 : 22_000;
      const postToastGoneGraceMs = 90_000;

      let toastSeen = false;
      let toastFirstSeenAt = 0;
      let toastGoneAt = 0;
      let lastFallbackPollAt = 0;

      while (true) {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }

        const now = Date.now();
        const elapsed = now - clickTime;
        const toast = this.detectPageToast();

        if (toast.upscaling) {
          if (!toastSeen) {
            toastSeen = true;
            toastFirstSeenAt = now;
            this.onLog('检测到右上角「高清重塑」提示框，正在等待云端处理...', 'info');
          }
          toastGoneAt = 0;
        } else if (toastSeen && !toastGoneAt) {
          toastGoneAt = now;
          this.onLog('右上角重塑提示框已消失，等待浏览器保存文件...', 'info');
        }

        // Report live stage to UI
        const qualityLabel = quality === '4k' ? '4K' : quality;
        const stage = dlState.completed
          ? '已完成'
          : dlState.started
          ? '下载保存中'
          : toast.upscaling
          ? `${qualityLabel} 高清重塑中`
          : toastSeen
          ? '等待下载落盘'
          : '等待响应';
        onTick?.({ stage, elapsed });

        // 1. Success: browser download completed!
        if (dlState.completed) {
          // Wait briefly if upscale toast is still fading out
          if (toast.upscaling) {
            await U.waitFor(() => !this.detectPageToast().upscaling, {
              timeout: 4500,
              interval: 250,
              signal
            });
          }
          return {
            status: 'done',
            filename: dlState.filename,
            fileSize: dlState.fileSize,
            downloadId: dlState.downloadId,
            elapsedMs: Date.now() - clickTime
          };
        }

        // 2. Failure: Chrome download interrupted
        if (dlState.interrupted) {
          return {
            status: 'failed',
            reason: `浏览器下载中断 (${dlState.interruptError})`
          };
        }

        // 3. Failure: explicit error toast shown by Google Flow
        if (toast.error && !dlState.started) {
          return {
            status: 'failed',
            reason: `页面提示错误：${toast.errorText.slice(0, 60)}`
          };
        }

        // Periodic fallback poll if download started or toast finished (recovers immediately if SW push was missed)
        const shouldPollFallback =
          (dlState.started && now - lastFallbackPollAt >= 5000) ||
          (toastSeen && !toast.upscaling && toastGoneAt && now - toastGoneAt >= 8000 && now - lastFallbackPollAt >= 6000) ||
          (!this.port && elapsed >= 4000 && now - lastFallbackPollAt >= 5000);

        if (shouldPollFallback) {
          lastFallbackPollAt = now;
          const fallbackDl = await this.queryFallbackDownloadStatus(requestId, clickTime - 500, {
            batchId: this.batchId,
            videoId,
            index,
            downloadId: dlState.downloadId
          });
          if (fallbackDl) {
            if (fallbackDl.state === 'complete') {
              return {
                status: 'done',
                filename: fallbackDl.filename || dlState.filename || '',
                fileSize: fallbackDl.fileSize || 0,
                downloadId: fallbackDl.id,
                elapsedMs: Date.now() - clickTime
              };
            }
            if (fallbackDl.state === 'interrupted') {
              return {
                status: 'failed',
                reason: `浏览器下载中断 (${fallbackDl.error || 'INTERRUPTED'})`
              };
            }
            if (fallbackDl.state === 'in_progress') {
              dlState.started = true;
              dlState.downloadId = fallbackDl.id;
            }
          }
        }

        // 4. Fast fail if neither upscale toast nor download started after clicking
        if (!toastSeen && !dlState.started && elapsed > noSignalFastFailMs) {
          const fallbackDl = await this.queryFallbackDownloadStatus(requestId, clickTime - 500, {
            batchId: this.batchId,
            videoId,
            index,
            downloadId: dlState.downloadId
          });
          if (fallbackDl) {
            if (fallbackDl.state === 'complete') {
              return {
                status: 'done',
                filename: fallbackDl.filename || '',
                fileSize: fallbackDl.fileSize || 0,
                downloadId: fallbackDl.id,
                elapsedMs: Date.now() - clickTime
              };
            }
            if (fallbackDl.state === 'in_progress') {
              dlState.started = true;
              dlState.downloadId = fallbackDl.id;
              continue;
            }
          }
          const dupNote = dlState.duplicateCount > 0 ? '（期间拦截到重复下载流，疑似页面未触发新视频）' : '';
          return {
            status: 'failed',
            reason: `点击 ${quality} 后 ${Math.round(noSignalFastFailMs / 1000)} 秒内未检测到重塑提示或下载启动${dupNote}`
          };
        }

        // 5. Upscale toast appeared and disappeared, check if download finished or silently aborted
        if (
          toastSeen &&
          !toast.upscaling &&
          toastGoneAt &&
          !dlState.started &&
          now - toastGoneAt > postToastGoneGraceMs &&
          now - toastFirstSeenAt > 6000
        ) {
          const fallbackDl = await this.queryFallbackDownloadStatus(requestId, clickTime - 500, {
            batchId: this.batchId,
            videoId,
            index,
            downloadId: dlState.downloadId
          });
          if (fallbackDl && fallbackDl.state === 'complete') {
            return {
              status: 'done',
              filename: fallbackDl.filename || '',
              fileSize: fallbackDl.fileSize || 0,
              downloadId: fallbackDl.id,
              elapsedMs: Date.now() - clickTime
            };
          }
          if (fallbackDl && fallbackDl.state === 'in_progress') {
            dlState.started = true;
            dlState.downloadId = fallbackDl.id;
            continue;
          }
          return {
            status: 'failed',
            reason: `重塑提示消失后超过 ${Math.round(postToastGoneGraceMs / 1000)} 秒未收到文件下载（如手动关闭了提示框，请勿关闭提示框）`
          };
        }

        // 6. Global timeout
        if (elapsed > maxWaitMs) {
          const fallbackDl = await this.queryFallbackDownloadStatus(requestId, clickTime - 500, {
            batchId: this.batchId,
            videoId,
            index,
            downloadId: dlState.downloadId
          });
          if (fallbackDl && fallbackDl.state === 'complete') {
            return {
              status: 'done',
              filename: fallbackDl.filename || '',
              fileSize: fallbackDl.fileSize || 0,
              downloadId: fallbackDl.id,
              elapsedMs: Date.now() - clickTime
            };
          }
          return {
            status: 'failed',
            reason: `等待超时（超过 ${this.settings.maxWaitMinutes} 分钟）`
          };
        }

        await U.sleep(500, signal);
      }
    }

    async waitIfExistingUpscaleRunning(signal) {
      const toast = this.detectPageToast();
      if (!toast.upscaling) return;
      this.onLog('检测到已有高清重塑任务正在运行，等待其完成后再继续...', 'warn');
      const start = Date.now();
      const maxWait = (this.settings.maxWaitMinutes || 6) * 60 * 1000;
      while (Date.now() - start < maxWait) {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        if (!this.detectPageToast().upscaling) {
          await U.sleep(2000, signal);
          return;
        }
        await U.sleep(1000, signal);
      }
    }

    // Execute download for a single video item
    async downloadItem(item, { index, total, onItemUpdate, signal }) {
      const quality = this.settings.quality || '1080p';
      const projectId = U.getProjectId();
      const projectName = U.getProjectName();
      const otherIds = new Set(Array.from(this.queueItemIds).filter((id) => id !== item.id));

      // Ensure no previous upscale toast is still running
      await this.waitIfExistingUpscaleRunning(signal);

      this.lastActionTrace = {
        ts: U.nowTimeStr(),
        itemId: item.id,
        itemLabel: item.label,
        quality
      };
      this.actionHistory.push(this.lastActionTrace);
      if (this.actionHistory.length > 6) this.actionHistory.shift();

      // Clear hover state from previous card before locating the next one
      if (this.lastCardEl && this.lastCardEl.isConnected) {
        U.dispatchLeave(this.lastCardEl);
      }

      // 1. Locate DOM card (strict identity match first, excluding already-downloaded cards in this batch)
      onItemUpdate({ status: 'running', detail: '定位卡片...' });
      let cardEl = await Scanner.locateCardById(item, {
        videoOnly: false,
        signal,
        excludeElements: this.usedCardElements,
        otherIds
      });
      if (!cardEl) {
        return { status: 'failed', reason: '未在页面中找到该视频卡片（请先重新扫描）' };
      }

      cardEl.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
      await U.sleep(280, signal);

      // Re-verify card identity after scrolling (guards against virtual scroll DOM recycling/detachment)
      if (!Scanner.verifyCardElement(cardEl, item, otherIds)) {
        this.onLog(`#${index} 滚动后检测到卡片节点变化，重新定位...`, 'warn');
        cardEl = await Scanner.locateCardById(item, {
          videoOnly: false,
          signal,
          excludeElements: this.usedCardElements,
          otherIds
        });
        if (!cardEl || !Scanner.verifyCardElement(cardEl, item, otherIds)) {
          return { status: 'failed', reason: '滚动后无法确认目标视频卡片身份，已中止以防重复下载' };
        }
        cardEl.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
        await U.sleep(240, signal);
      }

      this.lastCardEl = cardEl;
      this.onHighlightCard(cardEl);

      // 2. Open "..." menu
      onItemUpdate({ status: 'running', detail: '打开菜单...' });
      const rootMenu = await this.openCardMoreMenu(cardEl, signal);

      // 3. Hover/open "下载" submenu & locate quality item
      onItemUpdate({ status: 'running', detail: `选择 ${quality}...` });
      const qualityRes = await this.openDownloadSubmenuAndFindQuality(rootMenu, quality, signal);
      if (qualityRes.notVideoCard) {
        await this.closeAllMenus(signal);
        return { status: 'skipped', reason: '非视频卡片（无 1080p 选项）' };
      }

      // 4. Register download event listener AND arm background tracker with ACK BEFORE clicking
      const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const dlState = {
        started: false,
        completed: false,
        interrupted: false,
        interruptError: '',
        downloadId: null,
        filename: '',
        fileSize: 0,
        duplicateCount: 0
      };

      const onBgEvent = (msg) => {
        if (msg.type === 'DOWNLOAD_CREATED') {
          dlState.started = true;
          if (msg.downloadId != null) dlState.downloadId = msg.downloadId;
          if (msg.filename) dlState.filename = msg.filename;
          this.onLog(`已捕获浏览器下载任务${msg.filename ? ': ' + msg.filename.split(/[\\/]/).pop() : ''}`, 'info');
        } else if (msg.type === 'DOWNLOAD_FILENAME') {
          if (msg.filename) dlState.filename = msg.filename;
        } else if (msg.type === 'DOWNLOAD_COMPLETE') {
          dlState.started = true;
          dlState.completed = true;
          if (msg.downloadId != null) dlState.downloadId = msg.downloadId;
          if (msg.filename) dlState.filename = msg.filename;
          dlState.fileSize = msg.fileSize || 0;
        } else if (msg.type === 'DOWNLOAD_INTERRUPTED') {
          dlState.interrupted = true;
          dlState.interruptError = msg.error || 'INTERRUPTED';
        } else if (msg.type === 'DOWNLOAD_DUPLICATE_DETECTED') {
          dlState.duplicateCount++;
          if (dlState.downloadId != null && msg.downloadId === dlState.downloadId) {
            dlState.started = false;
            dlState.downloadId = null;
            dlState.filename = '';
          }
          const dupFrom = msg.duplicateOfIndex ? `#${msg.duplicateOfIndex}` : '前面已下载视频';
          this.onLog(`#${index} 拦截到重复/滞后的下载流（与 ${dupFrom} 相同），已自动取消并继续等待当前视频...`, 'warn');
        }
      };

      this.pendingDownloadResolvers.set(requestId, onBgEvent);

      try {
        await this.armExpectation({
          requestId,
          batchId: this.batchId,
          videoId: item.id,
          shortId: item.shortId,
          index,
          total,
          quality,
          projectName,
          projectId,
          organizeFolder: this.settings.organizeFolder !== false,
          folderRoot: this.settings.folderRoot || 'GoogleFlow'
        }, signal);

        // 5. Click target resolution ONCE; wait patiently for menu close / toast / download before ever considering fallback .click()
        const clickTime = Date.now();
        const qDesc = `${qualityRes.el.tagName}[role=${qualityRes.el.getAttribute('role') || ''}] "${(qualityRes.text || '').slice(0, 30)}"`;
        this.onLog(`#${index} 点击「${quality}」(${qDesc})`, 'info');
        U.dispatchRadixClick(qualityRes.el);

        const clickAcked = await U.waitFor(() => {
          if (dlState.started || dlState.completed || dlState.interrupted) return true;
          if (this.detectPageToast().upscaling) return true;
          if (!qualityRes.el.isConnected || !U.isElementVisible(qualityRes.el)) return true;
          if (this.isMenuClosing(qualityRes.el)) return true;
          return false;
        }, { timeout: 850, interval: 75, signal });

        // Only fire native .click() fallback if menu is STILL solidly open and NO download/toast started
        if (
          !clickAcked &&
          !dlState.started &&
          !dlState.completed &&
          !this.detectPageToast().upscaling &&
          qualityRes.el.isConnected &&
          U.isElementVisible(qualityRes.el) &&
          !this.isMenuClosing(qualityRes.el)
        ) {
          this.lastActionTrace.qualityFallbackNativeClick = true;
          this.onLog(`#${index} 菜单未响应，补发原生 .click()`, 'warn');
          try { qualityRes.el.click(); } catch (_) {}
          await U.waitFor(() => (
            dlState.started ||
            dlState.completed ||
            this.detectPageToast().upscaling ||
            !qualityRes.el.isConnected ||
            !U.isElementVisible(qualityRes.el)
          ), { timeout: 500, interval: 75, signal });
        }

        const remainingMenus = this.getVisibleMenus().length;
        this.lastActionTrace.menusRemainingAfterClick = remainingMenus;
        if (remainingMenus > 0) {
          this.onLog(`#${index} 点击后仍有 ${remainingMenus} 个菜单未关闭，执行清理`, 'warn');
          await this.closeAllMenus(signal);
        }

        // 6. Wait for upscale toast + Chrome download completion
        const result = await this.waitForUpscaleAndDownload({
          requestId,
          videoId: item.id,
          index,
          quality,
          clickTime,
          dlState,
          signal,
          onTick: ({ stage, elapsed }) => {
            onItemUpdate({
              status: 'running',
              detail: `${stage} ${U.formatDuration(elapsed)}`
            });
          }
        });

        if (result.status === 'done') {
          await this.markDownloaded(item.id, projectId);
        }

        return { ...result, cardEl, requestId, clickTime };
      } finally {
        this.pendingDownloadResolvers.delete(requestId);
        this.postToBackground({ type: 'CLEAR_EXPECTATION', requestId });
      }
    }

    async runQueue(items, { onItemUpdate, onQueueDone }) {
      if (this.running) return;
      this.running = true;
      this.paused = false;
      this.abortController = new AbortController();
      const { signal } = this.abortController;

      const total = items.length;
      let doneCount = 0;
      let skippedCount = 0;
      let failedCount = 0;

      this.batchId = `batch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      this.usedCardElements = new Set();
      this.queueItemIds = new Set(items.map((it) => it.id));
      this.lastCardEl = null;

      await this.notifyBatchLifecycle('BATCH_START', this.batchId);

      this.queueStats = { doneCount: 0, skippedCount: 0, failedCount: 0, total };

      this.onStateChange({ running: true, paused: false, ...this.queueStats });
      this.onLog(`开始批量任务：共 ${total} 个视频，画质 ${this.settings.quality}`, 'info');

      try {
        for (let i = 0; i < items.length; i++) {
          if (signal.aborted) break;

          // Handle pause between items
          while (this.paused && !signal.aborted) {
            this.onStateChange({ running: true, paused: true, ...this.queueStats });
            await U.sleep(300, signal);
          }
          if (signal.aborted) break;

          const item = items[i];
          const displayIndex = i + 1;
          this.currentItemId = item.id;
          this.updateBadge(`${displayIndex}/${total}`, '#4f46e5');

          // Skip previously downloaded items if configured
          if (this.settings.skipDownloaded && this.downloadedIds.has(item.id)) {
            skippedCount++;
            this.queueStats = { doneCount, skippedCount, failedCount, total };
            onItemUpdate(item.id, { status: 'skipped', detail: '已下载（跳过）' });
            this.onLog(`#${displayIndex} 已在历史记录中，自动跳过`, 'info');
            this.onStateChange({ running: true, paused: this.paused, ...this.queueStats });
            continue;
          }

          const maxAttempts = 1 + Math.max(0, Number(this.settings.maxRetries) || 0);
          let finalResult = null;

          for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            if (signal.aborted) break;
            if (attempt > 1) {
              this.onLog(`#${displayIndex} 第 ${attempt}/${maxAttempts} 次重试（等待 5 秒）...`, 'warn');
              onItemUpdate(item.id, { status: 'running', detail: `重试准备 (${attempt}/${maxAttempts})...` });
              await U.sleep(5000, signal);

              // Before firing a second request, verify the previous attempt didn't just finish late!
              if (finalResult?.requestId && finalResult?.clickTime) {
                const lateDl = await this.queryFallbackDownloadStatus(finalResult.requestId, finalResult.clickTime - 500, {
                  batchId: this.batchId,
                  videoId: item.id,
                  index: displayIndex
                });
                if (lateDl && lateDl.state === 'complete') {
                  await this.markDownloaded(item.id, U.getProjectId());
                  finalResult = {
                    status: 'done',
                    filename: lateDl.filename || '',
                    fileSize: lateDl.fileSize || 0,
                    elapsedMs: Date.now() - finalResult.clickTime,
                    cardEl: finalResult.cardEl
                  };
                  this.onLog(`#${displayIndex} 重试前检测到上一次下载已延迟完成，跳过重复触发`, 'success');
                  break;
                }
              }
            }

            try {
              finalResult = await this.downloadItem(item, {
                index: displayIndex,
                total,
                signal,
                onItemUpdate: (patch) => onItemUpdate(item.id, patch)
              });
            } catch (err) {
              if (err?.name === 'AbortError') throw err;
              finalResult = { status: 'failed', reason: err?.message || String(err) };
              await this.closeAllMenus(signal).catch(() => {});
            }

            if (finalResult.status === 'done' || finalResult.status === 'skipped') {
              break;
            }
            this.onLog(`#${displayIndex} 失败: ${finalResult.reason}`, 'error');
          }

          if (signal.aborted) break;

          if (finalResult?.status === 'done') {
            if (finalResult.cardEl) {
              this.usedCardElements.add(finalResult.cardEl);
            }
            doneCount++;
            const sizeStr = U.formatBytes(finalResult.fileSize);
            const durStr = U.formatDuration(finalResult.elapsedMs || 0);
            const leafName = finalResult.filename ? finalResult.filename.split(/[\\/]/).pop() : '';
            onItemUpdate(item.id, {
              status: 'done',
              detail: `已完成 (${durStr}${sizeStr ? ', ' + sizeStr : ''})`
            });
            this.onLog(`#${displayIndex} 下载完成${leafName ? ' → ' + leafName : ''} (用时 ${durStr})`, 'success');
          } else if (finalResult?.status === 'skipped') {
            skippedCount++;
            onItemUpdate(item.id, { status: 'skipped', detail: finalResult.reason || '已跳过' });
            this.onLog(`#${displayIndex} 已跳过: ${finalResult.reason || ''}`, 'warn');
          } else {
            failedCount++;
            onItemUpdate(item.id, { status: 'failed', detail: finalResult?.reason || '下载失败' });
          }

          this.queueStats = { doneCount, skippedCount, failedCount, total };
          this.onHighlightCard(null);
          this.onStateChange({ running: true, paused: this.paused, ...this.queueStats });

          // Cooldown before starting next video
          if (i < items.length - 1 && !signal.aborted && finalResult?.status === 'done') {
            const cool = Math.max(1, Number(this.settings.cooldownSeconds) || 3);
            this.onLog(`冷却 ${cool} 秒后继续下一条...`, 'info');
            await U.sleep(cool * 1000, signal);
          }
        }
      } catch (err) {
        if (err?.name === 'AbortError') {
          this.onLog('批量下载已手动停止', 'warn');
        } else {
          this.onLog(`批量执行异常: ${err?.message || err}`, 'error');
        }
      } finally {
        const finishedBatchId = this.batchId;
        this.running = false;
        this.paused = false;
        this.currentItemId = null;
        this.abortController = null;
        this.batchId = '';
        this.lastCardEl = null;
        this.usedCardElements.clear();
        this.queueItemIds.clear();
        if (finishedBatchId) {
          this.notifyBatchLifecycle('BATCH_END', finishedBatchId).catch(() => {});
        }
        this.onHighlightCard(null);
        this.updateBadge('');
        this.onStateChange({ running: false, paused: false, doneCount, skippedCount, failedCount, total });
        onQueueDone?.({ doneCount, skippedCount, failedCount, total });
      }
    }

    pause() {
      if (!this.running) return;
      this.paused = true;
      this.onLog('已请求暂停：当前视频完成后将暂停队列', 'warn');
      this.onStateChange({ running: true, paused: true, ...this.queueStats });
    }

    resume() {
      if (!this.running || !this.paused) return;
      this.paused = false;
      this.onLog('继续执行批量下载队列', 'info');
      this.onStateChange({ running: true, paused: false, ...this.queueStats });
    }

    stop() {
      if (!this.running) return;
      this.paused = false;
      this.abortController?.abort();
      this.postToBackground({ type: 'CLEAR_EXPECTATION' });
    }
  }

  window.GFHAutomator = {
    FlowAutomator
  };
})();
