"use client";

import { BackButton } from "@/components/BackButton";
import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Clapperboard,
  ClipboardPaste,
  Download,
  Eraser,
  Film,
  Image as ImageIcon,
  Link2,
  Loader2,
} from "lucide-react";
import { Container } from "@/components/Container";
import { DpdpNotice } from "@/components/DpdpNotice";
import { HowToUse } from "@/components/HowToUse";
import { PRIVATE_YT_BACKEND, PRIVATE_YT_KEY } from "@/lib/downloadServers";
import { apiFetch, downloadFile, isNative, readTextNative } from "@/lib/capacitor";

const inputClass =
  "min-h-12 w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-sky-500 light:border-slate-900/10 light:bg-white light:text-slate-900 light:placeholder:text-slate-400";

type ServerResource = {
  id: string;
  quality: number;
  ext: string;
  size: number;
  sizeLabel: string | null;
  hasAudio: boolean;
  fps: number | null;
  audioOnly?: boolean;
  isImage?: boolean;
  directUrl?: string;
};

type MediaDetails = {
  title: string;
  thumbnail: string | null;
  uploader: string | null;
};

function sanitizeForFilename(title: string): string {
  return (title || "social_media")
    .replace(/[/\\?%*:|"<>#]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

function detectPlatform(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  try {
    const parsed = new URL(s.startsWith("http") ? s : `https://${s}`);
    const host = parsed.hostname.toLowerCase();
    if (host.includes("tiktok.com")) return "TikTok";
    if (host === "x.com" || host.endsWith(".x.com") || host.includes("twitter.com") || host === "t.co")
      return "X (Twitter)";
    if (host.includes("linkedin.com") || host === "lnkd.in") return "LinkedIn";
    if (host.includes("pinterest.") || host === "pin.it") return "Pinterest";
    if (host.includes("threads.net") || host.includes("threads.com")) return "Threads";
    if (host.includes("twitch.tv")) return "Twitch";
    if (host.includes("vimeo.com")) return "Vimeo";
    if (host.includes("dailymotion.com") || host === "dai.ly") return "Dailymotion";
    if (host.includes("snapchat.com")) return "Snapchat";
    if (host.includes("sharechat.com")) return "ShareChat";
    if (host.includes("mojapp.in")) return "Moj";
    return null;
  } catch {
    return null;
  }
}

export default function VideoDownloaderPage() {
  const [url, setUrl] = useState("");
  const serverUrl = PRIVATE_YT_BACKEND;
  const ytKey = PRIVATE_YT_KEY;

  const [loading, setLoading] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [clipStart, setClipStart] = useState("");
  const [clipEnd, setClipEnd] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<MediaDetails | null>(null);
  const [serverResources, setServerResources] = useState<ServerResource[] | null>(null);
  const [clipboardFeedback, setClipboardFeedback] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const detectedPlatform = detectPlatform(url);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const prefill =
        params.get("url") ||
        sessionStorage.getItem("toolverse_prefill_url") ||
        sessionStorage.getItem("toolverse_prefill_input");
      if (prefill && detectPlatform(prefill)) {
        setUrl(prefill);
        sessionStorage.removeItem("toolverse_prefill_url");
        sessionStorage.removeItem("toolverse_prefill_input");
      } else if (isNative()) {
        readTextNative().then((clip) => {
          if (clip && detectPlatform(clip)) {
            setUrl(clip.trim());
          }
        });
      }
    } catch {
      /* ignore */
    }
  }, []);

  const handlePaste = async () => {
    try {
      const text = isNative()
        ? await readTextNative()
        : await navigator.clipboard.readText();
      if (text?.trim()) {
        setUrl(text.trim());
        setError(null);
        setClipboardFeedback("Pasted!");
        setTimeout(() => setClipboardFeedback(null), 1500);
      }
    } catch {
      setClipboardFeedback("Clipboard unavailable");
      setTimeout(() => setClipboardFeedback(null), 2000);
    }
  };

  const handleClear = () => {
    if (abortRef.current) abortRef.current.abort();
    setUrl("");
    setError(null);
    setDetails(null);
    setServerResources(null);
    setLoading(false);
  };

  const handleFetch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const targetUrl = url.trim();
    if (!detectPlatform(targetUrl)) {
      setError("Please enter a valid video or social media URL from a supported platform.");
      return;
    }

    const normalizedUrl = targetUrl.startsWith("http") ? targetUrl : `https://${targetUrl}`;
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    setDetails(null);
    setServerResources(null);

    try {
      const base = serverUrl.trim().replace(/\/+$/, "");
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (ytKey) headers["x-api-key"] = ytKey;

      const res = await apiFetch(`${base}/api/info`, {
        method: "POST",
        headers,
        body: JSON.stringify({ url: normalizedUrl }),
        signal: controller.signal,
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || `Failed to fetch media (HTTP ${res.status})`);
      }

      const resources: ServerResource[] = Array.isArray(data?.resources) ? data.resources : [];
      if (resources.length === 0) {
        throw new Error("No downloadable video or image was found on this link.");
      }

      setDetails({
        title: data?.title || `${detectedPlatform || "Social"} Media`,
        thumbnail: data?.thumbnail || null,
        uploader: data?.uploader || null,
      });
      setServerResources(resources);
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Failed to fetch media.");
    } finally {
      setLoading(false);
    }
  };

  const buildDownloadUrl = (resItem: ServerResource) => {
    const base = serverUrl.trim().replace(/\/+$/, "");
    const params = new URLSearchParams();
    params.set("url", url.trim().startsWith("http") ? url.trim() : `https://${url.trim()}`);
    params.set("id", resItem.id);
    if (resItem.directUrl) params.set("direct_url", resItem.directUrl);
    if (resItem.isImage) params.set("is_image", "1");
    if (resItem.ext) params.set("ext", resItem.ext);
    if (details?.title) params.set("title", sanitizeForFilename(details.title));
    if (clipStart.trim()) params.set("start", clipStart.trim());
    if (clipEnd.trim()) params.set("end", clipEnd.trim());
    if (ytKey) params.set("key", ytKey);
    return `${base}/api/download?${params.toString()}`;
  };

  const handleDownload = async (resItem: ServerResource) => {
    setDownloadingId(resItem.id);
    setError(null);
    try {
      const dlUrl = buildDownloadUrl(resItem);
      const ext = resItem.ext || (resItem.isImage ? "jpg" : "mp4");
      const filename = `${sanitizeForFilename(details?.title || "social_media")}.${ext}`;
      if (isNative()) {
        await downloadFile(dlUrl, filename);
      } else {
        const res = await fetch(dlUrl);
        if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
        const blob = await res.blob();
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = blobUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Download failed.");
    } finally {
      setDownloadingId((prev) => (prev === resItem.id ? null : prev));
    }
  };

  const videos = (serverResources || []).filter((r) => !r.isImage && !r.audioOnly);
  const images = (serverResources || []).filter((r) => r.isImage);

  return (
    <Container className="py-12 sm:py-16">
      <div className="mb-8">
        <BackButton fallbackHref="/tools/download-tools" />
      </div>
      <div className="mx-auto max-w-3xl text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
          All-in-One Downloader
        </h1>
        <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">
          Download videos and images from social media and video platforms in HD — Free, fast, private.
        </p>
      </div>

      <div className="mx-auto mt-10 max-w-3xl rounded-3xl border border-white/10 bg-white/[0.03] p-4 sm:p-6 light:border-slate-900/10 light:bg-white">
        <label className="block">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-sm font-medium text-slate-300 light:text-slate-700">
              Video or Post URL
            </span>
            {detectedPlatform && (
              <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-400">
                {detectedPlatform}
              </span>
            )}
          </div>
          <div className="flex gap-2">
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleFetch()}
              placeholder="Paste TikTok, X, LinkedIn, Pinterest, Threads, Twitch, Vimeo, Dailymotion, Snapchat, ShareChat, or Moj URL..."
              className={inputClass}
              inputMode="url"
            />
            <button
              type="button"
              onClick={handlePaste}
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
            onClick={() => handleFetch()}
            disabled={loading || !url.trim()}
            className="inline-flex min-h-12 flex-1 min-w-0 items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 sm:px-6 text-sm font-semibold text-white shadow-sm shadow-sky-500/20 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {loading ? (
              <Loader2 className="h-5 w-5 animate-spin shrink-0" />
            ) : (
              <Download className="h-5 w-5 shrink-0" />
            )}
            <span className="truncate">{loading ? "Fetching…" : "Fetch media"}</span>
          </button>
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex min-h-12 flex-1 sm:flex-none min-w-0 items-center justify-center gap-2 rounded-xl bg-red-600 text-white font-semibold shadow-sm hover:bg-red-500 px-4 sm:px-6 text-sm transition"
          >
            <Eraser className="h-4 w-4 shrink-0" />
            <span>Clear</span>
          </button>
        </div>

        {error && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 p-3.5 text-sm text-red-300 light:text-red-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {details && serverResources && (
          <div className="mt-6 rounded-2xl border border-white/10 bg-white/[0.03] p-5 light:border-slate-900/10 light:bg-white">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              {details.thumbnail && (
                <img
                  src={details.thumbnail}
                  alt={details.title}
                  className="h-24 w-24 shrink-0 rounded-xl object-cover border border-white/10"
                />
              )}
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-base font-semibold text-white light:text-slate-900">
                  {details.title}
                </h2>
                {details.uploader && (
                  <p className="mt-1 text-xs text-slate-400 light:text-slate-600">
                    By {details.uploader}
                  </p>
                )}
                <p className="mt-1 text-xs text-slate-500">
                  {videos.length} video(s) · {images.length} image(s)
                </p>
              </div>
            </div>

            {videos.length > 0 && (
              <div className="mt-4 grid grid-cols-2 gap-2.5 rounded-xl border border-white/10 bg-white/[0.02] p-3 light:border-slate-900/10">
                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-slate-400">
                    Clip start (optional, e.g. 00:15)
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
                    Clip end (optional, e.g. 00:45)
                  </span>
                  <input
                    type="text"
                    value={clipEnd}
                    onChange={(e) => setClipEnd(e.target.value)}
                    placeholder="00:45"
                    className="h-9 w-full rounded-lg border border-white/10 bg-white/[0.03] px-3 text-xs text-white outline-none focus:border-sky-500 light:border-slate-900/10 light:bg-white light:text-slate-900"
                  />
                </label>
              </div>
            )}

            {videos.length > 0 && (
              <div className="mt-5">
                <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <Film className="h-3.5 w-3.5 text-sky-400" />
                  Videos
                </h3>
                <div className="space-y-2">
                  {videos.map((v) => (
                    <div
                      key={v.id}
                      className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3 light:border-slate-200 light:bg-slate-50"
                    >
                      <div className="flex items-center gap-3">
                        <span className="rounded-md bg-sky-500/15 px-2 py-0.5 text-xs font-semibold text-sky-400">
                          {v.quality ? `${v.quality}p` : "HD"}
                        </span>
                        <span className="text-sm font-medium uppercase text-slate-200 light:text-slate-800">
                          {v.ext || "mp4"}
                        </span>
                        {v.sizeLabel && (
                          <span className="text-xs text-slate-500">{v.sizeLabel}</span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDownload(v)}
                        disabled={downloadingId === v.id}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-white transition ${
                          downloadingId === v.id
                            ? "bg-emerald-500/60 cursor-not-allowed"
                            : "bg-emerald-600 hover:bg-emerald-500"
                        }`}
                      >
                        {downloadingId === v.id ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>Downloading...</span>
                          </>
                        ) : (
                          <>
                            <Download className="h-3.5 w-3.5" />
                            <span>Download</span>
                          </>
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {images.length > 0 && (
              <div className="mt-5">
                <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <ImageIcon className="h-3.5 w-3.5 text-sky-400" />
                  Images
                </h3>
                <div className="space-y-2">
                  {images.map((img, idx) => (
                    <div
                      key={img.id}
                      className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3 light:border-slate-200 light:bg-slate-50"
                    >
                      <div className="flex items-center gap-3">
                        <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-400">
                          {img.sizeLabel || "Original"}
                        </span>
                        <span className="text-sm font-medium uppercase text-slate-200 light:text-slate-800">
                          Image {images.length > 1 ? idx + 1 : ""} ({img.ext || "jpg"})
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDownload(img)}
                        disabled={downloadingId === img.id}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-white transition ${
                          downloadingId === img.id
                            ? "bg-emerald-500/60 cursor-not-allowed"
                            : "bg-emerald-600 hover:bg-emerald-500"
                        }`}
                      >
                        {downloadingId === img.id ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>Downloading...</span>
                          </>
                        ) : (
                          <>
                            <Download className="h-3.5 w-3.5" />
                            <span>Download</span>
                          </>
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="mt-5 border-t border-white/10 pt-4 light:border-slate-900/10">
          <p className="text-xs leading-relaxed text-slate-400 light:text-slate-600">
            <span className="font-semibold text-slate-300 light:text-slate-700">Supported Sites:- </span>
            TikTok · X · LinkedIn · Pinterest · Threads · Twitch · Vimeo · Dailymotion · Snapchat · ShareChat · Moj
          </p>
        </div>
      </div>

      <div className="mt-10">
        <HowToUse
          title="How to use the Video & Image Downloader"
          subtitle=""
          steps={[
            {
              title: "Find your post",
              description:
                "Open any supported social or video platform and copy the post or video link.",
              icon: <Clapperboard className="h-5 w-5" />,
            },
            {
              title: "Copy the link",
              description:
                "Tap Share on the post and choose Copy link to copy the URL to your clipboard.",
              icon: <Link2 className="h-5 w-5" />,
            },
            {
              title: "Paste the URL",
              description:
                "Paste the copied link into the input field above — or tap the clipboard button to paste automatically.",
              icon: <ClipboardPaste className="h-5 w-5" />,
            },
            {
              title: "Fetch the media",
              description:
                "Click Fetch media and wait a few seconds while the preview and available qualities load.",
              icon: <Download className="h-5 w-5" />,
            },
            {
              title: "Pick video or image",
              description:
                "Choose your preferred MP4 video quality or original image resolution.",
              icon: <Film className="h-5 w-5" />,
            },
            {
              title: "Save offline anytime",
              description:
                "The file saves directly to your device — watch or share it anytime without internet.",
              icon: <Check className="h-5 w-5" />,
            },
          ]}
        />
        <div className="mt-6">
          <DpdpNotice purpose="fetching and downloading public media from supported social & video URLs you provide" />
        </div>
      </div>
    </Container>
  );
}
