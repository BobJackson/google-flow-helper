// Google Flow 1080p Batch Downloader - Background Service Worker (MV3)

const SESSION_KEY_EXPECTATIONS = 'gfh_active_expectations';
const SESSION_KEY_TRACKED = 'gfh_tracked_downloads';
const EXPECTATION_MAX_AGE_MS = 15 * 60 * 1000; // 15 minutes

// In-memory caches synchronized with chrome.storage.session
let activeExpectations = {}; // { [tabId]: Expectation }
let trackedDownloads = {};   // { [downloadId]: TrackedDownload }
let stateHydrated = false;
let hydratePromise = null;

// Active content-script ports keyed by tabId
const tabPorts = new Map();

async function hydrateState() {
  if (stateHydrated) return;
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const data = await chrome.storage.session.get([
        SESSION_KEY_EXPECTATIONS,
        SESSION_KEY_TRACKED
      ]);
      activeExpectations = data[SESSION_KEY_EXPECTATIONS] || {};
      trackedDownloads = data[SESSION_KEY_TRACKED] || {};
      pruneExpiredExpectations();
    } catch (err) {
      console.warn('[GFH-BG] Failed to hydrate session state:', err);
    } finally {
      stateHydrated = true;
      hydratePromise = null;
    }
  })();
  return hydratePromise;
}

async function persistState() {
  pruneExpiredExpectations();
  try {
    await chrome.storage.session.set({
      [SESSION_KEY_EXPECTATIONS]: activeExpectations,
      [SESSION_KEY_TRACKED]: trackedDownloads
    });
  } catch (err) {
    console.warn('[GFH-BG] Failed to persist session state:', err);
  }
}

function pruneExpiredExpectations() {
  const now = Date.now();
  for (const [tabId, exp] of Object.entries(activeExpectations)) {
    if (!exp || now - (exp.createdAt || 0) > EXPECTATION_MAX_AGE_MS) {
      delete activeExpectations[tabId];
    }
  }
}

function sanitizeSegment(str, fallback = 'Untitled') {
  if (!str || typeof str !== 'string') return fallback;
  const cleaned = str
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .trim();
  return cleaned ? cleaned.slice(0, 80) : fallback;
}

function extractExtension(filename, mime, quality) {
  if (filename) {
    const match = filename.match(/\.([a-zA-Z0-9]{2,5})$/);
    if (match) {
      return match[1].toLowerCase();
    }
  }
  if (mime) {
    if (mime.includes('gif')) return 'gif';
    if (mime.includes('webm')) return 'webm';
    if (mime.includes('quicktime')) return 'mov';
    if (mime.includes('mp4')) return 'mp4';
  }
  if (quality === '270p') return 'gif';
  return 'mp4';
}

function extractBaseName(filename) {
  if (!filename) return '';
  const leaf = filename.split(/[\\/]/).pop() || '';
  return leaf.replace(/\.[^.]+$/, '');
}

function buildOrganizedFilename(downloadItem, exp) {
  const folderRoot = sanitizeSegment(exp.folderRoot || 'GoogleFlow', 'GoogleFlow');
  const projectFolder = sanitizeSegment(
    exp.projectName || exp.projectId || 'FlowProject',
    'FlowProject'
  );
  const padWidth = (exp.total || 0) >= 100 ? 3 : 2;
  const numStr = String(exp.index || 1).padStart(padWidth, '0');
  const qualityTag = sanitizeSegment(exp.quality || '1080p', '1080p');
  const ext = extractExtension(downloadItem.filename, downloadItem.mime, exp.quality);

  const origBase = sanitizeSegment(extractBaseName(downloadItem.filename), '');
  const shortBase = origBase && origBase.length <= 48
    ? origBase
    : (origBase ? origBase.slice(0, 40) : sanitizeSegment(exp.shortId || 'video', 'video'));

  const fileName = `${numStr}_${qualityTag}_${shortBase}.${ext}`;
  return `${folderRoot}/${projectFolder}/${fileName}`;
}

function isLikelyFlowDownload(item) {
  const url = (item.finalUrl || item.url || '').toLowerCase();
  const referrer = (item.referrer || '').toLowerCase();
  const mime = (item.mime || '').toLowerCase();
  const filename = (item.filename || '').toLowerCase();

  const fromFlowOrigin =
    url.includes('flow.google.com') ||
    url.includes('labs.google') ||
    url.includes('storage.googleapis.com') ||
    url.includes('googleusercontent.com') ||
    url.includes('googleapis.com') ||
    url.startsWith('blob:https://flow.google.com') ||
    url.startsWith('blob:https://labs.google') ||
    referrer.includes('flow.google.com') ||
    referrer.includes('labs.google');

  const isMediaFile =
    mime.startsWith('video/') ||
    mime === 'image/gif' ||
    mime === 'application/octet-stream' ||
    /\.(mp4|webm|mov|m4v|gif)$/.test(filename);

  return fromFlowOrigin || isMediaFile;
}

function findMatchingExpectation(downloadItem, allowAlreadyClaimedId = null) {
  pruneExpiredExpectations();
  const entries = Object.values(activeExpectations);
  if (!entries.length) return null;

  // If this downloadId is already claimed by an expectation, return that exact one
  if (allowAlreadyClaimedId != null) {
    const exact = entries.find((e) => e.claimedDownloadId === allowAlreadyClaimedId);
    if (exact) return exact;
  }

  if (!isLikelyFlowDownload(downloadItem)) return null;

  // Prefer unclaimed expectations sorted by most recently created
  const candidates = entries
    .filter((e) => e.claimedDownloadId == null || e.claimedDownloadId === allowAlreadyClaimedId)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  return candidates[0] || null;
}

async function notifyTab(tabId, message) {
  const port = tabPorts.get(tabId);
  if (port) {
    try {
      port.postMessage(message);
      return;
    } catch (err) {
      tabPorts.delete(tabId);
    }
  }
  try {
    await chrome.tabs.sendMessage(tabId, message);
  } catch (err) {
    // Tab may have been closed or reloaded
  }
}

// Persistent port connection from content scripts
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'gfh-tab-port') return;
  const tabId = port.sender?.tab?.id;
  if (tabId == null) return;

  tabPorts.set(tabId, port);

  port.onMessage.addListener(async (msg) => {
    await hydrateState();
    if (!msg || !msg.type) return;

    if (msg.type === 'PING') {
      try {
        port.postMessage({ type: 'PONG', ts: Date.now() });
      } catch (_) {}
      return;
    }

    if (msg.type === 'EXPECT_DOWNLOAD') {
      activeExpectations[tabId] = {
        tabId,
        requestId: msg.requestId,
        videoId: msg.videoId,
        shortId: msg.shortId || '',
        index: msg.index || 1,
        total: msg.total || 1,
        quality: msg.quality || '1080p',
        projectName: msg.projectName || '',
        projectId: msg.projectId || '',
        organizeFolder: msg.organizeFolder !== false,
        folderRoot: msg.folderRoot || 'GoogleFlow',
        createdAt: Date.now(),
        claimedDownloadId: null
      };
      await persistState();
      try {
        port.postMessage({ type: 'EXPECT_ACK', requestId: msg.requestId });
      } catch (_) {}
      return;
    }

    if (msg.type === 'CLEAR_EXPECTATION') {
      const current = activeExpectations[tabId];
      if (!msg.requestId || (current && current.requestId === msg.requestId)) {
        delete activeExpectations[tabId];
        await persistState();
      }
      return;
    }

    if (msg.type === 'UPDATE_BADGE') {
      try {
        await chrome.action.setBadgeText({ tabId, text: msg.text || '' });
        if (msg.color) {
          await chrome.action.setBadgeBackgroundColor({ tabId, color: msg.color });
        }
      } catch (_) {}
    }
  });

  port.onDisconnect.addListener(() => {
    if (tabPorts.get(tabId) === port) {
      tabPorts.delete(tabId);
    }
  });
});

// Handle one-off messages from content scripts & popup
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  if (msg.type === 'OPEN_DOWNLOADS_SETTINGS') {
    chrome.tabs.create({ url: 'chrome://settings/downloads' }, () => {
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.type === 'CHECK_DOWNLOAD_STATUS') {
    (async () => {
      await hydrateState();
      const tabId = sender.tab?.id;
      const since = msg.since || (Date.now() - 5 * 60 * 1000);
      try {
        const items = await chrome.downloads.search({
          startedAfter: new Date(since).toISOString(),
          orderBy: ['-startTime'],
          limit: 10
        });
        const match = items.find((it) => {
          const tracked = trackedDownloads[it.id];
          if (tracked && tracked.requestId === msg.requestId) return true;
          return isLikelyFlowDownload(it);
        });
        sendResponse({ ok: true, download: match || null, tabId });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  return false;
});

// Download creation hook
chrome.downloads.onCreated.addListener(async (downloadItem) => {
  await hydrateState();
  const exp = findMatchingExpectation(downloadItem, downloadItem.id);
  if (!exp) return;

  exp.claimedDownloadId = downloadItem.id;
  trackedDownloads[downloadItem.id] = {
    tabId: exp.tabId,
    requestId: exp.requestId,
    videoId: exp.videoId,
    organizeFolder: exp.organizeFolder,
    folderRoot: exp.folderRoot,
    projectName: exp.projectName,
    projectId: exp.projectId,
    index: exp.index,
    total: exp.total,
    quality: exp.quality,
    shortId: exp.shortId,
    createdAt: Date.now()
  };
  await persistState();

  await notifyTab(exp.tabId, {
    type: 'DOWNLOAD_CREATED',
    requestId: exp.requestId,
    downloadId: downloadItem.id,
    filename: downloadItem.filename || '',
    mime: downloadItem.mime || '',
    totalBytes: downloadItem.totalBytes || 0,
    url: downloadItem.finalUrl || downloadItem.url || ''
  });
});

// Download filename organization hook
chrome.downloads.onDeterminingFilename.addListener((downloadItem, suggest) => {
  // Fast synchronous path if already hydrated and no tracked/active expectation exists
  if (
    stateHydrated &&
    !trackedDownloads[downloadItem.id] &&
    Object.keys(activeExpectations).length === 0
  ) {
    return false;
  }

  (async () => {
    try {
      await hydrateState();
      const tracked = trackedDownloads[downloadItem.id];
      const exp = tracked || findMatchingExpectation(downloadItem, downloadItem.id);

      if (!exp || !exp.organizeFolder) {
        suggest();
        return;
      }

      // Claim if onDeterminingFilename fired before onCreated finished persisting
      if (!trackedDownloads[downloadItem.id]) {
        exp.claimedDownloadId = downloadItem.id;
        trackedDownloads[downloadItem.id] = {
          tabId: exp.tabId,
          requestId: exp.requestId,
          videoId: exp.videoId,
          organizeFolder: exp.organizeFolder,
          folderRoot: exp.folderRoot,
          projectName: exp.projectName,
          projectId: exp.projectId,
          index: exp.index,
          total: exp.total,
          quality: exp.quality,
          shortId: exp.shortId,
          createdAt: Date.now()
        };
        await persistState();
      }

      const targetFilename = buildOrganizedFilename(downloadItem, exp);
      suggest({
        filename: targetFilename,
        conflictAction: 'uniquify'
      });
    } catch (err) {
      console.warn('[GFH-BG] onDeterminingFilename fallback:', err);
      try {
        suggest();
      } catch (_) {}
    }
  })();

  return true;
});

// Download progress & completion hook
chrome.downloads.onChanged.addListener(async (delta) => {
  await hydrateState();
  const tracked = trackedDownloads[delta.id];
  if (!tracked) return;

  if (delta.filename && delta.filename.current) {
    await notifyTab(tracked.tabId, {
      type: 'DOWNLOAD_FILENAME',
      requestId: tracked.requestId,
      downloadId: delta.id,
      filename: delta.filename.current
    });
  }

  if (delta.state && delta.state.current === 'complete') {
    let finalInfo = null;
    try {
      const results = await chrome.downloads.search({ id: delta.id });
      finalInfo = results[0] || null;
    } catch (_) {}

    await notifyTab(tracked.tabId, {
      type: 'DOWNLOAD_COMPLETE',
      requestId: tracked.requestId,
      downloadId: delta.id,
      filename: finalInfo?.filename || '',
      fileSize: finalInfo?.fileSize || 0
    });

    delete trackedDownloads[delta.id];
    const currentExp = activeExpectations[tracked.tabId];
    if (currentExp && currentExp.requestId === tracked.requestId) {
      delete activeExpectations[tracked.tabId];
    }
    await persistState();
    return;
  }

  if (delta.state && delta.state.current === 'interrupted') {
    await notifyTab(tracked.tabId, {
      type: 'DOWNLOAD_INTERRUPTED',
      requestId: tracked.requestId,
      downloadId: delta.id,
      error: delta.error?.current || 'INTERRUPTED'
    });

    delete trackedDownloads[delta.id];
    const currentExp = activeExpectations[tracked.tabId];
    if (currentExp && currentExp.requestId === tracked.requestId) {
      delete activeExpectations[tracked.tabId];
    }
    await persistState();
  }
});

// Clean up when a tab closes
chrome.tabs.onRemoved.addListener(async (tabId) => {
  tabPorts.delete(tabId);
  await hydrateState();
  if (activeExpectations[tabId]) {
    delete activeExpectations[tabId];
    await persistState();
  }
});

// Hydrate immediately on startup
hydrateState();
