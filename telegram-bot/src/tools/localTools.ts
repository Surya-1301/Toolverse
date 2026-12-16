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
