# Toolverse Telegram Bot

Connects Toolverse utilities directly to Telegram via chat commands, file/media handlers, and the Toolverse Telegram Mini App.

## Setup

1. Create a bot with [@BotFather](https://t.me/BotFather) on Telegram and copy the bot token.
2. Copy `.env.example` to `.env` and fill in `TELEGRAM_BOT_TOKEN`:

   ```bash
   cp .env.example .env
   ```

3. Install dependencies and start the bot:

   ```bash
   npm install
   npm run dev
   ```

For production:

```bash
npm run build
npm start
```

### Webhook mode (optional)

Set in `.env`:

```env
BOT_MODE=webhook
WEBHOOK_URL=https://your-bot-domain.com/webhook
PORT=3001
```

## Available Features

- **Mini App Launcher:** `/start`, `/tools`, `/app` open categorized menus and launch any Toolverse tool inside Telegram.
- **Share & Host:** `/short <url> [alias]`, `/paste <text>`, `/qr <text>`, or send any photo/file to host & get a share link.
- **Media Downloaders:** `/dl <url>` / `/yt <url>` (video), `/mp3 <url>` (audio), `/tts <text>` (text-to-speech MP3).
- **Image & PDF Processing:** Send any photo to compress, convert (PNG/WebP/JPG), or remove background; send a PDF to compress or share.
- **Dev & Network Tools:** `/ip <ip>`, `/ssl <domain>`, `/json <json>`, `/jwt <token>`, `/hash <text>`, `/b64e`, `/b64d`, `/uuid`, `/pass`, `/ts`, `/count`.
- **Auto-detect:** Paste any social/video URL, generic URL, or JWT directly in chat for instant action buttons.
