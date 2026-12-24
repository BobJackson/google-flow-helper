// Grid & video card scanner (supports virtualized scrolling and excludes sidebars/images)

(() => {
  const U = window.GFHUtils;

  function findChatSidebarContainer() {
    // Identify the right-hand AI chat sidebar ("您希望创作什么？" / prompt composer)
    const inputs = document.querySelectorAll('textarea, [contenteditable="true"], input[placeholder]');
    for (const input of inputs) {
      if (U.isInsideExtensionUI(input)) continue;
      const rect = input.getBoundingClientRect();
      if (rect.width < 80 || rect.height < 16) continue;
      const placeholder = (
        input.getAttribute('placeholder') ||
        input.getAttribute('aria-label') ||
        input.getAttribute('data-placeholder') ||
        ''
      );
      const isRightSide = rect.left > window.innerWidth * 0.45;
      const looksLikePrompt = /创作|提示|输入|create|prompt|describe|ask/i.test(placeholder);
      if (!isRightSide && !looksLikePrompt) continue;

      // Walk up to find the sidebar wrapper (narrower than half viewport, tall, on the right)
      let curr = input.parentElement;
      let best = null;
      while (curr && curr !== document.body && curr !== document.documentElement) {
        const r = curr.getBoundingClientRect();
        if (
          r.width > 200 &&
          r.width < window.innerWidth * 0.48 &&
          r.left > window.innerWidth * 0.45 &&
          r.height > window.innerHeight * 0.35
        ) {
          best = curr;
        }
        curr = curr.parentElement;
      }
      if (best) return best;
    }
    return null;
  }

  function findLeftNavContainer() {
    const candidates = document.querySelectorAll('nav, aside, [role="navigation"], mat-sidenav');
    for (const el of candidates) {
      if (U.isInsideExtensionUI(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.left <= 30 && r.width > 60 && r.width < 340 && r.height > window.innerHeight * 0.4) {
        return el;
      }
    }
    return null;
  }

  function findBottomComposerContainer() {
    // Identify the floating bottom prompt bar in the redesigned Flow UI ("描述您的目标，输入 @ 添加媒体...")
    const inputs = document.querySelectorAll('textarea, [contenteditable="true"], input[placeholder]');
    for (const input of inputs) {
      if (U.isInsideExtensionUI(input)) continue;
      const rect = input.getBoundingClientRect();
      if (rect.width < 80 || rect.height < 16) continue;
      if (rect.bottom < window.innerHeight * 0.65) continue;

      const placeholder = (
        input.getAttribute('placeholder') ||
        input.getAttribute('aria-label') ||
        input.getAttribute('data-placeholder') ||
        ''
      );
      const looksLikePrompt = /描述|目标|创作|提示|输入|添加媒体|create|prompt|describe|ask/i.test(placeholder);
      if (!looksLikePrompt) continue;

      let curr = input.parentElement;
      let best = input;
      while (curr && curr !== document.body && curr !== document.documentElement) {
        if (curr.querySelector('flow-grid-tile-container')) break;
        const r = curr.getBoundingClientRect();
        if (r.height > window.innerHeight * 0.36 || r.width > window.innerWidth * 0.78) break;
        if (countDistinctLargeMedia(curr) > 1) break;
        best = curr;
        curr = curr.parentElement;
      }
      return best;
    }
    return null;
  }

  function getExcludedContainers() {
    const list = [];
    const chatSidebar = findChatSidebarContainer();
    if (chatSidebar) list.push(chatSidebar);
    const leftNav = findLeftNavContainer();
    if (leftNav) list.push(leftNav);
    const bottomComposer = findBottomComposerContainer();
    if (bottomComposer && !list.some((c) => c.contains(bottomComposer))) {
      list.push(bottomComposer);
    }
    return { list, chatSidebar, leftNav, bottomComposer };
  }

  function isInExcluded(el, excludedList) {
    if (U.isInsideExtensionUI(el)) return true;
    for (const container of excludedList) {
      if (container && container.contains(el)) return true;
    }
    if (el.closest('[role="menu"], [role="dialog"], [data-radix-popper-content-wrapper]')) {
      return true;
    }
    return false;
  }

  // Count how many distinct large media thumbnails live inside a potential card wrapper
  function countDistinctLargeMedia(el) {
    const nodes = el.querySelectorAll('img, video, canvas');
    const boxes = [];
    for (const n of nodes) {
      const r = n.getBoundingClientRect();
      if (r.width < 55 || r.height < 55 || Math.max(r.width, r.height) < 80) continue;
      // Ignore stacked overlays (e.g. poster img + video element at the exact same spot)
      const overlapsExisting = boxes.some((b) => {
        const dx = Math.abs(b.left - r.left);
        const dy = Math.abs(b.top - r.top);
        return dx < 28 && dy < 28;
      });
      if (!overlapsExisting) {
        boxes.push(r);
      }
    }
    return boxes.length;
  }

  function resolveCardContainer(mediaEl, excludedList) {
    // Direct hit for Google Flow's native tile web component
    const flowTile = mediaEl.closest('flow-grid-tile-container');
    if (flowTile && !isInExcluded(flowTile, excludedList)) {
      return flowTile;
    }

    const mediaRect = mediaEl.getBoundingClientRect();
    let best = mediaEl.parentElement || mediaEl;
    let curr = mediaEl.parentElement;
    let depth = 0;

    while (curr && curr !== document.body && depth < 9) {
      if (isInExcluded(curr, excludedList)) break;
      const r = curr.getBoundingClientRect();

      // Stop if this container starts encompassing multiple side-by-side/stacked cards
      if (r.width > mediaRect.width * 1.55 + 48 || r.height > mediaRect.height * 1.65 + 80) {
        break;
      }
      if (countDistinctLargeMedia(curr) > 1) {
        break;
      }

      // Stop if this ancestor is itself a scrollable grid container
      const style = window.getComputedStyle(curr);
      if (
        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
        curr.scrollHeight > curr.clientHeight + 40
      ) {
        break;
      }

      best = curr;
      // If we reached an explicit virtualized/grid item wrapper, stop right here
      if (
        curr.hasAttribute('data-index') ||
        curr.hasAttribute('data-item-id') ||
        curr.getAttribute('role') === 'gridcell' ||
        curr.getAttribute('role') === 'listitem'
      ) {
        break;
      }

      curr = curr.parentElement;
      depth++;
    }

    return best;
  }

  function isVideoFilterActive() {
    // Check if the top toolbar's video filter tab is currently selected
    const buttons = document.querySelectorAll('button, [role="tab"], [role="radio"]');
    for (const btn of buttons) {
      if (U.isInsideExtensionUI(btn)) continue;
      const r = btn.getBoundingClientRect();
      if (r.top < 0 || r.top > 90) continue;
      const isSelected =
        btn.getAttribute('aria-pressed') === 'true' ||
        btn.getAttribute('aria-selected') === 'true' ||
        btn.getAttribute('aria-checked') === 'true' ||
        btn.getAttribute('data-state') === 'on' ||
        btn.getAttribute('data-state') === 'active' ||
        btn.classList.contains('mat-button-toggle-checked') ||
        btn.classList.contains('mdc-tab--active');
      if (!isSelected) continue;
      const label = (
        (btn.getAttribute('aria-label') || '') + ' ' +
        (btn.getAttribute('title') || '') + ' ' +
        (btn.textContent || '')
      ).toLowerCase();
      if (/video|videocam|movie|视频|影片/.test(label)) {
        return true;
      }
    }
    return false;
  }

  function inspectCardMediaType(cardEl) {
    const reasons = [];
    const cardRect = cardEl.getBoundingClientRect();

    // 1. Direct <video> tag inside card
    if (cardEl.querySelector('video')) {
      reasons.push('has-video-tag');
    }

    // 2. Semantic attributes on card or media elements
    const semanticEls = [cardEl, ...cardEl.querySelectorAll('[aria-label], [data-testid], [data-media-type], [data-type], img')];
    for (const el of semanticEls) {
      const combined = [
        el.getAttribute('aria-label'),
        el.getAttribute('title'),
        el.getAttribute('data-testid'),
        el.getAttribute('data-media-type'),
        el.getAttribute('data-type'),
        el.getAttribute('alt')
      ].filter(Boolean).join(' ');
      if (/\b(video|clip|veo|movie)\b|视频/i.test(combined) && !/仅图片|image-only/i.test(combined)) {
        reasons.push('semantic-video-attr');
        break;
      }
    }

    // 3. Play icon ligature or duration badge (e.g. "0:08")
    const textEls = cardEl.querySelectorAll('span, div, p, i, mat-icon, em');
    for (const el of textEls) {
      if (el.children.length > 0) continue;
      const t = (el.textContent || '').trim();
      if (!t) continue;
      if (/^(play_arrow|play_circle|play_circle_filled|play_circle_outline|smart_display|videocam|movie|slow_motion_video|video_file|motion_play)$/i.test(t)) {
        reasons.push(`icon-text:${t}`);
        break;
      }
      if (/^\d{1,2}:\d{2}$/.test(t)) {
        reasons.push(`duration:${t}`);
        break;
      }
    }

    // 4. Bottom-left circular play icon SVG (matches Google Flow's grid badge, even if wrapped in a play button)
    if (!reasons.length) {
      const svgs = cardEl.querySelectorAll('svg');
      for (const svg of svgs) {
        const parentBtn = svg.closest('button, [role="button"]');
        if (parentBtn) {
          const btnLabel = ((parentBtn.getAttribute('aria-label') || '') + ' ' + (parentBtn.getAttribute('title') || '')).toLowerCase();
          if (/收藏|喜欢|更多|菜单|选择|favorite|heart|more|menu|check|select/.test(btnLabel) || parentBtn.getAttribute('aria-haspopup') === 'menu') {
            continue;
          }
        }
        const r = svg.getBoundingClientRect();
        if (r.width < 6 || r.width > 56 || r.height < 6 || r.height > 56) continue;
        const relLeft = r.left - cardRect.left;
        const relBottom = cardRect.bottom - r.bottom;
        if (relLeft >= -4 && relLeft <= cardRect.width * 0.34 && relBottom >= -4 && relBottom <= cardRect.height * 0.28) {
          reasons.push('bottom-left-play-svg');
          break;
        }
      }
    }

    // 5. Also check bottom-left icon / badge (font icon, mat-icon, or play badge)
    if (!reasons.length) {
      const badges = cardEl.querySelectorAll('i, mat-icon, span[class*="icon"], span[class*="symbol"], div[class*="badge"], [class*="play"]');
      for (const b of badges) {
        const parentBtn = b.closest('button, [role="button"]');
        if (parentBtn) {
          const btnLabel = ((parentBtn.getAttribute('aria-label') || '') + ' ' + (parentBtn.getAttribute('title') || '')).toLowerCase();
          if (/收藏|喜欢|更多|菜单|选择|favorite|heart|more|menu|check|select/.test(btnLabel) || parentBtn.getAttribute('aria-haspopup') === 'menu') {
            continue;
          }
        }
        const r = b.getBoundingClientRect();
        if (r.width < 8 || r.width > 56 || r.height < 8 || r.height > 56) continue;
        const relLeft = r.left - cardRect.left;
        const relBottom = cardRect.bottom - r.bottom;
        if (relLeft >= -4 && relLeft <= cardRect.width * 0.34 && relBottom >= -4 && relBottom <= cardRect.height * 0.28) {
          reasons.push('bottom-left-badge');
          break;
        }
      }
    }

    return {
      isVideo: reasons.length > 0,
      reasons
    };
  }

  function extractCardIdentity(cardEl) {
    let thumbUrl = '';
    let candidateId = '';

    // 1. Check attributes on card and nearby wrappers for a stable UUID or item ID
    const attrNames = ['data-item-id', 'data-media-id', 'data-asset-id', 'data-clip-id', 'data-tile-id', 'data-id', 'data-key', 'data-testid', 'id'];
    const inspectNodes = [cardEl, ...Array.from(cardEl.querySelectorAll('[data-item-id], [data-media-id], [data-asset-id], [data-clip-id], [data-tile-id], [data-id], [data-key], a[href]')).slice(0, 6)];
    for (const node of inspectNodes) {
      for (const attr of attrNames) {
        const val = node.getAttribute(attr);
        if (!val) continue;
        const uuid = U.extractUuid(val);
        if (uuid) {
          candidateId = `uuid:${uuid}`;
          break;
        }
        if (attr !== 'id' && attr !== 'data-testid' && val.length >= 6 && !/^radix-/i.test(val)) {
          candidateId = `${attr}:${val}`;
          break;
        }
      }
      if (candidateId) break;
      const href = node.getAttribute('href');
      if (href) {
        const uuid = U.extractUuid(href);
        if (uuid) {
          candidateId = `href:${uuid}`;
          break;
        }
      }
    }

    // 2. Inspect <video> and <img> sources for thumbnail & media identity
    const videoEl = cardEl.querySelector('video');
    const imgEl = cardEl.querySelector('img');
    const rawUrls = [];
    if (videoEl) {
      if (videoEl.poster) {
        thumbUrl = videoEl.poster;
        rawUrls.push(videoEl.poster);
      }
      if (videoEl.currentSrc || videoEl.src) {
        rawUrls.push(videoEl.currentSrc || videoEl.src);
      }
      const srcEl = videoEl.querySelector('source[src]');
      if (srcEl && srcEl.src) rawUrls.push(srcEl.src);
    }
    if (imgEl) {
      const imgSrc = imgEl.currentSrc || imgEl.src || imgEl.getAttribute('src') || '';
      if (imgSrc) {
        if (!thumbUrl) thumbUrl = imgSrc;
        rawUrls.push(imgSrc);
      }
    }

    // Check CSS background-image as fallback
    if (!thumbUrl) {
      const bgNodes = [cardEl, ...Array.from(cardEl.querySelectorAll('[style*="background"]')).slice(0, 4)];
      for (const n of bgNodes) {
        const bg = window.getComputedStyle(n).backgroundImage || '';
        const m = bg.match(/url\(["']?([^"')]+)["']?\)/);
        if (m && m[1]) {
          thumbUrl = m[1];
          rawUrls.push(m[1]);
          break;
        }
      }
    }

    if (!candidateId) {
      for (const url of rawUrls) {
        const uuid = U.extractUuid(url);
        if (uuid) {
          candidateId = `media:${uuid}`;
          break;
        }
      }
    }

    if (!candidateId && rawUrls.length) {
      const norm = U.normalizeMediaUrl(rawUrls[0]);
      candidateId = `url:${U.djb2Hash(norm)}`;
    }

    if (!candidateId) {
      const r = cardEl.getBoundingClientRect();
      candidateId = `pos:${Math.round(r.left)}_${Math.round(r.top)}_${Math.round(r.width)}`;
    }

    const shortId = candidateId.replace(/^[a-z-]+:/, '').slice(0, 8);

    // Prefer Google Flow's play_circle button aria-label (contains the real video prompt title!)
    let promptLabel = '';
    const tileButtons = cardEl.querySelectorAll('button[aria-label], [role="button"][aria-label]');
    for (const b of tileButtons) {
      const al = (b.getAttribute('aria-label') || '').trim();
      const txt = (b.textContent || '').trim();
      if (!al) continue;
      if (/^(收藏|取消收藏|重复使用提示|下载|更多选项|更多操作|更多|选择|favorite|redo|download|more options|more actions|more|select)$/i.test(al)) {
        continue;
      }
      if (/play_circle|play_arrow/i.test(txt) || al.length >= 4) {
        promptLabel = al;
        break;
      }
    }

    const label =
      promptLabel ||
      (imgEl && imgEl.getAttribute('alt')) ||
      cardEl.getAttribute('aria-label') ||
      `视频 ${shortId}`;

    return {
      id: candidateId,
      shortId,
      thumbUrl,
      label: label.trim().slice(0, 60)
    };
  }

  function findScrollContainerForCards(cardElements) {
    if (!cardElements.length) {
      return document.scrollingElement || document.documentElement;
    }

    // Vote on nearest scrollable ancestor across cards
    const counts = new Map();
    for (const card of cardElements) {
      let curr = card.parentElement;
      while (curr && curr !== document.body && curr !== document.documentElement) {
        const style = window.getComputedStyle(curr);
        const scrollable =
          (style.overflowY === 'auto' || style.overflowY === 'scroll' || style.overflowY === 'overlay') &&
          curr.scrollHeight > curr.clientHeight + 20;
        if (scrollable) {
          counts.set(curr, (counts.get(curr) || 0) + 1);
          break;
        }
        curr = curr.parentElement;
      }
    }

    let best = null;
    let bestScore = 0;
    for (const [el, count] of counts.entries()) {
      if (count > bestScore) {
        best = el;
        bestScore = count;
      }
    }

    return best || document.scrollingElement || document.documentElement;
  }

  // Scan currently mounted cards in the main library grid
  function scanVisibleCards({ videoOnly = true } = {}) {
    const { list: excluded, chatSidebar } = getExcludedContainers();
    const chatRect = chatSidebar ? chatSidebar.getBoundingClientRect() : null;
    // Only apply right-hand chat boundary when a genuine right-side chat panel is detected
    const chatLeftBoundary =
      chatRect && chatRect.left > window.innerWidth * 0.45
        ? chatRect.left
        : window.innerWidth;

    const mediaNodes = document.querySelectorAll('img, video, canvas');
    const cardSet = new Set();

    for (const media of mediaNodes) {
      if (isInExcluded(media, excluded)) continue;
      if (!U.isElementVisible(media, { allowZeroOpacity: false })) continue;
      const r = media.getBoundingClientRect();
      // Main grid cards are substantially larger than icons/avatars and not full-screen backdrops
      if (r.width < 60 || r.height < 60 || Math.max(r.width, r.height) < 90) continue;
      if (r.width > window.innerWidth * 0.72) continue;
      // Exclude items visually inside the right-hand chat area
      if (chatSidebar && r.left >= chatLeftBoundary - 12) continue;
      // Exclude items inside the top bar
      if (r.bottom < 70) continue;

      const card = resolveCardContainer(media, excluded);
      if (card && !isInExcluded(card, excluded)) {
        cardSet.add(card);
      }
    }

    // Also include native Flow grid tiles directly in case media uses CSS background
    for (const tile of document.querySelectorAll('flow-grid-tile-container')) {
      if (cardSet.has(tile) || isInExcluded(tile, excluded)) continue;
      if (!U.isElementVisible(tile, { allowZeroOpacity: false })) continue;
      const r = tile.getBoundingClientRect();
      if (r.width < 60 || r.height < 60 || Math.max(r.width, r.height) < 90) continue;
      if (r.width > window.innerWidth * 0.72) continue;
      if (chatSidebar && r.left >= chatLeftBoundary - 12) continue;
      if (r.bottom < 70) continue;
      cardSet.add(tile);
    }

    let cards = Array.from(cardSet);

    // Filter out any nested card inside another card
    cards = cards.filter((c) => !cards.some((other) => other !== c && other.contains(c)));

    const scrollContainer = findScrollContainerForCards(cards);
    const scrollRect = scrollContainer === document.documentElement || scrollContainer === document.body
      ? { top: 0, left: 0 }
      : scrollContainer.getBoundingClientRect();
    const currentScrollTop = scrollContainer.scrollTop || 0;

    // If multiple cards exist, filter out stray full-width banners while allowing mixed portrait/landscape ratios
    if (cards.length >= 3) {
      const widths = cards.map((c) => c.getBoundingClientRect().width).sort((a, b) => a - b);
      const medianW = widths[Math.floor(widths.length / 2)];
      cards = cards.filter((c) => {
        const w = c.getBoundingClientRect().width;
        return w >= medianW * 0.45 && w <= medianW * 2.5;
      });
    }

    const videoTabActive = isVideoFilterActive();
    const items = [];

    for (const cardEl of cards) {
      const rect = cardEl.getBoundingClientRect();
      const mediaCheck = inspectCardMediaType(cardEl);
      const isVideo = mediaCheck.isVideo || videoTabActive;
      if (videoOnly && !isVideo) continue;

      const identity = extractCardIdentity(cardEl);
      const absTop = Math.round(rect.top - scrollRect.top + currentScrollTop);
      const absLeft = Math.round(rect.left - scrollRect.left);

      items.push({
        ...identity,
        isVideo,
        videoReasons: mediaCheck.reasons,
        element: cardEl,
        scrollTop: currentScrollTop,
        absTop,
        absLeft,
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      });
    }

    // Sort in reading order: row by row (40px tolerance), left to right
    items.sort((a, b) => {
      if (Math.abs(a.absTop - b.absTop) > 40) return a.absTop - b.absTop;
      return a.absLeft - b.absLeft;
    });

    return {
      items,
      scrollContainer,
      videoTabActive,
      totalRawCards: cards.length
    };
  }

  // Sweep the main grid from top to bottom so even virtualized/lazy-loaded videos are captured
  async function scanAllVideos({ videoOnly = true, onProgress, signal } = {}) {
    const initial = scanVisibleCards({ videoOnly });
    const scrollEl = initial.scrollContainer;
    const isWindowScroll = scrollEl === document.documentElement || scrollEl === document.body;

    const getScrollTop = () => (isWindowScroll ? window.scrollY : scrollEl.scrollTop);
    const setScrollTop = (y) => {
      if (isWindowScroll) {
        window.scrollTo({ top: y, behavior: 'instant' });
      } else {
        scrollEl.scrollTop = y;
      }
    };
    const getClientHeight = () => (isWindowScroll ? window.innerHeight : scrollEl.clientHeight);
    const getScrollHeight = () => (isWindowScroll ? document.documentElement.scrollHeight : scrollEl.scrollHeight);

    const originalScrollTop = getScrollTop();
    const discovered = new Map(); // id -> item (without stale DOM reference)

    const collectCurrent = () => {
      const snap = scanVisibleCards({ videoOnly });
      for (const it of snap.items) {
        const existing = discovered.get(it.id);
        if (!existing) {
          discovered.set(it.id, {
            id: it.id,
            shortId: it.shortId,
            thumbUrl: it.thumbUrl,
            label: it.label,
            isVideo: it.isVideo,
            videoReasons: it.videoReasons,
            scrollTop: getScrollTop(),
            absTop: it.absTop,
            absLeft: it.absLeft,
            width: it.width,
            height: it.height
          });
        } else if (!existing.thumbUrl && it.thumbUrl) {
          existing.thumbUrl = it.thumbUrl;
        }
      }
    };

    // Start from top
    setScrollTop(0);
    await U.sleep(360, signal);
    collectCurrent();
    onProgress?.(discovered.size, 0);

    const maxSteps = 120;
    let stuckAtBottom = 0;

    for (let step = 1; step <= maxSteps; step++) {
      if (signal?.aborted) break;
      const before = getScrollTop();
      const clientH = getClientHeight();
      const scrollH = getScrollHeight();

      if (before + clientH >= scrollH - 10) {
        stuckAtBottom++;
        if (stuckAtBottom >= 2) break;
        // Wait slightly longer in case infinite scroll is loading more items
        await U.sleep(650, signal);
        collectCurrent();
        const newScrollH = getScrollHeight();
        if (newScrollH <= scrollH + 20) break;
      } else {
        stuckAtBottom = 0;
      }

      const stepSize = Math.max(240, Math.floor(clientH * 0.72));
      const nextTop = Math.min(scrollH, before + stepSize);
      setScrollTop(nextTop);
      await U.sleep(320, signal);
      collectCurrent();

      const pct = scrollH > clientH ? Math.min(100, Math.round((getScrollTop() / (scrollH - clientH)) * 100)) : 100;
      onProgress?.(discovered.size, pct);

      if (Math.abs(getScrollTop() - before) < 2) {
        stuckAtBottom++;
        if (stuckAtBottom >= 2) break;
      }
    }

    // Restore original scroll position (or top if user was near top)
    setScrollTop(originalScrollTop < 120 ? 0 : originalScrollTop);
    await U.sleep(200, signal);

    const list = Array.from(discovered.values());
    list.sort((a, b) => {
      if (Math.abs(a.absTop - b.absTop) > 40) return a.absTop - b.absTop;
      return a.absLeft - b.absLeft;
    });

    return {
      items: list,
      scrollContainer: scrollEl
    };
  }

  // Locate a specific video card DOM element by its stable ID (re-scrolling if virtualized)
  async function locateCardById(item, { videoOnly = false, signal } = {}) {
    const matchFromSnap = (snap) => {
      const exact = snap.items.find((it) => it.id === item.id);
      if (exact) return exact;
      // Fallback: match by unique prompt title + close vertical position (in case signed video URL rotated)
      if (item.label && !item.label.startsWith('视频 ')) {
        const byLabel = snap.items.filter((it) => it.label === item.label);
        if (byLabel.length === 1) return byLabel[0];
        if (byLabel.length > 1) {
          byLabel.sort((a, b) => Math.abs(a.absTop - (item.absTop || 0)) - Math.abs(b.absTop - (item.absTop || 0)));
          return byLabel[0];
        }
      }
      return null;
    };

    const findInCurrent = () => matchFromSnap(scanVisibleCards({ videoOnly }));

    let found = findInCurrent();
    if (found && found.element?.isConnected) {
      return found.element;
    }

    const snap = scanVisibleCards({ videoOnly: false });
    const scrollEl = snap.scrollContainer;
    const isWindowScroll = scrollEl === document.documentElement || scrollEl === document.body;
    const setScrollTop = (y) => {
      const clamped = Math.max(0, y);
      if (isWindowScroll) {
        window.scrollTo({ top: clamped, behavior: 'instant' });
      } else {
        scrollEl.scrollTop = clamped;
      }
    };
    const getClientHeight = () => (isWindowScroll ? window.innerHeight : scrollEl.clientHeight);
    const getScrollHeight = () => (isWindowScroll ? document.documentElement.scrollHeight : scrollEl.scrollHeight);

    // Try recorded scrollTop and neighboring offsets
    const offsets = [0, -240, 240, -520, 520];
    for (const delta of offsets) {
      setScrollTop((item.scrollTop || 0) + delta);
      await U.sleep(320, signal);
      found = findInCurrent();
      if (found && found.element?.isConnected) {
        return found.element;
      }
    }

    // Fallback full sweep to rediscover the card if layout shifted
    const clientH = getClientHeight();
    const stepSize = Math.max(240, Math.floor(clientH * 0.72));
    for (let y = 0; y <= getScrollHeight(); y += stepSize) {
      setScrollTop(y);
      await U.sleep(280, signal);
      found = findInCurrent();
      if (found && found.element?.isConnected) {
        return found.element;
      }
    }

    return null;
  }

  // Generate a safe diagnostic snapshot to help troubleshoot DOM changes quickly
  function generateDiagnosticReport(recentLogs = [], actionHistory = []) {
    const excludedInfo = getExcludedContainers();
    const describeBox = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        tag: el.tagName,
        className: (typeof el.className === 'string' ? el.className : '').slice(0, 60),
        rect: `${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`
      };
    };

    const allMediaNodes = Array.from(document.querySelectorAll('img, video, canvas')).filter(
      (n) => !U.isInsideExtensionUI(n)
    );
    const allScan = scanVisibleCards({ videoOnly: false });
    const videoScan = scanVisibleCards({ videoOnly: true });
    const openMenus = Array.from(
      document.querySelectorAll('[role="menu"], [data-radix-menu-content], .cdk-overlay-pane, .mat-mdc-menu-panel')
    )
      .filter((el) => !U.isInsideExtensionUI(el) && U.isElementVisible(el))
      .map((m) => ({
        tag: m.tagName,
        className: (typeof m.className === 'string' ? m.className : '').slice(0, 80),
        role: m.getAttribute('role'),
        items: Array.from(m.querySelectorAll('[role="menuitem"], [role="option"], button')).map((it) => ({
          text: U.getCleanMenuText(it),
          rawText: (it.textContent || '').trim().slice(0, 60),
          ariaDisabled: it.getAttribute('aria-disabled'),
          hasPopup: it.getAttribute('aria-haspopup')
        }))
      }));

    // Compact DOM tree of first video card to inspect hover wrappers / custom elements
    let firstVideoCardTree = [];
    const firstVideo = videoScan.items[0]?.element;
    if (firstVideo) {
      const walk = (node, depth) => {
        if (firstVideoCardTree.length >= 32 || depth > 6) return;
        const st = window.getComputedStyle(node);
        const r = node.getBoundingClientRect();
        firstVideoCardTree.push({
          depth,
          tag: node.tagName,
          role: node.getAttribute('role'),
          ariaLabel: node.getAttribute('aria-label'),
          className: (typeof node.className === 'string' ? node.className : '').slice(0, 60),
          display: st.display,
          visibility: st.visibility,
          opacity: st.opacity,
          rect: `${Math.round(r.width)}x${Math.round(r.height)}`,
          hasShadowRoot: Boolean(node.shadowRoot)
        });
        for (const child of node.children) {
          walk(child, depth + 1);
        }
      };
      walk(firstVideo, 0);
    }

    const sampleCards = allScan.items.slice(0, 6).map((it, idx) => {
      const el = it.element;
      const buttons = Array.from(el.querySelectorAll('button, [role="button"]')).map((b) => {
        const st = window.getComputedStyle(b);
        const br = b.getBoundingClientRect();
        return {
          ariaLabel: b.getAttribute('aria-label'),
          hasPopup: b.getAttribute('aria-haspopup'),
          expanded: b.getAttribute('aria-expanded'),
          text: (b.textContent || '').trim().slice(0, 40),
          display: st.display,
          visibility: st.visibility,
          opacity: st.opacity,
          rect: `${Math.round(br.width)}x${Math.round(br.height)}`
        };
      });
      return {
        index: idx + 1,
        id: it.id,
        label: it.label,
        isVideo: it.isVideo,
        videoReasons: it.videoReasons,
        tag: el.tagName,
        size: `${it.width}x${it.height}`,
        hasVideoTag: !!el.querySelector('video'),
        hasImgTag: !!el.querySelector('img'),
        buttons
      };
    });

    const report = {
      version: '1.0.4',
      url: location.href,
      projectId: U.getProjectId(),
      projectName: U.getProjectName(),
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      excludedContainers: {
        chatSidebar: describeBox(excludedInfo.chatSidebar),
        leftNav: describeBox(excludedInfo.leftNav),
        bottomComposer: describeBox(excludedInfo.bottomComposer)
      },
      rawMediaNodeCount: allMediaNodes.length,
      flowTileCount: document.querySelectorAll('flow-grid-tile-container').length,
      scrollContainer: allScan.scrollContainer
        ? `${allScan.scrollContainer.tagName} (scrollH=${allScan.scrollContainer.scrollHeight}, clientH=${allScan.scrollContainer.clientHeight})`
        : 'none',
      videoTabActive: allScan.videoTabActive,
      visibleAllCards: allScan.items.length,
      visibleVideoCards: videoScan.items.length,
      openMenus,
      actionHistory,
      recentLogs: recentLogs.slice(-40).map((l) => `[${l.time}] (${l.level}) ${l.text}`),
      firstVideoCardTree,
      sampleCards
    };

    return JSON.stringify(report, null, 2);
  }

  window.GFHScanner = {
    scanVisibleCards,
    scanAllVideos,
    locateCardById,
    generateDiagnosticReport,
    isVideoFilterActive
  };
})();
