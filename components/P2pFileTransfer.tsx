"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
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
import type { PluginListenerHandle } from "@capacitor/core";
import {
  consumeSharedInboxFiles,
  copyTextNative,
  isNative,
  saveBlobNative,
  ToolverseLanTransfer,
  ToolverseShareTarget,
  type LanReceiveServerInfo,
} from "@/lib/capacitor";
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
const UI_UPDATE_INTERVAL_MS = 250;
const ICE_CHECK_TIMEOUT_MS = 20_000;
const ROOM_PREFIX = "tv-";
const PARALLEL_RTC_LANES = 3; // 1 primary + 2 parallel RTCPeerConnections
const PARALLEL_MIN_FILE_SIZE = 2 * 1024 * 1024; // 2 MB
const LANE_HEADER_BYTES = 8; // 8-byte float64 byte offset header

function getTransferTuning() {
  const mobile =
    isNative() ||
    (typeof navigator !== "undefined" &&
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent));
  if (mobile) {
    return {
      readBlockSize: 8 * 1024 * 1024, // 8 MB double-buffered disk read
      maxBufferedAmount: 8 * 1024 * 1024, // 8 MB in-flight SCTP window
      lowBufferThreshold: 4 * 1024 * 1024, // 4 MB resume mark (bursts 4 MB synchronously)
      writeCoalesceBytes: 4 * 1024 * 1024, // 4 MB coalesced disk writes
    };
  }
  return {
    readBlockSize: 16 * 1024 * 1024, // 16 MB double-buffered disk read
    maxBufferedAmount: 12 * 1024 * 1024, // 12 MB in-flight SCTP window (keeps high-RTT pipes full)
    lowBufferThreshold: 6 * 1024 * 1024, // 6 MB resume mark (bursts 6 MB synchronously)
    writeCoalesceBytes: 8 * 1024 * 1024, // 8 MB coalesced disk/Blob writes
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
  parallel?: boolean;
};

type DoneMessage = {
  type: "done";
};

type ParallelControlMessage =
  | { type: "par-ack" }
  | { type: "par-offer"; lane: number; offer: RTCSessionDescriptionInit }
  | { type: "par-answer"; lane: number; answer: RTCSessionDescriptionInit }
  | { type: "par-ice"; lane: number; candidate: RTCIceCandidateInit };

type LanControlMessage =
  | { type: "lan-ready"; url: string; token: string }
  | { type: "lan-unavailable" }
  | { type: "lan-fallback" };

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
  const canNativeShare = useSyncExternalStore(
    () => () => {},
    () => typeof navigator !== "undefined" && typeof navigator.share === "function",
    () => false,
  );

  // Receiver state
  const [joinCode, setJoinCode] = useState("");
  const [incomingMeta, setIncomingMeta] = useState<{
    name: string;
    size: number;
    mime: string;
  } | null>(null);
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
  const parallelPcsRef = useRef<RTCPeerConnection[]>([]);
  const parallelDcsRef = useRef<RTCDataChannel[]>([]);
  const lanListenersRef = useRef<PluginListenerHandle[]>([]);
  const activeLanXhrRef = useRef<XMLHttpRequest | null>(null);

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
    for (const pdc of parallelDcsRef.current) {
      try {
        pdc.close();
      } catch {
        // ignore
      }
    }
    parallelDcsRef.current = [];
    for (const ppc of parallelPcsRef.current) {
      try {
        ppc.close();
      } catch {
        // ignore
      }
    }
    parallelPcsRef.current = [];
    if (writableRef.current) {
      const w = writableRef.current;
      writableRef.current = null;
      void w.abort().catch(() => {});
    }
    if (activeLanXhrRef.current) {
      try {
        activeLanXhrRef.current.abort();
      } catch {
        // ignore
      }
      activeLanXhrRef.current = null;
    }
    if (lanListenersRef.current.length > 0) {
      const handles = lanListenersRef.current;
      lanListenersRef.current = [];
      for (const h of handles) {
        void h.remove().catch(() => {});
      }
    }
    if (isNative()) {
      void ToolverseLanTransfer.stopReceiveServer().catch(() => {});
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
        ...(selectedFile.size >= PARALLEL_MIN_FILE_SIZE ? { parallel: true } : {}),
      };
      dc.send(JSON.stringify(meta));

      const total = selectedFile.size;
      dc.bufferedAmountLowThreshold = tuning.lowBufferThreshold;

      // Check if receiver supports parallel RTCPeerConnections for >= 2 MB files
      let useParallel = false;
      if (selectedFile.size >= PARALLEL_MIN_FILE_SIZE) {
        useParallel = await new Promise<boolean>((resolve) => {
          let settled = false;
          const finish = (ok: boolean) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            dc.removeEventListener("message", onAck);
            dc.removeEventListener("close", onClose);
            resolve(ok);
          };
          const onAck = (ev: MessageEvent) => {
            if (typeof ev.data !== "string") return;
            try {
              const msg = JSON.parse(ev.data) as ParallelControlMessage;
              if (msg.type === "par-ack") finish(true);
            } catch {
              // ignore
            }
          };
          const onClose = () => finish(false);
          const timer = setTimeout(() => finish(false), 250);
          dc.addEventListener("message", onAck);
          dc.addEventListener("close", onClose);
        });
      }

      if (useParallel) {
        const blockSize = Math.min(tuning.readBlockSize, 8 * 1024 * 1024);
        let nextReadOffset = 0;
        let sentOffset = 0;
        let lastUiUpdate = 0;
        const activePromises: Promise<void>[] = [];

        const updateSendUi = (bytesAdded: number) => {
          sentOffset += bytesAdded;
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
        };

        const pumpLane = async (laneDc: RTCDataChannel, lanePc: RTCPeerConnection) => {
          laneDc.bufferedAmountLowThreshold = tuning.lowBufferThreshold;
          const sctpMax = lanePc.sctp?.maxMessageSize ?? 0;
          let laneChunkSize =
            sctpMax >= MAX_CHUNK_SIZE
              ? MAX_CHUNK_SIZE
              : sctpMax >= 128 * 1024
                ? 128 * 1024
                : DEFAULT_CHUNK_SIZE;

          const waitLaneDrain = () =>
            new Promise<void>((resolve, reject) => {
              if (laneDc.readyState !== "open") {
                reject(new Error("Lane closed"));
                return;
              }
              if (laneDc.bufferedAmount <= tuning.lowBufferThreshold) {
                resolve();
                return;
              }
              const onLow = () => {
                cleanup();
                resolve();
              };
              const onClose = () => {
                cleanup();
                reject(new Error("Lane closed"));
              };
              const timer = setTimeout(() => {
                cleanup();
                resolve();
              }, 100);
              const cleanup = () => {
                clearTimeout(timer);
                laneDc.removeEventListener("bufferedamountlow", onLow);
                laneDc.removeEventListener("close", onClose);
              };
              laneDc.addEventListener("bufferedamountlow", onLow, { once: true });
              laneDc.addEventListener("close", onClose, { once: true });
            });

          while (nextReadOffset < total && laneDc.readyState === "open") {
            const start = nextReadOffset;
            const end = Math.min(total, start + blockSize);
            nextReadOffset = end;

            const blockBuffer = await selectedFile.slice(start, end).arrayBuffer();
            const blockBytes = new Uint8Array(blockBuffer);

            for (let pos = 0; pos < blockBytes.byteLength; ) {
              if (laneDc.readyState !== "open") return;
              const maxPayload = laneChunkSize - LANE_HEADER_BYTES;
              const sliceEnd = Math.min(blockBytes.byteLength, pos + maxPayload);
              const payload = blockBytes.subarray(pos, sliceEnd);

              const framed = new Uint8Array(LANE_HEADER_BYTES + payload.byteLength);
              new DataView(framed.buffer).setFloat64(0, start + pos, true);
              framed.set(payload, LANE_HEADER_BYTES);

              if (laneDc.bufferedAmount > tuning.maxBufferedAmount) {
                await waitLaneDrain();
              }
              try {
                laneDc.send(framed);
              } catch {
                if (laneDc.bufferedAmount > 0) {
                  await waitLaneDrain();
                  laneDc.send(framed);
                } else if (framed.byteLength > DEFAULT_CHUNK_SIZE) {
                  laneChunkSize = DEFAULT_CHUNK_SIZE;
                  const smallMax = DEFAULT_CHUNK_SIZE - LANE_HEADER_BYTES;
                  for (let sub = pos; sub < sliceEnd; sub += smallMax) {
                    const subEnd = Math.min(sliceEnd, sub + smallMax);
                    const subPayload = blockBytes.subarray(sub, subEnd);
                    const subFramed = new Uint8Array(
                      LANE_HEADER_BYTES + subPayload.byteLength,
                    );
                    new DataView(subFramed.buffer).setFloat64(0, start + sub, true);
                    subFramed.set(subPayload, LANE_HEADER_BYTES);
                    if (laneDc.bufferedAmount > tuning.maxBufferedAmount) {
                      await waitLaneDrain();
                    }
                    laneDc.send(subFramed);
                  }
                } else {
                  await new Promise((r) => setTimeout(r, 15));
                  if (laneDc.readyState !== "open") return;
                  laneDc.send(framed);
                }
              }

              const sentNow = sliceEnd - pos;
              pos = sliceEnd;
              updateSendUi(sentNow);
            }
          }
        };

        // Start primary lane immediately
        activePromises.push(pumpLane(dc, pc));

        // Spin up extra parallel RTCPeerConnections via dc0 signaling
        const iceServers = pc.getConfiguration().iceServers ?? getIceServers();
        const extraLanes = new Map<number, RTCPeerConnection>();
        const onParControl = async (ev: MessageEvent) => {
          if (typeof ev.data !== "string") return;
          try {
            const msg = JSON.parse(ev.data) as ParallelControlMessage;
            if (msg.type === "par-ack") return;
            const lanePc = extraLanes.get(msg.lane);
            if (!lanePc) return;
            if (msg.type === "par-answer") {
              await lanePc.setRemoteDescription(new RTCSessionDescription(msg.answer));
            } else if (msg.type === "par-ice") {
              await lanePc.addIceCandidate(new RTCIceCandidate(msg.candidate));
            }
          } catch {
            // ignore
          }
        };
        dc.addEventListener("message", onParControl);

        for (let lane = 1; lane < PARALLEL_RTC_LANES; lane++) {
          if (nextReadOffset >= total) break;
          try {
            const lanePc = new RTCPeerConnection({ iceServers });
            extraLanes.set(lane, lanePc);
            parallelPcsRef.current.push(lanePc);
            const laneDc = lanePc.createDataChannel(`toolverse-lane-${lane}`, {
              ordered: true,
            });
            laneDc.binaryType = "arraybuffer";
            parallelDcsRef.current.push(laneDc);

            lanePc.onicecandidate = (iceEv) => {
              if (iceEv.candidate && dc.readyState === "open") {
                try {
                  dc.send(
                    JSON.stringify({
                      type: "par-ice",
                      lane,
                      candidate: iceEv.candidate.toJSON(),
                    } satisfies ParallelControlMessage),
                  );
                } catch {
                  // ignore
                }
              }
            };

            laneDc.onopen = () => {
              if (nextReadOffset < total && statusRef.current === "transferring") {
                const p = pumpLane(laneDc, lanePc).catch(() => {});
                activePromises.push(p);
              }
            };

            const offer = await lanePc.createOffer();
            await lanePc.setLocalDescription(offer);
            if (dc.readyState === "open") {
              dc.send(
                JSON.stringify({
                  type: "par-offer",
                  lane,
                  offer,
                } satisfies ParallelControlMessage),
              );
            }
          } catch {
            // Extra lane failed; primary lane continues seamlessly
          }
        }

        // Wait until all active lanes finish (including dynamically joined lanes)
        let prevCount = 0;
        while (prevCount < activePromises.length) {
          prevCount = activePromises.length;
          await Promise.all(activePromises);
        }
        dc.removeEventListener("message", onParControl);

        const doneMsg: DoneMessage = { type: "done" };
        dc.send(JSON.stringify(doneMsg));
        setProgress(100);
        setStatus("completed");
        setStatusMessage("Sent");
        return;
      }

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
          }, 100);
          const cleanup = () => {
            clearTimeout(timer);
            dc.removeEventListener("bufferedamountlow", onLow);
            dc.removeEventListener("close", onClose);
          };
          dc.addEventListener("bufferedamountlow", onLow, { once: true });
          dc.addEventListener("close", onClose, { once: true });
        });

      const sendChunk = async (bytes: Uint8Array<ArrayBuffer>) => {
        if (dc.readyState !== "open") {
          throw new Error("Connection closed during transfer.");
        }
        while (dc.bufferedAmount > tuning.maxBufferedAmount) {
          await waitForBufferDrain();
        }
        try {
          dc.send(bytes);
        } catch {
          // If buffer was momentarily full, wait for drain and retry at current chunkSize
          if (dc.bufferedAmount > 0) {
            await waitForBufferDrain();
            if (dc.readyState !== "open") {
              throw new Error("Connection closed during transfer.");
            }
            try {
              dc.send(bytes);
              return;
            } catch {
              // fall through to size check
            }
          }
          // Only downgrade chunkSize if peer/SCTP rejected a >64 KB frame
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
          const end = Math.min(blockBytes.byteLength, pos + chunkSize);
          const slice = blockBytes.subarray(pos, end);
          // Synchronous fast-path: avoid async/Promise overhead when buffer has headroom
          if (dc.bufferedAmount <= tuning.maxBufferedAmount) {
            try {
              dc.send(slice);
            } catch {
              await sendChunk(slice);
            }
          } else {
            await sendChunk(slice);
          }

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

  const trySendViaLanHttp = useCallback(
    async (dc: RTCDataChannel, selectedFile: File): Promise<boolean> => {
      if (!isNative() || dc.readyState !== "open") return false;

      // Wait briefly for receiver to advertise a native LAN HTTP/TCP endpoint
      const lanTarget = await new Promise<{ url: string; token: string } | null>(
        (resolve) => {
          let settled = false;
          const finish = (val: { url: string; token: string } | null) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            dc.removeEventListener("message", onMsg);
            dc.removeEventListener("close", onClose);
            resolve(val);
          };
          const onMsg = (ev: MessageEvent) => {
            if (typeof ev.data !== "string") return;
            try {
              const msg = JSON.parse(ev.data) as LanControlMessage;
              if (msg.type === "lan-ready" && msg.url && msg.token) {
                finish({ url: msg.url, token: msg.token });
              } else if (msg.type === "lan-unavailable") {
                finish(null);
              }
            } catch {
              // ignore
            }
          };
          const onClose = () => finish(null);
          const timer = setTimeout(() => finish(null), 800);
          dc.addEventListener("message", onMsg);
          dc.addEventListener("close", onClose);
        },
      );

      if (!lanTarget || dc.readyState !== "open") return false;

      // Notify receiver of metadata before streaming raw bytes over TCP/HTTP
      try {
        const meta: MetaMessage = {
          type: "meta",
          name: selectedFile.name,
          size: selectedFile.size,
          mime: selectedFile.type || "application/octet-stream",
        };
        dc.send(JSON.stringify(meta));
      } catch {
        // ignore
      }

      const total = selectedFile.size;
      setStatus("transferring");
      setStatusMessage("Sending via LAN...");
      setProgress(0);
      setTransferredBytes(0);
      setSpeedBps(0);
      setEtaSeconds(0);
      const startTime = performance.now();
      transferStartRef.current = startTime;
      lastSpeedSampleRef.current = { time: startTime, bytes: 0, bps: 0 };
      let lastUiUpdate = 0;

      const sentOverLan = await new Promise<boolean>((resolve) => {
        const xhr = new XMLHttpRequest();
        activeLanXhrRef.current = xhr;
        let gotProgress = false;
        let settled = false;

        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          clearTimeout(connectTimer);
          if (activeLanXhrRef.current === xhr) {
            activeLanXhrRef.current = null;
          }
          resolve(ok);
        };

        // If no bytes flow within 2.5s (e.g. different subnets or AP isolation), fall back to WebRTC
        const connectTimer = setTimeout(() => {
          if (!gotProgress) {
            try {
              xhr.abort();
            } catch {
              // ignore
            }
            finish(false);
          }
        }, 2500);

        xhr.upload.onprogress = (ev) => {
          if (ev.loaded > 0) {
            gotProgress = true;
            clearTimeout(connectTimer);
          }
          const now = performance.now();
          if (now - lastUiUpdate >= UI_UPDATE_INTERVAL_MS || ev.loaded >= total) {
            lastUiUpdate = now;
            const sample = lastSpeedSampleRef.current;
            const dt = (now - sample.time) / 1000;
            let bps = sample.bps;
            if (dt >= 0.35 || ev.loaded >= total) {
              const instant = dt > 0 ? (ev.loaded - sample.bytes) / dt : 0;
              bps = sample.bps > 0 ? sample.bps * 0.6 + instant * 0.4 : instant;
              lastSpeedSampleRef.current = { time: now, bytes: ev.loaded, bps };
            }
            const elapsedSec = Math.max(0.05, (now - transferStartRef.current) / 1000);
            const effectiveBps = bps > 0 ? bps : ev.loaded / elapsedSec;
            setTransferredBytes(ev.loaded);
            setSpeedBps(effectiveBps);
            setEtaSeconds(
              effectiveBps > 0 ? Math.max(0, total - ev.loaded) / effectiveBps : 0,
            );
            setProgress(
              total > 0 ? Math.min(100, Math.round((ev.loaded / total) * 100)) : 100,
            );
          }
        };

        xhr.onload = () => {
          finish(xhr.status >= 200 && xhr.status < 300);
        };
        xhr.onerror = () => finish(false);
        xhr.onabort = () => finish(false);
        xhr.ontimeout = () => finish(false);

        xhr.open("POST", lanTarget.url, true);
        xhr.setRequestHeader("X-Lan-Token", lanTarget.token);
        xhr.setRequestHeader("X-File-Name", encodeURIComponent(selectedFile.name));
        xhr.setRequestHeader("X-File-Size", String(selectedFile.size));
        xhr.setRequestHeader("Content-Type", "application/octet-stream");
        xhr.send(selectedFile);
      });

      if (sentOverLan) {
        setTransferredBytes(total);
        setProgress(100);
        setStatus("completed");
        setStatusMessage("Sent via LAN");
        return true;
      }

      if (dc.readyState === "open") {
        try {
          dc.send(JSON.stringify({ type: "lan-fallback" } satisfies LanControlMessage));
        } catch {
          // ignore
        }
      }
      return false;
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
          void (async () => {
            try {
              const sentLan = await trySendViaLanHttp(dc, targetFile);
              if (!sentLan) {
                await streamFileOverDataChannel(dc, pc, targetFile);
              }
            } catch (err) {
              setStatus("error");
              setError(err instanceof Error ? err.message : "Transfer failed.");
            }
          })();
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
      trySendViaLanHttp,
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
      const { roomId, offer, senderIce, fileName, fileSize } = offerRoom;

      let lanServerPromise: Promise<LanReceiveServerInfo | null> | null = null;
      if (isNative()) {
        lanServerPromise = ToolverseLanTransfer.startReceiveServer({
          fileName,
          fileSize,
        }).catch(() => null);

        const cleanupLanListeners = () => {
          const handles = lanListenersRef.current;
          lanListenersRef.current = [];
          for (const h of handles) {
            void h.remove().catch(() => {});
          }
        };

        void Promise.all([
          ToolverseLanTransfer.addListener("lanProgress", ({ bytesReceived, totalBytes }) => {
            const total = totalBytes || incomingMetaRef.current?.size || fileSize || 0;
            const now = performance.now();
            if (statusRef.current !== "transferring") {
              statusRef.current = "transferring";
              transferStartRef.current = now;
              lastSpeedSampleRef.current = { time: now, bytes: 0, bps: 0 };
              setStatus("transferring");
              setStatusMessage(incomingMetaRef.current?.name || fileName);
            }
            const sample = lastSpeedSampleRef.current;
            const dt = (now - sample.time) / 1000;
            let bps = sample.bps;
            if (dt >= 0.35 || (total > 0 && bytesReceived >= total)) {
              const instant = dt > 0 ? (bytesReceived - sample.bytes) / dt : 0;
              bps = sample.bps > 0 ? sample.bps * 0.6 + instant * 0.4 : instant;
              lastSpeedSampleRef.current = { time: now, bytes: bytesReceived, bps };
            }
            const elapsedSec = Math.max(0.05, (now - transferStartRef.current) / 1000);
            const effectiveBps = bps > 0 ? bps : bytesReceived / elapsedSec;
            setTransferredBytes(bytesReceived);
            setSpeedBps(effectiveBps);
            if (total > 0) {
              setEtaSeconds(
                effectiveBps > 0 ? Math.max(0, total - bytesReceived) / effectiveBps : 0,
              );
              setProgress(Math.min(100, Math.round((bytesReceived / total) * 100)));
            }
          }),
          ToolverseLanTransfer.addListener("lanComplete", ({ bytesReceived }) => {
            cleanupLanListeners();
            setTransferredBytes(bytesReceived);
            setProgress(100);
            setStatus("completed");
            setStatusMessage("Saved to Downloads (LAN)");
          }),
          ToolverseLanTransfer.addListener("lanError", () => {
            // Sender will automatically fall back to WebRTC on lan-fallback
            cleanupLanListeners();
          }),
        ]).then((handles) => {
          lanListenersRef.current.push(...handles);
        });
      }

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
      if (activeLanXhrRef.current) {
      try {
        activeLanXhrRef.current.abort();
      } catch {
        // ignore
      }
      activeLanXhrRef.current = null;
    }
    if (lanListenersRef.current.length > 0) {
      const handles = lanListenersRef.current;
      lanListenersRef.current = [];
      for (const h of handles) {
        void h.remove().catch(() => {});
      }
    }
    if (isNative()) {
      void ToolverseLanTransfer.stopReceiveServer().catch(() => {});
    }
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
          if (!isNative()) {
            try {
              dc.send(JSON.stringify({ type: "lan-unavailable" } satisfies LanControlMessage));
            } catch {
              // ignore
            }
          } else {
            void (async () => {
              const info = lanServerPromise ? await lanServerPromise : null;
              if (dc.readyState !== "open") return;
              try {
                if (info?.url && info?.token) {
                  dc.send(
                    JSON.stringify({
                      type: "lan-ready",
                      url: info.url,
                      token: info.token,
                    } satisfies LanControlMessage),
                  );
                } else {
                  dc.send(
                    JSON.stringify({ type: "lan-unavailable" } satisfies LanControlMessage),
                  );
                }
              } catch {
                // ignore
              }
            })();
          }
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

        let parallelMode = false;
        let parallelDonePending = false;
        let parallelFinalized = false;
        const parallelBlobParts: { offset: number; blob: Blob }[] = [];
        const laneBuffers = new Map<
          number,
          {
            startOffset: number;
            expectedNextOffset: number;
            parts: ArrayBuffer[];
            bytes: number;
          }
        >();
        const extraLanePcs = new Map<number, RTCPeerConnection>();
        const pendingLaneIce = new Map<number, RTCIceCandidateInit[]>();

        const flushLaneBuffer = (laneId: number) => {
          const buf = laneBuffers.get(laneId);
          if (!buf || buf.parts.length === 0) return;
          const batchBlob = new Blob(buf.parts);
          const pos = buf.startOffset;
          laneBuffers.delete(laneId);
          if (writableRef.current) {
            const w = writableRef.current;
            writeQueueRef.current = writeQueueRef.current.then(() =>
              w.write({ type: "write", position: pos, data: batchBlob }),
            );
          } else {
            parallelBlobParts.push({ offset: pos, blob: batchBlob });
          }
        };

        const finalizeParallelReceive = async () => {
          if (parallelFinalized) return;
          parallelFinalized = true;
          for (const laneId of Array.from(laneBuffers.keys())) {
            flushLaneBuffer(laneId);
          }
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

          parallelBlobParts.sort((a, b) => a.offset - b.offset);
          const blob = new Blob(
            parallelBlobParts.map((p) => p.blob),
            { type: meta?.mime || "application/octet-stream" },
          );
          parallelBlobParts.length = 0;
          setProgress(100);
          setStatus("completed");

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

          const blobUrl = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = blobUrl;
          a.download = fileName;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
          setStatusMessage("Saved to your device");
        };

        const updateRxUi = (bytesDelta: number) => {
          receivedBytesRef.current += bytesDelta;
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
        };

        const handleParallelFrame = (laneId: number, buf: ArrayBuffer) => {
          if (buf.byteLength < LANE_HEADER_BYTES) return;
          const offset = new DataView(buf).getFloat64(0, true);
          const payload = buf.slice(LANE_HEADER_BYTES);
          const existing = laneBuffers.get(laneId);
          if (existing && existing.expectedNextOffset === offset) {
            existing.parts.push(payload);
            existing.expectedNextOffset += payload.byteLength;
            existing.bytes += payload.byteLength;
            if (existing.bytes >= tuning.writeCoalesceBytes) {
              flushLaneBuffer(laneId);
            }
          } else {
            if (existing) flushLaneBuffer(laneId);
            laneBuffers.set(laneId, {
              startOffset: offset,
              expectedNextOffset: offset + payload.byteLength,
              parts: [payload],
              bytes: payload.byteLength,
            });
          }
          updateRxUi(payload.byteLength);
          const total = incomingMetaRef.current?.size || 0;
          if (parallelDonePending && receivedBytesRef.current >= total) {
            void finalizeParallelReceive();
          }
        };

        dc.onmessage = async (msgEvent) => {
          const raw = msgEvent.data;
          if (typeof raw === "string") {
            try {
              const parsed = JSON.parse(raw) as
                | MetaMessage
                | DoneMessage
                | LanControlMessage
                | ParallelControlMessage;
              if (parsed.type === "lan-fallback") {
                if (isNative()) {
                  void ToolverseLanTransfer.stopReceiveServer().catch(() => {});
                }
                return;
              }
              if (parsed.type === "par-offer") {
                const lane = parsed.lane;
                const lanePc = new RTCPeerConnection({ iceServers });
                extraLanePcs.set(lane, lanePc);
                parallelPcsRef.current.push(lanePc);

                lanePc.onicecandidate = (iceEv) => {
                  if (iceEv.candidate && dc.readyState === "open") {
                    try {
                      dc.send(
                        JSON.stringify({
                          type: "par-ice",
                          lane,
                          candidate: iceEv.candidate.toJSON(),
                        } satisfies ParallelControlMessage),
                      );
                    } catch {
                      // ignore
                    }
                  }
                };

                lanePc.ondatachannel = (laneEv) => {
                  const laneDc = laneEv.channel;
                  laneDc.binaryType = "arraybuffer";
                  parallelDcsRef.current.push(laneDc);
                  laneDc.onmessage = async (ev) => {
                    let frameBuf: ArrayBuffer | null = null;
                    if (ev.data instanceof ArrayBuffer) {
                      frameBuf = ev.data;
                    } else if (ev.data instanceof Blob) {
                      frameBuf = await ev.data.arrayBuffer();
                    } else if (ArrayBuffer.isView(ev.data)) {
                      const v = ev.data as ArrayBufferView;
                      const copy = new Uint8Array(v.byteLength);
                      copy.set(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
                      frameBuf = copy.buffer;
                    }
                    if (frameBuf) {
                      handleParallelFrame(lane, frameBuf);
                    }
                  };
                };

                await lanePc.setRemoteDescription(new RTCSessionDescription(parsed.offer));
                const queued = pendingLaneIce.get(lane) ?? [];
                pendingLaneIce.delete(lane);
                for (const c of queued) {
                  try {
                    await lanePc.addIceCandidate(new RTCIceCandidate(c));
                  } catch {
                    // ignore
                  }
                }
                const answer = await lanePc.createAnswer();
                await lanePc.setLocalDescription(answer);
                if (dc.readyState === "open") {
                  dc.send(
                    JSON.stringify({
                      type: "par-answer",
                      lane,
                      answer,
                    } satisfies ParallelControlMessage),
                  );
                }
                return;
              }
              if (parsed.type === "par-ice") {
                const lanePc = extraLanePcs.get(parsed.lane);
                if (lanePc && lanePc.remoteDescription) {
                  try {
                    await lanePc.addIceCandidate(new RTCIceCandidate(parsed.candidate));
                  } catch {
                    // ignore
                  }
                } else {
                  const list = pendingLaneIce.get(parsed.lane) ?? [];
                  list.push(parsed.candidate);
                  pendingLaneIce.set(parsed.lane, list);
                }
                return;
              }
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
                parallelMode = Boolean(parsed.parallel);
                parallelDonePending = false;
                parallelFinalized = false;
                parallelBlobParts.length = 0;
                laneBuffers.clear();
                setProgress(0);
                setTransferredBytes(0);
                setSpeedBps(0);
                setEtaSeconds(0);
                const startTime = performance.now();
                transferStartRef.current = startTime;
                lastRxUiUpdateRef.current = 0;
                lastSpeedSampleRef.current = { time: startTime, bytes: 0, bps: 0 };
                statusRef.current = "transferring";
                setStatus("transferring");
                setStatusMessage(parsed.name);
                if (parallelMode && dc.readyState === "open") {
                  try {
                    dc.send(
                      JSON.stringify({ type: "par-ack" } satisfies ParallelControlMessage),
                    );
                  } catch {
                    // ignore
                  }
                }
                return;
              }
              if (parsed.type === "done") {
                if (parallelMode) {
                  parallelDonePending = true;
                  const total = incomingMetaRef.current?.size || 0;
                  if (receivedBytesRef.current >= total) {
                    await finalizeParallelReceive();
                  }
                  return;
                }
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
                setProgress(100);
                setStatus("completed");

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

                const blobUrl = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = blobUrl;
                a.download = fileName;
                document.body.appendChild(a);
                a.click();
                a.remove();
                setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
                setStatusMessage("Saved to your device");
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
            if (parallelMode) {
              handleParallelFrame(0, chunkBuffer);
              return;
            }
            rxBufferPartsRef.current.push(chunkBuffer);
            rxBufferBytesRef.current += chunkBuffer.byteLength;
            if (rxBufferBytesRef.current >= tuning.writeCoalesceBytes) {
              flushRxBuffer();
            }
            updateRxUi(chunkBuffer.byteLength);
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
    [cleanupRtc, startReceivingRoom],
  );

  // Auto-load files shared into Toolverse from Android/iOS OS share sheet
  useEffect(() => {
    if (!isNative()) return;

    const loadShared = async () => {
      const files = await consumeSharedInboxFiles();
      if (files.length > 0) {
        setRole("send");
        void sendFiles(files);
      }
    };

    void loadShared();

    let handle: PluginListenerHandle | null = null;
    void ToolverseShareTarget.addListener("shareTargetReceived", () => {
      void loadShared();
    })
      .then((h) => {
        handle = h;
      })
      .catch(() => {});

    return () => {
      void handle?.remove().catch(() => {});
    };
  }, [sendFiles]);

  // Auto-preview Receive tab if ?room=... is in URL
  useEffect(() => {
    if (autoJoinedRef.current || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const room = params.get("room");
    if (room) {
      autoJoinedRef.current = true;
      queueMicrotask(() => {
        setRole("receive");
        setJoinCode(room);
        void previewIncomingRoom(room);
      });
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
    setIncomingMeta(null);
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
                    Scanning your Wi-Fi…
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
