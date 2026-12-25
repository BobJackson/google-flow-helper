// Shared utilities for Google Flow 1080p Batch Downloader

(() => {
  const ROOT_HOST_ID = 'gfh-shadow-host';

  function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      function onAbort() {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      }
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  async function waitFor(predicate, { timeout = 3000, interval = 100, signal } = {}) {
    const start = Date.now();
    while (Date.now() - start <= timeout) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const result = predicate();
      if (result) return result;
      await sleep(interval, signal);
    }
    return null;
  }

  function isInsideExtensionUI(el) {
    if (!el) return false;
    if (el.id === ROOT_HOST_ID) return true;
    if (el.closest && el.closest(`#${ROOT_HOST_ID}, [data-gfh-ui="true"]`)) return true;
    const root = el.getRootNode && el.getRootNode();
    if (root && root.host && root.host.id === ROOT_HOST_ID) return true;
    return false;
  }

  function isElementVisible(el, { allowZeroOpacity = false } = {}) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    if (!allowZeroOpacity && parseFloat(style.opacity) <= 0.01) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isElementDisabled(el) {
    if (!el) return true;
    if (el.disabled) return true;
    const ariaDisabled = el.getAttribute('aria-disabled');
    if (ariaDisabled === 'true') return true;
    const dataDisabled = el.getAttribute('data-disabled');
    if (dataDisabled !== null && dataDisabled !== 'false') return true;
    return false;
  }

  function getElementPoint(el, ratioX = 0.5, ratioY = 0.5) {
    const rect = el.getBoundingClientRect();
    const x = Math.max(1, Math.min(window.innerWidth - 1, rect.left + rect.width * ratioX));
    const y = Math.max(1, Math.min(window.innerHeight - 1, rect.top + rect.height * ratioY));
    return { x, y, rect };
  }

  function makePointerInit(x, y, extra = {}) {
    return {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
      width: 1,
      height: 1,
      pressure: 0,
      clientX: x,
      clientY: y,
      screenX: x,
      screenY: y,
      ...extra
    };
  }

  function makeMouseInit(x, y, extra = {}) {
    return {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: x,
      clientY: y,
      screenX: x,
      screenY: y,
      ...extra
    };
  }

  function dispatchHover(el, ratioX = 0.5, ratioY = 0.5) {
    if (!el || !el.isConnected) return;
    const { x, y } = getElementPoint(el, ratioX, ratioY);
    try {
      el.dispatchEvent(new PointerEvent('pointerover', makePointerInit(x, y)));
      el.dispatchEvent(new PointerEvent('pointerenter', makePointerInit(x, y, { bubbles: false, cancelable: false })));
      el.dispatchEvent(new MouseEvent('mouseover', makeMouseInit(x, y)));
      el.dispatchEvent(new MouseEvent('mouseenter', makeMouseInit(x, y, { bubbles: false, cancelable: false })));
      el.dispatchEvent(new PointerEvent('pointermove', makePointerInit(x, y)));
      el.dispatchEvent(new MouseEvent('mousemove', makeMouseInit(x, y)));
    } catch (err) {
      console.warn('[GFH] dispatchHover warning:', err);
    }
  }

  function dispatchPointerMove(el, offsetX = 0, offsetY = 0) {
    if (!el || !el.isConnected) return;
    const { x, y } = getElementPoint(el, 0.5, 0.5);
    const tx = Math.max(1, Math.min(window.innerWidth - 1, x + offsetX));
    const ty = Math.max(1, Math.min(window.innerHeight - 1, y + offsetY));
    try {
      el.dispatchEvent(new PointerEvent('pointermove', makePointerInit(tx, ty)));
      el.dispatchEvent(new MouseEvent('mousemove', makeMouseInit(tx, ty)));
    } catch (_) {}
  }

  function dispatchLeave(el) {
    if (!el || !el.isConnected) return;
    const { x, y } = getElementPoint(el, 0.5, 0.5);
    try {
      el.dispatchEvent(new PointerEvent('pointerout', makePointerInit(x, y)));
      el.dispatchEvent(new PointerEvent('pointerleave', makePointerInit(x, y, { bubbles: false, cancelable: false })));
      el.dispatchEvent(new MouseEvent('mouseout', makeMouseInit(x, y)));
      el.dispatchEvent(new MouseEvent('mouseleave', makeMouseInit(x, y, { bubbles: false, cancelable: false })));
    } catch (_) {}
  }

  // Radix UI DropdownMenuTrigger opens on pointerdown (button=0, pointerType='mouse'),
  // while standard React/MUI buttons respond to click. Sending the complete sequence handles both.
  function dispatchRadixClick(el) {
    if (!el || !el.isConnected) return;
    const { x, y } = getElementPoint(el, 0.5, 0.5);
    try {
      el.dispatchEvent(new PointerEvent('pointerover', makePointerInit(x, y)));
      el.dispatchEvent(new PointerEvent('pointerenter', makePointerInit(x, y, { bubbles: false, cancelable: false })));
      el.dispatchEvent(new MouseEvent('mouseover', makeMouseInit(x, y)));
      el.dispatchEvent(new PointerEvent('pointermove', makePointerInit(x, y)));
      el.dispatchEvent(new MouseEvent('mousemove', makeMouseInit(x, y)));

      el.dispatchEvent(new PointerEvent('pointerdown', makePointerInit(x, y, { button: 0, buttons: 1, pressure: 0.5 })));
      el.dispatchEvent(new MouseEvent('mousedown', makeMouseInit(x, y, { button: 0, buttons: 1 })));
      if (typeof el.focus === 'function') {
        try {
          el.focus({ preventScroll: true });
        } catch (_) {}
      }
      el.dispatchEvent(new PointerEvent('pointerup', makePointerInit(x, y, { button: 0, buttons: 0, pressure: 0 })));
      el.dispatchEvent(new MouseEvent('mouseup', makeMouseInit(x, y, { button: 0, buttons: 0 })));
      el.dispatchEvent(new MouseEvent('click', makeMouseInit(x, y, { button: 0, buttons: 0, detail: 1 })));
    } catch (err) {
      console.warn('[GFH] dispatchRadixClick fallback:', err);
      try {
        el.click();
      } catch (_) {}
    }
  }

  const KEY_CODES = {
    Escape: 27,
    Enter: 13,
    ' ': 32,
    Space: 32,
    ArrowRight: 39,
    ArrowLeft: 37,
    ArrowDown: 40,
    ArrowUp: 38,
    Tab: 9
  };

  function dispatchKey(target, key, code) {
    const el = target || document.activeElement || document.body;
    const keyCode = KEY_CODES[key] || KEY_CODES[code] || 0;
    const init = {
      key,
      code: code || key,
      keyCode,
      which: keyCode,
      bubbles: true,
      cancelable: true,
      composed: true
    };
    try {
      el.dispatchEvent(new KeyboardEvent('keydown', init));
      el.dispatchEvent(new KeyboardEvent('keyup', init));
    } catch (_) {}
  }

  function djb2Hash(str) {
    let hash = 5381;
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) + hash + str.charCodeAt(i)) >>> 0;
    }
    return hash.toString(36);
  }

  function isVolatileMediaUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return true;
    const trimmed = rawUrl.trim().toLowerCase();
    return trimmed.startsWith('blob:') || trimmed.startsWith('data:');
  }

  function normalizeMediaUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    if (rawUrl.startsWith('data:')) {
      return 'data:' + djb2Hash(rawUrl.slice(0, 512));
    }
    if (rawUrl.startsWith('blob:')) {
      return rawUrl;
    }
    try {
      const u = new URL(rawUrl, location.href);
      // Strip volatile signed-URL query parameters while keeping stable asset path/IDs
      const volatileKeys = new Set([
        'expires', 'signature', 'googleaccessid', 'token', 'authuser', 'alt',
        'key-pair-id', 'policy',
        'x-goog-signature', 'x-goog-date', 'x-goog-expires', 'x-goog-credential',
        'x-goog-algorithm', 'x-goog-signedheaders', 'x-goog-security-token',
        'x-amz-signature', 'x-amz-date', 'x-amz-expires', 'x-amz-credential',
        'x-amz-algorithm', 'x-amz-signedheaders', 'x-amz-security-token'
      ]);
      const kept = [];
      for (const [k, v] of u.searchParams.entries()) {
        if (!volatileKeys.has(k.toLowerCase())) {
          kept.push(`${k}=${v}`);
        }
      }
      kept.sort();
      return `${u.origin}${u.pathname}${kept.length ? '?' + kept.join('&') : ''}`;
    } catch (_) {
      return rawUrl.split('?')[0];
    }
  }

  function extractAllUuids(str) {
    if (!str || typeof str !== 'string') return [];
    const matches = str.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi);
    return matches ? matches.map((m) => m.toLowerCase()) : [];
  }

  function getRouteUuids() {
    return new Set(extractAllUuids(location.pathname || ''));
  }

  function extractUuid(str) {
    const all = extractAllUuids(str);
    return all.length ? all[0] : null;
  }

  // Extract the most specific asset UUID (skipping blob: ephemeral UUIDs and project/collection route UUIDs)
  function extractAssetUuid(str, excludeSet = null) {
    if (!str || typeof str !== 'string') return null;
    if (isVolatileMediaUrl(str)) return null;
    const excluded = excludeSet || getRouteUuids();
    const all = extractAllUuids(str).filter((id) => !excluded.has(id));
    return all.length ? all[all.length - 1] : null;
  }

  function getProjectId() {
    const match = location.pathname.match(/\/project\/([a-zA-Z0-9_-]+)/);
    if (match) return match[1];
    const fallback = location.pathname.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_|_$/g, '');
    return fallback || 'default_project';
  }

  function getProjectName() {
    const ignoreTexts = new Set([
      '库', '工具', '回收站', '收起', '展开', '所有媒体', '对话', '今天', '昨天',
      '返回', '搜索', '筛选', '过滤', '中', '小', '大', '全部',
      'library', 'tools', 'trash', 'collapse', 'flow', 'google flow', 'home',
      'all media', 'chats', 'today', 'yesterday', 'back', 'search', 'filter',
      'more_vert', 'more_horiz', 'arrow_back', 'add', 'help', 'settings'
    ]);

    const readHeaderText = (minLeft, maxLeft) => {
      const candidates = document.querySelectorAll('header *, nav *, h1, h2, [role="heading"], input[type="text"], button, span, div');
      let best = null;
      for (const el of candidates) {
        if (isInsideExtensionUI(el)) continue;
        if (el.getAttribute('aria-hidden') === 'true') continue;
        const cls = (typeof el.className === 'string' ? el.className : '') || '';
        if (/material-symbols|material-icons|google-symbols/i.test(cls)) continue;

        const rect = el.getBoundingClientRect();
        if (rect.top < 0 || rect.top > 72 || rect.left < minLeft || rect.left > maxLeft) continue;
        if (rect.width < 20 || rect.height < 12 || rect.height > 48) continue;

        let text = '';
        if (el.tagName === 'INPUT') {
          text = (el.value || '').trim();
        } else if (el.children.length === 0) {
          text = (el.textContent || '').trim();
        } else {
          continue;
        }

        if (!text || text.length < 2 || text.length > 80) continue;
        if (ignoreTexts.has(text.toLowerCase())) continue;
        // Ignore single icon ligatures
        if (/^[a-z0-9_]+$/.test(text) && text.includes('_')) continue;

        if (!best || rect.top < best.top || (Math.abs(rect.top - best.top) < 8 && rect.left < best.left)) {
          best = { text, top: rect.top, left: rect.left };
        }
      }
      return best ? best.text : '';
    };

    // On a collection route (/project/.../collection/...), prefer the collection title in the main top bar
    if (/\/collection\/[a-zA-Z0-9_-]+/.test(location.pathname)) {
      let minLeft = 220;
      const navCandidates = document.querySelectorAll('nav, aside, [role="navigation"], mat-sidenav');
      for (const nav of navCandidates) {
        if (isInsideExtensionUI(nav)) continue;
        const nr = nav.getBoundingClientRect();
        if (nr.left <= 30 && nr.width > 60 && nr.width < 340 && nr.height > window.innerHeight * 0.4) {
          minLeft = Math.max(180, nr.right + 12);
          break;
        }
      }
      const collectionTitle = readHeaderText(minLeft, Math.max(minLeft + 180, window.innerWidth * 0.44));
      if (collectionTitle) return collectionTitle;
    }

    // Look in top-left header (e.g., "12月 24 - 08:28" next to the home icon)
    const projectTitle = readHeaderText(24, 280);
    if (projectTitle) return projectTitle;

    const docTitle = (document.title || '')
      .replace(/\s*[-|–—]\s*(Google\s*)?Flow.*$/i, '')
      .trim();
    if (docTitle && docTitle.toLowerCase() !== 'flow' && docTitle.toLowerCase() !== 'google flow') {
      return docTitle;
    }

    return `Project_${getProjectId().slice(0, 8)}`;
  }

  // Extract clean text from a menu item by stripping Material Symbol ligatures and hidden icons
  function getCleanMenuText(el) {
    if (!el) return '';
    const iconTokens = new Set([
      'download', 'file_download', 'download_2', 'arrow_right', 'chevron_right',
      'keyboard_arrow_right', 'navigate_next', 'more_vert', 'more_horiz',
      'favorite', 'favorite_border', 'content_copy', 'share', 'delete', 'edit',
      'flag', 'add', 'movie', 'video_library', 'play_arrow', 'play_circle',
      'smart_display', 'open_in_new', 'upgrade', 'arrow_back', 'redo', 'undo',
      'drive_file_rename_outline', 'playlist_add', 'add_to_queue', 'photo_library'
    ]);
    // Pure snake_case Material ligatures can always be stripped even if icon classes are obfuscated
    const alwaysLigatureTokens = new Set([
      'file_download', 'download_2', 'arrow_right', 'chevron_right',
      'keyboard_arrow_right', 'navigate_next', 'more_vert', 'more_horiz',
      'favorite_border', 'content_copy', 'video_library', 'play_arrow',
      'play_circle', 'smart_display', 'open_in_new', 'arrow_back',
      'drive_file_rename_outline', 'playlist_add', 'add_to_queue', 'photo_library'
    ]);

    const parts = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    let node;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent) continue;
      const cls = (typeof parent.className === 'string' ? parent.className : '') || '';
      const ariaHidden = parent.getAttribute('aria-hidden') === 'true';
      const isIconTag = parent.tagName === 'MAT-ICON' || parent.tagName === 'I';
      const isIconClass = /material-symbols|material-icons|google-symbols|icon/i.test(cls);
      const raw = (node.nodeValue || '').trim();
      if (!raw) continue;
      const lower = raw.toLowerCase();
      if (alwaysLigatureTokens.has(lower)) continue;
      if ((ariaHidden || isIconClass || isIconTag) && iconTokens.has(lower)) {
        continue;
      }
      parts.push(raw);
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  }

  function formatDuration(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function nowTimeStr() {
    const d = new Date();
    return [d.getHours(), d.getMinutes(), d.getSeconds()]
      .map((n) => String(n).padStart(2, '0'))
      .join(':');
  }

  window.GFHUtils = {
    ROOT_HOST_ID,
    sleep,
    waitFor,
    isInsideExtensionUI,
    isElementVisible,
    isElementDisabled,
    getElementPoint,
    dispatchHover,
    dispatchPointerMove,
    dispatchLeave,
    dispatchRadixClick,
    dispatchKey,
    djb2Hash,
    isVolatileMediaUrl,
    normalizeMediaUrl,
    extractAllUuids,
    getRouteUuids,
    extractUuid,
    extractAssetUuid,
    getProjectId,
    getProjectName,
    getCleanMenuText,
    formatDuration,
    formatBytes,
    nowTimeStr
  };
})();
