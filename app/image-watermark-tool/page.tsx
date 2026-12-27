"use client";

import { BackButton } from "@/components/BackButton";

import { useEffect, useRef, useState } from "react";
import {
  Download,
  Eraser,
  ImageDown,
  ImagePlus,
  Layers,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import { Container } from "@/components/Container";
import { HowToUse } from "@/components/HowToUse";
import { UniversalPreview } from "@/components/UniversalPreview";
// PDF support requires: npm install pdf-lib
import { saveBlobNative } from "@/lib/capacitor";

function downloadBlob(blob: Blob, filename: string) {
  void saveBlobNative(blob, filename);
}

function baseName(file: File | null) {
  return (file?.name || "file").replace(/\.[^/.]+$/, "");
}

function isPdfFile(file: File) {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

function isImageFile(file: File) {
  return (
    file.type === "image/png" ||
    file.type === "image/jpeg" ||
    file.type === "image/webp" ||
    /\.(png|jpe?g|webp)$/i.test(file.name)
  );
}

async function watermarkPdf(
  file: File,
  logoFile: File | null,
  useLogo: boolean,
  watermarkText: string,
  position: WatermarkPosition,
  opacity: number,
) {
  const pdfBytes = await file.arrayBuffer();
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdfDoc = await PDFDocument.load(pdfBytes);
  const pages = pdfDoc.getPages();

  let logoImage:
    | Awaited<ReturnType<typeof pdfDoc.embedPng>>
    | Awaited<ReturnType<typeof pdfDoc.embedJpg>>
    | null = null;

  if (useLogo) {
    if (!logoFile) {
      throw new Error("Upload a logo image first.");
    }

    const logoBytes = await logoFile.arrayBuffer();

    if (logoFile.type === "image/png" || /\.png$/i.test(logoFile.name)) {
      logoImage = await pdfDoc.embedPng(logoBytes);
    } else {
      logoImage = await pdfDoc.embedJpg(logoBytes);
    }
  }

  const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const opacityValue = Math.max(0.1, Math.min(1, opacity));

  for (const page of pages) {
    const { width, height } = page.getSize();

    if (logoImage) {
      const maxWidth = Math.max(60, width * 0.18);
      const scale = Math.min(maxWidth / logoImage.width, maxWidth / logoImage.height);
      const logoWidth = logoImage.width * scale;
      const logoHeight = logoImage.height * scale;
      const margin = 0;

      let x = margin;
      let y = margin;

      if (position === "top-right" || position === "bottom-right") {
        x = width - logoWidth - margin;
      } else if (position === "center") {
        x = (width - logoWidth) / 2;
      }

      if (position === "top-left" || position === "top-right") {
        y = height - logoHeight - margin;
      } else if (position === "center") {
        y = (height - logoHeight) / 2;
      }

      page.drawImage(logoImage, {
        x,
        y,
        width: logoWidth,
        height: logoHeight,
        opacity: opacityValue,
      });
    } else {
      const text = watermarkText.trim() || "CONFIDENTIAL";
      const fontSize = Math.max(18, Math.min(48, width / 18));
      const textWidth = font.widthOfTextAtSize(text, fontSize);
      const margin = 0;

      let x = margin;
      let y = margin;

      if (position === "top-right" || position === "bottom-right") {
        x = width - textWidth - margin;
      } else if (position === "center") {
        x = (width - textWidth) / 2;
      }

      if (position === "top-left" || position === "top-right") {
        y = height - fontSize - margin;
      } else if (position === "center") {
        y = (height - fontSize) / 2;
      }

      page.drawText(text, {
        x,
        y,
        size: fontSize,
        font,
        color: rgb(0, 0, 0),
        opacity: opacityValue,
      });
    }
  }

  return await pdfDoc.save();
}

type WatermarkPosition =
  | "top-left"
  | "top-right"
  | "center"
  | "bottom-left"
  | "bottom-right";

const howToUseSteps = [
  {
    title: "Upload images",
    description: "Choose one or multiple images for watermarking.",
    icon: <Upload className="h-5 w-5" />,
  },
  {
    title: "Choose watermark",
    description: "Use a text watermark or upload your logo image.",
    icon: <ImagePlus className="h-5 w-5" />,
  },
  {
    title: "Set position",
    description: "Place the watermark at top, bottom, center, left, or right.",
    icon: <Layers className="h-5 w-5" />,
  },
  {
    title: "Adjust opacity",
    description: "Use the opacity slider to make the watermark subtle or bold.",
    icon: <SlidersHorizontal className="h-5 w-5" />,
  },
  {
    title: "Preview output",
    description: "Review the watermarked preview before downloading.",
    icon: <ImageDown className="h-5 w-5" />,
  },
  {
    title: "Download",
    description: "Save the watermarked image or process images in batch.",
    icon: <Download className="h-5 w-5" />,
  },
];


export default function ImageWatermarkToolPage() {
  const [files, setFiles] = useState<File[]>([]);
  const [logoFile, setLogoFile] = useState<File | null>(null);

  const [watermarkText, setWatermarkText] = useState("Toolverse");
  const [position, setPosition] = useState<WatermarkPosition>("bottom-right");
  const [opacity, setOpacity] = useState(0.45);
  const [useLogo, setUseLogo] = useState(false);

  const [previewUrl, setPreviewUrl] = useState("");
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const previewUrlRef = useRef("");
  const [error, setError] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);

  // PDF watermark settings. These mirror the image watermark controls.
  const [useLogoForPdf, setUseLogoForPdf] = useState(false);
  const [pdfWatermarkText, setPdfWatermarkText] = useState("Toolverse");
  const [pdfPosition, setPdfPosition] =
    useState<WatermarkPosition>("bottom-right");
  const [pdfOpacity, setPdfOpacity] = useState(0.45);

  const firstFile = files[0] || null;

  function handleImages(event: React.ChangeEvent<HTMLInputElement>) {
    const selectedFiles = Array.from(event.target.files || []).filter(
      (file) => isImageFile(file) || isPdfFile(file),
    );

    setFiles(selectedFiles);
    updatePreview("", null);
    setError(
      selectedFiles.length
        ? ""
        : "Choose PNG, JPG, WebP, or PDF files.",
    );

    event.target.value = "";
  }

  function handleLogo(event: React.ChangeEvent<HTMLInputElement>) {
    const selectedLogo = event.target.files?.[0] || null;

    setLogoFile(selectedLogo);
    setError("");

    event.target.value = "";
  }

  function getPosition(
    canvasWidth: number,
    canvasHeight: number,
    contentWidth: number,
    contentHeight: number,
  ) {
    // Edge-to-edge positioning: no padding between the watermark and
    // the selected image edge.
    if (position === "top-left") {
      return {
        x: 0,
        y: contentHeight,
      };
    }

    if (position === "top-right") {
      return {
        x: canvasWidth - contentWidth,
        y: contentHeight,
      };
    }

    if (position === "center") {
      return {
        x: (canvasWidth - contentWidth) / 2,
        y: (canvasHeight + contentHeight) / 2,
      };
    }

    if (position === "bottom-left") {
      return {
        x: 0,
        y: canvasHeight,
      };
    }

    return {
      x: canvasWidth - contentWidth,
      y: canvasHeight,
    };
  }

  async function loadImageFromFile(file: File) {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();

    try {
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = reject;
        image.src = objectUrl;
      });
    } finally {
      URL.revokeObjectURL(objectUrl);
    }

    return image;
  }

  async function watermarkOneImage(file: File) {
    const image = await loadImageFromFile(file);

    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;

    const ctx = canvas.getContext("2d");

    if (!ctx) {
      throw new Error("Could not prepare image canvas.");
    }

    ctx.drawImage(image, 0, 0);

    ctx.globalAlpha = opacity;

    if (useLogo) {
      if (!logoFile) {
        throw new Error("Upload a logo image first.");
      }

      const logo = await loadImageFromFile(logoFile);

      const logoWidth = Math.max(80, Math.round(canvas.width * 0.18));
      const logoHeight = Math.round(
        logoWidth * (logo.naturalHeight / logo.naturalWidth),
      );

      const logoPosition = getPosition(
        canvas.width,
        canvas.height,
        logoWidth,
        logoHeight,
      );

      ctx.drawImage(
        logo,
        logoPosition.x,
        logoPosition.y - logoHeight,
        logoWidth,
        logoHeight,
      );
    } else {
      const fontSize = Math.max(28, Math.round(canvas.width / 18));

      ctx.font = `700 ${fontSize}px Arial`;
      ctx.fillStyle = "#000000";
      ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
      ctx.lineWidth = Math.max(2, Math.round(fontSize / 12));

      const metrics = ctx.measureText(watermarkText);
      const textWidth = metrics.width;
      const textHeight =
        (metrics.actualBoundingBoxAscent || fontSize * 0.8) +
        (metrics.actualBoundingBoxDescent || fontSize * 0.2);

      const textPosition = getPosition(
        canvas.width,
        canvas.height,
        textWidth,
        textHeight,
      );

      const textX = textPosition.x;
      let textY = textPosition.y;

      // Keep the visible glyphs inside the canvas while the watermark
      // bounding box remains flush with the selected edge.
      if (position === "top-left" || position === "top-right") {
        textY = metrics.actualBoundingBoxAscent || fontSize * 0.8;
      } else if (position === "bottom-left" || position === "bottom-right") {
        textY =
          canvas.height - (metrics.actualBoundingBoxDescent || fontSize * 0.2);
      } else {
        textY =
          (canvas.height +
            (metrics.actualBoundingBoxAscent || fontSize * 0.8) -
            (metrics.actualBoundingBoxDescent || fontSize * 0.2)) /
          2;
      }

      ctx.strokeText(watermarkText, textX, textY);
      ctx.fillText(watermarkText, textX, textY);
    }

    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            reject(new Error("Could not export watermarked image."));
            return;
          }

          resolve(blob);
        },
        file.type || "image/png",
        0.92,
      );
    });
  }

  async function watermarkOnePdf(file: File) {
    const pdfBytes = await watermarkPdf(
      file,
      logoFile,
      useLogoForPdf,
      pdfWatermarkText,
      pdfPosition,
      pdfOpacity,
    );

    // pdf-lib returns Uint8Array<ArrayBufferLike>. Copy it into a real
    // ArrayBuffer so TypeScript accepts it as a BlobPart.
    const pdfBuffer = new ArrayBuffer(pdfBytes.byteLength);
    new Uint8Array(pdfBuffer).set(pdfBytes);

    return new Blob([pdfBuffer], { type: "application/pdf" });
  }

  function updatePreview(nextUrl: string, nextBlob: Blob | null) {
    const prev = previewUrlRef.current;
    previewUrlRef.current = nextUrl;
    setPreviewUrl(nextUrl);
    setPreviewBlob(nextBlob);
    if (prev && prev !== nextUrl) {
      URL.revokeObjectURL(prev);
    }
  }

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = "";
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function runPreview() {
      if (!firstFile) {
        if (!cancelled) updatePreview("", null);
        return;
      }

      try {
        if (isPdfFile(firstFile)) {
          if (useLogoForPdf && !logoFile) {
            if (!cancelled) updatePreview("", null);
            return;
          }

          if (!useLogoForPdf && !pdfWatermarkText.trim()) {
            if (!cancelled) updatePreview("", null);
            return;
          }

          const blob = await watermarkOnePdf(firstFile);
          if (cancelled) return;
          updatePreview(URL.createObjectURL(blob), blob);
          return;
        }

        if (useLogo && !logoFile) {
          if (!cancelled) updatePreview(URL.createObjectURL(firstFile), firstFile);
          return;
        }

        if (!useLogo && !watermarkText.trim()) {
          if (!cancelled) updatePreview(URL.createObjectURL(firstFile), firstFile);
          return;
        }

        const blob = await watermarkOneImage(firstFile);
        if (cancelled) return;
        updatePreview(URL.createObjectURL(blob), blob);
      } catch {
        if (cancelled) return;
        if (isPdfFile(firstFile)) {
          updatePreview("", null);
        } else {
          updatePreview(URL.createObjectURL(firstFile), firstFile);
        }
      }
    }

    void runPreview();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstFile, logoFile, watermarkText, position, opacity, useLogo, pdfWatermarkText, pdfPosition, pdfOpacity, useLogoForPdf]);

  async function watermarkImages() {
    if (!files.length) {
      setError("Upload one or more images or PDF files first.");
      return;
    }

    try {
      setError("");
      setIsProcessing(true);

      const outputs: { blob: Blob; name: string }[] = [];

      for (const file of files) {
        if (isPdfFile(file)) {
          if (useLogoForPdf && !logoFile) {
            throw new Error("Upload a logo image first for PDF watermarking.");
          }

          if (!useLogoForPdf && !pdfWatermarkText.trim()) {
            throw new Error("Enter PDF watermark text first.");
          }

          const blob = await watermarkOnePdf(file);
          outputs.push({ blob, name: `${baseName(file)}-watermarked.pdf` });
        } else {
          if (useLogo && !logoFile) {
            throw new Error("Upload a logo image first.");
          }

          if (!useLogo && !watermarkText.trim()) {
            throw new Error("Enter watermark text first.");
          }

          const blob = await watermarkOneImage(file);
          outputs.push({ blob, name: `${baseName(file)}-watermarked.png` });
        }
      }

      if (outputs.length > 1) {
        const { default: JSZip } = await import("jszip");
        const zip = new JSZip();

        for (const output of outputs) {
          zip.file(output.name, output.blob);
        }

        const zipBlob = await zip.generateAsync({
          type: "blob",
          compression: "DEFLATE",
        });

        downloadBlob(zipBlob, "watermarked-files.zip");
      } else if (outputs.length === 1) {
        downloadBlob(outputs[0].blob, outputs[0].name);
      }
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Could not watermark the selected files.",
      );
    } finally {
      setIsProcessing(false);
    }
  }

  function clearAll() {
    setFiles([]);
    setLogoFile(null);
    setWatermarkText("Toolverse");
    setPosition("bottom-right");
    setOpacity(0.45);
    setUseLogo(false);
    setUseLogoForPdf(false);
    setPdfWatermarkText("Toolverse");
    setPdfPosition("bottom-right");
    setPdfOpacity(0.45);
    updatePreview("", null);
    setError("");
    setIsProcessing(false);
  }

  return (
    <Container className="py-12 sm:py-16">
      <div className="mb-8">
        <BackButton fallbackHref="/tools/image-tools" />
      </div>

      <div className="mx-auto max-w-3xl text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
          Image Watermark
        </h1>

        <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">
          Add text or logo watermarks to one or more images with position and
          opacity controls.
        </p>
      </div>

      <div className="mt-10 grid gap-6 lg:grid-cols-2">
        <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-6 light:border-slate-900/10 light:bg-white">
          <h2 className="mb-4 text-lg font-semibold text-white light:text-slate-900">
            Upload image, logo, or batch
          </h2>

          <label className="flex min-h-[230px] cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-white/[0.015] p-6 text-center transition hover:border-sky-400/60 hover:bg-white/[0.04] light:border-slate-900/15 light:bg-white light:hover:bg-slate-50">
            <Upload className="mb-3 h-9 w-9 text-sky-300" />

            <span className="font-semibold text-white light:text-slate-900">
              Click to choose images
            </span>

            <span className="mt-2 text-sm leading-6 text-slate-500 light:text-slate-500">
              Allowed: PNG, JPG, WebP, or PDF. Batch watermark supported.
            </span>

            <input
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp,application/pdf,.png,.jpg,.jpeg,.webp,.pdf"
              onChange={handleImages}
              className="hidden"
            />
          </label>

          {firstFile ? (
            <div className="mt-4 rounded-2xl border border-white/10 bg-slate-950 p-4 text-sm text-slate-400 light:border-slate-900/10 light:bg-white light:text-slate-600">
              <p>
                <span className="font-semibold text-slate-300 light:text-slate-700">
                  Selected:
                </span>{" "}
                {files.length > 1
                  ? `${files.length} files (${firstFile.name}…)`
                  : firstFile.name}
              </p>

              <p className="mt-1">
                <span className="font-semibold text-slate-300 light:text-slate-700">
                  Type:
                </span>{" "}
                {firstFile.type || "Unknown"}
              </p>

              <p className="mt-1">
                <span className="font-semibold text-slate-300 light:text-slate-700">
                  Size:
                </span>{" "}
                {(firstFile.size / 1024).toFixed(1)} KB
              </p>
            </div>
          ) : (
            <p className="mt-4 text-sm text-slate-500 light:text-slate-500">
              0 images selected
            </p>
          )}

          <div className="mt-6 rounded-2xl border border-cyan-400/10 bg-[#071522] p-4">
            <h3 className="text-sm font-semibold text-cyan-100">
             Watermark Settings
            </h3>
            <p className="mt-1 text-xs leading-5 text-slate-500 light:text-slate-500">
              These settings are used automatically when you upload a PDF.
            </p>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <label className="flex items-center gap-2 text-sm font-semibold text-slate-300 light:text-slate-700">
                <input
                  type="checkbox"
                  checked={useLogo}
                  onChange={(event) => {
                    setUseLogo(event.target.checked);
                    setUseLogoForPdf(event.target.checked);
                  }}
                  className="h-4 w-4 accent-cyan-400"
                />
                Use logo
              </label>

             <label className="flex cursor-pointer items-center justify-center gap-1 rounded-xl border border-cyan-400/20 bg-slate-950 px-4 py-3 text-sm font-semibold text-cyan-100 transition hover:bg-white/10 light:bg-white light:text-cyan-700 light:hover:bg-slate-900/10">
                <Upload className="h-3 w-3" />
                Upload logo
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                  onChange={handleLogo}
                  className="hidden"
                />
              </label>

              <div>
                <label className="mb-2 block text-xs font-semibold text-slate-400 light:text-slate-600">
                 Watermark text
                </label>
                <input
                  value={watermarkText}
                  onChange={(event) => {
                    setWatermarkText(event.target.value);
                    setPdfWatermarkText(event.target.value);
                  }}
                  disabled={useLogo}
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white outline-none transition focus:border-cyan-400 disabled:cursor-not-allowed disabled:opacity-50 light:border-slate-900/10 light:bg-white light:text-slate-900"
                  placeholder="CONFIDENTIAL"
                />
              </div>

              <div>
                <label className="mb-2 block text-xs font-semibold text-slate-400 light:text-slate-600">
                  Position
                </label>
                <select
                  value={position}
                  onChange={(event) => {
                    const next = event.target.value as WatermarkPosition;
                    setPosition(next);
                    setPdfPosition(next);
                  }}
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white outline-none transition focus:border-cyan-400 light:border-slate-900/10 light:bg-white light:text-slate-900"
                >
                  <option value="bottom-right">Bottom right</option>
                  <option value="bottom-left">Bottom left</option>
                  <option value="top-right">Top right</option>
                  <option value="top-left">Top left</option>
                  <option value="center">Center</option>
                </select>
              </div>
            </div>

            {logoFile ? (
              <p className="mt-3 text-sm text-slate-500 light:text-slate-500">
                Logo selected: {logoFile.name}
              </p>
            ) : null}

            <label className="mt-4 block text-xs font-semibold text-slate-400 light:text-slate-600">
              Opacity: {Math.round(opacity * 100)}%
              <input
                type="range"
                min="0.1"
                max="1"
                step="0.05"
                value={opacity}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  setOpacity(next);
                  setPdfOpacity(next);
                }}
                className="mt-2 w-full accent-cyan-400"
              />
            </label>
          </div>

          {error ? (
            <p className="mt-4 rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-200">
              {error}
            </p>
          ) : null}

          <div className="mt-5 flex flex-wrap gap-3">
            <button
              onClick={watermarkImages}
              disabled={isProcessing}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 text-white font-semibold shadow-sm hover:bg-emerald-500 px-4 py-2.5 text-sm transition disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400 light:disabled:bg-slate-200"
            >
              <Download className="h-4 w-4" />
              {isProcessing
                ? "Processing..."
                : files.length > 1
                  ? "Download ZIP"
                  : "Download"}
            </button>

            <button
              onClick={clearAll}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-red-600 text-white font-semibold shadow-sm hover:bg-red-500 px-4 py-2.5 text-sm transition"
            >
              <Eraser className="h-4 w-4" />
              Clear
            </button>
          </div>
        </div>

        <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-6 light:border-slate-900/10 light:bg-white">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-white light:text-slate-900">Watermark output</h2>

            <span className="rounded-full bg-slate-800 px-3 py-1 text-xs text-slate-400 light:bg-slate-200 light:text-slate-600">
              {previewUrl ? "Preview ready" : "Waiting"}
            </span>
          </div>

          <div className="flex min-h-[420px] items-center justify-center overflow-hidden rounded-2xl border border-dashed border-white/15 bg-white/[0.015] p-6 text-center light:border-slate-900/15 light:bg-white">
            {previewUrl ? (
              firstFile && isPdfFile(firstFile) ? (
                <UniversalPreview
                  url={previewUrl}
                  name={firstFile.name || "Watermarked PDF"}
                  type="application/pdf"
                  height={400}
                  showControls
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={previewUrl}
                  alt="Watermarked image preview"
                  className="max-h-[380px] max-w-full rounded-xl object-contain"
                />
              )
            ) : (
              <p className="text-sm leading-6 text-slate-500 light:text-slate-500">
                Your watermarked image or PDF preview appears here after upload.
              </p>
            )}
          </div>

          {previewBlob && firstFile ? (
            <div className="mt-4 rounded-2xl border border-white/10 bg-slate-950 p-4 text-sm text-slate-400 light:border-slate-900/10 light:bg-white light:text-slate-600">
              <p>
                <span className="font-semibold text-slate-300 light:text-slate-700">
                  Output:
                </span>{" "}
                {baseName(firstFile)}-watermarked.
                {isPdfFile(firstFile) ? "pdf" : "png"}
              </p>

              <p className="mt-1">
                <span className="font-semibold text-slate-300 light:text-slate-700">
                  Format:
                </span>{" "}
                {isPdfFile(firstFile) ? "PDF" : "PNG"}
              </p>

              <p className="mt-1">
                <span className="font-semibold text-slate-300 light:text-slate-700">
                  Size:
                </span>{" "}
                {(previewBlob.size / 1024).toFixed(1)} KB
              </p>
            </div>
          ) : null}
        </div>
      </div>
      <HowToUse
        title="How to use How to use Image Watermark"
        subtitle=""
        steps={howToUseSteps}
      />

    </Container>
  );
}