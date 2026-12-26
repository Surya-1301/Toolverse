"use client";

import { BackButton } from "@/components/BackButton";

import { useRef, useState } from "react";
import {
  AudioLines,
  Check,
  ClipboardPaste,
  Download,
  Eraser,
  FileText,
  ImageDown,
  Link2,
  ListMusic,
  Loader2,
  Music,
} from "lucide-react";
import { Container } from "@/components/Container";
import { HowToUse } from "@/components/HowToUse";
import {
  PRIVATE_YT_BACKEND,
  PRIVATE_YE_BACKEND,
  PRIVATE_YT_KEY,
} from "@/lib/downloadServers";
import { apiFetch, downloadFile, isNative, readTextNative } from "@/lib/capacitor";

function isYouTube(u: string): boolean {
  return /(?:youtube\.com|youtu\.be)/i.test(u);
}

const inputClass =
  "min-h-12 w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-sky-500 light:border-slate-900/10 light:bg-white light:text-slate-900 light:placeholder:text-slate-400";

const selectClass =
  "min-h-11 rounded-xl border border-white/10 bg-slate-950 px-3 text-sm font-medium text-white outline-none transition focus:border-sky-500 light:border-slate-900/10 light:bg-white light:text-slate-900";

type MediaDetails = {
  title: string;
  thumbnail: string | null;
  duration: string | null;
  uploader: string | null;
};

type PlaylistTrack = {
  title: string;
  artist: string;
  duration: number | null;
  url: string;
  query: string;
};

type PlaylistDetails = {
  title: string;
  thumbnail: string | null;
  tracks: PlaylistTrack[];
};

function isPlaylistOrAlbumUrl(u: string): boolean {
  return (
    /open\.spotify\.com\/(playlist|album)\//i.test(u) ||
    /[?&]list=/i.test(u) ||
    /soundcloud\.com\/[^/]+\/sets\//i.test(u) ||
    /archive\.org\/details\//i.test(u)
  );
}

function fmtDuration(sec: unknown): string | null {
  const s = Number(sec);
  if (!s || s <= 0) return null;
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return `${m}:${String(r).padStart(2, "0")}`;
}

export default function MusicDownloaderPage() {
  const [url, setUrl] = useState("");
  const [format, setFormat] = useState("mp3");
  const ytKey = PRIVATE_YT_KEY;
  const [activeServer, setActiveServer] = useState(PRIVATE_YT_BACKEND);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<MediaDetails | null>(null);
  const [playlist, setPlaylist] = useState<PlaylistDetails | null>(null);
  const [downloadingTrackIdx, setDownloadingTrackIdx] = useState<number | null>(null);
  const [zipProgress, setZipProgress] = useState<string | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [lyricsNotice, setLyricsNotice] = useState<string | null>(null);
  const [clipboardFeedback, setClipboardFeedback] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  async function fetchViaServer(mediaUrl: string, base: string, signal: AbortSignal) {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (ytKey) headers["x-api-key"] = ytKey;
    const res = await apiFetch(`${base}/api/info`, {
      method: "POST",
      headers,
      body: JSON.stringify({ url: mediaUrl }),
      signal,
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.detail || data?.error || `Server error ${res.status}`);
    }
    return data;
  }

  async function fetchInfo() {
    const clean = url.trim();
    if (!/^https?:\/\//i.test(clean)) {
      setError("Paste a valid link from any supported audio or music platform first.");
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    setDetails(null);
    setPlaylist(null);
    setLyricsNotice(null);

    const isYt = isYouTube(clean);
    const primaryBase = (isYt ? PRIVATE_YE_BACKEND : PRIVATE_YT_BACKEND).trim().replace(/\/+$/, "");
    const fallbackBase = (isYt ? PRIVATE_YT_BACKEND : PRIVATE_YE_BACKEND).trim().replace(/\/+$/, "");

    if (isPlaylistOrAlbumUrl(clean)) {
      try {
        setActiveServer(primaryBase);
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (ytKey) headers["x-api-key"] = ytKey;
        const res = await apiFetch(`${primaryBase}/api/playlist`, {
          method: "POST",
          headers,
          body: JSON.stringify({ url: clean }),
          signal: controller.signal,
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.detail || data?.error || `Server error ${res.status}`);
        if (Array.isArray(data?.tracks) && data.tracks.length > 0) {
          setPlaylist({
            title: data.title || "Playlist",
            thumbnail: data.thumbnail || null,
            tracks: data.tracks,
          });
          setLoading(false);
          return;
        }
      } catch (plErr) {
        if ((plErr as Error).name === "AbortError") {
          setLoading(false);
          return;
        }
        /* fall through to single-track lookup */
      }
    }

    try {
      setActiveServer(primaryBase);
      const data = await fetchViaServer(clean, primaryBase, controller.signal);
      setDetails({
        title: data?.title || "audio",
        thumbnail: data?.thumbnail || null,
        duration: fmtDuration(data?.duration),
        uploader: data?.uploader || null,
      });
    } catch (e1) {
      if (fallbackBase && fallbackBase !== primaryBase && (e1 as Error).name !== "AbortError") {
        try {
          setActiveServer(fallbackBase);
          const data = await fetchViaServer(clean, fallbackBase, controller.signal);
          setDetails({
            title: data?.title || "audio",
            thumbnail: data?.thumbnail || null,
            duration: fmtDuration(data?.duration),
            uploader: data?.uploader || null,
          });
          return;
        } catch {
          /* fallback also errored, surface primary error */
        }
      }
      if ((e1 as Error).name !== "AbortError") {
        setError((e1 as Error).message || "Lookup failed.");
      }
    } finally {
      setLoading(false);
    }
  }

  function downloadHref(forceBase?: string): string {
    const params = new URLSearchParams({
      url: url.trim(),
      audio: "1",
      audio_format: format,
    });
    if (details?.title) params.set("title", details.title);
    if (ytKey) params.set("api_key", ytKey);
    const base = (forceBase || activeServer).trim().replace(/\/+$/, "");
    return `${base}/api/download?${params.toString()}`;
  }

  async function triggerMusicDownload(href: string, filename: string) {
    if (isNative()) {
      await downloadFile(href, filename);
      return;
    }
    const res = await fetch(href);
    if (!res.ok) {
      let msg = `Download failed (HTTP ${res.status})`;
      try {
        const errJson = await res.json();
        if (errJson?.detail || errJson?.error) {
          msg = `${errJson.error || "Download failed"}: ${errJson.detail || ""}`.trim();
        }
      } catch {}
      throw new Error(msg);
    }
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

  async function handleDownload() {
    const safeTitle = (details?.title || "music").replace(/[/\\?%*:|"<>#]/g, "-").slice(0, 80);
    const filename = `${safeTitle}.${format}`;
    setDownloading(true);
    try {
      const ytBase = PRIVATE_YT_BACKEND.trim().replace(/\/+$/, "");
      const curBase = activeServer.trim().replace(/\/+$/, "");
      try {
        await triggerMusicDownload(downloadHref(), filename);
      } catch (primaryErr) {
        if (ytBase && curBase !== ytBase) {
          await triggerMusicDownload(downloadHref(ytBase), filename);
        } else {
          throw primaryErr;
        }
      }
    } catch (err: unknown) {
      setError((err as Error).message || "Download failed.");
    } finally {
      setDownloading(false);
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
    setPlaylist(null);
    setLyricsNotice(null);
    setLoading(false);
  }

  async function downloadTrackFromPlaylist(track: PlaylistTrack, idx: number) {
    const params = new URLSearchParams({
      url: track.url,
      audio: "1",
      audio_format: format,
      title: track.artist ? `${track.artist} - ${track.title}` : track.title,
    });
    if (ytKey) params.set("api_key", ytKey);
    const href = `${activeServer.trim().replace(/\/+$/, "")}/api/download?${params.toString()}`;
    const safeTitle = (track.artist ? `${track.artist} - ${track.title}` : track.title)
      .replace(/[/\\?%*:|"<>#]/g, "-")
      .slice(0, 80);
    const filename = `${safeTitle}.${format}`;
    setDownloadingTrackIdx(idx);
    try {
      if (isNative()) {
        await downloadFile(href, filename);
      } else {
        const res = await fetch(href);
        if (!res.ok) {
          let msg = `Download failed (HTTP ${res.status})`;
          try {
            const errJson = await res.json();
            if (errJson?.detail || errJson?.error) {
              msg = `${errJson.error || "Download failed"}: ${errJson.detail || ""}`.trim();
            }
          } catch {}
          throw new Error(msg);
        }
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
    } catch (err: unknown) {
      setError((err as Error).message || "Track download failed.");
    } finally {
      setDownloadingTrackIdx(null);
    }
  }

  async function downloadPlaylistZip() {
    if (!playlist || playlist.tracks.length === 0) return;
    const { default: JSZip } = await import("jszip");
    const zip = new JSZip();
    let successCount = 0;
    setError(null);
    setZipProgress(`0 / ${playlist.tracks.length}`);

    try {
      for (let i = 0; i < playlist.tracks.length; i++) {
        const track = playlist.tracks[i];
        setZipProgress(`${i + 1} / ${playlist.tracks.length}`);
        const params = new URLSearchParams({
          url: track.url,
          audio: "1",
          audio_format: format,
          title: track.artist ? `${track.artist} - ${track.title}` : track.title,
        });
        if (ytKey) params.set("api_key", ytKey);
        const href = `${activeServer.trim().replace(/\/+$/, "")}/api/download?${params.toString()}`;
        try {
          const res = await fetch(href);
          if (!res.ok) continue;
          const blob = await res.blob();
          const safeTitle = (track.artist ? `${track.artist} - ${track.title}` : track.title)
            .replace(/[/\\?%*:|"<>#]/g, "-")
            .slice(0, 80);
          zip.file(`${String(i + 1).padStart(2, "0")} - ${safeTitle}.${format}`, blob);
          successCount++;
        } catch {
          /* skip failed track and continue batch */
        }
      }

      if (successCount === 0) {
        throw new Error("Could not download any tracks from this playlist.");
      }

      setZipProgress("Packing ZIP…");
      const zipBlob = await zip.generateAsync({ type: "blob" });
      const safePl = (playlist.title || "playlist").replace(/[/\\?%*:|"<>#]/g, "-").slice(0, 60);
      const blobUrl = URL.createObjectURL(zipBlob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = `${safePl}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
    } catch (err: unknown) {
      setError((err as Error).message || "Batch ZIP download failed.");
    } finally {
      setZipProgress(null);
    }
  }

  async function fetchAndDownloadLyrics() {
    if (!details) return;
    setLyricsLoading(true);
    setLyricsNotice(null);
    try {
      const q = [details.title, details.uploader].filter(Boolean).join(" ");
      const res = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`);
      if (!res.ok) throw new Error(`LRCLIB returned ${res.status}`);
      const items = (await res.json()) as Array<{ syncedLyrics?: string; plainLyrics?: string }>;
      const match = items.find((i) => i.syncedLyrics) || items.find((i) => i.plainLyrics);
      const text = match?.syncedLyrics || match?.plainLyrics;
      if (!text) {
        setLyricsNotice("No synced lyrics found for this track.");
        return;
      }
      const safeTitle = (details.title || "lyrics").replace(/[/\\?%*:|"<>#]/g, "-").slice(0, 80);
      const ext = match?.syncedLyrics ? "lrc" : "txt";
      const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = `${safeTitle}.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
      setLyricsNotice(`Saved ${safeTitle}.${ext}`);
    } catch {
      setLyricsNotice("Could not fetch lyrics right now.");
    } finally {
      setLyricsLoading(false);
    }
  }

  return (
    <Container className="py-12 sm:py-16">
      <div className="mb-8">
        <BackButton fallbackHref="/tools/download-tools" />
      </div>
      <div className="mx-auto max-w-3xl text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
          Audio Downloader
        </h1>
        <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">
          Paste a track, album, or playlist link — download as MP3, FLAC, OGG, WAV, OPUS, or M4A.
        </p>
      </div>

      <div className="mx-auto mt-10 max-w-3xl rounded-3xl border border-white/10 bg-white/[0.03] p-4 sm:p-6 light:border-slate-900/10 light:bg-white">
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-slate-300 light:text-slate-700">
            Media URL
          </span>
          <div className="flex gap-2">
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && fetchInfo()}
              placeholder="Paste Spotify, Apple Music, Amazon Music, Tidal, Deezer, Shazam, Gaana, JioSaavn, SoundCloud, Bandcamp, Internet Archive, Mixcloud, or Audiomack URL..."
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

        <div className="mt-4">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-slate-300 light:text-slate-700">
              Audio format
            </span>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value)}
              className={`${selectClass} w-full`}
            >
              <option value="mp3">MP3 — universal</option>
              <option value="flac">FLAC — lossless</option>
              <option value="alac">ALAC — Apple lossless</option>
              <option value="m4a">M4A — AAC</option>
              <option value="ogg">OGG — open</option>
              <option value="opus">OPUS — efficient</option>
              <option value="wav">WAV — uncompressed</option>
            </select>
          </label>
        </div>

        <div className="mt-5 flex gap-3">
          <button
            type="button"
            onClick={fetchInfo}
            disabled={loading || !url.trim()}
            className="inline-flex min-h-12 flex-1 min-w-0 items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 sm:px-6 text-sm font-semibold text-white shadow-sm shadow-sky-500/20 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {loading ? (
              <Loader2 className="h-5 w-5 animate-spin shrink-0" />
            ) : (
              <AudioLines className="h-5 w-5 shrink-0" />
            )}
            <span className="truncate">{loading ? "Fetching…" : "Get audio"}</span>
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
                  className="h-20 w-20 shrink-0 rounded-xl object-cover"
                />
              ) : (
                <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-sky-500/20 text-sky-300">
                  <Music className="h-8 w-8" />
                </div>
              )}
              <div className="min-w-0 flex-1">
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
            <button
              type="button"
              onClick={handleDownload}
              disabled={downloading}
              className="mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-6 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:opacity-50"
            >
              {downloading ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  Downloading {format.toUpperCase()}…
                </>
              ) : (
                <>
                  <Download className="h-5 w-5" />
                  Download {format.toUpperCase()}
                </>
              )}
            </button>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={fetchAndDownloadLyrics}
                disabled={lyricsLoading}
                className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/[0.04] px-4 text-xs font-semibold text-slate-200 transition hover:bg-white/10 disabled:opacity-50 light:border-slate-900/15 light:text-slate-700"
              >
                {lyricsLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
                <span>Download Synced Lyrics (.lrc)</span>
              </button>
              {details.thumbnail ? (
                <a
                  href={details.thumbnail}
                  target="_blank"
                  rel="noopener noreferrer"
                  download
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/[0.04] px-4 text-xs font-semibold text-slate-200 transition hover:bg-white/10 light:border-slate-900/15 light:text-slate-700"
                >
                  <ImageDown className="h-4 w-4" />
                  <span>Cover Art</span>
                </a>
              ) : null}
            </div>
            {lyricsNotice ? (
              <p className="mt-2 text-xs text-slate-300 light:text-slate-600">{lyricsNotice}</p>
            ) : null}
          </div>
        ) : null}

        {playlist ? (
          <div className="mt-4 rounded-2xl border border-sky-500/30 bg-sky-500/10 p-4">
            <div className="flex items-center gap-3 pb-3 border-b border-white/10">
              {playlist.thumbnail ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={playlist.thumbnail} alt="" className="h-14 w-14 shrink-0 rounded-xl object-cover" />
              ) : (
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-sky-500/20 text-sky-300">
                  <ListMusic className="h-6 w-6" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-white light:text-slate-900">{playlist.title}</p>
                <p className="text-xs text-slate-400">{playlist.tracks.length} tracks found</p>
              </div>
              <button
                type="button"
                onClick={downloadPlaylistZip}
                disabled={zipProgress !== null}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-sky-500 px-3 text-xs font-semibold text-white transition hover:bg-sky-400 disabled:opacity-60"
              >
                {zipProgress !== null ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>{zipProgress}</span>
                  </>
                ) : (
                  <>
                    <Download className="h-3.5 w-3.5" />
                    <span>Download All (.zip)</span>
                  </>
                )}
              </button>
            </div>
            <div className="mt-3 max-h-80 space-y-2 overflow-y-auto pr-1">
              {playlist.tracks.map((track, idx) => (
                <div
                  key={`${track.url}-${idx}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 light:border-slate-900/10 light:bg-white"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-white light:text-slate-900">
                      {idx + 1}. {track.title}
                    </p>
                    <p className="truncate text-xs text-slate-400">
                      {[track.artist, fmtDuration(track.duration)].filter(Boolean).join(" • ")}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => downloadTrackFromPlaylist(track, idx)}
                    disabled={downloadingTrackIdx === idx}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {downloadingTrackIdx === idx ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>{format.toUpperCase()}</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div className="mt-5 border-t border-white/10 pt-4 light:border-slate-900/10">
          <p className="text-xs leading-relaxed text-slate-400 light:text-slate-600">
            <span className="font-semibold text-slate-300 light:text-slate-700">Supported sites: </span>
            Youtube · Spotify · Apple Music · Amazon Music · Tidal · Deezer · Shazam · Gaana · JioSaavn · SoundCloud · Bandcamp · Internet Archive · Mixcloud · Audiomack
          </p>
        </div>
      </div>

      <div className="mt-10">
        <HowToUse
          title="How to use the Audio Downloader"
          subtitle=""
          steps={[
            {
              title: "Find your track",
              description:
                "Open Youtube, Spotify, Apple Music, Amazon Music, Tidal, Deezer, Shazam, Gaana, JioSaavn, SoundCloud, or another supported platform and find the track you want.",
              icon: <Music className="h-5 w-5" />,
            },
            {
              title: "Copy the link",
              description:
                "Tap the Share button on the video or track, then choose Copy link.",
              icon: <Link2 className="h-5 w-5" />,
            },
            {
              title: "Paste the URL",
              description:
                "Paste the copied link into the input field above — or tap the clipboard button to paste automatically.",
              icon: <ClipboardPaste className="h-5 w-5" />,
            },
            {
              title: "Choose audio format",
              description:
                "Pick MP3 for universal compatibility, OGG or OPUS for smaller files, or WAV for lossless quality.",
              icon: <AudioLines className="h-5 w-5" />,
            },
            {
              title: "Fetch and download",
              description:
                "Click Get audio to load the title and thumbnail, then tap Download to save the audio file directly to your device.",
              icon: <Download className="h-5 w-5" />,
            },
            {
              title: "Listen anywhere",
              description:
                "The audio file saves to your device — play it in any music app, even offline.",
              icon: <Check className="h-5 w-5" />,
            },
          ]}
        />
      </div>
    </Container>
  );
}
