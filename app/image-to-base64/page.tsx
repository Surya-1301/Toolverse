"use client";

import { BackButton } from "@/components/BackButton";

import { useEffect, useState } from "react";
import {
  Check,
  Copy,
  Download,
  Eraser,
  FileImage,
  FileUp,
  RefreshCw,
  Upload,
} from "lucide-react";
import { Container } from "@/components/Container";
import { HowToUse } from "@/components/HowToUse";
import { saveBlobNative } from "@/lib/capacitor";
import { copyTextNative } from "@/lib/capacitor";

const MAX_BASE64_LENGTH = 4 * 1024 * 1024;
const TEXTAREA_PREVIEW_LENGTH = 2000;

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
  const [decoding, setDecoding] = useState(false);
  const [previewUrl, setPreviewUrl] = useState("");
  const [pastedReady, setPastedReady] = useState(false);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  function setPastedInput(value: string) {
    if (value.length > MAX_BASE64_LENGTH) {
      setError("Base64 text is too large. Use an image smaller than 8 MB.");
      return;
    }
    setError("");
    setPastedReady(false);
    setInput(value);
  }

  function isValidBase64(value: string) {
    if (!value || value.length % 4 === 1) return false;
    return /^[A-Za-z0-9+/]*={0,2}$/.test(value);
  }

  async function base64ToImage() {
    if (decoding) return;
    setError("");

    const source = input.trim();
    if (!source) {
      setOutput("");
      setImagePreview("");
      setPreviewUrl("");
      setError("Please enter a Base64 string first.");
      return;
    }

    if (source.length > MAX_BASE64_LENGTH) {
      setError("Base64 text is too large. Use an image smaller than 8 MB.");
      return;
    }

    if (source.startsWith("data:image/")) {
      const commaIndex = source.indexOf(",");
      const base64Data = commaIndex >= 0 ? source.slice(commaIndex + 1).replace(/\s/g, "") : "";
      if (!base64Data || !isValidBase64(base64Data)) {
        setError("Invalid Base64 image data.");
        return;
      }
      const mimeMatch = source.match(/^data:([^;]+);base64,/);
      const normalized = base64Data;
      const mimeType = mimeMatch?.[1] || "image/png";
      setDecoding(true);
      try {
        await new Promise<void>((resolve) => setTimeout(resolve, 20));
        const bytes = atob(normalized);
        const byteArray = new Uint8Array(bytes.length);
        for (let offset = 0; offset < bytes.length; offset += 32768) {
          const end = Math.min(offset + 32768, bytes.length);
          for (let i = offset; i < end; i++) byteArray[i] = bytes.charCodeAt(i);
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        const url = URL.createObjectURL(new Blob([byteArray], { type: mimeType }));
        setPreviewUrl(url);
        setImagePreview("");
        setOutput(source);
      } catch {
        setError("Invalid Base64 image data.");
      } finally {
        setDecoding(false);
      }
      return;
    }

    const normalized = source.replace(/\s/g, "");
    if (!isValidBase64(normalized)) {
      setError("Invalid Base64 text.");
      return;
    }

    setDecoding(true);
    try {
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
      const bytes = atob(normalized);
      const byteArray = new Uint8Array(bytes.length);

      for (let offset = 0; offset < bytes.length; offset += 32768) {
        const end = Math.min(offset + 32768, bytes.length);
        for (let i = offset; i < end; i++) {
          byteArray[i] = bytes.charCodeAt(i);
        }
        if (offset % 262144 === 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      }

      if (previewUrl) URL.revokeObjectURL(previewUrl);
      const url = URL.createObjectURL(new Blob([byteArray], { type: "image/png" }));
      setPreviewUrl(url);
      setImagePreview("");
      setOutput(normalized);
    } catch {
      setError("Invalid Base64 text.");
    } finally {
      setDecoding(false);
    }
  }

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
    setPastedReady(false);

    const reader = new FileReader();

    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      const url = URL.createObjectURL(file);
      setPreviewUrl(url);
      setImagePreview("");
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

  async function downloadImage() {
    try {
      setError("");

      const source = output || input;

      if (!source.trim()) {
        setError("Generate or enter Base64 first.");
        return;
      }

      if (source.length > MAX_BASE64_LENGTH) {
        setError("Base64 text is too large. Use an image smaller than 8 MB.");
        return;
      }

      const mimeMatch = source.match(/^data:([^;]+);base64,/);
      const mimeType = mimeMatch?.[1] || "image/png";
      const base64Data = source.includes(",")
        ? source.split(",")[1].replace(/\s/g, "")
        : source.replace(/\s/g, "");

      if (!isValidBase64(base64Data)) throw new Error("Invalid Base64");

      await new Promise<void>((resolve) => setTimeout(resolve, 20));
      const bytes = atob(base64Data);
      const byteArray = new Uint8Array(bytes.length);
      for (let offset = 0; offset < bytes.length; offset += 32768) {
        const end = Math.min(offset + 32768, bytes.length);
        for (let i = offset; i < end; i++) byteArray[i] = bytes.charCodeAt(i);
        if (offset % 262144 === 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      }
      const blob = new Blob([byteArray], { type: mimeType });

      const extension = mimeType.split("/")[1]?.split("+")[0] || "png";
      void saveBlobNative(blob, `${fileName || "image"}.${extension}`);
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
    setPastedReady(false);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl("");
    setError("");
    setCopied(false);
    setPastedReady(false);
  }

  return (
    <Container className="py-12 sm:py-16">
      <div className="mb-8">
        <BackButton fallbackHref="/tools/conversion-tools" />
      </div>

      <div className="mx-auto max-w-3xl text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
          Image to Base64 Converter
        </h1>

        <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">
          Convert images to Base64 and decode Base64 strings back into images.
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

          {imagePreview || previewUrl ? (
            <div className="mt-4">
              <div className="overflow-hidden rounded-2xl border border-white/10 light:border-slate-900/10">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={previewUrl || imagePreview}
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
              value={pastedReady ? "" : input}
              onChange={(event) => setPastedInput(event.target.value)}
              onPaste={(event) => {
                const pasted = event.clipboardData.getData("text");
                if (pasted.length > MAX_BASE64_LENGTH) {
                  event.preventDefault();
                  setError("Base64 text is too large. Use an image smaller than 8 MB.");
                  return;
                }
                event.preventDefault();
                setPastedInput(pasted);
                setPastedReady(true);
              }}
              placeholder={pastedReady ? "Base64 pasted — click Decode Base64" : "Paste Base64 image data here..."}
              rows={4}
              className="w-full rounded-2xl border border-white/10 bg-slate-950 p-4 font-mono text-xs leading-6 text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-sky-500 light:border-slate-900/10 light:bg-white light:text-slate-900 light:placeholder:text-slate-400"
            />
          </div>
        </div>

        <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4 sm:p-6 light:border-slate-900/10 light:bg-white">
          <div className="mb-3 flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-slate-300 light:text-slate-700">
              Base64 Output
            </span>
            <button
              type="button"
              onClick={copyOutput}
              className="inline-flex items-center gap-2 rounded-xl bg-sky-600 px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-sky-500"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>

          <textarea
            readOnly
            value={
              output
                ? output.length > TEXTAREA_PREVIEW_LENGTH
                  ? `${output.slice(0, TEXTAREA_PREVIEW_LENGTH)}\n\n[Full Base64 retained — ${output.length.toLocaleString()} characters]`
                  : output
                : ""
            }
            placeholder="Base64 output will appear here..."
            rows={12}
            className="w-full rounded-2xl border border-white/10 bg-slate-950 p-4 font-mono text-xs leading-6 text-slate-100 outline-none light:border-slate-900/10 light:bg-white light:text-slate-900"
          />
        </div>
      </div>

      {error ? (
        <p className="mt-4 rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-200">
          {error}
        </p>
      ) : null}

      <div className="mt-5 flex flex-wrap gap-3 sm:flex-nowrap">
        <button
          onClick={base64ToImage}
          disabled={decoding}
          className="inline-flex min-w-0 flex-1 items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 py-2.5 text-sm font-semibold text-white shadow-sm shadow-sky-500/20 transition hover:bg-sky-400 disabled:cursor-wait disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${decoding ? "animate-spin" : ""}`} />
          {decoding ? "Decoding…" : "Decode Base64"}
        </button>

        <button
          onClick={downloadImage}
          className="inline-flex min-w-0 flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 text-white font-semibold shadow-sm hover:bg-emerald-500 px-4 py-2.5 text-sm transition"
        >
          <Download className="h-4 w-4" />
          <span className="sm:hidden">Image</span>
          <span className="hidden sm:inline">Download Image</span>
        </button>

        <button
          onClick={clearAll}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-red-500 sm:w-auto sm:flex-1"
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
