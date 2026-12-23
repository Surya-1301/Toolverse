import { CONFIG } from "../config.js";

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    if (!res.ok) {
      throw new Error(text || `HTTP ${res.status}`);
    }
  }
  if (!res.ok) {
    const msg =
      (typeof data.error === "string" && data.error) ||
      (typeof data.detail === "string" && data.detail) ||
      `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export async function shortenUrl(longUrl: string, customSlug?: string) {
  const res = await fetch(`${CONFIG.apiBase}/api/shorten`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      longUrl,
      ...(customSlug ? { customSlug } : {}),
    }),
  });
  const data = await parseJsonOrThrow<{
    slug: string;
    url: string;
    longUrl: string;
    expiresAt: string | null;
  }>(res);
  return {
    ...data,
    fullShortUrl: `${CONFIG.webUrl}/s/${data.slug}`,
    apiShortUrl: `${CONFIG.apiBase}${data.url}`,
  };
}

export async function createPaste(content: string, language = "plain_text") {
  const res = await fetch(`${CONFIG.apiBase}/api/paste/create`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, language }),
  });
  const data = await parseJsonOrThrow<{
    id: string;
    url: string;
    rawUrl: string;
    expiresAt: string | null;
  }>(res);
  return {
    ...data,
    fullPasteUrl: `${CONFIG.webUrl}/paste-view/?id=${encodeURIComponent(data.id)}`,
    fullRawUrl: `${CONFIG.apiBase}${data.rawUrl}`,
  };
}

export async function synthesizeTts(
  text: string,
  voice = "en-US-GuyNeural",
): Promise<Buffer> {
  const res = await fetch(`${CONFIG.apiBase}/api/tts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, voice }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(errText || `TTS failed (${res.status})`);
  }
  const ab = await res.arrayBuffer();
  return Buffer.from(ab);
}

export async function lookupIp(ip: string) {
  const res = await fetch(
    `${CONFIG.apiBase}/api/ip?ip=${encodeURIComponent(ip)}`,
  );
  return parseJsonOrThrow<Record<string, string | null>>(res);
}

export async function checkSsl(domain: string) {
  const res = await fetch(
    `${CONFIG.apiBase}/api/ssl?domain=${encodeURIComponent(domain)}`,
  );
  return parseJsonOrThrow<{
    domain: string;
    certificates?: Array<{
      commonName?: string;
      issuerName?: string;
      notBefore?: string;
      notAfter?: string;
    }>;
  }>(res);
}

export async function uploadImageToHost(
  buffer: Buffer,
  filename: string,
  mimeType: string,
) {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(buffer)], { type: mimeType }), filename);
  form.append("expiry", "never");
  const res = await fetch(`${CONFIG.apiBase}/api/image/upload`, {
    method: "POST",
    body: form,
  });
  const data = await parseJsonOrThrow<{
    id: string;
    url: string;
    directUrl: string;
  }>(res);
  return {
    ...data,
    viewUrl: `${CONFIG.webUrl}/i/?id=${encodeURIComponent(data.id)}`,
    fullDirectUrl: `${CONFIG.apiBase}${data.directUrl}`,
  };
}

export async function uploadFileToShare(
  buffer: Buffer,
  filename: string,
  mimeType: string,
) {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(buffer)], { type: mimeType }), filename);
  form.append("expiry", "7d");
  const res = await fetch(`${CONFIG.apiBase}/api/file/upload`, {
    method: "POST",
    body: form,
  });
  const data = await parseJsonOrThrow<{
    id: string;
    url: string;
    downloadUrl: string;
  }>(res);
  return {
    ...data,
    shareUrl: `${CONFIG.webUrl}/f/?id=${encodeURIComponent(data.id)}`,
    fullDownloadUrl: `${CONFIG.apiBase}${data.downloadUrl}`,
  };
}

export interface MediaResource {
  id: string;
  label?: string;
  quality?: string;
  ext?: string;
  audioOnly?: boolean;
  directUrl?: string;
  size?: number;
}

export interface MediaInfoResponse {
  title?: string;
  thumbnail?: string;
  duration?: number;
  platform?: string;
  directUrl?: string;
  resources?: MediaResource[];
}

function isYouTubeUrl(url: string): boolean {
  return /(?:youtube\.com|youtu\.be)/i.test(url);
}

export async function getMediaInfo(url: string): Promise<MediaInfoResponse> {
  if (isYouTubeUrl(url)) {
    try {
      const yeRes = await fetch(`${CONFIG.ytBackend}/ye/api/info`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      if (yeRes.ok) {
        return parseJsonOrThrow<MediaInfoResponse>(yeRes);
      }
    } catch {
      // fall through to yt-backend
    }
  }
  const res = await fetch(`${CONFIG.ytBackend}/api/info`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });
  return parseJsonOrThrow<MediaInfoResponse>(res);
}

export async function downloadMediaBuffer(
  url: string,
  options: { formatId?: string; audioOnly?: boolean; audioFormat?: string; directUrl?: string } = {},
): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
  const params = new URLSearchParams({ url });
  if (options.formatId) params.set("format_id", options.formatId);
  if (options.audioOnly) params.set("audio", "1");
  if (options.audioFormat) params.set("audio_format", options.audioFormat);
  if (options.directUrl) params.set("direct_url", options.directUrl);

  let res: Response | null = null;
  if (isYouTubeUrl(url) && !options.directUrl) {
    try {
      const yeRes = await fetch(`${CONFIG.ytBackend}/ye/api/download?${params.toString()}`);
      if (yeRes.ok) {
        res = yeRes;
      }
    } catch {
      // fall through to yt-backend
    }
  }

  if (!res) {
    res = await fetch(`${CONFIG.ytBackend}/api/download?${params.toString()}`);
  }
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(errText || `Media download failed (${res.status})`);
  }

  const contentType = res.headers.get("content-type") || "application/octet-stream";
  const disposition = res.headers.get("content-disposition") || "";
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const ext = options.audioFormat || "mp3";
  const filename =
    match?.[1] || (options.audioOnly ? `toolverse-audio.${ext}` : "toolverse-video.mp4");
  const ab = await res.arrayBuffer();
  return { buffer: Buffer.from(ab), filename, contentType };
}

export async function removeBackgroundImage(
  buffer: Buffer,
  filename: string,
  mimeType: string,
): Promise<Buffer> {
  if (!CONFIG.imageBackend) {
    throw new Error(
      "TOOLVERSE_IMAGE_BACKEND is not configured in .env for background removal.",
    );
  }
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(buffer)], { type: mimeType }), filename);
  const res = await fetch(`${CONFIG.imageBackend}/api/image/remove-background`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(errText || `Background removal failed (${res.status})`);
  }
  return Buffer.from(await res.arrayBuffer());
}

export async function compressPdfBuffer(
  buffer: Buffer,
  filename: string,
  quality = "0.6",
): Promise<Buffer> {
  if (!CONFIG.imageBackend) {
    throw new Error(
      "TOOLVERSE_IMAGE_BACKEND is not configured in .env for PDF compression.",
    );
  }
  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(buffer)], { type: "application/pdf" }),
    filename,
  );
  form.append("quality", quality);
  const res = await fetch(`${CONFIG.imageBackend}/api/pdf/compress`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(errText || `PDF compression failed (${res.status})`);
  }
  return Buffer.from(await res.arrayBuffer());
}
