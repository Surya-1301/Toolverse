"use client";

import { BackButton } from "@/components/BackButton";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Check,
  Clapperboard,
  ClipboardPaste,
  Download,
  Eraser,
  FileText,
  Image as ImageIcon,
  Link2,
  Loader2,
  Music,
} from "lucide-react";
import { Container } from "@/components/Container";
import { DpdpNotice } from "@/components/DpdpNotice";
import { HowToUse } from "@/components/HowToUse";
import {
  PRIVATE_YT_BACKEND,
  PRIVATE_YE_BACKEND,
  PRIVATE_YT_KEY,
} from "@/lib/downloadServers";
import { apiFetch, downloadFile, isNative, readTextNative, saveBlobNative } from "@/lib/capacitor";
import { extractYoutubeNative } from "@/lib/youtubeNative";

const inputClass =
  "min-h-12 w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-red-500 light:border-slate-900/10 light:bg-white light:text-slate-900 light:placeholder:text-slate-400";

type VideoDetails = {
  title: string;
  thumbnail: string | null;
  duration: string | null;
  uploader: string | null;
};

type ServerResource = {
  id: string;
  quality: number;
  ext: string;
  size: number;
  sizeLabel: string | null;
  hasAudio: boolean;
  fps: number | null;
  audioOnly?: boolean;
  directUrl?: string;
};

function getVideoId(url: string): string | null {
  const s = String(url || "").trim();
  const patterns = [
    /[?&]v=([A-Za-z0-9_-]{11})/,
    /youtu\.be\/([A-Za-z0-9_-]{11})/,
    /\/(shorts|embed|live)\/([A-Za-z0-9_-]{11})/,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) return m[m.length - 1];
  }
  return /^[A-Za-z0-9_-]{11}$/.test(s) ? s : null;
}

function fmtDuration(sec: unknown): string | null {
  const s = Number(sec);
  if (!s || s <= 0) return null;
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return `${m}:${String(r).padStart(2, "0")}`;
}

function sanitizeForFilename(title: string): string {
  return (title || "video")
    .replace(/[/\\?%*:|"<>#]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

/** localStorage key for the visitor's own cookies — their device only. */
const YT_COOKIES_KEY = "yt-visitor-cookies";

export default function YoutubeDownloaderPage() {
  const [url, setUrl] = useState("");
  // Private server: use ye-backend (/ye) as primary YouTube endpoint, yt-backend as fallback
  const serverUrl = PRIVATE_YE_BACKEND || PRIVATE_YT_BACKEND;
  const ytKey = PRIVATE_YT_KEY;
  const [activeServer, setActiveServer] = useState(serverUrl);
  const [loading, setLoading] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<VideoDetails | null>(null);
  const [serverResources, setServerResources] = useState<ServerResource[] | null>(
    null,
  );
  // Visitor's own YouTube cookies (optional): pasted by the visitor, sent
  // with their requests only, never stored on backend.
  const [cookiesText, setCookiesText] = useState("");
  const [showCookies, setShowCookies] = useState(false);
  const [clipStart, setClipStart] = useState("");
  const [clipEnd, setClipEnd] = useState("");
  const [clipboardFeedback, setClipboardFeedback] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(YT_COOKIES_KEY);
      if (saved) setCookiesText(saved);

      const params = new URLSearchParams(window.location.search);
      const prefill =
        params.get("url") ||
        sessionStorage.getItem("toolverse_prefill_url") ||
        sessionStorage.getItem("toolverse_prefill_input");
      if (prefill) {
        setUrl(prefill);
        sessionStorage.removeItem("toolverse_prefill_url");
        sessionStorage.removeItem("toolverse_prefill_input");
      }
    } catch {
      /* storage unavailable (private mode etc.) */
    }
  }, []);

  const abortRef = useRef<AbortController | null>(null);
  const [thumbDownloading, setThumbDownloading] = useState<string | null>(null);
  const [subDownloading, setSubDownloading] = useState<string | null>(null);
  const videoId = useMemo(() => getVideoId(url), [url]);

  const videoResources = useMemo(() => {
    return (serverResources || []).filter((r) => !r.audioOnly);
  }, [serverResources]);

  const audioResources = useMemo(() => {
    return (serverResources || []).filter((r) => r.audioOnly);
  }, [serverResources]);

  const bestVideo = useMemo(() => {
    if (!videoResources.length) return null;
    return [...videoResources].sort((a, b) => b.quality - a.quality)[0];
  }, [videoResources]);

  const bestAudio = useMemo(() => {
    return audioResources.length ? audioResources[0] : null;
  }, [audioResources]);

  const cookieStatus = useMemo(() => {
    const text = cookiesText.trim();
    if (!text) return null;
    const hasAuth =
      /(__Secure-3PSID|__Secure-1PSID|\bSID\b|\bLOGIN_INFO\b|\bSAPISID\b)/i.test(
        text,
      );
    if (hasAuth) {
      return {
        valid: true,
        message: "Authenticated YouTube login cookies detected.",
      };
    }
    return {
      valid: false,
      message:
        "These cookies appear to be from a logged-out guest session (only GPS/visitor cookies detected). YouTube blocks datacenter servers unless cookies are exported while logged into YouTube (with SID, LOGIN_INFO, or __Secure-3PSID). Please sign into youtube.com in your browser, then re-export.",
    };
  }, [cookiesText]);

  async function fetchViaServer(videoUrl: string, base: string) {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (ytKey) headers["x-api-key"] = ytKey;
    const cookies = cookiesText.trim();
    if (cookies) {
      try {
        localStorage.setItem(YT_COOKIES_KEY, cookies);
      } catch {
        /* storage unavailable */
      }
    }
    const yeBase = PRIVATE_YE_BACKEND.trim().replace(/\/+$/, "");
    const isYe = Boolean(yeBase && base === yeBase);
    const localCtrl = new AbortController();
    const userSignal = abortRef.current?.signal;
    const onUserAbort = () => localCtrl.abort();
    userSignal?.addEventListener("abort", onUserAbort, { once: true });
    let timedOut = false;
    const timer = isYe
      ? setTimeout(() => {
          timedOut = true;
          localCtrl.abort();
        }, 15000)
      : null;

    let res: Response;
    try {
      res = await apiFetch(`${base}/api/info`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          url: videoUrl,
          ...(cookies ? { cookies } : {}),
        }),
        signal: localCtrl.signal,
      });
    } catch (fetchErr) {
      if (timedOut) {
        throw new Error("YE backend timed out after 15s");
      }
      throw fetchErr;
    } finally {
      if (timer) clearTimeout(timer);
      userSignal?.removeEventListener("abort", onUserAbort);
    }
    const data = await res.json();
    if (!res.ok) {
      const detail =
        data?.detail || data?.error || `Server error ${res.status}`;
      const isLoginOrBot = /bot|sign in|login_required/i.test(detail);
      const isTimeout = /timed out/i.test(detail);
      if (isLoginOrBot) {
        setShowCookies(true);
      }
      throw new Error(
        cookies
          ? `${detail} (your cookies were sent but YouTube rejected them — try freshly exported cookies)`
          : isTimeout
          ? "Extraction timed out while contacting YouTube. Please try fetching again in a moment."
          : isLoginOrBot
          ? `${detail}. YouTube blocks cloud servers without login — use the 'Blocked? Use your own YouTube cookies' option below.`
          : detail,
      );
    }
    let title = data?.title || "video";
    let thumbnail = data?.thumbnail || null;
    let uploader = data?.uploader || null;
    const vid = getVideoId(videoUrl);
    if (vid && (!thumbnail || !title || title === "YouTube Video" || title === "video")) {
      try {
        const oeRes = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${vid}`)}&format=json`,
          { signal: AbortSignal.timeout(2500) },
        );
        if (oeRes.ok) {
          const oe = (await oeRes.json()) as {
            title?: string;
            author_name?: string;
            thumbnail_url?: string;
          };
          if (!title || title === "YouTube Video" || title === "video") {
            title = oe.title || title;
          }
          if (!uploader && oe.author_name) uploader = oe.author_name;
          if (!thumbnail) thumbnail = oe.thumbnail_url || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
        }
      } catch {
        if (!thumbnail) thumbnail = `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
      }
    }
    setDetails({
      title,
      thumbnail,
      duration: fmtDuration(data?.duration),
      uploader,
    });
    setServerResources(data?.resources || []);
  }

  async function fetchInfo() {
    const clean = url.trim();
    const vid = getVideoId(clean);
    if (!vid) {
      setError("Paste a valid YouTube link or video ID first.");
      return;
    }
    const normalizedUrl = `https://www.youtube.com/watch?v=${vid}`;
    const yeBase = PRIVATE_YE_BACKEND.trim().replace(/\/+$/, "");
    const ytBase = PRIVATE_YT_BACKEND.trim().replace(/\/+$/, "");
    const hasClip = Boolean(clipStart.trim() || clipEnd.trim());
    const base = hasClip ? ytBase : (yeBase || ytBase);
    const fallbackBase = hasClip ? yeBase : ytBase;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    setDetails(null);
    setServerResources(null);

    try {
      if (isNative() && !hasClip) {
        try {
          const nativeData = await extractYoutubeNative(
            vid,
            cookiesText,
            controller.signal,
          );
          setDetails({
            title: nativeData.details.title,
            thumbnail: nativeData.details.thumbnail,
            duration: fmtDuration(nativeData.details.duration),
            uploader: nativeData.details.uploader,
          });
          setServerResources(nativeData.resources);
          return;
        } catch (nativeErr) {
          if ((nativeErr as Error).name === "AbortError") throw nativeErr;
          // Fall back to server extraction if on-device extraction fails
        }
      }
      setActiveServer(base);
      await fetchViaServer(normalizedUrl, base);
    } catch (e1) {
      let errMsg = (e1 as Error).message || "Lookup failed.";
      if (fallbackBase && fallbackBase !== base && (e1 as Error).name !== "AbortError") {
        try {
          setActiveServer(fallbackBase);
          await fetchViaServer(normalizedUrl, fallbackBase);
          return;
        } catch (e2) {
          if ((e2 as Error).name !== "AbortError") {
            const msg2 = (e2 as Error).message;
            if (msg2 && msg2 !== errMsg) {
              errMsg = `${errMsg} | Fallback (${fallbackBase === ytBase ? "YT" : "YE"}): ${msg2}`;
            }
          }
        }
      }
      if ((e1 as Error).name !== "AbortError") {
        setError(errMsg);
      }
    } finally {
      setLoading(false);
    }
  }

  function getResourceFilename(r: ServerResource): string {
    const safeTitle = sanitizeForFilename(details?.title || "video");
    const ext = r.directUrl
      ? r.ext || (r.audioOnly ? "m4a" : "mp4")
      : r.audioOnly
      ? r.ext || "mp3"
      : "mkv";
    return r.audioOnly ? `${safeTitle}.${ext}` : `${safeTitle}-${r.quality}p.${ext}`;
  }

  function serverDownloadHref(r: ServerResource, forceBase?: string): string {
    const vid = getVideoId(url.trim());
    const targetUrl = vid ? `https://www.youtube.com/watch?v=${vid}` : url.trim();
    const hasClip = Boolean(clipStart.trim() || clipEnd.trim());
    const ytBase = PRIVATE_YT_BACKEND.trim().replace(/\/+$/, "");
    const curBase = (forceBase || activeServer).trim().replace(/\/+$/, "");
    const useYtBackend = Boolean(forceBase && curBase === ytBase) || (hasClip && curBase !== ytBase);
    const downloadBase = useYtBackend ? ytBase : curBase;
    const params = new URLSearchParams({
      url: targetUrl,
      audio: r.audioOnly ? "1" : "0",
    });
    if (useYtBackend) {
      if (!r.audioOnly && r.quality) params.set("quality", String(r.quality));
    } else {
      params.set("format_id", r.id);
    }
    if (details?.title) params.set("title", details.title);
    if (clipStart.trim()) params.set("start", clipStart.trim());
    if (clipEnd.trim()) params.set("end", clipEnd.trim());
    if (ytKey) params.set("api_key", ytKey);
    const cookies = cookiesText.trim();
    if (cookies) {
      // Base64: raw cookies.txt (tabs/newlines) does not belong in a URL.
      params.set("cookies", btoa(unescape(encodeURIComponent(cookies))));
    }
    return `${downloadBase}/api/download?${params.toString()}`;
  }

  async function triggerServerDownload(href: string, filename: string) {
    if (isNative()) {
      await downloadFile(href, filename);
      return;
    }
    let finalHref = href;
    try {
      const sep = href.includes("?") ? "&" : "?";
      const prepRes = await apiFetch(`${href}${sep}prepare=1`);
      const prepData = await prepRes.json().catch(() => null);
      if (!prepRes.ok) {
        throw new Error(prepData?.detail || prepData?.error || `Download failed (HTTP ${prepRes.status})`);
      }
      if (prepData?.prepared) {
        const baseUrl = href.split("/api/download")[0];
        finalHref = `${baseUrl}/api/download?prepared=${encodeURIComponent(prepData.prepared)}`;
      }
    } catch (prepErr) {
      if (prepErr instanceof Error) {
        throw prepErr;
      }
    }
    const link = document.createElement("a");
    link.href = finalHref;
    link.download = filename;
    link.rel = "noopener noreferrer";
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  async function handleDownload(r: ServerResource) {
    const filename = getResourceFilename(r);
    setDownloadingId(r.id);

    try {
      if (r.directUrl) {
        await downloadFile(r.directUrl, filename);
        return;
      }
      const ytBase = PRIVATE_YT_BACKEND.trim().replace(/\/+$/, "");
      const curBase = activeServer.trim().replace(/\/+$/, "");
      const primaryHref = serverDownloadHref(r);
      try {
        await triggerServerDownload(primaryHref, filename);
      } catch (primaryErr) {
        if (ytBase && curBase !== ytBase) {
          const fallbackHref = serverDownloadHref(r, ytBase);
          await triggerServerDownload(fallbackHref, filename);
        } else {
          throw primaryErr;
        }
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Download request failed.",
      );
    } finally {
      setDownloadingId(null);
    }
  }

  async function handleThumbnailDownload(
    variant: "maxresdefault" | "sddefault" | "hqdefault",
    label: string,
  ) {
    if (!videoId) return;
    setThumbDownloading(variant);
    setError(null);
    try {
      const imgUrl = `https://i.ytimg.com/vi/${videoId}/${variant}.jpg`;
      const res = await fetch(imgUrl);
      if (!res.ok) {
        throw new Error(`${label} thumbnail is not available for this video.`);
      }
      const blob = await res.blob();
      const base = (details?.title || `youtube-${videoId}`)
        .replace(/[/\\?%*:|"<>#]/g, "-")
        .slice(0, 60);
      await saveBlobNative(blob, `${base}-${label}.jpg`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to download thumbnail.");
    } finally {
      setThumbDownloading(null);
    }
  }

  async function handleSubtitleDownload(fmt: "srt" | "vtt" | "txt") {
    const clean = url.trim();
    if (!clean) return;
    setSubDownloading(fmt);
    setError(null);
    try {
      const params = new URLSearchParams({ url: clean, format: fmt });
      if (details?.title) params.set("title", details.title);
      if (ytKey) params.set("api_key", ytKey);
      const subUrl = `${activeServer.trim().replace(/\/+$/, "")}/api/subtitles?${params.toString()}`;
      const base = (details?.title || `youtube-${videoId || "subtitles"}`)
        .replace(/[/\\?%*:|"<>#]/g, "-")
        .slice(0, 80);
      const filename = `${base}.${fmt}`;
      if (isNative()) {
        await downloadFile(subUrl, filename);
      } else {
        const res = await fetch(subUrl);
        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(errJson?.error || `Failed to extract subtitles (HTTP ${res.status})`);
        }
        const blob = await res.blob();
        await saveBlobNative(blob, filename);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to download subtitles.");
    } finally {
      setSubDownloading(null);
    }
  }

  async function pasteFromClipboard() {
    try {
      const text = await readTextNative();
      if (text && text.trim()) {
        setUrl(text.trim());
        setError(null);
        setClipboardFeedback("Pasted!");
        setTimeout(() => setClipboardFeedback(null), 2000);
      } else {
        setClipboardFeedback("Empty");
        setTimeout(() => setClipboardFeedback(null), 1500);
      }
    } catch {
      /* clipboard unavailable */
    }
  }

  function reset() {
    abortRef.current?.abort();
    setUrl("");
    setError(null);
    setDetails(null);
    setServerResources(null);
    setLoading(false);
    setDownloadingId(null);
  }

  return (
    <Container className="py-12 sm:py-16">
      <div className="mb-8">
        <BackButton fallbackHref="/tools/download-tools" />
      </div>
      <div className="mx-auto max-w-3xl text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
          YouTube Video Downloader
        </h1>
        <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">
          Paste a YouTube link and get every available video quality plus
          audio-only options. Free, fast and private.
        </p>
      </div>

      <div className="mx-auto mt-10 max-w-3xl rounded-3xl border border-white/10 bg-white/[0.03] p-4 sm:p-6 light:border-slate-900/10 light:bg-white">
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-slate-300 light:text-slate-700">
            YouTube URL
          </span>
          <div className="flex gap-2">
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && fetchInfo()}
              placeholder="https://www.youtube.com/watch?v=... or youtu.be/..."
              className={inputClass}
              inputMode="url"
            />
            <button
              type="button"
              onClick={pasteFromClipboard}
              aria-label="Paste from clipboard"
              title="Paste from clipboard"
              className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-white/15 text-slate-300 transition hover:bg-white/10 hover:text-white light:border-slate-900/15 light:text-slate-600 light:hover:text-slate-900"
            >
              {clipboardFeedback === "Pasted!" ? (
                <Check className="h-5 w-5 text-emerald-400" />
              ) : (
                <ClipboardPaste className="h-5 w-5" />
              )}
              {clipboardFeedback ? (
                <span className="absolute -top-8 left-1/2 -translate-x-1/2 rounded-md bg-slate-900/90 backdrop-blur-md px-2 py-0.5 text-[11px] font-semibold text-emerald-300 shadow-md border border-white/10 whitespace-nowrap">
                  {clipboardFeedback}
                </span>
              ) : null}
            </button>
          </div>
        </label>

        <div className="mt-4 flex gap-3">
          <button
            type="button"
            onClick={fetchInfo}
            disabled={loading || !url.trim()}
            className="inline-flex min-h-12 flex-1 min-w-0 items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 sm:px-6 text-sm font-semibold text-white shadow-sm shadow-sky-500/20 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {loading ? (
              <Loader2 className="h-5 w-5 animate-spin shrink-0" />
            ) : (
              <Download className="h-5 w-5 shrink-0" />
            )}
            <span className="truncate">{loading ? "Fetching…" : "Fetch video"}</span>
          </button>
          <button
            type="button"
            onClick={reset}
            className="inline-flex min-h-12 flex-1 sm:flex-none min-w-0 items-center justify-center gap-2 rounded-xl bg-red-600 text-white font-semibold shadow-sm hover:bg-red-500 px-4 sm:px-6 text-sm transition"
          >
            <Eraser className="h-4 w-4 shrink-0" />
            <span>Clear</span>
          </button>
        </div>

        <div className="mt-4">
          <button
            type="button"
            onClick={() => setShowCookies((v) => !v)}
            className="text-xs font-medium text-slate-400 underline-offset-4 hover:underline light:text-slate-600"
          >
            {showCookies
              ? "Hide your-cookies option"
              : "Blocked? Use your own YouTube cookies (optional)"}
          </button>
          {showCookies ? (
            <div className="mt-3 rounded-2xl border border-white/10 p-4 light:border-slate-900/10">
              <div className="mb-4 rounded-xl border border-white/5 bg-white/[0.02] p-3.5 text-xs light:border-slate-900/5 light:bg-slate-50">
                <div className="mb-2.5 font-semibold text-slate-200 light:text-slate-800">
                  Quick Steps to Export &amp; Add Cookies:
                </div>
                <ol className="space-y-2 text-slate-300 light:text-slate-600">
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-red-500/20 text-[11px] font-bold text-red-400">
                      1
                    </span>
                    <span>
                      Install the free browser extension{" "}
                      <a
                        href="https://chromewebstore.google.com/detail/get-cookiestxt-locally/cclelndahbckbenkjhflpdbgdldlbecc"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-red-400 underline decoration-red-400/40 underline-offset-2 hover:text-red-300"
                      >
                        Get cookies.txt LOCALLY
                      </a>{" "}
                      (available for Chrome, Edge, Brave, and Firefox).
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-red-500/20 text-[11px] font-bold text-red-400">
                      2
                    </span>
                    <span>
                      Open{" "}
                      <a
                        href="https://www.youtube.com"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-slate-200 underline decoration-slate-400/40 hover:text-white light:text-slate-800"
                      >
                        YouTube.com
                      </a>{" "}
                      in a new tab and make sure you are logged in to your account.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-red-500/20 text-[11px] font-bold text-red-400">
                      3
                    </span>
                    <span>
                      Click the extension icon in your browser toolbar and click{" "}
                      <strong className="text-white light:text-slate-900">&quot;Export&quot;</strong> to download the{" "}
                      <code className="rounded bg-white/10 px-1 py-0.5 font-mono text-[11px] text-red-300 light:bg-slate-200 light:text-red-700">cookies.txt</code> file (or copy the text).
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-red-500/20 text-[11px] font-bold text-red-400">
                      4
                    </span>
                    <span>
                      Paste the copied text in the box below or click{" "}
                      <strong className="text-white light:text-slate-900">&quot;Drop cookies.txt file&quot;</strong>.
                    </span>
                  </li>
                </ol>
                <p className="mt-3 border-t border-white/5 pt-2.5 text-[11px] text-slate-400 light:border-slate-900/5 light:text-slate-500">
                  🔒 <strong>Privacy note:</strong> Cookies are stored only in your local browser and sent solely to authenticate stream requests. They are never saved to our server or database.
                </p>
              </div>
              <textarea
                value={cookiesText}
                onChange={(e) => setCookiesText(e.target.value)}
                placeholder="Paste your cookies.txt content here…"
                rows={4}
                spellCheck={false}
                className="mt-3 min-h-24 w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 font-mono text-xs text-white outline-none transition placeholder:text-slate-600 focus:border-red-500 light:border-slate-900/10 light:bg-white light:text-slate-900 light:placeholder:text-slate-400"
              />
              {cookieStatus ? (
                <div
                  className={`mt-2 flex items-start gap-2 rounded-xl p-3 text-xs leading-5 ${
                    cookieStatus.valid
                      ? "border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 light:text-emerald-800"
                      : "border border-amber-500/30 bg-amber-500/10 text-amber-200 light:text-amber-800"
                  }`}
                >
                  {cookieStatus.valid ? (
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  ) : (
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  )}
                  <span>{cookieStatus.message}</span>
                </div>
              ) : null}
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-white/15 px-4 text-xs font-semibold text-slate-300 transition hover:bg-white/10 hover:text-white light:border-slate-900/15 light:text-slate-600 light:hover:text-slate-900">
                  Drop cookies.txt file
                  <input
                    type="file"
                    accept=".txt,text/plain"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      f.text()
                        .then((t) => setCookiesText(t))
                        .catch(() => {});
                      e.target.value = "";
                    }}
                  />
                </label>
                {cookiesText.trim() ? (
                  <button
                    type="button"
                    onClick={() => {
                      setCookiesText("");
                      try {
                        localStorage.removeItem(YT_COOKIES_KEY);
                      } catch {
                        /* ignore */
                      }
                    }}
                    className="text-xs font-medium text-slate-400 underline-offset-4 hover:underline light:text-slate-600"
                  >
                    Forget saved cookies
                  </button>
                ) : null}
              </div>
              <DpdpNotice purpose="Optional cookies are stored only in your browser's localStorage and sent to the Toolverse download server solely to fetch your requested video." />
            </div>
          ) : null}
        </div>

        {error ? (
          <div className="mt-4 rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm leading-6 text-red-200 light:text-red-700">
            {error}
          </div>
        ) : null}

        {details ? (
          <div className="mt-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4">
            <div className="flex gap-3">
              {details.thumbnail ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={details.thumbnail}
                  alt=""
                  className="h-20 w-36 shrink-0 rounded-xl object-cover"
                />
              ) : null}
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-semibold text-emerald-200 light:text-emerald-700">
                  <Check className="h-4 w-4 shrink-0" />
                  <span className="truncate">{details.title}</span>
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  {[details.uploader, details.duration]
                    .filter(Boolean)
                    .join(" • ")}
                </p>
              </div>
            </div>

            {/* Details Card */}

            {/* Clip / Timestamp Range */}
            <div className="mt-4 grid grid-cols-2 gap-2.5 rounded-xl border border-white/10 bg-white/[0.02] p-3 light:border-slate-900/10">
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-slate-400">
                  Clip start (optional, e.g. 00:30)
                </span>
                <input
                  type="text"
                  value={clipStart}
                  onChange={(e) => setClipStart(e.target.value)}
                  placeholder="00:00"
                  className="h-9 w-full rounded-lg border border-white/10 bg-white/[0.03] px-3 text-xs text-white outline-none focus:border-sky-500 light:border-slate-900/10 light:bg-white light:text-slate-900"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-slate-400">
                  Clip end (optional, e.g. 01:15)
                </span>
                <input
                  type="text"
                  value={clipEnd}
                  onChange={(e) => setClipEnd(e.target.value)}
                  placeholder="01:00"
                  className="h-9 w-full rounded-lg border border-white/10 bg-white/[0.03] px-3 text-xs text-white outline-none focus:border-sky-500 light:border-slate-900/10 light:bg-white light:text-slate-900"
                />
              </label>
            </div>

            {/* Video Qualities List */}
            {videoResources.length ? (
              <>
                <p className="mt-4 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Video qualities
                </p>
                <div className="mt-2 overflow-hidden rounded-xl border border-white/10 light:border-slate-900/10">
                  {videoResources.map((v) => (
                    <div
                      key={v.id}
                      className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-white/5 p-3.5 sm:px-4 sm:py-3 last:border-0 light:border-slate-900/5"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="inline-flex h-9 w-16 shrink-0 items-center justify-center rounded-lg bg-white/5 text-sm font-bold text-white light:bg-slate-900/5 light:text-slate-900">
                          {v.quality}p
                        </span>
                        <p className="text-xs text-slate-300 light:text-slate-600 font-medium">
                          {[
                            v.sizeLabel,
                            v.hasAudio
                              ? "with audio"
                              : v.directUrl
                              ? "video only (no audio)"
                              : null,
                            v.fps ? `${v.fps}fps` : null,
                          ]
                            .filter(Boolean)
                            .join(" • ") || "—"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDownload(v)}
                        disabled={downloadingId === v.id}
                        className="inline-flex min-h-10 w-full sm:w-auto shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-60"
                      >
                        {downloadingId === v.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Download className="h-4 w-4" />
                        )}
                        {downloadingId === v.id ? "Preparing…" : "Download"}
                      </button>
                    </div>
                  ))}
                </div>
              </>
            ) : null}

            {/* Audio Only List */}
            {audioResources.length ? (
              <>
                <p className="mt-4 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Audio only
                </p>
                <div className="mt-2 overflow-hidden rounded-xl border border-white/10 light:border-slate-900/10">
                  {audioResources.map((a) => (
                    <div
                      key={a.id}
                      className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-white/5 p-3.5 sm:px-4 sm:py-3 last:border-0 light:border-slate-900/5"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="inline-flex h-9 w-16 shrink-0 items-center justify-center rounded-lg bg-white/5 text-sm font-bold text-white light:bg-slate-900/5 light:text-slate-900">
                          <Music className="h-4 w-4" />
                        </span>
                        <p className="text-xs text-slate-300 light:text-slate-600 font-medium">
                          {[
                            a.sizeLabel,
                            a.directUrl
                              ? `${(a.ext || "M4A").toUpperCase()} audio`
                              : "MP3 audio",
                          ]
                            .filter(Boolean)
                            .join(" • ")}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDownload(a)}
                        disabled={downloadingId === a.id}
                        className="inline-flex min-h-10 w-full sm:w-auto shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-60"
                      >
                        {downloadingId === a.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Download className="h-4 w-4" />
                        )}
                        {downloadingId === a.id ? "Preparing…" : "Download"}
                      </button>
                    </div>
                  ))}
                </div>
              </>
            ) : null}

            {/* Subtitles / Transcript */}
            <div className="mt-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Subtitles / Transcript
              </p>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {(["srt", "vtt", "txt"] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => handleSubtitleDownload(fmt)}
                    disabled={subDownloading !== null}
                    className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 text-xs font-semibold uppercase text-slate-200 transition hover:border-emerald-400/40 hover:bg-emerald-500/10 hover:text-emerald-200 disabled:opacity-50 light:border-slate-900/10 light:bg-white light:text-slate-800"
                  >
                    {subDownloading === fmt ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FileText className="h-3.5 w-3.5" />
                    )}
                    <span>{fmt.toUpperCase()}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}

        {/* Instant Thumbnails (100% client-side) */}
        {videoId ? (
          <div className="mt-5 rounded-2xl border border-white/10 bg-white/[0.02] p-4 light:border-slate-900/10 light:bg-slate-50">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300 light:text-slate-700">
                <ImageIcon className="h-4 w-4 text-red-400" />
                <span>Thumbnail</span>
              </p>
            </div>
            <div className="mt-3 w-full">
              {[
                { variant: "maxresdefault" as const, label: "4K", sub: "1280×720+" },
              ].map((t) => (
                <div
                  key={t.variant}
                  className="overflow-hidden rounded-xl border border-white/10 bg-slate-950/40 sm:flex sm:items-center light:border-slate-900/10 light:bg-white"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`https://i.ytimg.com/vi/${videoId}/${t.variant}.jpg`}
                    alt={`${t.label} thumbnail`}
                    className="aspect-video w-full shrink-0 object-cover sm:w-44"
                  />
                  <div className="flex flex-1 items-center justify-between gap-3 px-3 py-2.5 sm:px-4">
                    <div>
                      <p className="text-xs font-bold text-white sm:text-sm light:text-slate-900">
                        {t.label}
                      </p>
                      <p className="text-[11px] text-slate-400">{t.sub}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleThumbnailDownload(t.variant, t.label)}
                      disabled={thumbDownloading === t.variant}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-60"
                    >
                      {thumbDownloading === t.variant ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      <span>Save</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <div className="mt-10">
        <HowToUse
          title="How to use the YouTube Downloader"
          subtitle=""
          steps={[
            {
              title: "Find your video",
              description: "Open any YouTube video, Short, or music track.",
              icon: <Clapperboard className="h-5 w-5" />,
            },
            {
              title: "Copy the link",
              description: "Tap Share and choose Copy link.",
              icon: <Link2 className="h-5 w-5" />,
            },
            {
              title: "Paste the URL",
              description: "Paste the link above or tap the clipboard button.",
              icon: <ClipboardPaste className="h-5 w-5" />,
            },
            {
              title: "Fetch the video",
              description: "Tap Fetch video to load MP4 qualities, MP3, and subtitles.",
              icon: <Download className="h-5 w-5" />,
            },
            {
              title: "Pick what to save",
              description: "Download up to 4K MP4, MP3 audio, SRT/VTT/TXT captions, or 4K thumbnails.",
              icon: <Music className="h-5 w-5" />,
            },
            {
              title: "Watch offline",
              description: "Saves directly to your device for offline playback anytime.",
              icon: <Check className="h-5 w-5" />,
            },
          ]}
        />
      </div>
    </Container>
  );
}
