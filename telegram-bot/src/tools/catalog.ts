export interface ToolEntry {
  name: string;
  path: string;
  botCommand?: string;
}

export interface ToolCategory {
  id: string;
  label: string;
  description: string;
  tools: ToolEntry[];
}

export const TOOL_CATEGORIES: ToolCategory[] = [
  {
    id: "sharing",
    label: "Share & Host",
    description: "Shorten links, share pastes, host images, and upload files.",
    tools: [
      { name: "URL Shortener", path: "/url-shortener", botCommand: "/short" },
      { name: "Paste Share", path: "/paste", botCommand: "/paste" },
      { name: "Image Host", path: "/image-host", botCommand: "Send photo" },
      { name: "File Share", path: "/file-share", botCommand: "Send file" },
      { name: "QR Generator", path: "/qr-generator", botCommand: "/qr" },
    ],
  },
  {
    id: "media",
    label: "Media Downloaders",
    description: "Download videos, reels, shorts, and audio from social platforms.",
    tools: [
      { name: "YouTube Downloader", path: "/youtube-downloader", botCommand: "/dl" },
      { name: "Instagram & FB", path: "/fb-ig-downloader", botCommand: "/dl" },
      { name: "TikTok Downloader", path: "/tiktok-downloader", botCommand: "/dl" },
      { name: "Twitter / X", path: "/twitter-downloader", botCommand: "/dl" },
      { name: "Pinterest", path: "/pinterest-downloader", botCommand: "/dl" },
      { name: "Music Downloader", path: "/music-downloader", botCommand: "/mp3" },
      { name: "Video Downloader", path: "/video-downloader", botCommand: "/dl" },
      { name: "Text to Speech", path: "/text-to-speech", botCommand: "/tts" },
      { name: "Audio Converter", path: "/audio-converter" },
    ],
  },
  {
    id: "images",
    label: "Image & PDF Tools",
    description: "Compress, convert, resize, blur, remove background, and edit PDFs.",
    tools: [
      { name: "Image Compressor", path: "/image-compressor", botCommand: "Send photo" },
      { name: "Image Converter", path: "/image-converter", botCommand: "Send photo" },
      { name: "Image Resizer", path: "/image-resizer-cropper" },
      { name: "Image Blur", path: "/image-blur" },
      { name: "Background Remover", path: "/background-remover", botCommand: "Send photo" },
      { name: "Image to Base64", path: "/image-to-base64" },
      { name: "Image Watermark", path: "/image-watermark-tool" },
      { name: "Image Upscaler", path: "/image-upscaler" },
      { name: "Favicon Generator", path: "/favicon-generator" },
      { name: "OG Image Generator", path: "/og-image-generator" },
      { name: "Markdown to PDF", path: "/markdown-to-pdf" },
    ],
  },
  {
    id: "dev",
    label: "Dev & Network",
    description: "Formatters, converters, JWT/Base64, hashes, IP & SSL lookup.",
    tools: [
      { name: "JSON Formatter", path: "/json-formatter", botCommand: "/json" },
      { name: "JWT Decoder", path: "/jwt-decoder", botCommand: "/jwt" },
      { name: "Base64 Encode/Decode", path: "/base64-encoder-decoder", botCommand: "/b64e / /b64d" },
      { name: "Hash Generator", path: "/hash-generator", botCommand: "/hash" },
      { name: "UUID Generator", path: "/uuid-generator", botCommand: "/uuid" },
      { name: "Password Generator", path: "/password-generator", botCommand: "/pass" },
      { name: "Timestamp Converter", path: "/timestamp-converter", botCommand: "/ts" },
      { name: "IP Lookup", path: "/ip-lookup", botCommand: "/ip" },
      { name: "Domain / SSL Lookup", path: "/domain-lookup", botCommand: "/ssl" },
      { name: "Regex Tester", path: "/regex-tester" },
      { name: "HTTP Request Tester", path: "/http-request-tester" },
      { name: "SQL / HTML / CSS / JS / TS Formatters", path: "/tools" },
      { name: "CSV / YAML / XML / Excel Converters", path: "/tools" },
    ],
  },
  {
    id: "text",
    label: "Text & Generators",
    description: "Counters, diffs, case conversion, SEO tags, and test data.",
    tools: [
      { name: "Text Counter", path: "/text-counter", botCommand: "/count" },
      { name: "Text Compare", path: "/text-compare" },
      { name: "Case Converter", path: "/case-converter" },
      { name: "Duplicate Line Remover", path: "/duplicate-line-remover" },
      { name: "Markdown to HTML", path: "/markdown-to-html" },
      { name: "Color Converter", path: "/color-converter" },
      { name: "Meta Tag & Robots.txt", path: "/meta-tag-generator" },
      { name: "Lorem Ipsum / Fake Data", path: "/lorem-ipsum-generator" },
    ],
  },
];
