// Toolverse Extension Popup Logic

const BACKEND_BASE = "https://dl.toolversee.site";
const YE_BACKEND_BASE = "https://dl.toolversee.site/ye";
const TOOLVERSE_WEB = "https://toolversee.site";

document.addEventListener("DOMContentLoaded", () => {
  const loadingEl = document.getElementById("loading");
  const cardEl = document.getElementById("detected-card");
  const thumbEl = document.getElementById("thumb");
  const titleEl = document.getElementById("video-title");
  const metaEl = document.getElementById("video-meta");
  const qualitiesListEl = document.getElementById("qualities-list");
  const btnOpenToolverse = document.getElementById("btn-open-toolverse");
  const btnDownloadThumb = document.getElementById("btn-download-thumb");
  const btnDownloadSub = document.getElementById("btn-download-sub");
  const urlInput = document.getElementById("url-input");
  const btnFetch = document.getElementById("btn-fetch");
  const errorBox = document.getElementById("error-box");

  const actionButtonsEl = document.querySelector(".action-buttons");
  const extraToolsGridEl = document.querySelector(".extra-tools-grid");
  const sectionTitleEl = document.querySelector(".section-title");
  const loadingTextEl = loadingEl.querySelector("p");
  const downloadsPanelEl = document.getElementById("downloads-panel");
  const downloadsListEl = document.getElementById("downloads-list");

  let currentVideoUrl = "";
  let activeServerBase = BACKEND_BASE;
  let downloadsPollTimer = null;

  function showError(msg) {
    errorBox.textContent = msg;
    errorBox.classList.remove("hidden");
  }

  function clearError() {
    errorBox.textContent = "";
    errorBox.classList.add("hidden");
  }

  function detectPlatformRoute(url) {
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

  function isSupportedMediaUrl(url) {
    return Boolean(detectPlatformRoute(url));
  }

  function isValidHttpUrl(raw) {
    try {
      const u = new URL(String(raw || "").trim());
      return u.protocol === "http:" || u.protocol === "https:";
    } catch {
      return false;
    }
  }

  function isDirectDownloadUrl(raw) {
    try {
      const u = new URL(String(raw || "").trim());
      const path = u.pathname.toLowerCase();
      const fileExts = /\.(pdf|zip|rar|7z|tar|gz|bz2|xz|mp4|mkv|webm|mov|avi|flv|mp3|m4a|wav|flac|ogg|aac|png|jpe?g|webp|gif|svg|ico|apk|dmg|exe|msi|deb|rpm|iso|csv|json|xml|txt|docx?|xlsx?|pptx?)$/i;
      if (fileExts.test(path)) return true;
      const disp = u.searchParams.get("response-content-disposition") || u.searchParams.get("content-disposition") || "";
      if (/attachment/i.test(disp)) return true;
      if (u.searchParams.has("download")) return true;
      return false;
    } catch {
      return false;
    }
  }

  function sanitizeDownloadFilename(name) {
    return String(name || "")
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
      .trim()
      .slice(0, 180);
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    let i = 0;
    let val = bytes;
    while (val >= 1024 && i < units.length - 1) {
      val /= 1024;
      i++;
    }
    return `${val.toFixed(i >= 2 ? 2 : 0)} ${units[i]}`;
  }

  function renderDownloadsList() {
    chrome.storage.local.get("extDownloads", (res) => {
      const list = Array.isArray(res?.extDownloads) ? res.extDownloads : [];
      if (!list.length) {
        downloadsPanelEl.classList.add("hidden");
        return;
      }

      downloadsPanelEl.classList.remove("hidden");
      downloadsListEl.innerHTML = "";

      list.forEach((d) => {
        const name = d.filename || "Downloading...";
        const total = d.totalBytes > 0 ? d.totalBytes : 0;
        const pct = total > 0 ? Math.min(100, Math.round((d.receivedBytes / total) * 100)) : 0;
        const speedStr = d.speedBps > 0 ? ` • ${formatBytes(d.speedBps)}/s` : "";

        const row = document.createElement("div");
        row.className = "dl-item";

        const statusText =
          d.state === "complete"
            ? `Completed • ${formatBytes(d.receivedBytes || total)}`
            : d.state === "saving"
            ? `Saving to Downloads folder…`
            : d.state === "paused"
            ? `Paused • ${formatBytes(d.receivedBytes)}${total ? ` / ${formatBytes(total)} (${pct}%)` : ""}`
            : d.state === "canceled"
            ? `Canceled`
            : d.state === "error"
            ? `Failed (${d.error || "error"})`
            : `Downloading • ${formatBytes(d.receivedBytes)}${total ? ` / ${formatBytes(total)} (${pct}%)` : ""}${speedStr}`;

        row.innerHTML = `
          <div class="dl-item-top">
            <span class="dl-name"></span>
            <div class="dl-actions"></div>
          </div>
          <div class="dl-progress-track">
            <div class="dl-progress-fill" style="width: ${d.state === "complete" || d.state === "saving" ? 100 : pct}%"></div>
          </div>
          <div class="dl-meta"></div>
        `;
        row.querySelector(".dl-name").textContent = name;
        row.querySelector(".dl-meta").textContent = statusText;

        const actionsEl = row.querySelector(".dl-actions");
        if (d.state === "downloading" || d.state === "paused") {
          const toggleBtn = document.createElement("button");
          toggleBtn.className = "btn-mini btn-mini-close";
          if (d.state === "downloading") {
            toggleBtn.title = "Pause";
            toggleBtn.setAttribute("aria-label", "Pause download");
            toggleBtn.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`;
            toggleBtn.addEventListener("click", () => {
              chrome.runtime.sendMessage({ action: "pauseOffscreenDownload", id: d.id });
            });
          } else {
            toggleBtn.title = "Resume";
            toggleBtn.setAttribute("aria-label", "Resume download");
            toggleBtn.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
            toggleBtn.addEventListener("click", () => {
              chrome.runtime.sendMessage({ action: "resumeOffscreenDownload", id: d.id });
            });
          }
          actionsEl.appendChild(toggleBtn);

          const cancelBtn = document.createElement("button");
          cancelBtn.className = "btn-mini btn-mini-close";
          cancelBtn.title = "Cancel";
          cancelBtn.setAttribute("aria-label", "Cancel download");
          cancelBtn.textContent = "✕";
          cancelBtn.addEventListener("click", () => {
            chrome.runtime.sendMessage({ action: "cancelOffscreenDownload", id: d.id });
          });
          actionsEl.appendChild(cancelBtn);
        } else if (d.state === "complete" && d.downloadId) {
          const showBtn = document.createElement("button");
          showBtn.className = "btn-mini";
          showBtn.textContent = "Show";
          showBtn.addEventListener("click", () => chrome.downloads.show(d.downloadId));
          actionsEl.appendChild(showBtn);
        }

        if (d.state !== "downloading" && d.state !== "saving" && d.state !== "paused") {
          const removeBtn = document.createElement("button");
          removeBtn.className = "btn-mini btn-mini-close";
          removeBtn.title = "Remove from list";
          removeBtn.textContent = "✕";
          removeBtn.addEventListener("click", () => {
            chrome.runtime.sendMessage({ action: "removeExtDownload", id: d.id }, renderDownloadsList);
          });
          actionsEl.appendChild(removeBtn);
        }

        downloadsListEl.appendChild(row);
      });
    });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.extDownloads) {
      renderDownloadsList();
    }
  });
  renderDownloadsList();

  function downloadDirectFile(url, filename) {
    clearError();
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(
        {
          action: "startOffscreenDownload",
          url,
          filename: filename ? sanitizeDownloadFilename(filename) : null,
        },
        (res) => {
          void chrome.runtime.lastError;
          renderDownloadsList();
          resolve(res);
        }
      );
    });
  }

  async function withFetchingButton(btn, task) {
    if (!btn || btn.disabled) return;
    const origText = btn.textContent || "Download";
    btn.disabled = true;
    btn.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span><span>Fetching…</span>`;
    try {
      await task();
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  async function resolveAndDownload(url, preferredFilename) {
    clearError();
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
        await downloadDirectFile(res.url || url, preferredFilename);
        return;
      }

      // If the mirror URL returned an HTML landing page, try 1-hop extraction for the real file link
      const html = await res.text();
      const doc = new DOMParser().parseFromString(html, "text/html");
      const metaRefresh = doc.querySelector('meta[http-equiv="refresh" i]');
      const refreshContent = metaRefresh?.getAttribute("content") || "";
      const refreshMatch = refreshContent.match(/url=(.+)$/i);
      if (refreshMatch && refreshMatch[1]) {
        const nextUrl = new URL(refreshMatch[1].trim().replace(/^['"]|['"]$/g, ""), res.url || url).toString();
        await downloadDirectFile(nextUrl, preferredFilename);
        return;
      }

      const nested = extractLinksInContext(doc, res.url || url);
      const directCandidate =
        nested.links.find((l) => isDirectDownloadUrl(l.url)) || nested.links[0];
      if (directCandidate) {
        await downloadDirectFile(directCandidate.url, preferredFilename);
        return;
      }

      // Fallback: let Chrome try downloading the URL directly
      await downloadDirectFile(res.url || url, preferredFilename);
    } catch {
      await downloadDirectFile(url, preferredFilename);
    }
  }

  function extractLinksInContext(doc, baseUrl) {
    const fileExtRe = /\.(mkv|mp4|webm|mov|avi|flv|mp3|m4a|wav|flac|zip|rar|7z|tar|gz|pdf|apk|dmg|exe|msi|iso|csv|docx?|xlsx?|pptx?)(\?|$)/i;
    const dlTextRe = /\b(download|server|mirror|fslv?2?|pixelserver|pixeldrain|buzz|t3|10gbps|gdrive|direct|fast)\b/i;
    const skipTextRe = /\b(watch online|watch tutorial|tutorial|login|sign in|register|bookmark|telegram|discord|vpn|report|dmca|privacy|terms|home)\b/i;

    const seen = new Set();
    const links = [];
    const anchors = doc.querySelectorAll("a[href]");

    for (const a of anchors) {
      const rawHref = a.getAttribute("href");
      if (!rawHref || rawHref.startsWith("#") || /^javascript:/i.test(rawHref)) continue;
      let absUrl = "";
      try {
        absUrl = new URL(rawHref, baseUrl).toString();
      } catch {
        continue;
      }
      if (!/^https?:\/\//i.test(absUrl) || absUrl === baseUrl || seen.has(absUrl)) continue;

      const text = (a.textContent || a.getAttribute("title") || a.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
      if (skipTextRe.test(text)) continue;

      const hasExt = fileExtRe.test(absUrl);
      const hasDownloadAttr = a.hasAttribute("download");
      const hasDlText = dlTextRe.test(text) || /download/i.test(a.className || "");

      if (hasExt || hasDownloadAttr || hasDlText) {
        seen.add(absUrl);
        links.push({
          url: absUrl,
          label: text || absUrl.split("/").pop().split("?")[0] || "Download File",
        });
      }
    }

    // Try to find a meaningful filename/title (e.g. HubCloud shows the .mkv filename in a header)
    let title = doc.title || "";
    const headingEls = doc.querySelectorAll("h1, h2, h3, .card-header, .bg-primary, .title, b, strong");
    for (const el of headingEls) {
      const t = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (/\.(mkv|mp4|zip|rar|7z|pdf|apk|exe|dmg|iso)\b/i.test(t) && t.length < 220) {
        title = t;
        break;
      }
    }

    return { title: title || baseUrl, links };
  }

  function renderPageDownloadsCard(pageData, sourceUrl) {
    titleEl.textContent = pageData.title || "Downloadable Links";
    thumbEl.src = "https://toolversee.site/icon.png";
    metaEl.textContent = `${pageData.links.length} download ${pageData.links.length === 1 ? "link" : "links"} found`;

    if (actionButtonsEl) actionButtonsEl.classList.add("hidden");
    if (extraToolsGridEl) extraToolsGridEl.classList.add("hidden");
    if (sectionTitleEl) sectionTitleEl.textContent = "Available Download Links:";

    qualitiesListEl.innerHTML = "";
    pageData.links.forEach((item) => {
      const row = document.createElement("div");
      row.className = "quality-row";
      const labelSpan = document.createElement("span");
      labelSpan.className = "quality-label";
      labelSpan.textContent = item.label;
      const btn = document.createElement("button");
      btn.className = "btn-dl-row";
      btn.textContent = "Download";
      btn.addEventListener("click", () => {
        const suggestedName = /\.[a-z0-9]{2,5}$/i.test(pageData.title || "")
          ? pageData.title
          : null;
        withFetchingButton(btn, () => resolveAndDownload(item.url, suggestedName));
      });
      row.appendChild(labelSpan);
      row.appendChild(btn);
      qualitiesListEl.appendChild(row);
    });

    cardEl.classList.remove("hidden");
  }

  async function inspectGenericUrl(url) {
    clearError();
    if (loadingTextEl) loadingTextEl.textContent = "Scanning page for download links…";
    loadingEl.classList.remove("hidden");
    cardEl.classList.add("hidden");
    currentVideoUrl = url;

    try {
      // 1. If the active tab is already on this URL, inspect its live DOM first
      const tabs = await new Promise((resolve) => {
        chrome.tabs.query({ active: true, currentWindow: true }, resolve);
      });
      const activeTab = tabs && tabs[0];
      if (activeTab && activeTab.id && activeTab.url === url && chrome.scripting?.executeScript) {
        try {
          const results = await chrome.scripting.executeScript({
            target: { tabId: activeTab.id },
            func: (baseUrl) => {
              const fileExtRe = /\.(mkv|mp4|webm|mov|avi|flv|mp3|m4a|wav|flac|zip|rar|7z|tar|gz|pdf|apk|dmg|exe|msi|iso|csv|docx?|xlsx?|pptx?)(\?|$)/i;
              const dlTextRe = /\b(download|server|mirror|fslv?2?|pixelserver|pixeldrain|buzz|t3|10gbps|gdrive|direct|fast)\b/i;
              const skipTextRe = /\b(watch online|watch tutorial|tutorial|login|sign in|register|bookmark|telegram|discord|vpn|report|dmca|privacy|terms|home)\b/i;

              const seen = new Set();
              const links = [];
              for (const a of document.querySelectorAll("a[href]")) {
                const rawHref = a.getAttribute("href");
                if (!rawHref || rawHref.startsWith("#") || /^javascript:/i.test(rawHref)) continue;
                let absUrl = "";
                try {
                  absUrl = new URL(rawHref, baseUrl).toString();
                } catch {
                  continue;
                }
                if (!/^https?:\/\//i.test(absUrl) || absUrl === baseUrl || seen.has(absUrl)) continue;
                const text = (a.textContent || a.getAttribute("title") || a.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
                if (skipTextRe.test(text)) continue;
                if (fileExtRe.test(absUrl) || a.hasAttribute("download") || dlTextRe.test(text) || /download/i.test(a.className || "")) {
                  seen.add(absUrl);
                  links.push({ url: absUrl, label: text || absUrl.split("/").pop().split("?")[0] || "Download File" });
                }
              }

              let title = document.title || "";
              for (const el of document.querySelectorAll("h1, h2, h3, .card-header, .bg-primary, .title, b, strong")) {
                const t = (el.textContent || "").replace(/\s+/g, " ").trim();
                if (/\.(mkv|mp4|zip|rar|7z|pdf|apk|exe|dmg|iso)\b/i.test(t) && t.length < 220) {
                  title = t;
                  break;
                }
              }
              return { title: title || baseUrl, links };
            },
            args: [url],
          });
          const extracted = results?.[0]?.result;
          if (extracted?.links?.length) {
            renderPageDownloadsCard(extracted, url);
            return;
          }
        } catch {
          /* fall through to fetch */
        }
      }

      // 2. Otherwise fetch the URL directly
      const controller = new AbortController();
      const res = await fetch(url, { signal: controller.signal });
      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      const contentDisp = (res.headers.get("content-disposition") || "").toLowerCase();

      if (contentDisp.includes("attachment") || (contentType && !contentType.includes("text/html") && !contentType.includes("application/xhtml"))) {
        controller.abort();
        downloadDirectFile(res.url || url);
        return;
      }

      const html = await res.text();
      const doc = new DOMParser().parseFromString(html, "text/html");
      const extracted = extractLinksInContext(doc, res.url || url);
      if (extracted.links.length > 0) {
        renderPageDownloadsCard(extracted, url);
        return;
      }

      // 3. Fallback to yt-dlp backend for other video sites (TikTok, X, Reddit, etc.)
      await fetchVideoInfo(url);
    } catch {
      await fetchVideoInfo(url);
    } finally {
      loadingEl.classList.add("hidden");
    }
  }

  function handleUrlSubmit(raw) {
    const val = String(raw || "").trim();
    if (!val) return;
    if (!isValidHttpUrl(val)) {
      showError("Please enter a valid http:// or https:// URL.");
      return;
    }
    if (isDirectDownloadUrl(val)) {
      downloadDirectFile(val);
    } else if (isSupportedMediaUrl(val)) {
      fetchVideoInfo(val);
    } else {
      inspectGenericUrl(val);
    }
  }

  function getYouTubeVideoId(url) {
    const s = String(url || "");
    const m = s.match(/(?:watch\?v=|youtu\.be\/|shorts\/)([A-Za-z0-9_-]{11})/);
    return m ? m[1] : null;
  }

  function fmtSrtTime(ms) {
    const totalSec = Math.floor(ms / 1000);
    const msec = ms % 1000;
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(msec).padStart(3, "0")}`;
  }

  async function downloadSubtitles(vid, title) {
    // 1. Try English
    let res = await fetch(`https://www.youtube.com/api/timedtext?v=${vid}&lang=en&fmt=json3`);
    let text = await res.text();

    // 2. Try auto-generated captions
    if (!text || !text.trim()) {
      res = await fetch(`https://www.youtube.com/api/timedtext?v=${vid}&lang=en&kind=asr&fmt=json3`);
      text = await res.text();
    }

    // 3. Try default track without language filter
    if (!text || !text.trim()) {
      res = await fetch(`https://www.youtube.com/api/timedtext?v=${vid}&fmt=json3`);
      text = await res.text();
    }

    if (!text || !text.trim()) {
      throw new Error("No subtitles or captions are available for this video.");
    }

    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error("Subtitles format could not be parsed for this video.");
    }

    if (!json?.events || !json.events.length) {
      throw new Error("No subtitle caption events found for this video.");
    }

    let srt = "";
    let idx = 1;
    for (const ev of json.events) {
      if (!ev.segs) continue;
      const textSeg = ev.segs.map((s) => s.utf8).join("").trim();
      if (!textSeg || textSeg === "\n") continue;
      const start = ev.tStartMs || 0;
      const end = start + (ev.dDurationMs || 2000);
      srt += `${idx}\n${fmtSrtTime(start)} --> ${fmtSrtTime(end)}\n${textSeg}\n\n`;
      idx++;
    }

    if (!srt.trim()) {
      throw new Error("No readable text found in captions.");
    }

    const blob = new Blob([srt], { type: "text/plain;charset=utf-8" });
    const reader = new FileReader();
    reader.onload = () => {
      chrome.downloads.download({
        url: reader.result,
        filename: `${title}.srt`,
        saveAs: false,
      });
    };
    reader.readAsDataURL(blob);
  }

  async function queryInfoFromServer(baseUrl, url) {
    const res = await fetch(`${baseUrl}/api/info`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });

    const rawText = await res.text();
    let data = null;
    try {
      data = rawText ? JSON.parse(rawText) : null;
    } catch {}

    if (!res.ok) {
      throw new Error(
        data?.detail ||
        data?.error ||
        (res.status === 502 || res.status === 504
          ? "Backend server is waking up. Please wait 15 seconds and try again."
          : `Server returned error (${res.status}).`)
      );
    }

    if (!data) {
      throw new Error("Server returned an empty or invalid response. Please try again.");
    }

    return data;
  }

  async function fetchVideoInfo(url) {
    clearError();
    loadingEl.classList.remove("hidden");
    cardEl.classList.add("hidden");
    currentVideoUrl = url;
    const isYouTube = /youtube\.com|youtu\.be/i.test(url);
    const primaryBase = isYouTube ? YE_BACKEND_BASE : BACKEND_BASE;
    const fallbackBase = isYouTube ? BACKEND_BASE : null;
    activeServerBase = primaryBase;

    try {
      const data = await queryInfoFromServer(primaryBase, url);
      renderVideoCard(data, url);
    } catch (primaryErr) {
      if (fallbackBase) {
        try {
          const fallbackData = await queryInfoFromServer(fallbackBase, url);
          activeServerBase = fallbackBase;
          renderVideoCard(fallbackData, url);
          return;
        } catch {
          /* fallback also failed, surface primary error */
        }
      }
      if (!isSupportedMediaUrl(url)) {
        // For non-YouTube/Instagram links (e.g. redirect/CDN file URLs without extension),
        // fall back to Chrome's direct file downloader.
        downloadDirectFile(url);
        return;
      }
      showError(primaryErr.message || "Failed to inspect video streams.");
    } finally {
      loadingEl.classList.add("hidden");
    }
  }

  function renderVideoCard(data, sourceUrl) {
    if (actionButtonsEl) actionButtonsEl.classList.remove("hidden");
    if (sectionTitleEl) sectionTitleEl.textContent = "Quick Downloads:";
    const ytThumbId = getYouTubeVideoId(sourceUrl);
    titleEl.textContent = data.title || "Video";
    thumbEl.src =
      data.thumbnail ||
      (ytThumbId ? `https://i.ytimg.com/vi/${ytThumbId}/hqdefault.jpg` : "https://toolversee.site/icon.png");
    metaEl.textContent = [
      data.uploader,
      data.duration ? `${Math.floor(data.duration / 60)}:${String(Math.round(data.duration % 60)).padStart(2, "0")}` : null,
    ]
      .filter(Boolean)
      .join(" • ") || "Ready to download";

    if (ytThumbId && (!data.thumbnail || !data.title || data.title === "YouTube Video" || data.title === "video")) {
      fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${ytThumbId}`)}&format=json`)
        .then((r) => (r.ok ? r.json() : null))
        .then((oe) => {
          if (!oe) return;
          if (!data.title || data.title === "YouTube Video" || data.title === "video") {
            if (oe.title) titleEl.textContent = oe.title;
          }
          if (!data.thumbnail && oe.thumbnail_url) {
            thumbEl.src = oe.thumbnail_url;
          }
          if (!data.uploader && oe.author_name) {
            const dur = data.duration
              ? `${Math.floor(data.duration / 60)}:${String(Math.round(data.duration % 60)).padStart(2, "0")}`
              : null;
            metaEl.textContent = [oe.author_name, dur].filter(Boolean).join(" • ");
          }
        })
        .catch(() => {});
    }

    qualitiesListEl.innerHTML = "";

    const route = detectPlatformRoute(sourceUrl) || "video-downloader";
    const isFbIg = route === "fb-ig-downloader";
    const isYt = route === "youtube-downloader";
    const isMusic = route === "music-downloader";
    const safeTitle = (data.title || "video")
      .replace(/[<>:"/\\|?*\x00-\x1F#]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 140) || "video";
    const resources = data.resources || [];
    const allVideos = resources.filter((r) => !r.audioOnly && !r.isImage);
    const allPhotos = resources.filter((r) => r.isImage);
    const audioRes = resources.find((r) => r.audioOnly);

    if (isFbIg) {
      // 1. Facebook / Instagram Videos & Reels
      if (allVideos.length > 0) {
        allVideos.forEach((v) => {
          const row = document.createElement("div");
          row.className = "quality-row";
          const label = v.sizeLabel || (v.quality ? `${v.quality}p MP4` : "HD Video (MP4)");
          row.innerHTML = `
            <span class="quality-label">${label}</span>
            <button class="btn-dl-row" data-id="${v.id}">Download</button>
          `;
          const btn = row.querySelector("button");
          btn.addEventListener("click", () => {
            withFetchingButton(btn, () =>
              triggerDownload(sourceUrl, v.id, "0", v.quality, v.directUrl, `${safeTitle}.mp4`)
            );
          });
          qualitiesListEl.appendChild(row);
        });
      }

      // 2. Facebook / Instagram Photos & Multi-Slide Carousels
      if (allPhotos.length > 0) {
        allPhotos.forEach((p, idx) => {
          const row = document.createElement("div");
          row.className = "quality-row";
          const label =
            p.sizeLabel ||
            (allPhotos.length > 1 ? `Slide ${idx + 1} (JPG)` : "Full HD Photo (JPG)");
          row.innerHTML = `
            <span class="quality-label">${label}</span>
            <button class="btn-dl-row" data-id="${p.id}">Download</button>
          `;
          const btn = row.querySelector("button");
          btn.addEventListener("click", () => {
            withFetchingButton(btn, () =>
              triggerDownload(sourceUrl, p.id, "0", null, p.directUrl, `${safeTitle}${allPhotos.length > 1 ? `_${idx + 1}` : ""}.jpg`)
            );
          });
          qualitiesListEl.appendChild(row);
        });
      }

      // 3. Facebook / Instagram Audio (MP3)
      if (audioRes || data.hasAudio) {
        const audioRow = document.createElement("div");
        audioRow.className = "quality-row";
        audioRow.innerHTML = `
          <span class="quality-label">Audio (MP3)</span>
          <button class="btn-dl-row" data-id="${audioRes?.id || ''}">Download</button>
        `;
        const audioBtn = audioRow.querySelector("button");
        audioBtn.addEventListener("click", () => {
          withFetchingButton(audioBtn, () =>
            triggerDownload(sourceUrl, audioRes?.id || "", "1", null, null, `${safeTitle}.mp3`)
          );
        });
        qualitiesListEl.appendChild(audioRow);
      }
    } else if (isMusic) {
      // Music & Audio platforms: prioritize MP3 audio download
      const audioRow = document.createElement("div");
      audioRow.className = "quality-row";
      audioRow.innerHTML = `
        <span class="quality-label">Audio (MP3)</span>
        <button class="btn-dl-row" data-id="${audioRes?.id || ''}">Download</button>
      `;
      const musicBtn = audioRow.querySelector("button");
      musicBtn.addEventListener("click", () => {
        withFetchingButton(musicBtn, () =>
          triggerDownload(sourceUrl, audioRes?.id || "", "1", null, null, `${safeTitle}.mp3`)
        );
      });
      qualitiesListEl.appendChild(audioRow);
    } else {
      // YouTube & all other video platforms: display available qualities + Audio (MP3)
      const availableHeights = [...new Set(allVideos.map((v) => v.quality).filter(Boolean))].sort(
        (a, b) => b - a
      );

      if (availableHeights.length > 0) {
        availableHeights.forEach((q) => {
          const matchedRes = allVideos.find((v) => v.quality === q);
          let label = `${q}p MP4`;
          if (q >= 2160) label = "4K Ultra HD (MP4)";
          else if (q >= 1440) label = "2K Quad HD (MP4)";
          else if (q >= 1080) label = "1080p Full HD (MP4)";
          else if (q >= 720) label = "720p HD (MP4)";

          const row = document.createElement("div");
          row.className = "quality-row";
          row.innerHTML = `
            <span class="quality-label">${label}</span>
            <button class="btn-dl-row" data-id="${matchedRes?.id || ''}">Download</button>
          `;
          const btn = row.querySelector("button");
          btn.addEventListener("click", () => {
            withFetchingButton(btn, () =>
              triggerDownload(sourceUrl, matchedRes?.id || "", "0", q, null, `${safeTitle}.mp4`)
            );
          });
          qualitiesListEl.appendChild(row);
        });
      } else {
        const row = document.createElement("div");
        row.className = "quality-row";
        row.innerHTML = `
          <span class="quality-label">Best Quality (MP4)</span>
          <button class="btn-dl-row">Download</button>
        `;
        const btn = row.querySelector("button");
        btn.addEventListener("click", () => {
          withFetchingButton(btn, () =>
            triggerDownload(sourceUrl, "", "0", 720, null, `${safeTitle}.mp4`)
          );
        });
        qualitiesListEl.appendChild(row);
      }

      if (audioRes || data.hasAudio) {
        const audioRow = document.createElement("div");
        audioRow.className = "quality-row";
        audioRow.innerHTML = `
          <span class="quality-label">Audio (MP3)</span>
          <button class="btn-dl-row" data-id="${audioRes?.id || ''}">Download</button>
        `;
        const audioBtn = audioRow.querySelector("button");
        audioBtn.addEventListener("click", () => {
          withFetchingButton(audioBtn, () =>
            triggerDownload(sourceUrl, audioRes?.id || "", "1", null, null, `${safeTitle}.mp3`)
          );
        });
        qualitiesListEl.appendChild(audioRow);
      }
    }

    btnOpenToolverse.onclick = () => {
      const encoded = encodeURIComponent(sourceUrl);
      chrome.tabs.create({ url: `${TOOLVERSE_WEB}/${route}/?url=${encoded}` });
    };

    if (btnOpenToolverse.querySelector("span")) {
      const btnLabels = {
        "fb-ig-downloader": "Open in Toolverse FB & IG Downloader",
        "tiktok-downloader": "Open in Toolverse TikTok Downloader",
        "twitter-downloader": "Open in Toolverse X / Twitter Downloader",
        "music-downloader": "Open in Toolverse Music Downloader",
        "video-downloader": "Open in Toolverse Video Downloader",
        "youtube-downloader": "Open Full Quality Table (4K / 1080p)",
      };
      btnOpenToolverse.querySelector("span").textContent =
        btnLabels[route] || "Open in Toolverse Downloader";
    }

    if (extraToolsGridEl) {
      extraToolsGridEl.classList.toggle("hidden", !isYt);
    }
    if (btnDownloadSub) {
      btnDownloadSub.style.display = isYt ? "inline-flex" : "none";
    }

    const ytId = getYouTubeVideoId(sourceUrl);

    if (btnDownloadThumb && isYt) {
      btnDownloadThumb.textContent = "🖼️ HD Thumbnail";
      btnDownloadThumb.onclick = () => {
        const thumbUrl = ytId
          ? `https://i.ytimg.com/vi/${ytId}/maxresdefault.jpg`
          : data.thumbnail || "https://toolversee.site/icon.png";
        chrome.downloads.download({
          url: thumbUrl,
          filename: `${safeTitle}_thumb.jpg`,
          saveAs: false,
        });
      };
    }

    if (btnDownloadSub && isYt) {
      btnDownloadSub.onclick = async () => {
        if (!ytId) {
          showError("Subtitles are currently available for YouTube videos.");
          return;
        }
        try {
          const btnOrigText = btnDownloadSub.textContent;
          btnDownloadSub.textContent = "Fetching .srt...";
          await downloadSubtitles(ytId, safeTitle);
          btnDownloadSub.textContent = btnOrigText;
        } catch (e) {
          showError(e.message || "No subtitles found for this video.");
          btnDownloadSub.textContent = "📝 Subtitles (.srt)";
        }
      };
    }

    cardEl.classList.remove("hidden");
  }

  async function triggerDownload(url, formatId, isAudio, quality, directUrl, suggestedFilename) {
    const params = new URLSearchParams({
      url,
      audio: isAudio,
    });
    if (formatId) {
      params.set("format_id", formatId);
    }
    if (quality) {
      params.set("quality", String(quality));
    }
    if (directUrl) {
      params.set("direct_url", directUrl);
    }
    let downloadUrl = `${activeServerBase}/api/download?${params.toString()}`;
    if (activeServerBase === YE_BACKEND_BASE) {
      try {
        const prepRes = await fetch(`${downloadUrl}&prepare=1`);
        const prepData = await prepRes.json().catch(() => null);
        if (!prepRes.ok) {
          throw new Error(prepData?.detail || prepData?.error || `HTTP ${prepRes.status}`);
        }
        if (prepData?.prepared) {
          downloadUrl = `${YE_BACKEND_BASE}/api/download?prepared=${encodeURIComponent(prepData.prepared)}`;
        }
      } catch {
        const fbParams = new URLSearchParams({
          url,
          audio: isAudio,
        });
        if (quality) fbParams.set("quality", String(quality));
        downloadUrl = `${BACKEND_BASE}/api/download?${fbParams.toString()}`;
      }
    }
    return downloadDirectFile(downloadUrl, suggestedFilename || null);
  }

  function isSpecificVideoUrl(url) {
    return isSupportedMediaUrl(url) && /\/(?:watch\?v=|shorts\/|reel|reels|p\/|stories|story|video\/|status\/|track\/|album\/|song\/|pin\/|videos\/|comments\/)|youtu\.be\/|fb\.watch\/|vm\.tiktok\.com|vt\.tiktok\.com|t\.co\/|pin\.it\/|dai\.ly\/|redd\.it\/|on\.soundcloud\.com|link\.deezer\.com/i.test(url);
  }

  // Pre-fill active supported video URL into the input without auto-fetching
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (tabs && tabs[0] && tabs[0].url) {
      const activeUrl = tabs[0].url;
      if (isSpecificVideoUrl(activeUrl)) {
        urlInput.value = activeUrl;
      }
    }
  });

  btnFetch.addEventListener("click", () => {
    handleUrlSubmit(urlInput.value);
  });

  urlInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      handleUrlSubmit(urlInput.value);
    }
  });

  urlInput.addEventListener("paste", (e) => {
    const pasted = e.clipboardData?.getData("text")?.trim();
    if (pasted && isDirectDownloadUrl(pasted)) {
      setTimeout(() => handleUrlSubmit(urlInput.value), 0);
    }
  });
});

