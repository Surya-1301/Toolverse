"use client";

import { useEffect, useState } from "react";
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Download, RefreshCw, X } from "lucide-react";
import { isNative } from "@/lib/capacitor";

const GITHUB_LATEST_RELEASE_API =
  "https://api.github.com/repos/Surya-1301/Toolverse/releases/latest";

type ToolverseUpdaterPlugin = {
  getInstallInfo(): Promise<{
    versionName: string;
    versionCode: number;
    lastUpdateTime: number;
  }>;
  downloadAndInstallApk(options: { url: string }): Promise<{
    needsPermission?: boolean;
    started?: boolean;
  }>;
  addListener(
    eventName: "downloadProgress",
    listenerFunc: (data: {
      progress: number;
      downloadedBytes: number;
      totalBytes: number;
    }) => void,
  ): Promise<PluginListenerHandle>;
};

const ToolverseUpdater =
  registerPlugin<ToolverseUpdaterPlugin>("ToolverseUpdater");

type ReleaseInfo = {
  version: string;
  currentVersion: string;
  apkUrl: string;
  apkName: string;
  apkSize: number;
  updatedAt: string;
  notes: string;
};

function compareVersions(latest: string, current: string): number {
  const a = parseVersionParts(latest);
  const b = parseVersionParts(current);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

function formatUpdatedAt(iso: string): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function parseVersionParts(raw: string): number[] {
  return raw
    .trim()
    .replace(/^v/i, "")
    .split("-")[0]
    .split(".")
    .map((part) => {
      const n = Number.parseInt(part, 10);
      return Number.isFinite(n) ? n : 0;
    });
}

function isNewerVersion(latest: string, current: string): boolean {
  return compareVersions(latest, current) > 0;
}

function formatMb(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AppUpdateChecker() {
  const [release, setRelease] = useState<ReleaseInfo | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [statusNote, setStatusNote] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isNative() || Capacitor.getPlatform() !== "android") return;

    let cancelled = false;

    (async () => {
      try {
        const appInfo = await App.getInfo();
        let currentVersion = appInfo.version || "0.1.0";
        let installedAtMs = 0;
        try {
          const installInfo = await ToolverseUpdater.getInstallInfo();
          if (installInfo?.versionName) currentVersion = installInfo.versionName;
          if (typeof installInfo?.lastUpdateTime === "number") {
            installedAtMs = installInfo.lastUpdateTime;
          }
        } catch {
          // Older APKs without getInstallInfo() fall back to version comparison only.
        }

        const res = await fetch(GITHUB_LATEST_RELEASE_API, {
          headers: { Accept: "application/vnd.github+json" },
          cache: "no-store",
        });
        if (!res.ok) return;

        const data = (await res.json()) as {
          tag_name?: string;
          body?: string;
          assets?: Array<{
            name?: string;
            size?: number;
            updated_at?: string;
            browser_download_url?: string;
          }>;
        };

        const tag = (data.tag_name || "").trim();
        if (!tag) return;

        const apkAsset = (data.assets || []).find(
          (a) =>
            a.name?.toLowerCase().endsWith(".apk") &&
            Boolean(a.browser_download_url),
        );
        if (!apkAsset?.browser_download_url || cancelled) return;

        const cmp = compareVersions(tag, currentVersion);
        const assetUpdatedAt = (apkAsset.updated_at || "").trim();
        const assetUpdatedAtMs = assetUpdatedAt ? Date.parse(assetUpdatedAt) : 0;
        const isSameVersionNewerAsset =
          cmp === 0 &&
          installedAtMs > 0 &&
          Number.isFinite(assetUpdatedAtMs) &&
          assetUpdatedAtMs > installedAtMs;

        if (!isNewerVersion(tag, currentVersion) && !isSameVersionNewerAsset) {
          return;
        }

        setRelease({
          version: tag.replace(/^v/i, ""),
          currentVersion,
          apkUrl: apkAsset.browser_download_url,
          apkName: apkAsset.name || `toolverse-${tag}.apk`,
          apkSize: apkAsset.size || 0,
          updatedAt: assetUpdatedAt,
          notes: (data.body || "").trim(),
        });
      } catch {
        // Silent fail on network/offline startup
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  async function handleUpdate() {
    if (!release || updating) return;
    setError("");
    setStatusNote("");
    setUpdating(true);
    setProgress(0);

    let listener: PluginListenerHandle | null = null;
    try {
      listener = await ToolverseUpdater.addListener(
        "downloadProgress",
        (ev) => {
          setProgress(ev.progress);
        },
      );

      const res = await ToolverseUpdater.downloadAndInstallApk({
        url: release.apkUrl,
      });

      if (res?.needsPermission) {
        setStatusNote(
          'Enable "Allow from this source" in Settings, then tap Update Now again.',
        );
        setProgress(null);
      } else if (res?.started) {
        setStatusNote("Installer opened. Tap Install to complete the update.");
        setProgress(100);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to download APK update.",
      );
      setProgress(null);
    } finally {
      setUpdating(false);
      if (listener) {
        await listener.remove().catch(() => {});
      }
    }
  }

  if (!release || dismissed) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0d1326] p-5 text-slate-100 shadow-2xl light:border-slate-200 light:bg-white light:text-slate-900">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
              <RefreshCw className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold">
                Update Available (v{release.version})
              </h2>
              <p className="text-xs text-slate-400 light:text-slate-600">
                Current: v{release.currentVersion}
                {release.apkSize ? ` • ${formatMb(release.apkSize)}` : ""}
                {release.updatedAt && formatUpdatedAt(release.updatedAt)
                  ? ` • Updated ${formatUpdatedAt(release.updatedAt)}`
                  : ""}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setDismissed(true)}
            disabled={updating}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
            aria-label="Close update dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {release.notes ? (
          <div className="mt-3 max-h-36 overflow-y-auto rounded-xl bg-white/[0.04] p-3 text-xs leading-relaxed text-slate-300 whitespace-pre-line light:bg-slate-100 light:text-slate-700">
            {release.notes}
          </div>
        ) : null}

        {progress !== null ? (
          <div className="mt-4">
            <div className="mb-1 flex justify-between text-xs text-slate-400">
              <span>Downloading APK...</span>
              <span>{progress}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-white/10 light:bg-slate-200">
              <div
                className="h-full bg-sky-500 transition-all duration-150"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        ) : null}

        {statusNote ? (
          <p className="mt-3 text-xs text-sky-300 light:text-sky-700">
            {statusNote}
          </p>
        ) : null}

        {error ? (
          <p className="mt-3 text-xs text-red-400 light:text-red-600">
            {error}
          </p>
        ) : null}

        <div className="mt-4 flex gap-2.5">
          <button
            type="button"
            onClick={() => setDismissed(true)}
            disabled={updating}
            className="flex-1 rounded-xl border border-white/10 px-4 py-2.5 text-sm font-medium text-slate-300 transition hover:bg-white/5 disabled:opacity-40 light:border-slate-300 light:text-slate-700"
          >
            Later
          </button>
          <button
            type="button"
            onClick={handleUpdate}
            disabled={updating}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-400 disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            {updating ? "Downloading..." : "Update Now"}
          </button>
        </div>
      </div>
    </div>
  );
}
