// Toolverse Offscreen Downloader — streams files to OPFS (invisible in brave://downloads)
// and moves to the system Downloads folder only after 100% completion.

const activeJobs = new Map(); // id -> { controller, aborted }
let keepalivePort = null;
let keepaliveTimer = null;

function ensureKeepalive() {
  if (activeJobs.size === 0) return;
  if (!keepalivePort) {
    try {
      keepalivePort = chrome.runtime.connect({ name: "offscreen-keepalive" });
      keepalivePort.onDisconnect.addListener(() => {
        keepalivePort = null;
        if (activeJobs.size > 0) {
          setTimeout(ensureKeepalive, 500);
        }
      });
    } catch {
      keepalivePort = null;
    }
  }
  if (!keepaliveTimer) {
    keepaliveTimer = setInterval(() => {
      if (activeJobs.size === 0) {
        clearInterval(keepaliveTimer);
        keepaliveTimer = null;
        try {
          keepalivePort?.disconnect();
        } catch {}
        keepalivePort = null;
        return;
      }
      try {
        keepalivePort?.postMessage({ type: "ping" });
      } catch {
        keepalivePort = null;
        ensureKeepalive();
      }
    }, 20000);
  }
}

function readWithTimeout(reader, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("Stream stalled (no data received for 15s)"));
    }, timeoutMs);
    reader.read().then(
      (res) => {
        clearTimeout(timer);
        resolve(res);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function deriveFilename(url, res, preferred) {
  if (preferred) {
    return String(preferred).replace(/[<>:"/\\|?*\x00-\x1F]/g, "_").trim().slice(0, 180);
  }
  const disp = res.headers.get("content-disposition") || "";
  const fnStar = disp.match(/filename\*=UTF-8''([^;]+)/i);
  if (fnStar && fnStar[1]) {
    try {
      return decodeURIComponent(fnStar[1]).replace(/[<>:"/\\|?*\x00-\x1F]/g, "_").trim();
    } catch {}
  }
  const fnMatch = disp.match(/filename=["']?([^"';]+)["']?/i);
  if (fnMatch && fnMatch[1]) {
    return fnMatch[1].replace(/[<>:"/\\|?*\x00-\x1F]/g, "_").trim();
  }
  try {
    const u = new URL(res.url || url);
    const seg = decodeURIComponent(u.pathname.split("/").pop() || "").trim();
    if (seg) return seg.replace(/[<>:"/\\|?*\x00-\x1F]/g, "_");
  } catch {}
  return `toolverse_download_${Date.now()}`;
}

async function updateJobState(id, patch) {
  chrome.runtime.sendMessage({ action: "offscreenProgress", id, patch: { ...patch, lastUpdatedAt: Date.now() } }).catch(() => {});
}

function inferMimeType(filename, responseContentType) {
  const ct = (responseContentType || "").split(";")[0].trim().toLowerCase();
  if (ct && ct !== "application/octet-stream" && ct !== "text/plain") {
    return ct;
  }
  const ext = (filename || "").split(".").pop()?.toLowerCase() || "";
  const map = {
    mp4: "video/mp4",
    m4v: "video/mp4",
    webm: "video/webm",
    mkv: "video/x-matroska",
    mov: "video/quicktime",
    avi: "video/x-msvideo",
    mp3: "audio/mpeg",
    m4a: "audio/mp4",
    wav: "audio/wav",
    flac: "audio/flac",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    zip: "application/zip",
    pdf: "application/pdf",
  };
  return map[ext] || "application/octet-stream";
}

async function runDownload(id, url, preferredFilename, resumeFromBytes = 0) {
  const controller = new AbortController();
  activeJobs.set(id, { controller, aborted: false, paused: false });
  ensureKeepalive();

  const opfsName = `tv_${id}.part`;
  let root = null;
  let writable = null;
  let receivedBytes = 0;
  let totalBytes = 0;
  let filename = preferredFilename || "";
  let responseMime = "";

  try {
    root = await navigator.storage.getDirectory();
    const fileHandle = await root.getFileHandle(opfsName, { create: true });

    if (resumeFromBytes > 0) {
      try {
        const existingFile = await fileHandle.getFile();
        if (existingFile.size >= resumeFromBytes) {
          receivedBytes = resumeFromBytes;
        }
      } catch {}
    }

    let lastReportTime = Date.now();
    let lastReportBytes = receivedBytes;
    const maxRetries = 5;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const job = activeJobs.get(id);
      if (!job || job.aborted || job.paused) throw new DOMException("Aborted", "AbortError");

      const headers = receivedBytes > 0 ? { Range: `bytes=${receivedBytes}-` } : {};
      const res = await fetch(url, { signal: controller.signal, headers });

      if (receivedBytes > 0 && res.status === 200) {
        // Server ignored Range and restarted from byte 0
        receivedBytes = 0;
        lastReportBytes = 0;
        if (writable) {
          await writable.close().catch(() => {});
          writable = null;
        }
      } else if (!res.ok && res.status !== 206) {
        throw new Error(`HTTP ${res.status}`);
      }

      if (!filename) {
        filename = deriveFilename(url, res, preferredFilename);
      }
      if (!responseMime) {
        responseMime = res.headers.get("content-type") || "";
      }

      if (res.status === 206) {
        const rangeHeader = res.headers.get("content-range") || "";
        const totalMatch = rangeHeader.match(/\/(\d+)$/);
        if (totalMatch) totalBytes = Number(totalMatch[1]) || totalBytes;
      } else {
        totalBytes = Number(res.headers.get("content-length") || 0) || totalBytes;
      }

      if (attempt === 0 && receivedBytes === 0) {
        await updateJobState(id, {
          id,
          url,
          filename,
          totalBytes,
          receivedBytes: 0,
          speedBps: 0,
          state: "downloading",
          startTime: Date.now(),
        });
      }

      if (!writable) {
        writable = await fileHandle.createWritable({ keepExistingData: receivedBytes > 0 });
        if (receivedBytes > 0) {
          await writable.seek(receivedBytes);
        }
      }

      const reader = res.body.getReader();
      try {
        while (true) {
          const { done, value } = await readWithTimeout(reader, 15000);
          if (done) break;
          await writable.write(value);
          receivedBytes += value.byteLength;

          const now = Date.now();
          if (now - lastReportTime >= 500) {
            const dt = (now - lastReportTime) / 1000;
            const speedBps = dt > 0 ? Math.round((receivedBytes - lastReportBytes) / dt) : 0;
            lastReportTime = now;
            lastReportBytes = receivedBytes;
            await updateJobState(id, { receivedBytes, speedBps, totalBytes, filename });
          }
        }
        // Stream finished cleanly
        break;
      } catch (streamErr) {
        try {
          await reader.cancel();
        } catch {}
        const currentJob = activeJobs.get(id);
        if (currentJob?.aborted || currentJob?.paused || streamErr?.name === "AbortError") {
          throw streamErr;
        }
        if (attempt >= maxRetries) {
          throw streamErr;
        }
        await updateJobState(id, { receivedBytes, speedBps: 0, totalBytes, filename });
        await new Promise((r) => setTimeout(r, 1500));
      }
    }

    await writable.close();
    writable = null;
    await updateJobState(id, { receivedBytes, totalBytes: totalBytes || receivedBytes, speedBps: 0, state: "saving", filename });

    const file = await fileHandle.getFile();
    const mimeType = inferMimeType(filename, responseMime);
    const typedBlob = new Blob([file], { type: mimeType });
    const blobUrl = URL.createObjectURL(typedBlob);

    chrome.runtime.sendMessage(
      { action: "offscreenSaveToDownloads", id, blobUrl, filename },
      async (resp) => {
        setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
        try {
          await root.removeEntry(opfsName);
        } catch {}
        if (resp?.success) {
          await updateJobState(id, { state: "complete", downloadId: resp.downloadId, receivedBytes, totalBytes: totalBytes || receivedBytes, filename });
        } else {
          await updateJobState(id, { state: "error", error: resp?.error || "Failed to save file" });
        }
      }
    );
  } catch (err) {
    const job = activeJobs.get(id);
    if (job?.paused) {
      if (writable) {
        try {
          await writable.close();
        } catch {}
      }
      await updateJobState(id, { state: "paused", speedBps: 0, receivedBytes, totalBytes, filename });
    } else {
      if (writable) {
        try {
          await writable.abort();
        } catch {}
      }
      if (root) {
        try {
          await root.removeEntry(opfsName);
        } catch {}
      }
      if (job?.aborted || err?.name === "AbortError") {
        await updateJobState(id, { state: "canceled" });
      } else {
        await updateJobState(id, { state: "error", error: err?.message || "Download failed" });
      }
    }
  } finally {
    activeJobs.delete(id);
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === "offscreenStartDownload") {
    runDownload(msg.id, msg.url, msg.filename, msg.resumeFromBytes || 0);
  } else if (msg.action === "offscreenPauseDownload") {
    const job = activeJobs.get(msg.id);
    if (job) {
      job.paused = true;
      job.controller.abort();
    }
  } else if (msg.action === "offscreenCancelDownload") {
    const job = activeJobs.get(msg.id);
    if (job) {
      job.aborted = true;
      job.controller.abort();
    } else {
      navigator.storage
        .getDirectory()
        .then((root) => root.removeEntry(`tv_${msg.id}.part`))
        .catch(() => {});
    }
  }
});
