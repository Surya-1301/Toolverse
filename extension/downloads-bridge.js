// Bridges Toolverse extension download history to /downloads web page
(function () {
  const ALLOWED_PATH = /^\/downloads(?:\/|$)/i;
  if (!ALLOWED_PATH.test(window.location.pathname)) return;

  function pushDownloads() {
    chrome.storage.local.get("extDownloads", (res) => {
      const list = Array.isArray(res?.extDownloads) ? res.extDownloads : [];
      window.postMessage(
        { source: "toolverse-ext", type: "DOWNLOADS_UPDATE", downloads: list },
        "*",
      );
    });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.extDownloads) {
      const list = Array.isArray(changes.extDownloads.newValue)
        ? changes.extDownloads.newValue
        : [];
      window.postMessage(
        { source: "toolverse-ext", type: "DOWNLOADS_UPDATE", downloads: list },
        "*",
      );
    }
  });

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.source !== "toolverse-page" || msg.type !== "DOWNLOADS_ACTION") {
      return;
    }

    if (msg.action === "refresh") {
      pushDownloads();
    } else if (msg.action === "start" && msg.url) {
      chrome.runtime.sendMessage(
        { action: "startOffscreenDownload", url: msg.url, filename: msg.filename || null },
        pushDownloads,
      );
    } else if (msg.action === "pause" && msg.id) {
      chrome.runtime.sendMessage({ action: "pauseOffscreenDownload", id: msg.id }, pushDownloads);
    } else if (msg.action === "resume" && msg.id) {
      chrome.runtime.sendMessage({ action: "resumeOffscreenDownload", id: msg.id }, pushDownloads);
    } else if (msg.action === "cancel" && msg.id) {
      chrome.runtime.sendMessage({ action: "cancelOffscreenDownload", id: msg.id }, pushDownloads);
    } else if (msg.action === "remove" && msg.id) {
      chrome.runtime.sendMessage({ action: "removeExtDownload", id: msg.id }, pushDownloads);
    } else if (msg.action === "show" && msg.downloadId) {
      chrome.runtime.sendMessage({ action: "showExtDownload", downloadId: msg.downloadId });
    } else if (msg.action === "clearCompleted") {
      chrome.runtime.sendMessage({ action: "clearCompletedDownloads" }, pushDownloads);
    }
  });

  pushDownloads();
})();
