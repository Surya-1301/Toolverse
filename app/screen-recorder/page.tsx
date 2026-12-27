"use client";

import { BackButton } from "@/components/BackButton";
import { Container } from "@/components/Container";
import { HowToUse } from "@/components/HowToUse";
import {
  ToolverseScreenRecorder,
  isNativeAndroid,
  saveBlobNative,
  type NativeScreenRecording,
} from "@/lib/capacitor";
import { remuxWebmToMkv } from "@/lib/webmToMkv";
import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import {
  CirclePlay,
  Download,
  Mic,
  MonitorUp,
  RefreshCw,
  Square,
  Video,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

const howToUseSteps = [
  {
    title: "Allow screen access",
    description: "Click Start Recording and allow your device to share a screen.",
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
    description: "The elapsed recording time appears while capturing.",
    icon: <CirclePlay className="h-5 w-5" />,
  },
  {
    title: "Stop when finished",
    description: "Tap Stop Recording, or use the Stop button in the notification.",
    icon: <Square className="h-5 w-5" />,
  },
  {
    title: "Preview and download",
    description: "Preview your recording and save it to your Downloads folder.",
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
  const previewUrlRef = useRef<string>("");

  const [useNativeAndroid] = useState(() => isNativeAndroid());
  const [recording, setRecording] = useState(false);
  const [micEnabled, setMicEnabled] = useState(true);
  const [elapsed, setElapsed] = useState(0);
  const [recordingBlob, setRecordingBlob] = useState<Blob | null>(null);
  const [nativeRecording, setNativeRecording] = useState<NativeScreenRecording | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [error, setError] = useState("");
  const [savedNotice, setSavedNotice] = useState("");
  const [preparingDownload, setPreparingDownload] = useState(false);

  const stopTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const startTimerFrom = useCallback(
    (startedAtMs: number) => {
      stopTimer();
      const update = () => {
        const secs = Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000));
        setElapsed(secs);
      };
      update();
      timerRef.current = setInterval(update, 500);
    },
    [stopTimer],
  );

  const applyNativeRecording = useCallback(
    (info: NativeScreenRecording) => {
      stopTimer();
      setRecording(false);
      setNativeRecording(info);
      setElapsed(Math.max(0, Math.floor((info.durationMs || 0) / 1000)));
      const src = Capacitor.convertFileSrc(info.path);
      setPreviewUrl(src);
    },
    [stopTimer],
  );

  useEffect(() => {
    previewUrlRef.current = previewUrl;
  }, [previewUrl]);

  useEffect(() => {
    return () => {
      tracksRef.current.forEach((track) => track.stop());
      stopTimer();
      if (previewUrlRef.current.startsWith("blob:")) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, [stopTimer]);

  // Sync state with native Android ScreenRecorderService & subscribe to events
  useEffect(() => {
    if (!useNativeAndroid) return;

    let active = true;
    const handles: PluginListenerHandle[] = [];

    const syncStatus = async () => {
      try {
        const status = await ToolverseScreenRecorder.getStatus();
        if (!active) return;
        if (status.recording) {
          setRecording(true);
          startTimerFrom(status.startedAtMs || Date.now() - (status.elapsedMs || 0));
        } else {
          stopTimer();
          setRecording(false);
          if (status.lastRecording?.path) {
            applyNativeRecording(status.lastRecording);
          }
        }
      } catch {
        // Older APK without plugin
      }
    };

    const setup = async () => {
      try {
        const startedHandle = await ToolverseScreenRecorder.addListener(
          "recordingStarted",
          (data) => {
            if (!active) return;
            setError("");
            setSavedNotice("");
            setNativeRecording(null);
            setPreviewUrl("");
            setRecording(true);
            startTimerFrom(data.startedAtMs || Date.now());
          },
        );
        const stoppedHandle = await ToolverseScreenRecorder.addListener(
          "recordingStopped",
          (info) => {
            if (!active) return;
            applyNativeRecording(info);
          },
        );
        const errorHandle = await ToolverseScreenRecorder.addListener(
          "recordingError",
          (data) => {
            if (!active) return;
            stopTimer();
            setRecording(false);
            setError(data.message || "Could not record screen.");
          },
        );
        if (!active) {
          startedHandle.remove();
          stoppedHandle.remove();
          errorHandle.remove();
          return;
        }
        handles.push(startedHandle, stoppedHandle, errorHandle);
      } catch {
        // ignore if plugin unavailable
      }
      await syncStatus();
    };

    void setup();

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void syncStatus();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisibility);
      handles.forEach((h) => {
        void h.remove();
      });
    };
  }, [useNativeAndroid, applyNativeRecording, startTimerFrom, stopTimer]);

  function stopTracks() {
    tracksRef.current.forEach((track) => track.stop());
    tracksRef.current = [];
  }

  async function stopRecording() {
    if (useNativeAndroid) {
      try {
        await ToolverseScreenRecorder.stopRecording();
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Could not stop recording.");
      }
      return;
    }

    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }

  async function startRecording() {
    setError("");
    setSavedNotice("");
    setRecordingBlob(null);
    setNativeRecording(null);
    if (previewUrl && previewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(previewUrl);
    }
    setPreviewUrl("");

    if (useNativeAndroid) {
      try {
        await ToolverseScreenRecorder.startRecording({ includeMic: micEnabled });
      } catch (caught) {
        const msg =
          caught instanceof Error
            ? caught.message
            : typeof caught === "object" && caught && "message" in caught
              ? String((caught as { message: unknown }).message)
              : "Could not start native screen recording.";
        setError(msg);
      }
      return;
    }

    if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === "undefined") {
      setError("Screen recording is not supported by this browser or app mode.");
      return;
    }

    const mimeType =
      typeof MediaRecorder.isTypeSupported === "function" &&
      [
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
        stopTimer();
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

  async function resetRecording() {
    if (recording) await stopRecording();
    if (previewUrl && previewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(previewUrl);
    }
    setPreviewUrl("");
    setRecordingBlob(null);
    setNativeRecording(null);
    setSavedNotice("");
    setElapsed(0);
    if (useNativeAndroid) {
      try {
        await ToolverseScreenRecorder.clearRecording();
      } catch {
        // ignore
      }
    }
  }

  async function downloadRecording() {
    setPreparingDownload(true);
    setError("");
    setSavedNotice("");
    try {
      if (useNativeAndroid && nativeRecording) {
        const res = await ToolverseScreenRecorder.saveRecordingToDownloads({
          path: nativeRecording.path,
          filename: nativeRecording.filename || `toolverse-screen-${Date.now()}.mp4`,
        });
        setSavedNotice(`Saved ${res.filename} to Downloads.`);
        return;
      }

      if (!recordingBlob) return;
      const mkvBlob = await remuxWebmToMkv(recordingBlob);
      await saveBlobNative(mkvBlob, `toolverse-screen-${Date.now()}.mkv`);
    } catch (caught) {
      console.error("Could not prepare screen recording download:", caught);
      setError(
        useNativeAndroid
          ? "Could not save the MP4 file to Downloads. Please try again."
          : "Could not prepare the MKV file. Please try recording again.",
      );
    } finally {
      setPreparingDownload(false);
    }
  }

  const hasRecording = Boolean(recordingBlob || nativeRecording);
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
          {useNativeAndroid
            ? "Record your Android screen directly to MP4, with optional microphone audio."
            : "Record your screen, window, or browser tab, add microphone audio."}
        </p>
      </div>

      <div className="mx-auto mt-10 max-w-4xl">
        <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4 sm:p-6 light:border-slate-900/10 light:bg-white">
          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <div className="mb-3 flex items-center justify-between gap-3">
                <p className="text-sm font-semibold text-slate-300 light:text-slate-700">
                  Live preview
                </p>
                {!recording ? (
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-white/10 px-2.5 py-1 text-xs font-semibold text-slate-300 sm:hidden light:border-slate-900/10 light:text-slate-700">
                    <input
                      type="checkbox"
                      checked={micEnabled}
                      onChange={(event) => setMicEnabled(event.target.checked)}
                      className="h-3.5 w-3.5 accent-sky-500"
                    />
                    Include microphone
                  </label>
                ) : null}
              </div>
              <div className="flex aspect-video items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-slate-950 light:border-slate-900/10">
                {recording && useNativeAndroid ? (
                  <div className="px-4 text-center text-red-300">
                    <span className="inline-flex h-3 w-3 animate-pulse rounded-full bg-red-500" />
                    <p className="mt-3 text-sm font-semibold">
                      Recording screen… {elapsedLabel}
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      You can switch apps. Tap Stop here or in the notification when done.
                    </p>
                  </div>
                ) : recording ? (
                  <video
                    ref={liveVideoRef}
                    autoPlay
                    muted
                    playsInline
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <div className="px-4 text-center text-slate-500">
                    <Video className="mx-auto h-10 w-10" />
                    <p className="mt-3 text-xs">
                      {useNativeAndroid
                        ? "Recording runs in the background"
                        : "Preview appears during recording"}
                    </p>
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

          {savedNotice ? (
            <p className="mt-4 rounded-2xl border border-emerald-500/20 bg-emerald-500/10 p-4 text-sm text-emerald-200">
              {savedNotice}
            </p>
          ) : null}

          <div className="mt-5 flex flex-col items-stretch gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-center">
            {!recording ? (
              <>
                <label className="hidden cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/10 px-4 py-2.5 text-sm font-semibold text-slate-300 sm:inline-flex sm:w-auto light:border-slate-900/10 light:text-slate-700">
                  <input
                    type="checkbox"
                    checked={micEnabled}
                    onChange={(event) => setMicEnabled(event.target.checked)}
                    className="h-4 w-4 accent-sky-500"
                  />
                  Include microphone
                </label>
                <button
                  type="button"
                  onClick={startRecording}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-5 py-3 text-sm font-semibold text-white hover:bg-sky-500 sm:w-auto sm:py-2.5"
                >
                  <MonitorUp className="h-4 w-4" />
                  Start Recording
                </button>
              </>
            ) : (
              <>
                <span className="inline-flex w-full items-center justify-center rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm font-semibold text-red-300 sm:w-auto sm:py-2.5">
                  Recording {elapsedLabel}
                </span>
                <button
                  type="button"
                  onClick={stopRecording}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-5 py-3 text-sm font-semibold text-white hover:bg-red-500 sm:w-auto sm:py-2.5"
                >
                  <Square className="h-4 w-4" />
                  Stop Recording
                </button>
              </>
            )}

            {hasRecording ? (
              <>
                <button
                  type="button"
                  onClick={downloadRecording}
                  disabled={preparingDownload}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-60 sm:w-auto sm:py-2.5"
                >
                  <Download className="h-4 w-4" />
                  {preparingDownload
                    ? useNativeAndroid
                      ? "Saving MP4…"
                      : "Preparing MKV…"
                    : useNativeAndroid
                      ? "Save MP4"
                      : "Download"}
                </button>
                <button
                  type="button"
                  onClick={resetRecording}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-slate-800 px-5 py-3 text-sm font-semibold text-slate-200 transition hover:bg-slate-700 sm:w-auto sm:py-2.5 light:border-slate-900/10 light:bg-slate-100 light:text-slate-700 light:hover:bg-slate-200"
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
