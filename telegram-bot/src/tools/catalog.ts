export interface ToolEntry {
  id: string;
  name: string;
  usage: string;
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
      { id: "short", name: "URL Shortener", usage: "/short <url> [alias]" },
      { id: "paste", name: "Paste Share", usage: "/paste <text> (or reply to a message)" },
      { id: "hostimg", name: "Image Host", usage: "Send any photo and tap 'Host Image'" },
      { id: "sharefile", name: "File Share", usage: "Send any file/document and tap 'Share File'" },
      { id: "qr", name: "QR Generator", usage: "/qr <text or URL>" },
    ],
  },
  {
    id: "media",
    label: "Media & Audio",
    description: "Download videos, reels, shorts, music, and synthesize speech.",
    tools: [
      { id: "dl", name: "Video Downloader", usage: "/dl <YouTube/IG/TikTok/X/FB/Pinterest URL>" },
      { id: "yt", name: "YouTube Downloader", usage: "/yt <YouTube URL>" },
      { id: "mp3", name: "Audio / MP3", usage: "/mp3 <URL>" },
      { id: "tts", name: "Text to Speech", usage: "/tts <text>" },
    ],
  },
  {
    id: "images",
    label: "Image & PDF",
    description: "Send any photo or PDF directly in chat for instant tools.",
    tools: [
      { id: "imgcompress", name: "Image Compressor", usage: "Send a photo -> Compress Image" },
      { id: "imgconvert", name: "Image Converter", usage: "Send a photo -> To PNG / WebP / JPG" },
      { id: "imgresize", name: "Image Resizer (50%)", usage: "Send a photo -> Resize 50%" },
      { id: "imgblur", name: "Image Blur", usage: "Send a photo -> Blur Image" },
      { id: "removebg", name: "Background Remover", usage: "Send a photo -> Remove Background" },
      { id: "imgb64", name: "Image to Base64", usage: "Send a photo -> To Base64" },
      { id: "pdfcompress", name: "PDF Compressor", usage: "Send a PDF -> Compress PDF" },
    ],
  },
  {
    id: "dev",
    label: "Dev & Network",
    description: "Formatters, decoders, hashes, URLs, IP/SSL, HTTP & Regex.",
    tools: [
      { id: "json", name: "JSON Formatter", usage: "/json <json>" },
      { id: "jwt", name: "JWT Decoder", usage: "/jwt <token>" },
      { id: "b64e", name: "Base64 Encode/Decode", usage: "/b64e <text> or /b64d <base64>" },
      { id: "urlenc", name: "URL Encode/Decode", usage: "/urlenc <text> or /urldec <encoded>" },
      { id: "hash", name: "Hash Generator", usage: "/hash <text>" },
      { id: "uuid", name: "UUID Generator", usage: "/uuid [count]" },
      { id: "pass", name: "Password Generator", usage: "/pass [length]" },
      { id: "ts", name: "Timestamp Converter", usage: "/ts [unix|iso]" },
      { id: "ip", name: "IP Lookup", usage: "/ip <ip>" },
      { id: "ssl", name: "SSL Lookup", usage: "/ssl <domain>" },
      { id: "http", name: "HTTP Tester", usage: "/http <url>" },
      { id: "regex", name: "Regex Tester", usage: "/regex <pattern> | <text>" },
    ],
  },
  {
    id: "text",
    label: "Text & Generators",
    description: "Word counter, case converter, dedup, colors, and lorem ipsum.",
    tools: [
      { id: "count", name: "Text Counter", usage: "/count <text>" },
      { id: "case", name: "Case Converter", usage: "/case <upper|lower|title|camel|snake> <text>" },
      { id: "dedup", name: "Remove Duplicate Lines", usage: "/dedup <multiline text>" },
      { id: "color", name: "Color Converter", usage: "/color <#hex or rgb(...)>" },
      { id: "lorem", name: "Lorem Ipsum", usage: "/lorem [paragraphs]" },
    ],
  },
  {
    id: "server",
    label: "Azure Server",
    description: "Manage your Azure VM & Docker containers directly from chat.",
    tools: [
      { id: "status", name: "Server Status", usage: "/status (or /health)" },
      { id: "logs", name: "Container Logs", usage: "/logs <yt-backend|image-backend|caddy|telegram-bot>" },
      { id: "restart", name: "Restart Service", usage: "/restart <yt-backend|image-backend|caddy|telegram-bot>" },
      { id: "proxies", name: "Proxy Usage", usage: "/proxies (or /proxyusage)" },
      { id: "env", name: "Manage Server Env", usage: "/env <list|set KEY=VAL|rm KEY>" },
      { id: "sh", name: "Run Shell Command", usage: "/sh <command> (or /cmd)" },
    ],
  },
  {
    id: "group",
    label: "Group & Admin",
    description: "Inspect IDs, view stats, and configure group access policies.",
    tools: [
      { id: "myid", name: "My ID / Chat ID", usage: "/myid" },
      { id: "stats", name: "Group Stats", usage: "/stats" },
      { id: "groupallow", name: "Allow Groups", usage: "/groupallow <add|rm|list> [chat_id]" },
      { id: "groupcmds", name: "Group Commands", usage: "/groupcmds <list|all|cmd1,cmd2>" },
      { id: "groupcooldown", name: "Group Cooldown", usage: "/groupcooldown <seconds>" },
      { id: "groupautodetect", name: "Group Auto-Detect", usage: "/groupautodetect <on|off>" },
    ],
  },
];
