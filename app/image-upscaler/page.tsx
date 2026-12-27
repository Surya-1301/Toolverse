"use client";

import { BackButton } from "@/components/BackButton";

import { useState } from "react";
import {
  ArrowRight,
  Download,
  Eraser,
  ImageUp,
  Loader2,
  Maximize2,
  Sparkles,
  Wand2,
  ZoomIn,
} from "lucide-react";
import { Container } from "@/components/Container";
import { HowToUse } from "@/components/HowToUse";
import UploadZone from "@/components/UploadZone";
import { saveBlobNative } from "@/lib/capacitor";

const SCALES = [
  { factor: 2, label: "2×" },
  { factor: 4, label: "4×" },
  { factor: 8, label: "8×" },
] as const;

/* Safety caps. getImageData allocates width*height*4 bytes (plus a duplicate
   copy in the sharpener), so unrestricted upscaling can exhaust browser memory.
   We clamp every dimension and the total pixel count to stay well within limits. */
const MAX_DIMENSION = 8192; // per side, in px
const MAX_PIXELS = 16_000_000; // ~16MP total — safe ImageData double-buffer

/* Reduce the requested factor so the output stays within the safety caps. */
function clampFactor(srcW: number, srcH: number, requested: number) {
  let factor = requested;
  const byWidth = MAX_DIMENSION / srcW;
  const byHeight = MAX_DIMENSION / srcH;
  const byPixels = Math.sqrt(MAX_PIXELS / (srcW * srcH));
  if (factor > byWidth) factor = byWidth;
  if (factor > byHeight) factor = byHeight;
  if (factor > byPixels) factor = byPixels;
  return Math.max(1, factor);
}

function upscaleCanvas(source: HTMLImageElement, factor: number, sharpen: number) {
  const srcW = source.naturalWidth;
  const srcH = source.naturalHeight;
  const targetW = Math.max(1, Math.round(srcW * factor));
  const targetH = Math.max(1, Math.round(srcH * factor));

  const output = document.createElement("canvas");
  output.width = srcW;
  output.height = srcH;
  const outCtx = output.getContext("2d")!;
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = "high";
  outCtx.drawImage(source, 0, 0);

  const passes = Math.max(1, Math.ceil(Math.log2(factor)));
  const step = Math.pow(factor, 1 / passes);

  let width = srcW;
  let height = srcH;

  for (let p = 1; p <= passes; p++) {
    const last = p === passes;
    const nextW = last ? targetW : Math.max(1, Math.round(width * step));
    const nextH = last ? targetH : Math.max(1, Math.round(height * step));

    const next = document.createElement("canvas");
    next.width = nextW;
    next.height = nextH;
    const ctx = next.getContext("2d")!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(output, 0, 0, nextW, nextH);

    // Only sharpen when the buffer is comfortably within memory limits.
    if (sharpen > 0 && nextW * nextH <= MAX_PIXELS) {
      const image = ctx.getImageData(0, 0, nextW, nextH);
      const sharpened = applyUnsharpMask(image, sharpen);
      ctx.putImageData(sharpened, 0, 0);
    }

    output.width = nextW;
    output.height = nextH;
    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = "high";
    outCtx.drawImage(next, 0, 0);

    width = nextW;
    height = nextH;
  }

  return output;
}

function applyUnsharpMask(
  image: ImageData,
  strength: number,
): ImageData {
  const { data, width, height } = image;
  const out = new Uint8ClampedArray(data);

  // Compute a 3x3 Gaussian blur pass and blend the high-pass detail back in
  // (true unsharp mask: zero brightness shift on flat regions, crisp edges).
  const amount = (strength / 100) * 1.8;
  const weights = [1, 2, 1, 2, 4, 2, 1, 2, 1];

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      for (let c = 0; c < 3; c++) {
        const idx = (y * width + x) * 4 + c;
        let blurred = 0;
        let wi = 0;
        for (let ky = -1; ky <= 1; ky++) {
          for (let kx = -1; kx <= 1; kx++) {
            const kIdx = ((y + ky) * width + (x + kx)) * 4 + c;
            blurred += data[kIdx] * weights[wi++];
          }
        }
        blurred /= 16;
        const detail = data[idx] - blurred;
        out[idx] = Math.min(255, Math.max(0, Math.round(data[idx] + detail * amount)));
      }
    }
  }

  return new ImageData(out, width, height);
}

export default function ImageUpscalerPage() {
  const [source, setSource] = useState<HTMLImageElement | null>(null);
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [imageName, setImageName] = useState("");
  const [factor, setFactor] = useState<(typeof SCALES)[number]["factor"]>(2);
  const [sharpen, setSharpen] = useState(40);
  const [resultUrl, setResultUrl] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [appliedFactor, setAppliedFactor] = useState<number | null>(null);

  function loadImage(file: File) {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setSource(img);
      setSourceFile(file);
      setResultBlob(null);
      setImageName(file.name.replace(/\.[^.]+$/, "") || "image");
      setResultUrl("");
      URL.revokeObjectURL(objectUrl);
    };
    img.onerror = () => URL.revokeObjectURL(objectUrl);
    img.src = objectUrl;
  }

  function process() {
    if (!source) return;
    setIsProcessing(true);

    setTimeout(() => {
      const used = clampFactor(source.naturalWidth, source.naturalHeight, factor);
      setAppliedFactor(used);
      const upscaled = upscaleCanvas(source, used, sharpen);
      upscaled.toBlob((blob) => {
        if (blob) {
          setResultBlob(blob);
          setResultUrl(URL.createObjectURL(blob));
        }
        setIsProcessing(false);
      }, "image/png");
    }, 30);
  }

  async function download() {
    if (!resultUrl) return;
    const used = appliedFactor ?? factor;
    const blob = await (await fetch(resultUrl)).blob();
    await saveBlobNative(blob, `${imageName || "image"}-${used.toFixed(1).replace(/\.0$/, "")}x-upscaled.png`);
  }

  function clearAll() {
    setSource(null);
    setSourceFile(null);
    setResultBlob(null);
    setImageName("");
    setResultUrl("");
    setAppliedFactor(null);
  }

  const outWidth = source ? source.naturalWidth * (appliedFactor ?? factor) : 0;
  const outHeight = source ? source.naturalHeight * (appliedFactor ?? factor) : 0;
  const isClamped = appliedFactor !== null && appliedFactor < factor - 0.001;

  return (
    <Container className="py-12 sm:py-16">
      <div className="mb-8">
        <BackButton fallbackHref="/tools/image-tools" />
      </div>

      <div className="mx-auto max-w-3xl text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
          Image Upscaler
        </h1>

        <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">
         Boost image resolution up to 8× with intelligent upscaling and sharpening for cleaner, sharper results.
        </p>
      </div>

      <div className="mt-10 rounded-3xl border border-white/10 bg-white/[0.03] p-4 sm:p-6 light:border-slate-900/10 light:bg-white">
        <div className="grid gap-6 lg:grid-cols-2">
          {/* LEFT: upload + options */}
          <div className="space-y-5">
            <div>
              <label className="mb-2 block text-sm font-semibold text-slate-300 light:text-slate-700">
                Source image
              </label>
              <UploadZone
                onFile={loadImage}
                fileName={imageName || null}
                allowedLabel="PNG, JPG, WebP, HEIC, or HEIF"
              />
              {sourceFile ? (
                <div className="mt-4 rounded-2xl border border-white/10 bg-slate-950 p-4 text-sm text-slate-400 light:border-slate-900/10 light:bg-white light:text-slate-600">
                  <p>
                    <span className="font-semibold text-slate-300 light:text-slate-700">
                      Selected:
                    </span>{" "}
                    {sourceFile.name}
                  </p>

                  <p className="mt-1">
                    <span className="font-semibold text-slate-300 light:text-slate-700">
                      Type:
                    </span>{" "}
                    {sourceFile.type || "Unknown"}
                  </p>

                  <p className="mt-1">
                    <span className="font-semibold text-slate-300 light:text-slate-700">
                      Size:
                    </span>{" "}
                    {(sourceFile.size / 1024).toFixed(1)} KB
                  </p>
                </div>
              ) : null}
            </div>

            <div>
              <label className="mb-2 block text-sm font-semibold text-slate-300 light:text-slate-700">
                Scale factor
              </label>
              <div className="flex gap-2">
                {SCALES.map((option) => (
                  <button
                    key={option.factor}
                    type="button"
                    onClick={() => setFactor(option.factor)}
                    className={[
                      "inline-flex min-w-16 items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-semibold transition",
                      factor === option.factor
                        ? "border-sky-500 bg-sky-500/20 text-white"
                        : "border-white/10 light:border-slate-900/10 bg-slate-950 light:bg-white text-slate-400 light:text-slate-600 hover:bg-white/10 light:hover:bg-slate-900/10",
                    ].join(" ")}
                  >
                    <Maximize2 className="h-4 w-4" />
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-2 block text-sm font-semibold text-slate-300 light:text-slate-700">
                Sharpen: {sharpen}%
              </label>
              <input
                type="range"
                min="0"
                max="100"
                step="1"
                value={sharpen}
                onChange={(event) => setSharpen(Number(event.target.value))}
                className="w-full accent-sky-500"
              />
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                onClick={process}
                disabled={!source || isProcessing}
                className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-sky-500 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40 sm:px-4 sm:text-sm"
              >
                {isProcessing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Wand2 className="h-4 w-4" />
                )}
                {isProcessing ? "Upscaling..." : "Upscale image"}
              </button>

              <button
                onClick={download}
                disabled={!resultUrl}
                className="hidden sm:inline-flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-emerald-600 text-white font-semibold shadow-sm hover:bg-emerald-500 px-4 py-2.5 text-xs transition disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500 sm:px-4 sm:text-sm light:disabled:bg-slate-200 light:disabled:text-slate-400"
              >
                <Download className="h-4 w-4" />
                Download PNG
              </button>

              <button
                onClick={clearAll}
                className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-red-600 text-white font-semibold shadow-sm hover:bg-red-500 px-4 py-2.5 text-xs transition sm:px-4 sm:text-sm"
              >
                <Eraser className="h-4 w-4" />
                Clear
              </button>
            </div>
          </div>

          {/* RIGHT: preview */}
          <div>
            <p className="mb-2 text-sm font-semibold text-slate-300 light:text-slate-700">Result</p>
            <div
              className="flex items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-slate-950 light:border-slate-900/10 light:bg-white"
              style={{ aspectRatio: source ? `${source.naturalWidth}/${source.naturalHeight}` : "4/3" }}
            >
              {resultUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={resultUrl}
                  alt="Upscaled result"
                  className="h-full w-full object-contain"
                />
              ) : source ? (
                <div className="flex flex-col items-center gap-3 px-8 text-center">
                  <ZoomIn className="h-8 w-8 text-slate-600 light:text-slate-500" />
                  <p className="text-sm leading-6 text-slate-500 light:text-slate-500">
                    Click &quot;Upscale image&quot; to preview the result here.
                  </p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-3 px-8 text-center">
                  <ImageUp className="h-8 w-8 text-slate-600 light:text-slate-500" />
                  <p className="text-sm leading-6 text-slate-500 light:text-slate-500">
                    Upload an image to upscale it.
                  </p>
                </div>
              )}
            </div>

            {resultBlob && sourceFile ? (
              <div className="mt-4 rounded-2xl border border-white/10 bg-slate-950 p-4 text-sm text-slate-400 light:border-slate-900/10 light:bg-white light:text-slate-600">
                <p>
                  <span className="font-semibold text-slate-300 light:text-slate-700">
                    Output:
                  </span>{" "}
                  {imageName || "image"}-{(appliedFactor ?? factor).toFixed(1).replace(/\.0$/, "")}x-upscaled.png
                </p>

                <p className="mt-1">
                  <span className="font-semibold text-slate-300 light:text-slate-700">
                    Format:
                  </span>{" "}
                  PNG
                </p>

                <p className="mt-1">
                  <span className="font-semibold text-slate-300 light:text-slate-700">
                    Size:
                  </span>{" "}
                  {(resultBlob.size / 1024).toFixed(1)} KB
                </p>
              </div>
            ) : null}

            {resultUrl ? (
              <button
                onClick={download}
                className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 text-white font-semibold shadow-sm hover:bg-emerald-500 px-4 py-2.5 text-sm transition sm:hidden"
              >
                <Download className="h-4 w-4" />
                Download PNG
              </button>
            ) : null}

            {source ? (
              <div>
                <div className="mt-3 flex items-center justify-between rounded-xl border border-white/10 bg-slate-950 px-4 py-3 text-sm light:border-slate-900/10 light:bg-white">
                  <span className="text-slate-400 light:text-slate-600">
                    {source.naturalWidth}×{source.naturalHeight}
                  </span>
                  <ArrowRight className="h-4 w-4 text-slate-600 light:text-slate-500" />
                  <span className="font-semibold text-white light:text-slate-900">
                    {outWidth}×{outHeight}
                  </span>
                </div>

                {isClamped ? (
                  <p className="mt-2 text-xs leading-5 text-amber-400/90">
                    Output was capped to keep the image within your browser&apos;s
                    memory limits. Use a smaller source image or lower scale for
                    the full {factor}×.
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <div className="mt-10">
        <HowToUse
          title="How to use Image Upscaler"
          subtitle=""
          steps={[
            {
              title: "Upload an image",
              description: "Choose a PNG, JPG, or WebP from your device.",
              icon: <ImageUp className="h-5 w-5" />,
            },
            {
              title: "Pick a scale",
              description: "Choose 2×, 4×, or 8× upscaling.",
              icon: <Maximize2 className="h-5 w-5" />,
            },
            {
              title: "Tune sharpening",
              description: "Increase or decrease edge detail to your liking.",
              icon: <Wand2 className="h-5 w-5" />,
            },
            {
              title: "Upscale",
              description: "Render the enlarged image in your browser.",
              icon: <Sparkles className="h-5 w-5" />,
            },
            {
              title: "Download PNG",
              description: "Save the upscaled image to your device.",
              icon: <Download className="h-5 w-5" />,
            },
            {
              title: "Stays private",
              description: "No uploads — processing happens entirely locally.",
              icon: <Sparkles className="h-5 w-5" />,
            },
          ]}
        />
      </div>
    </Container>
  );
}
