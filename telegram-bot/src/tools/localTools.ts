import crypto from "node:crypto";
import QRCode from "qrcode";
import sharp from "sharp";

export async function generateQrPng(text: string): Promise<Buffer> {
  return QRCode.toBuffer(text, {
    type: "png",
    width: 600,
    margin: 2,
    errorCorrectionLevel: "M",
  });
}

export async function compressImageBuffer(input: Buffer): Promise<{
  buffer: Buffer;
  format: string;
  originalBytes: number;
  compressedBytes: number;
}> {
  const image = sharp(input, { failOn: "none" });
  const meta = await image.metadata();
  const format = meta.format || "jpeg";

  let out: Buffer;
  if (format === "png") {
    out = await image.png({ quality: 80, compressionLevel: 9 }).toBuffer();
  } else if (format === "webp") {
    out = await image.webp({ quality: 78 }).toBuffer();
  } else {
    out = await image.jpeg({ quality: 78, mozjpeg: true }).toBuffer();
  }

  return {
    buffer: out,
    format: format === "png" || format === "webp" ? format : "jpg",
    originalBytes: input.byteLength,
    compressedBytes: out.byteLength,
  };
}

export async function convertImageBuffer(
  input: Buffer,
  target: "png" | "jpg" | "webp",
): Promise<Buffer> {
  const image = sharp(input, { failOn: "none" });
  if (target === "png") return image.png().toBuffer();
  if (target === "webp") return image.webp({ quality: 85 }).toBuffer();
  return image.jpeg({ quality: 88, mozjpeg: true }).toBuffer();
}

export async function blurImageBuffer(input: Buffer, sigma = 8): Promise<Buffer> {
  return sharp(input, { failOn: "none" }).blur(sigma).png().toBuffer();
}

export async function resizeImageHalf(input: Buffer): Promise<{
  buffer: Buffer;
  width: number;
  height: number;
}> {
  const img = sharp(input, { failOn: "none" });
  const meta = await img.metadata();
  const width = Math.max(1, Math.round((meta.width || 800) / 2));
  const height = Math.max(1, Math.round((meta.height || 600) / 2));
  const buffer = await img.resize(width, height).png().toBuffer();
  return { buffer, width, height };
}

export function formatJsonText(input: string): string {
  const parsed = JSON.parse(input);
  return JSON.stringify(parsed, null, 2);
}

export function decodeJwtToken(token: string): {
  header: unknown;
  payload: unknown;
  signature: string;
} {
  const parts = token.trim().split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid JWT format. Expected 3 dot-separated parts.");
  }
  const decodePart = (part: string) => {
    const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    return JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
  };
  return {
    header: decodePart(parts[0]),
    payload: decodePart(parts[1]),
    signature: parts[2],
  };
}

export function computeHashes(input: string) {
  return {
    md5: crypto.createHash("md5").update(input).digest("hex"),
    sha1: crypto.createHash("sha1").update(input).digest("hex"),
    sha256: crypto.createHash("sha256").update(input).digest("hex"),
    sha512: crypto.createHash("sha512").update(input).digest("hex"),
  };
}

export function generateUuids(count = 1): string[] {
  const safeCount = Math.min(Math.max(1, count), 20);
  return Array.from({ length: safeCount }, () => crypto.randomUUID());
}

export function generatePassword(length = 16): string {
  const safeLen = Math.min(Math.max(6, length), 64);
  const chars =
    "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_";
  const bytes = crypto.randomBytes(safeLen);
  let result = "";
  for (let i = 0; i < safeLen; i++) {
    result += chars[bytes[i] % chars.length];
  }
  return result;
}

export function convertTimestamp(raw?: string): {
  unixSeconds: number;
  unixMillis: number;
  iso: string;
  utc: string;
} {
  const input = (raw || "").trim();
  let date: Date;
  if (!input) {
    date = new Date();
  } else if (/^\d+$/.test(input)) {
    const num = Number(input);
    date = new Date(input.length <= 10 ? num * 1000 : num);
  } else {
    date = new Date(input);
  }
  if (Number.isNaN(date.getTime())) {
    throw new Error("Could not parse timestamp or date string.");
  }
  return {
    unixSeconds: Math.floor(date.getTime() / 1000),
    unixMillis: date.getTime(),
    iso: date.toISOString(),
    utc: date.toUTCString(),
  };
}

export function countTextStats(input: string) {
  const chars = input.length;
  const charsNoSpaces = input.replace(/\s/g, "").length;
  const words = input.trim() ? input.trim().split(/\s+/).length : 0;
  const lines = input ? input.split(/\r?\n/).length : 0;
  const bytes = Buffer.byteLength(input, "utf8");
  return { chars, charsNoSpaces, words, lines, bytes };
}

export function convertCase(mode: string, input: string): string {
  const m = mode.toLowerCase();
  if (m === "upper") return input.toUpperCase();
  if (m === "lower") return input.toLowerCase();
  if (m === "title") {
    return input.replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
  }
  if (m === "snake") {
    return input
      .trim()
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .replace(/[\s-]+/g, "_")
      .toLowerCase();
  }
  if (m === "camel") {
    const words = input.trim().split(/[\s_-]+/);
    return words
      .map((w, i) =>
        i === 0
          ? w.toLowerCase()
          : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(),
      )
      .join("");
  }
  throw new Error("Mode must be one of: upper, lower, title, camel, snake");
}

export function deduplicateLines(input: string): {
  result: string;
  removed: number;
} {
  const lines = input.split(/\r?\n/);
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const line of lines) {
    if (!seen.has(line)) {
      seen.add(line);
      unique.push(line);
    }
  }
  return { result: unique.join("\n"), removed: lines.length - unique.length };
}

export function generateLorem(paragraphs = 1): string {
  const sample =
    "Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.";
  const count = Math.min(Math.max(1, paragraphs), 10);
  return Array.from({ length: count }, () => sample).join("\n\n");
}

export function convertColor(input: string): {
  hex: string;
  rgb: string;
  hsl: string;
} {
  const raw = input.trim();
  let r: number;
  let g: number;
  let b: number;

  const hexMatch = raw.match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
  const rgbMatch = raw.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i);

  if (hexMatch) {
    let h = hexMatch[1];
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    r = parseInt(h.slice(0, 2), 16);
    g = parseInt(h.slice(2, 4), 16);
    b = parseInt(h.slice(4, 6), 16);
  } else if (rgbMatch) {
    r = Math.min(255, Number(rgbMatch[1]));
    g = Math.min(255, Number(rgbMatch[2]));
    b = Math.min(255, Number(rgbMatch[3]));
  } else {
    throw new Error("Provide a HEX (#ff5500) or RGB (rgb(255, 85, 0)) color.");
  }

  const hex =
    "#" +
    [r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("").toUpperCase();

  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h /= 6;
  }

  return {
    hex,
    rgb: `rgb(${r}, ${g}, ${b})`,
    hsl: `hsl(${Math.round(h * 360)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`,
  };
}
