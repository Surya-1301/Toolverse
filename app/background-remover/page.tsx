"use client";

import { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import {
  Cloud,
  Cpu,
  Download,
  Eraser,
  ImageDown,
  Loader2,
  ShieldCheck,
  Sparkles,
  Upload,
  Wand2,
  Zap,
} from "lucide-react";
import { BackButton } from "@/components/BackButton";
import { Container } from "@/components/Container";
import { DpdpNotice } from "@/components/DpdpNotice";
import { HowToUse } from "@/components/HowToUse";
import { saveBlobNative } from "@/lib/capacitor";
import {
  detectWebGpuSupport,
  removeBackgroundLocally,
  type LocalBgBackend,
  type LocalBgProgress,
} from "@/lib/localBgRemoval";

type EngineMode = "auto" | "local" | "cloud";
type UsedEngine = "cloud" | "webgpu" | "wasm";

const MODE_STORAGE_KEY = "toolverse_bg_mode";

function getImageApiBaseUrl() {
  const envUrl = process.env.NEXT_PUBLIC_IMAGE_API_BASE_URL;

  if (envUrl && envUrl.trim()) {
    return envUrl.replace(/\/$/, "");
  }

  if (
    typeof window !== "undefined" &&
    window.location.hostname === "localhost" &&
    !Capacitor.isNativePlatform()
  ) {
    return "http://localhost:10000";
  }

  return "";
}

function downloadBlob(blob: Blob, filename: string) {
  void saveBlobNative(blob, filename);
}

function baseName(file: File | null) {
  return (file?.name || "image").replace(/\.[^/.]+$/, "");
}

const CHECKERBOARD_STYLE: React.CSSProperties = {
  backgroundImage:
    "linear-gradient(45deg, rgba(148,163,184,0.18) 25%, transparent 25%), " +
    "linear-gradient(-45deg, rgba(148,163,184,0.18) 25%, transparent 25%), " +
    "linear-gradient(45deg, transparent 75%, rgba(148,163,184,0.18) 75%), " +
    "linear-gradient(-45deg, transparent 75%, rgba(148,163,184,0.18) 75%)",
  backgroundSize: "18px 18px",
  backgroundPosition: "0 0, 0 9px, 9px -9px, -9px 0px",
};

const howToUseSteps = [
  {
    title: "Upload image",
    description: "Choose a PNG, JPG, JPEG, or WebP image from your device.",
    icon: <Upload className="h-5 w-5" />,
  },
  {
    title: "Pick processing mode",
    description:
      "Use Auto (fast Cloud API with automatic on-device fallback), On-Device (100% private), or Cloud API only.",
    icon: <Cpu className="h-5 w-5" />,
  },
  {
    title: "Remove background",
    description:
      "The cloud API or local WebGPU/WASM AI model separates the subject and builds a transparent PNG.",
    icon: <Sparkles className="h-5 w-5" />,
  },
  {
    title: "Preview & compare",
    description:
      "Inspect the cutout over a checkerboard background and toggle Original / Cutout to verify edges.",
    icon: <ImageDown className="h-5 w-5" />,
  },
  {
    title: "Download PNG",
    description: "Save the transparent PNG straight to your device.",
    icon: <Download className="h-5 w-5" />,
  },
  {
    title: "Clear & retry",
    description: "Reset anytime and process another image — cached models reuse instantly.",
    icon: <Eraser className="h-5 w-5" />,
  },
];

const MODE_OPTIONS: {
  id: EngineMode;
  label: string;
  hint: string;
}[] = [
  {
    id: "auto",
    label: "Auto",
    hint: "API + local fallback",
  },
  {
    id: "local",
    label: "On-Device",
    hint: "100% private",
  },
  {
    id: "cloud",
    label: "Cloud API",
    hint: "remove.bg only",
  },
];

export default function BackgroundRemoverPage() {
  const [file, setFile] = useState<File | null>(null);
  const [originalPreview, setOriginalPreview] = useState("");
  const [outputPreview, setOutputPreview] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);

  const [mode, setMode] = useState<EngineMode>("auto");
  const [webGpuReady, setWebGpuReady] = useState<boolean | null>(null);
  const [usedEngine, setUsedEngine] = useState<UsedEngine | null>(null);
  const [fallbackNote, setFallbackNote] = useState("");
  const [localProgress, setLocalProgress] = useState<LocalBgProgress | null>(null);
  const [previewTab, setPreviewTab] = useState<"cutout" | "original">("cutout");

  const [error, setError] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const runIdRef = useRef(0);

  // Restore saved mode & detect WebGPU support after hydration
  useEffect(() => {
    let cancelled = false;

    queueMicrotask(() => {
      if (cancelled) return;
      try {
        const saved = localStorage.getItem(MODE_STORAGE_KEY);
        if (saved === "auto" || saved === "local" || saved === "cloud") {
          setMode(saved);
        }
      } catch {
        // ignore storage errors
      }
    });

    void detectWebGpuSupport().then((supported) => {
      if (!cancelled) setWebGpuReady(supported);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  // Revoke object URLs on unmount / replacement
  useEffect(() => {
    return () => {
      if (originalPreview) URL.revokeObjectURL(originalPreview);
    };
  }, [originalPreview]);

  useEffect(() => {
    return () => {
      if (outputPreview) URL.revokeObjectURL(outputPreview);
    };
  }, [outputPreview]);

  function handleModeChange(next: EngineMode) {
    setMode(next);
    try {
      localStorage.setItem(MODE_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }

  function handleFile(event: React.ChangeEvent<HTMLInputElement>) {
    const selectedFile = event.target.files?.[0] || null;
    runIdRef.current += 1;

    setFile(selectedFile);
    setOriginalPreview(selectedFile ? URL.createObjectURL(selectedFile) : "");
    setOutputPreview("");
    setResultBlob(null);
    setUsedEngine(null);
    setFallbackNote("");
    setLocalProgress(null);
    setPreviewTab("cutout");
    setError("");
    setIsProcessing(false);

    event.target.value = "";
  }

  async function callCloudApi(targetFile: File): Promise<Blob> {
    const apiBaseUrl = getImageApiBaseUrl();

    if (!apiBaseUrl) {
      throw new Error(
        "Image API URL is missing. Add NEXT_PUBLIC_IMAGE_API_BASE_URL and redeploy.",
      );
    }

    const formData = new FormData();
    formData.append("file", targetFile);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => {
      controller.abort();
    }, 60000);

    let response: Response;
    try {
      response = await fetch(`${apiBaseUrl}/api/image/remove-background`, {
        method: "POST",
        body: formData,
        signal: controller.signal,
      });
    } finally {
      window.clearTimeout(timeoutId);
    }

    if (!response.ok) {
      let message = `Background removal API failed (HTTP ${response.status}).`;

      try {
        const data = await response.json();
        message = data?.detail || data?.error || message;
      } catch {
        try {
          const text = await response.text();
          if (text) message = text;
        } catch {
          // keep default message
        }
      }

      throw new Error(message);
    }

    const blob = await response.blob();
    if (!blob.size) {
      throw new Error("The backend returned an empty image.");
    }

    return blob;
  }

  async function removeBackground() {
    if (!file) {
      setError("Upload an image first.");
      return;
    }

    const myRunId = ++runIdRef.current;

    setError("");
    setFallbackNote("");
    setLocalProgress(null);
    setUsedEngine(null);
    setResultBlob(null);
    setOutputPreview("");
    setPreviewTab("cutout");
    setIsProcessing(true);

    const handleProgress = (info: LocalBgProgress) => {
      if (runIdRef.current === myRunId) {
        setLocalProgress(info);
      }
    };

    try {
      let finalBlob: Blob;
      let engine: UsedEngine;

      if (mode === "local") {
        const local = await removeBackgroundLocally(file, handleProgress);
        finalBlob = local.blob;
        engine = local.backend;
      } else if (mode === "cloud") {
        finalBlob = await callCloudApi(file);
        engine = "cloud";
      } else {
        // Auto: try cloud API first (when configured), fall back seamlessly to local WebGPU/WASM
        const hasApi = Boolean(getImageApiBaseUrl());
        if (hasApi) {
          try {
            finalBlob = await callCloudApi(file);
            engine = "cloud";
          } catch (cloudError) {
            if (runIdRef.current !== myRunId) return;
            const reason =
              cloudError instanceof DOMException && cloudError.name === "AbortError"
                ? "Cloud API timed out"
                : cloudError instanceof TypeError
                  ? "Cloud API unreachable"
                  : cloudError instanceof Error
                    ? cloudError.message
                    : "Cloud API unavailable";

            setFallbackNote(
              `${reason} — automatically switched to private on-device AI.`,
            );

            const local = await removeBackgroundLocally(file, handleProgress);
            finalBlob = local.blob;
            engine = local.backend;
          }
        } else {
          setFallbackNote(
            "Cloud API not configured — running private on-device AI.",
          );
          const local = await removeBackgroundLocally(file, handleProgress);
          finalBlob = local.blob;
          engine = local.backend;
        }
      }

      if (runIdRef.current !== myRunId) return;

      const previewUrl = URL.createObjectURL(finalBlob);
      setResultBlob(finalBlob);
      setOutputPreview(previewUrl);
      setUsedEngine(engine);
    } catch (caughtError) {
      if (runIdRef.current !== myRunId) return;

      setResultBlob(null);
      setOutputPreview("");
      setUsedEngine(null);

      const message =
        caughtError instanceof DOMException && caughtError.name === "AbortError"
          ? "Background removal timed out. Try On-Device mode or a smaller image."
          : caughtError instanceof TypeError
            ? "Could not reach the image backend. Switch to On-Device mode to remove backgrounds locally."
            : caughtError instanceof Error
              ? caughtError.message
              : "Could not remove background. Please try again.";

      setError(message);
    } finally {
      if (runIdRef.current === myRunId) {
        setIsProcessing(false);
        setLocalProgress(null);
      }
    }
  }

  function downloadResult() {
    if (!resultBlob || !file) return;
    downloadBlob(resultBlob, `${baseName(file)}-no-bg.png`);
  }

  function clearAll() {
    runIdRef.current += 1;
    setFile(null);
    setOriginalPreview("");
    setOutputPreview("");
    setResultBlob(null);
    setUsedEngine(null);
    setFallbackNote("");
    setLocalProgress(null);
    setPreviewTab("cutout");
    setError("");
    setIsProcessing(false);
  }

  const engineLabel = (engine: UsedEngine | LocalBgBackend) => {
    if (engine === "cloud") return "Cloud API";
    if (engine === "webgpu") return "Local · WebGPU";
    return "Local · WASM";
  };

  return (
    <Container className="py-12 sm:py-16">
      <div className="mb-8">
        <BackButton fallbackHref="/tools/image-tools" />
      </div>

      <div className="mx-auto max-w-3xl text-center">
        {webGpuReady !== null ? (
          <div className="mx-auto mb-4 inline-flex items-center gap-2 rounded-full border border-sky-400/25 bg-sky-500/10 px-3.5 py-1 text-xs font-semibold text-sky-300 light:border-sky-600/20 light:text-sky-700">
            {webGpuReady ? (
              <>
                <Zap className="h-3.5 w-3.5" />
                On-device AI ready · WebGPU accelerated
              </>
            ) : (
              <>
                <Cpu className="h-3.5 w-3.5" />
                On-device AI ready · WASM CPU mode
              </>
            )}
          </div>
        ) : null}

        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
          Background Remover
        </h1>

        <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">
          Upload an image, erase the background automatically with our Cloud API
          or private on-device WebGPU/WASM AI, and save a transparent PNG.
        </p>
      </div>

      <div className="mt-10 grid gap-6 lg:grid-cols-2">
        <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-6 light:border-slate-900/10 light:bg-white">
          <h2 className="mb-4 text-lg font-semibold text-white light:text-slate-900">
            Upload image
          </h2>

          <label className="flex min-h-[230px] cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-white/[0.015] p-6 text-center transition hover:border-sky-400/60 hover:bg-white/[0.04] light:border-slate-900/15 light:bg-white light:hover:bg-slate-50">
            <Upload className="mb-3 h-9 w-9 text-sky-300" />

            <span className="font-semibold text-white light:text-slate-900">
              Click to choose image
            </span>

            <span className="mt-2 text-sm leading-6 text-slate-500 light:text-slate-500">
              Allowed: PNG, JPG, JPEG, or WebP up to 25 MB.
            </span>

            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
              onChange={handleFile}
              className="hidden"
            />
          </label>

          {/* Processing engine selector */}
          <div className="mt-5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-400 light:text-slate-600">
                Processing engine
              </span>
              <span className="text-[11px] text-slate-500">
                {mode === "local"
                  ? "Never leaves your device"
                  : mode === "auto"
                    ? "Falls back on quota/errors"
                    : "Uses remove.bg backend"}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {MODE_OPTIONS.map((option) => {
                const active = mode === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => handleModeChange(option.id)}
                    disabled={isProcessing}
                    className={`flex flex-col items-center justify-center rounded-xl border px-2 py-2.5 text-center transition disabled:opacity-60 ${
                      active
                        ? "border-sky-400/60 bg-sky-500/15 text-white shadow-sm light:border-sky-500 light:bg-sky-50 light:text-sky-900"
                        : "border-white/10 bg-white/[0.02] text-slate-400 hover:bg-white/[0.06] hover:text-slate-200 light:border-slate-900/10 light:bg-slate-50 light:text-slate-600 light:hover:bg-slate-100"
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                      {option.id === "local" ? (
                        <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                      ) : option.id === "cloud" ? (
                        <Cloud className="h-3.5 w-3.5 text-sky-400" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5 text-violet-400" />
                      )}
                      {option.label}
                    </span>
                    <span className="mt-0.5 text-[10px] opacity-75">
                      {option.hint}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {file ? (
            <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.02] p-4 text-sm text-slate-400 backdrop-blur-md light:border-slate-900/10 light:bg-white light:text-slate-600">
              <p>
                <span className="font-semibold text-slate-300 light:text-slate-700">
                  Selected:
                </span>{" "}
                {file.name}
              </p>

              <p className="mt-1">
                <span className="font-semibold text-slate-300 light:text-slate-700">
                  Type:
                </span>{" "}
                {file.type || "Unknown"} · {(file.size / 1024).toFixed(0)} KB
              </p>
            </div>
          ) : null}

          {fallbackNote ? (
            <p className="mt-4 rounded-2xl border border-amber-500/25 bg-amber-500/10 p-3 text-xs leading-5 text-amber-200 light:text-amber-800">
              {fallbackNote}
            </p>
          ) : null}

          {isProcessing && localProgress ? (
            <div className="mt-4 space-y-2 rounded-2xl border border-sky-500/20 bg-sky-500/10 p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs text-sky-200 light:text-sky-800">
                <span className="inline-flex items-center gap-2 truncate">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  <span className="truncate">{localProgress.message}</span>
                </span>
                {localProgress.progress !== null ? (
                  <span className="shrink-0 font-mono tabular-nums">
                    {localProgress.progress}%
                  </span>
                ) : null}
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10 light:bg-slate-200">
                <div
                  className={`h-full rounded-full bg-gradient-to-r from-sky-500 to-violet-500 transition-all duration-200 ${
                    localProgress.progress === null ? "w-1/3 animate-pulse" : ""
                  }`}
                  style={
                    localProgress.progress !== null
                      ? { width: `${Math.max(4, localProgress.progress)}%` }
                      : undefined
                  }
                />
              </div>
            </div>
          ) : null}

          {error ? (
            <div className="mt-4 rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-200 light:text-red-700">
              <p>{error}</p>
              {mode === "cloud" ? (
                <button
                  type="button"
                  onClick={() => handleModeChange("local")}
                  className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-sky-300 underline-offset-4 hover:underline light:text-sky-700"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Switch to On-Device AI instead
                </button>
              ) : null}
            </div>
          ) : null}

          <div className="mt-5 flex flex-wrap gap-3">
            <button
              onClick={() => void removeBackground()}
              disabled={isProcessing}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-sky-500 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400 sm:px-4 sm:text-sm light:disabled:bg-slate-200"
            >
              {isProcessing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Wand2 className="h-4 w-4" />
              )}
              {isProcessing ? "Removing..." : "Remove background"}
            </button>

            <button
              onClick={clearAll}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-red-500"
            >
              <Eraser className="h-4 w-4" />
              Clear
            </button>
          </div>

          {mode === "local" || (usedEngine && usedEngine !== "cloud") ? (
            <div className="mt-3 flex items-start gap-2 rounded-2xl border border-emerald-500/20 bg-emerald-500/10 px-3.5 py-2.5 text-xs leading-5 text-emerald-200 light:text-emerald-800">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Processed 100% locally in your browser with the open-source{" "}
                <span className="font-semibold">ORMBG</span> model (Apache-2.0) —
                your image never leaves your device.
              </span>
            </div>
          ) : (
            <DpdpNotice
              className="mt-3"
              purpose={
                mode === "auto"
                  ? "Images are sent to the Toolverse image API (Render + remove.bg) when available, and are not retained after processing. If the API is unavailable or over quota, Toolverse automatically falls back to private on-device AI."
                  : "Your image is sent to the Toolverse image API (Render + remove.bg) solely to remove the background and is not retained after processing."
              }
            />
          )}
        </div>

        <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-6 light:border-slate-900/10 light:bg-white">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold text-white light:text-slate-900">
              Output preview
            </h2>

            <div className="flex items-center gap-2">
              {outputPreview && originalPreview ? (
                <div className="inline-flex rounded-xl border border-white/10 bg-slate-950/60 p-0.5 text-xs light:border-slate-900/10 light:bg-slate-100">
                  <button
                    type="button"
                    onClick={() => setPreviewTab("cutout")}
                    className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                      previewTab === "cutout"
                        ? "bg-sky-600 text-white"
                        : "text-slate-400 hover:text-white light:text-slate-600 light:hover:text-slate-900"
                    }`}
                  >
                    Cutout
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewTab("original")}
                    className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                      previewTab === "original"
                        ? "bg-sky-600 text-white"
                        : "text-slate-400 hover:text-white light:text-slate-600 light:hover:text-slate-900"
                    }`}
                  >
                    Original
                  </button>
                </div>
              ) : null}

              <span
                className={`rounded-full px-3 py-1 text-xs font-medium ${
                  usedEngine
                    ? usedEngine === "cloud"
                      ? "bg-sky-500/15 text-sky-300 light:text-sky-700"
                      : "bg-emerald-500/15 text-emerald-300 light:text-emerald-700"
                    : "bg-slate-800 text-slate-400 light:bg-slate-200 light:text-slate-600"
                }`}
              >
                {isProcessing
                  ? "Processing"
                  : usedEngine
                    ? engineLabel(usedEngine)
                    : "Waiting"}
              </span>
            </div>
          </div>

          <div
            style={
              outputPreview && previewTab === "cutout"
                ? CHECKERBOARD_STYLE
                : undefined
            }
            className="flex min-h-[420px] items-center justify-center rounded-2xl border border-dashed border-white/15 bg-white/[0.015] p-6 text-center light:border-slate-900/15 light:bg-white"
          >
            {outputPreview ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={previewTab === "cutout" ? outputPreview : originalPreview}
                alt={
                  previewTab === "cutout"
                    ? "Background removed preview"
                    : "Original image preview"
                }
                className="max-h-[380px] max-w-full rounded-xl object-contain"
              />
            ) : (
              <p className="text-sm leading-6 text-slate-500 light:text-slate-500">
                Your transparent background image appears here after processing.
              </p>
            )}
          </div>

          {resultBlob && file ? (
            <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.02] p-4 text-sm text-slate-400 backdrop-blur-md light:border-slate-900/10 light:bg-white light:text-slate-600">
              <p>
                <span className="font-semibold text-slate-300 light:text-slate-700">
                  Output:
                </span>{" "}
                {baseName(file)}-no-bg.png
              </p>

              <p className="mt-1">
                <span className="font-semibold text-slate-300 light:text-slate-700">
                  Format:
                </span>{" "}
                PNG with transparent background ·{" "}
                {(resultBlob.size / 1024).toFixed(0)} KB
              </p>
            </div>
          ) : null}

          <button
            onClick={downloadResult}
            disabled={!resultBlob}
            className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400 light:disabled:bg-slate-200"
          >
            <Download className="h-4 w-4" />
            Download transparent PNG
          </button>
        </div>
      </div>

      <HowToUse
        title="How to use Background Remover"
        subtitle=""
        steps={howToUseSteps}
      />
    </Container>
  );
}
