"use client";

import { BackButton } from "@/components/BackButton";

import { useCallback, useRef, useState } from "react";
import {
  Check,
  Download,
  FileAudio,
  Loader2,
  Music,
  RefreshCw,
  Settings2,
  Upload,
  Waves,
  X,
} from "lucide-react";
import { Container } from "@/components/Container";
import { HowToUse } from "@/components/HowToUse";
import { AudioPreviewPlayer } from "@/components/AudioPreviewPlayer";
import { Mp3Encoder } from "@breezystack/lamejs";
import { isNative, saveBlobNative } from "@/lib/capacitor";

const howToUseSteps = [
  {
    title: "Upload audio or video",
    description: "Add an audio or video file — MP3, WAV, OGG, WebM, M4A, MP4, MOV, MKV, and more.",
    icon: <Upload className="h-5 w-5" />,
  },
  {
    title: "Pick a format",
    description: "Choose MP3, WAV, or WebM (Opus) as the output.",
    icon: <Settings2 className="h-5 w-5" />,
  },
  {
    title: "Set quality",
    description: "Slide between 64, 128, 192, or 320 kbps (or 8-bit / 16-bit for WAV).",
    icon: <Waves className="h-5 w-5" />,
  },
  {
    title: "Preview & download",
    description: "Convert locally, listen in the built-in player, and download the result.",
    icon: <Download className="h-5 w-5" />,
  },
  {
    title: "Convert another",
    description: "Tap the red × button to clear and load a new audio or video file.",
    icon: <RefreshCw className="h-5 w-5" />,
  },
  {
    title: "Private by design",
    description: "Your audio and video files never leave your device — everything runs locally.",
    icon: <FileAudio className="h-5 w-5" />,
  },
];


/* ==========================================================================
   FORMAT CONFIG
========================================================================== */

type OutputFormat = "mp3" | "wav" | "webm";

const FORMAT_LABELS: Record<OutputFormat, string> = {
  mp3: "MP3",
  wav: "WAV",
  webm: "WebM (Opus)",
};

const FORMAT_EXTENSIONS: Record<OutputFormat, string> = {
  mp3: "mp3",
  wav: "wav",
  webm: "webm",
};

const DEFAULT_BITRATES: Record<OutputFormat, number> = {
  mp3: 192,
  wav: 16, // bits per sample for WAV
  webm: 128,
};

/* ==========================================================================
   UTILITIES
========================================================================== */

async function decodeAudioFile(file: File): Promise<{
  audioBuffer: AudioBuffer;
}> {
  const arrayBuffer = await file.arrayBuffer();

  // Try decoding directly
  const AudioContextCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;

  const ctx = new AudioContextCtor();
  try {
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    return { audioBuffer };
  } finally {
    await ctx.close();
  }
}

function floatTo16BitPCM(float32Array: Float32Array): Int16Array {
  const int16 = new Int16Array(float32Array.length);
  for (let i = 0; i < float32Array.length; i++) {
    const s = Math.max(-1, Math.min(1, float32Array[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return int16;
}

/* Encode an AudioBuffer to WAV (PCM). */
function encodeToWav(buffer: AudioBuffer, bitsPerSample = 16): Blob {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;

  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  // RIFF header
  writeString(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(view, 8, "WAVE");
  // fmt chunk
  writeString(view, 12, "fmt ");
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true); // byte rate
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  // data chunk
  writeString(view, 36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;

  // Interleave channels
  if (numChannels === 2) {
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);
    for (let i = 0; i < numFrames; i++) {
      writeSample(view, offset, left[i], bitsPerSample); offset += bytesPerSample;
      writeSample(view, offset, right[i], bitsPerSample); offset += bytesPerSample;
    }
  } else {
    const data = buffer.getChannelData(0);
    for (let i = 0; i < numFrames; i++) {
      writeSample(view, offset, data[i], bitsPerSample); offset += bytesPerSample;
    }
  }

  return new Blob([arrayBuffer], { type: "audio/wav" });

  function writeSample(v: DataView, o: number, val: number, bits: number) {
    const clamped = Math.max(-1, Math.min(1, val));
    if (bits === 16) {
      v.setInt16(o, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    } else {
      v.setInt8(o, clamped * 0x7f);
    }
  }
}

function writeString(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

/* Encode an AudioBuffer to MP3 using lamejs (yields periodically so UI spinner keeps spinning). */
async function encodeToMp3(buffer: AudioBuffer, kbps: number): Promise<Blob> {
  const channels = buffer.numberOfChannels >= 2 ? 2 : 1;
  const sampleRate = buffer.sampleRate;
  const left = floatTo16BitPCM(buffer.getChannelData(0));
  const right =
    channels === 2 ? floatTo16BitPCM(buffer.getChannelData(1)) : undefined;

  const encoder = new Mp3Encoder(channels, sampleRate, kbps);
  const maxSamples = 1152;
  const chunks: Uint8Array<ArrayBuffer>[] = [];

  const pushChunk = (buf: Uint8Array) => {
    if (buf.length === 0) return;
    chunks.push(buf as Uint8Array<ArrayBuffer>);
  };

  let lastYield = performance.now();
  for (let i = 0; i < left.length; i += maxSamples) {
    const leftChunk = left.subarray(i, i + maxSamples);
    const rightChunk = right ? right.subarray(i, i + maxSamples) : undefined;
    pushChunk(encoder.encodeBuffer(leftChunk, rightChunk));
    if (performance.now() - lastYield >= 16) {
      await new Promise((r) => setTimeout(r, 0));
      lastYield = performance.now();
    }
  }

  pushChunk(encoder.flush());

  return new Blob(chunks, { type: "audio/mpeg" });
}

/* Encode an AudioBuffer to WebM (Opus) via MediaRecorder. */
async function encodeToWebm(
  buffer: AudioBuffer,
  kbps: number,
): Promise<Blob> {
  if (
    typeof MediaRecorder === "undefined" ||
    typeof MediaRecorder.isTypeSupported !== "function" ||
    (!MediaRecorder.isTypeSupported("audio/webm;codecs=opus") &&
      !MediaRecorder.isTypeSupported("audio/webm"))
  ) {
    throw new Error(
      "WebM output is not supported in this app build — convert to MP3 or WAV instead.",
    );
  }
  const AudioContextCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;

  const ctx = new AudioContextCtor();
  const source = ctx.createBufferSource();
  source.buffer = buffer;

  if (!ctx.createMediaStreamDestination) {
    throw new Error("Video/audio recording is not supported in this browser.");
  }

  const dest = ctx.createMediaStreamDestination();
  source.connect(dest);

  const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
    ? "audio/webm;codecs=opus"
    : "audio/webm";

  const recorder = new MediaRecorder(dest.stream, {
    mimeType,
    audioBitsPerSecond: kbps * 1000,
  });

  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });

  // Browsers start AudioContext in a "suspended" state until a user gesture.
  // Explicitly resume so playback (and onended) actually runs.
  if (ctx.state === "suspended") {
    await ctx.resume();
  }

  recorder.start();
  source.start(0);

  // Wait until the source finishes playing, with a fallback so the
  // conversion can never hang indefinitely if onended doesn't fire.
  await Promise.race([
    new Promise<void>((resolve) => {
      source.onended = () => resolve();
    }),
    new Promise<void>((resolve) => setTimeout(resolve, buffer.duration * 1000 + 4000)),
  ]);

  // Slight delay to flush remaining data.
  await new Promise((r) => setTimeout(r, 250));
  recorder.stop();
  await stopped;

  await ctx.close();

  return new Blob(chunks, { type: mimeType });
}

interface AudioFileInfo {
  file: File;
  name: string;
  size: number;
  duration: number;
  sampleRate: number;
  channels: number;
  buffer: AudioBuffer;
}

/* ==========================================================================
   PAGE
========================================================================== */

export default function AudioConverterPage() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [info, setInfo] = useState<AudioFileInfo | null>(null);
  const [outputFormat, setOutputFormat] = useState<OutputFormat>("mp3");
  const [kbps, setKbps] = useState(DEFAULT_BITRATES.mp3);
  const [loading, setLoading] = useState(false);
  const [converting, setConverting] = useState(false);
  const [error, setError] = useState("");
  const [output, setOutput] = useState<{ blob: Blob; url: string; name: string; format: OutputFormat; size: number } | null>(null);

  const handleFile = useCallback(async (file: File | undefined) => {
    if (!file) return;
    setError("");
    setOutput(null);
    setLoading(true);
    try {
      const { audioBuffer } = await decodeAudioFile(file);
      const name = file.name.replace(/\.[^.]+$/, "");
      setInfo({
        file,
        name,
        size: file.size,
        duration: audioBuffer.duration,
        sampleRate: audioBuffer.sampleRate,
        channels: audioBuffer.numberOfChannels,
        buffer: audioBuffer,
      });
      setKbps(DEFAULT_BITRATES[outputFormat]);
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Could not decode this audio file.",
      );
    } finally {
      setLoading(false);
    }
  }, [outputFormat]);

  function onFormatChange(fmt: OutputFormat) {
    setOutputFormat(fmt);
    setKbps(DEFAULT_BITRATES[fmt]);
    setOutput(null);
  }

  async function convert() {
    if (!info) return;
    setConverting(true);
    setError("");
    setOutput(null);
    await new Promise((resolve) => setTimeout(resolve, 30));
    try {
      let blob: Blob;
      if (outputFormat === "wav") {
        blob = encodeToWav(info.buffer, kbps);
      } else if (outputFormat === "mp3") {
        blob = await encodeToMp3(info.buffer, Math.max(32, Math.min(320, kbps)));
      } else {
        blob = await encodeToWebm(info.buffer, Math.max(32, Math.min(320, kbps)));
      }

      const outName = `${info.name}.${FORMAT_EXTENSIONS[outputFormat]}`;
      setOutput((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return { blob, url: URL.createObjectURL(blob), name: outName, format: outputFormat, size: blob.size };
      });
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Conversion failed.",
      );
    } finally {
      setConverting(false);
    }
  }

  async function download() {
    if (!output) return;
    if (isNative()) {
      try {
        await saveBlobNative(output.blob, output.name);
      } catch (caughtError) {
        setError(
          caughtError instanceof Error
            ? caughtError.message
            : "Could not save the audio file.",
        );
      }
      return;
    }
    const a = document.createElement("a");
    const url = URL.createObjectURL(output.blob);
    a.href = url;
    a.download = output.name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function formatBytes(bytes: number) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatDuration(seconds: number) {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, "0")}`;
  }

  function reset() {
    setInfo(null);
    setOutput(null);
    setError("");
    setKbps(DEFAULT_BITRATES.mp3);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  return (
    <Container className="py-12 sm:py-16">
      <div className="mb-8">
        <BackButton fallbackHref="/tools/download-tools" />
      </div>

      <div className="mx-auto max-w-3xl text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
          Audio Converter
        </h1>
        <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">
          Convert audio or extract MP3 from video files — Free, fast, private.
        </p>
      </div>

      <div className="mx-auto mt-10 max-w-3xl rounded-3xl border border-white/10 bg-white/[0.03] p-4 sm:p-6 light:border-slate-900/10 light:bg-white">
        {/* Upload */}
        {!info && (
          <div
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              handleFile(e.dataTransfer.files?.[0]);
            }}
            className="cursor-pointer rounded-2xl border border-dashed border-white/15 bg-white/[0.015] p-10 text-center transition hover:border-sky-400/60 hover:bg-white/[0.04] light:border-slate-900/15 light:bg-white light:hover:bg-slate-50"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*,video/*,.mp3,.wav,.ogg,.webm,.m4a,.aac,.flac,.opus,.mpeg,.oga,.mp4,.mov,.mkv,.m4v"
              className="hidden"
              onChange={(e) => handleFile(e.target.files?.[0])}
            />
            {loading ? (
              <Loader2 className="mx-auto h-10 w-10 animate-spin text-sky-400" />
            ) : (
              <Upload className="mx-auto h-10 w-10 text-slate-500 light:text-slate-500" />
            )}
            <p className="mt-4 text-sm font-semibold text-slate-300 light:text-slate-700">
              {loading ? "Decoding audio..." : "Click to upload or drag & drop"}
            </p>
            <p className="mt-2 text-xs text-slate-500 light:text-slate-500">
              MP3, WAV, OGG, WebM, M4A, AAC, FLAC, MP4, MOV, MKV and more
            </p>
          </div>
        )}

        {error && (
          <div className="mt-5 rounded-2xl border border-red-500/20 bg-red-500/10 p-4">
            <p className="text-sm font-medium leading-6 text-red-200">{error}</p>
          </div>
        )}

        {/* Loaded file info */}
        {info && !error && (
          <div className="mt-2 space-y-5">
            {/* File card */}
            <div className="flex items-center gap-4 rounded-2xl border border-white/10 bg-white/[0.02] p-4 backdrop-blur-md light:border-slate-900/10 light:bg-white">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-300 ring-1 ring-sky-400/20">
                <Music className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-white light:text-slate-900">{info.file.name}</p>
                <p className="mt-1 text-xs text-slate-400 light:text-slate-600">
                  {formatBytes(info.size)} · {formatDuration(info.duration)} · {info.sampleRate} Hz · {info.channels} ch
                </p>
              </div>
              <button
                onClick={reset}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-red-500/30 bg-red-500/10 text-red-400 transition hover:bg-red-500/20 hover:text-red-300 light:border-red-500/30 light:bg-red-50 light:text-red-600"
                title="Remove file"
                aria-label="Remove file"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Output format choice */}
            <div>
              <p className="mb-2 text-sm font-semibold text-slate-300 light:text-slate-700">Convert to</p>
              <div className="grid grid-cols-3 gap-2">
                {(Object.keys(FORMAT_LABELS) as OutputFormat[]).map((fmt) => (
                  <button
                    key={fmt}
                    onClick={() => onFormatChange(fmt)}
                    className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-3 text-sm font-semibold transition ${
                      outputFormat === fmt
                        ? "border-sky-400/50 bg-sky-500/15 text-white"
                        : "border-white/10 text-slate-400 hover:border-sky-400/30 hover:text-white"
                    }`}
                  >
                    <FileAudio className="h-4 w-4" />
                    {FORMAT_LABELS[fmt]}
                  </button>
                ))}
              </div>
            </div>

            {/* Quality / bitrate */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-semibold text-slate-300 light:text-slate-700">
                  {outputFormat === "wav" ? "Bits per sample" : "Bitrate"}
                </p>
                <span className="rounded-full bg-slate-800 px-3 py-1 text-xs font-semibold text-slate-300 light:bg-slate-200 light:text-slate-700">
                  {outputFormat === "wav" ? `${kbps}-bit` : `${kbps} kbps`}
                </span>
              </div>
              {outputFormat === "wav" ? (
                <>
                  <input
                    type="range"
                    min={8}
                    max={16}
                    step={8}
                    value={kbps}
                    onChange={(e) => setKbps(Number(e.target.value))}
                    className="w-full accent-sky-500"
                  />
                  <div className="mt-1 flex justify-between text-[10px] text-slate-500">
                    <span>8-bit (Compact)</span>
                    <span>16-bit (CD Quality)</span>
                  </div>
                </>
              ) : (
                (() => {
                  const steps = [
                    { value: 64, label: "64 (low)" },
                    { value: 128, label: "128 (standard)" },
                    { value: 192, label: "192 (high)" },
                    { value: 320, label: "320 (best)" },
                  ];
                  const idx = Math.max(
                    0,
                    steps.findIndex((s) => s.value === kbps),
                  );
                  return (
                    <>
                      <input
                        type="range"
                        min={0}
                        max={steps.length - 1}
                        step={1}
                        value={idx}
                        onChange={(e) => setKbps(steps[Number(e.target.value)].value)}
                        className="w-full accent-sky-500"
                      />
                      <div className="mt-1 flex justify-between text-[10px] text-slate-500">
                        {steps.map((s) => (
                          <button
                            key={s.value}
                            type="button"
                            onClick={() => setKbps(s.value)}
                            className={`transition hover:text-slate-300 ${
                              kbps === s.value ? "font-semibold text-sky-400" : ""
                            }`}
                          >
                            {s.label}
                          </button>
                        ))}
                      </div>
                    </>
                  );
                })()
              )}
            </div>

            {/* Convert button */}
            <button
              onClick={convert}
              disabled={converting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-sky-500 px-6 py-3 text-sm font-semibold text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {converting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Waves className="h-4 w-4" />
              )}
              {converting ? "Converting..." : `Convert to ${FORMAT_LABELS[outputFormat]}`}
            </button>

            {/* Output */}
            {output && (
              <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-4">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-300">
                    <Check className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-white light:text-slate-900">{output.name}</p>
                    <p className="text-xs text-slate-400 light:text-slate-600">{formatBytes(output.size)}</p>
                  </div>
                  <button
                    onClick={download}
                    className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 text-white font-semibold shadow-sm hover:bg-emerald-500 px-4 py-2 text-xs transition"
                  >
                    <Download className="h-4 w-4" /> Download
                  </button>
                </div>
                <AudioPreviewPlayer src={output.url} />
              </div>
            )}
          </div>
        )}
      </div>
      <HowToUse
        title="How to use Audio Converter"
        subtitle=""
        steps={howToUseSteps}
      />

    </Container>
  );
}
