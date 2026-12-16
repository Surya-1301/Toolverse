// Toolverse Chrome Extension - Background Service Worker

const BACKEND_BASE = "https://toolverse-backend.centralindia.cloudapp.azure.com";
const TOOLVERSE_WEB = "https://toolversee.site";

function getYouTubeId(url) {
  if (!url) return null;
  const m = url.match(/(?:watch\?v=|youtu\.be\/|shorts\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

function detectMediaRoute(url) {
  try {
    const host = new URL(String(url || "").trim()).hostname.toLowerCase();
    if (host === "music.youtube.com") return "music-downloader";
    if (host.includes("youtube.com") || host === "youtu.be") return "youtube-downloader";
    if (
      host.includes("instagram.com") ||
      host === "instagr.am" ||
      host.includes("facebook.com") ||
      host === "fb.watch" ||
      host === "fb.com" ||
      host.endsWith(".fb.com")
    ) {
      return "fb-ig-downloader";
    }
    if (host.includes("tiktok.com")) return "tiktok-downloader";
    if (host === "x.com" || host.endsWith(".x.com") || host.includes("twitter.com") || host === "t.co") {
      return "twitter-downloader";
    }
    if (
      host.includes("spotify.com") ||
      host.includes("music.apple.com") ||
      host.includes("music.amazon.") ||
      host.includes("tidal.com") ||
      host.includes("deezer.com") ||
      host.includes("shazam.com") ||
      host.includes("gaana.com") ||
      host.includes("jiosaavn.com") ||
      host.includes("saavn.com") ||
      host.includes("soundcloud.com") ||
      host.includes("bandcamp.com")
    ) {
      return "music-downloader";
    }
    if (
      host.includes("linkedin.com") ||
      host === "lnkd.in" ||
      host.includes("pinterest.") ||
      host === "pin.it" ||
      host.includes("threads.net") ||
      host.includes("threads.com") ||
      host.includes("twitch.tv") ||
      host.includes("vimeo.com") ||
      host.includes("dailymotion.com") ||
      host === "dai.ly" ||
      host.includes("snapchat.com") ||
      host.includes("sharechat.com") ||
      host.includes("mojapp.in") ||
      host.includes("reddit.com") ||
      host === "redd.it" ||
      host === "v.redd.it" ||
      host.includes("bilibili.com") ||
      host.includes("rumble.com") ||
      host.includes("streamable.com")
    ) {
      return "video-downloader";
    }
    return null;
  } catch {
    return null;
  }
}

let contextMenuSetupPromise = null;

// Setup Right-Click Context Menu (single auto-detect action)
function setupContextMenu() {
  if (contextMenuSetupPromise) return contextMenuSetupPromise;
  contextMenuSetupPromise = new Promise((resolve) => {
    chrome.contextMenus.removeAll(() => {
      void chrome.runtime.lastError;
      chrome.contextMenus.create(
        {
          id: "toolverse-auto-download",
          title: "⚡ Download with Toolverse",
          contexts: ["page", "link", "video", "audio", "image"],
        },
        () => {
          void chrome.runtime.lastError;
          contextMenuSetupPromise = null;
          resolve();
        },
      );
    });
  });
  return contextMenuSetupPromise;
}

const pendingFilenamesByUrl = new Map(); // blobUrl -> safeFilename

chrome.downloads.onDeterminingFilename?.addListener((item, suggest) => {
  const desired = pendingFilenamesByUrl.get(item.url);
  if (desired) {
    pendingFilenamesByUrl.delete(item.url);
    suggest({ filename: desired, conflictAction: "uniquify" });
  }
});

chrome.runtime.onInstalled.addListener(() => {
  setupContextMenu();
});

chrome.runtime.onStartup.addListener(() => {
  setupContextMenu();
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === "offscreen-keepalive") {
    port.onMessage.addListener(() => {});
  }
});

let offscreenReadyPromise = null;

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument?.()) return;
  if (!offscreenReadyPromise) {
    offscreenReadyPromise = chrome.offscreen
      .createDocument({
        url: "offscreen.html",
        reasons: ["BLOBS"],
        justification: "Download and stage files inside the extension before saving to Downloads.",
      })
      .finally(() => {
        offscreenReadyPromise = null;
      });
  }
  await offscreenReadyPromise;
}

async function getExtDownloads() {
  const res = await chrome.storage.local.get("extDownloads");
  return Array.isArray(res.extDownloads) ? res.extDownloads : [];
}

async function setExtDownloads(list) {
  await chrome.storage.local.set({ extDownloads: list.slice(0, 100) });
  updateDownloadBadgeFromList(list);
}

function updateDownloadBadgeFromList(list) {
  const active = (list || []).filter((d) => d.state === "downloading" || d.state === "saving");
  if (!active.length) {
    chrome.action.setBadgeText({ text: "" });
    return;
  }
  const d = active[0];
  const pct = d.totalBytes > 0 ? Math.min(99, Math.round((d.receivedBytes / d.totalBytes) * 100)) : 0;
  chrome.action.setBadgeBackgroundColor({ color: "#10b981" });
  chrome.action.setBadgeText({ text: d.state === "saving" ? "99%" : d.totalBytes > 0 ? `${pct}%` : "↓" });
}

function sanitizeDownloadFilename(name) {
  if (!name) return "";
  return (
    String(name)
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
      .replace(/^[\s.]+|[\s.]+$/g, "")
      .slice(0, 180) || ""
  );
}

const trackedNativeDownloads = new Map(); // downloadId -> { id, timer, lastBytes, lastTime }

function stopTrackingNativeDownload(downloadId) {
  const entry = trackedNativeDownloads.get(downloadId);
  if (entry?.timer) clearInterval(entry.timer);
  trackedNativeDownloads.delete(downloadId);
}

function trackNativeDownload(id, downloadId) {
  stopTrackingNativeDownload(downloadId);
  const state = { id, timer: null, lastBytes: 0, lastTime: Date.now() };
  const poll = () => {
    chrome.downloads.search({ id: downloadId }, async (items) => {
      if (chrome.runtime.lastError || !items || !items[0]) {
        stopTrackingNativeDownload(downloadId);
        return;
      }
      const item = items[0];
      const now = Date.now();
      const dt = (now - state.lastTime) / 1000;
      const receivedBytes = item.bytesReceived || 0;
      const totalBytes = item.totalBytes > 0 ? item.totalBytes : 0;
      const speedBps =
        item.state === "in_progress" && !item.paused && dt > 0
          ? Math.max(0, Math.round((receivedBytes - state.lastBytes) / dt))
          : 0;
      state.lastBytes = receivedBytes;
      state.lastTime = now;

      const baseName = item.filename ? item.filename.split(/[\\/]/).pop() : "";
      const mappedState =
        item.state === "complete"
          ? "complete"
          : item.state === "interrupted"
          ? item.error === "USER_CANCELED"
            ? "canceled"
            : "error"
          : item.paused
          ? "paused"
          : "downloading";

      const list = await getExtDownloads();
      const idx = list.findIndex((d) => d.id === id);
      if (idx >= 0) {
        list[idx] = {
          ...list[idx],
          downloadId,
          ...(baseName ? { filename: baseName } : {}),
          receivedBytes,
          totalBytes,
          speedBps,
          state: mappedState,
          ...(mappedState === "error" ? { error: item.error || "Download failed" } : {}),
          lastUpdatedAt: now,
        };
        await setExtDownloads(list);
      }

      if (mappedState === "complete" || mappedState === "canceled" || mappedState === "error") {
        stopTrackingNativeDownload(downloadId);
      }
    });
  };

  state.timer = setInterval(poll, 500);
  trackedNativeDownloads.set(downloadId, state);
  poll();
}

async function startExtensionDownload(opts) {
  const id = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const safeFilename = sanitizeDownloadFilename(opts.filename);
  const initialFilename =
    safeFilename || opts.url.split("/").pop()?.split("?")[0] || "Downloading...";

  try {
    chrome.downloads.setUiOptions?.({ enabled: false }, () => void chrome.runtime.lastError);
  } catch {}

  const downloadOpts = {
    url: opts.url,
    conflictAction: "uniquify",
    saveAs: Boolean(opts.saveAs),
    ...(safeFilename ? { filename: safeFilename } : {}),
  };

  return new Promise((resolve) => {
    chrome.downloads.download(downloadOpts, async (downloadId) => {
      if (chrome.runtime.lastError || !downloadId) {
        const errMsg = chrome.runtime.lastError?.message || "Download canceled";
        resolve({ success: false, error: errMsg });
        return;
      }

      const initialJob = {
        id,
        downloadId,
        url: opts.url,
        filename: initialFilename,
        totalBytes: 0,
        receivedBytes: 0,
        speedBps: 0,
        state: "downloading",
        startTime: Date.now(),
      };
      const list = await getExtDownloads();
      await setExtDownloads([initialJob, ...list]);
      trackNativeDownload(id, downloadId);
      resolve({ success: true, id, downloadId });
    });
  });
}

async function resolveAndDownloadInBackground(url) {
  try {
    const controller = new AbortController();
    const res = await fetch(url, { signal: controller.signal });
    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    const contentDisp = (res.headers.get("content-disposition") || "").toLowerCase();

    if (
      contentDisp.includes("attachment") ||
      (contentType && !contentType.includes("text/html") && !contentType.includes("application/xhtml"))
    ) {
      controller.abort();
      startExtensionDownload({ url: res.url || url, saveAs: false });
      return;
    }

    const html = await res.text();
    const baseUrl = res.url || url;

    // 1. Check <meta http-equiv="refresh" content="...;url=...">
    const refreshMatch = html.match(/<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["'][^"']*url=([^"'\s>]+)/i);
    if (refreshMatch && refreshMatch[1]) {
      const nextUrl = new URL(refreshMatch[1].trim(), baseUrl).toString();
      startExtensionDownload({ url: nextUrl, saveAs: false });
      return;
    }

    // 2. Check direct file links (<a href="...mkv/mp4/zip/pdf...">)
    const fileExtRe = /\.(mkv|mp4|webm|mov|avi|flv|mp3|m4a|wav|flac|zip|rar|7z|tar|gz|pdf|apk|dmg|exe|msi|iso|csv|docx?|xlsx?|pptx?)(\?|$)/i;
    const hrefMatches = [...html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
    for (const m of hrefMatches) {
      try {
        const absUrl = new URL(m[1], baseUrl).toString();
        if (fileExtRe.test(absUrl)) {
          startExtensionDownload({ url: absUrl, saveAs: false });
          return;
        }
      } catch {
        /* ignore invalid URL */
      }
    }

    startExtensionDownload({ url: baseUrl, saveAs: false });
  } catch {
    startExtensionDownload({ url, saveAs: false });
  }
}

// Handle Context Menu Clicks
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== "toolverse-auto-download") return;

  const targetUrl = info.linkUrl || info.srcUrl || info.pageUrl || tab?.url;
  if (!targetUrl) return;

  // Direct media/image element or non-YT/IG link: auto-resolve & download directly
  if (info.srcUrl && !/youtube\.com|youtu\.be|instagram\.com/i.test(info.srcUrl)) {
    startExtensionDownload({ url: info.srcUrl, saveAs: false });
    return;
  }

  const mediaRoute = detectMediaRoute(targetUrl);
  if (mediaRoute) {
    const encoded = encodeURIComponent(targetUrl);
    chrome.tabs.create({ url: `${TOOLVERSE_WEB}/${mediaRoute}/?url=${encoded}` });
    return;
  }

  resolveAndDownloadInBackground(targetUrl);
});

// Listen for messages from popup, offscreen, or content scripts
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "startOffscreenDownload") {
    startExtensionDownload({ url: request.url, filename: request.filename, saveAs: false }).then((result) => {
      sendResponse(result);
    });
    return true;
  }

  if (request.action === "pauseOffscreenDownload") {
    getExtDownloads().then(async (list) => {
      const idx = list.findIndex((d) => d.id === request.id);
      if (idx >= 0) {
        const item = list[idx];
        if (item.downloadId) {
          chrome.downloads.pause(item.downloadId, () => void chrome.runtime.lastError);
        } else {
          chrome.runtime.sendMessage({ action: "offscreenPauseDownload", id: request.id }).catch(() => {});
        }
        list[idx] = { ...item, state: "paused", speedBps: 0 };
        await setExtDownloads(list);
      }
      sendResponse({ success: true });
    });
    return true;
  }

  if (request.action === "resumeOffscreenDownload") {
    getExtDownloads().then(async (list) => {
      const idx = list.findIndex((d) => d.id === request.id);
      if (idx < 0) {
        sendResponse({ success: false });
        return;
      }
      const item = list[idx];
      if (item.downloadId) {
        chrome.downloads.resume(item.downloadId, () => void chrome.runtime.lastError);
        list[idx] = { ...item, state: "downloading", speedBps: 0 };
        await setExtDownloads(list);
        trackNativeDownload(item.id, item.downloadId);
        sendResponse({ success: true });
        return;
      }
      list[idx] = { ...item, state: "downloading", speedBps: 0 };
      await setExtDownloads(list);
      await ensureOffscreen();
      chrome.runtime.sendMessage({
        action: "offscreenStartDownload",
        id: item.id,
        url: item.url,
        filename: item.filename || null,
        resumeFromBytes: item.receivedBytes || 0,
      });
      sendResponse({ success: true });
    });
    return true;
  }

  if (request.action === "cancelOffscreenDownload") {
    getExtDownloads().then(async (list) => {
      const idx = list.findIndex((d) => d.id === request.id);
      if (idx >= 0) {
        const item = list[idx];
        if (item.downloadId) {
          chrome.downloads.cancel(item.downloadId, () => void chrome.runtime.lastError);
          stopTrackingNativeDownload(item.downloadId);
        } else {
          chrome.runtime.sendMessage({ action: "offscreenCancelDownload", id: request.id }).catch(() => {});
        }
        list[idx] = { ...item, state: "canceled", speedBps: 0 };
        await setExtDownloads(list);
      }
      sendResponse({ success: true });
    });
    return true;
  }

  if (request.action === "removeExtDownload") {
    getExtDownloads().then(async (list) => {
      await setExtDownloads(list.filter((d) => d.id !== request.id));
      sendResponse({ success: true });
    });
    return true;
  }

  if (request.action === "clearCompletedDownloads") {
    getExtDownloads().then(async (list) => {
      await setExtDownloads(
        list.filter((d) => d.state === "downloading" || d.state === "saving" || d.state === "paused"),
      );
      sendResponse({ success: true });
    });
    return true;
  }

  if (request.action === "showExtDownload" && request.downloadId) {
    chrome.downloads.search({ id: request.downloadId }, (items) => {
      if (items && items[0] && items[0].exists) {
        chrome.downloads.show(request.downloadId);
      } else {
        chrome.downloads.showDefaultFolder();
      }
      sendResponse({ success: true });
    });
    return true;
  }

  if (request.action === "offscreenProgress") {
    getExtDownloads().then(async (list) => {
      const idx = list.findIndex((d) => d.id === request.id);
      if (idx >= 0) {
        list[idx] = { ...list[idx], ...request.patch };
      } else if (request.patch?.url) {
        list.unshift({ id: request.id, ...request.patch });
      }
      await setExtDownloads(list);
    });
    return false;
  }

  if (request.action === "offscreenSaveToDownloads") {
    try {
      chrome.downloads.setUiOptions?.({ enabled: true }, () => void chrome.runtime.lastError);
    } catch {}

    const safeFilename = String(request.filename || "toolverse_download")
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
      .replace(/^[\s.]+|[\s.]+$/g, "")
      .slice(0, 180) || "toolverse_download";

    const tryDownload = (saveAs) => {
      pendingFilenamesByUrl.set(request.blobUrl, safeFilename);
      chrome.downloads.download(
        {
          url: request.blobUrl,
          filename: safeFilename,
          conflictAction: "uniquify",
          saveAs,
        },
        (downloadId) => {
          if (chrome.runtime.lastError || !downloadId) {
            pendingFilenamesByUrl.delete(request.blobUrl);
            const errMsg = chrome.runtime.lastError?.message || "Save failed";
            if (!saveAs && /cancel/i.test(errMsg)) {
              tryDownload(false);
              return;
            }
            sendResponse({ success: false, error: errMsg });
            return;
          }
          const onChanged = (delta) => {
            if (delta.id === downloadId && delta.state?.current === "complete") {
              chrome.downloads.onChanged.removeListener(onChanged);
              pendingFilenamesByUrl.delete(request.blobUrl);
              sendResponse({ success: true, downloadId });
            } else if (delta.id === downloadId && delta.state?.current === "interrupted") {
              chrome.downloads.onChanged.removeListener(onChanged);
              pendingFilenamesByUrl.delete(request.blobUrl);
              const errCode = delta.error?.current || "Save interrupted";
              if (!saveAs && errCode === "USER_CANCELED") {
                tryDownload(false);
                return;
              }
              sendResponse({ success: false, error: errCode });
            }
          };
          chrome.downloads.onChanged.addListener(onChanged);
        }
      );
    };

    tryDownload(false);
    return true;
  }

  if (request.action === "downloadMedia") {
    startExtensionDownload({
      url: request.url,
      filename: request.filename || "toolverse_download.mp4",
      saveAs: false,
    }).then((result) => {
      sendResponse(result);
    });
    return true; // Keep message channel open for async response
  }

  if (request.action === "downloadThumbnail" && request.videoId) {
    startExtensionDownload({
      url: `https://i.ytimg.com/vi/${request.videoId}/maxresdefault.jpg`,
      filename: `youtube_thumb_${request.videoId}.jpg`,
      saveAs: false,
    }).then((result) => {
      sendResponse(result);
    });
    return true;
  }
});
