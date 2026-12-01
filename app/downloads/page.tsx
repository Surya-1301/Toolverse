"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownToLine,
  CheckCircle2,
  FolderOpen,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
  AlertCircle,
} from "lucide-react";
import { BackButton } from "@/components/BackButton";
import { Container } from "@/components/Container";
import { formatFileSize } from "@/lib/formatFileSize";

type ExtDownloadState =
  | "downloading"
  | "paused"
  | "saving"
  | "complete"
  | "canceled"
  | "error";

interface ExtDownloadItem {
  id: string;
  url?: string;
  filename?: string;
  totalBytes?: number;
  receivedBytes?: number;
  speedBps?: number;
  state: ExtDownloadState;
  error?: string;
  downloadId?: number;
  startTime?: number;
  lastUpdatedAt?: number;
}

type FilterTab = "all" | "active" | "completed" | "failed";

function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "";
  if (bytesPerSec >= 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
  }
  return `${Math.max(1, Math.round(bytesPerSec / 1024))} KB/s`;
}

function sendBridgeAction(
  action:
    | "refresh"
    | "start"
    | "pause"
    | "resume"
    | "cancel"
    | "remove"
    | "show"
    | "clearCompleted",
  payload?: { id?: string; downloadId?: number; url?: string; filename?: string },
) {
  window.postMessage(
    {
      source: "toolverse-page",
      type: "DOWNLOADS_ACTION",
      action,
      ...payload,
    },
    "*",
  );
}

export default function DownloadsPage() {
  const [downloads, setDownloads] = useState<ExtDownloadItem[]>([]);
  const [bridgeConnected, setBridgeConnected] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterTab>("all");

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window) return;
      const msg = event.data as {
        source?: string;
        type?: string;
        downloads?: ExtDownloadItem[];
      } | null;
      if (msg?.source === "toolverse-ext" && msg?.type === "DOWNLOADS_UPDATE") {
        setBridgeConnected(true);
        setDownloads(Array.isArray(msg.downloads) ? msg.downloads : []);
      }
    };

    window.addEventListener("message", onMessage);
    sendBridgeAction("refresh");
    const retryTimer = setTimeout(() => sendBridgeAction("refresh"), 400);

    return () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(retryTimer);
    };
  }, []);

  const filteredDownloads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return downloads.filter((d) => {
      if (filter === "active" && d.state !== "downloading" && d.state !== "paused" && d.state !== "saving") {
        return false;
      }
      if (filter === "completed" && d.state !== "complete") {
        return false;
      }
      if (filter === "failed" && d.state !== "error" && d.state !== "canceled") {
        return false;
      }
      if (!q) return true;
      return (d.filename || "").toLowerCase().includes(q) || (d.url || "").toLowerCase().includes(q);
    });
  }, [downloads, filter, search]);

  const counts = useMemo(() => {
    let active = 0;
    let completed = 0;
    let failed = 0;
    for (const d of downloads) {
      if (d.state === "downloading" || d.state === "paused" || d.state === "saving") active += 1;
      else if (d.state === "complete") completed += 1;
      else failed += 1;
    }
    return { all: downloads.length, active, completed, failed };
  }, [downloads]);

  const hasFinished = counts.completed + counts.failed > 0;

  return (
    <Container className="py-12 sm:py-16">
      <div className="mb-8">
        <BackButton fallbackHref="/tools" />
      </div>

      <div className="mx-auto max-w-4xl">
        <div className="text-center">
          <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
            Downloads
          </h1>
          <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">
            View, pause, resume, and open all files downloaded with the Toolverse extension.
          </p>
        </div>

        <div className="mt-8 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/70 shadow-2xl light:border-slate-200 light:bg-white">
          {/* Toolbar */}
          <div className="flex flex-col gap-3 border-b border-white/10 p-4 sm:flex-row sm:items-center sm:justify-between light:border-slate-200">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "all", label: `All (${counts.all})` },
                  { id: "active", label: `Active (${counts.active})` },
                  { id: "completed", label: `Completed (${counts.completed})` },
                  { id: "failed", label: `Stopped (${counts.failed})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    filter === tab.id
                      ? "bg-white text-slate-950 light:bg-slate-900 light:text-white"
                      : "text-slate-400 hover:bg-white/5 hover:text-white light:text-slate-600 light:hover:bg-slate-100"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:w-56">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search downloads..."
                  className="w-full rounded-lg border border-white/10 bg-slate-950/60 py-1.5 pl-8 pr-3 text-xs text-white outline-none focus:border-white/30 light:border-slate-300 light:bg-slate-50 light:text-slate-900"
                />
              </div>

              {hasFinished && (
                <button
                  type="button"
                  onClick={() => sendBridgeAction("clearCompleted")}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-300 transition hover:bg-white/5 light:border-slate-300 light:text-slate-700 light:hover:bg-slate-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear finished
                </button>
              )}

              <button
                type="button"
                onClick={() => sendBridgeAction("refresh")}
                aria-label="Refresh downloads"
                title="Refresh"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 text-slate-300 transition hover:bg-white/5 light:border-slate-300 light:text-slate-700 light:hover:bg-slate-100"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* List */}
          <div className="divide-y divide-white/10 p-4 sm:p-5 light:divide-slate-200">
            {!bridgeConnected && downloads.length === 0 ? (
              <div className="py-12 text-center">
                <ArrowDownToLine className="mx-auto mb-3 h-8 w-8 text-slate-500" />
                <p className="text-sm font-medium text-white light:text-slate-900">
                  Waiting for Toolverse Extension
                </p>
                <p className="mx-auto mt-1 max-w-md text-xs text-slate-400 light:text-slate-500">
                  Install or reload the Toolverse Downloader extension in Chrome/Brave to see and manage all downloaded files here.
                </p>
              </div>
            ) : filteredDownloads.length === 0 ? (
              <div className="py-12 text-center">
                <ArrowDownToLine className="mx-auto mb-3 h-8 w-8 text-slate-500" />
                <p className="text-sm font-medium text-white light:text-slate-900">
                  No downloads found
                </p>
                <p className="mt-1 text-xs text-slate-400 light:text-slate-500">
                  {search ? "Try a different search term." : "Files you download with the Toolverse extension will appear here."}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredDownloads.map((d) => {
                  const total = d.totalBytes && d.totalBytes > 0 ? d.totalBytes : 0;
                  const received = d.receivedBytes || 0;
                  const pct =
                    d.state === "complete" || d.state === "saving"
                      ? 100
                      : total > 0
                        ? Math.min(100, Math.round((received / total) * 100))
                        : 0;
                  const speed = d.speedBps ? formatSpeed(d.speedBps) : "";

                  return (
                    <div
                      key={d.id}
                      className="rounded-xl border border-white/10 bg-slate-950/50 p-4 light:border-slate-200 light:bg-slate-50"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-white light:text-slate-900">
                            {d.filename || "Downloading..."}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
                            {d.state === "complete" && (
                              <span className="inline-flex items-center gap-1 text-emerald-400">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Completed · {formatFileSize(received || total)}
                              </span>
                            )}
                            {d.state === "saving" && (
                              <span>Saving to Downloads folder…</span>
                            )}
                            {d.state === "downloading" && (
                              <span>
                                Downloading · {formatFileSize(received)}
                                {total ? ` / ${formatFileSize(total)} (${pct}%)` : ""}
                                {speed ? ` · ${speed}` : ""}
                              </span>
                            )}
                            {d.state === "paused" && (
                              <span className="text-amber-300">
                                Paused · {formatFileSize(received)}
                                {total ? ` / ${formatFileSize(total)} (${pct}%)` : ""}
                              </span>
                            )}
                            {d.state === "canceled" && <span>Canceled</span>}
                            {d.state === "error" && (
                              <span className="inline-flex items-center gap-1 text-rose-300">
                                <AlertCircle className="h-3.5 w-3.5" />
                                Failed ({d.error || "error"})
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {d.state === "downloading" && (
                            <button
                              type="button"
                              onClick={() => sendBridgeAction("pause", { id: d.id })}
                              title="Pause"
                              aria-label="Pause download"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-slate-300 transition hover:bg-white/10 hover:text-white light:border-slate-300 light:text-slate-700 light:hover:bg-slate-200"
                            >
                              <Pause className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {d.state === "paused" && (
                            <button
                              type="button"
                              onClick={() => sendBridgeAction("resume", { id: d.id })}
                              title="Resume"
                              aria-label="Resume download"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-slate-300 transition hover:bg-white/10 hover:text-white light:border-slate-300 light:text-slate-700 light:hover:bg-slate-200"
                            >
                              <Play className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {(d.state === "downloading" || d.state === "paused") && (
                            <button
                              type="button"
                              onClick={() => sendBridgeAction("cancel", { id: d.id })}
                              title="Cancel"
                              aria-label="Cancel download"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-slate-300 transition hover:bg-white/10 hover:text-white light:border-slate-300 light:text-slate-700 light:hover:bg-slate-200"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {d.state === "complete" && d.downloadId && (
                            <button
                              type="button"
                              onClick={() =>
                                sendBridgeAction("show", { downloadId: d.downloadId })
                              }
                              className="apple-pill-btn inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white shadow-sm shadow-sky-500/25"
                            >
                              <FolderOpen className="h-3.5 w-3.5" />
                              Show in Folder
                            </button>
                          )}
                          {(d.state === "error" || d.state === "canceled") && d.url && (
                            <button
                              type="button"
                              onClick={() =>
                                sendBridgeAction("start", {
                                  url: d.url,
                                  filename: d.filename,
                                })
                              }
                              title="Retry download"
                              aria-label="Retry download"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-slate-300 transition hover:bg-white/10 hover:text-white light:border-slate-300 light:text-slate-700 light:hover:bg-slate-200"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {d.state !== "downloading" &&
                            d.state !== "saving" &&
                            d.state !== "paused" && (
                              <button
                                type="button"
                                onClick={() => sendBridgeAction("remove", { id: d.id })}
                                title="Remove from list"
                                aria-label="Remove from list"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-slate-400 transition hover:bg-white/10 hover:text-white light:border-slate-300 light:text-slate-600 light:hover:bg-slate-200"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            )}
                        </div>
                      </div>

                      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10 light:bg-slate-200">
                        <div
                          className={`h-full rounded-full transition-all duration-200 ${
                            d.state === "error" || d.state === "canceled"
                              ? "bg-rose-400/70"
                              : d.state === "paused"
                                ? "bg-amber-400"
                                : "bg-emerald-400"
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </Container>
  );
}
