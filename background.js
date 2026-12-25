// Google Flow 1080p Batch Downloader - Background Service Worker (MV3)

const SESSION_KEY_EXPECTATIONS = 'gfh_active_expectations';
const SESSION_KEY_TRACKED = 'gfh_tracked_downloads';
const SESSION_KEY_CLAIMED = 'gfh_claimed_downloads';
const SESSION_KEY_BATCHES = 'gfh_batch_assets';
const EXPECTATION_MAX_AGE_MS = 15 * 60 * 1000; // 15 minutes
const HISTORY_MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2 hours
const MIN_DUPLICATE_FILE_BYTES = 100_000;

// In-memory caches synchronized with chrome.storage.session
let activeExpectations = {};   // { [tabId]: Expectation }
let trackedDownloads = {};     // { [downloadId]: TrackedDownload }
let claimedDownloads = {};     // { [downloadId]: { requestId, batchId, videoId, index, duplicate, claimedAt } }
let batchCompletedAssets = {}; // { [batchId]: { createdAt, urls: { [normUrl]: { videoId, index } }, files: { [sig]: { videoId, index } } } }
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
        SESSION_KEY_TRACKED,
        SESSION_KEY_CLAIMED,
        SESSION_KEY_BATCHES
      ]);
      activeExpectations = data[SESSION_KEY_EXPECTATIONS] || {};
      trackedDownloads = data[SESSION_KEY_TRACKED] || {};
      claimedDownloads = data[SESSION_KEY_CLAIMED] || {};
      batchCompletedAssets = data[SESSION_KEY_BATCHES] || {};
      pruneExpiredState();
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
  pruneExpiredState();
  try {
    await chrome.storage.session.set({
      [SESSION_KEY_EXPECTATIONS]: activeExpectations,
      [SESSION_KEY_TRACKED]: trackedDownloads,
      [SESSION_KEY_CLAIMED]: claimedDownloads,
      [SESSION_KEY_BATCHES]: batchCompletedAssets
    });
  } catch (err) {
    console.warn('[GFH-BG] Failed to persist session state:', err);
  }
}

function pruneExpiredState() {
  const now = Date.now();
  for (const [tabId, exp] of Object.entries(activeExpectations)) {
    if (!exp || now - (exp.createdAt || 0) > EXPECTATION_MAX_AGE_MS) {
      delete activeExpectations[tabId];
    }
  }
  for (const [dlId, info] of Object.entries(claimedDownloads)) {
    if (!info || now - (info.claimedAt || 0) > HISTORY_MAX_AGE_MS) {
      delete claimedDownloads[dlId];
    }
  }
  for (const [batchId, batch] of Object.entries(batchCompletedAssets)) {
    if (!batch || now - (batch.createdAt || 0) > HISTORY_MAX_AGE_MS) {
      delete batchCompletedAssets[batchId];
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

function normalizeDownloadUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  const lower = trimmed.toLowerCase();
  // Never treat ephemeral blob:/data: URLs as cross-video duplicate keys
  if (!lower.startsWith('http://') && !lower.startsWith('https://')) {
    return '';
  }
  try {
    const u = new URL(trimmed);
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
    if (u.pathname.length <= 1 && !kept.length) return '';
    return `${u.origin}${u.pathname}${kept.length ? '?' + kept.join('&') : ''}`;
  } catch (_) {
    return '';
  }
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
    url.includes('googlevideo.com') ||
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

function ensureBatchBucket(batchId) {
  if (!batchId) return null;
  if (!batchCompletedAssets[batchId]) {
    batchCompletedAssets[batchId] = {
      createdAt: Date.now(),
      urls: {},
      files: {}
    };
  }
  return batchCompletedAssets[batchId];
}

function findDuplicateInBatch(batchId, videoId, { normUrl = '', origBase = '', bytes = 0 } = {}) {
  if (!batchId || !videoId) return null;
  const batch = batchCompletedAssets[batchId];
  if (!batch) return null;

  if (normUrl && batch.urls[normUrl] && batch.urls[normUrl].videoId !== videoId) {
    return { reason: 'url', ...batch.urls[normUrl] };
  }

  if (origBase && bytes >= MIN_DUPLICATE_FILE_BYTES) {
    const fileSig = `${origBase}::${bytes}`;
    if (batch.files[fileSig] && batch.files[fileSig].videoId !== videoId) {
      return { reason: 'file', ...batch.files[fileSig] };
    }
  }

  return null;
}

function recordCompletedAsset(batchId, videoId, index, { normUrl = '', origBase = '', bytes = 0 } = {}) {
  if (!batchId || !videoId) return;
  const batch = ensureBatchBucket(batchId);
  if (!batch) return;

  if (normUrl) {
    batch.urls[normUrl] = { videoId, index: index || 0 };
  }
  if (origBase && bytes >= MIN_DUPLICATE_FILE_BYTES) {
    batch.files[`${origBase}::${bytes}`] = { videoId, index: index || 0 };
  }
}

function isDownloadTooOldForExpectation(downloadItem, exp) {
  if (!exp || !exp.armedAt || !downloadItem?.startTime) return false;
  const startMs = Date.parse(downloadItem.startTime);
  if (Number.isNaN(startMs)) return false;
  // Allow 1s clock skew, reject downloads that clearly started before this expectation was armed
  return startMs < exp.armedAt - 1000;
}

function findMatchingExpectation(downloadItem, allowAlreadyClaimedId = null) {
  pruneExpiredState();
  const entries = Object.values(activeExpectations);
  if (!entries.length) return null;

  // If this downloadId is already claimed by an expectation, return that exact one
  if (allowAlreadyClaimedId != null) {
    const exact = entries.find((e) => e.claimedDownloadId === allowAlreadyClaimedId);
    if (exact) return exact;
  }

  // Never re-match a download ID already claimed or rejected as duplicate by another expectation
  const priorClaim = claimedDownloads[downloadItem.id];
  if (priorClaim) {
    if (priorClaim.duplicate) return null;
    const owner = entries.find((e) => e.requestId === priorClaim.requestId);
    return owner || null;
  }

  if (!isLikelyFlowDownload(downloadItem)) return null;

  // Prefer unclaimed expectations that were armed BEFORE this download started
  const candidates = entries
    .filter((e) => {
      if (e.claimedDownloadId != null && e.claimedDownloadId !== allowAlreadyClaimedId) return false;
      if (Array.isArray(e.existingDownloadIds) && e.existingDownloadIds.includes(downloadItem.id)) return false;
      if (isDownloadTooOldForExpectation(downloadItem, e)) return false;
      return true;
    })
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  return candidates[0] || null;
}

async function getRecentDownloadIdsSnapshot() {
  try {
    const recent = await chrome.downloads.search({
      orderBy: ['-startTime'],
      limit: 20
    });
    return recent.map((it) => it.id);
  } catch (_) {
    return [];
  }
}

async function handleExpectDownload(tabId, msg) {
  const existingDownloadIds = await getRecentDownloadIdsSnapshot();
  const now = Date.now();
  if (msg.batchId) {
    ensureBatchBucket(msg.batchId);
  }
  activeExpectations[tabId] = {
    tabId,
    requestId: msg.requestId,
    batchId: msg.batchId || '',
    videoId: msg.videoId || '',
    shortId: msg.shortId || '',
    index: msg.index || 1,
    total: msg.total || 1,
    quality: msg.quality || '1080p',
    projectName: msg.projectName || '',
    projectId: msg.projectId || '',
    organizeFolder: msg.organizeFolder !== false,
    folderRoot: msg.folderRoot || 'GoogleFlow',
    createdAt: now,
    armedAt: now,
    existingDownloadIds,
    claimedDownloadId: null
  };
  await persistState();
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

async function rejectDuplicateDownload(downloadItem, exp, dupInfo) {
  const dlId = downloadItem.id;
  // Release claim on active expectation if onCreated claimed it before onDeterminingFilename saw origBase+totalBytes
  const activeExp = activeExpectations[exp.tabId];
  if (activeExp && activeExp.claimedDownloadId === dlId) {
    activeExp.claimedDownloadId = null;
  }
  delete trackedDownloads[dlId];
  claimedDownloads[dlId] = {
    requestId: exp.requestId,
    batchId: exp.batchId || '',
    videoId: exp.videoId || '',
    index: exp.index || 0,
    duplicate: true,
    duplicateOfIndex: dupInfo.index || 0,
    reason: dupInfo.reason || 'duplicate',
    claimedAt: Date.now()
  };
  await persistState();

  try {
    await chrome.downloads.cancel(dlId);
  } catch (_) {}

  await notifyTab(exp.tabId, {
    type: 'DOWNLOAD_DUPLICATE_DETECTED',
    requestId: exp.requestId,
    downloadId: dlId,
    duplicateOfIndex: dupInfo.index || 0,
    duplicateOfVideoId: dupInfo.videoId || '',
    reason: dupInfo.reason || 'duplicate'
  });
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

    if (msg.type === 'BATCH_START') {
      if (msg.batchId) {
        batchCompletedAssets[msg.batchId] = {
          createdAt: Date.now(),
          urls: {},
          files: {}
        };
        await persistState();
      }
      return;
    }

    if (msg.type === 'BATCH_END') {
      // Keep batch assets briefly in case a late stray download arrives right after queue ends
      return;
    }

    if (msg.type === 'EXPECT_DOWNLOAD') {
      await handleExpectDownload(tabId, msg);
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

  if (msg.type === 'BATCH_START') {
    (async () => {
      await hydrateState();
      if (msg.batchId) {
        batchCompletedAssets[msg.batchId] = {
          createdAt: Date.now(),
          urls: {},
          files: {}
        };
        await persistState();
      }
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (msg.type === 'BATCH_END') {
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === 'EXPECT_DOWNLOAD') {
    (async () => {
      await hydrateState();
      const tabId = sender.tab?.id;
      if (tabId == null) {
        sendResponse({ ok: false });
        return;
      }
      await handleExpectDownload(tabId, msg);
      sendResponse({ ok: true, requestId: msg.requestId });
    })();
    return true;
  }

  if (msg.type === 'CHECK_DOWNLOAD_STATUS') {
    (async () => {
      await hydrateState();
      const tabId = sender.tab?.id;
      const since = msg.since || (Date.now() - 5 * 60 * 1000);
      const currentExp = tabId != null ? activeExpectations[tabId] : null;
      try {
        // 1. Direct lookup if content script already knows the exact downloadId
        if (msg.downloadId != null) {
          const direct = await chrome.downloads.search({ id: msg.downloadId });
          const item = direct[0] || null;
          const claim = item ? claimedDownloads[item.id] : null;
          if (item && !claim?.duplicate && (!claim || claim.requestId === msg.requestId)) {
            if (item.state === 'complete' && msg.batchId && msg.videoId) {
              const tracked = trackedDownloads[item.id];
              recordCompletedAsset(msg.batchId, msg.videoId, msg.index || 0, {
                normUrl: normalizeDownloadUrl(item.finalUrl || item.url || tracked?.normUrl || ''),
                origBase: tracked?.origBase || '',
                bytes: item.fileSize || item.totalBytes || 0
              });
              await persistState();
            }
            sendResponse({ ok: true, download: item, tabId });
            return;
          }
        }

        const items = await chrome.downloads.search({
          startedAfter: new Date(since).toISOString(),
          orderBy: ['-startTime'],
          limit: 15
        });

        // 2. Prefer an item explicitly owned by this exact requestId
        let match = items.find((it) => {
          const tracked = trackedDownloads[it.id];
          if (tracked && tracked.requestId === msg.requestId) return true;
          const claim = claimedDownloads[it.id];
          if (claim && !claim.duplicate && claim.requestId === msg.requestId) return true;
          return false;
        });

        // 3. Fallback to an unclaimed Flow download, strictly rejecting items owned by other requests or duplicates
        if (!match) {
          match = items.find((it) => {
            const tracked = trackedDownloads[it.id];
            if (tracked && tracked.requestId !== msg.requestId) return false;
            const claim = claimedDownloads[it.id];
            if (claim && claim.requestId !== msg.requestId) return false;
            if (claim?.duplicate) return false;
            if (currentExp && Array.isArray(currentExp.existingDownloadIds) && currentExp.existingDownloadIds.includes(it.id)) {
              return false;
            }
            if (!isLikelyFlowDownload(it)) return false;

            const normUrl = normalizeDownloadUrl(it.finalUrl || it.url || '');
            const origBase = extractBaseName(it.filename || '').toLowerCase();
            const bytes = it.fileSize || it.totalBytes || 0;
            if (msg.batchId && msg.videoId && findDuplicateInBatch(msg.batchId, msg.videoId, { normUrl, origBase, bytes })) {
              return false;
            }
            return true;
          });

          // Claim this fallback match immediately so no future request can ever re-match it
          if (match) {
            claimedDownloads[match.id] = {
              requestId: msg.requestId,
              batchId: msg.batchId || '',
              videoId: msg.videoId || '',
              index: msg.index || 0,
              duplicate: false,
              claimedAt: Date.now()
            };
            if (match.state === 'complete' && msg.batchId && msg.videoId) {
              recordCompletedAsset(msg.batchId, msg.videoId, msg.index || 0, {
                normUrl: normalizeDownloadUrl(match.finalUrl || match.url || ''),
                origBase: extractBaseName(match.filename || '').toLowerCase(),
                bytes: match.fileSize || match.totalBytes || 0
              });
            }
            await persistState();
          }
        }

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
  if (claimedDownloads[downloadItem.id]?.duplicate) return;

  const exp = findMatchingExpectation(downloadItem, downloadItem.id);
  if (!exp) return;

  const normUrl = normalizeDownloadUrl(downloadItem.finalUrl || downloadItem.url || '');
  const origBase = extractBaseName(downloadItem.filename || '').toLowerCase();
  const bytes = downloadItem.totalBytes > 0 ? downloadItem.totalBytes : 0;

  // Guard against stale/duplicate download stream from an earlier video in the same batch
  const dup = findDuplicateInBatch(exp.batchId, exp.videoId, { normUrl, origBase, bytes });
  if (dup) {
    await rejectDuplicateDownload(downloadItem, exp, dup);
    return;
  }

  exp.claimedDownloadId = downloadItem.id;
  const existingTracked = trackedDownloads[downloadItem.id];
  trackedDownloads[downloadItem.id] = {
    tabId: exp.tabId,
    requestId: exp.requestId,
    batchId: exp.batchId || '',
    videoId: exp.videoId,
    organizeFolder: exp.organizeFolder,
    folderRoot: exp.folderRoot,
    projectName: exp.projectName,
    projectId: exp.projectId,
    index: exp.index,
    total: exp.total,
    quality: exp.quality,
    shortId: exp.shortId,
    normUrl: normUrl || existingTracked?.normUrl || '',
    origBase: existingTracked?.origBase || origBase || '',
    createdAt: Date.now()
  };
  claimedDownloads[downloadItem.id] = {
    requestId: exp.requestId,
    batchId: exp.batchId || '',
    videoId: exp.videoId,
    index: exp.index || 0,
    duplicate: false,
    claimedAt: Date.now()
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
    !claimedDownloads[downloadItem.id] &&
    Object.keys(activeExpectations).length === 0
  ) {
    return false;
  }

  (async () => {
    try {
      await hydrateState();
      if (claimedDownloads[downloadItem.id]?.duplicate) {
        suggest();
        return;
      }

      const tracked = trackedDownloads[downloadItem.id];
      const exp = tracked || findMatchingExpectation(downloadItem, downloadItem.id);

      if (!exp) {
        suggest();
        return;
      }

      const normUrl = normalizeDownloadUrl(downloadItem.finalUrl || downloadItem.url || '') || tracked?.normUrl || '';
      const origBase = extractBaseName(downloadItem.filename || '').toLowerCase();
      const bytes = downloadItem.totalBytes > 0 ? downloadItem.totalBytes : 0;

      // Secondary duplicate check now that original suggested filename, finalUrl, and blob totalBytes are known
      const dup = findDuplicateInBatch(exp.batchId, exp.videoId, { normUrl, origBase, bytes });
      if (dup) {
        await rejectDuplicateDownload(downloadItem, exp, dup);
        try { suggest(); } catch (_) {}
        return;
      }

      // Claim if onDeterminingFilename fired before onCreated finished persisting
      if (!trackedDownloads[downloadItem.id]) {
        exp.claimedDownloadId = downloadItem.id;
        trackedDownloads[downloadItem.id] = {
          tabId: exp.tabId,
          requestId: exp.requestId,
          batchId: exp.batchId || '',
          videoId: exp.videoId,
          organizeFolder: exp.organizeFolder,
          folderRoot: exp.folderRoot,
          projectName: exp.projectName,
          projectId: exp.projectId,
          index: exp.index,
          total: exp.total,
          quality: exp.quality,
          shortId: exp.shortId,
          normUrl,
          origBase,
          createdAt: Date.now()
        };
        claimedDownloads[downloadItem.id] = {
          requestId: exp.requestId,
          batchId: exp.batchId || '',
          videoId: exp.videoId,
          index: exp.index || 0,
          duplicate: false,
          claimedAt: Date.now()
        };
        await persistState();
      } else {
        if (normUrl && !tracked.normUrl) tracked.normUrl = normUrl;
        if (origBase && !tracked.origBase) tracked.origBase = origBase;
        await persistState();
      }

      if (!exp.organizeFolder) {
        suggest();
        return;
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

    const finalNormUrl = normalizeDownloadUrl(finalInfo?.finalUrl || finalInfo?.url || '') || tracked.normUrl || '';
    const finalBytes = finalInfo?.fileSize || finalInfo?.totalBytes || 0;
    recordCompletedAsset(tracked.batchId, tracked.videoId, tracked.index, {
      normUrl: finalNormUrl,
      origBase: tracked.origBase || '',
      bytes: finalBytes
    });

    await notifyTab(tracked.tabId, {
      type: 'DOWNLOAD_COMPLETE',
      requestId: tracked.requestId,
      downloadId: delta.id,
      filename: finalInfo?.filename || '',
      fileSize: finalBytes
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
