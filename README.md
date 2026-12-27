# Toolverse

[![GitHub release](https://img.shields.io/github/v/release/Surya-1301/Toolverse)](https://github.com/Surya-1301/Toolverse/releases)
[![Live site](https://img.shields.io/website?url=https%3A%2F%2Ftoolversee.site&label=live%20site)](https://toolversee.site/)
[![Android app](https://img.shields.io/badge/Android-APK_download-3DDC84?logo=android&logoColor=white)](https://downloadtoolverse.dpdns.org/)
[![License](https://img.shields.io/github/license/Surya-1301/Toolverse)](LICENSE)

![Toolverse Home](public/og.png)

**Free online utilities — formatters, converters, generators, image tools, and sharing tools, right in your browser.**

No sign-up. Most tools run entirely on your device, so your input never leaves your computer.

<div align="center">

| 🌐 Live site | 📱 Android app |
|---|---|
| [toolversee.site](https://toolversee.site/) | [downloadtoolverse.dpdns.org](https://downloadtoolverse.dpdns.org/) |

</div>

---

## Android App
![Toolverse Download](public/app.png)

Toolverse is available as a native mobile app wrapped with Capacitor 8 — all 58 tools with offline-first client processing and native system integrations.

📥 **Android APK Download:** https://downloadtoolverse.dpdns.org/

- **Apple Fluid Design**: Clean frosted glassmorphism interface with custom dark/light theme support, responsive floating overlays, and touch-optimized ergonomics.
- **Offline Capable**: Most formatters, converters, and generators run 100% locally on your device with zero data leaving your phone.
- **Native Integrations**: Capacitor plugins for native sharing, local notifications, file system access, dynamic status bar styling, and a native Android **Screen Recorder** (`MediaProjection` foreground service with notification Stop controls and direct MP4 saving).
- **Automated Builds**: APKs are built with Capacitor + GitHub Actions and attached to each release tag.
- **In-App Auto-Updates**: Checks GitHub Releases on launch and downloads & opens the APK installer automatically when a new release is available.

> The APK is debug-signed, so Android will show an "unknown developer" warning during sideloading. This is expected for apps installed outside the Play Store.

---

## Features

58 tools across 6 categories. Every tool has its own dedicated page with live controls, step-by-step guidance, and FAQs.

### Media & Download Tools

<div align="center">

| Tool | What it does |
|---|---|
| YouTube Downloader | Download YouTube videos up to 4K, MP3 audio, 4K thumbnails, and SRT/VTT/TXT subtitles |
| FB & IG Downloader | Download Facebook & Instagram Reels, videos, posts, carousels, and stories in HD |
| All-in-One Video Downloader | Download videos and images from TikTok, X, LinkedIn, Pinterest, Threads, Twitch, Vimeo, Dailymotion, Snapchat, ShareChat, and Moj |
| Audio Downloader | Download MP3, FLAC, ALAC, M4A, WAV, OGG, and OPUS audio from YouTube, Spotify, Apple Music, Amazon Music, Tidal, Deezer, Shazam, Gaana, JioSaavn, SoundCloud, Bandcamp, Internet Archive, and more |
| Audio Converter | Convert audio or extract MP3, WAV, and WebM from local video files right in your browser |
| Screen Recorder | Record your screen with optional microphone audio (WebM/MKV on web, native MP4 via `MediaProjection` on Android) |

</div>

### Sharing & Hosting

<div align="center">

| Tool | What it does |
|---|---|
| Paste | Share text & code with a link, viewer included |
| URL Shortener | Short links with redirect tracking & expiry |
| File Sharing (P2P) | Direct browser-to-browser LocalSend-style WebRTC transfers with QR pairing, multi-file zipping & TURN fallback |

</div>

### Conversion Tools

<div align="center">

| Tool | What it does |
|---|---|
| Markdown ↔ PDF | Convert Markdown to PDF with live preview, or upload a PDF to extract editable Markdown (`/pdf-markdown-converter/`) |
| Markdown ↔ HTML | Auto-convert Markdown to clean HTML or HTML back to Markdown (`/html-markdown-converter/`) |
| YAML ↔ JSON | Auto-convert between YAML and JSON with file upload & validation errors |
| CSV ↔ JSON | Auto-convert between CSV and JSON with file upload & download |
| Excel ↔ CSV | Auto-convert between spreadsheets and CSV with file upload & download |
| Color Converter | Convert between RGB, HEX, and HSL |
| Regex Tester | Test regular expressions live |
| JSON ↔ XML | Auto-convert between JSON and XML with file upload & validation errors |

</div>

### Formatters

HTML Formatter · CSS Formatter · JavaScript Formatter · TypeScript Formatter · JSON Formatter · SQL Formatter

### Image Tools

<div align="center">

| Tool | What it does |
|---|---|
| Image Converter | Convert PNG, JPG, WebP, HEIC, HEIF |
| Image Compressor | Shrink images to a target file size |
| Image Resizer & Cropper | Resize and crop with live preview |
| Image Blur | Blur all or part of an image |
| Image Watermark | Add text or logo watermarks to images and PDFs with live preview |
| Background Remover | Remove image backgrounds via self-hosted `rembg` on the Azure image API with automatic local WebGPU/WASM fallback |
| Image to Text (OCR) | Extract text from images directly in your browser |
| Image to Base64 | Encode images as Base64 data URLs |
| Favicon Generator | Generate favicons in every size |
| OG Image Generator | Generate Open Graph social images |
| Image Upscaler | Enlarge images with Gaussian unsharp-mask sharpening |
| Image Placeholder | Generate placeholder images |

</div>

### Text & Developer Tools

<div align="center">

| Tool | What it does |
|---|---|
| IP Lookup | Look up IP address details |
| Credit Card Generator & Validator | Generate test cards, validate with Luhn |
| Fake Address & User Generator | Realistic fake data in 16 locales |
| UUID Generator | Generate UUIDs in bulk |
| Password Generator | Secure passwords with built-in strength analysis |
| Invoice & Receipt Generator | Create and download clean PDF invoices & receipts locally |
| Hash Generator | MD5, SHA-1, SHA-256, and more |
| Random String Generator | Random strings with custom alphabets |
| Base64 Encoder / Decoder | Encode & decode Base64 |
| JWT Decoder | Decode JWT headers & payloads |
| Lorem Ipsum Generator | Placeholder text in any length |
| Text Counter | Words, characters, sentences, reading time |
| Case Converter | UPPER, lower, Title, camel, snake, kebab |
| Duplicate Line Remover | Deduplicate lines in any text |
| Timestamp Converter | Unix ↔ human-readable dates |
| URL Tools | Encode, decode, parse URLs |
| Text to Speech | Read text aloud in the browser |
| Audio Converter | Convert audio formats in the browser |
| Domain Lookup | WHOIS & DNS records for any domain |
| HTTP Request Tester | Test API endpoints from the browser |
| Text Compare & Diff | Side-by-side text diff |
| Email, Phone & IBAN Validator | Validate emails, phones, IBANs |
| QR Generator | Generate QR codes for any text or URL |
| Meta Tag Generator | Generate SEO & Open Graph meta tags |
| Robots.txt Generator | Build and validate `robots.txt` rules |

</div>

### PDF Tools

The standalone PDF editor now lives on [PDFVerse](https://pdfverse.site/) — a dedicated
site with merging, splitting, extraction, conversion, compression, forms, OCR, and security
tools. On Toolverse, `/pdf-editor` and `/pdf-to-markdown` simply redirect there.

PDF compression itself remains available on Toolverse via the
[Image & PDF Compressor](https://toolversee.site/image-compressor/), and Markdown to PDF stays in the
Conversion Tools category.

---

## Screenshots

![Toolverse Scr-1](public/Scr-1.png)
![Toolverse Scr-2](public/Scr-2.png)
![Toolverse Scr-3](public/Scr-3.png)

---

## How it works

**Browser-first architecture.** The vast majority of tools run 100% client-side — formatters, converters, generators, and image tools never upload your input.

**P2P File Transfer.** Direct browser-to-browser file sharing via WebRTC data channels with DTLS encryption, QR/code pairing, multi-file auto-zipping, direct-to-disk streaming, and TURN relay fallback.

**Cloudflare Worker API.** Sharing tools (paste, URL shortener, image/file hosting) run on the Toolverse API — Cloudflare Workers with D1 metadata and R2 file storage.

**Download backend.** Media downloaders (YouTube 4K/1080p, Facebook & Instagram Reels, Pinterest, TikTok/X/LinkedIn, MP3 audio) are handled by a dedicated Node.js + `yt-dlp` + `ffmpeg` microservice running in Docker on an Azure Linux VM, terminated with automated Let's Encrypt HTTPS via Caddy.

**Image processing & backend.** OCR runs locally in the browser. Background removal and PDF compression run on the Toolverse image API (FastAPI + self-hosted `rembg`/`onnxruntime` + Ghostscript), deployed on Azure with automatic local WebGPU/WASM fallback for background removal.

**Chrome Extension.** A Manifest V3 companion extension injects download controls directly into video platforms, connects to Toolverse for rapid media conversion, and syncs with the `/downloads` manager (pause, resume, cancel, and speed/ETA tracking).

**PDF editor.** The standalone PDF editor lives on [PDFVerse](https://pdfverse.site/); the Toolverse `/pdf-editor` and `/pdf-to-markdown` routes redirect there.

---

## Tech Stack

### Frontend & Mobile

- **Next.js 16** (App Router) + **React 19**
- **TypeScript** · **Tailwind CSS 4**
- **Capacitor 8** (`@capacitor/core`, `@capacitor/android`, `@capacitor/ios`)
- Native Capacitor plugins: `@capacitor/app`, `@capacitor/filesystem`, `@capacitor/local-notifications`, `@capacitor/share`, `@capacitor/status-bar`
- **Apple Fluid Design System**: Ultra-frosted glassmorphic cards (`.apple-glass`), specular light accents (`.apple-specular`), midnight dark mode (`#070a14`), and adaptive responsive popovers
- `pdf-lib` — client-side PDF generation
- `browser-image-compression`, `heic2any` — image workflows
- `qrcode`, `xlsx`, `lamejs`, `bcryptjs`, `lucide-react`

### Download Backend (`download-server/`)

Deployed in Docker on an Azure Linux VM with Caddy reverse proxy:

- **Node.js 20 + Express** — API orchestration & format stream muxing
- **yt-dlp** — Multi-client video extraction (Android, iOS, Web client fallback)
- **ffmpeg** — Audio/video stream muxing & 320kbps MP3 conversion
- **Caddy 2** — Automatic Let's Encrypt TLS/SSL termination
- **Docker Compose** — Container orchestration with volume hot-reloading

### Browser Extension (`extension/`)

- **Manifest V3** Chrome & Edge extension
- **In-page injected controls** for YouTube video player
- **Auto video detection** & quick download popup
- **Download Manager bridge** for `/downloads` with pause, resume, cancel, and progress tracking

### Cloudflare API Worker (`backend/`)

- **Cloudflare Workers + Wrangler**
- **Cloudflare D1** — metadata
- **Cloudflare R2** — uploaded files & images

### Image Backend (`image-backend/`)

Deployed via Docker on Azure.

- **Python + FastAPI + Uvicorn** — API
- **`rembg` + `onnxruntime` + Pillow** — self-hosted AI background removal (configurable via `REMBG_MODEL`, defaults to `u2netp`)
- **Ghostscript** — PDF compression

---

## Project Structure

```txt
Toolverse/
├─ app/                          # Next.js App Router pages & tool routes
│  ├─ tools/                     # Tool index & category directory
│  ├─ youtube-downloader/        # YouTube video, MP3, 4K thumbnail & subtitle downloader UI
│  ├─ fb-ig-downloader/         # FB & IG Downloader (Facebook & Instagram media & stories UI)
│  ├─ video-downloader/          # All-in-One Video Downloader (TikTok, X, LinkedIn, Pinterest, Threads, Twitch, etc.)
│  ├─ music-downloader/          # Audio Downloader (YouTube, Spotify, Apple Music, Amazon Music, Tidal, Deezer, Shazam, Gaana, etc.)
│  ├─ paste/, paste-view/        # Paste creation & viewing
│  ├─ file-share/                # P2P WebRTC file sharing
│  ├─ downloads/                 # Extension download manager UI
│  ├─ pdf-markdown-converter/    # Bidirectional Markdown ↔ PDF converter
│  ├─ html-markdown-converter/   # Bidirectional Markdown ↔ HTML converter
│  ├─ screen-recorder/           # Screen Recorder (web + native Android MediaProjection plugin)
│  ├─ image-*/                   # Image processing tools (including OCR & background remover)
│  ├─ invoice-generator/         # Client-side PDF invoice & receipt generator
│  └─ *-formatter/               # Code & data formatters
├─ components/                   # Shared React components & UI primitives
├─ lib/                          # Shared helpers, apiBase, seoTools
├─ download-page/                # Standalone Netlify Android download page (index.html, qr.min.js, netlify.toml)
├─ download-server/              # Media download backend (Node.js + yt-dlp + Caddy)
├─ extension/                    # Manifest V3 Chrome Extension
├─ telegram-bot/                 # Companion Telegram bot service
├─ backend/                      # Cloudflare Worker API + D1 migrations
├─ image-backend/                # Python image-processing service
├─ public/                       # Static assets, icons, sitemap, robots, redirects
├─ resources/android-icons/       # Android launcher icons (Capacitor)
├─ capacitor.config.ts           # Capacitor mobile app config
├─ .github/workflows/android.yml # GitHub Actions Android APK build
├─ wrangler.jsonc                # OpenNext / Cloudflare frontend config
└─ package.json
```

---

## Getting Started

### Prerequisites

- Node.js 22+ and npm

### 1. Clone the repository

```bash
git clone https://github.com/Surya-1301/Toolverse.git
cd Toolverse
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment

Create a `.env.local` file in the project root:

```env
NEXT_PUBLIC_API_BASE_URL=....
NEXT_PUBLIC_IMAGE_API_BASE_URL=....
NEXT_PUBLIC_YT_BACKEND=....
```

> For local backend development, point these at your local backend server URLs.

### 4. Run the dev server

```bash
npm run dev
```

Open http://localhost:3000

---

## Environment Variables

<div align="center">

| Variable | Required | Description |
|---|---|---|
| `NEXT_PUBLIC_API_BASE_URL` | Yes | Base URL of the Cloudflare Worker API (sharing tools) |
| `NEXT_PUBLIC_IMAGE_API_BASE_URL` | Yes | Base URL of the image backend (background remover, PDF compression) |
| `NEXT_PUBLIC_YT_BACKEND` | Yes | Base URL of the media download backend |

</div>

> Keep local environment files out of version control. The repository ignores `.env*` and `*cookies.txt` files.

---

## Available Scripts

<div align="center">

| Command | Description |
|---|---|
| `npm run dev` | Start the dev server |
| `npm run build` | Production build (static export) |
| `npm run start` | Start the production server |
| `npm run lint` | Run ESLint |
| `npm run build:cloudflare` | Build with OpenNext for Cloudflare |
| `npm run preview:cloudflare` | Preview the Cloudflare build |
| `npm run deploy:cloudflare` | Build & deploy to Cloudflare Pages |
| `npm run build:mobile` | Export web build and sync to Capacitor Android & iOS |
| `npm run build:android` | Export web build and sync to Capacitor Android |
| `npm run build:ios` | Export web build and sync to Capacitor iOS |
| `npm run apk` | Build and compile debug Android APK locally |
| `npm run ios` | Build and open iOS project in Xcode |

</div>

---

## Privacy & File Handling

- **Browser tools:** files never leave the user's device. No upload, no tracking of file contents.
- **Sharing tools:** pastes, images, and files are uploaded to the Cloudflare API (D1 + R2) so they can be shared via link.
- **Server processing:** background removal, media extraction, and PDF compression are processed securely over HTTPS; temporary artifacts are deleted immediately after download.
- Full details: https://toolversee.site/privacy/
- Report abuse: https://toolversee.site/report-abuse/

---


## License

MIT — see [LICENSE](LICENSE).

---

