"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  Check,
  ClipboardPaste,
  Contrast,
  Copy,
  Download,
  Eraser,
  FileImage,
  FileText,
  Languages,
  Loader2,
  RotateCcw,
  RotateCw,
  ScanText,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import { BackButton } from "@/components/BackButton";
import { Container } from "@/components/Container";
import { HowToUse } from "@/components/HowToUse";
import { copyTextNative, saveBlobNative } from "@/lib/capacitor";
import { consumePendingImage } from "@/lib/pendingImage";

type TesseractWorker = Awaited<
  ReturnType<(typeof import("tesseract.js"))["createWorker"]>
>;

const OCR_LANGUAGES = [
  { code: "eng", label: "English" },
  { code: "hin", label: "Hindi" },
  { code: "spa", label: "Spanish" },
  { code: "fra", label: "French" },
  { code: "deu", label: "German" },
  { code: "por", label: "Portuguese" },
  { code: "ita", label: "Italian" },
  { code: "nld", label: "Dutch" },
  { code: "rus", label: "Russian" },
  { code: "ara", label: "Arabic" },
  { code: "jpn", label: "Japanese" },
  { code: "kor", label: "Korean" },
  { code: "chi_sim", label: "Chinese (Simplified)" },
  { code: "chi_tra", label: "Chinese (Traditional)" },
  { code: "tur", label: "Turkish" },
];

const LANG_STORAGE_KEY = "toolverse_ocr_lang";

const howToUseSteps = [
  {
    title: "Upload or snap a photo",
    description:
      "Drop an image, pick a file, paste a screenshot (Ctrl/Cmd+V), or capture directly with your camera.",
    icon: <Camera className="h-5 w-5" />,
  },
  {
    title: "Choose language",
    description:
      "Pick one of 15 supported languages. The compact language model downloads once and caches in your browser.",
    icon: <Languages className="h-5 w-5" />,
  },
  {
    title: "Rotate or enhance",
    description:
      "Fix sideways scans with 90° rotation and toggle high-contrast enhancement for dim photos or receipts.",
    icon: <Contrast className="h-5 w-5" />,
  },
  {
    title: "Extract locally",
    description:
      "Tesseract WebAssembly runs right on your device — your image is never uploaded to any server.",
    icon: <ScanText className="h-5 w-5" />,
  },
  {
    title: "Review & edit",
    description:
      "Inspect the confidence score and edit any text directly in the output panel.",
    icon: <FileText className="h-5 w-5" />,
  },
  {
    title: "Copy or download .txt",
    description:
      "Copy the extracted text in one tap or save it as a clean UTF-8 .txt file.",
    icon: <Download className="h-5 w-5" />,
  },
];

function isHeicFile(file: File): boolean {
  const lower = (file.name || "").toLowerCase();
  return (
    file.type === "image/heic" ||
    file.type === "image/heif" ||
    lower.endsWith(".heic") ||
    lower.endsWith(".heif")
  );
}

function formatStatus(raw: string | undefined): string {
  if (!raw) return "Preparing OCR engine…";
  const lower = raw.toLowerCase();
  if (lower.includes("loading tesseract core")) return "Loading OCR engine…";
  if (lower.includes("initializing tesseract")) return "Initializing engine…";
  if (lower.includes("loading language")) return "Downloading language pack…";
  if (lower.includes("initializing api")) return "Warming up recognizer…";
  if (lower.includes("recognizing text")) return "Recognizing text…";
  return raw.charAt(0).toUpperCase() + raw.slice(1) + "…";
}

async function preprocessImage(
  sourceUrl: string,
  rotationDeg: number,
  enhance: boolean,
): Promise<HTMLCanvasElement> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Could not decode this image."));
    el.src = sourceUrl;
  });

  const normalized = ((rotationDeg % 360) + 360) % 360;
  const swap = normalized === 90 || normalized === 270;
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;

  // Upscale small screenshots mildly so Tesseract reads small text cleanly; cap huge photos to avoid OOM
  const targetMax = 2600;
  const targetMin = 800;
  let scale = 1;
  const maxDim = Math.max(srcW, srcH);
  if (maxDim > targetMax) {
    scale = targetMax / maxDim;
  } else if (maxDim > 0 && maxDim < targetMin) {
    scale = Math.min(2, targetMin / maxDim);
  }

  const drawW = Math.max(1, Math.round(srcW * scale));
  const drawH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = swap ? drawH : drawW;
  canvas.height = swap ? drawW : drawH;

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context is unavailable.");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((normalized * Math.PI) / 180);
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  if (enhance) {
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imageData.data;
    const contrast = 1.45;
    for (let i = 0; i < data.length; i += 4) {
      // Luminance grayscale
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      // Boost contrast around midpoint
      const boosted = Math.min(255, Math.max(0, (lum - 128) * contrast + 128));
      data[i] = boosted;
      data[i + 1] = boosted;
      data[i + 2] = boosted;
    }
    ctx.putImageData(imageData, 0, 0);
  }

  return canvas;
}

function getBaseName(name: string): string {
  return (name || "image").replace(/\.[^/.]+$/, "") || "image";
}

export default function OcrPage() {
  const [imageUrl, setImageUrl] = useState("");
  const [fileName, setFileName] = useState("");
  const [fileSize, setFileSize] = useState(0);
  const [rotation, setRotation] = useState(0);
  const [enhance, setEnhance] = useState(false);
  const [lang, setLang] = useState("eng");
  const [autoExtract, setAutoExtract] = useState(true);
  const [isDragging, setIsDragging] = useState(false);

  const [text, setText] = useState("");
  const [confidence, setConfidence] = useState<number | null>(null);
  const [noTextFound, setNoTextFound] = useState(false);

  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusLabel, setStatusLabel] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState("");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const objectUrlRef = useRef<string | null>(null);
  const workerRef = useRef<TesseractWorker | null>(null);
  const runIdRef = useRef(0);
  const langRef = useRef("eng");
  const autoExtractRef = useRef(true);
  const enhanceRef = useRef(false);
  const rotationRef = useRef(0);

  useEffect(() => {
    langRef.current = lang;
  }, [lang]);
  useEffect(() => {
    autoExtractRef.current = autoExtract;
  }, [autoExtract]);
  useEffect(() => {
    enhanceRef.current = enhance;
  }, [enhance]);
  useEffect(() => {
    rotationRef.current = rotation;
  }, [rotation]);

  // Load saved OCR language preference after hydration
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      try {
        const saved = localStorage.getItem(LANG_STORAGE_KEY);
        if (saved && OCR_LANGUAGES.some((l) => l.code === saved)) {
          setLang(saved);
          langRef.current = saved;
        }
      } catch {
        // ignore storage errors
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const terminateWorker = useCallback(async () => {
    const active = workerRef.current;
    workerRef.current = null;
    if (active) {
      try {
        await active.terminate();
      } catch {
        // ignore termination errors
      }
    }
  }, []);

  const revokeObjectUrl = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      runIdRef.current += 1;
      stopCameraStream();
      void terminateWorker();
      revokeObjectUrl();
    };
  }, [revokeObjectUrl, stopCameraStream, terminateWorker]);

  const runOcr = useCallback(
    async (
      sourceOverride?: string,
      opts?: { lang?: string; rotation?: number; enhance?: boolean },
    ) => {
      const source = sourceOverride ?? imageUrl;
      if (!source) {
        setError("Upload an image, paste a screenshot, or capture a photo first.");
        return;
      }

      const activeLang = opts?.lang ?? langRef.current;
      const activeRotation = opts?.rotation ?? rotationRef.current;
      const activeEnhance = opts?.enhance ?? enhanceRef.current;

      const myRunId = ++runIdRef.current;
      await terminateWorker();

      setError("");
      setNoTextFound(false);
      setConfidence(null);
      setLoading(true);
      setProgress(0);
      setStatusLabel("Preparing image…");

      try {
        const processedCanvas = await preprocessImage(
          source,
          activeRotation,
          activeEnhance,
        );
        if (runIdRef.current !== myRunId) return;

        setStatusLabel("Loading OCR engine…");
        const { createWorker } = await import("tesseract.js");
        if (runIdRef.current !== myRunId) return;

        const worker = await createWorker(activeLang, 1, {
          logger: (m: { status?: string; progress?: number }) => {
            if (runIdRef.current !== myRunId) return;
            setStatusLabel(formatStatus(m.status));
            if (typeof m.progress === "number") {
              setProgress(Math.min(100, Math.max(0, Math.round(m.progress * 100))));
            }
          },
        });

        if (runIdRef.current !== myRunId) {
          await worker.terminate();
          return;
        }

        workerRef.current = worker;

        const result = await worker.recognize(processedCanvas);
        if (runIdRef.current !== myRunId) {
          await worker.terminate();
          return;
        }

        const extracted = (result?.data?.text || "").trim();
        const rawConfidence = result?.data?.confidence;

        setText(extracted);
        if (!extracted) {
          setNoTextFound(true);
          setConfidence(null);
        } else if (typeof rawConfidence === "number" && Number.isFinite(rawConfidence)) {
          setConfidence(Math.round(rawConfidence));
        }

        await terminateWorker();
      } catch (err) {
        if (runIdRef.current !== myRunId) return;
        console.error("OCR extraction failed:", err);
        setError(
          "Could not extract text from this image. Try rotating it, toggling high-contrast enhancement, selecting another language, or checking your connection if this is the first time using that language pack.",
        );
        await terminateWorker();
      } finally {
        if (runIdRef.current === myRunId) {
          setLoading(false);
          setStatusLabel("");
        }
      }
    },
    [imageUrl, terminateWorker],
  );

  const loadImageFile = useCallback(
    async (file: File) => {
      const lower = (file.name || "").toLowerCase();
      const looksLikeImage =
        file.type.startsWith("image/") ||
        /\.(png|jpe?g|webp|gif|bmp|avif|tiff?|heic|heif)$/i.test(lower);

      if (!looksLikeImage) {
        setError(
          "Please select a supported image file (PNG, JPG, WebP, GIF, BMP, or HEIC).",
        );
        return;
      }

      runIdRef.current += 1;
      await terminateWorker();
      setLoading(false);
      setProgress(0);
      setStatusLabel("");
      setError("");
      setText("");
      setConfidence(null);
      setNoTextFound(false);
      setCopied(false);
      setRotation(0);
      rotationRef.current = 0;

      let sourceBlob: Blob = file;
      if (isHeicFile(file)) {
        try {
          setStatusLabel("Converting HEIC image…");
          const { default: heic2any } = await import("heic2any");
          const converted = await heic2any({
            blob: file,
            toType: "image/png",
            quality: 1,
          });
          sourceBlob = Array.isArray(converted) ? converted[0] : converted;
        } catch (err) {
          console.error("HEIC conversion error:", err);
          setStatusLabel("");
          setError("Could not read this HEIC/HEIF image. Try exporting it as JPG or PNG.");
          return;
        } finally {
          setStatusLabel("");
        }
      }

      revokeObjectUrl();
      const url = URL.createObjectURL(sourceBlob);
      objectUrlRef.current = url;
      setImageUrl(url);
      setFileName(file.name || "captured-image.png");
      setFileSize(file.size || sourceBlob.size);

      if (autoExtractRef.current) {
        void runOcr(url, { rotation: 0, enhance: enhanceRef.current });
      }
    },
    [revokeObjectUrl, runOcr, terminateWorker],
  );

  // Consume image passed from SmartInput or data:image URL prefill on mount
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;

      const pendingFile = consumePendingImage();
      if (pendingFile) {
        void loadImageFile(pendingFile);
        return;
      }

      try {
        const prefill = sessionStorage.getItem("toolverse_prefill_input");
        if (prefill && prefill.startsWith("data:image/")) {
          sessionStorage.removeItem("toolverse_prefill_input");
          sessionStorage.removeItem("toolverse_prefill_url");
          setError("");
          setImageUrl(prefill);
          setFileName("pasted-image.png");
          setFileSize(0);
          if (autoExtractRef.current) {
            void runOcr(prefill, { rotation: 0, enhance: enhanceRef.current });
          }
        }
      } catch {
        // ignore storage errors
      }
    });

    return () => {
      cancelled = true;
    };
    // Run once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Global clipboard paste support (Ctrl/Cmd + V)
  useEffect(() => {
    const handleWindowPaste = (event: ClipboardEvent) => {
      if (cameraOpen) return;
      const items = Array.from(event.clipboardData?.items || []);
      const imageItem = items.find((item) => item.type.startsWith("image/"));
      if (imageItem) {
        const file = imageItem.getAsFile();
        if (file) {
          event.preventDefault();
          void loadImageFile(file);
        }
        return;
      }

      const files = Array.from(event.clipboardData?.files || []);
      const imageFile = files.find((f) => f.type.startsWith("image/"));
      if (imageFile) {
        event.preventDefault();
        void loadImageFile(imageFile);
      }
    };

    window.addEventListener("paste", handleWindowPaste);
    return () => window.removeEventListener("paste", handleWindowPaste);
  }, [cameraOpen, loadImageFile]);

  const openCamera = useCallback(async () => {
    setCameraError("");
    const hasGetUserMedia =
      typeof navigator !== "undefined" &&
      typeof navigator.mediaDevices?.getUserMedia === "function";

    if (!hasGetUserMedia) {
      cameraInputRef.current?.click();
      return;
    }

    // On touch/mobile devices prefer the native camera app for higher resolution & autofocus
    const isLikelyMobile =
      typeof navigator !== "undefined" &&
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    if (isLikelyMobile) {
      cameraInputRef.current?.click();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
    } catch {
      // Fallback to native file/camera input if live stream permission fails or no webcam
      setCameraError("Live camera preview unavailable — opening camera picker.");
      cameraInputRef.current?.click();
    }
  }, []);

  const closeCamera = useCallback(() => {
    stopCameraStream();
    setCameraOpen(false);
    setCameraError("");
  }, [stopCameraStream]);

  useEffect(() => {
    if (!cameraOpen || !streamRef.current || !videoRef.current) return;
    videoRef.current.srcObject = streamRef.current;
    void videoRef.current.play().catch(() => {});
  }, [cameraOpen]);

  const captureFrame = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `camera-scan-${Date.now()}.png`, {
          type: "image/png",
        });
        closeCamera();
        void loadImageFile(file);
      },
      "image/png",
      0.95,
    );
  }, [closeCamera, loadImageFile]);

  const handleLanguageChange = (nextLang: string) => {
    setLang(nextLang);
    langRef.current = nextLang;
    try {
      localStorage.setItem(LANG_STORAGE_KEY, nextLang);
    } catch {
      // ignore storage errors
    }
  };

  const handleCancel = async () => {
    runIdRef.current += 1;
    await terminateWorker();
    setLoading(false);
    setProgress(0);
    setStatusLabel("");
  };

  const handleCopy = async () => {
    if (!text) return;
    if (!(await copyTextNative(text))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const handleDownloadTxt = () => {
    if (!text) return;
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    void saveBlobNative(blob, `${getBaseName(fileName)}-ocr.txt`);
  };

  const handleClear = async () => {
    runIdRef.current += 1;
    await terminateWorker();
    revokeObjectUrl();
    setImageUrl("");
    setFileName("");
    setFileSize(0);
    setRotation(0);
    rotationRef.current = 0;
    setText("");
    setConfidence(null);
    setNoTextFound(false);
    setLoading(false);
    setProgress(0);
    setStatusLabel("");
    setError("");
    setCopied(false);
  };

  const stats = useMemo(() => {
    const chars = text.length;
    const trimmed = text.trim();
    const words = trimmed ? trimmed.split(/\s+/).length : 0;
    const lines = trimmed ? trimmed.split(/\r?\n/).length : 0;
    return { chars, words, lines };
  }, [text]);

  const confidenceBadgeClass =
    confidence === null
      ? ""
      : confidence >= 80
      ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300 light:text-emerald-700"
      : confidence >= 55
      ? "border-amber-500/30 bg-amber-500/15 text-amber-300 light:text-amber-700"
      : "border-red-500/30 bg-red-500/15 text-red-300 light:text-red-700";

  return (
    <Container className="py-12 sm:py-16">
      <div className="mb-8">
        <BackButton fallbackHref="/tools/image-tools" />
      </div>

      {/* Header */}
      <div className="mx-auto max-w-3xl text-center">

        <h1 className="text-3xl font-bold tracking-tight text-white sm:text-5xl light:text-slate-900">
          Image to Text (OCR)
        </h1>

        <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">
          Editable text from photos and scans, 15 languages — upload, paste, or snap.
        </p>
      </div>

      {/* Hidden file & mobile camera inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,.heic,.heif"
        className="sr-only"
        onChange={(event) => {
          const picked = event.target.files?.[0];
          if (picked) void loadImageFile(picked);
          event.target.value = "";
        }}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        onChange={(event) => {
          const captured = event.target.files?.[0];
          if (captured) void loadImageFile(captured);
          event.target.value = "";
        }}
      />

      {/* Main workspace */}
      <div className="mt-10 grid gap-6 lg:grid-cols-2">
        {/* Input & Preview Card */}
        <div className="apple-glass relative overflow-hidden rounded-3xl p-4 sm:p-6">
          <div className="apple-specular opacity-50" />

          <div className="relative z-10">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <label className="text-sm font-semibold text-slate-200 light:text-slate-800">
                Source image
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void openCamera()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/30 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 light:border-sky-600/30 light:bg-sky-500/10 light:text-sky-700 light:hover:bg-sky-500/20"
                >
                  <Camera className="h-3.5 w-3.5" />
                  Camera
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-white/[0.1] light:border-slate-900/15 light:bg-white light:text-slate-700 light:hover:bg-slate-100"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Upload
                </button>
              </div>
            </div>

            {!imageUrl ? (
              <div
                role="button"
                tabIndex={0}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setIsDragging(false);
                  const dropped = event.dataTransfer.files?.[0];
                  if (dropped) void loadImageFile(dropped);
                }}
                className={`flex min-h-[280px] cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed p-6 text-center transition-all duration-200 ${
                  isDragging
                    ? "border-sky-400 bg-sky-500/15 scale-[1.01]"
                    : "border-white/15 bg-white/[0.02] hover:border-sky-400/60 hover:bg-white/[0.05] light:border-slate-900/15 light:bg-slate-50/70 light:hover:bg-slate-100"
                }`}
              >
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-sky-400/20 bg-gradient-to-br from-sky-500/20 to-violet-500/20 text-sky-300 shadow-md shadow-sky-500/10 light:text-sky-600">
                  <FileImage className="h-7 w-7" />
                </div>

                <div className="space-y-1">
                  <p className="text-sm font-semibold text-white light:text-slate-900">
                    Click to upload or drag &amp; drop an image
                  </p>
                  <p className="text-xs text-slate-400 light:text-slate-600">
                    PNG, JPG, WebP, GIF, BMP, or HEIC/HEIF
                  </p>
                </div>

                <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-[11px] text-slate-400 light:border-slate-900/10 light:bg-white light:text-slate-600">
                  <ClipboardPaste className="h-3.5 w-3.5" />
                  Tip: press Ctrl/Cmd + V anywhere to paste a screenshot
                </div>
              </div>
            ) : (
              <div
                onDragOver={(event) => {
                  event.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setIsDragging(false);
                  const dropped = event.dataTransfer.files?.[0];
                  if (dropped) void loadImageFile(dropped);
                }}
                className={`relative flex min-h-[280px] items-center justify-center overflow-hidden rounded-2xl border bg-slate-950/70 p-4 transition light:bg-slate-100 ${
                  isDragging
                    ? "border-sky-400 ring-2 ring-sky-400/40"
                    : "border-white/10 light:border-slate-900/10"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={imageUrl}
                  alt={fileName || "Uploaded image for OCR"}
                  style={{
                    transform: `rotate(${rotation}deg)`,
                    filter: enhance ? "grayscale(1) contrast(1.45)" : undefined,
                  }}
                  className="max-h-72 max-w-full rounded-lg object-contain transition-all duration-200"
                />
              </div>
            )}

            {/* File metadata + image preprocessing bar */}
            {imageUrl ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="truncate max-w-[200px] sm:max-w-[240px] text-slate-400 light:text-slate-600">
                  {fileName}
                  {fileSize > 0 ? ` · ${(fileSize / 1024).toFixed(0)} KB` : ""}
                </span>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setRotation((r) => (r - 90 + 360) % 360)}
                    aria-label="Rotate left 90 degrees"
                    title="Rotate left 90°"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-slate-300 transition hover:bg-white/10 hover:text-white light:border-slate-900/10 light:bg-white light:text-slate-700"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setRotation((r) => (r + 90) % 360)}
                    aria-label="Rotate right 90 degrees"
                    title="Rotate right 90°"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-slate-300 transition hover:bg-white/10 hover:text-white light:border-slate-900/10 light:bg-white light:text-slate-700"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setEnhance((prev) => !prev)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
                      enhance
                        ? "border-violet-400/50 bg-violet-500/20 text-violet-200 light:border-violet-600/40 light:text-violet-700"
                        : "border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/10 light:border-slate-900/10 light:bg-white light:text-slate-700"
                    }`}
                  >
                    <Contrast className="h-3.5 w-3.5" />
                    Enhance
                  </button>
                </div>
              </div>
            ) : null}

            {/* Language + Auto-extract controls */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-4 light:border-slate-900/10">
              <div className="flex items-center gap-2">
                <Languages className="h-4 w-4 text-slate-400 light:text-slate-500" />
                <select
                  value={lang}
                  onChange={(e) => handleLanguageChange(e.target.value)}
                  aria-label="OCR language"
                  className="rounded-xl border border-white/10 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-200 outline-none transition focus:border-sky-400 light:border-slate-900/15 light:bg-white light:text-slate-800"
                >
                  {OCR_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-400 select-none light:text-slate-600">
                <input
                  type="checkbox"
                  checked={autoExtract}
                  onChange={(e) => setAutoExtract(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-white/20 accent-sky-500"
                />
                Auto-extract on upload
              </label>
            </div>
          </div>
        </div>

        {/* Extracted Text Card */}
        <div className="apple-glass relative overflow-hidden rounded-3xl p-4 sm:p-6">
          <div className="apple-specular opacity-50" />

          <div className="relative z-10 flex h-full flex-col">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-slate-200 light:text-slate-800">
                  Extracted text
                </span>
                {confidence !== null ? (
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${confidenceBadgeClass}`}
                    title="Average OCR recognition confidence"
                  >
                    {confidence}% confidence
                  </span>
                ) : null}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  disabled={!text}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-sky-500 disabled:opacity-40"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copied ? "Copied" : "Copy"}
                </button>

                <button
                  type="button"
                  onClick={handleDownloadTxt}
                  disabled={!text}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-white/10 disabled:opacity-40 light:border-slate-900/15 light:bg-white light:text-slate-700 light:hover:bg-slate-100"
                >
                  <Download className="h-3.5 w-3.5" />
                  .txt
                </button>
              </div>
            </div>

            <textarea
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                if (e.target.value.trim()) setNoTextFound(false);
              }}
              placeholder={
                loading
                  ? "Reading text from your image…"
                  : "Extracted text will appear here. You can edit it before copying or downloading."
              }
              rows={13}
              className="min-h-[280px] w-full flex-1 resize-y rounded-2xl border border-white/10 bg-slate-950/90 p-4 text-sm leading-6 text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-sky-500 light:border-slate-900/10 light:bg-white light:text-slate-900 light:placeholder:text-slate-400"
            />

            {/* Progress bar */}
            {loading ? (
              <div className="mt-3 space-y-1.5">
                <div className="flex items-center justify-between text-xs text-sky-300 light:text-sky-700">
                  <span className="inline-flex items-center gap-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {statusLabel || "Recognizing text…"}
                  </span>
                  <span className="font-mono tabular-nums">{progress}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10 light:bg-slate-200">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-sky-500 to-violet-500 transition-all duration-200"
                    style={{ width: `${Math.max(4, progress)}%` }}
                  />
                </div>
              </div>
            ) : noTextFound ? (
              <p className="mt-3 text-xs text-amber-300 light:text-amber-700">
                No readable text detected. Try rotating the image, enabling{" "}
                <strong>Enhance</strong>, or choosing the right language.
              </p>
            ) : null}

            {/* Live text stats */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-3 text-xs text-slate-400 light:border-slate-900/10 light:text-slate-600">
              <div className="flex items-center gap-3 font-mono tabular-nums">
                <span>{stats.words} words</span>
                <span>{stats.chars} chars</span>
                <span>{stats.lines} lines</span>
              </div>

              <Link
                href="/image-to-base64/"
                className="text-sky-400 hover:text-sky-300 light:text-sky-600 light:hover:text-sky-700"
              >
                Need Base64? →
              </Link>
            </div>
          </div>
        </div>
      </div>

      {/* Errors */}
      {error ? (
        <p className="mt-4 rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-200 light:text-red-700">
          {error}
        </p>
      ) : null}
      {cameraError ? (
        <p className="mt-4 rounded-2xl border border-amber-500/20 bg-amber-500/10 p-3 text-xs text-amber-200 light:text-amber-700">
          {cameraError}
        </p>
      ) : null}

      {/* Primary Action Buttons */}
      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {loading ? (
          <button
            type="button"
            onClick={() => void handleCancel()}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-amber-500"
          >
            <X className="h-4 w-4" />
            Cancel
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void runOcr()}
            disabled={!imageUrl}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-violet-500 disabled:opacity-40"
          >
            <ScanText className="h-4 w-4" />
            Extract Text
          </button>
        )}

        <button
          type="button"
          onClick={() => void handleCopy()}
          disabled={!text}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-500 disabled:opacity-40"
        >
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          {copied ? "Copied" : "Copy Text"}
        </button>

        <button
          type="button"
          onClick={handleDownloadTxt}
          disabled={!text}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:opacity-40"
        >
          <FileText className="h-4 w-4" />
          Download .txt
        </button>

        <button
          type="button"
          onClick={() => void handleClear()}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-red-500"
        >
          <Eraser className="h-4 w-4" />
          Clear
        </button>
      </div>

      {/* Live camera modal (desktop / browsers with getUserMedia) */}
      {cameraOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Capture photo with camera"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-md"
        >
          <div className="apple-glass relative w-full max-w-xl overflow-hidden rounded-3xl p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white light:text-slate-900">
                Scan text with camera
              </h2>
              <button
                type="button"
                onClick={closeCamera}
                aria-label="Close camera"
                className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-white/15 text-slate-300 transition hover:bg-white/10 hover:text-white light:border-slate-900/15 light:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="overflow-hidden rounded-2xl border border-white/10 bg-black">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className="max-h-[60vh] w-full object-contain"
              />
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeCamera}
                className="rounded-xl border border-white/15 px-4 py-2 text-xs font-semibold text-slate-300 transition hover:bg-white/10 light:border-slate-900/15 light:text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={captureFrame}
                className="inline-flex items-center gap-2 rounded-xl bg-sky-600 px-5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-sky-500"
              >
                <Camera className="h-4 w-4" />
                Capture &amp; Extract
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <HowToUse
        title="How to use Image to Text (OCR)"
        subtitle="Extract text from any image, screenshot, or camera photo privately in your browser."
        steps={howToUseSteps}
      />
    </Container>
  );
}
