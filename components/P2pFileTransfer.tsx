"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  ArrowDownToLine,
  Camera,
  Check,
  Copy,
  FileArchive,
  FileText,
  FileUp,
  Laptop,
  Loader2,
  Monitor,
  Pencil,
  Send,
  Share2,
  ShieldCheck,
  Smartphone,
  Tablet,
  Wifi,
  X,
} from "lucide-react";
import { formatFileSize } from "@/lib/formatFileSize";
import { copyTextNative, isNative, saveBlobNative } from "@/lib/capacitor";
import { fetchApi } from "@/lib/apiBase";
import {
  loadOrCreateIdentity,
  saveDeviceAlias,
  type NearbyDeviceType,
  type NearbyIdentity,
} from "@/lib/nearbyIdentity";

type NearbyPeer = {
  peerId: string;
  alias: string;
  deviceType: NearbyDeviceType;
};

type NearbyInvite = {
  roomId: string;
  fromAlias: string;
  fromDeviceType: NearbyDeviceType;
  fileName: string;
  fileSize: number;
  createdAt: number;
};

function DeviceIcon({
  type,
  className = "h-4 w-4",
}: {
  type: NearbyDeviceType;
  className?: string;
}) {
  if (type === "phone") return <Smartphone className={className} />;
  if (type === "tablet") return <Tablet className={className} />;
  if (type === "laptop") return <Laptop className={className} />;
  return <Monitor className={className} />;
}

const DEFAULT_CHUNK_SIZE = 64 * 1024;
const MAX_CHUNK_SIZE = 256 * 1024;
const UI_UPDATE_INTERVAL_MS = 100;
const ICE_CHECK_TIMEOUT_MS = 20_000;
const ROOM_PREFIX = "tv-";

function getTransferTuning() {
  const mobile =
    isNative() ||
    (typeof navigator !== "undefined" &&
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent));
  if (mobile) {
    return {
      readBlockSize: 4 * 1024 * 1024, // 4 MB double-buffered disk read
      maxBufferedAmount: 4 * 1024 * 1024, // 4 MB in-flight SCTP window
      lowBufferThreshold: 1 * 1024 * 1024, // 1 MB resume mark
      writeCoalesceBytes: 2 * 1024 * 1024, // 2 MB coalesced disk writes
    };
  }
  return {
    readBlockSize: 8 * 1024 * 1024, // 8 MB double-buffered disk read
    maxBufferedAmount: 8 * 1024 * 1024, // 8 MB in-flight SCTP window (keeps high-RTT pipes full)
    lowBufferThreshold: 2 * 1024 * 1024, // 2 MB resume mark (pipe never drains empty)
    writeCoalesceBytes: 4 * 1024 * 1024, // 4 MB coalesced disk/Blob writes (64x fewer IPC writes)
  };
}

const DEFAULT_STUN_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.cloudflare.com:3478" },
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

function getIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [...DEFAULT_STUN_SERVERS];
  const turnUrl = process.env.NEXT_PUBLIC_TURN_URL?.trim();
  if (turnUrl) {
    const turnServer: RTCIceServer = { urls: turnUrl };
    const username = process.env.NEXT_PUBLIC_TURN_USERNAME?.trim();
    const credential = process.env.NEXT_PUBLIC_TURN_CREDENTIAL?.trim();
    if (username) turnServer.username = username;
    if (credential) turnServer.credential = credential;
    servers.push(turnServer);
  }
  return servers;
}

async function fetchIceServers(): Promise<RTCIceServer[]> {
  const localServers = getIceServers();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetchApi("/api/p2p/ice-servers", {
      cache: "no-store",
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return localServers;
    const data = (await res.json()) as { iceServers?: RTCIceServer[] };
    if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
      return [...data.iceServers, ...localServers];
    }
  } catch {
    // fall back to local STUN/TURN config
  }
  return localServers;
}

function createIceTrickler(roomId: string, role: "sender" | "receiver") {
  const candidates: RTCIceCandidateInit[] = [];
  let sentCount = 0;
  let ready = false;

  const flush = () => {
    if (!ready || sentCount >= candidates.length) return;
    const batch = candidates.slice(sentCount);
    sentCount = candidates.length;
    void fetchApi(`/api/p2p/room/${encodeURIComponent(roomId)}/ice`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role, candidates: batch }),
    }).catch(() => {});
  };

  return {
    addCandidate(cand: RTCIceCandidateInit) {
      candidates.push(cand);
      flush();
    },
    snapshotInitial() {
      const initial = candidates.slice();
      sentCount = initial.length;
      return initial;
    },
    markReady() {
      ready = true;
      flush();
    },
  };
}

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

function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  if (seconds < 60) return `${Math.ceil(seconds)}s left`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.ceil(seconds % 60);
  return `${mins}m ${secs}s left`;
}

export function P2pFileTransfer() {
  const [role, setRole] = useState<P2pRole>("send");
  const [status, setStatus] = useState<TransferStatus>("idle");
  const statusRef = useRef<TransferStatus>("idle");
  useEffect(() => {
    statusRef.current = status;
  }, [status]);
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
  const [isScanningQr, setIsScanningQr] = useState(false);

  // Progress & telemetry
  const [progress, setProgress] = useState(0);
  const [transferredBytes, setTransferredBytes] = useState(0);
  const [speedBps, setSpeedBps] = useState(0);
  const [etaSeconds, setEtaSeconds] = useState(0);

  // LocalSend-style same-network Nearby discovery state
  const [identity, setIdentity] = useState<NearbyIdentity | null>(null);
  const [editingAlias, setEditingAlias] = useState(false);
  const [aliasDraft, setAliasDraft] = useState("");
  const [nearbyPeers, setNearbyPeers] = useState<NearbyPeer[]>([]);
  const [nearbyAvailable, setNearbyAvailable] = useState<boolean | null>(null);
  const [incomingInvites, setIncomingInvites] = useState<NearbyInvite[]>([]);
  const [invitedPeer, setInvitedPeer] = useState<NearbyPeer | null>(null);

  const identityRef = useRef<NearbyIdentity | null>(null);
  const invitedPeerRef = useRef<NearbyPeer | null>(null);
  const pendingTargetPeerRef = useRef<NearbyPeer | null>(null);
  const dismissedInvitesRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    identityRef.current = identity;
  }, [identity]);

  useEffect(() => {
    invitedPeerRef.current = invitedPeer;
  }, [invitedPeer]);

  // Initialize LocalSend-style device identity after hydration
  useEffect(() => {
    queueMicrotask(() => {
      const id = loadOrCreateIdentity();
      setIdentity(id);
      setAliasDraft(id.alias);
    });
  }, []);

  // Periodic same-network heartbeat & invite polling (pauses when tab hidden)
  useEffect(() => {
    if (!identity) return;
    let active = true;
    let timer: ReturnType<typeof setInterval> | null = null;

    const beat = async () => {
      const current = identityRef.current;
      if (!active || !current) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      try {
        const res = await fetchApi("/api/p2p/nearby/heartbeat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(current),
          cache: "no-store",
        });
        if (!active) return;
        if (!res.ok) {
          if (res.status === 404 || res.status === 405) {
            setNearbyAvailable(false);
          }
          return;
        }
        const data = (await res.json()) as {
          peers?: NearbyPeer[];
          invites?: NearbyInvite[];
        };
        setNearbyAvailable(true);
        setNearbyPeers(Array.isArray(data.peers) ? data.peers : []);
        const filtered = (Array.isArray(data.invites) ? data.invites : []).filter(
          (inv) => !dismissedInvitesRef.current.has(inv.roomId),
        );
        setIncomingInvites(filtered);
      } catch {
        // Silent retry on next beat so Share Code / QR flow is never disrupted
      }
    };

    void beat();
    timer = setInterval(() => {
      void beat();
    }, 3500);

    const onVisibility = () => {
      if (document.visibilityState === "visible") void beat();
    };
    const onPageHide = () => {
      const current = identityRef.current;
      if (!current) return;
      void fetchApi(
        `/api/p2p/nearby/peer/${encodeURIComponent(current.peerId)}`,
        { method: "DELETE", keepalive: true },
      ).catch(() => {});
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);

    return () => {
      active = false;
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [identity]);

  const sendNearbyInvite = useCallback(
    async (peer: NearbyPeer, targetRoomId: string, targetFile: File) => {
      const current = identityRef.current;
      if (!current) return;
      setInvitedPeer(peer);
      invitedPeerRef.current = peer;
      setStatusMessage(`Waiting for ${peer.alias} to accept...`);
      try {
        const res = await fetchApi("/api/p2p/nearby/invite", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            roomId: targetRoomId,
            fromPeerId: current.peerId,
            fromAlias: current.alias,
            fromDeviceType: current.deviceType,
            toPeerId: peer.peerId,
            fileName: targetFile.name,
            fileSize: targetFile.size,
          }),
        });
        if (!res.ok) {
          setInvitedPeer(null);
          invitedPeerRef.current = null;
          setError(`Could not reach ${peer.alias}. Share the code or QR instead.`);
        }
      } catch {
        setInvitedPeer(null);
        invitedPeerRef.current = null;
        setError(`Could not reach ${peer.alias}. Share the code or QR instead.`);
      }
    },
    [],
  );

  const inputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const scanStreamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const iceCheckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeRoomRef = useRef<string>("");

  const receivedChunksRef = useRef<Blob[]>([]);
  const rxBufferPartsRef = useRef<ArrayBuffer[]>([]);
  const rxBufferBytesRef = useRef(0);
  const receivedBytesRef = useRef(0);
  const writableRef = useRef<FileSystemWritableFileStream | null>(null);
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve());
  const incomingMetaRef = useRef<{ name: string; size: number; mime: string } | null>(
    null,
  );
  const transferStartRef = useRef<number>(0);
  const lastRxUiUpdateRef = useRef<number>(0);
  const lastSpeedSampleRef = useRef<{ time: number; bytes: number; bps: number }>({
    time: 0,
    bytes: 0,
    bps: 0,
  });
  const autoJoinedRef = useRef(false);

  useEffect(() => {
    setCanNativeShare(
      typeof navigator !== "undefined" && typeof navigator.share === "function",
    );
  }, []);

  const clearIceCheckTimer = useCallback(() => {
    if (iceCheckTimerRef.current) {
      clearTimeout(iceCheckTimerRef.current);
      iceCheckTimerRef.current = null;
    }
  }, []);

  const startIceCheckTimer = useCallback(
    (pc: RTCPeerConnection, timeoutMessage: string, failEvenIfOpen = false) => {
      clearIceCheckTimer();
      iceCheckTimerRef.current = setTimeout(() => {
        if (pcRef.current !== pc) return;
        const dcState = dcRef.current?.readyState;
        if (!failEvenIfOpen && dcState === "open") return;
        setStatus("error");
        setError(timeoutMessage);
      }, ICE_CHECK_TIMEOUT_MS);
    },
    [clearIceCheckTimer],
  );

  const cleanupRtc = useCallback(
    (deleteRemoteRoom = false) => {
      clearIceCheckTimer();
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
    rxBufferPartsRef.current = [];
    rxBufferBytesRef.current = 0;
    receivedChunksRef.current = [];
    dcRef.current = null;
    pcRef.current = null;

    const roomToDelete = activeRoomRef.current;
    activeRoomRef.current = "";
    if (deleteRemoteRoom && roomToDelete) {
      void fetchApi(`/api/p2p/room/${encodeURIComponent(roomToDelete)}`, {
        method: "DELETE",
      }).catch(() => {});
    }
  }, [clearIceCheckTimer]);

  const stopQrScanner = useCallback(() => {
    if (scanTimerRef.current) {
      clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (scanStreamRef.current) {
      for (const track of scanStreamRef.current.getTracks()) {
        track.stop();
      }
      scanStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsScanningQr(false);
  }, []);

  useEffect(() => {
    return () => {
      stopQrScanner();
      cleanupRtc(true);
    };
  }, [cleanupRtc, stopQrScanner]);

  useEffect(() => {
    return () => {
      if (receivedUrl) URL.revokeObjectURL(receivedUrl);
    };
  }, [receivedUrl]);

  const streamFileOverDataChannel = useCallback(
    async (dc: RTCDataChannel, pc: RTCPeerConnection, selectedFile: File) => {
      const tuning = getTransferTuning();

      setStatus("transferring");
      setStatusMessage("Sending file...");
      setProgress(0);
      setTransferredBytes(0);
      setSpeedBps(0);
      setEtaSeconds(0);
      const startTime = performance.now();
      transferStartRef.current = startTime;
      lastSpeedSampleRef.current = { time: startTime, bytes: 0, bps: 0 };

      const meta: MetaMessage = {
        type: "meta",
        name: selectedFile.name,
        size: selectedFile.size,
        mime: selectedFile.type || "application/octet-stream",
      };
      dc.send(JSON.stringify(meta));

      const total = selectedFile.size;
      dc.bufferedAmountLowThreshold = tuning.lowBufferThreshold;

      // Use negotiated SCTP max message size (capped at 256 KB for wide compatibility)
      const sctpMax = pc.sctp?.maxMessageSize ?? 0;
      let chunkSize =
        sctpMax >= MAX_CHUNK_SIZE
          ? MAX_CHUNK_SIZE
          : sctpMax >= 128 * 1024
            ? 128 * 1024
            : DEFAULT_CHUNK_SIZE;

      const waitForBufferDrain = () =>
        new Promise<void>((resolve, reject) => {
          if (dc.readyState !== "open") {
            reject(new Error("Connection closed during transfer."));
            return;
          }
          if (dc.bufferedAmount <= tuning.lowBufferThreshold) {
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
          }, 25);
          const cleanup = () => {
            clearTimeout(timer);
            dc.removeEventListener("bufferedamountlow", onLow);
            dc.removeEventListener("close", onClose);
          };
          dc.addEventListener("bufferedamountlow", onLow, { once: true });
          dc.addEventListener("close", onClose, { once: true });
        });

      const sendSlice = async (bytes: Uint8Array<ArrayBuffer>) => {
        if (dc.readyState !== "open") {
          throw new Error("Connection closed during transfer.");
        }
        while (dc.bufferedAmount > tuning.maxBufferedAmount) {
          await waitForBufferDrain();
        }
        try {
          dc.send(bytes);
        } catch {
          // If the queue was momentarily full or peer rejected a >64 KB frame, back off & retry cleanly
          if (bytes.byteLength > DEFAULT_CHUNK_SIZE) {
            chunkSize = DEFAULT_CHUNK_SIZE;
            for (let sub = 0; sub < bytes.byteLength; sub += DEFAULT_CHUNK_SIZE) {
              const part = bytes.subarray(
                sub,
                Math.min(bytes.byteLength, sub + DEFAULT_CHUNK_SIZE),
              );
              while (dc.bufferedAmount > tuning.maxBufferedAmount) {
                await waitForBufferDrain();
              }
              try {
                dc.send(part);
              } catch {
                await new Promise((r) => setTimeout(r, 15));
                if (dc.readyState !== "open") {
                  throw new Error("Connection closed during transfer.");
                }
                dc.send(part);
              }
            }
            return;
          }
          await new Promise((r) => setTimeout(r, 15));
          if (dc.readyState !== "open") {
            throw new Error("Connection closed during transfer.");
          }
          dc.send(bytes);
        }
      };

      // Double-buffer disk reads: prefetch next block while current block streams into SCTP
      const readBlock = (start: number) =>
        selectedFile
          .slice(start, Math.min(total, start + tuning.readBlockSize))
          .arrayBuffer();

      let readOffset = 0;
      let sentOffset = 0;
      let lastUiUpdate = 0;
      let nextBlockPromise: Promise<ArrayBuffer> | null =
        total > 0 ? readBlock(0) : null;

      while (nextBlockPromise) {
        if (dc.readyState !== "open") {
          throw new Error("Connection closed during transfer.");
        }

        const blockBuffer = await nextBlockPromise;
        readOffset += blockBuffer.byteLength;
        nextBlockPromise =
          readOffset < total ? readBlock(readOffset) : null;

        const blockBytes = new Uint8Array(blockBuffer);
        for (let pos = 0; pos < blockBytes.byteLength; ) {
          const step = chunkSize;
          const end = Math.min(blockBytes.byteLength, pos + step);
          await sendSlice(blockBytes.subarray(pos, end));

          sentOffset += end - pos;
          pos = end;

          const now = performance.now();
          if (now - lastUiUpdate >= UI_UPDATE_INTERVAL_MS || sentOffset >= total) {
            lastUiUpdate = now;
            const sample = lastSpeedSampleRef.current;
            const dt = (now - sample.time) / 1000;
            let bps = sample.bps;
            if (dt >= 0.35 || sentOffset >= total) {
              const instant = dt > 0 ? (sentOffset - sample.bytes) / dt : 0;
              bps = sample.bps > 0 ? sample.bps * 0.6 + instant * 0.4 : instant;
              lastSpeedSampleRef.current = { time: now, bytes: sentOffset, bps };
            }
            const fallbackElapsed = Math.max(0.05, (now - transferStartRef.current) / 1000);
            const effectiveBps = bps > 0 ? bps : sentOffset / fallbackElapsed;
            setTransferredBytes(sentOffset);
            setSpeedBps(effectiveBps);
            setEtaSeconds(
              effectiveBps > 0 ? Math.max(0, total - sentOffset) / effectiveBps : 0,
            );
            setProgress(
              total > 0 ? Math.min(100, Math.round((sentOffset / total) * 100)) : 100,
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
    async (files: FileList | File[], targetPeer?: NearbyPeer | null) => {
      const list = Array.from(files);
      if (list.length === 0) return;

      const resolvedTargetPeer = targetPeer ?? pendingTargetPeerRef.current;
      pendingTargetPeerRef.current = null;

      cleanupRtc(true);
      setInvitedPeer(null);
      invitedPeerRef.current = null;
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
        const blob = await zip.generateAsync({
          type: "blob",
          compression: "STORE",
        });
        targetFile = new File([blob], "toolverse-files.zip", {
          type: "application/zip",
        });
      }

      setFile(targetFile);
      setStatus("initializing");
      setStatusMessage("Creating server...");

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
          width: 360,
          margin: 2,
          color: { dark: "#0f172a", light: "#ffffff" },
        });
        setQrDataUrl(qr);
      } catch {
        setQrDataUrl("");
      }

      try {
        const iceServers = await fetchIceServers();
        const pc = new RTCPeerConnection({ iceServers });
        pcRef.current = pc;

        const dc = pc.createDataChannel("toolverse-file", { ordered: true });
        dc.binaryType = "arraybuffer";
        dcRef.current = dc;

        const iceTrickler = createIceTrickler(code, "sender");

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            iceTrickler.addCandidate(event.candidate.toJSON());
          }
        };

        pc.oniceconnectionstatechange = () => {
          if (statusRef.current === "completed") return;
          const state = pc.iceConnectionState;
          const dcOpen = dcRef.current?.readyState === "open";
          if (state === "checking") {
            if (!dcOpen) setStatusMessage("Checking direct peer route...");
            startIceCheckTimer(
              pc,
              "Direct peer connection timed out. Both devices may be on separate NAT/firewall networks without a TURN relay, or WebRTC may be blocked (e.g. Brave Shields / VPN). Try the same Wi-Fi network.",
            );
          } else if (state === "connected" || state === "completed") {
            clearIceCheckTimer();
            if (!dcOpen) setStatusMessage("Peer route established. Opening channel...");
          } else if (state === "disconnected") {
            if (!dcOpen) setStatusMessage("Peer route interrupted. Waiting to reconnect...");
            startIceCheckTimer(
              pc,
              "Peer connection was lost before transfer could finish.",
              true,
            );
          } else if (state === "failed") {
            clearIceCheckTimer();
            setStatus("error");
            setError(
              "Direct connection failed. If using Brave, check Shields/WebRTC settings or ensure both devices are on the same network.",
            );
          }
        };

        pc.onconnectionstatechange = () => {
          if (statusRef.current === "completed") return;
          if (pc.connectionState === "failed") {
            clearIceCheckTimer();
            setStatus("error");
            setError("Peer DTLS/connection failed. Please reset and try again.");
          }
        };

        let transferStarted = false;
        dc.onerror = () => {
          if (statusRef.current === "completed") return;
          clearIceCheckTimer();
          setStatus("error");
          setError("Data channel error during transfer.");
        };

        dc.onopen = () => {
          if (transferStarted) return;
          transferStarted = true;
          clearIceCheckTimer();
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
            senderIce: iceTrickler.snapshotInitial(),
            fileName: targetFile.name,
            fileSize: targetFile.size,
          }),
        });

        if (!res.ok) {
          throw new Error("Could not register on signaling server.");
        }
        iceTrickler.markReady();

        setStatus("waiting");
        if (resolvedTargetPeer) {
          void sendNearbyInvite(resolvedTargetPeer, code, targetFile);
        } else {
          setStatusMessage("Waiting for receiver...");
        }

        // Poll for receiver answer + ICE (and check Nearby invite decline status)
        let answerApplied = false;
        let appliedReceiverIceCount = 0;

        pollTimerRef.current = setInterval(async () => {
          try {
            if (!answerApplied && invitedPeerRef.current) {
              const invRes = await fetchApi(
                `/api/p2p/nearby/invite/${encodeURIComponent(code)}`,
                { cache: "no-store" },
              );
              if (invRes.ok) {
                const invData = (await invRes.json()) as { status?: string };
                if (invData.status === "declined") {
                  const declinedName = invitedPeerRef.current.alias;
                  setInvitedPeer(null);
                  invitedPeerRef.current = null;
                  setStatusMessage(
                    `${declinedName} declined. Pick another device or share the code.`,
                  );
                }
              }
            }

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
              setInvitedPeer(null);
              invitedPeerRef.current = null;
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
        setError(err instanceof Error ? err.message : "Failed to create server.");
      }
    },
    [
      cleanupRtc,
      clearIceCheckTimer,
      sendNearbyInvite,
      startIceCheckTimer,
      streamFileOverDataChannel,
    ],
  );

  const sendFiles = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files);
      if (list.length === 0) return;

      const dc = dcRef.current;
      const pc = pcRef.current;
      if (dc && pc && dc.readyState === "open" && !pendingTargetPeerRef.current) {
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
          const blob = await zip.generateAsync({
          type: "blob",
          compression: "STORE",
        });
          targetFile = new File([blob], "toolverse-files.zip", {
            type: "application/zip",
          });
        }

        setFile(targetFile);
        statusRef.current = "transferring";
        try {
          await streamFileOverDataChannel(dc, pc, targetFile);
        } catch (err) {
          setStatus("error");
          setError(err instanceof Error ? err.message : "Transfer failed.");
        }
        return;
      }

      await prepareAndSendFiles(list);
    },
    [prepareAndSendFiles, streamFileOverDataChannel],
  );

  const startReceivingRoom = useCallback(
    async (offerRoom: {
      roomId: string;
      fileName: string;
      fileSize: number;
      offer: RTCSessionDescriptionInit;
      senderIce: RTCIceCandidateInit[];
    }) => {
      const { roomId, offer, senderIce, fileName } = offerRoom;

      let fileWritable: FileSystemWritableFileStream | null = null;
      if (
        !isNative() &&
        typeof window !== "undefined" &&
        "showSaveFilePicker" in window
      ) {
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
            setStatus("idle");
            setStatusMessage("");
            return;
          }
          // Fallback to in-memory Blob save if picker fails or lacks user gesture
          fileWritable = null;
        }
      }

      writableRef.current = fileWritable;
      writeQueueRef.current = Promise.resolve();
      activeRoomRef.current = roomId;
      receivedChunksRef.current = [];
      rxBufferPartsRef.current = [];
      rxBufferBytesRef.current = 0;
      receivedBytesRef.current = 0;
      incomingMetaRef.current = null;
      setError("");
      setStatus("connecting");
      setStatusMessage("Connecting...");

    try {
      const iceServers = await fetchIceServers();
      const pc = new RTCPeerConnection({ iceServers });
      pcRef.current = pc;

      const iceTrickler = createIceTrickler(roomId, "receiver");

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          iceTrickler.addCandidate(event.candidate.toJSON());
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (statusRef.current === "completed") return;
        const state = pc.iceConnectionState;
        const dcOpen = dcRef.current?.readyState === "open";
        if (state === "checking") {
          if (!dcOpen) setStatusMessage("Checking direct peer route...");
          startIceCheckTimer(
            pc,
            "Direct peer connection timed out. Both devices may be on separate NAT/firewall networks without a TURN relay, or WebRTC may be blocked (e.g. Brave Shields / VPN). Try the same Wi-Fi network.",
          );
        } else if (state === "connected" || state === "completed") {
          clearIceCheckTimer();
          if (!dcOpen) setStatusMessage("Peer route established. Opening channel...");
        } else if (state === "disconnected") {
          if (!dcOpen) setStatusMessage("Peer route interrupted. Waiting to reconnect...");
          startIceCheckTimer(
            pc,
            "Peer connection was lost before transfer could finish.",
            true,
          );
        } else if (state === "failed") {
          clearIceCheckTimer();
          setStatus("error");
          setError("Direct connection failed (firewall/NAT or browser shield).");
        }
      };

      pc.onconnectionstatechange = () => {
        if (statusRef.current === "completed") return;
        if (pc.connectionState === "failed") {
          clearIceCheckTimer();
          setStatus("error");
          setError("Peer DTLS/connection failed. Please reset and try again.");
        }
      };

      pc.ondatachannel = (event) => {
        const dc = event.channel;
        dc.binaryType = "arraybuffer";
        dcRef.current = dc;

        dc.onerror = () => {
          if (statusRef.current === "completed") return;
          clearIceCheckTimer();
          setStatus("error");
          setError("Data channel error during transfer.");
        };

        dc.onopen = () => {
          clearIceCheckTimer();
          if (pollTimerRef.current) {
            clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          setStatus("waiting");
          setStatusMessage("Connected. Receiving metadata...");
        };

        const tuning = getTransferTuning();

        // Coalesce many small SCTP frames into multi-MB batches before writing to disk or Blob list
        const flushRxBuffer = () => {
          const parts = rxBufferPartsRef.current;
          if (parts.length === 0) return;
          rxBufferPartsRef.current = [];
          rxBufferBytesRef.current = 0;
          const batchBlob = new Blob(parts);
          if (writableRef.current) {
            const w = writableRef.current;
            writeQueueRef.current = writeQueueRef.current.then(() =>
              w.write(batchBlob),
            );
          } else {
            receivedChunksRef.current.push(batchBlob);
          }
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
                rxBufferPartsRef.current = [];
                rxBufferBytesRef.current = 0;
                receivedBytesRef.current = 0;
                setProgress(0);
                setTransferredBytes(0);
                setSpeedBps(0);
                setEtaSeconds(0);
                setReceivedUrl((prev) => {
                  if (prev) URL.revokeObjectURL(prev);
                  return "";
                });
                const startTime = performance.now();
                transferStartRef.current = startTime;
                lastRxUiUpdateRef.current = 0;
                lastSpeedSampleRef.current = { time: startTime, bytes: 0, bps: 0 };
                statusRef.current = "transferring";
                setStatus("transferring");
                setStatusMessage(parsed.name);
                return;
              }
              if (parsed.type === "done") {
                flushRxBuffer();
                const meta = incomingMetaRef.current;
                if (writableRef.current) {
                  const w = writableRef.current;
                  writableRef.current = null;
                  try {
                    await writeQueueRef.current;
                    await w.close();
                    setProgress(100);
                    setStatus("completed");
                    setStatusMessage("Saved directly to your device");
                    setPendingOfferRoom(null);
                  } catch (writeErr) {
                    setStatus("error");
                    setError(
                      writeErr instanceof Error
                        ? `Could not finish writing file: ${writeErr.message}`
                        : "Could not finish writing file to disk.",
                    );
                  }
                  return;
                }

                const blob = new Blob(receivedChunksRef.current, {
                  type: meta?.mime || "application/octet-stream",
                });
                receivedChunksRef.current = [];
                const blobUrl = URL.createObjectURL(blob);
                setReceivedUrl(blobUrl);
                setProgress(100);
                setStatus("completed");
                setStatusMessage("Received");
                setPendingOfferRoom(null);

                const fileName = meta?.name || "toolverse-file";
                if (isNative()) {
                  try {
                    await saveBlobNative(blob, fileName);
                    setStatusMessage("Saved to Downloads");
                    return;
                  } catch {
                    // fall back to anchor download
                  }
                }

                const a = document.createElement("a");
                a.href = blobUrl;
                a.download = fileName;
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
            rxBufferPartsRef.current.push(chunkBuffer);
            rxBufferBytesRef.current += chunkBuffer.byteLength;
            if (rxBufferBytesRef.current >= tuning.writeCoalesceBytes) {
              flushRxBuffer();
            }
            receivedBytesRef.current += chunkBuffer.byteLength;
            const total = incomingMetaRef.current?.size || 0;
            const now = performance.now();
            if (
              now - lastRxUiUpdateRef.current >= UI_UPDATE_INTERVAL_MS ||
              (total > 0 && receivedBytesRef.current >= total)
            ) {
              lastRxUiUpdateRef.current = now;
              const sample = lastSpeedSampleRef.current;
              const dt = (now - sample.time) / 1000;
              let bps = sample.bps;
              if (dt >= 0.35 || (total > 0 && receivedBytesRef.current >= total)) {
                const instant = dt > 0 ? (receivedBytesRef.current - sample.bytes) / dt : 0;
                bps = sample.bps > 0 ? sample.bps * 0.6 + instant * 0.4 : instant;
                lastSpeedSampleRef.current = {
                  time: now,
                  bytes: receivedBytesRef.current,
                  bps,
                };
              }
              const elapsedSec = Math.max(0.05, (now - transferStartRef.current) / 1000);
              const effectiveBps = bps > 0 ? bps : receivedBytesRef.current / elapsedSec;
              setTransferredBytes(receivedBytesRef.current);
              setSpeedBps(effectiveBps);
              if (total > 0) {
                setEtaSeconds(
                  effectiveBps > 0
                    ? Math.max(0, total - receivedBytesRef.current) / effectiveBps
                    : 0,
                );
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
          receiverIce: iceTrickler.snapshotInitial(),
        }),
      });
      if (!ansRes.ok) {
        throw new Error("Could not send answer to signaling server.");
      }
      iceTrickler.markReady();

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
  }, [clearIceCheckTimer, startIceCheckTimer]);

  const previewIncomingRoom = useCallback(
    async (rawCode: string) => {
      const targetRoom = normalizeRoomInput(rawCode);
      if (!targetRoom) {
        setError("Enter a valid server code or share link.");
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
      setStatusMessage(`Looking up server ${targetRoom}...`);

      try {
        const res = await fetchApi(`/api/p2p/room/${encodeURIComponent(targetRoom)}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          throw new Error("Server not found or expired. Make sure sender tab is open.");
        }
        const data = (await res.json()) as {
          roomId: string;
          offer: RTCSessionDescriptionInit | null;
          senderIce: RTCIceCandidateInit[];
          fileName: string;
          fileSize: number;
        };

        if (!data.offer) {
          throw new Error("Sender is still initializing the server. Try again.");
        }

        const offerRoom = {
          roomId: data.roomId,
          fileName: data.fileName || "file",
          fileSize: data.fileSize || 0,
          offer: data.offer,
          senderIce: Array.isArray(data.senderIce) ? data.senderIce : [],
        };
        setIncomingMeta({
          name: offerRoom.fileName,
          size: offerRoom.fileSize,
          mime: "application/octet-stream",
        });
        await startReceivingRoom(offerRoom);
      } catch (err) {
        setStatus("error");
        setError(err instanceof Error ? err.message : "Could not find server.");
      }
    },
    [cleanupRtc, receivedUrl, startReceivingRoom],
  );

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

  const startQrScanner = useCallback(async () => {
    if (isScanningQr) {
      stopQrScanner();
      return;
    }
    setError("");
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setError("Camera access is not supported in this browser.");
      return;
    }

    try {
      const [{ default: jsQR }, stream] = await Promise.all([
        import("jsqr"),
        navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        }),
      ]);

      scanStreamRef.current = stream;
      setIsScanningQr(true);

      // Wait a tick for <video> to mount
      await new Promise((r) => setTimeout(r, 60));
      const video = videoRef.current;
      if (!video) {
        stopQrScanner();
        return;
      }

      video.srcObject = stream;
      await video.play();

      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d", { willReadFrequently: true });

      scanTimerRef.current = setInterval(() => {
        if (!video || video.readyState < 2 || !ctx) return;
        const w = video.videoWidth;
        const h = video.videoHeight;
        if (!w || !h) return;
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        ctx.drawImage(video, 0, 0, w, h);
        const imageData = ctx.getImageData(0, 0, w, h);
        const result = jsQR(imageData.data, w, h, {
          inversionAttempts: "dontInvert",
        });
        if (result?.data) {
          const code = normalizeRoomInput(result.data);
          if (code) {
            stopQrScanner();
            setJoinCode(code);
            void previewIncomingRoom(code);
          }
        }
      }, 180);
    } catch (err) {
      stopQrScanner();
      setError(
        err instanceof Error
          ? err.message
          : "Could not open camera. Please allow camera permission.",
      );
    }
  }, [isScanningQr, previewIncomingRoom, stopQrScanner]);

  function resetAll() {
    stopQrScanner();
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
    setInvitedPeer(null);
    invitedPeerRef.current = null;
    pendingTargetPeerRef.current = null;
    setStatus("idle");
    setStatusMessage("");
    setError("");
  }

  function handleSaveAlias() {
    if (!identity) return;
    const saved = saveDeviceAlias(aliasDraft);
    setIdentity({ ...identity, alias: saved });
    setAliasDraft(saved);
    setEditingAlias(false);
  }

  function handleNearbyPeerClick(peer: NearbyPeer) {
    if (file && roomCode && status === "waiting") {
      setError("");
      void sendNearbyInvite(peer, roomCode, file);
      return;
    }
    pendingTargetPeerRef.current = peer;
    inputRef.current?.click();
  }

  function handleAcceptInvite(invite: NearbyInvite) {
    dismissedInvitesRef.current.add(invite.roomId);
    setIncomingInvites((prev) => prev.filter((i) => i.roomId !== invite.roomId));

    const current = identityRef.current;
    if (current) {
      void fetchApi(
        `/api/p2p/nearby/invite/${encodeURIComponent(invite.roomId)}/respond`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ peerId: current.peerId, action: "accept" }),
        },
      ).catch(() => {});
    }

    setRole("receive");
    setJoinCode(invite.roomId);
    void previewIncomingRoom(invite.roomId);
  }

  function handleDeclineInvite(invite: NearbyInvite) {
    dismissedInvitesRef.current.add(invite.roomId);
    setIncomingInvites((prev) => prev.filter((i) => i.roomId !== invite.roomId));

    const current = identityRef.current;
    if (current) {
      void fetchApi(
        `/api/p2p/nearby/invite/${encodeURIComponent(invite.roomId)}/respond`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ peerId: current.peerId, action: "decline" }),
        },
      ).catch(() => {});
    }
  }

  async function handleCopy(text: string) {
    if (!(await copyTextNative(text))) return;
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1500);
  }

  async function handleNativeShare() {
    if (!shareUrl || !navigator.share) return;
    try {
      await navigator.share({
        title: file ? `Receive ${file.name}` : "Toolverse File Share",
        text: `Server code: ${roomCode}`,
        url: shareUrl,
      });
    } catch {
      // cancelled
    }
  }

  return (
    <div className="mx-auto mt-8 max-w-3xl">
      <div className="overflow-hidden rounded-2xl border border-white/10 bg-slate-900/60 light:border-slate-200 light:bg-white">
        {/* LocalSend-style Header with Device Identity */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-3.5 light:border-slate-200">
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

          {identity && (
            <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:justify-end">
              {editingAlias ? (
                <form
                  className="flex items-center gap-1.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSaveAlias();
                  }}
                >
                  <input
                    type="text"
                    value={aliasDraft}
                    onChange={(e) => setAliasDraft(e.target.value)}
                    maxLength={32}
                    autoFocus
                    aria-label="Device name"
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        setAliasDraft(identity.alias);
                        setEditingAlias(false);
                      }
                    }}
                    className="w-36 rounded-lg border border-sky-400/50 bg-slate-950 px-2.5 py-1 text-xs text-white outline-none light:bg-white light:text-slate-900"
                  />
                  <button
                    type="submit"
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-sky-600 text-white hover:bg-sky-500"
                    aria-label="Save device name"
                  >
                    <Check className="h-3 w-3" />
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setAliasDraft(identity.alias);
                    setEditingAlias(true);
                  }}
                  title="Rename this device"
                  className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-xs text-slate-200 transition hover:border-sky-400/40 hover:bg-white/[0.08] light:border-slate-200 light:bg-slate-100 light:text-slate-700"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  <DeviceIcon
                    type={identity.deviceType}
                    className="h-3.5 w-3.5 text-sky-400 light:text-sky-600"
                  />
                  <span className="font-medium">{identity.alias}</span>
                  <Pencil className="h-3 w-3 text-slate-400" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Incoming Nearby Transfer Prompt (LocalSend Accept / Decline) */}
        {incomingInvites.length > 0 &&
          status !== "connecting" &&
          status !== "transferring" && (
            <div className="border-b border-sky-400/30 bg-sky-500/10 px-5 py-4 light:border-sky-300 light:bg-sky-50">
              {incomingInvites.slice(0, 1).map((invite) => (
                <div
                  key={invite.roomId}
                  className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-sky-400/30 bg-sky-500/20 text-sky-300 light:text-sky-700">
                      <DeviceIcon type={invite.fromDeviceType} className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-sky-300 light:text-sky-700">
                        {invite.fromAlias} wants to send you a file
                      </p>
                      <p className="truncate text-sm font-medium text-white light:text-slate-900">
                        {invite.fileName}{" "}
                        <span className="text-xs font-normal text-slate-300 light:text-slate-600">
                          · {formatFileSize(invite.fileSize)}
                        </span>
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleDeclineInvite(invite)}
                      className="inline-flex flex-1 items-center justify-center rounded-lg border border-white/15 bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:bg-red-500/20 hover:text-red-200 sm:flex-none light:border-slate-300 light:bg-white light:text-slate-700"
                    >
                      Decline
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAcceptInvite(invite)}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-500 sm:flex-none"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Accept
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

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
                    void sendFiles(e.target.files);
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
                        aria-label="Remove file"
                        title="Remove file"
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-red-500/30 bg-red-500/15 text-red-400 transition hover:border-red-500/50 hover:bg-red-500/25 hover:text-red-300 light:border-red-500/30 light:bg-red-50 light:text-red-600 light:hover:bg-red-100 light:hover:text-red-700"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {status !== "idle" && (
                      <div className="mt-4 border-t border-white/10 pt-3.5 light:border-slate-200">
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-300 light:text-slate-700">
                          <span className="inline-flex min-w-0 flex-1 items-center gap-2">
                            {(status === "preparing" ||
                              status === "initializing" ||
                              status === "waiting" ||
                              status === "connecting" ||
                              status === "transferring") && (
                              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-slate-400" />
                            )}
                            {status === "completed" && (
                              <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                            )}
                            <span className="truncate">{statusMessage}</span>
                          </span>
                          <span className="shrink-0 whitespace-nowrap font-mono tabular-nums text-slate-400">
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
                        <div className="mt-2 flex items-center justify-between text-[11px] tabular-nums text-slate-400">
                          <span>
                            {formatFileSize(transferredBytes)} / {formatFileSize(file.size)}
                          </span>
                          {status === "transferring" && (
                            <span>{formatEta(etaSeconds)}</span>
                          )}
                        </div>
                      </div>
                    )}

                    {status === "completed" && (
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
                            void sendFiles(e.dataTransfer.files);
                          }
                        }}
                        className={`mt-4 flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-dashed px-3.5 py-2.5 transition ${
                          isDragging
                            ? "border-sky-400 bg-sky-500/10"
                            : "border-white/15 bg-white/[0.02] hover:border-white/30 hover:bg-white/[0.04] light:border-slate-300 light:bg-white light:hover:bg-slate-100"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <FileUp className="h-4 w-4 shrink-0 text-sky-400" />
                          <span className="truncate text-xs text-slate-300 light:text-slate-700">
                            Drop files here or click to add more files
                          </span>
                        </div>
                        <span className="apple-pill-btn shrink-0 rounded-md px-3 py-1.5 text-xs font-semibold text-white shadow-sm shadow-sky-500/25">
                          Add files
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Share Details */}
                  {roomCode && (
                    <div className="grid gap-5 overflow-hidden rounded-xl border border-white/10 bg-slate-950/50 p-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-6 light:border-slate-200 light:bg-slate-50">
                      <div className="min-w-0 space-y-3.5">
                        <span className="block text-xs font-medium text-slate-400">
                          Share Code
                        </span>
                        <div className="rounded-lg border border-white/10 bg-slate-900 px-3 py-2.5 text-center font-mono text-xl font-semibold tracking-widest text-white light:border-slate-200 light:bg-white light:text-slate-900">
                          {roomCode}
                        </div>

                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                          <input
                            type="text"
                            readOnly
                            value={shareUrl}
                            className="w-full min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-xs text-slate-300 outline-none light:border-slate-200 light:bg-white light:text-slate-700"
                          />
                          <div className="flex shrink-0 gap-2">
                            <button
                              type="button"
                              onClick={() => void handleCopy(shareUrl)}
                              className="inline-flex flex-1 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-white px-3 py-2 text-xs font-medium text-slate-950 transition hover:bg-slate-200 sm:flex-none light:bg-slate-900 light:text-white"
                            >
                              {copiedLink ? (
                                <Check className="h-3.5 w-3.5" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                              {copiedLink ? "Copied" : "Copy Link"}
                            </button>
                            {canNativeShare && (
                              <button
                                type="button"
                                onClick={() => void handleNativeShare()}
                                title="Share"
                                className="inline-flex flex-1 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-white/5 sm:flex-none sm:px-2.5 light:border-slate-300 light:text-slate-700"
                              >
                                <Share2 className="h-3.5 w-3.5" />
                                <span className="sm:hidden">Share</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      {qrDataUrl && (
                        <div className="flex shrink-0 flex-col items-center justify-center gap-2 border-t border-white/10 pt-5 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-6 light:border-slate-200">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={qrDataUrl}
                            alt="QR code"
                            className="h-40 w-40 rounded-xl bg-white p-2 shadow-sm sm:h-36 sm:w-36"
                          />
                          <span className="text-xs font-medium text-slate-400">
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

              {/* Nearby Devices Radar (LocalSend-style zero-code same-Wi-Fi discovery) */}
              <div className="rounded-xl border border-white/10 bg-slate-950/40 p-4 light:border-slate-200 light:bg-slate-50">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Wifi className="h-4 w-4 text-emerald-400 light:text-emerald-600" />
                    <span className="text-xs font-semibold text-white light:text-slate-900">
                      Nearby Devices
                    </span>
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300 light:text-emerald-700">
                      Same Wi-Fi
                    </span>
                  </div>
                  {nearbyAvailable !== false && (
                    <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                  )}
                </div>

                {nearbyAvailable === false ? (
                  <p className="text-xs text-slate-400 light:text-slate-600">
                    Same-network discovery is unavailable on this backend yet — use the Share Code or QR code above.
                  </p>
                ) : nearbyPeers.length === 0 ? (
                  <p className="text-xs leading-5 text-slate-400 light:text-slate-600">
                    Scanning your Wi-Fi… Open{" "}
                    <span className="font-mono text-slate-300 light:text-slate-800">
                      toolversee.site/file-share
                    </span>{" "}
                    on your phone or laptop on the same network for one-tap sending.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    {nearbyPeers.map((peer) => {
                      const isInvited =
                        invitedPeer?.peerId === peer.peerId && status === "waiting";
                      return (
                        <button
                          key={peer.peerId}
                          type="button"
                          onClick={() => handleNearbyPeerClick(peer)}
                          disabled={status === "preparing" || status === "initializing"}
                          className={`group flex flex-col items-center justify-center gap-1.5 rounded-xl border p-3 text-center transition disabled:opacity-50 ${
                            isInvited
                              ? "border-sky-400/60 bg-sky-500/15 text-sky-200 light:border-sky-500 light:bg-sky-50 light:text-sky-800"
                              : "border-white/10 bg-white/[0.03] text-slate-200 hover:border-emerald-400/50 hover:bg-emerald-500/10 light:border-slate-200 light:bg-white light:text-slate-800 light:hover:border-emerald-400"
                          }`}
                        >
                          <div
                            className={`flex h-10 w-10 items-center justify-center rounded-full border transition ${
                              isInvited
                                ? "border-sky-400/40 bg-sky-500/20 text-sky-300"
                                : "border-white/10 bg-white/5 text-emerald-300 group-hover:scale-105 light:border-slate-200 light:bg-emerald-50 light:text-emerald-600"
                            }`}
                          >
                            {isInvited ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <DeviceIcon type={peer.deviceType} className="h-5 w-5" />
                            )}
                          </div>
                          <span className="max-w-full truncate text-xs font-semibold">
                            {peer.alias}
                          </span>
                          <span className="text-[10px] capitalize text-slate-400 light:text-slate-500">
                            {isInvited
                              ? "Waiting…"
                              : file && roomCode && status === "waiting"
                                ? "Tap to send"
                                : peer.deviceType}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {role === "receive" && (
            <div className="space-y-4">
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="flex flex-1 gap-2">
                  <input
                    type="text"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void previewIncomingRoom(joinCode);
                    }}
                    placeholder="Enter share code (e.g. tv-a7k9m2) or paste link"
                    className="w-full min-w-0 rounded-lg border border-white/10 bg-slate-950/60 px-3.5 py-2.5 text-sm text-white outline-none focus:border-white/30 light:border-slate-300 light:bg-white light:text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => void startQrScanner()}
                    disabled={status === "connecting" || status === "transferring"}
                    aria-label={isScanningQr ? "Close QR scanner" : "Scan QR code"}
                    className="inline-flex shrink-0 items-center justify-center rounded-lg border border-white/15 bg-white/5 px-3 py-2.5 text-slate-200 transition hover:bg-white/10 disabled:opacity-50 sm:hidden light:border-slate-300 light:bg-slate-100 light:text-slate-800"
                  >
                    {isScanningQr ? (
                      <X className="h-4 w-4" />
                    ) : (
                      <Camera className="h-4 w-4" />
                    )}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void previewIncomingRoom(joinCode)}
                  disabled={status === "connecting" || status === "transferring"}
                  className="apple-pill-btn inline-flex w-full shrink-0 items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-sky-500/25 transition hover:shadow-sky-500/40 hover:brightness-110 disabled:opacity-50 sm:w-auto"
                >
                  <ArrowDownToLine className="h-4 w-4" />
                  Connect
                </button>
              </div>

              {isScanningQr && (
                <div className="overflow-hidden rounded-xl border border-white/15 bg-black p-2">
                  <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-slate-950">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      className="h-full w-full object-cover"
                    />
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <div className="h-40 w-40 rounded-xl border-2 border-white/70 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
                    </div>
                  </div>
                  <p className="mt-2 text-center text-xs text-slate-400">
                    Point your camera at the sender&apos;s QR code
                  </p>
                </div>
              )}

              {status !== "idle" && (
                <div className="overflow-hidden rounded-xl border border-white/10 bg-slate-950/50 p-4 light:border-slate-200 light:bg-slate-50">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-300 light:text-slate-700">
                    <span className="inline-flex min-w-0 flex-1 items-center gap-2">
                      {(status === "initializing" ||
                        status === "connecting" ||
                        status === "waiting" ||
                        status === "transferring") && (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-slate-400" />
                      )}
                      {status === "completed" && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      )}
                      <span className="truncate">{statusMessage}</span>
                    </span>
                    <span className="shrink-0 whitespace-nowrap font-mono tabular-nums text-slate-400">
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
                    <div className="mt-2 flex items-center justify-between text-[11px] tabular-nums text-slate-400">
                      <span>
                        {formatFileSize(transferredBytes)} /{" "}
                        {formatFileSize(incomingMeta.size)}
                      </span>
                      {status === "transferring" && (
                        <span>{formatEta(etaSeconds)}</span>
                      )}
                    </div>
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
