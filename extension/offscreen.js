// Toolverse Offscreen Downloader — streams files to OPFS (invisible in brave://downloads)
// and moves to the system Downloads folder only after 100% completion.

const activeJobs = new Map(); // id -> { controller, aborted }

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
  chrome.runtime.sendMessage({ action: "offscreenProgress", id, patch }).catch(() => {});
}

async function runDownload(id, url, preferredFilename) {
  const controller = new AbortController();
  activeJobs.set(id, { controller, aborted: false });

  const opfsName = `tv_${id}.part`;
  let root = null;

  try {
    root = await navigator.storage.getDirectory();
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const filename = deriveFilename(url, res, preferredFilename);
    const totalBytes = Number(res.headers.get("content-length") || 0) || 0;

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

    const fileHandle = await root.getFileHandle(opfsName, { create: true });
    const writable = await fileHandle.createWritable();

    const reader = res.body.getReader();
    let receivedBytes = 0;
    let lastReportTime = Date.now();
    let lastReportBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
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

    await writable.close();
    await updateJobState(id, { receivedBytes, totalBytes: totalBytes || receivedBytes, speedBps: 0, state: "saving", filename });

    const file = await fileHandle.getFile();
    const blobUrl = URL.createObjectURL(file);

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
    if (root) {
      try {
        await root.removeEntry(opfsName);
      } catch {}
    }
    const job = activeJobs.get(id);
    if (job?.aborted || err?.name === "AbortError") {
      await updateJobState(id, { state: "canceled" });
    } else {
      await updateJobState(id, { state: "error", error: err?.message || "Download failed" });
    }
  } finally {
    activeJobs.delete(id);
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === "offscreenStartDownload") {
    runDownload(msg.id, msg.url, msg.filename);
  } else if (msg.action === "offscreenCancelDownload") {
    const job = activeJobs.get(msg.id);
    if (job) {
      job.aborted = true;
      job.controller.abort();
    }
  }
});
