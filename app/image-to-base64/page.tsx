"use client";

import { BackButton } from "@/components/BackButton";

import { useState } from "react";
import {
  Check,
  Copy,
  Download,
  Eraser,
  FileImage,
  FileText,
  FileUp,
  Loader2,
  RefreshCw,
  ScanText,
  Upload,
} from "lucide-react";
import { Container } from "@/components/Container";
import { HowToUse } from "@/components/HowToUse";
import { copyTextNative } from "@/lib/capacitor";

const OCR_LANGUAGES = [
  { code: "eng", label: "English" },
  { code: "hin", label: "Hindi" },
  { code: "spa", label: "Spanish" },
  { code: "fra", label: "French" },
  { code: "deu", label: "German" },
  { code: "ara", label: "Arabic" },
  { code: "jpn", label: "Japanese" },
  { code: "chi_sim", label: "Chinese (Simplified)" },
];

const howToUseSteps = [
  {
    title: "Upload image",
    description: "Choose an image file to convert into a Base64 data URL.",
    icon: <FileUp className="h-5 w-5" />,
  },
  {
    title: "Convert instantly",
    description: "The image is converted to Base64 in your browser instantly.",
    icon: <RefreshCw className="h-5 w-5" />,
  },
  {
    title: "Preview image",
    description: "See a preview of the uploaded image before converting.",
    icon: <FileImage className="h-5 w-5" />,
  },
  {
    title: "Decode Base64",
    description: "Paste a Base64 string to preview and convert it back to an image file.",
    icon: <Upload className="h-5 w-5" />,
  },
  {
    title: "Copy output",
    description: "Copy the Base64 string to your clipboard instantly.",
    icon: <Copy className="h-5 w-5" />,
  },
  {
    title: "Download image",
    description: "Convert Base64 back into a downloadable image file.",
    icon: <Download className="h-5 w-5" />,
  },
];

export default function ImageToBase64Page() {
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [imagePreview, setImagePreview] = useState("");
  const [fileName, setFileName] = useState("image");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<"base64" | "ocr">("base64");
  const [ocrText, setOcrText] = useState("");
  const [ocrLang, setOcrLang] = useState("eng");
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrCopied, setOcrCopied] = useState(false);

  function fileToBase64(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];

    if (!file) return;

    if (!file.type.startsWith("image/")) {
      setError("Please select an image file (PNG, JPG, GIF, WebP, SVG).");
      setOutput("");
      setImagePreview("");
      event.target.value = "";
      return;
    }

    setError("");
    setCopied(false);
    setFileName(file.name.split(".")[0] || "image");

    const reader = new FileReader();

    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      setImagePreview(dataUrl);
      setOutput(dataUrl);
    };

    reader.onerror = () => {
      setOutput("");
      setImagePreview("");
      setError("Could not read this image file.");
    };

    reader.readAsDataURL(file);

    event.target.value = "";
  }

  function base64ToImage() {
    try {
      setError("");

      if (!input.trim()) {
        setOutput("");
        setImagePreview("");
        setError("Please enter a Base64 string first.");
        return;
      }

      const source = input.trim();

      // If it's already a data URL, just use it directly
      if (source.startsWith("data:image/")) {
        setOutput(source);
        setImagePreview(source);
        return;
      }

      // Otherwise wrap as a generic data URL
      const wrapped = `data:image/png;base64,${source}`;
      setOutput(source);
      setImagePreview(wrapped);
    } catch {
      setError("Invalid Base64 string.");
    }
  }

  function downloadImage() {
    try {
      setError("");

      const source = output || input;

      if (!source.trim()) {
        setError("Generate or enter Base64 first.");
        return;
      }

      const mimeMatch = source.match(/^data:([^;]+);base64,/);
      const mimeType = mimeMatch?.[1] || "image/png";
      const base64Data = source.includes(",") ? source.split(",")[1] : source;

      const byteCharacters = atob(base64Data.trim());
      const byteNumbers = Array.from(byteCharacters).map((char) =>
        char.charCodeAt(0),
      );
      const byteArray = new Uint8Array(byteNumbers);
      const blob = new Blob([byteArray], { type: mimeType });

      const extension = mimeType.split("/")[1]?.split("+")[0] || "png";
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");

      link.href = url;
      link.download = `${fileName || "image"}.${extension}`;

      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      URL.revokeObjectURL(url);
    } catch {
      setError("Could not convert Base64 to an image. Check that the data is valid.");
    }
  }

  async function copyOutput() {
    if (!output) return;

    if (!(await copyTextNative(output))) return;
    setCopied(true);

    setTimeout(() => {
      setCopied(false);
    }, 1500);
  }

  function clearAll() {
    setInput("");
    setOutput("");
    setImagePreview("");
    setError("");
    setCopied(false);
    setOcrText("");
    setOcrLoading(false);
    setOcrProgress(0);
    setOcrCopied(false);
  }

  async function extractTextOcr() {
    const source =
      imagePreview ||
      (output.startsWith("data:image/") ? output : "") ||
      (input.trim().startsWith("data:image/")
        ? input.trim()
        : input.trim()
        ? `data:image/png;base64,${input.trim()}`
        : "");

    if (!source) {
      setError("Upload an image or paste Base64 image data first to extract text.");
      return;
    }

    setError("");
    setOcrLoading(true);
    setOcrProgress(0);
    setActiveTab("ocr");

    try {
      const { createWorker } = await import("tesseract.js");
      const worker = await createWorker(ocrLang, 1, {
        logger: (m: { status?: string; progress?: number }) => {
          if (m.status === "recognizing text" && typeof m.progress === "number") {
            setOcrProgress(Math.round(m.progress * 100));
          }
        },
      });
      const {
        data: { text },
      } = await worker.recognize(source);
      await worker.terminate();
      setOcrText(text.trim() || "No readable text detected in this image.");
    } catch {
      setError("Failed to extract text from this image. Try another image or language.");
    } finally {
      setOcrLoading(false);
    }
  }

  async function copyOcrText() {
    if (!ocrText) return;
    if (!(await copyTextNative(ocrText))) return;
    setOcrCopied(true);
    setTimeout(() => setOcrCopied(false), 1500);
  }

  function downloadOcrText() {
    if (!ocrText) return;
    const blob = new Blob([ocrText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${fileName || "extracted-text"}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  return (
    <Container className="py-12 sm:py-16">
      <div className="mb-8">
        <BackButton fallbackHref="/tools/conversion-tools" />
      </div>

      <div className="mx-auto max-w-3xl text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
          Image to Base64/OCR Converter
        </h1>

        <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">
          Convert images to Base64, decode Base64 back into images, and extract
          text from images (OCR).
        </p>
      </div>

      <div className="mt-10 grid gap-6 lg:grid-cols-2">
        <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4 sm:p-6 light:border-slate-900/10 light:bg-white">
          <label className="mb-3 block text-sm font-semibold text-slate-300 light:text-slate-700">
            Upload image
          </label>

          <label
            className="flex min-h-[200px] cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-white/15 bg-white/[0.015] p-6 text-center transition hover:border-sky-400/60 hover:bg-white/[0.04] light:border-slate-900/15 light:bg-white light:hover:bg-slate-50"
          >
            <FileImage className="h-10 w-10 text-slate-500 light:text-slate-500" />

            <span className="text-sm font-medium text-slate-300 light:text-slate-700">
              Click to upload an image
            </span>

            <span className="text-xs text-slate-500 light:text-slate-500">
              PNG, JPG, GIF, WebP, SVG supported
            </span>

            <input
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={fileToBase64}
            />
          </label>

          {imagePreview ? (
            <div className="mt-4">
              <div className="overflow-hidden rounded-2xl border border-white/10 light:border-slate-900/10">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={imagePreview}
                  alt="Uploaded image preview"
                  className="mx-auto max-h-56 object-contain"
                />
              </div>
              <p className="mt-2 truncate text-center text-xs text-slate-500 light:text-slate-500">
                {fileName}
              </p>
            </div>
          ) : null}

          <div className="mt-6">
            <label className="mb-3 block text-sm font-semibold text-slate-300 light:text-slate-700">
              Or paste Base64
            </label>

            <textarea
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="Paste Base64 image data here..."
              rows={4}
              className="w-full rounded-2xl border border-white/10 bg-slate-950 p-4 font-mono text-xs leading-6 text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-sky-500 light:border-slate-900/10 light:bg-white light:text-slate-900 light:placeholder:text-slate-400"
            />
          </div>
        </div>

        <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4 sm:p-6 light:border-slate-900/10 light:bg-white">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-xl border border-white/10 bg-slate-950/60 p-1 light:border-slate-900/10 light:bg-slate-100">
              <button
                type="button"
                onClick={() => setActiveTab("base64")}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  activeTab === "base64"
                    ? "bg-sky-600 text-white shadow-sm"
                    : "text-slate-400 hover:text-white light:text-slate-600 light:hover:text-slate-900"
                }`}
              >
                Base64 Output
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("ocr")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  activeTab === "ocr"
                    ? "bg-sky-600 text-white shadow-sm"
                    : "text-slate-400 hover:text-white light:text-slate-600 light:hover:text-slate-900"
                }`}
              >
                <ScanText className="h-3.5 w-3.5" />
                Text (OCR)
              </button>
            </div>

            {activeTab === "base64" ? (
              <button
                type="button"
                onClick={copyOutput}
                className="inline-flex items-center gap-2 rounded-xl bg-sky-600 text-white font-semibold shadow-sm hover:bg-sky-500 px-3 py-2 text-xs transition"
              >
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copied ? "Copied" : "Copy"}
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <select
                  value={ocrLang}
                  onChange={(e) => setOcrLang(e.target.value)}
                  aria-label="OCR language"
                  className="rounded-xl border border-white/10 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 outline-none light:border-slate-900/10 light:bg-white light:text-slate-800"
                >
                  {OCR_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={copyOcrText}
                  disabled={!ocrText}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 text-white font-semibold shadow-sm hover:bg-sky-500 disabled:opacity-40 px-3 py-1.5 text-xs transition"
                >
                  {ocrCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {ocrCopied ? "Copied" : "Copy"}
                </button>
                <button
                  type="button"
                  onClick={downloadOcrText}
                  disabled={!ocrText}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/10 disabled:opacity-40 light:border-slate-900/15 light:text-slate-700 transition"
                >
                  <FileText className="h-3.5 w-3.5" />
                  .txt
                </button>
              </div>
            )}
          </div>

          {activeTab === "base64" ? (
            <textarea
              readOnly
              value={output}
              placeholder="Base64 output will appear here..."
              rows={12}
              className="w-full rounded-2xl border border-white/10 bg-slate-950 p-4 font-mono text-xs leading-6 text-slate-100 outline-none light:border-slate-900/10 light:bg-white light:text-slate-900"
            />
          ) : (
            <div className="relative">
              <textarea
                value={ocrText}
                onChange={(e) => setOcrText(e.target.value)}
                placeholder="Click 'Extract Text (OCR)' below to read text from your image..."
                rows={12}
                className="w-full rounded-2xl border border-white/10 bg-slate-950 p-4 text-sm leading-6 text-slate-100 outline-none light:border-slate-900/10 light:bg-white light:text-slate-900"
              />
              {ocrLoading ? (
                <div className="mt-2 flex items-center gap-2 text-xs text-sky-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Extracting text… {ocrProgress}%</span>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>

      {error ? (
        <p className="mt-4 rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-200">
          {error}
        </p>
      ) : null}

      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <button
          onClick={extractTextOcr}
          disabled={ocrLoading}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-violet-500 disabled:opacity-50"
        >
          {ocrLoading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <ScanText className="h-4 w-4" />
          )}
          <span>{ocrLoading ? `OCR ${ocrProgress}%` : "Extract Text (OCR)"}</span>
        </button>

        <button
          onClick={base64ToImage}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 py-2.5 text-sm font-semibold text-white shadow-sm shadow-sky-500/20 transition hover:bg-sky-400"
        >
          <RefreshCw className="h-4 w-4" />
          Decode Base64
        </button>

        <button
          onClick={downloadImage}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 text-white font-semibold shadow-sm hover:bg-emerald-500 px-4 py-2.5 text-sm transition"
        >
          <Download className="h-4 w-4" />
          <span className="sm:hidden">Image</span>
          <span className="hidden sm:inline">Download Image</span>
        </button>

        <button
          onClick={clearAll}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 text-white font-semibold shadow-sm hover:bg-red-500 px-4 py-2.5 text-sm transition"
        >
          <Eraser className="h-4 w-4" />
          Clear
        </button>
      </div>

      <HowToUse
        title="How to use Image to Base64 Converter"
        subtitle=""
        steps={howToUseSteps}
      />
    </Container>
  );
}
