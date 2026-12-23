import { apiFetch } from "@/lib/capacitor";

export type NativeVideoDetails = {
  title: string;
  thumbnail: string | null;
  duration: number | null;
  uploader: string | null;
};

export type NativeServerResource = {
  id: string;
  quality: number;
  ext: string;
  size: number;
  sizeLabel: string | null;
  hasAudio: boolean;
  fps: number | null;
  audioOnly?: boolean;
  directUrl?: string;
};

const INNERTUBE_API_KEY = "AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8";

const INNERTUBE_CLIENTS = [
  {
    name: "ANDROID",
    userAgent: "com.google.android.youtube/20.10.38 (Linux; U; ANDROID 11) gzip",
    context: {
      clientName: "ANDROID",
      clientVersion: "20.10.38",
      androidSdkVersion: 31,
      osName: "Android",
      osVersion: "12",
      hl: "en",
    },
  },
  {
    name: "IOS",
    userAgent:
      "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X)",
    context: {
      clientName: "IOS",
      clientVersion: "20.10.4",
      deviceMake: "Apple",
      deviceModel: "iPhone16,2",
      osName: "iPhone",
      osVersion: "18.3.2",
      hl: "en",
    },
  },
] as const;

function formatBytesLabel(bytes: number): string | null {
  if (!bytes || bytes <= 0) return null;
  const units = ["B", "KB", "MB", "GB"];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function parseMime(mimeType: string): { mime: string; sub: string } {
  const mime = (mimeType || "").split(";")[0].trim().toLowerCase();
  const slash = mime.indexOf("/");
  const sub = slash >= 0 ? mime.slice(slash + 1) : "mp4";
  return { mime, sub };
}

function parseCookiesToHeader(cookiesText?: string): string | null {
  const raw = (cookiesText || "").trim();
  if (!raw) return null;
  const pairs: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const parts = trimmed.split("\t");
    if (parts.length >= 7) {
      const name = parts[5]?.trim();
      const value = parts[6]?.trim();
      if (name && value !== undefined) pairs.push(`${name}=${value}`);
    } else if (trimmed.includes("=") && !trimmed.includes("\t")) {
      pairs.push(trimmed);
    }
  }
  return pairs.length ? pairs.join("; ") : null;
}

/**
 * Extracts YouTube stream metadata and direct URLs directly from the device
 * using CapacitorHttp (via apiFetch) so requests originate from the user's
 * mobile/residential IP instead of a datacenter server.
 */
export async function extractYoutubeNative(
  videoId: string,
  cookiesText?: string,
  signal?: AbortSignal,
): Promise<{ details: NativeVideoDetails; resources: NativeServerResource[] }> {
  const cookieHeader = parseCookiesToHeader(cookiesText);
  let lastError = "Could not extract video streams on device.";

  for (const client of INNERTUBE_CLIENTS) {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "User-Agent": client.userAgent,
    };
    if (cookieHeader) {
      headers["Cookie"] = cookieHeader;
    }

    const res = await apiFetch(
      `https://www.youtube.com/youtubei/v1/player?key=${INNERTUBE_API_KEY}&hl=en`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          videoId,
          contentCheckOk: true,
          racyCheckOk: true,
          context: { client: client.context },
        }),
        signal,
      },
    );

    if (!res.ok) {
      lastError = `${client.name} player HTTP ${res.status}`;
      continue;
    }

    const root = await res.json().catch(() => null);
    if (!root) {
      lastError = `${client.name} returned invalid JSON`;
      continue;
    }

    const status = root?.playabilityStatus?.status;
    if (String(status || "").toUpperCase() !== "OK") {
      lastError =
        root?.playabilityStatus?.reason || status || "Video unplayable";
      continue;
    }

    const vd = root?.videoDetails || {};
    const thumbs: Array<{ url?: string; width?: number }> =
      vd?.thumbnail?.thumbnails || [];
    const bestThumb =
      [...thumbs].sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url ||
      null;

    const details: NativeVideoDetails = {
      title: vd?.title || "YouTube Video",
      uploader: vd?.author || null,
      duration: vd?.lengthSeconds ? Number(vd.lengthSeconds) : null,
      thumbnail: bestThumb,
    };

    const sd = root?.streamingData || {};
    const formats: any[] = Array.isArray(sd.formats) ? sd.formats : [];
    const adaptive: any[] = Array.isArray(sd.adaptiveFormats)
      ? sd.adaptiveFormats
      : [];

    const muxedResources: NativeServerResource[] = [];
    const seenMuxedQuality = new Set<number>();

    for (const f of formats) {
      if (!f?.url) continue;
      const { mime } = parseMime(f.mimeType);
      if (mime !== "video/mp4") continue;
      const height = Number(f.height || 0);
      if (height <= 0 || seenMuxedQuality.has(height)) continue;
      seenMuxedQuality.add(height);
      const size = Number(f.contentLength || 0);
      muxedResources.push({
        id: `native-muxed-${f.itag || height}`,
        quality: height,
        ext: "mp4",
        size,
        sizeLabel: formatBytesLabel(size),
        hasAudio: true,
        fps: f.fps ? Number(f.fps) : 30,
        directUrl: String(f.url),
      });
    }

    const videoOnlyByQuality = new Map<
      number,
      { bitrate: number; isMp4: boolean; resource: NativeServerResource }
    >();
    const audioCandidates: Array<{
      bitrate: number;
      isMp4: boolean;
      resource: NativeServerResource;
    }> = [];

    for (const f of adaptive) {
      if (!f?.url) continue;
      const { mime, sub } = parseMime(f.mimeType);
      const bitrate = Number(f.bitrate || 0);
      const size = Number(f.contentLength || 0);

      if (mime.startsWith("video/")) {
        const height = Number(f.height || 0);
        if (height <= 0 || seenMuxedQuality.has(height)) continue;
        const isMp4 = sub === "mp4";
        const existing = videoOnlyByQuality.get(height);
        if (
          !existing ||
          (isMp4 && !existing.isMp4) ||
          (isMp4 === existing.isMp4 && bitrate > existing.bitrate)
        ) {
          videoOnlyByQuality.set(height, {
            bitrate,
            isMp4,
            resource: {
              id: `native-video-${f.itag || height}`,
              quality: height,
              ext: sub || "mp4",
              size,
              sizeLabel: formatBytesLabel(size),
              hasAudio: false,
              fps: f.fps ? Number(f.fps) : 30,
              directUrl: String(f.url),
            },
          });
        }
      } else if (mime.startsWith("audio/")) {
        const ext = sub === "mp4" ? "m4a" : sub || "webm";
        audioCandidates.push({
          bitrate,
          isMp4: sub === "mp4",
          resource: {
            id: `native-audio-${f.itag || bitrate}`,
            quality: Math.round(bitrate / 1000) || 128,
            ext,
            size,
            sizeLabel: formatBytesLabel(size),
            hasAudio: true,
            fps: null,
            audioOnly: true,
            directUrl: String(f.url),
          },
        });
      }
    }

    const videoResources = [
      ...muxedResources,
      ...Array.from(videoOnlyByQuality.values()).map((v) => v.resource),
    ].sort((a, b) => b.quality - a.quality);

    // Keep top audio options (preferring m4a, highest bitrate first)
    audioCandidates.sort((a, b) => {
      if (a.isMp4 !== b.isMp4) return a.isMp4 ? -1 : 1;
      return b.bitrate - a.bitrate;
    });
    const audioResources = audioCandidates.slice(0, 2).map((a) => a.resource);

    const resources = [...videoResources, ...audioResources];
    if (resources.length === 0) {
      lastError = `${client.name} returned no direct stream URLs`;
      continue;
    }

    return { details, resources };
  }

  throw new Error(lastError);
}
