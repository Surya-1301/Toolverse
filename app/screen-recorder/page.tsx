"use client";

import { BackButton } from "@/components/BackButton";
import { Container } from "@/components/Container";
import { HowToUse } from "@/components/HowToUse";
import { saveBlobNative } from "@/lib/capacitor";
import { remuxWebmToMkv } from "@/lib/webmToMkv";
import {
  CirclePlay,
  Download,
  Mic,
  MonitorUp,
  RefreshCw,
  Square,
  Video,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

const howToUseSteps = [
  {
    title: "Allow screen access",
    description: "Click Start Recording and allow your browser to share a screen.",
    icon: <MonitorUp className="h-5 w-5" />,
  },
  {
    title: "Choose what to capture",
    description: "Select a browser tab, application window, or your entire screen.",
    icon: <Video className="h-5 w-5" />,
  },
  {
    title: "Set microphone option",
    description: "Enable Include microphone before recording if you want to add narration.",
    icon: <Mic className="h-5 w-5" />,
  },
  {
    title: "Start recording",
    description: "The live preview and elapsed recording time appear while capturing.",
    icon: <CirclePlay className="h-5 w-5" />,
  },
  {
    title: "Stop when finished",
    description: "Click Stop Recording or end screen sharing to finish the capture.",
    icon: <Square className="h-5 w-5" />,
  },
  {
    title: "Preview and download",
    description: "Preview your recording and download it as an MKV file.",
    icon: <Download className="h-5 w-5" />,
  },
];

export default function ScreenRecorderPage() {
  const liveVideoRef = useRef<HTMLVideoElement>(null);
  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const tracksRef = useRef<MediaStreamTrack[]>([]);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [recording, setRecording] = useState(false);
  const [micEnabled, setMicEnabled] = useState(true);
  const [elapsed, setElapsed] = useState(0);
  const [recordingBlob, setRecordingBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [error, setError] = useState("");
  const [preparingDownload, setPreparingDownload] = useState(false);

  useEffect(() => {
    return () => {
      tracksRef.current.forEach((track) => track.stop());
      if (timerRef.current) clearInterval(timerRef.current);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  function stopTracks() {
    tracksRef.current.forEach((track) => track.stop());
    tracksRef.current = [];
  }

  function stopRecording() {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }

  async function startRecording() {
    setError("");
    setRecordingBlob(null);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl("");

    if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === "undefined") {
      setError("Screen recording is not supported by this browser or app mode.");
      return;
    }

    const mimeType = typeof MediaRecorder.isTypeSupported === "function" && [
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm",
    ].find((type) => MediaRecorder.isTypeSupported(type));
    if (!mimeType) {
      setError("This browser cannot record WebM, which is required to create an MKV download.");
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30, max: 60 } },
        audio: true,
      });

      let combinedStream = displayStream;
      if (micEnabled) {
        try {
          const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
          const tracks = [
            ...displayStream.getTracks(),
            ...micStream.getAudioTracks(),
          ];
          combinedStream = new MediaStream(tracks);
        } catch {
          setError("Microphone unavailable; recording screen audio/video only.");
        }
      }

      tracksRef.current = combinedStream.getTracks();
      if (liveVideoRef.current) {
        liveVideoRef.current.srcObject = combinedStream;
      }

      const recorder = new MediaRecorder(combinedStream, { mimeType });
      recorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        if (timerRef.current) clearInterval(timerRef.current);
        timerRef.current = null;
        setRecording(false);
        const blob = new Blob(chunksRef.current, {
          type: mimeType || "video/webm",
        });
        if (blob.size > 0) {
          setRecordingBlob(blob);
          setPreviewUrl(URL.createObjectURL(blob));
        }
        stopTracks();
      };

      displayStream.getVideoTracks()[0]?.addEventListener("ended", stopRecording);
      setElapsed(0);
      timerRef.current = setInterval(() => setElapsed((value) => value + 1), 1000);
      recorder.start(1000);
      setRecording(true);
    } catch (caught) {
      stopTracks();
      if (caught instanceof DOMException && caught.name === "NotAllowedError") {
        setError("Screen sharing was cancelled.");
      } else {
        setError("Could not start screen recording. Try using Chrome or Edge.");
      }
    }
  }

  function resetRecording() {
    if (recording) stopRecording();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl("");
    setRecordingBlob(null);
    setElapsed(0);
  }

  async function downloadRecording() {
    if (!recordingBlob) return;
    setPreparingDownload(true);
    setError("");
    try {
      const mkvBlob = await remuxWebmToMkv(recordingBlob);
      await saveBlobNative(mkvBlob, `toolverse-screen-${Date.now()}.mkv`);
    } catch (caught) {
      console.error("Could not prepare MKV screen recording:", caught);
      setError("Could not prepare the MKV file. Please try recording again.");
    } finally {
      setPreparingDownload(false);
    }
  }

  const elapsedLabel = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;

  return (
    <Container className="py-12 sm:py-16">
      <div className="mb-8">
        <BackButton fallbackHref="/tools/download-tools" />
      </div>

      <div className="mx-auto max-w-3xl text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
          Screen Recorder
        </h1>
        <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">
          Record your screen, window, or browser tab, add microphone audio.
        </p>
      </div>

      <div className="mx-auto mt-10 max-w-4xl">
        <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4 sm:p-6 light:border-slate-900/10 light:bg-white">
          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <p className="mb-3 text-sm font-semibold text-slate-300 light:text-slate-700">
                Live preview
              </p>
              <div className="flex aspect-video items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-slate-950 light:border-slate-900/10">
                {recording ? (
                  <video
                    ref={liveVideoRef}
                    autoPlay
                    muted
                    playsInline
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <div className="text-center text-slate-500">
                    <Video className="mx-auto h-10 w-10" />
                    <p className="mt-3 text-xs">Preview appears during recording</p>
                  </div>
                )}
              </div>
            </div>

            <div>
              <p className="mb-3 text-sm font-semibold text-slate-300 light:text-slate-700">
                Recording preview
              </p>
              <div className="flex aspect-video items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-slate-950 light:border-slate-900/10">
                {previewUrl ? (
                  <video
                    ref={previewVideoRef}
                    src={previewUrl}
                    controls
                    playsInline
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <div className="text-center text-slate-500">
                    <Video className="mx-auto h-10 w-10" />
                    <p className="mt-3 text-xs">Your recording appears here</p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {error ? (
            <p className="mt-4 rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-200">
              {error}
            </p>
          ) : null}

          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            {!recording ? (
              <>
                <label className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2.5 text-sm font-semibold text-slate-300 light:border-slate-900/10 light:text-slate-700">
                  <input
                    type="checkbox"
                    checked={micEnabled}
                    onChange={(event) => setMicEnabled(event.target.checked)}
                    className="accent-sky-500"
                  />
                  Include microphone
                </label>
                <button
                  type="button"
                  onClick={startRecording}
                  className="inline-flex items-center gap-2 rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-500"
                >
                  <MonitorUp className="h-4 w-4" />
                  Start Recording
                </button>
              </>
            ) : (
              <>
                <span className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-2.5 text-sm font-semibold text-red-300">
                  Recording {elapsedLabel}
                </span>
                <button
                  type="button"
                  onClick={stopRecording}
                  className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-red-500"
                >
                  <Square className="h-4 w-4" />
                  Stop Recording
                </button>
              </>
            )}

            {recordingBlob ? (
              <>
                <button
                  type="button"
                  onClick={downloadRecording}
                  disabled={preparingDownload}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-60"
                >
                  <Download className="h-4 w-4" />
                  {preparingDownload ? "Preparing MKV…" : "Download"}
                </button>
                <button
                  type="button"
                  onClick={resetRecording}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-slate-800 px-5 py-2.5 text-sm font-semibold text-slate-200 transition hover:bg-slate-700 light:border-slate-900/10 light:bg-slate-100 light:text-slate-700 light:hover:bg-slate-200"
                >
                  <RefreshCw className="h-4 w-4" />
                  Record Again
                </button>
              </>
            ) : null}
          </div>
        </div>
      </div>

      <HowToUse
        title="How to use Screen Recorder"
        subtitle=""
        steps={howToUseSteps}
        mobileStepCount={6}
      />
    </Container>
  );
}
