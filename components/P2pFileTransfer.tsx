"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  ArrowDownToLine,
  Check,
  Copy,
  FileArchive,
  FileText,
  FileUp,
  Loader2,
  RefreshCw,
  Send,
  Share2,
  ShieldCheck,
  X,
} from "lucide-react";
import { formatFileSize } from "@/lib/formatFileSize";
import { copyTextNative } from "@/lib/capacitor";
import { fetchApi } from "@/lib/apiBase";

const DEFAULT_CHUNK_SIZE = 64 * 1024;
const READ_BLOCK_SIZE = 2 * 1024 * 1024;
const MAX_BUFFERED_AMOUNT = 1024 * 1024; // 1 MB safe across all browsers/mobile
const LOW_BUFFER_THRESHOLD = 256 * 1024; // 256 KB resume threshold
const UI_UPDATE_INTERVAL_MS = 80;
const ROOM_PREFIX = "tv-";

const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.cloudflare.com:3478" },
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

function waitForIceGathering(pc: RTCPeerConnection, timeoutMs = 1200): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pc.removeEventListener("icegatheringstatechange", onChange);
      resolve();
    }, timeoutMs);
    const onChange = () => {
      if (pc.iceGatheringState === "complete") {
        clearTimeout(timer);
        pc.removeEventListener("icegatheringstatechange", onChange);
        resolve();
      }
    };
    pc.addEventListener("icegatheringstatechange", onChange);
  });
}

type P2pRole = "send" | "receive";
type TransferStatus =
  | "idle"
  | "preparing"
  | "initializing"
  | "waiting"
  | "prompt"
  | "connecting"
  | "transferring"
  | "completed"
  | "error";

type MetaMessage = {
  type: "meta";
  name: string;
  size: number;
  mime: string;
};

type DoneMessage = {
  type: "done";
};

function generateRoomCode(): string {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = ROOM_PREFIX;
  for (let i = 0; i < bytes.length; i += 1) {
    code += chars[bytes[i] % chars.length];
  }
  return code;
}

function normalizeRoomInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      const url = new URL(trimmed);
      const param = url.searchParams.get("room");
      if (param) return param.trim().toLowerCase();
    }
  } catch {
    // plain code
  }
  return trimmed.toLowerCase();
}

function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "0 KB/s";
  if (bytesPerSec >= 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
  }
  return `${Math.max(1, Math.round(bytesPerSec / 1024))} KB/s`;
}

export function P2pFileTransfer() {
  const [role, setRole] = useState<P2pRole>("send");
  const [status, setStatus] = useState<TransferStatus>("idle");
  const [statusMessage, setStatusMessage] = useState("");
  const [error, setError] = useState("");
  const [isDragging, setIsDragging] = useState(false);

  // Sender state
  const [file, setFile] = useState<File | null>(null);
  const [bundledCount, setBundledCount] = useState<number>(0);
  const [roomCode, setRoomCode] = useState("");
  const [shareUrl, setShareUrl] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [canNativeShare, setCanNativeShare] = useState(false);

  // Receiver state
  const [joinCode, setJoinCode] = useState("");
  const [pendingOfferRoom, setPendingOfferRoom] = useState<{
    roomId: string;
    fileName: string;
    fileSize: number;
    offer: RTCSessionDescriptionInit;
    senderIce: RTCIceCandidateInit[];
  } | null>(null);
  const [incomingMeta, setIncomingMeta] = useState<{
    name: string;
    size: number;
    mime: string;
  } | null>(null);
  const [receivedUrl, setReceivedUrl] = useState("");

  // Progress & telemetry
  const [progress, setProgress] = useState(0);
  const [transferredBytes, setTransferredBytes] = useState(0);
  const [speedBps, setSpeedBps] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const activeRoomRef = useRef<string>("");

  const receivedChunksRef = useRef<ArrayBuffer[]>([]);
  const receivedBytesRef = useRef(0);
  const writableRef = useRef<FileSystemWritableFileStream | null>(null);
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve());
  const incomingMetaRef = useRef<{ name: string; size: number; mime: string } | null>(
    null,
  );
  const transferStartRef = useRef<number>(0);
  const lastRxUiUpdateRef = useRef<number>(0);
  const autoJoinedRef = useRef(false);

  useEffect(() => {
    setCanNativeShare(
      typeof navigator !== "undefined" && typeof navigator.share === "function",
    );
  }, []);

  const cleanupRtc = useCallback((deleteRemoteRoom = false) => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    try {
      dcRef.current?.close();
    } catch {
      // ignore
    }
    try {
      pcRef.current?.close();
    } catch {
      // ignore
    }
    if (writableRef.current) {
      const w = writableRef.current;
      writableRef.current = null;
      void w.abort().catch(() => {});
    }
    dcRef.current = null;
    pcRef.current = null;

    const roomToDelete = activeRoomRef.current;
    activeRoomRef.current = "";
    if (deleteRemoteRoom && roomToDelete) {
      void fetchApi(`/api/p2p/room/${encodeURIComponent(roomToDelete)}`, {
        method: "DELETE",
      }).catch(() => {});
    }
  }, []);

  useEffect(() => {
    return () => {
      cleanupRtc(true);
      if (receivedUrl) URL.revokeObjectURL(receivedUrl);
    };
  }, [cleanupRtc, receivedUrl]);

  const streamFileOverDataChannel = useCallback(
    async (dc: RTCDataChannel, pc: RTCPeerConnection, selectedFile: File) => {
      setStatus("transferring");
      setStatusMessage("Sending file...");
      setProgress(0);
      setTransferredBytes(0);
      setSpeedBps(0);
      transferStartRef.current = performance.now();

      const meta: MetaMessage = {
        type: "meta",
        name: selectedFile.name,
        size: selectedFile.size,
        mime: selectedFile.type || "application/octet-stream",
      };
      dc.send(JSON.stringify(meta));

      const total = selectedFile.size;
      dc.bufferedAmountLowThreshold = LOW_BUFFER_THRESHOLD;

      const sctpMax = pc.sctp?.maxMessageSize ?? 0;
      const chunkSize =
        sctpMax >= 256 * 1024 ? 256 * 1024 : DEFAULT_CHUNK_SIZE;

      const waitForBufferDrain = () =>
        new Promise<void>((resolve, reject) => {
          if (dc.readyState !== "open") {
            reject(new Error("Connection closed during transfer."));
            return;
          }
          if (dc.bufferedAmount <= MAX_BUFFERED_AMOUNT) {
            resolve();
            return;
          }
          const onLow = () => {
            cleanup();
            resolve();
          };
          const onClose = () => {
            cleanup();
            reject(new Error("Connection closed during transfer."));
          };
          const timer = setTimeout(() => {
            cleanup();
            resolve();
          }, 50);
          const cleanup = () => {
            clearTimeout(timer);
            dc.removeEventListener("bufferedamountlow", onLow);
            dc.removeEventListener("close", onClose);
          };
          dc.addEventListener("bufferedamountlow", onLow, { once: true });
          dc.addEventListener("close", onClose, { once: true });
        });

      let offset = 0;
      let lastUiUpdate = 0;

      while (offset < total) {
        if (dc.readyState !== "open") {
          throw new Error("Connection closed during transfer.");
        }

        const blockEnd = Math.min(total, offset + READ_BLOCK_SIZE);
        const blockBuffer = await selectedFile.slice(offset, blockEnd).arrayBuffer();
        const blockBytes = new Uint8Array(blockBuffer);

        for (let pos = 0; pos < blockBytes.byteLength; pos += chunkSize) {
          if (dc.readyState !== "open") {
            throw new Error("Connection closed during transfer.");
          }

          while (dc.bufferedAmount > MAX_BUFFERED_AMOUNT) {
            await waitForBufferDrain();
          }

          const end = Math.min(blockBytes.byteLength, pos + chunkSize);
          const chunk = blockBytes.subarray(pos, end);
          try {
            dc.send(chunk);
          } catch {
            // Safety net if send queue momentarily hits browser cap
            await new Promise((r) => setTimeout(r, 50));
            if (dc.readyState !== "open") {
              throw new Error("Connection closed during transfer.");
            }
            dc.send(chunk);
          }

          offset += end - pos;
          const now = performance.now();
          if (now - lastUiUpdate >= UI_UPDATE_INTERVAL_MS || offset >= total) {
            lastUiUpdate = now;
            const elapsedSec = Math.max(0.05, (now - transferStartRef.current) / 1000);
            setTransferredBytes(offset);
            setSpeedBps(offset / elapsedSec);
            setProgress(
              total > 0 ? Math.min(100, Math.round((offset / total) * 100)) : 100,
            );
          }
        }
      }

      const doneMsg: DoneMessage = { type: "done" };
      dc.send(JSON.stringify(doneMsg));
      setProgress(100);
      setStatus("completed");
      setStatusMessage("Sent");
    },
    [],
  );

  const prepareAndSendFiles = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files);
      if (list.length === 0) return;

      cleanupRtc(true);
      setError("");
      setProgress(0);
      setTransferredBytes(0);
      setSpeedBps(0);

      let targetFile: File;
      if (list.length === 1) {
        setBundledCount(0);
        targetFile = list[0];
      } else {
        setBundledCount(list.length);
        setStatus("preparing");
        setStatusMessage(`Zipping ${list.length} files...`);
        const { default: JSZip } = await import("jszip");
        const zip = new JSZip();
        for (const f of list) {
          zip.file(f.name, f);
        }
        const blob = await zip.generateAsync({ type: "blob" });
        targetFile = new File([blob], "toolverse-files.zip", {
          type: "application/zip",
        });
      }

      setFile(targetFile);
      setStatus("initializing");
      setStatusMessage("Creating room...");

      const code = generateRoomCode();
      activeRoomRef.current = code;
      setRoomCode(code);

      const origin =
        typeof window !== "undefined" && window.location.origin.startsWith("http")
          ? window.location.origin
          : "https://toolversee.site";
      const url = `${origin}/file-share/?room=${encodeURIComponent(code)}`;
      setShareUrl(url);

      try {
        const qr = await QRCode.toDataURL(url, {
          width: 200,
          margin: 1,
          color: { dark: "#0f172a", light: "#ffffff" },
        });
        setQrDataUrl(qr);
      } catch {
        setQrDataUrl("");
      }

      try {
        const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
        pcRef.current = pc;

        const dc = pc.createDataChannel("toolverse-file", { ordered: true });
        dc.binaryType = "arraybuffer";
        dcRef.current = dc;

        const localIce: RTCIceCandidateInit[] = [];
        let roomCreated = false;

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            const cand = event.candidate.toJSON();
            localIce.push(cand);
            if (roomCreated) {
              void fetchApi(`/api/p2p/room/${encodeURIComponent(code)}/ice`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ role: "sender", candidates: [cand] }),
              }).catch(() => {});
            }
          }
        };

        pc.oniceconnectionstatechange = () => {
          const state = pc.iceConnectionState;
          if (state === "checking") {
            setStatusMessage("Checking direct peer route...");
          } else if (state === "connected" || state === "completed") {
            setStatusMessage("Peer route established. Opening channel...");
          } else if (state === "failed") {
            setStatus("error");
            setError(
              "Direct connection failed. If using Brave, check Shields/WebRTC settings or ensure both devices are on the same network.",
            );
          }
        };

        let transferStarted = false;
        dc.onopen = () => {
          if (transferStarted) return;
          transferStarted = true;
          if (pollTimerRef.current) {
            clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          void streamFileOverDataChannel(dc, pc, targetFile).catch((err) => {
            setStatus("error");
            setError(err instanceof Error ? err.message : "Transfer failed.");
          });
        };

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await waitForIceGathering(pc, 1200);

        const res = await fetchApi("/api/p2p/room", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            roomId: code,
            offer: pc.localDescription || offer,
            senderIce: localIce,
            fileName: targetFile.name,
            fileSize: targetFile.size,
          }),
        });

        if (!res.ok) {
          throw new Error("Could not register room on signaling server.");
        }
        roomCreated = true;

        setStatus("waiting");
        setStatusMessage("Waiting for receiver...");

        // Poll for receiver answer + ICE
        let answerApplied = false;
        let appliedReceiverIceCount = 0;

        pollTimerRef.current = setInterval(async () => {
          try {
            const pollRes = await fetchApi(
              `/api/p2p/room/${encodeURIComponent(code)}`,
              { cache: "no-store" },
            );
            if (!pollRes.ok) return;
            const roomData = (await pollRes.json()) as {
              answer?: RTCSessionDescriptionInit | null;
              receiverIce?: RTCIceCandidateInit[];
            };

            if (roomData.answer && !answerApplied) {
              answerApplied = true;
              setStatus("connecting");
              setStatusMessage("Receiver accepted. Connecting...");
              await pc.setRemoteDescription(new RTCSessionDescription(roomData.answer));
            }

            if (answerApplied && Array.isArray(roomData.receiverIce)) {
              const newCands = roomData.receiverIce.slice(appliedReceiverIceCount);
              for (const c of newCands) {
                try {
                  await pc.addIceCandidate(new RTCIceCandidate(c));
                } catch {
                  // ignore
                }
              }
              appliedReceiverIceCount = roomData.receiverIce.length;
            }
          } catch {
            // ignore transient poll error
          }
        }, 800);
      } catch (err) {
        setStatus("error");
        setError(err instanceof Error ? err.message : "Failed to create room.");
      }
    },
    [cleanupRtc, streamFileOverDataChannel],
  );

  // Step 1 for receiver: Fetch room metadata & show Accept / Decline prompt
  const previewIncomingRoom = useCallback(
    async (rawCode: string) => {
      const targetRoom = normalizeRoomInput(rawCode);
      if (!targetRoom) {
        setError("Enter a valid room code or share link.");
        return;
      }

      cleanupRtc(false);
      if (receivedUrl) {
        URL.revokeObjectURL(receivedUrl);
        setReceivedUrl("");
      }
      setPendingOfferRoom(null);
      setIncomingMeta(null);
      setError("");
      setProgress(0);
      setTransferredBytes(0);
      setSpeedBps(0);
      setStatus("initializing");
      setStatusMessage(`Looking up room ${targetRoom}...`);

      try {
        const res = await fetchApi(`/api/p2p/room/${encodeURIComponent(targetRoom)}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          throw new Error("Room not found or expired. Make sure sender tab is open.");
        }
        const data = (await res.json()) as {
          roomId: string;
          offer: RTCSessionDescriptionInit | null;
          senderIce: RTCIceCandidateInit[];
          fileName: string;
          fileSize: number;
        };

        if (!data.offer) {
          throw new Error("Sender is still initializing the room. Try again.");
        }

        setPendingOfferRoom({
          roomId: data.roomId,
          fileName: data.fileName || "file",
          fileSize: data.fileSize || 0,
          offer: data.offer,
          senderIce: Array.isArray(data.senderIce) ? data.senderIce : [],
        });
        setStatus("prompt");
        setStatusMessage("Ready to receive");
      } catch (err) {
        setStatus("error");
        setError(err instanceof Error ? err.message : "Could not find room.");
      }
    },
    [cleanupRtc, receivedUrl],
  );

  // Step 2 for receiver: User clicked Accept
  const acceptPendingTransfer = useCallback(async () => {
    if (!pendingOfferRoom) return;
    const { roomId, offer, senderIce, fileName } = pendingOfferRoom;

    let fileWritable: FileSystemWritableFileStream | null = null;
    if (typeof window !== "undefined" && "showSaveFilePicker" in window) {
      try {
        const picker = window.showSaveFilePicker as (options?: {
          suggestedName?: string;
        }) => Promise<FileSystemFileHandle>;
        const handle = await picker({ suggestedName: fileName });
        fileWritable = await handle.createWritable();
      } catch (pickerErr) {
        if (
          pickerErr instanceof DOMException &&
          pickerErr.name === "AbortError"
        ) {
          return;
        }
        // Fallback to in-memory Blob save if picker fails
        fileWritable = null;
      }
    }

    writableRef.current = fileWritable;
    writeQueueRef.current = Promise.resolve();
    activeRoomRef.current = roomId;
    receivedChunksRef.current = [];
    receivedBytesRef.current = 0;
    incomingMetaRef.current = null;
    setError("");
    setStatus("connecting");
    setStatusMessage("Connecting...");

    try {
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      pcRef.current = pc;

      const localIce: RTCIceCandidateInit[] = [];
      let answerSent = false;

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          const cand = event.candidate.toJSON();
          localIce.push(cand);
          if (answerSent) {
            void fetchApi(`/api/p2p/room/${encodeURIComponent(roomId)}/ice`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ role: "receiver", candidates: [cand] }),
            }).catch(() => {});
          }
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === "failed") {
          setStatus("error");
          setError("Direct connection failed (firewall/NAT or browser shield).");
        }
      };

      pc.ondatachannel = (event) => {
        const dc = event.channel;
        dc.binaryType = "arraybuffer";
        dcRef.current = dc;

        dc.onopen = () => {
          if (pollTimerRef.current) {
            clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          setStatus("waiting");
          setStatusMessage("Connected. Receiving metadata...");
        };

        dc.onmessage = async (msgEvent) => {
          const raw = msgEvent.data;
          if (typeof raw === "string") {
            try {
              const parsed = JSON.parse(raw) as MetaMessage | DoneMessage;
              if (parsed.type === "meta") {
                incomingMetaRef.current = {
                  name: parsed.name,
                  size: parsed.size,
                  mime: parsed.mime,
                };
                setIncomingMeta(incomingMetaRef.current);
                receivedChunksRef.current = [];
                receivedBytesRef.current = 0;
                transferStartRef.current = performance.now();
                lastRxUiUpdateRef.current = 0;
                setStatus("transferring");
                setStatusMessage(`Receiving ${parsed.name}...`);
                return;
              }
              if (parsed.type === "done") {
                const meta = incomingMetaRef.current;
                if (writableRef.current) {
                  const w = writableRef.current;
                  writableRef.current = null;
                  await writeQueueRef.current;
                  await w.close();
                  setProgress(100);
                  setStatus("completed");
                  setStatusMessage("Saved directly to your device");
                  setPendingOfferRoom(null);
                  return;
                }

                const blob = new Blob(receivedChunksRef.current, {
                  type: meta?.mime || "application/octet-stream",
                });
                const blobUrl = URL.createObjectURL(blob);
                setReceivedUrl(blobUrl);
                setProgress(100);
                setStatus("completed");
                setStatusMessage("Received");
                setPendingOfferRoom(null);

                const a = document.createElement("a");
                a.href = blobUrl;
                a.download = meta?.name || "toolverse-file";
                document.body.appendChild(a);
                a.click();
                a.remove();
                return;
              }
            } catch {
              // ignore
            }
          }

          let chunkBuffer: ArrayBuffer | null = null;
          if (raw instanceof ArrayBuffer) {
            chunkBuffer = raw;
          } else if (raw instanceof Blob) {
            chunkBuffer = await raw.arrayBuffer();
          } else if (ArrayBuffer.isView(raw)) {
            const view = raw as ArrayBufferView;
            const copy = new Uint8Array(view.byteLength);
            copy.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
            chunkBuffer = copy.buffer;
          }

          if (chunkBuffer) {
            if (writableRef.current) {
              const w = writableRef.current;
              const buf = chunkBuffer;
              writeQueueRef.current = writeQueueRef.current.then(() => w.write(buf));
            } else {
              receivedChunksRef.current.push(chunkBuffer);
            }
            receivedBytesRef.current += chunkBuffer.byteLength;
            const total = incomingMetaRef.current?.size || 0;
            const now = performance.now();
            if (
              now - lastRxUiUpdateRef.current >= UI_UPDATE_INTERVAL_MS ||
              (total > 0 && receivedBytesRef.current >= total)
            ) {
              lastRxUiUpdateRef.current = now;
              const elapsedSec = Math.max(0.05, (now - transferStartRef.current) / 1000);
              setTransferredBytes(receivedBytesRef.current);
              setSpeedBps(receivedBytesRef.current / elapsedSec);
              if (total > 0) {
                setProgress(
                  Math.min(100, Math.round((receivedBytesRef.current / total) * 100)),
                );
              }
            }
          }
        };

        dc.onclose = () => {
          setStatus((prev) => {
            if (prev === "transferring" || prev === "connecting") {
              setError("Sender disconnected before transfer completed.");
              return "error";
            }
            return prev;
          });
        };
      };

      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      for (const c of senderIce) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(c));
        } catch {
          // ignore
        }
      }

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitForIceGathering(pc, 1200);

      const ansRes = await fetchApi(`/api/p2p/room/${encodeURIComponent(roomId)}/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          answer: pc.localDescription || answer,
          receiverIce: localIce,
        }),
      });
      if (!ansRes.ok) {
        throw new Error("Could not send answer to signaling server.");
      }
      answerSent = true;

      // Poll any late trickle ICE candidates from sender
      let appliedSenderIceCount = senderIce.length;
      pollTimerRef.current = setInterval(async () => {
        try {
          const pollRes = await fetchApi(`/api/p2p/room/${encodeURIComponent(roomId)}`, {
            cache: "no-store",
          });
          if (!pollRes.ok) return;
          const roomData = (await pollRes.json()) as {
            senderIce?: RTCIceCandidateInit[];
          };
          if (Array.isArray(roomData.senderIce)) {
            const extra = roomData.senderIce.slice(appliedSenderIceCount);
            for (const c of extra) {
              try {
                await pc.addIceCandidate(new RTCIceCandidate(c));
              } catch {
                // ignore
              }
            }
            appliedSenderIceCount = roomData.senderIce.length;
          }
        } catch {
          // ignore
        }
      }, 1000);
    } catch (err) {
      setStatus("error");
      setError(err instanceof Error ? err.message : "Connection failed.");
    }
  }, [pendingOfferRoom]);

  const declinePendingTransfer = useCallback(() => {
    cleanupRtc(false);
    setPendingOfferRoom(null);
    setStatus("idle");
    setStatusMessage("");
    setError("");
  }, [cleanupRtc]);

  // Auto-preview Receive tab if ?room=... is in URL
  useEffect(() => {
    if (autoJoinedRef.current || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const room = params.get("room");
    if (room) {
      autoJoinedRef.current = true;
      setRole("receive");
      setJoinCode(room);
      void previewIncomingRoom(room);
    }
  }, [previewIncomingRoom]);

  function resetAll() {
    cleanupRtc(role === "send");
    setFile(null);
    setBundledCount(0);
    setRoomCode("");
    setShareUrl("");
    setQrDataUrl("");
    setPendingOfferRoom(null);
    setIncomingMeta(null);
    if (receivedUrl) {
      URL.revokeObjectURL(receivedUrl);
      setReceivedUrl("");
    }
    setProgress(0);
    setTransferredBytes(0);
    setSpeedBps(0);
    setStatus("idle");
    setStatusMessage("");
    setError("");
  }

  async function handleCopy(text: string, which: "link" | "code") {
    if (!(await copyTextNative(text))) return;
    if (which === "link") {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1500);
    } else {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1500);
    }
  }

  async function handleNativeShare() {
    if (!shareUrl || !navigator.share) return;
    try {
      await navigator.share({
        title: file ? `Receive ${file.name}` : "Toolverse File Share",
        text: `Room code: ${roomCode}`,
        url: shareUrl,
      });
    } catch {
      // cancelled
    }
  }

  return (
    <div className="mx-auto mt-8 max-w-3xl">
      <div className="overflow-hidden rounded-2xl border border-white/10 bg-slate-900/60 light:border-slate-200 light:bg-white">
        {/* Minimal Header */}
        <div className="flex items-center border-b border-white/10 px-5 py-3.5 light:border-slate-200">
          <div className="grid w-full grid-cols-2 rounded-lg border border-white/10 bg-slate-950/60 p-0.5 sm:inline-flex sm:w-auto light:border-slate-200 light:bg-slate-100">
            <button
              type="button"
              onClick={() => {
                if (role !== "send") {
                  resetAll();
                  setRole("send");
                }
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition ${
                role === "send"
                  ? "bg-white text-slate-950 light:bg-slate-900 light:text-white"
                  : "text-slate-400 hover:text-white light:text-slate-600"
              }`}
            >
              <Send className="h-3.5 w-3.5" />
              Send
            </button>
            <button
              type="button"
              onClick={() => {
                if (role !== "receive") {
                  resetAll();
                  setRole("receive");
                }
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition ${
                role === "receive"
                  ? "bg-white text-slate-950 light:bg-slate-900 light:text-white"
                  : "text-slate-400 hover:text-white light:text-slate-600"
              }`}
            >
              <ArrowDownToLine className="h-3.5 w-3.5" />
              Receive
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6">
          {role === "send" && (
            <div className="space-y-5">
              <input
                ref={inputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    void prepareAndSendFiles(e.target.files);
                  }
                  e.target.value = "";
                }}
              />

              {!file ? (
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => inputRef.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      inputRef.current?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                      void prepareAndSendFiles(e.dataTransfer.files);
                    }
                  }}
                  className={`flex min-h-[200px] cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed p-6 text-center transition ${
                    isDragging
                      ? "border-slate-300 bg-white/5"
                      : "border-white/15 bg-slate-950/40 hover:border-white/30 light:border-slate-300 light:bg-slate-50"
                  }`}
                >
                  <FileUp className="mb-3 h-7 w-7 text-slate-400" />
                  <p className="text-sm font-medium text-white light:text-slate-900">
                    Drop files here or click to select
                  </p>
                  <p className="mt-1 text-xs text-slate-400 light:text-slate-500">
                    Any file size · Multiple files are zipped automatically
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* File Summary & Progress */}
                  <div className="rounded-xl border border-white/10 bg-slate-950/50 p-4 light:border-slate-200 light:bg-slate-50">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 light:border-slate-200 light:bg-white light:text-slate-700">
                          {bundledCount > 1 ? (
                            <FileArchive className="h-5 w-5" />
                          ) : (
                            <FileText className="h-5 w-5" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-white light:text-slate-900">
                            {file.name}
                          </p>
                          <p className="text-xs text-slate-400">
                            {formatFileSize(file.size)}
                            {bundledCount > 1 ? ` · ${bundledCount} files` : ""}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={resetAll}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-300 transition hover:bg-white/5 light:border-slate-300 light:text-slate-700"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Reset
                      </button>
                    </div>

                    {status !== "idle" && (
                      <div className="mt-4 border-t border-white/10 pt-3.5 light:border-slate-200">
                        <div className="flex items-center justify-between text-xs text-slate-300 light:text-slate-700">
                          <span className="inline-flex items-center gap-2">
                            {(status === "preparing" ||
                              status === "initializing" ||
                              status === "waiting" ||
                              status === "connecting" ||
                              status === "transferring") && (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />
                            )}
                            {status === "completed" && (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            )}
                            {statusMessage}
                          </span>
                          <span className="font-mono tabular-nums text-slate-400">
                            {status === "transferring"
                              ? `${formatSpeed(speedBps)} · ${progress}%`
                              : `${progress}%`}
                          </span>
                        </div>
                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10 light:bg-slate-200">
                          <div
                            className="h-full rounded-full bg-white transition-all duration-200 light:bg-slate-900"
                            style={{ width: `${progress}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Share Details */}
                  {roomCode && (
                    <div className="grid gap-4 rounded-xl border border-white/10 bg-slate-950/50 p-4 sm:grid-cols-[1fr_auto] sm:items-center light:border-slate-200 light:bg-slate-50">
                      <div className="min-w-0 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-slate-400">Room Code</span>
                          <button
                            type="button"
                            onClick={() => void handleCopy(roomCode, "code")}
                            className="inline-flex items-center gap-1 text-xs text-slate-300 hover:text-white light:text-slate-700"
                          >
                            {copiedCode ? (
                              <Check className="h-3 w-3" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            {copiedCode ? "Copied" : "Copy"}
                          </button>
                        </div>
                        <div className="rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-center font-mono text-lg font-semibold tracking-widest text-white light:border-slate-200 light:bg-white light:text-slate-900">
                          {roomCode}
                        </div>

                        <div className="flex gap-2">
                          <input
                            type="text"
                            readOnly
                            value={shareUrl}
                            className="w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-xs text-slate-300 outline-none light:border-slate-200 light:bg-white light:text-slate-700"
                          />
                          <button
                            type="button"
                            onClick={() => void handleCopy(shareUrl, "link")}
                            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-xs font-medium text-slate-950 transition hover:bg-slate-200 light:bg-slate-900 light:text-white"
                          >
                            {copiedLink ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedLink ? "Copied" : "Copy"}
                          </button>
                          {canNativeShare && (
                            <button
                              type="button"
                              onClick={() => void handleNativeShare()}
                              title="Share"
                              className="inline-flex shrink-0 items-center justify-center rounded-lg border border-white/10 px-2.5 py-2 text-slate-300 hover:bg-white/5 light:border-slate-300 light:text-slate-700"
                            >
                              <Share2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {qrDataUrl && (
                        <div className="flex flex-col items-center gap-1.5 sm:border-l sm:border-white/10 sm:pl-4 light:sm:border-slate-200">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={qrDataUrl}
                            alt="QR code"
                            className="h-24 w-24 rounded-lg bg-white p-1"
                          />
                          <span className="text-[11px] text-slate-400">
                            Scan to receive
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {error && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
                  {error}
                </div>
              )}
            </div>
          )}

          {role === "receive" && (
            <div className="space-y-4">
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void previewIncomingRoom(joinCode);
                  }}
                  placeholder="Enter room code (e.g. tv-a7k9m2) or paste link"
                  className="w-full rounded-lg border border-white/10 bg-slate-950/60 px-3.5 py-2.5 text-sm text-white outline-none focus:border-white/30 light:border-slate-300 light:bg-white light:text-slate-900"
                />
                <button
                  type="button"
                  onClick={() => void previewIncomingRoom(joinCode)}
                  disabled={status === "connecting" || status === "transferring"}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-white px-4 py-2.5 text-sm font-medium text-slate-950 transition hover:bg-slate-200 disabled:opacity-50 light:bg-slate-900 light:text-white"
                >
                  <ArrowDownToLine className="h-4 w-4" />
                  Connect
                </button>
              </div>

              {/* Accept / Decline Prompt */}
              {status === "prompt" && pendingOfferRoom && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/15 bg-slate-950/60 p-4 light:border-slate-200 light:bg-slate-50">
                  <div className="min-w-0">
                    <p className="text-xs text-slate-400">
                      Incoming file
                    </p>
                    <p className="truncate text-sm font-medium text-white light:text-slate-900">
                      {pendingOfferRoom.fileName}
                    </p>
                    <p className="text-xs text-slate-400">
                      {formatFileSize(pendingOfferRoom.fileSize)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void acceptPendingTransfer()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-2 text-xs font-medium text-slate-950 transition hover:bg-slate-200 light:bg-slate-900 light:text-white"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Accept
                    </button>
                    <button
                      type="button"
                      onClick={declinePendingTransfer}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3.5 py-2 text-xs text-slate-300 hover:bg-white/5 light:border-slate-300 light:text-slate-700"
                    >
                      <X className="h-3.5 w-3.5" />
                      Decline
                    </button>
                  </div>
                </div>
              )}

              {status !== "idle" && status !== "prompt" && (
                <div className="rounded-xl border border-white/10 bg-slate-950/50 p-4 light:border-slate-200 light:bg-slate-50">
                  <div className="flex items-center justify-between text-xs text-slate-300 light:text-slate-700">
                    <span className="inline-flex items-center gap-2">
                      {(status === "initializing" ||
                        status === "connecting" ||
                        status === "waiting" ||
                        status === "transferring") && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />
                      )}
                      {status === "completed" && (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      )}
                      {statusMessage}
                    </span>
                    <span className="font-mono tabular-nums text-slate-400">
                      {status === "transferring"
                        ? `${formatSpeed(speedBps)} · ${progress}%`
                        : `${progress}%`}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10 light:bg-slate-200">
                    <div
                      className="h-full rounded-full bg-white transition-all duration-200 light:bg-slate-900"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  {incomingMeta && (
                    <p className="mt-2 text-[11px] text-slate-400">
                      {formatFileSize(transferredBytes)} /{" "}
                      {formatFileSize(incomingMeta.size)}
                    </p>
                  )}
                </div>
              )}

              {receivedUrl && incomingMeta && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-slate-950/50 p-4 light:border-slate-200 light:bg-slate-50">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-white light:text-slate-900">
                      {incomingMeta.name}
                    </p>
                    <p className="text-xs text-slate-400">
                      {formatFileSize(incomingMeta.size)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      href={receivedUrl}
                      download={incomingMeta.name}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-xs font-medium text-slate-950 transition hover:bg-slate-200 light:bg-slate-900 light:text-white"
                    >
                      <ArrowDownToLine className="h-3.5 w-3.5" />
                      Save
                    </a>
                    <button
                      type="button"
                      onClick={resetAll}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-300 hover:bg-white/5 light:border-slate-300 light:text-slate-700"
                    >
                      New
                    </button>
                  </div>
                </div>
              )}

              {error && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
                  {error}
                </div>
              )}

            </div>
          )}
        </div>

        {/* Quiet Footer */}
        <div className="flex items-center justify-between gap-2 whitespace-nowrap border-t border-white/10 px-4 py-2.5 text-[10px] text-slate-500 sm:px-5 sm:text-[11px] light:border-slate-200">
          <span className="inline-flex items-center gap-1.5 truncate">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="sm:hidden">E2E encrypted · Direct</span>
            <span className="hidden sm:inline">End-to-end encrypted · Direct transfer</span>
          </span>
          <span className="shrink-0">Keep sender tab open</span>
        </div>
      </div>
    </div>
  );
}
