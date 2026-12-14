"use client";

import { BackButton } from "@/components/BackButton";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  ClipboardPaste,
  Download,
  Eraser,
  Film,
  Image as ImageIcon,
  Loader2,
  Music,
} from "lucide-react";
import { Container } from "@/components/Container";
import { DpdpNotice } from "@/components/DpdpNotice";
import { HowToUse } from "@/components/HowToUse";
import { PRIVATE_YT_BACKEND, PRIVATE_YT_KEY } from "@/lib/downloadServers";
import { apiFetch, downloadFile, isNative, readTextNative } from "@/lib/capacitor";

const inputClass =
  "min-h-12 w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-sky-500 light:border-slate-900/10 light:bg-white light:text-slate-900 light:placeholder:text-slate-400";

export type SocialPlatform = "tiktok" | "twitter" | "reddit";

export type SocialStep = {
  title: string;
  description: string;
  icon: React.ReactNode;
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
  isImage?: boolean;
  directUrl?: string;
};

type MediaDetails = {
  title: string;
  thumbnail: string | null;
  uploader: string | null;
};

const PLATFORM_PATTERNS: Record<SocialPlatform, RegExp> = {
  tiktok: /(?:^|\.)(?:tiktok\.com|vm\.tiktok\.com|vt\.tiktok\.com)$/i,
  twitter: /(?:^|\.)(?:x\.com|twitter\.com|t\.co|vxtwitter\.com|fxtwitter\.com)$/i,
  reddit: /(?:^|\.)(?:reddit\.com|redd\.it|v\.redd\.it)$/i,
};

function matchesPlatformUrl(input: string, platform: SocialPlatform): boolean {
  const s = input.trim();
  if (!s) return false;
  try {
    const parsed = new URL(s.startsWith("http") ? s : `https://${s}`);
    return PLATFORM_PATTERNS[platform].test(parsed.hostname);
  } catch {
    return false;
  }
}

function sanitizeForFilename(title: string, fallback: string): string {
  return (title || fallback)
    .replace(/[/\\?%*:|"<>#]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

export function SocialMediaDownloader({
  platform,
  title,
  subtitle,
  inputLabel,
  placeholder,
  invalidUrlMessage,
  defaultFilename,
  howToTitle,
  howToSteps,
  dpdpPurpose,
}: {
  platform: SocialPlatform;
  title: string;
  subtitle: string;
  inputLabel: string;
  placeholder: string;
  invalidUrlMessage: string;
  defaultFilename: string;
  howToTitle: string;
  howToSteps: SocialStep[];
  dpdpPurpose: string;
}) {
  const [url, setUrl] = useState("");
  const serverUrl = PRIVATE_YT_BACKEND;
  const ytKey = PRIVATE_YT_KEY;

  const [loading, setLoading] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<MediaDetails | null>(null);
  const [serverResources, setServerResources] = useState<ServerResource[] | null>(null);
  const [clipboardFeedback, setClipboardFeedback] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const prefill =
        params.get("url") ||
        sessionStorage.getItem("toolverse_prefill_url") ||
        sessionStorage.getItem("toolverse_prefill_input");
      if (prefill && matchesPlatformUrl(prefill, platform)) {
        setUrl(prefill);
        sessionStorage.removeItem("toolverse_prefill_url");
        sessionStorage.removeItem("toolverse_prefill_input");
      } else if (isNative()) {
        readTextNative()
          .then((clip) => {
            if (clip && matchesPlatformUrl(clip, platform)) {
              setUrl(clip.trim());
            }
          })
          .catch(() => {});
      }
    } catch {
      /* ignore */
    }
  }, [platform]);

  const videos = useMemo(
    () => (serverResources || []).filter((r) => !r.isImage && !r.audioOnly),
    [serverResources]
  );
  const images = useMemo(
    () => (serverResources || []).filter((r) => r.isImage),
    [serverResources]
  );
  const audios = useMemo(
    () => (serverResources || []).filter((r) => r.audioOnly),
    [serverResources]
  );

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
    abortRef.current?.abort();
    setUrl("");
    setError(null);
    setDetails(null);
    setServerResources(null);
    setLoading(false);
    setLoadingStatus(null);
  };

  const handleFetch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const targetUrl = url.trim();
    if (!matchesPlatformUrl(targetUrl, platform)) {
      setError(invalidUrlMessage);
      return;
    }

    const normalizedUrl = targetUrl.startsWith("http") ? targetUrl : `https://${targetUrl}`;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setLoadingStatus("Fetching media…");
    setError(null);
    setDetails(null);
    setServerResources(null);

    try {
      const base = serverUrl.trim().replace(/\/+$/, "");
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (ytKey) headers["x-api-key"] = ytKey;

      let data: Record<string, unknown> | null = null;
      let lastErr: Error | null = null;

      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          if (attempt === 2) {
            setLoadingStatus("Server is waking up, retrying…");
            await new Promise((r) => setTimeout(r, 2000));
          }
          const res = await apiFetch(`${base}/api/info`, {
            method: "POST",
            headers,
            body: JSON.stringify({ url: normalizedUrl }),
            signal: controller.signal,
          });
          const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
          if (!res.ok) {
            throw new Error(
              (json?.error as string) || `Failed to fetch media (HTTP ${res.status})`
            );
          }
          data = json;
          lastErr = null;
          break;
        } catch (fetchErr: unknown) {
          const errObj = fetchErr instanceof Error ? fetchErr : new Error("Request failed");
          lastErr = errObj;
          if (errObj.name === "AbortError") throw errObj;
          const isTransient = /failed to fetch|network|timeout|connection|502|503|504/i.test(
            errObj.message
          );
          if (!isTransient || attempt >= 2) break;
        }
      }

      if (lastErr) throw lastErr;

      const resources: ServerResource[] = Array.isArray(data?.resources)
        ? (data.resources as ServerResource[])
        : [];
      if (resources.length === 0) {
        throw new Error("No downloadable video, image, or audio was found on this link.");
      }

      setDetails({
        title: (data?.title as string) || title,
        thumbnail: (data?.thumbnail as string) || null,
        uploader: (data?.uploader as string) || null,
      });
      setServerResources(resources);
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Failed to fetch media.");
    } finally {
      setLoading(false);
      setLoadingStatus(null);
    }
  };

  const buildDownloadUrl = (resItem: ServerResource) => {
    const base = serverUrl.trim().replace(/\/+$/, "");
    const params = new URLSearchParams();
    params.set("url", url.trim().startsWith("http") ? url.trim() : `https://${url.trim()}`);
    params.set("format_id", resItem.id);
    params.set("audio", resItem.audioOnly ? "1" : "0");
    if (resItem.directUrl) params.set("direct_url", resItem.directUrl);
    if (details?.title) params.set("title", sanitizeForFilename(details.title, defaultFilename));
    if (ytKey) params.set("api_key", ytKey);
    return `${base}/api/download?${params.toString()}`;
  };

  const handleDownload = async (resItem: ServerResource) => {
    setDownloadingId(resItem.id);
    setError(null);
    try {
      const dlUrl = buildDownloadUrl(resItem);
      const ext = resItem.ext || (resItem.audioOnly ? "mp3" : resItem.isImage ? "jpg" : "mp4");
      const filename = `${sanitizeForFilename(details?.title || defaultFilename, defaultFilename)}.${ext}`;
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

  return (
    <Container className="py-12 sm:py-16">
      <div className="mb-8">
        <BackButton fallbackHref="/tools/download-tools" />
      </div>
      <div className="mx-auto max-w-3xl text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">{title}</h1>
        <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">{subtitle}</p>
      </div>

      <div className="mx-auto mt-10 max-w-3xl rounded-3xl border border-white/10 bg-white/[0.03] p-4 sm:p-6 light:border-slate-900/10 light:bg-white">
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-slate-300 light:text-slate-700">
            {inputLabel}
          </span>
          <div className="flex gap-2">
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleFetch()}
              placeholder={placeholder}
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
            <span className="truncate">{loading ? loadingStatus || "Fetching…" : "Fetch media"}</span>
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
                // eslint-disable-next-line @next/next/no-img-element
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
                  {audios.length > 0 ? ` · ${audios.length} audio` : ""}
                </p>
              </div>
            </div>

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

            {audios.length > 0 && (
              <div className="mt-5">
                <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <Music className="h-3.5 w-3.5 text-sky-400" />
                  Audio
                </h3>
                <div className="space-y-2">
                  {audios.map((aud) => (
                    <div
                      key={aud.id}
                      className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3 light:border-slate-200 light:bg-slate-50"
                    >
                      <div className="flex items-center gap-3">
                        <span className="rounded-md bg-violet-500/15 px-2 py-0.5 text-xs font-semibold text-violet-400">
                          MP3
                        </span>
                        <span className="text-sm font-medium text-slate-200 light:text-slate-800">
                          {aud.sizeLabel || "Original Audio"}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDownload(aud)}
                        disabled={downloadingId === aud.id}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-white transition ${
                          downloadingId === aud.id
                            ? "bg-emerald-500/60 cursor-not-allowed"
                            : "bg-emerald-600 hover:bg-emerald-500"
                        }`}
                      >
                        {downloadingId === aud.id ? (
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
      </div>

      <div className="mt-10">
        <HowToUse title={howToTitle} subtitle="" steps={howToSteps} />
        <div className="mt-6">
          <DpdpNotice purpose={dpdpPurpose} />
        </div>
      </div>
    </Container>
  );
}
