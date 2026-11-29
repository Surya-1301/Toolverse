// Toolverse Chrome Extension - Background Service Worker

const BACKEND_BASE = "https://toolverse-backend.centralindia.cloudapp.azure.com";
const TOOLVERSE_WEB = "https://toolversee.pages.dev";

function getYouTubeId(url) {
  if (!url) return null;
  const m = url.match(/(?:watch\?v=|youtu\.be\/|shorts\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

// Setup Right-Click Context Menu (single auto-detect action)
function setupContextMenu() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "toolverse-auto-download",
      title: "⚡ Download with Toolverse",
      contexts: ["page", "link", "video", "audio", "image"],
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  setupContextMenu();
});

chrome.runtime.onStartup.addListener(() => {
  setupContextMenu();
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
  await chrome.storage.local.set({ extDownloads: list.slice(0, 15) });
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

async function startExtensionDownload(opts) {
  const id = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const initialJob = {
    id,
    url: opts.url,
    filename: opts.filename || opts.url.split("/").pop()?.split("?")[0] || "Downloading...",
    totalBytes: 0,
    receivedBytes: 0,
    speedBps: 0,
    state: "downloading",
    startTime: Date.now(),
  };
  const list = await getExtDownloads();
  await setExtDownloads([initialJob, ...list]);
  await ensureOffscreen();
  chrome.runtime.sendMessage({
    action: "offscreenStartDownload",
    id,
    url: opts.url,
    filename: opts.filename || null,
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

  const ytId = getYouTubeId(targetUrl);
  const isIg = /instagram\.com/i.test(targetUrl);

  if (ytId || isIg) {
    const webTargetPage = isIg ? "instagram-reels-downloader" : "youtube-downloader";
    const encoded = encodeURIComponent(targetUrl);
    chrome.tabs.create({ url: `${TOOLVERSE_WEB}/${webTargetPage}?url=${encoded}` });
    return;
  }

  resolveAndDownloadInBackground(targetUrl);
});

// Listen for messages from popup, offscreen, or content scripts
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "startOffscreenDownload") {
    startExtensionDownload({ url: request.url, filename: request.filename }).then(() => {
      sendResponse({ success: true });
    });
    return true;
  }

  if (request.action === "cancelOffscreenDownload") {
    chrome.runtime.sendMessage({ action: "offscreenCancelDownload", id: request.id }).catch(() => {});
    sendResponse({ success: true });
    return true;
  }

  if (request.action === "removeExtDownload") {
    getExtDownloads().then(async (list) => {
      await setExtDownloads(list.filter((d) => d.id !== request.id));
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
      chrome.downloads.setUiOptions?.({ enabled: false }, () => void chrome.runtime.lastError);
    } catch {}
    chrome.downloads.download(
      { url: request.blobUrl, filename: request.filename || "download", saveAs: false },
      (downloadId) => {
        if (chrome.runtime.lastError || !downloadId) {
          sendResponse({ success: false, error: chrome.runtime.lastError?.message || "Save failed" });
          return;
        }
        const onChanged = (delta) => {
          if (delta.id === downloadId && delta.state?.current === "complete") {
            chrome.downloads.onChanged.removeListener(onChanged);
            sendResponse({ success: true, downloadId });
          } else if (delta.id === downloadId && delta.state?.current === "interrupted") {
            chrome.downloads.onChanged.removeListener(onChanged);
            sendResponse({ success: false, error: delta.error?.current || "Save interrupted" });
          }
        };
        chrome.downloads.onChanged.addListener(onChanged);
      }
    );
    return true;
  }

  if (request.action === "downloadMedia") {
    chrome.downloads.download(
      {
        url: request.url,
        filename: request.filename || "toolverse_download.mp4",
        saveAs: true,
      },
      (downloadId) => {
        if (chrome.runtime.lastError) {
          sendResponse({ success: false, error: chrome.runtime.lastError.message });
        } else {
          sendResponse({ success: true, downloadId });
        }
      }
    );
    return true; // Keep message channel open for async response
  }

  if (request.action === "downloadThumbnail" && request.videoId) {
    chrome.downloads.download({
      url: `https://i.ytimg.com/vi/${request.videoId}/maxresdefault.jpg`,
      filename: `youtube_thumb_${request.videoId}.jpg`,
      saveAs: true,
    });
    sendResponse({ success: true });
    return true;
  }
});
