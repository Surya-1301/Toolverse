#!/usr/bin/env node
/**
 * Generates public/og.png (1200x630) for social sharing previews.
 * Run: node scripts/generate-og.js
 */
const path = require("path");
const sharp = require("sharp");

const W = 1200;
const H = 630;
const ICON_PATH = path.join(__dirname, "..", "public", "icon-512.png");
const OUT_PATH = path.join(__dirname, "..", "public", "og.png");

const cardTiles = [
  { x: 760, y: 158, title: "OCR", sub: "Image to text", icon: "M4 7V4h3M17 4h3v3M4 17v3h3M17 20h3v-3M7 12h10" },
  { x: 950, y: 158, title: "AI Bg Remover", sub: "Local WebGPU", icon: "M12 3l1.9 5.8L19.7 10l-5.8 1.9L12 17.7l-1.9-5.8L4.3 10l5.8-1.9z" },
  { x: 760, y: 274, title: "Invoice PDF", sub: "Generate fast", icon: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM8 13h8M8 17h5" },
  { x: 950, y: 274, title: "P2P Share", sub: "Direct WebRTC", icon: "M5 12.5a11 11 0 0 1 14 0M1.5 9a16 16 0 0 1 21 0M8.5 16a6 6 0 0 1 7 0M12 20h.01" },
  { x: 760, y: 390, title: "Downloaders", sub: "YT · IG · MP3", icon: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" },
  { x: 950, y: 390, title: "Formatters", sub: "JSON · SQL · JS", icon: "M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2v5a2 2 0 0 0 2 2h1M16 3h1a2 2 0 0 1 2 2v5a2 2 0 0 0 2 2v5a2 2 0 0 1-2 2h-1" },
];

const svg = `
<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <radialGradient id="aurora1" cx="22%" cy="18%" r="55%">
      <stop offset="0%" stop-color="#0ea5e9" stop-opacity="0.30" />
      <stop offset="60%" stop-color="#0ea5e9" stop-opacity="0.06" />
      <stop offset="100%" stop-color="#070a14" stop-opacity="0" />
    </radialGradient>
    <radialGradient id="aurora2" cx="88%" cy="22%" r="50%">
      <stop offset="0%" stop-color="#06b6d4" stop-opacity="0.26" />
      <stop offset="65%" stop-color="#0284c7" stop-opacity="0.05" />
      <stop offset="100%" stop-color="#070a14" stop-opacity="0" />
    </radialGradient>
    <radialGradient id="aurora3" cx="65%" cy="95%" r="48%">
      <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.16" />
      <stop offset="100%" stop-color="#070a14" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="accentBar" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#0ea5e9" />
      <stop offset="50%" stop-color="#38bdf8" />
      <stop offset="100%" stop-color="#06b6d4" />
    </linearGradient>
    <linearGradient id="glassCard" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.09" />
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0.025" />
    </linearGradient>
    <linearGradient id="specular" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0" />
      <stop offset="50%" stop-color="#ffffff" stop-opacity="0.45" />
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
    </linearGradient>
    <filter id="softGlow" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="24" />
    </filter>
  </defs>

  <!-- Midnight base -->
  <rect width="${W}" height="${H}" fill="#070a14" />

  <!-- Subtle grid -->
  <g stroke="rgba(148,163,184,0.06)" stroke-width="1">
    ${Array.from({ length: 13 }, (_, i) => `<line x1="${i * 100}" y1="0" x2="${i * 100}" y2="${H}" />`).join("")}
    ${Array.from({ length: 8 }, (_, i) => `<line x1="0" y1="${i * 90}" x2="${W}" y2="${i * 90}" />`).join("")}
  </g>

  <!-- Ambient aurora lighting -->
  <rect width="${W}" height="${H}" fill="url(#aurora1)" />
  <rect width="${W}" height="${H}" fill="url(#aurora2)" />
  <rect width="${W}" height="${H}" fill="url(#aurora3)" />

  <!-- Subtle outer frame -->
  <rect x="24" y="24" width="${W - 48}" height="${H - 48}" rx="28" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="1.5" />

  <!-- Icon glow + white rounded container (real icon composited on top) -->
  <rect x="68" y="68" width="96" height="96" rx="26" fill="#0ea5e9" opacity="0.35" filter="url(#softGlow)" />
  <rect x="68" y="68" width="96" height="96" rx="24" fill="#ffffff" />

  <!-- Eyebrow badge -->
  <rect x="184" y="96" width="236" height="38" rx="19" fill="rgba(56,189,248,0.12)" stroke="rgba(56,189,248,0.38)" stroke-width="1.2" />
  <circle cx="206" cy="115" r="4.5" fill="#38bdf8" />
  <text x="220" y="121" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="14" font-weight="700" letter-spacing="1.4" fill="#bae6fd">58 FREE ONLINE TOOLS</text>

  <!-- Brand title -->
  <text x="68" y="274" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="88" font-weight="800" letter-spacing="-3" fill="#ffffff">Toolverse</text>
  <rect x="70" y="298" width="220" height="6" rx="3" fill="url(#accentBar)" />

  <!-- Subtitle -->
  <text x="68" y="362" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="31" font-weight="600" letter-spacing="-0.4" fill="#e2e8f0">Your everyday utility toolkit</text>
  <text x="68" y="402" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="22" font-weight="400" fill="#94a3b8">OCR · AI Bg Remover · Invoice PDF · P2P Share · Formatters</text>

  <!-- Feature chips -->
  ${["Free forever", "No signup", "Offline-ready"].map((label, i) => {
    const x = 68 + i * 194;
    return `<g>
      <rect x="${x}" y="466" width="176" height="48" rx="24" fill="rgba(255,255,255,0.055)" stroke="rgba(255,255,255,0.16)" stroke-width="1.2" />
      <text x="${x + 88}" y="497" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="18" font-weight="600" fill="#f1f5f9" text-anchor="middle">${label}</text>
    </g>`;
  }).join("")}

  <!-- Domain -->
  <text x="68" y="568" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="20" font-weight="600" fill="#38bdf8">toolversee.site</text>
  <text x="234" y="568" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="18" font-weight="400" fill="#64748b">·  Web &amp; Android App</text>

  <!-- Right-side frosted glass preview panel -->
  <rect x="734" y="102" width="408" height="414" rx="28" fill="url(#glassCard)" stroke="rgba(255,255,255,0.14)" stroke-width="1.2" />
  <rect x="774" y="102" width="328" height="1.5" fill="url(#specular)" />
  <circle cx="766" cy="130" r="5" fill="#38bdf8" opacity="0.9" />
  <text x="780" y="135" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="13" font-weight="700" letter-spacing="1.6" fill="#94a3b8">POPULAR UTILITIES</text>

  ${cardTiles.map((t) => `
    <g>
      <rect x="${t.x}" y="${t.y}" width="170" height="100" rx="18" fill="rgba(12,18,34,0.72)" stroke="rgba(255,255,255,0.10)" stroke-width="1" />
      <rect x="${t.x + 16}" y="${t.y + 16}" width="32" height="32" rx="10" fill="rgba(56,189,248,0.14)" stroke="rgba(56,189,248,0.32)" stroke-width="1" />
      <g transform="translate(${t.x + 22}, ${t.y + 22}) scale(0.84)" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="${t.icon}" />
      </g>
      <text x="${t.x + 16}" y="${t.y + 70}" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="15" font-weight="700" fill="#f8fafc">${t.title}</text>
      <text x="${t.x + 16}" y="${t.y + 89}" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="12" font-weight="400" fill="#94a3b8">${t.sub}</text>
    </g>
  `).join("")}

  <!-- Bottom accent pill inside card -->
  <text x="1116" y="568" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="16" font-weight="600" fill="#94a3b8" text-anchor="end">Open source · MIT</text>
</svg>
`;

(async () => {
  const iconBuf = await sharp(ICON_PATH)
    .resize(84, 84, { fit: "contain", background: { r: 255, g: 255, b: 255, alpha: 0 } })
    .png()
    .toBuffer();

  await sharp(Buffer.from(svg))
    .composite([{ input: iconBuf, left: 74, top: 74 }])
    .png({ compressionLevel: 9 })
    .toFile(OUT_PATH);

  console.log("Generated public/og.png (1200x630)");
})();
