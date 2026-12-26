import os from "node:os";
import http from "node:http";
import crypto from "node:crypto";
import { Bot, Context, InlineKeyboard, InputFile, webhookCallback } from "grammy";
import { assertBotToken, CONFIG, groupStats, saveGroupPolicy, saveGroupStats } from "./config.js";
import {
  buildAllCommandsKeyboard,
  buildCategoryKeyboard,
  buildMainMenuKeyboard,
  formatAllCommandsText,
  formatCategoryText,
} from "./menus.js";
import { TOOL_CATEGORIES } from "./tools/catalog.js";
import {
  ALLOWED_SERVICES,
  getContainerLogs,
  hasDockerSocket,
  listToolverseContainers,
  restartContainer,
} from "./tools/dockerClient.js";
import { runAzureSshCommand, manageAzureEnv } from "./tools/sshClient.js";
import {
  checkSsl,
  compressPdfBuffer,
  createPaste,
  downloadMediaBuffer,
  getMediaInfo,
  lookupIp,
  removeBackgroundImage,
  shortenUrl,
  synthesizeTts,
  uploadFileToShare,
} from "./tools/apiClient.js";
import {
  blurImageBuffer,
  compressImageBuffer,
  computeHashes,
  convertCase,
  convertColor,
  convertImageBuffer,
  convertTimestamp,
  countTextStats,
  decodeJwtToken,
  deduplicateLines,
  formatJsonText,
  generateLorem,
  generatePassword,
  generateQrPng,
  generateUuids,
  resizeImageHalf,
} from "./tools/localTools.js";

const token = assertBotToken();
const bot = new Bot(token);

// Group restriction middleware: allow only configured groups and configured commands in groups.
bot.use(async (ctx, next) => {
  const chatType = ctx.chat?.type;
  if (chatType === "group" || chatType === "supergroup") {
    const text = ctx.message?.text || ctx.message?.caption || "";
    const cmdMatch = text.match(/^\/([a-zA-Z0-9_]+)(?:@[a-zA-Z0-9_]+)?(?:\s|$)/);
    const cmd = cmdMatch ? cmdMatch[1].toLowerCase() : null;

    // Always allow /myid (and admin group-policy commands) so admins can configure groups from Telegram
    if (cmd === "myid") {
      return next();
    }
    if (
      (cmd === "gallow" ||
        cmd === "gcmds" ||
        cmd === "gautodetect" ||
        cmd === "gcooldown" ||
        cmd === "gstat" ||
        cmd === "groupallow" ||
        cmd === "groupcmds" ||
        cmd === "groupautodetect" ||
        cmd === "groupcooldown" ||
        cmd === "stats") &&
      ctx.from?.id &&
      CONFIG.adminIds.has(ctx.from.id)
    ) {
      return next();
    }

    if (CONFIG.allowedGroupIds.size > 0 && !CONFIG.allowedGroupIds.has(ctx.chat!.id)) {
      return;
    }

    if (ctx.callbackQuery) {
      return next();
    }

    if (cmd) {
      const allowedSet = CONFIG.perGroupCommands.get(ctx.chat!.id) ?? CONFIG.groupAllowedCommands;
      if (allowedSet.size > 0 && !allowedSet.has(cmd)) {
        return;
      }
      if (
        CONFIG.groupCooldownSec > 0 &&
        (cmd === "dl" || cmd === "yt" || cmd === "mp3") &&
        ctx.from?.id &&
        !CONFIG.adminIds.has(ctx.from.id)
      ) {
        const cdKey = `${ctx.chat!.id}:${ctx.from.id}`;
        const lastAt = groupMediaCooldowns.get(cdKey) || 0;
        const elapsedSec = (Date.now() - lastAt) / 1000;
        if (elapsedSec < CONFIG.groupCooldownSec) {
          const waitSec = Math.ceil(CONFIG.groupCooldownSec - elapsedSec);
          await ctx.reply(`Please wait ${waitSec}s before using /${cmd} again in this group.`);
          return;
        }
        groupMediaCooldowns.set(cdKey, Date.now());
      }
      recordGroupCommand(ctx.chat!.id, "title" in ctx.chat! ? ctx.chat.title : undefined, cmd);
      return next();
    }

    if (!CONFIG.groupAutoDetect) {
      return;
    }
  }
  return next();
});

interface PendingFile {
  fileId: string;
  filename: string;
  mimeType: string;
  isImage: boolean;
  isPdf: boolean;
  createdAt: number;
}

interface PendingUrl {
  url: string;
  createdAt: number;
}

interface PendingMediaOption {
  url: string;
  title?: string;
  directUrl?: string;
  resources: Array<{ id?: string; quality?: string; ext?: string; audioOnly?: boolean; directUrl?: string }>;
  createdAt: number;
}

const pendingFiles = new Map<string, PendingFile>();
const pendingUrls = new Map<string, PendingUrl>();
const pendingMediaOptions = new Map<string, PendingMediaOption>();
const groupMediaCooldowns = new Map<string, number>();

function recordGroupCommand(chatId: number, title: string | undefined, cmd: string) {
  const existing = groupStats.get(chatId) || {
    title,
    totalCommands: 0,
    downloads: 0,
    commands: {},
    lastActiveAt: new Date().toISOString(),
  };
  if (title) existing.title = title;
  existing.totalCommands += 1;
  existing.commands[cmd] = (existing.commands[cmd] || 0) + 1;
  existing.lastActiveAt = new Date().toISOString();
  groupStats.set(chatId, existing);
  saveGroupStats();
}

function recordGroupDownload(ctx: Context) {
  const chatType = ctx.chat?.type;
  if (chatType !== "group" && chatType !== "supergroup") return;
  const chatId = ctx.chat!.id;
  const title = "title" in ctx.chat! ? ctx.chat.title : undefined;
  const existing = groupStats.get(chatId) || {
    title,
    totalCommands: 0,
    downloads: 0,
    commands: {},
    lastActiveAt: new Date().toISOString(),
  };
  if (title) existing.title = title;
  existing.downloads += 1;
  existing.lastActiveAt = new Date().toISOString();
  groupStats.set(chatId, existing);
  saveGroupStats();
}

function storePendingFile(entry: Omit<PendingFile, "createdAt">): string {
  const key = crypto.randomBytes(6).toString("hex");
  pendingFiles.set(key, { ...entry, createdAt: Date.now() });
  cleanupPendingMaps();
  return key;
}

function storePendingUrl(url: string): string {
  const key = crypto.randomBytes(6).toString("hex");
  pendingUrls.set(key, { url, createdAt: Date.now() });
  cleanupPendingMaps();
  return key;
}

function storePendingMediaOption(entry: Omit<PendingMediaOption, "createdAt">): string {
  const key = crypto.randomBytes(6).toString("hex");
  pendingMediaOptions.set(key, { ...entry, createdAt: Date.now() });
  cleanupPendingMaps();
  return key;
}

function cleanupPendingMaps() {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [k, v] of pendingFiles) {
    if (v.createdAt < cutoff) pendingFiles.delete(k);
  }
  for (const [k, v] of pendingUrls) {
    if (v.createdAt < cutoff) pendingUrls.delete(k);
  }
  for (const [k, v] of pendingMediaOptions) {
    if (v.createdAt < cutoff) pendingMediaOptions.delete(k);
  }
}

function getCommandArg(ctx: Context): string {
  const match = typeof ctx.match === "string" ? ctx.match.trim() : "";
  if (match) return match;
  const repliedText = ctx.message?.reply_to_message?.text?.trim();
  return repliedText || "";
}

async function downloadTelegramFile(fileId: string): Promise<Buffer> {
  const file = await bot.api.getFile(fileId);
  if (!file.file_path) {
    throw new Error("Telegram did not return a file path.");
  }
  const fileUrl = `https://api.telegram.org/file/bot${token}/${file.file_path}`;
  const res = await fetch(fileUrl);
  if (!res.ok) {
    throw new Error(`Failed to download file from Telegram (${res.status}).`);
  }
  return Buffer.from(await res.arrayBuffer());
}

const SOCIAL_MEDIA_URL_RE =
  /^https?:\/\/(?:www\.|m\.|vm\.|vt\.)?(?:youtube\.com|youtu\.be|instagram\.com|instagr\.am|facebook\.com|fb\.watch|tiktok\.com|twitter\.com|x\.com|pinterest\.com|pin\.it|archive\.org)\/\S+/i;

const GENERIC_URL_RE = /^https?:\/\/\S+$/i;
const JWT_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

function buildWelcomeText(): string {
  return [
    "*Welcome to Toolverse Bot*",
    "All Toolverse utilities directly inside Telegram chat.",
    "",
    "*All Commands:*",
    "• `/start`, `/help`, `/tools`, `/commands` — Open menu & show all commands",
    "• `/short <url> [alias]` — Shorten a URL",
    "• `/paste <text>` — Create a shareable paste",
    "• `/qr <text>` — Generate a QR code",
    "• `/dl <url>`, `/yt <url>`, `/mp3 <url>` — Download video or MP3",
    "• `/tts <text>` — Text to speech MP3",
    "• `/ip <ip>`, `/ssl <domain>`, `/http <url>` — Network tools",
    "• `/json`, `/jwt`, `/hash`, `/b64e`, `/b64d`, `/urlenc`, `/urldec`, `/regex` — Dev tools",
    "• `/uuid`, `/pass`, `/ts`, `/count`, `/case`, `/dedup`, `/color`, `/lorem` — Text & generators",
    "• `/myid`, `/gstat`, `/gallow`, `/gcmds`, `/gcooldown`, `/gautodetect` — Group & ID tools",
    "• `/stat`, `/health`, `/logs`, `/restart`, `/proxies`, `/proxycheck`, `/proxyusage`, `/env`, `/sh`, `/cmd` — Azure server controls",
    "",
    "*Tip:* Send any *photo*, *PDF/file*, or *URL* directly in chat for instant action buttons.",
  ].join("\n");
}

// Private bot guard: only allow users in ADMIN_TELEGRAM_IDS
bot.use(async (ctx, next) => {
  const userId = ctx.from?.id;

  if (CONFIG.adminIds.size === 0) {
    const text = ctx.message?.text?.trim() || "";
    if (text === "/myid" || text.startsWith("/myid@")) {
      return next();
    }
    if (ctx.callbackQuery) {
      await ctx.answerCallbackQuery({
        text: "Bot is locked until ADMIN_TELEGRAM_IDS is configured.",
        show_alert: true,
      });
      return;
    }
    await ctx.reply(
      `Bot is in private mode, but \`ADMIN_TELEGRAM_IDS\` is not set yet.\nSend \`/myid\` to get your ID, then add \`ADMIN_TELEGRAM_IDS=${userId ?? ""}\` to \`.env\` and restart.`,
      { parse_mode: "Markdown" },
    );
    return;
  }

  if (!userId || !CONFIG.adminIds.has(userId)) {
    if (ctx.callbackQuery) {
      await ctx.answerCallbackQuery({
        text: "This is a private bot.",
        show_alert: true,
      });
      return;
    }
    if (ctx.message) {
      await ctx.reply("This is a private bot.");
    }
    return;
  }

  return next();
});

bot.command(["start", "help", "tools", "commands"], async (ctx) => {
  await ctx.reply(buildWelcomeText(), {
    parse_mode: "Markdown",
    reply_markup: buildMainMenuKeyboard(),
  });
});

bot.command("short", async (ctx) => {
  const arg = getCommandArg(ctx);
  if (!arg) {
    return ctx.reply("Usage: `/short https://example.com [custom-alias]`", {
      parse_mode: "Markdown",
    });
  }
  const [url, alias] = arg.split(/\s+/, 2);
  try {
    const result = await shortenUrl(url, alias);
    await ctx.reply(
      `Short URL created:\n${result.fullShortUrl}\n\nTarget: ${result.longUrl}`,
    );
  } catch (err) {
    await ctx.reply(`Error: ${(err as Error).message}`);
  }
});

bot.command("paste", async (ctx) => {
  const arg = getCommandArg(ctx);
  if (!arg) {
    return ctx.reply("Usage: `/paste <text>` or reply to a message with `/paste`", {
      parse_mode: "Markdown",
    });
  }
  try {
    const result = await createPaste(arg);
    await ctx.reply(
      `Paste created:\n${result.fullPasteUrl}\nRaw: ${result.fullRawUrl}`,
    );
  } catch (err) {
    await ctx.reply(`Error: ${(err as Error).message}`);
  }
});

bot.command("qr", async (ctx) => {
  const arg = getCommandArg(ctx);
  if (!arg) {
    return ctx.reply("Usage: `/qr <text or URL>`", { parse_mode: "Markdown" });
  }
  try {
    const png = await generateQrPng(arg);
    await ctx.replyWithPhoto(new InputFile(png, "toolverse-qr.png"), {
      caption: `QR Code for: ${arg.slice(0, 120)}`,
    });
  } catch (err) {
    await ctx.reply(`Error: ${(err as Error).message}`);
  }
});

bot.command("tts", async (ctx) => {
  const arg = getCommandArg(ctx);
  if (!arg) {
    return ctx.reply("Usage: `/tts <text>` or reply to a message with `/tts`", {
      parse_mode: "Markdown",
    });
  }
  try {
    await ctx.replyWithChatAction("upload_voice");
    const audio = await synthesizeTts(arg);
    await ctx.replyWithAudio(new InputFile(audio, "toolverse-speech.mp3"), {
      title: "Toolverse TTS",
    });
  } catch (err) {
    await ctx.reply(`Error: ${(err as Error).message}`);
  }
});

async function handleMediaDownload(
  ctx: Context,
  url: string,
  audioOnly: boolean,
  selectedResource?: { id?: string; directUrl?: string; audioFormat?: string },
) {
  const statusMsg = await ctx.reply(
    audioOnly ? `Fetching ${(selectedResource?.audioFormat || "mp3").toUpperCase()} audio...` : "Downloading media...",
  );
  try {
    let infoTitle = "Toolverse Media";
    let chosen = selectedResource;
    let fallbackDirectUrl: string | undefined = selectedResource?.directUrl;

    if (!chosen || (audioOnly && !chosen.id && !chosen.directUrl)) {
      const info = await getMediaInfo(url);
      infoTitle = info.title || infoTitle;
      const resources = info.resources || [];
      chosen = audioOnly
        ? resources.find((r) => r.audioOnly) || resources[0]
        : resources.find((r) => !r.audioOnly) || resources[0];
      fallbackDirectUrl = chosen?.directUrl || info.directUrl;
    }

    await ctx.replyWithChatAction(
      audioOnly ? "upload_voice" : "upload_video",
    );

    const downloaded = await downloadMediaBuffer(url, {
      formatId: chosen?.id,
      audioOnly,
      audioFormat: selectedResource?.audioFormat,
      directUrl: fallbackDirectUrl,
    });

    const sizeMb = downloaded.buffer.byteLength / (1024 * 1024);
    const directParams = new URLSearchParams({ url });
    if (chosen?.id) directParams.set("format_id", chosen.id);
    if (audioOnly) directParams.set("audio", "1");
    if (selectedResource?.audioFormat) directParams.set("audio_format", selectedResource.audioFormat);
    const directLink = `${CONFIG.ytBackend}/api/download?${directParams.toString()}`;

    if (sizeMb > 100) {
      await ctx.api.editMessageText(
        ctx.chat!.id,
        statusMsg.message_id,
        `${infoTitle} is ${sizeMb.toFixed(1)} MB (limit is 100 MB).\n\nDownload directly:\n${directLink}`,
      );
      return;
    }

    try {
      if (audioOnly) {
        await ctx.replyWithAudio(
          new InputFile(downloaded.buffer, downloaded.filename),
          { caption: infoTitle },
        );
      } else if (downloaded.contentType.startsWith("image/")) {
        await ctx.replyWithPhoto(
          new InputFile(downloaded.buffer, downloaded.filename),
          { caption: infoTitle },
        );
      } else {
        await ctx.replyWithVideo(
          new InputFile(downloaded.buffer, downloaded.filename),
          { caption: infoTitle },
        );
      }
    } catch (uploadErr) {
      const msg = String((uploadErr as Error)?.message || uploadErr);
      if (msg.includes("413") || /too large/i.test(msg)) {
        await ctx.api.editMessageText(
          ctx.chat!.id,
          statusMsg.message_id,
          `${infoTitle} (${sizeMb.toFixed(1)} MB) exceeded Telegram's upload limit.\n\nDownload directly:\n${directLink}`,
        );
        return;
      }
      throw uploadErr;
    }
    await ctx.api.deleteMessage(ctx.chat!.id, statusMsg.message_id).catch(() => {});
    recordGroupDownload(ctx);
  } catch (err) {
    await ctx.api
      .editMessageText(
        ctx.chat!.id,
        statusMsg.message_id,
        `Download failed: ${(err as Error).message}`,
      )
      .catch(() => {});
  }
}

async function showMediaOptions(ctx: Context, url: string) {
  const statusMsg = await ctx.reply("Fetching available formats...");
  try {
    const info = await getMediaInfo(url);
    const resources = info.resources || [];

    // Deduplicate video qualities (up to 6)
    const seen = new Set<string>();
    const videoOpts: Array<{ id?: string; quality?: string; ext?: string; audioOnly?: boolean; directUrl?: string }> = [];
    for (const r of resources) {
      if (r.audioOnly) continue;
      const rawLabel = r.quality ?? r.ext ?? r.id ?? "Video";
      const label =
        typeof r.quality === "number"
          ? `${r.quality}p`
          : String(rawLabel).trim() || "Video";
      if (!seen.has(label)) {
        seen.add(label);
        videoOpts.push({ ...r, quality: label });
      }
      if (videoOpts.length >= 6) break;
    }

    // If no multiple video options exist, download directly
    if (videoOpts.length <= 1 && !resources.some((r) => r.audioOnly)) {
      await ctx.api.deleteMessage(ctx.chat!.id, statusMsg.message_id).catch(() => {});
      await handleMediaDownload(ctx, url, false, videoOpts[0] || resources[0]);
      return;
    }

    const key = storePendingMediaOption({
      url,
      title: info.title,
      directUrl: info.directUrl,
      resources: videoOpts,
    });

    const kb = new InlineKeyboard();
    videoOpts.forEach((opt, idx) => {
      const label = opt.quality || opt.ext?.toUpperCase() || `Option ${idx + 1}`;
      kb.text(`🎬 ${label}`, `dlopt:${key}:${idx}`);
      if (idx % 2 === 1) kb.row();
    });
    if (videoOpts.length % 2 === 1) kb.row();
    kb.text("🎵 Audio (MP3)", `dlopt:${key}:mp3`);

    await ctx.api.editMessageText(
      ctx.chat!.id,
      statusMsg.message_id,
      `*${(info.title || "Media").replace(/[*_`[\]]/g, "")}*\nChoose a quality or format:`,
      { parse_mode: "Markdown", reply_markup: kb },
    );
  } catch (err) {
    await ctx.api
      .editMessageText(
        ctx.chat!.id,
        statusMsg.message_id,
        `Failed to fetch formats: ${(err as Error).message}`,
      )
      .catch(() => {});
  }
}

const SUPPORTED_DL_SITES =
  "YouTube, Instagram, Facebook, TikTok, X (Twitter), LinkedIn, Pinterest, Threads, Twitch, Vimeo, Dailymotion, Snapchat, ShareChat, Moj";
const SUPPORTED_YT_SITES = "YouTube, YouTube Shorts, YouTube Music";
const SUPPORTED_MP3_SITES =
  "YouTube, YouTube Music, Spotify, Apple Music, Amazon Music, Tidal, Deezer, Shazam, Gaana, JioSaavn, SoundCloud, Bandcamp, Internet Archive, Mixcloud, Audiomack";

bot.command("dl", async (ctx) => {
  const arg = getCommandArg(ctx);
  if (!arg || !GENERIC_URL_RE.test(arg)) {
    return ctx.reply(
      `Usage: \`/dl <video or post URL>\`\n\n*Supported sites:* ${SUPPORTED_DL_SITES}`,
      { parse_mode: "Markdown" },
    );
  }
  await showMediaOptions(ctx, arg);
});

bot.command("yt", async (ctx) => {
  const arg = getCommandArg(ctx);
  if (!arg || !GENERIC_URL_RE.test(arg)) {
    return ctx.reply(
      `Usage: \`/yt <YouTube URL>\`\n\n*Supported sites:* ${SUPPORTED_YT_SITES}`,
      { parse_mode: "Markdown" },
    );
  }
  await showMediaOptions(ctx, arg);
});

async function showAudioOptions(ctx: Context, url: string) {
  const statusMsg = await ctx.reply("Fetching audio track info...");
  try {
    const info = await getMediaInfo(url);
    const key = storePendingMediaOption({
      url,
      title: info.title || "Audio",
      directUrl: info.directUrl,
      resources: [],
    });

    const kb = new InlineKeyboard()
      .text("🎵 MP3", `mp3opt:${key}:mp3`)
      .text("💿 FLAC", `mp3opt:${key}:flac`)
      .text("🍎 ALAC", `mp3opt:${key}:alac`)
      .row()
      .text("🎧 M4A", `mp3opt:${key}:m4a`)
      .text("🔊 WAV", `mp3opt:${key}:wav`)
      .row()
      .text("🎼 OGG", `mp3opt:${key}:ogg`)
      .text("🎙️ OPUS", `mp3opt:${key}:opus`)
      .row()
      .text("📝 Lyrics (.lrc)", `mp3opt:${key}:lrc`);

    await ctx.api.editMessageText(
      ctx.chat!.id,
      statusMsg.message_id,
      `*${(info.title || "Audio").replace(/[*_`[\]]/g, "")}*\nChoose an audio format or download synced lyrics:`,
      { parse_mode: "Markdown", reply_markup: kb },
    );
  } catch (err) {
    await ctx.api
      .editMessageText(
        ctx.chat!.id,
        statusMsg.message_id,
        `Failed to fetch audio info: ${(err as Error).message}`,
      )
      .catch(() => {});
  }
}

bot.command("mp3", async (ctx) => {
  const arg = getCommandArg(ctx);
  if (!arg || !GENERIC_URL_RE.test(arg)) {
    return ctx.reply(
      `Usage: \`/mp3 <video or music URL>\`\n\n*Supported sites:* ${SUPPORTED_MP3_SITES}`,
      { parse_mode: "Markdown" },
    );
  }
  await showAudioOptions(ctx, arg);
});

bot.command("ip", async (ctx) => {
  const arg = getCommandArg(ctx);
  if (!arg) {
    return ctx.reply("Usage: `/ip <IPv4 or IPv6>`", { parse_mode: "Markdown" });
  }
  try {
    const data = await lookupIp(arg);
    const lines = [
      `*IP Lookup:* \`${data.ip || arg}\``,
      `Location: ${[data.city, data.region, data.country].filter(Boolean).join(", ") || "N/A"}`,
      `ISP / Org: ${data.isp || data.asOrganization || "N/A"}`,
      `ASN: ${data.asn || "N/A"}`,
      `Timezone: ${data.timezone || "N/A"}`,
    ];
    await ctx.reply(lines.join("\n"), { parse_mode: "Markdown" });
  } catch (err) {
    await ctx.reply(`Error: ${(err as Error).message}`);
  }
});

bot.command("ssl", async (ctx) => {
  const arg = getCommandArg(ctx);
  if (!arg) {
    return ctx.reply("Usage: `/ssl example.com`", { parse_mode: "Markdown" });
  }
  try {
    const data = await checkSsl(arg);
    const certs = (data.certificates || []).slice(0, 5);
    if (certs.length === 0) {
      return ctx.reply(`No certificate records found for ${data.domain || arg}.`);
    }
    const lines = [
      `*SSL Certificates for ${data.domain || arg}:*`,
      ...certs.map(
        (c, idx) =>
          `${idx + 1}. \`${c.commonName || "N/A"}\`\n   Issuer: ${c.issuerName || "N/A"}\n   Valid: ${c.notBefore?.slice(0, 10) || "?"} -> ${c.notAfter?.slice(0, 10) || "?"}`,
      ),
    ];
    await ctx.reply(lines.join("\n"), { parse_mode: "Markdown" });
  } catch (err) {
    await ctx.reply(`Error: ${(err as Error).message}`);
  }
});

bot.command("json", async (ctx) => {
  const arg = getCommandArg(ctx);
  if (!arg) {
    return ctx.reply("Usage: `/json {\"hello\":\"world\"}`", {
      parse_mode: "Markdown",
    });
  }
  try {
    const formatted = formatJsonText(arg);
    if (formatted.length > 3800) {
      await ctx.replyWithDocument(
        new InputFile(Buffer.from(formatted, "utf8"), "formatted.json"),
      );
    } else {
      await ctx.reply(`\`\`\`json\n${formatted}\n\`\`\``, {
        parse_mode: "Markdown",
      });
    }
  } catch (err) {
    await ctx.reply(`Invalid JSON: ${(err as Error).message}`);
  }
});

bot.command("jwt", async (ctx) => {
  const arg = getCommandArg(ctx);
  if (!arg) {
    return ctx.reply("Usage: `/jwt <token>`", { parse_mode: "Markdown" });
  }
  try {
    const decoded = decodeJwtToken(arg);
    const text = [
      "*Header:*",
      `\`\`\`json\n${JSON.stringify(decoded.header, null, 2)}\n\`\`\``,
      "*Payload:*",
      `\`\`\`json\n${JSON.stringify(decoded.payload, null, 2)}\n\`\`\``,
    ].join("\n");
    await ctx.reply(text, { parse_mode: "Markdown" });
  } catch (err) {
    await ctx.reply(`Error: ${(err as Error).message}`);
  }
});

bot.command("b64e", async (ctx) => {
  const arg = getCommandArg(ctx);
  if (!arg) return ctx.reply("Usage: `/b64e <text>`", { parse_mode: "Markdown" });
  const encoded = Buffer.from(arg, "utf8").toString("base64");
  await ctx.reply(`\`${encoded}\``, { parse_mode: "Markdown" });
});

bot.command("b64d", async (ctx) => {
  const arg = getCommandArg(ctx);
  if (!arg) return ctx.reply("Usage: `/b64d <base64>`", { parse_mode: "Markdown" });
  const decoded = Buffer.from(arg, "base64").toString("utf8");
  await ctx.reply(decoded || "(empty)");
});

bot.command("hash", async (ctx) => {
  const arg = getCommandArg(ctx);
  if (!arg) return ctx.reply("Usage: `/hash <text>`", { parse_mode: "Markdown" });
  const h = computeHashes(arg);
  await ctx.reply(
    [
      `MD5: \`${h.md5}\``,
      `SHA-1: \`${h.sha1}\``,
      `SHA-256: \`${h.sha256}\``,
      `SHA-512: \`${h.sha512}\``,
    ].join("\n"),
    { parse_mode: "Markdown" },
  );
});

bot.command("uuid", async (ctx) => {
  const count = Number(getCommandArg(ctx)) || 1;
  const list = generateUuids(count);
  await ctx.reply(list.map((u) => `\`${u}\``).join("\n"), {
    parse_mode: "Markdown",
  });
});

bot.command("pass", async (ctx) => {
  const len = Number(getCommandArg(ctx)) || 16;
  const pw = generatePassword(len);
  await ctx.reply(`\`${pw}\``, { parse_mode: "Markdown" });
});

bot.command("ts", async (ctx) => {
  const arg = getCommandArg(ctx);
  try {
    const res = convertTimestamp(arg);
    await ctx.reply(
      [
        `Unix (s): \`${res.unixSeconds}\``,
        `Unix (ms): \`${res.unixMillis}\``,
        `ISO 8601: \`${res.iso}\``,
        `UTC: \`${res.utc}\``,
      ].join("\n"),
      { parse_mode: "Markdown" },
    );
  } catch (err) {
    await ctx.reply(`Error: ${(err as Error).message}`);
  }
});

bot.command("count", async (ctx) => {
  const arg = getCommandArg(ctx);
  if (!arg) return ctx.reply("Usage: `/count <text>`", { parse_mode: "Markdown" });
  const s = countTextStats(arg);
  await ctx.reply(
    [
      `Words: *${s.words}*`,
      `Characters: *${s.chars}* (${s.charsNoSpaces} without spaces)`,
      `Lines: *${s.lines}*`,
      `UTF-8 Bytes: *${s.bytes}*`,
    ].join("\n"),
    { parse_mode: "Markdown" },
  );
});

bot.command("urlenc", async (ctx) => {
  const arg = getCommandArg(ctx);
  if (!arg) return ctx.reply("Usage: `/urlenc <text>`", { parse_mode: "Markdown" });
  await ctx.reply(`\`${encodeURIComponent(arg)}\``, { parse_mode: "Markdown" });
});

bot.command("urldec", async (ctx) => {
  const arg = getCommandArg(ctx);
  if (!arg) return ctx.reply("Usage: `/urldec <encoded>`", { parse_mode: "Markdown" });
  try {
    await ctx.reply(decodeURIComponent(arg));
  } catch {
    await ctx.reply("Invalid URL-encoded string.");
  }
});

bot.command("case", async (ctx) => {
  const arg = getCommandArg(ctx);
  const spaceIdx = arg.indexOf(" ");
  if (spaceIdx === -1) {
    return ctx.reply(
      "Usage: `/case <upper|lower|title|camel|snake> <text>`",
      { parse_mode: "Markdown" },
    );
  }
  const mode = arg.slice(0, spaceIdx).trim();
  const text = arg.slice(spaceIdx + 1).trim();
  try {
    await ctx.reply(convertCase(mode, text));
  } catch (err) {
    await ctx.reply(`Error: ${(err as Error).message}`);
  }
});

bot.command("dedup", async (ctx) => {
  const arg = getCommandArg(ctx);
  if (!arg) {
    return ctx.reply("Usage: `/dedup <multiline text>` (or reply to a message)", {
      parse_mode: "Markdown",
    });
  }
  const { result, removed } = deduplicateLines(arg);
  await ctx.reply(`Removed ${removed} duplicate line(s):\n\n${result}`);
});

bot.command("lorem", async (ctx) => {
  const count = Number(getCommandArg(ctx)) || 1;
  await ctx.reply(generateLorem(count));
});

bot.command("color", async (ctx) => {
  const arg = getCommandArg(ctx);
  if (!arg) {
    return ctx.reply("Usage: `/color #ff5500` or `/color rgb(255, 85, 0)`", {
      parse_mode: "Markdown",
    });
  }
  try {
    const c = convertColor(arg);
    await ctx.reply(
      [`HEX: \`${c.hex}\``, `RGB: \`${c.rgb}\``, `HSL: \`${c.hsl}\``].join("\n"),
      { parse_mode: "Markdown" },
    );
  } catch (err) {
    await ctx.reply(`Error: ${(err as Error).message}`);
  }
});

bot.command("http", async (ctx) => {
  const arg = getCommandArg(ctx);
  if (!arg || !GENERIC_URL_RE.test(arg)) {
    return ctx.reply("Usage: `/http https://example.com`", {
      parse_mode: "Markdown",
    });
  }
  const start = Date.now();
  try {
    const res = await fetch(arg, { signal: AbortSignal.timeout(8000) });
    const ms = Date.now() - start;
    const body = (await res.text()).slice(0, 1200);
    await ctx.reply(
      `HTTP *${res.status} ${res.statusText}* (${ms}ms)\n\`\`\`\n${body}\n\`\`\``,
      { parse_mode: "Markdown" },
    );
  } catch (err) {
    await ctx.reply(`HTTP Error: ${(err as Error).message}`);
  }
});

bot.command("regex", async (ctx) => {
  const arg = getCommandArg(ctx);
  const sep = arg.indexOf("|");
  if (sep === -1) {
    return ctx.reply("Usage: `/regex <pattern> | <text>`", {
      parse_mode: "Markdown",
    });
  }
  const pattern = arg.slice(0, sep).trim();
  const text = arg.slice(sep + 1).trim();
  try {
    const re = new RegExp(pattern, "g");
    const matches = [...text.matchAll(re)].map((m) => m[0]);
    await ctx.reply(
      matches.length
        ? `Matched ${matches.length}:\n${matches.map((m) => `• \`${m}\``).join("\n")}`
        : "No matches.",
      { parse_mode: "Markdown" },
    );
  } catch (err) {
    await ctx.reply(`Invalid regex: ${(err as Error).message}`);
  }
});

// Callback queries: category menus, file actions, URL actions
bot.on("callback_query:data", async (ctx) => {
  const data = ctx.callbackQuery.data;

  if (data === "menu:main") {
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(buildWelcomeText(), {
      parse_mode: "Markdown",
      reply_markup: buildMainMenuKeyboard(),
    });
    return;
  }

  if (data === "menu:all") {
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(formatAllCommandsText(), {
      parse_mode: "Markdown",
      reply_markup: buildAllCommandsKeyboard(),
    });
    return;
  }

  if (data.startsWith("cat:")) {
    const catId = data.slice(4);
    const category = TOOL_CATEGORIES.find((c) => c.id === catId);
    if (!category) {
      return ctx.answerCallbackQuery({ text: "Category not found." });
    }
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(formatCategoryText(category), {
      parse_mode: "Markdown",
      reply_markup: buildCategoryKeyboard(category),
    });
    return;
  }

  if (data.startsWith("tool:")) {
    const toolId = data.slice(5);
    await ctx.answerCallbackQuery();
    if (toolId === "uuid") {
      return ctx.reply(`\`${generateUuids(1)[0]}\``, { parse_mode: "Markdown" });
    }
    if (toolId === "pass") {
      return ctx.reply(`\`${generatePassword(16)}\``, { parse_mode: "Markdown" });
    }
    if (toolId === "ts") {
      const res = convertTimestamp();
      return ctx.reply(
        `Unix (s): \`${res.unixSeconds}\`\nISO: \`${res.iso}\``,
        { parse_mode: "Markdown" },
      );
    }
    if (toolId === "lorem") {
      return ctx.reply(generateLorem(1));
    }
    const found = TOOL_CATEGORIES.flatMap((c) => c.tools).find((t) => t.id === toolId);
    if (found) {
      return ctx.reply(`*${found.name}*\nUsage: \`${found.usage}\``, {
        parse_mode: "Markdown",
      });
    }
    return;
  }

  if (data.startsWith("mp3opt:")) {
    const [, key, choice] = data.split(":");
    const item = pendingMediaOptions.get(key);
    if (!item) {
      return ctx.answerCallbackQuery({
        text: "Options expired. Please send /mp3 again.",
        show_alert: true,
      });
    }
    await ctx.answerCallbackQuery();
    if (choice === "lrc") {
      try {
        const q = item.title || item.url;
        const lrcRes = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`);
        if (!lrcRes.ok) throw new Error(`LRCLIB returned ${lrcRes.status}`);
        const matches = (await lrcRes.json()) as Array<{ syncedLyrics?: string; plainLyrics?: string }>;
        const best = matches.find((m) => m.syncedLyrics) || matches.find((m) => m.plainLyrics);
        const text = best?.syncedLyrics || best?.plainLyrics;
        if (!text) {
          await ctx.reply("No synced lyrics found for this track.");
          return;
        }
        const ext = best?.syncedLyrics ? "lrc" : "txt";
        const safeName = (item.title || "lyrics").replace(/[/\\?%*:|"<>#]/g, "-").slice(0, 60);
        await ctx.replyWithDocument(new InputFile(Buffer.from(text, "utf8"), `${safeName}.${ext}`), {
          caption: `${item.title || "Lyrics"} (.${ext})`,
        });
      } catch (err) {
        await ctx.reply(`Lyrics lookup failed: ${(err as Error).message}`);
      }
      return;
    }
    await handleMediaDownload(ctx, item.url, true, { audioFormat: choice });
    return;
  }

  if (data.startsWith("dlopt:")) {
    const [, key, choice] = data.split(":");
    const item = pendingMediaOptions.get(key);
    if (!item) {
      return ctx.answerCallbackQuery({
        text: "Options expired. Please send the command again.",
        show_alert: true,
      });
    }
    await ctx.answerCallbackQuery();
    if (choice === "mp3") {
      await handleMediaDownload(ctx, item.url, true);
    } else {
      const idx = Number(choice);
      const res = Number.isInteger(idx) ? item.resources[idx] : undefined;
      await handleMediaDownload(ctx, item.url, false, res || { directUrl: item.directUrl });
    }
    return;
  }

  if (data.startsWith("url:")) {
    const [, action, key] = data.split(":");
    const item = pendingUrls.get(key);
    if (!item) {
      return ctx.answerCallbackQuery({
        text: "Link expired. Please send the URL again.",
        show_alert: true,
      });
    }
    await ctx.answerCallbackQuery();
    if (action === "dl") {
      await handleMediaDownload(ctx, item.url, false);
    } else if (action === "mp3") {
      await handleMediaDownload(ctx, item.url, true);
    } else if (action === "short") {
      try {
        const res = await shortenUrl(item.url);
        await ctx.reply(`Short URL:\n${res.fullShortUrl}`);
      } catch (err) {
        await ctx.reply(`Error: ${(err as Error).message}`);
      }
    } else if (action === "qr") {
      const png = await generateQrPng(item.url);
      await ctx.replyWithPhoto(new InputFile(png, "toolverse-qr.png"));
    }
    return;
  }

  if (data.startsWith("file:")) {
    const [, action, key] = data.split(":");
    const item = pendingFiles.get(key);
    if (!item) {
      return ctx.answerCallbackQuery({
        text: "File session expired. Please send the file again.",
        show_alert: true,
      });
    }
    await ctx.answerCallbackQuery({ text: "Processing..." });
    try {
      const buffer = await downloadTelegramFile(item.fileId);

      if (action === "sharefile") {
        const res = await uploadFileToShare(buffer, item.filename, item.mimeType);
        await ctx.reply(
          `File uploaded to Toolverse:\nShare: ${res.shareUrl}\nDownload: ${res.fullDownloadUrl}`,
        );
      } else if (action === "compressimg") {
        const out = await compressImageBuffer(buffer);
        const savedPct = Math.max(
          0,
          Math.round((1 - out.compressedBytes / out.originalBytes) * 100),
        );
        await ctx.replyWithDocument(
          new InputFile(out.buffer, `compressed.${out.format}`),
          {
            caption: `Compressed: ${(out.originalBytes / 1024).toFixed(1)} KB -> ${(out.compressedBytes / 1024).toFixed(1)} KB (${savedPct}% smaller)`,
          },
        );
      } else if (action === "topng" || action === "tojpg" || action === "towebp") {
        const target =
          action === "topng" ? "png" : action === "tojpg" ? "jpg" : "webp";
        const converted = await convertImageBuffer(buffer, target);
        await ctx.replyWithDocument(
          new InputFile(converted, `converted.${target}`),
        );
      } else if (action === "removebg") {
        const out = await removeBackgroundImage(
          buffer,
          item.filename,
          item.mimeType,
        );
        await ctx.replyWithDocument(
          new InputFile(out, "toolverse-nobg.png"),
          { caption: "Background removed" },
        );
      } else if (action === "compresspdf") {
        const out = await compressPdfBuffer(buffer, item.filename);
        await ctx.replyWithDocument(
          new InputFile(out, `compressed-${item.filename}`),
          { caption: "Compressed PDF" },
        );
      } else if (action === "blurimg") {
        const out = await blurImageBuffer(buffer);
        await ctx.replyWithDocument(new InputFile(out, "blurred.png"), {
          caption: "Blurred image",
        });
      } else if (action === "resize50") {
        const out = await resizeImageHalf(buffer);
        await ctx.replyWithDocument(new InputFile(out.buffer, "resized.png"), {
          caption: `Resized to ${out.width}x${out.height}`,
        });
      } else if (action === "imgb64") {
        const b64 = `data:${item.mimeType};base64,${buffer.toString("base64")}`;
        await ctx.replyWithDocument(
          new InputFile(Buffer.from(b64, "utf8"), "image-base64.txt"),
          { caption: `Base64 (${b64.length} chars)` },
        );
      }
    } catch (err) {
      await ctx.reply(`Error: ${(err as Error).message}`);
    }
  }
});

// Photo upload -> instant image tool actions
bot.on("message:photo", async (ctx) => {
  const photos = ctx.message.photo;
  const largest = photos[photos.length - 1];
  const key = storePendingFile({
    fileId: largest.file_id,
    filename: `photo-${Date.now()}.jpg`,
    mimeType: "image/jpeg",
    isImage: true,
    isPdf: false,
  });

  const kb = new InlineKeyboard()
    .text("Compress Image", `file:compressimg:${key}`)
    .row()
    .text("To PNG", `file:topng:${key}`)
    .text("To WebP", `file:towebp:${key}`)
    .text("To JPG", `file:tojpg:${key}`)
    .row()
    .text("Resize 50%", `file:resize50:${key}`)
    .text("Blur Image", `file:blurimg:${key}`)
    .text("To Base64", `file:imgb64:${key}`)
    .row()
    .text("Remove Background", `file:removebg:${key}`);

  await ctx.reply("Choose an action for this image:", { reply_markup: kb });
});

// Document upload -> image/PDF/file share actions
bot.on("message:document", async (ctx) => {
  const doc = ctx.message.document;
  const mime = doc.mime_type || "application/octet-stream";
  const filename = doc.file_name || `file-${Date.now()}`;
  const isImage = mime.startsWith("image/") && mime !== "image/svg+xml";
  const isPdf = mime === "application/pdf" || filename.toLowerCase().endsWith(".pdf");

  const key = storePendingFile({
    fileId: doc.file_id,
    filename,
    mimeType: mime,
    isImage,
    isPdf,
  });

  const kb = new InlineKeyboard().text("Share File (Link)", `file:sharefile:${key}`);
  if (isImage) {
    kb.row()
      .text("Compress", `file:compressimg:${key}`)
      .text("To PNG", `file:topng:${key}`)
      .text("To WebP", `file:towebp:${key}`);
  } else if (isPdf) {
    kb.text("Compress PDF", `file:compresspdf:${key}`);
  }

  await ctx.reply(`Choose an action for \`${filename}\`:`, {
    parse_mode: "Markdown",
    reply_markup: kb,
  });
});

function isAdmin(ctx: Context): boolean {
  const userId = ctx.from?.id;
  return Boolean(userId && CONFIG.adminIds.has(userId));
}

async function requireAdmin(ctx: Context): Promise<boolean> {
  if (CONFIG.adminIds.size === 0) {
    await ctx.reply(
      `Admin access is not configured yet. Set \`ADMIN_TELEGRAM_IDS=${ctx.from?.id ?? ""}\` in \`.env\` and restart the bot.`,
      { parse_mode: "Markdown" },
    );
    return false;
  }
  if (!isAdmin(ctx)) {
    await ctx.reply("Unauthorized. This command is restricted to server admins.");
    return false;
  }
  return true;
}

async function pingEndpoint(url: string): Promise<string> {
  const start = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    return `UP (${res.status}, ${Date.now() - start}ms)`;
  } catch (err) {
    return `DOWN (${(err as Error).message})`;
  }
}

bot.command("myid", async (ctx) => {
  const isGroup = ctx.chat?.type === "group" || ctx.chat?.type === "supergroup";
  const msg = isGroup
    ? `Your Telegram User ID: \`${ctx.from?.id ?? "unknown"}\`\nGroup Chat ID: \`${ctx.chat?.id ?? "unknown"}\``
    : `Your Telegram User ID: \`${ctx.from?.id ?? "unknown"}\``;
  await ctx.reply(msg, {
    parse_mode: "Markdown",
  });
});

function formatGroupPolicyStatus(): string {
  const groups = CONFIG.allowedGroupIds.size
    ? [...CONFIG.allowedGroupIds].map((id) => `\`${id}\``).join(", ")
    : "_all groups allowed_";
  const cmds = CONFIG.groupAllowedCommands.size
    ? [...CONFIG.groupAllowedCommands].map((c) => `/${c}`).join(", ")
    : "_all commands allowed_";
  const perGroup = [...CONFIG.perGroupCommands.entries()]
    .map(([gid, set]) => `  • \`${gid}\`: ${set.size ? [...set].map((c) => `/${c}`).join(", ") : "_all_"}`)
    .join("\n");
  return (
    `*Group Policy*\n` +
    `• Allowed groups: ${groups}\n` +
    `• Default group commands: ${cmds}\n` +
    (perGroup ? `• Per-group overrides:\n${perGroup}\n` : "") +
    `• Group cooldown: \`${CONFIG.groupCooldownSec}s\`\n` +
    `• Group auto-detect: \`${CONFIG.groupAutoDetect}\``
  );
}

bot.command(["gallow", "groupallow"], async (ctx) => {
  if (!(await requireAdmin(ctx))) return;
  const parts = (ctx.match || "").trim().split(/\s+/).filter(Boolean);
  const action = (parts[0] || "").toLowerCase();

  if (!action || action === "list") {
    await ctx.reply(
      `${formatGroupPolicyStatus()}\n\nUsage:\n` +
        `• \`/gallow add\` (current group) or \`/gallow add -1001234567890\`\n` +
        `• \`/gallow remove -1001234567890\`\n` +
        `• \`/gallow clear\``,
      { parse_mode: "Markdown" },
    );
    return;
  }

  if (action === "clear") {
    const prevIds = [...CONFIG.allowedGroupIds];
    CONFIG.allowedGroupIds.clear();
    saveGroupPolicy();
    await syncGroupCommandMenus(prevIds);
    await ctx.reply(`Cleared group allowlist.\n\n${formatGroupPolicyStatus()}`, { parse_mode: "Markdown" });
    return;
  }

  const isGroup = ctx.chat?.type === "group" || ctx.chat?.type === "supergroup";
  const rawIds = parts.slice(1).join(",").split(",").map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n !== 0);
  if (rawIds.length === 0 && isGroup && ctx.chat?.id) {
    rawIds.push(ctx.chat.id);
  }
  if (rawIds.length === 0) {
    await ctx.reply("Provide a numeric group ID (e.g. `/gallow add -1001234567890`) or run inside the group.", {
      parse_mode: "Markdown",
    });
    return;
  }

  if (action === "add") {
    for (const id of rawIds) CONFIG.allowedGroupIds.add(id);
    saveGroupPolicy();
    await syncGroupCommandMenus();
    await ctx.reply(`Added group(s).\n\n${formatGroupPolicyStatus()}`, { parse_mode: "Markdown" });
    return;
  }

  if (action === "remove" || action === "rm") {
    for (const id of rawIds) CONFIG.allowedGroupIds.delete(id);
    saveGroupPolicy();
    await syncGroupCommandMenus(rawIds);
    await ctx.reply(`Removed group(s).\n\n${formatGroupPolicyStatus()}`, { parse_mode: "Markdown" });
    return;
  }

  await ctx.reply("Unknown action. Use `add`, `remove`, `clear`, or `list`.", { parse_mode: "Markdown" });
});

bot.command(["gcmds", "groupcmds"], async (ctx) => {
  if (!(await requireAdmin(ctx))) return;
  const parts = (ctx.match || "").trim().split(/\s+/).filter(Boolean);
  const action = (parts[0] || "").toLowerCase();

  if (!action || action === "list") {
    await ctx.reply(
      `${formatGroupPolicyStatus()}\n\nUsage:\n` +
        `• \`/gcmds set dl,yt,mp3,short,qr,myid\` (default)\n` +
        `• \`/gcmds group -1001234567890 dl,yt,mp3\` (per-group)\n` +
        `• \`/gcmds group -1001234567890 clear\`\n` +
        `• \`/gcmds add paste\` / \`/gcmds remove qr\`\n` +
        `• \`/gcmds clear\``,
      { parse_mode: "Markdown" },
    );
    return;
  }

  if (action === "group") {
    const gid = Number(parts[1]);
    if (!Number.isInteger(gid) || gid === 0) {
      await ctx.reply("Usage: `/gcmds group <groupId> <cmd1,cmd2|clear>`", { parse_mode: "Markdown" });
      return;
    }
    const rest = parts.slice(2).join(",").trim().toLowerCase();
    if (!rest || rest === "clear") {
      CONFIG.perGroupCommands.delete(gid);
      saveGroupPolicy();
      await syncGroupCommandMenus();
      await ctx.reply(`Cleared per-group override for \`${gid}\`.\n\n${formatGroupPolicyStatus()}`, { parse_mode: "Markdown" });
      return;
    }
    const gCmds = rest.split(",").map((s) => s.trim().replace(/^\//, "")).filter(Boolean);
    CONFIG.perGroupCommands.set(gid, new Set(gCmds));
    saveGroupPolicy();
    await syncGroupCommandMenus();
    await ctx.reply(`Updated commands for \`${gid}\`.\n\n${formatGroupPolicyStatus()}`, { parse_mode: "Markdown" });
    return;
  }

  if (action === "clear") {
    CONFIG.groupAllowedCommands.clear();
    saveGroupPolicy();
    await syncGroupCommandMenus();
    await ctx.reply(`Cleared group command restriction.\n\n${formatGroupPolicyStatus()}`, { parse_mode: "Markdown" });
    return;
  }

  const cmds = parts
    .slice(1)
    .join(",")
    .split(",")
    .map((s) => s.trim().replace(/^\//, "").toLowerCase())
    .filter(Boolean);

  if (cmds.length === 0) {
    await ctx.reply("Provide comma-separated commands, e.g. `/gcmds set dl,yt,mp3,short,qr,myid`.", {
      parse_mode: "Markdown",
    });
    return;
  }

  if (action === "set") {
    CONFIG.groupAllowedCommands.clear();
    for (const c of cmds) CONFIG.groupAllowedCommands.add(c);
    saveGroupPolicy();
    await syncGroupCommandMenus();
    await ctx.reply(`Updated allowed group commands.\n\n${formatGroupPolicyStatus()}`, { parse_mode: "Markdown" });
    return;
  }

  if (action === "add") {
    for (const c of cmds) CONFIG.groupAllowedCommands.add(c);
    saveGroupPolicy();
    await syncGroupCommandMenus();
    await ctx.reply(`Added command(s).\n\n${formatGroupPolicyStatus()}`, { parse_mode: "Markdown" });
    return;
  }

  if (action === "remove" || action === "rm") {
    for (const c of cmds) CONFIG.groupAllowedCommands.delete(c);
    saveGroupPolicy();
    await syncGroupCommandMenus();
    await ctx.reply(`Removed command(s).\n\n${formatGroupPolicyStatus()}`, { parse_mode: "Markdown" });
    return;
  }

  await ctx.reply("Unknown action. Use `set`, `add`, `remove`, `clear`, or `list`.", { parse_mode: "Markdown" });
});

bot.command(["gstat", "stats"], async (ctx) => {
  if (!(await requireAdmin(ctx))) return;
  const arg = (ctx.match || "").trim().toLowerCase();
  if (arg === "reset") {
    groupStats.clear();
    saveGroupStats();
    await ctx.reply("Group usage stats cleared.");
    return;
  }

  const allGroupIds = new Set<number>([
    ...CONFIG.allowedGroupIds,
    ...CONFIG.perGroupCommands.keys(),
    ...groupStats.keys(),
  ]);

  let totalCmds = 0;
  let totalDls = 0;
  const lines: string[] = [];

  for (const gid of allGroupIds) {
    const entry = groupStats.get(gid);
    if (entry) {
      totalCmds += entry.totalCommands;
      totalDls += entry.downloads;
    }

    let rawTitle = entry?.title;
    if (!rawTitle) {
      try {
        const chat = await bot.api.getChat(gid);
        if ("title" in chat && chat.title) {
          rawTitle = chat.title;
        }
      } catch {
        // Ignore if bot is no longer in group or chat lookup fails
      }
    }

    const name = (rawTitle || `Group ${gid}`).replace(/[*_`[\]]/g, "");
    const isAllowed =
      CONFIG.allowedGroupIds.size === 0 || CONFIG.allowedGroupIds.has(gid);
    const cmdSet =
      CONFIG.perGroupCommands.get(gid) ?? CONFIG.groupAllowedCommands;
    const cmdsText =
      cmdSet.size > 0
        ? [...cmdSet].map((c) => `/${c}`).join(", ")
        : "_all commands_";

    const top = entry
      ? Object.entries(entry.commands)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 4)
          .map(([c, n]) => `/${c}: ${n}`)
          .join(", ")
      : "";

    lines.push(
      `• *${name}* (\`${gid}\`) ${isAllowed ? "✅" : "⛔"}\n` +
        `  Allowed cmds: ${cmdsText}\n` +
        `  Commands: ${entry?.totalCommands ?? 0} | Downloads: ${entry?.downloads ?? 0}` +
        (top ? `\n  Top: ${top}` : ""),
    );
  }

  const defaultCmds =
    CONFIG.groupAllowedCommands.size > 0
      ? [...CONFIG.groupAllowedCommands].map((c) => `/${c}`).join(", ")
      : "_all commands_";

  const header =
    `*Group Stats & Attached Groups*\n` +
    `Attached / Known Groups: ${allGroupIds.size} | Commands: ${totalCmds} | Downloads: ${totalDls}\n` +
    `Group Mode: ${CONFIG.allowedGroupIds.size > 0 ? `Allowlist (${CONFIG.allowedGroupIds.size})` : "Open (any group)"}\n` +
    `Default Cmds: ${defaultCmds}\n` +
    `Cooldown: \`${CONFIG.groupCooldownSec}s\` | Auto-detect: \`${CONFIG.groupAutoDetect}\``;

  const body =
    lines.length > 0
      ? `\n\n${lines.join("\n\n")}`
      : "\n\n_No groups attached or recorded yet. Run `/gallow add` inside a group to attach it._";

  await ctx.reply(
    `${header}${body}\n\n_Use \`/gstat reset\` to clear usage stats._`,
    { parse_mode: "Markdown" },
  );
});

bot.command(["gcooldown", "groupcooldown"], async (ctx) => {
  if (!(await requireAdmin(ctx))) return;
  const sec = Number((ctx.match || "").trim());
  if (!Number.isFinite(sec) || sec < 0) {
    await ctx.reply(`Current group cooldown: \`${CONFIG.groupCooldownSec}s\`\nUsage: \`/gcooldown 15\` (0 to disable)`, {
      parse_mode: "Markdown",
    });
    return;
  }
  CONFIG.groupCooldownSec = Math.round(sec);
  saveGroupPolicy();
  await ctx.reply(`Updated.\n\n${formatGroupPolicyStatus()}`, { parse_mode: "Markdown" });
});

bot.command(["gautodetect", "groupautodetect"], async (ctx) => {
  if (!(await requireAdmin(ctx))) return;
  const arg = (ctx.match || "").trim().toLowerCase();
  if (arg === "on" || arg === "true") {
    CONFIG.groupAutoDetect = true;
    saveGroupPolicy();
  } else if (arg === "off" || arg === "false") {
    CONFIG.groupAutoDetect = false;
    saveGroupPolicy();
  } else {
    await ctx.reply(`Current \`groupAutoDetect\`: \`${CONFIG.groupAutoDetect}\`\nUse \`/gautodetect on\` or \`/gautodetect off\`.`, {
      parse_mode: "Markdown",
    });
    return;
  }
  await ctx.reply(`Updated.\n\n${formatGroupPolicyStatus()}`, { parse_mode: "Markdown" });
});

bot.command(["stat", "status", "health"], async (ctx) => {
  if (!(await requireAdmin(ctx))) return;

  const [ytStatus, imgStatus, apiStatus] = await Promise.all([
    pingEndpoint(`${CONFIG.ytBackend}/health`),
    pingEndpoint(`${CONFIG.imageBackend}/api/pdf/compress`),
    pingEndpoint(`${CONFIG.apiBase}/`),
  ]);

  const totalMemMb = Math.round(os.totalmem() / (1024 * 1024));
  const freeMemMb = Math.round(os.freemem() / (1024 * 1024));
  const load = os.loadavg().map((n) => n.toFixed(2)).join(", ");
  const uptimeHours = (os.uptime() / 3600).toFixed(1);

  const lines = [
    "*Azure Server & Toolverse Status*",
    "",
    `*Endpoints:*`,
    `• \`yt-backend\`: ${ytStatus}`,
    `• \`image-backend\`: ${imgStatus}`,
    `• \`api.toolversee.site\`: ${apiStatus}`,
    "",
    `*Host / Container:*`,
    `• RAM Free: ${freeMemMb} MB / ${totalMemMb} MB`,
    `• Load Avg: ${load}`,
    `• Uptime: ${uptimeHours}h`,
  ];

  if (hasDockerSocket()) {
    try {
      const containers = await listToolverseContainers();
      lines.push("", "*Docker Containers:*");
      for (const c of containers) {
        lines.push(`• \`${c.name}\`: *${c.state}* (${c.status})`);
      }
    } catch (err) {
      lines.push("", `Docker error: ${(err as Error).message}`);
    }
  }

  lines.push(
    "",
    `Admin commands: \`/logs <service> [lines]\`, \`/restart <service>\``,
    `Services: \`${Object.keys(ALLOWED_SERVICES).join("`, `")}\``,
  );

  const text = lines.join("\n");
  try {
    await ctx.reply(text, { parse_mode: "Markdown" });
  } catch {
    await ctx.reply(text);
  }
});

bot.command("logs", async (ctx) => {
  if (!(await requireAdmin(ctx))) return;

  const arg = getCommandArg(ctx);
  const [service, tailStr] = arg.split(/\s+/, 2);
  if (!service) {
    return ctx.reply(
      `Usage: \`/logs <service> [lines]\`\nServices: \`${Object.keys(ALLOWED_SERVICES).join("`, `")}\``,
      { parse_mode: "Markdown" },
    );
  }
  const tail = Number(tailStr) || 40;
  try {
    const logs = await getContainerLogs(service, tail);
    if (logs.length > 3500) {
      await ctx.replyWithDocument(
        new InputFile(Buffer.from(logs, "utf8"), `${service}-logs.txt`),
      );
    } else {
      await ctx.reply(`\`\`\`\n${logs}\n\`\`\``, { parse_mode: "Markdown" });
    }
  } catch (err) {
    await ctx.reply(`Error: ${(err as Error).message}`);
  }
});

bot.command("restart", async (ctx) => {
  if (!(await requireAdmin(ctx))) return;

  const service = getCommandArg(ctx).split(/\s+/)[0];
  if (!service) {
    return ctx.reply(
      `Usage: \`/restart <service>\`\nServices: \`${Object.keys(ALLOWED_SERVICES).join("`, `")}\``,
      { parse_mode: "Markdown" },
    );
  }
  try {
    await ctx.reply(`Restarting \`${service}\`...`, { parse_mode: "Markdown" });
    const containerName = await restartContainer(service);
    await ctx.reply(`Restarted \`${containerName}\` successfully.`, {
      parse_mode: "Markdown",
    });
  } catch (err) {
    await ctx.reply(`Error: ${(err as Error).message}`);
  }
});

bot.command(["proxyusage", "proxies"], async (ctx) => {
  if (!(await requireAdmin(ctx))) return;

  const rawKeys = (process.env.WEBSHARE_API_KEYS || "")
    .split(/[,;\r\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (rawKeys.length === 0) {
    return ctx.reply(
      "Set `WEBSHARE_API_KEYS` first (comma-separated Webshare API tokens, or `label:token` pairs):\n" +
        "`/env set WEBSHARE_API_KEYS=jcofxaks:TOKEN1,jkfijjmz:TOKEN2,...`",
      { parse_mode: "Markdown" },
    );
  }

  const fmtSize = (bytes: number): string => {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
    if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const statusMsg = await ctx.reply(`Checking Webshare usage for ${rawKeys.length} proxy account(s)...`);
  try {
    let totalUsed = 0;
    let totalLimit = 0;
    const lines: string[] = [];

    const results = await Promise.all(
      rawKeys.map(async (entry, idx) => {
        const colonIdx = entry.indexOf(":");
        const label = colonIdx > 0 ? entry.slice(0, colonIdx).trim() : `Proxy #${idx + 1}`;
        const token = colonIdx > 0 ? entry.slice(colonIdx + 1).trim() : entry;
        const headers = { Authorization: `Token ${token}` };

        try {
          const [subRes, statsRes] = await Promise.all([
            fetch("https://proxy.webshare.io/api/v2/subscription/", { headers }),
            fetch("https://proxy.webshare.io/api/v2/stats/aggregate/", { headers }),
          ]);
          if (!subRes.ok) {
            return { label, error: `HTTP ${subRes.status}` };
          }
          const sub = (await subRes.json().catch(() => ({}))) as Record<string, unknown>;
          const stats = statsRes.ok
            ? ((await statsRes.json().catch(() => ({}))) as Record<string, unknown>)
            : {};

          const ONE_GB = 1024 * 1024 * 1024;
          const rawLimit = Number(sub.bandwidth_limit || 0);
          const limitBytes = rawLimit > 0 ? rawLimit : ONE_GB;
          const usedBytes = Number(
            stats.bandwidth_total ?? sub.bandwidth_used ?? 0,
          );
          return { label, limitBytes, usedBytes };
        } catch (e) {
          return { label, error: (e as Error).message };
        }
      }),
    );

    for (const r of results) {
      if ("error" in r) {
        lines.push(`• *${r.label}*: Error (${r.error})`);
      } else {
        totalUsed += r.usedBytes;
        totalLimit += r.limitBytes;
        const rem = Math.max(0, r.limitBytes - r.usedBytes);
        const pct = r.limitBytes > 0 ? ((r.usedBytes / r.limitBytes) * 100).toFixed(1) : "0.0";
        lines.push(
          `• *${r.label}*: ${fmtSize(r.usedBytes)} / ${fmtSize(r.limitBytes)} (${pct}% used, *${fmtSize(rem)} left*)`,
        );
      }
    }

    const totalRem = Math.max(0, totalLimit - totalUsed);
    const header = `*Webshare Proxy Usage (${rawKeys.length} accounts)*\n\n`;
    const footer = `\n\n*Total:* ${fmtSize(totalUsed)} / ${fmtSize(totalLimit)} (*${fmtSize(totalRem)} left*)`;

    await ctx.api.editMessageText(
      ctx.chat!.id,
      statusMsg.message_id,
      header + lines.join("\n") + footer,
      { parse_mode: "Markdown" },
    );
  } catch (err) {
    await ctx.api.editMessageText(
      ctx.chat!.id,
      statusMsg.message_id,
      `Failed to check Webshare usage: ${(err as Error).message}`,
    );
  }
});

bot.command(["proxycheck", "checkproxies"], async (ctx) => {
  if (!(await requireAdmin(ctx))) return;

  const statusMsg = await ctx.reply("Testing all configured proxies against YouTube (yt-dlp)...");
  try {
    const checkScript = `
const { spawn } = require("child_process");
const ytRaw = (process.env.PROXY_URLS || process.env.PROXY_URL || "").split(/[,;\\r\\n]+/).map((s) => s.trim()).filter(Boolean);
const igRaw = (process.env.IG_PROXY_URL || "").trim();
const list = ytRaw.map((p, i) => ({ label: "YT #" + (i + 1), url: p }));
if (igRaw) list.push({ label: "IG", url: igRaw });
const mask = (u) => u.replace(/:\\/\\/([^:@]+):([^@]+)@/, "://***@");
if (list.length === 0) {
  console.log("No PROXY_URLS or IG_PROXY_URL configured in yt-backend.");
  process.exit(0);
}
const testOne = (item) => new Promise((resolve) => {
  const t0 = Date.now();
  const proc = spawn("yt-dlp", [
    "--dump-json", "--no-warnings", "--no-playlist",
    "--js-runtimes", "deno", "--js-runtimes", "node",
    "--extractor-args", "youtube:player-client=web",
    "--socket-timeout", "10", "--retries", "0",
    "--proxy", item.url,
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
  ], { timeout: 25000 });
  let out = "", err = "";
  proc.stdout.on("data", (d) => { out += d; });
  proc.stderr.on("data", (d) => { err += d; });
  proc.on("error", (e) => resolve({ label: item.label, masked: mask(item.url), ok: false, ms: Date.now() - t0, msg: e.message }));
  proc.on("close", (code, sig) => {
    const ms = Date.now() - t0;
    if (code === 0 && out.includes('"id"')) {
      resolve({ label: item.label, masked: mask(item.url), ok: true, ms });
    } else {
      const errLine = err.trim().split("\\n").find((l) => /^ERROR:/i.test(l.trim())) || err.trim().split("\\n").slice(-1)[0] || (sig === "SIGTERM" ? "Timed out (18s)" : "Exit " + code);
      resolve({ label: item.label, masked: mask(item.url), ok: false, ms, msg: errLine.replace(/^ERROR:\\s*/i, "").slice(0, 110) });
    }
  });
});
Promise.all(list.map(testOne)).then((results) => {
  const okCount = results.filter((r) => r.ok).length;
  console.log("Proxy Check (" + okCount + "/" + results.length + " working)\\n");
  for (const r of results) {
    console.log((r.ok ? "✅" : "❌") + " " + r.label + " (" + r.masked + ") — " + (r.ok ? "OK (" + r.ms + "ms)" : r.msg + " (" + r.ms + "ms)"));
  }
});
`.trim();
    const b64 = Buffer.from(checkScript, "utf8").toString("base64");
    const output = await runAzureSshCommand(
      `echo '${b64}' | base64 -d | docker exec -i toolverse-yt-backend node`,
    );
    const text = (output || "No output.").trim();
    await ctx.api.editMessageText(
      ctx.chat!.id,
      statusMsg.message_id,
      text.length > 3800 ? `${text.slice(0, 3800)}\n...` : text,
    );
  } catch (err) {
    await ctx.api.editMessageText(
      ctx.chat!.id,
      statusMsg.message_id,
      `Proxy check failed: ${(err as Error).message}`,
    );
  }
});

bot.command("env", async (ctx) => {
  if (!(await requireAdmin(ctx))) return;

  const raw = getCommandArg(ctx);
  if (!raw || /^(?:list|ls)$/i.test(raw)) {
    try {
      const output = await manageAzureEnv("list");
      return ctx.reply(`\`\`\`\n${output}\n\`\`\``, { parse_mode: "Markdown" });
    } catch (err) {
      return ctx.reply(`Env Error: ${(err as Error).message}`);
    }
  }

  const firstSpace = raw.search(/\s/);
  const sub = (firstSpace === -1 ? raw : raw.slice(0, firstSpace)).toLowerCase();
  const rest = (firstSpace === -1 ? "" : raw.slice(firstSpace + 1)).trim();

  if (sub === "set" || sub === "add") {
    if (!rest) {
      return ctx.reply("Usage: `/env set KEY=VALUE` or `/env add KEY VALUE`", {
        parse_mode: "Markdown",
      });
    }
    let key = "";
    let val = "";
    const eqIdx = rest.indexOf("=");
    const spIdx = rest.search(/\s/);
    if (eqIdx > 0 && (spIdx === -1 || eqIdx < spIdx)) {
      key = rest.slice(0, eqIdx).trim();
      val = rest.slice(eqIdx + 1).trim();
    } else if (spIdx > 0) {
      key = rest.slice(0, spIdx).trim();
      val = rest.slice(spIdx + 1).trim();
    } else {
      return ctx.reply("Usage: `/env set KEY=VALUE` or `/env add KEY VALUE`", {
        parse_mode: "Markdown",
      });
    }
    try {
      const output = await manageAzureEnv("set", key, val);
      return ctx.reply(`\`\`\`\n${output}\n\`\`\``, { parse_mode: "Markdown" });
    } catch (err) {
      return ctx.reply(`Env Error: ${(err as Error).message}`);
    }
  }

  if (sub === "rm" || sub === "remove" || sub === "del" || sub === "delete" || sub === "unset") {
    const key = rest.split(/\s+/)[0];
    if (!key) {
      return ctx.reply("Usage: `/env rm KEY`", { parse_mode: "Markdown" });
    }
    try {
      const output = await manageAzureEnv("rm", key);
      return ctx.reply(`\`\`\`\n${output}\n\`\`\``, { parse_mode: "Markdown" });
    } catch (err) {
      return ctx.reply(`Env Error: ${(err as Error).message}`);
    }
  }

  return ctx.reply(
    [
      "Usage:",
      "• `/env list` — List masked keys in `.env`",
      "• `/env set KEY=VALUE` (or `/env add KEY VALUE`)",
      "• `/env rm KEY` (or `/env remove KEY`)",
    ].join("\n"),
    { parse_mode: "Markdown" },
  );
});

bot.command(["sh", "cmd"], async (ctx) => {
  if (!(await requireAdmin(ctx))) return;

  const command = getCommandArg(ctx);
  if (!command) {
    return ctx.reply("Usage: `/sh <command>`\nExample: `/sh docker ps`", {
      parse_mode: "Markdown",
    });
  }

  try {
    const output = await runAzureSshCommand(command);
    if (output.length > 3500) {
      await ctx.replyWithDocument(
        new InputFile(Buffer.from(output, "utf8"), "ssh-output.txt"),
      );
    } else {
      await ctx.reply(`\`\`\`\n${output}\n\`\`\``, { parse_mode: "Markdown" });
    }
  } catch (err) {
    const msg = (err as Error).message;
    if (msg.length > 3500) {
      await ctx.replyWithDocument(
        new InputFile(Buffer.from(msg, "utf8"), "ssh-error.txt"),
      );
    } else {
      await ctx.reply(`SSH Error:\n\`\`\`\n${msg}\n\`\`\``, {
        parse_mode: "Markdown",
      });
    }
  }
});

// Plain text auto-detection (URLs & JWTs) — registered after all commands
bot.on("message:text", async (ctx, next) => {
  const text = ctx.message.text.trim();
  if (text.startsWith("/")) return next();

  if (SOCIAL_MEDIA_URL_RE.test(text)) {
    const key = storePendingUrl(text);
    const kb = new InlineKeyboard()
      .text("Download Video", `url:dl:${key}`)
      .text("Download MP3", `url:mp3:${key}`)
      .row()
      .text("Shorten URL", `url:short:${key}`)
      .text("QR Code", `url:qr:${key}`);
    return ctx.reply("Detected media link — choose an action:", {
      reply_markup: kb,
    });
  }

  if (GENERIC_URL_RE.test(text)) {
    const key = storePendingUrl(text);
    const kb = new InlineKeyboard()
      .text("Shorten URL", `url:short:${key}`)
      .text("QR Code", `url:qr:${key}`);
    return ctx.reply("Detected URL — choose an action:", { reply_markup: kb });
  }

  if (JWT_RE.test(text)) {
    try {
      const decoded = decodeJwtToken(text);
      return ctx.reply(
        `Detected JWT Payload:\n\`\`\`json\n${JSON.stringify(decoded.payload, null, 2)}\n\`\`\``,
        { parse_mode: "Markdown" },
      );
    } catch {
      // Ignore if not valid base64 JSON
    }
  }
});

bot.catch((err) => {
  console.error("Toolverse Bot Error:", err.error);
});

const ALL_BOT_COMMANDS = [
  { command: "start", description: "Open Toolverse tools menu" },
  { command: "help", description: "Show all commands & help" },
  { command: "dl", description: "Download video from YouTube/IG/TikTok/X" },
  { command: "yt", description: "Download YouTube video" },
  { command: "mp3", description: "Download audio / MP3" },
  { command: "myid", description: "Show your User ID and Group Chat ID" },
  { command: "gstat", description: "Attached groups, commands & stats (admin)" },
  { command: "gallow", description: "Allow or remove a group (admin)" },
  { command: "gcmds", description: "Manage allowed group commands (admin)" },
  { command: "gcooldown", description: "Set group media cooldown (admin)" },
  { command: "gautodetect", description: "Toggle group URL auto-detect (admin)" },
  { command: "stat", description: "Azure server & container status" },
  { command: "proxies", description: "Check Webshare proxy data usage (admin)" },
  { command: "proxycheck", description: "Test all proxies against YouTube (admin)" },
  { command: "sh", description: "Run shell command on Azure VM" },
];

function getGroupMenuCommands(groupId?: number) {
  const cmdSet = (groupId !== undefined ? CONFIG.perGroupCommands.get(groupId) : undefined) ?? CONFIG.groupAllowedCommands;
  if (cmdSet.size === 0) {
    return ALL_BOT_COMMANDS;
  }
  const byName = new Map(ALL_BOT_COMMANDS.map((c) => [c.command, c]));
  return [...cmdSet].map(
    (cmd) => byName.get(cmd) || { command: cmd, description: `Run /${cmd}` },
  );
}

async function syncGroupCommandMenus(removedGroupIds: number[] = []) {
  // Clear per-chat menus for any removed groups
  for (const gid of removedGroupIds) {
    await bot.api.deleteMyCommands({ scope: { type: "chat", chat_id: gid } }).catch(() => {});
  }

  if (CONFIG.allowedGroupIds.size > 0) {
    // Hide commands in non-allowlisted groups
    await bot.api.setMyCommands([], { scope: { type: "all_group_chats" } }).catch(() => {});
    // Show each allowlisted group's specific commands
    for (const gid of CONFIG.allowedGroupIds) {
      await bot.api.setMyCommands(getGroupMenuCommands(gid), { scope: { type: "chat", chat_id: gid } }).catch(() => {});
    }
  } else {
    await bot.api.setMyCommands(getGroupMenuCommands(), { scope: { type: "all_group_chats" } }).catch(() => {});
  }
}

async function registerBotCommands() {
  await bot.api.deleteMyCommands({ scope: { type: "default" } }).catch(() => {});
  await bot.api.setMyCommands(ALL_BOT_COMMANDS, { scope: { type: "all_private_chats" } });
  await syncGroupCommandMenus();
}

async function main() {
  await registerBotCommands();

  if (CONFIG.botMode === "webhook") {
    if (!CONFIG.webhookUrl) {
      throw new Error("WEBHOOK_URL is required when BOT_MODE=webhook.");
    }
    const handleUpdate = webhookCallback(bot, "http");
    const server = http.createServer(async (req, res) => {
      if (req.url === "/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.method === "POST") {
        await handleUpdate(req, res);
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });
    await bot.api.setWebhook(CONFIG.webhookUrl);
    server.listen(CONFIG.port, () => {
      console.log(`Toolverse Telegram Bot webhook listening on :${CONFIG.port}`);
    });
  } else {
    await bot.api.deleteWebhook({ drop_pending_updates: false });
    console.log("Toolverse Telegram Bot started in polling mode.");
    await bot.start();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
