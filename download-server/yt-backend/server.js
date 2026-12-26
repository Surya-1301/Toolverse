"use strict";

const express = require("express");
const { spawn } = require("child_process");
const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const crypto = require("crypto");
const os = require("os");
const dns = require("dns");
const https = require("https");
if (dns.setDefaultResultOrder) {
  dns.setDefaultResultOrder("ipv4first");
}

const IG_PROXY_URL = (process.env.IG_PROXY_URL || "").trim();
const FAST_PROXY_HOSTS = new Set(["45.38.107.97:6014", "64.137.10.153:5803"]);
const YT_FETCH_PROXIES = (process.env.PROXY_URLS || process.env.PROXY_URL || "")
  .split(/[,;\r\n]+/)
  .map((s) => s.trim())
  .filter(Boolean)
  .sort((a, b) => {
    const hostA = (() => { try { return new URL(a).host; } catch { return ""; } })();
    const hostB = (() => { try { return new URL(b).host; } catch { return ""; } })();
    return (FAST_PROXY_HOSTS.has(hostB) ? 1 : 0) - (FAST_PROXY_HOSTS.has(hostA) ? 1 : 0);
  });
let ytProxyCursor = 0;
let igProxyDispatcher = undefined;

if (IG_PROXY_URL) {
  try {
    const { ProxyAgent } = require("undici");
    igProxyDispatcher = new ProxyAgent(IG_PROXY_URL);
    console.log(
      "[proxy] Instagram-specific fetch proxy enabled:",
      IG_PROXY_URL.replace(/:[^:@]+@/, ":***@"),
    );
  } catch (err) {
    console.error("[proxy] Failed to initialize IG ProxyAgent:", err.message);
  }
}

async function httpsGet(urlStr, headers = {}) {
  try {
    const res = await fetch(urlStr, {
      headers: {
        "User-Agent":
          "com.google.android.youtube/20.10.38 (Linux; U; ANDROID 11) gzip",
        Accept: "application/json",
        ...headers,
      },
      signal: AbortSignal.timeout(8000),
    });
    const text = await res.text();
    return { status: res.status, text };
  } catch (err) {
    return { status: 500, text: "", error: err.message };
  }
}

async function innertubePost(payload, headers = {}) {
  try {
    const res = await fetch(
      "https://www.youtube.com/youtubei/v1/player?key=AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8&hl=en",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          ...headers,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10000),
      },
    );
    const text = await res.text();
    try {
      return { status: res.status, data: JSON.parse(text) };
    } catch (parseErr) {
      return { status: res.status, text, error: parseErr.message };
    }
  } catch (err) {
    return { status: 500, text: "", error: err.message };
  }
}

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "100kb" }));
app.set("trust proxy", 1);

const PORT = Number(process.env.PORT || 3000);
const TMPDIR = process.env.TMPDIR || os.tmpdir();
const MAX_MS = Number(process.env.MAX_MINUTES || 10) * 60 * 1000;
const CACHE_MS = Number(process.env.CACHE_MIN || 10) * 60 * 1000;
function netscapeToCookieHeader(text) {
  if (!text || typeof text !== "string") return null;
  const lines = text.split("\n");
  const pairs = [];
  for (const line of lines) {
    const l = line.trim();
    if (!l || l.startsWith("#")) continue;
    const parts = l.split("\t");
    if (parts.length >= 7) {
      const name = parts[5].trim();
      const val = parts[6].trim();
      if (name) pairs.push(`${name}=${val}`);
    } else if (l.includes("=")) {
      pairs.push(l);
    }
  }
  return pairs.length ? pairs.join("; ") : null;
}

function formatAsNetscapeCookies(rawInput, isInstagram = false) {
  if (!rawInput || typeof rawInput !== "string") return null;
  let text = rawInput.trim();
  try {
    const decoded = Buffer.from(text, "base64").toString("utf8");
    if (decoded.includes("\t") || decoded.startsWith("#") || decoded.includes("=")) {
      text = decoded.trim();
    }
  } catch {}

  if (text.startsWith("#") || text.includes("\t")) {
    return text.replace(/\r\n/g, "\n").trim() + "\n";
  }

  const domain = isInstagram ? ".instagram.com" : ".youtube.com";

  // Check if JSON array (exported by some browser extensions)
  if (text.startsWith("[") && text.endsWith("]")) {
    try {
      const arr = JSON.parse(text);
      if (Array.isArray(arr)) {
        const rows = ["# Netscape HTTP Cookie File"];
        for (const item of arr) {
          if (item && item.name && item.value) {
            const d = item.domain || domain;
            rows.push(`${d}\tTRUE\t${item.path || "/"}\t${item.secure ? "TRUE" : "FALSE"}\t2147483647\t${item.name}\t${item.value}`);
          }
        }
        return rows.join("\n") + "\n";
      }
    } catch {}
  }

  if (isInstagram) {
    const rows = ["# Netscape HTTP Cookie File"];
    const cookieMap = new Map();
    if (!text.includes("=") && text.length > 8) {
      cookieMap.set("sessionid", text.trim());
    } else {
      const pairs = text.split(";");
      for (const pair of pairs) {
        const eq = pair.indexOf("=");
        if (eq > 0) {
          const k = pair.slice(0, eq).trim();
          const v = pair.slice(eq + 1).trim();
          if (k && v) cookieMap.set(k, v);
        }
      }
    }

    const sessionVal = cookieMap.get("sessionid");
    if (sessionVal && !cookieMap.has("ds_user_id")) {
      try {
        const uid = decodeURIComponent(sessionVal).split(":")[0];
        if (uid && /^\d+$/.test(uid)) {
          cookieMap.set("ds_user_id", uid);
        }
      } catch {}
    }

    for (const [k, v] of cookieMap.entries()) {
      rows.push(`.instagram.com\tTRUE\t/\tTRUE\t2147483647\t${k}\t${v}`);
      rows.push(`instagram.com\tFALSE\t/\tTRUE\t2147483647\t${k}\t${v}`);
    }
    return rows.join("\n") + "\n";
  }

  // Key-value pairs or single sessionid for other domains
  const rows = ["# Netscape HTTP Cookie File"];
  if (!text.includes("=") && text.length > 8) {
    rows.push(`${domain}\tTRUE\t/\tTRUE\t2147483647\tsessionid\t${text}`);
  } else {
    const pairs = text.split(";");
    for (const pair of pairs) {
      const eq = pair.indexOf("=");
      if (eq > 0) {
        const k = pair.slice(0, eq).trim();
        const v = pair.slice(eq + 1).trim();
        if (k && v) {
          rows.push(`${domain}\tTRUE\t/\tTRUE\t2147483647\t${k}\t${v}`);
        }
      }
    }
  }
  return rows.length > 1 ? rows.join("\n") + "\n" : (text.replace(/\r\n/g, "\n").trim() + "\n");
}

function getSapisidHash(cookieHeader, origin = "https://www.youtube.com") {
  if (!cookieHeader || typeof cookieHeader !== "string") return null;
  const match = cookieHeader.match(/(?:^|;\s*)(?:__Secure-3PAPISID|SAPISID)=([^;]+)/);
  if (!match) return null;
  const sapisid = match[1].trim();
  const ts = Math.floor(Date.now() / 1000);
  const hash = crypto.createHash("sha1").update(`${ts} ${sapisid} ${origin}`).digest("hex");
  return `SAPISIDHASH ${ts}_${hash}`;
}

const COOKIES_PATH = path.join(__dirname, "cookies.txt");

// Cookies can arrive via Render Secret Files, base64 env vars, or plain IG_SESSIONID
const RENDER_SECRET_COOKIES = "/etc/secrets/cookies.txt";
if (fs.existsSync(RENDER_SECRET_COOKIES)) {
  try {
    const raw = fs.readFileSync(RENDER_SECRET_COOKIES, "utf8");
    fs.writeFileSync(COOKIES_PATH, raw, { mode: 0o600 });
    console.log(`[cookies] loaded Render secret file from ${RENDER_SECRET_COOKIES}`);
  } catch (e) {
    console.error("[cookies] could not load Render secret file:", e.message);
  }
}

if (process.env.COOKIES_B64) {
  try {
    const cleanB64 = process.env.COOKIES_B64.trim().replace(/^["']|["']$/g, "");
    const decoded = Buffer.from(cleanB64, "base64");
    if (fs.existsSync(COOKIES_PATH)) {
      fs.appendFileSync(COOKIES_PATH, "\n" + decoded.toString("utf8"), { mode: 0o600 });
    } else {
      fs.writeFileSync(COOKIES_PATH, decoded, { mode: 0o600 });
    }
    console.log(`[cookies] wrote COOKIES_B64 bytes to ${COOKIES_PATH}`);
  } catch (e) {
    console.error("[cookies] could not write COOKIES_B64:", String(e).slice(0, 120));
  }
}

if (process.env.IG_COOKIES_B64) {
  try {
    const cleanB64 = process.env.IG_COOKIES_B64.trim().replace(/^["']|["']$/g, "");
    const decoded = Buffer.from(cleanB64, "base64").toString("utf8");
    const netscape = formatAsNetscapeCookies(decoded, true);
    if (netscape) {
      if (fs.existsSync(COOKIES_PATH)) {
        fs.appendFileSync(COOKIES_PATH, "\n" + netscape, { mode: 0o600 });
      } else {
        fs.writeFileSync(COOKIES_PATH, netscape, { mode: 0o600 });
      }
      console.log(`[cookies] appended IG_COOKIES_B64 to ${COOKIES_PATH}`);
    }
  } catch (e) {
    console.error("[cookies] could not write IG_COOKIES_B64:", String(e).slice(0, 120));
  }
}

const DEFAULT_IG_SESSION = (process.env.DEFAULT_IG_SESSION || "").trim();
const rawIgInput = (process.env.IG_SESSIONID || process.env.IG_COOKIES || "").trim().replace(/^["']|["']$/g, "");

// If the user specified an explicit IG_SESSIONID or IG_COOKIES in Render, prioritize it over any stale/default cookies
if (rawIgInput) {
  try {
    const netscape = formatAsNetscapeCookies(rawIgInput, true);
    if (netscape) {
      let current = fs.existsSync(COOKIES_PATH) ? fs.readFileSync(COOKIES_PATH, "utf8") : "";
      // Strip any older/stale instagram.com cookies so the newly configured session takes precedence
      current = current
        .split("\n")
        .filter((l) => !l.includes(".instagram.com"))
        .join("\n")
        .trim();
      const combined = current ? `${current}\n\n# User-provided Instagram Session\n${netscape}` : netscape;
      fs.writeFileSync(COOKIES_PATH, combined, { mode: 0o600 });
      console.log(`[cookies] updated Instagram session cookies in ${COOKIES_PATH} from environment`);
    }
  } catch (e) {
    console.error("[cookies] could not write IG session from env:", String(e).slice(0, 120));
  }
} else {
  // If no explicit IG session in env, check if COOKIES_PATH already has Instagram cookies
  let existingCookieContent = "";
  try {
    if (fs.existsSync(COOKIES_PATH)) {
      existingCookieContent = fs.readFileSync(COOKIES_PATH, "utf8");
    }
  } catch {}

  const hasActiveIgInCookies = existingCookieContent.includes(".instagram.com") && existingCookieContent.includes("sessionid");
  if (!hasActiveIgInCookies && DEFAULT_IG_SESSION) {
    try {
      const netscape = formatAsNetscapeCookies(DEFAULT_IG_SESSION, true);
      if (netscape) {
        if (fs.existsSync(COOKIES_PATH)) {
          fs.appendFileSync(COOKIES_PATH, "\n" + netscape, { mode: 0o600 });
        } else {
          fs.writeFileSync(COOKIES_PATH, netscape, { mode: 0o600 });
        }
        console.log(`[cookies] appended fallback Instagram session cookies to ${COOKIES_PATH}`);
      }
    } catch (e) {
      console.error("[cookies] could not write fallback IG session:", String(e).slice(0, 120));
    }
  }
}
const HAS_COOKIES = fs.existsSync(COOKIES_PATH);
let SERVER_COOKIE_HEADER = null;
if (HAS_COOKIES) {
  try {
    const raw = fs.readFileSync(COOKIES_PATH, "utf8");
    SERVER_COOKIE_HEADER = netscapeToCookieHeader(raw);
    console.log(`[cookies] server cookieHeader initialized (${SERVER_COOKIE_HEADER ? SERVER_COOKIE_HEADER.length : 0} chars)`);
  } catch (e) {
    console.error("[cookies] failed to parse server cookies:", e.message);
  }
}

const API_KEY = process.env.API_KEY || "";
const allowedOrigins = (process.env.CORS_ORIGIN || "*")
  .split(",")
  .map((s) => s.trim().replace(/\/+$/, ""))
  .filter(Boolean);

let ytDlpVersion = "unknown";
try {
  const { execSync } = require("child_process");
  try {
    execSync("yt-dlp -U", { encoding: "utf8", timeout: 30000 });
  } catch (updErr) {
    console.log("[startup] yt-dlp -U notice:", updErr.message);
  }
  ytDlpVersion = execSync("yt-dlp --version", { encoding: "utf8" }).trim();
  console.log("[startup] yt-dlp version:", ytDlpVersion);
} catch (vErr) {
  ytDlpVersion = String(vErr.message);
}

// ---- CORS (the Toolverse site and mobile apps call this) ----
app.use((req, res, next) => {
  const origin = req.headers.origin;
  const isLocalOrigin =
    !origin ||
    origin === "null" ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin) ||
    /^capacitor:\/\/localhost$/i.test(origin) ||
    /^ionic:\/\/localhost$/i.test(origin);

  if (!origin || allowedOrigins.includes("*") || isLocalOrigin) {
    res.setHeader("Access-Control-Allow-Origin", origin || "*");
  } else {
    const cleanOrigin = origin.replace(/\/+$/, "");
    if (allowedOrigins.some((o) => o === cleanOrigin || o === origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
    } else {
      res.setHeader("Access-Control-Allow-Origin", allowedOrigins[0] || "*");
    }
  }
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, X-Api-Key, X-Requested-With, Accept, Authorization"
  );
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

// ---- API key gate (only when API_KEY is set) ----
if (API_KEY) {
  app.use((req, res, next) => {
    // Plain anchor downloads can't send headers, so accept ?api_key= too.
    const provided = req.headers["x-api-key"] || req.query.api_key;
    if (provided !== API_KEY) {
      return res.status(401).json({ error: "Unauthorized." });
    }
    next();
  });
}

// ---- tiny rate limiter (per IP, in-memory) ----
const hits = new Map(); // ip -> { n, reset }
function rateLimit(maxPerMin) {
  return (req, res, next) => {
    const ip =
      req.ip || req.connection?.remoteAddress || "unknown";
    const now = Date.now();
    let h = hits.get(ip);
    if (!h || now > h.reset) h = { n: 0, reset: now + 60000 };
    h.n += 1;
    hits.set(ip, h);
    if (h.n > maxPerMin) {
      return res
        .status(429)
        .json({ error: "Too many requests — slow down a little." });
    }
    next();
  };
}

// ---- parse cache (YouTube rate-limits hard; don't re-parse needlessly) ----
const parseCache = new Map(); // url -> { data, expires }
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of parseCache) if (v.expires < now) parseCache.delete(k);
}, 60000).unref();

// ---- helpers ----
async function runYtDlp(args, timeoutMs, customCookiesPath, options = {}) {
    const isIg = Boolean(options.isIg) || args.some((a) => /instagram\.com|instagr\.am/i.test(a));
    const isYt = Boolean(options.isYt) || args.some((a) => /youtube\.com|youtu\.be/i.test(a));
    // Never pass cookies to Instagram to prevent account bans and checkpoints.
    let writableServerCookies = null;
    if (!isIg && !options.noCookies && !customCookiesPath && HAS_COOKIES) {
      try {
        writableServerCookies = path.join(TMPDIR, "yt-cookies-rw.txt");
        if (!fs.existsSync(writableServerCookies)) {
          fs.writeFileSync(writableServerCookies, fs.readFileSync(COOKIES_PATH), { mode: 0o666 });
        }
      } catch {
        writableServerCookies = null;
      }
    }
    const cookiesToUse = isIg
      ? null
      : (options.noCookies ? null : (customCookiesPath || writableServerCookies));
    const isFetchOnly = args.some(
      (a) =>
        a === "--dump-json" ||
        a === "--dump-single-json" ||
        a === "-J" ||
        a === "--flat-playlist" ||
        a === "--get-url"
    );
    const geoArgs = (!isIg && !options.noGeo) ? ["--geo-bypass", "--geo-bypass-country", "IN"] : [];
    // Let yt-dlp choose per-client User-Agents for YouTube and Instagram;
    // a hardcoded desktop Chrome UA breaks mobile player clients (android/ios/mweb).
    const uaArgs = (!options.noUserAgent && !isIg && !isYt)
      ? ["--user-agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36"]
      : [];
    const extraArgs = options.extraArgs || [];

    const runOnce = (effectiveProxy) =>
      new Promise((res, rej) => {
        const fullArgs = [
          "--force-ipv4",
          "--js-runtimes",
          "deno",
          "--js-runtimes",
          "node",
          ...(options.noRemoteComponents || (isYt && isFetchOnly) ? [] : ["--remote-components", "ejs:github"]),
          ...(effectiveProxy ? ["--proxy", effectiveProxy] : []),
          ...(cookiesToUse ? ["--cookies", cookiesToUse] : []),
          ...geoArgs,
          "--no-check-certificates",
          ...uaArgs,
          ...extraArgs,
          "--socket-timeout",
          "15",
          ...args,
        ];
        const proc = spawn("yt-dlp", fullArgs, {
          timeout: timeoutMs,
          env: {
            ...process.env,
            PATH: `/usr/local/bin:/usr/bin:/bin:${process.env.PATH || ""}`,
          },
        });
        let stdout = "";
        let stderr = "";
        proc.stdout.on("data", (d) => {
          stdout += d;
        });
        proc.stderr.on("data", (d) => {
          stderr += d;
        });
        proc.on("error", rej);
        proc.on("close", (code, signal) => {
          const hasValidJsonStdout =
            Boolean(stdout && stdout.trim().length > 0) &&
            /"id":|"thumbnail":|"formats":|"entries":|"display_url":/.test(stdout);
          if (code === 0 || hasValidJsonStdout) {
            res({ stdout, stderr });
          } else {
            const lines = stderr.trim().split("\n");
            const errorLines = lines.filter((l) => /^ERROR:/i.test(l.trim()));
            const tail = (
              errorLines.length > 0
                ? errorLines[errorLines.length - 1]
                : lines.slice(-3).join(" ")
            ).slice(0, 350);
            if (signal === "SIGTERM" || code === null) {
              rej(
                new Error(
                  `yt-dlp timed out after ${Math.round(timeoutMs / 1000)}s${tail ? `: ${tail}` : ""}`
                )
              );
            } else {
              rej(new Error(tail || `yt-dlp exited with code ${code}`));
            }
          }
        });
      });

    const proxyCandidates = options.noProxy
      ? [""]
      : options.proxy
      ? [options.proxy]
      : isIg
      ? [IG_PROXY_URL]
      : isYt && isFetchOnly && YT_FETCH_PROXIES.length > 0
      ? [YT_FETCH_PROXIES[ytProxyCursor++ % YT_FETCH_PROXIES.length]]
      : [""];

    let lastErr;
    for (const p of proxyCandidates) {
      try {
        return await runOnce(p);
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr;
}

function normalizeUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl).trim());
    if (u.hostname.includes("youtube.com") || u.hostname.includes("youtu.be")) {
      const vid =
        u.searchParams.get("v") ||
        (u.hostname.includes("youtu.be")
          ? u.pathname.replace(/^\/+/, "").split("/")[0]
          : null);
      if (vid) {
        return `https://www.youtube.com/watch?v=${vid}`;
      }
    }
    if (u.hostname.includes("instagram.com") || u.hostname.includes("instagr.am")) {
      const m = u.pathname.match(/(?:reel|reels|p|tv|stories|story|s|share\/(?:reel|p|story|stories))\/([A-Za-z0-9_.-]+)/i);
      if (m) {
        if (
          u.pathname.includes("/stories/") ||
          u.pathname.includes("/story/") ||
          u.pathname.includes("/share/story") ||
          u.pathname.includes("/s/")
        ) {
          return `https://www.instagram.com${u.pathname.replace(/\/+$/, "")}/`;
        }
        const type = u.pathname.includes("/reel") ? "reel" : u.pathname.includes("/tv/") ? "tv" : "p";
        return `https://www.instagram.com/${type}/${m[1]}/`;
      }
    }
  } catch {}
  return String(rawUrl || "").trim();
}

async function runYtDlpWithFallback(args, timeoutMs, customCookiesPath, urlHint = "") {
  const isYt = /youtube\.com|youtu\.be/i.test(urlHint || args.join(" "));
  const isIg = /instagram\.com|instagr\.am/i.test(urlHint || args.join(" "));
  const isStory = /stories\//i.test(urlHint || args.join(" "));
  const isDump = args.includes("--dump-json");
  const effectiveTimeout = isStory
    ? Math.min(timeoutMs || 55000, 55000)
    : isDump
    ? Math.min(timeoutMs || 55000, 55000)
    : (timeoutMs || MAX_MS);

  if (isYt) {
    let currentProxy =
      isDump && YT_FETCH_PROXIES.length > 0
        ? YT_FETCH_PROXIES[ytProxyCursor++ % YT_FETCH_PROXIES.length]
        : undefined;
    let proxySwitches = 0;
    const dumpFastArgs = isDump ? ["--verbose", "--retries", "1", "--extractor-retries", "1"] : [];
    const attempts = (customCookiesPath || HAS_COOKIES)
      ? [
          { isYt: true, timeoutMs: isDump ? 20000 : effectiveTimeout, extraArgs: [...dumpFastArgs, "--extractor-args", "youtube:player-client=web"] },
          { isYt: true, timeoutMs: isDump ? 20000 : effectiveTimeout, extraArgs: [...dumpFastArgs, "--extractor-args", "youtube:player-client=mweb"] },
        ]
      : [
          { isYt: true, timeoutMs: isDump ? 20000 : effectiveTimeout, extraArgs: [...dumpFastArgs, "--extractor-args", "youtube:player-client=web"] },
          { isYt: true, timeoutMs: isDump ? 20000 : effectiveTimeout, extraArgs: [...dumpFastArgs, "--extractor-args", "youtube:player-client=mweb,web_safari"] },
        ];
    let lastErr = null;
    for (let i = 0; i < attempts.length; i++) {
      const opts = attempts[i];
      const isLastAttempt = i === attempts.length - 1;
      const directFallback = isLastAttempt && proxySwitches > 0;
      try {
        return await runYtDlp(args, opts.timeoutMs || effectiveTimeout, customCookiesPath, {
          ...opts,
          ...(directFallback ? { noProxy: true, noCookies: false } : { proxy: currentProxy }),
        });
      } catch (e) {
        lastErr = e;
        const msg = String(e?.message || e);
        console.warn(
          `[yt-dlp yt attempt failed (noCookies=${Boolean(opts.noCookies)})]:`,
          msg,
        );
        if (/Private video|Video unavailable|This video is not available|copyright|removed by the uploader|terminated/i.test(msg)) {
          break;
        }
        if (/Sign in to confirm/i.test(msg) && i >= 1) {
          break;
        }
        if (!isDump && msg.includes("timed out")) {
          break;
        }
        const isProxyOrTimeout = /timed out|ProxyError|Tunnel connection failed|Unable to connect to proxy|ECONNREFUSED|ECONNRESET|ETIMEDOUT/i.test(msg);
        if (
          isDump &&
          isProxyOrTimeout &&
          YT_FETCH_PROXIES.length > 1 &&
          proxySwitches < Math.min(2, YT_FETCH_PROXIES.length - 1)
        ) {
          currentProxy = YT_FETCH_PROXIES[ytProxyCursor++ % YT_FETCH_PROXIES.length];
          proxySwitches++;
        }
      }
    }
    throw lastErr;
  }

  if (isIg) {
    const attempts = [
      // 1. Direct from Azure first (fastest, lowest latency)
      { isIg: true, noCookies: true, noProxy: true, extraArgs: ["--extractor-args", "instagram:api=iphone"] },
      { isIg: true, noCookies: true, noProxy: true, extraArgs: ["--extractor-args", "instagram:api=graphql"] },
      { isIg: true, noCookies: true, noProxy: true, noUserAgent: true },
      // 2. Proxy fallback if direct Azure is blocked or rate-limited
      { isIg: true, noCookies: true, extraArgs: ["--extractor-args", "instagram:api=iphone"] },
      { isIg: true, noCookies: true, extraArgs: ["--extractor-args", "instagram:api=graphql"] },
    ];

    let lastErr = null;
    let preferredErr = null;
    for (const opts of attempts) {
      try {
        return await runYtDlp(args, effectiveTimeout, customCookiesPath, opts);
      } catch (e) {
        lastErr = e;
        const msg = String(e?.message || e);
        if (/400: Bad Request|media not found|unavailable/i.test(msg) && !preferredErr) {
          preferredErr = e;
        }
        console.warn(`[yt-dlp ig attempt failed (noProxy=${opts.noProxy})]:`, (e && e.message) || e);
      }
    }
    throw preferredErr || lastErr;
  }

  // Non-YouTube, non-Instagram
  return await runYtDlp(args, effectiveTimeout, customCookiesPath);
}

function isValidUrl(u) {
  try {
    const p = new URL(String(u));
    return p.protocol === "http:" || p.protocol === "https:";
  } catch {
    return false;
  }
}

function sanitizeFilename(name) {
  const clean = String(name || "video")
    .replace(/[^\w\-. ]+/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return clean || "video";
}

function fmtBytes(n) {
  if (!n || n <= 0) return null;
  const u = ["B", "KB", "MB", "GB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${u[i]}`;
}

// Build a vidssave-style resources table from yt-dlp's format list.
function buildResources(info) {
  const formats = info.formats || [];
  const byHeight = new Map(); // height -> best format
  let bestAudio = null;

  for (const f of formats) {
    const hasVideo = (f.vcodec && f.vcodec !== "none") || (!f.vcodec && (f.video_ext !== "none" || f.ext === "mp4" || f.height));
    const hasAudio = (f.acodec && f.acodec !== "none") || (!f.acodec && (f.audio_ext !== "none" || f.ext === "m4a" || f.ext === "mp3"));
    const size = f.filesize || f.filesize_approx || 0;

    if (hasVideo && f.height) {
      const cur = byHeight.get(f.height);
      // Prefer the variant that already has audio, then the bigger file.
      const score = (hasAudio ? 1e15 : 0) + size;
      const curScore = cur
        ? (cur.hasAudio ? 1e15 : 0) + (cur.size || 0)
        : -1;
      if (score > curScore) {
        byHeight.set(f.height, {
          id: f.format_id,
          quality: f.height,
          ext: "mp4",
          size,
          sizeLabel: fmtBytes(size),
          hasAudio,
          fps: f.fps || null,
        });
      }
    } else if (!hasVideo && hasAudio) {
      const abr = f.abr || 0;
      if (!bestAudio || abr > (bestAudio.abr || 0)) {
        bestAudio = { id: f.format_id, abr, size };
      }
    }
  }

  const resources = [...byHeight.values()].sort((a, b) => a.quality - b.quality);
  // Show every distinct quality the source actually has (YouTube's standard
  // ladder as well as odd heights like Instagram's 960p).
  const video = resources;

  // Support for direct video or photo posts when formats table is minimal
  if (video.length === 0 && (info.url || info.thumbnail || (info.thumbnails && info.thumbnails.length))) {
    const directMediaUrl = info.url || info.thumbnail || info.thumbnails[info.thumbnails.length - 1]?.url;
    const isDirectVid = Boolean(info.is_video || info.ext === "mp4" || info.video_ext === "mp4" || (info.url && /\.mp4(?:\?|$)/i.test(info.url)));
    if (directMediaUrl) {
      video.push({
        id: isDirectVid ? "ig_vid_direct" : "ig_img_full",
        quality: info.height || (isDirectVid ? 720 : 1080),
        ext: isDirectVid ? "mp4" : "jpg",
        size: info.filesize || info.filesize_approx || 0,
        sizeLabel: isDirectVid ? "HD Video (MP4)" : "Full HD Photo",
        hasAudio: isDirectVid,
        fps: info.fps || null,
        isImage: !isDirectVid,
        directUrl: directMediaUrl,
      });
    }
  }

  if (info.entries && Array.isArray(info.entries) && info.entries.length) {
    info.entries.forEach((entry, idx) => {
      const eUrl =
        entry.url ||
        entry.thumbnail ||
        (entry.thumbnails && entry.thumbnails.length
          ? entry.thumbnails[entry.thumbnails.length - 1].url
          : null);
      const isVid = Boolean(
        entry.formats &&
          entry.formats.length &&
          entry.formats.some((f) => f.vcodec !== "none")
      );
      video.push({
        id: isVid ? `slide_vid_${idx + 1}` : `slide_img_${idx + 1}`,
        quality: entry.height || (isVid ? 720 : 1080),
        ext: isVid ? "mp4" : "jpg",
        size: entry.filesize || entry.filesize_approx || 0,
        sizeLabel: `Slide ${idx + 1} (${isVid ? "Video" : "Photo"})`,
        hasAudio: isVid,
        fps: entry.fps || null,
        isImage: !isVid,
        directUrl: eUrl,
      });
    });
  }

  if (bestAudio) {
    video.push({
      id: bestAudio.id,
      quality: 0,
      ext: "mp3",
      size: bestAudio.size || 0,
      sizeLabel: fmtBytes(bestAudio.size),
      hasAudio: true,
      fps: null,
      audioOnly: true,
    });
  }
  return video;
}

function getYouTubeVideoId(input) {
  const s = String(input || "").trim();
  const patterns = [
    /[?&]v=([A-Za-z0-9_-]{11})/,
    /youtu\.be\/([A-Za-z0-9_-]{11})/,
    /\/(shorts|embed|live)\/([A-Za-z0-9_-]{11})/,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) return m[1];
  }
  return /^[A-Za-z0-9_-]{11}$/.test(s) ? s : null;
}

// ---- YouTube Direct / Innertube Fallback (bypasses datacenter HTML bot wall) ----
async function fetchYouTubeDirect(videoId, cookieHeader = null) {
  try {
    let visitorData = null;
    try {
      const swRes = await httpsGet(
        "https://www.youtube.com/sw.js_data",
        cookieHeader ? { Cookie: cookieHeader } : {},
      );
      if (swRes.status === 200) {
        let swText = swRes.text;
        if (swText.startsWith(")]}'")) swText = swText.slice(4);
        const swData = JSON.parse(swText);
        visitorData = swData?.[0]?.[2]?.[0]?.[0]?.[13];
      }
    } catch {}

    const clients = [
      {
        clientName: "ANDROID",
        clientVersion: "20.10.38",
        androidSdkVersion: 31,
        osName: "Android",
        osVersion: "12",
        hl: "en",
        userAgent: "com.google.android.youtube/20.10.38 (Linux; U; ANDROID 11) gzip",
        isMobile: true,
      },
      {
        clientName: "IOS",
        clientVersion: "19.29.1",
        deviceMake: "Apple",
        deviceModel: "iPhone16,2",
        osName: "iOS",
        osVersion: "17.5.1.21F90",
        hl: "en",
        userAgent: "com.google.ios.youtube/19.29.1 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X; en_US)",
        isMobile: true,
      },
      {
        clientName: "VISIONOS",
        clientVersion: "1.02",
        deviceMake: "Apple",
        deviceModel: "RealityDevice17,1",
        osName: "visionOS",
        osVersion: "26.5.23O471",
        ...(visitorData ? { visitorData } : {}),
        hl: "en",
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
        isMobile: false,
      },
      {
        clientName: "WEB",
        clientVersion: "2.20241021.01.00",
        hl: "en",
        gl: "US",
        ...(visitorData ? { visitorData } : {}),
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        isMobile: false,
      },
    ];

    for (const client of clients) {
      const sapisidHash = client.isMobile ? null : getSapisidHash(cookieHeader);
      let pJson = null;
      try {
        const extraHeaders = {
          "User-Agent": client.userAgent,
          ...(cookieHeader && !client.isMobile ? { Cookie: cookieHeader } : {}),
          ...(sapisidHash ? { Authorization: sapisidHash } : {}),
        };
        if (client.clientName === "WEB") {
          extraHeaders["X-YouTube-Client-Name"] = "1";
          extraHeaders["X-YouTube-Client-Version"] = "2.20241021.01.00";
          extraHeaders["Origin"] = "https://www.youtube.com";
          extraHeaders["Referer"] = "https://www.youtube.com/";
        }
        const { userAgent, isMobile, ...clientPayload } = client;
        const res = await innertubePost(
          {
            videoId,
            contentCheckOk: true,
            racyCheckOk: true,
            context: { client: clientPayload },
          },
          extraHeaders,
        );
        if (res.status !== 200 || !res.data) continue;
        pJson = res.data;
      } catch {
        continue;
      }
      const status = pJson?.playabilityStatus?.status;
      if (status !== "OK") continue;

      const details = pJson.videoDetails || {};
      const sd = pJson.streamingData || {};
      const title = details.title || "YouTube Video";
      const uploader = details.author || null;
      const duration = Number(details.lengthSeconds) || null;
      const thumbs = details.thumbnail?.thumbnails || [];
      const thumbnail = thumbs.length ? thumbs[thumbs.length - 1].url : null;

      const formats = [...(sd.formats || []), ...(sd.adaptiveFormats || [])];
      const byHeight = new Map();
      let bestAudio = null;

      for (const f of formats) {
        if (!f.url) continue;
        const isVideo = f.mimeType?.startsWith("video/");
        const isAudio = f.mimeType?.startsWith("audio/");
        const hasBoth =
          f.mimeType?.includes("video/") && (f.audioChannels || f.audioQuality);
        const height =
          f.height || (f.qualityLabel ? parseInt(f.qualityLabel, 10) : 0);
        const size = Number(f.contentLength) || 0;

        if (isVideo && height > 0) {
          const isMp4 = f.mimeType?.includes("video/mp4");
          const cur = byHeight.get(height);
          const score = (hasBoth ? 1e16 : 0) + (isMp4 ? 1e15 : 0) + size;
          const curScore = cur
            ? (cur.hasAudio ? 1e16 : 0) + (cur.isMp4 ? 1e15 : 0) + (cur.size || 0)
            : -1;
          if (score > curScore) {
            byHeight.set(height, {
              id: `ye_${f.itag}`,
              quality: height,
              ext: isMp4 ? "mp4" : "webm",
              size,
              sizeLabel: fmtBytes(size),
              hasAudio: !!hasBoth,
              fps: f.fps || null,
              directUrl: f.url,
              isMp4,
              itag: f.itag,
            });
          }
        } else if (isAudio) {
          const bitrate = f.bitrate || 0;
          const isM4a = f.mimeType?.includes("audio/mp4");
          if (!bestAudio || (isM4a && !bestAudio.isM4a) || bitrate > (bestAudio.bitrate || 0)) {
            bestAudio = {
              id: `ye_${f.itag}`,
              quality: 0,
              ext: "mp3",
              size,
              sizeLabel: fmtBytes(size),
              hasAudio: true,
              fps: null,
              audioOnly: true,
              bitrate,
              directUrl: f.url,
              isM4a,
              itag: f.itag,
            };
          }
        }
      }

      const resources = [...byHeight.values()].sort(
        (a, b) => b.quality - a.quality,
      );
      if (!bestAudio) {
        const muxedVideo = resources.find((r) => r.hasAudio && r.directUrl);
        if (muxedVideo) {
          bestAudio = {
            id: "audio",
            quality: 0,
            ext: "mp3",
            size: muxedVideo.size,
            sizeLabel: muxedVideo.sizeLabel,
            hasAudio: true,
            fps: null,
            audioOnly: true,
            bitrate: 128000,
            directUrl: muxedVideo.directUrl,
            isMp4: true,
          };
        }
      }
      if (bestAudio) resources.push(bestAudio);

      if (resources.length > 0) {
        return {
          title,
          thumbnail,
          duration,
          uploader,
          isLive: false,
          resources,
          qualities: resources.filter((r) => !r.audioOnly).map((r) => r.quality),
          hasAudio: resources.some((r) => r.audioOnly || r.hasAudio),
          cookies: false,
          source: `Innertube-${client.clientName}`,
          audioDirectUrl: bestAudio?.directUrl || null,
        };
      }
    }
  } catch (err) {
    console.error("[fetchYouTubeDirect] error:", err.message);
  }
  return null;
}

function shortcodeToMediaId(code) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let id = BigInt(0);
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    const index = alphabet.indexOf(c);
    if (index === -1) return null;
    id = id * BigInt(64) + BigInt(index);
  }
  return id.toString();
}

async function fetchInstagramApi(shortcode) {
  const mediaId = shortcodeToMediaId(shortcode);
  const activeDispatcher = igProxyDispatcher;

  const endpoints = [];
  if (mediaId) {
    endpoints.push(`https://www.instagram.com/api/v1/media/${mediaId}/info/`);
  }
  endpoints.push(`https://www.instagram.com/p/${shortcode}/?__a=1&__d=dis`);
  endpoints.push(
    `https://www.instagram.com/graphql/query/?doc_id=8845758582119845&variables=${encodeURIComponent(
      JSON.stringify({ shortcode })
    )}`
  );

  const anonymousHeaders = {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36",
    "X-IG-App-ID": "936619743392459",
    "X-ASBD-ID": "359341",
    Origin: "https://www.instagram.com",
    Referer: `https://www.instagram.com/p/${shortcode}/`,
    Accept: "*/*",
  };

  for (const endpoint of endpoints) {
    try {
      let data = null;
      // 1. Direct from Azure first (fastest, lowest latency)
      try {
        const res = await fetch(endpoint, {
          headers: anonymousHeaders,
          signal: AbortSignal.timeout(6000),
        });
        if (res.ok) data = await res.json();
      } catch {}

      // 2. Proxy fallback if direct Azure fails or is rate-limited
      if (!data && activeDispatcher) {
        try {
          const res = await fetch(endpoint, {
            headers: anonymousHeaders,
            signal: AbortSignal.timeout(8000),
            dispatcher: activeDispatcher,
          });
          if (res.ok) data = await res.json();
        } catch {}
      }

      if (!data) continue;
      const item =
        data?.items?.[0] ||
        data?.graphql?.shortcode_media ||
        data?.data?.xdt_shortcode_media;
      if (!item) continue;

      const title =
        item.caption?.text ||
        item.edge_media_to_caption?.edges?.[0]?.node?.text ||
        "Instagram Post";
      const uploader = item.user?.username || item.owner?.username || null;
      const thumbnail =
        item.image_versions2?.candidates?.[0]?.url ||
        item.display_url ||
        null;

      const resources = [];

      // Carousel
      const carouselItems =
        item.carousel_media ||
        item.edge_sidecar_to_children?.edges?.map((e) => e.node);
      if (carouselItems && carouselItems.length > 0) {
        carouselItems.forEach((slide, idx) => {
          const slideVid = slide.video_versions?.[0]?.url || slide.video_url;
          const slideImg = slide.image_versions2?.candidates?.[0]?.url || slide.display_url;
          if (slideVid) {
            resources.push({
              id: `slide_vid_${shortcode}_${idx + 1}`,
              quality: 720,
              ext: "mp4",
              size: 0,
              sizeLabel: `Slide ${idx + 1} - Video (MP4)`,
              hasAudio: true,
              fps: 30,
              directUrl: slideVid,
            });
          } else if (slideImg) {
            resources.push({
              id: `slide_img_${shortcode}_${idx + 1}`,
              quality: 1080,
              ext: "jpg",
              size: 0,
              sizeLabel: `Slide ${idx + 1} - Photo (JPG)`,
              hasAudio: false,
              fps: null,
              isImage: true,
              directUrl: slideImg,
            });
          }
        });
      } else {
        const vidUrl = item.video_versions?.[0]?.url || item.video_url;
        if (vidUrl) {
          resources.push({
            id: `ig_vid_${shortcode}`,
            quality: 720,
            ext: "mp4",
            size: 0,
            sizeLabel: "HD Video (MP4)",
            hasAudio: true,
            fps: 30,
            directUrl: vidUrl,
          });
        }
        const imgUrl = item.image_versions2?.candidates?.[0]?.url || item.display_url;
        if (imgUrl) {
          resources.push({
            id: `ig_img_${shortcode}`,
            quality: 1080,
            ext: "jpg",
            size: 0,
            sizeLabel: vidUrl ? "Cover Image (JPG)" : "HD Photo (JPG)",
            hasAudio: false,
            fps: null,
            isImage: true,
            directUrl: imgUrl,
          });
        }
      }

      if (resources.length > 0) {
        return {
          title: title.slice(0, 100),
          thumbnail: thumbnail || resources[0]?.directUrl,
          uploader,
          resources,
          qualities: resources.map((r) => r.quality),
          hasAudio: resources.some((r) => r.hasAudio),
          cookies: Boolean(cookieHdr),
        };
      }
    } catch (e) {
      console.warn(`[fetchInstagramApi error for ${endpoint}]:`, (e && e.message) || e);
    }
  }

  return null;
}

// ---- Apify Instagram Stories Scraper Integration ----
const APIFY_API_TOKEN = (process.env.APIFY_API_TOKEN || "").trim();

function extractInstagramStoryUsername(input) {
  const str = String(input || "").trim();
  const m = str.match(
    /(?:https?:\/\/)?(?:www\.)?instagram\.com\/(?:stories|story)\/([a-zA-Z0-9._]+)/i
  );
  if (m && m[1].toLowerCase() !== "highlights") return m[1];
  const atMatch = str.match(/^@?([a-zA-Z0-9._]+)$/);
  if (atMatch && !str.includes("/")) return atMatch[1];
  return null;
}

async function fetchInstagramStoriesViaApify(urlOrUsername) {
  if (!APIFY_API_TOKEN) return null;
  const username = extractInstagramStoryUsername(urlOrUsername);
  if (!username) return null;

  // Check if a specific story ID was in the URL (e.g. /stories/nasa/4032667366343885348/)
  const storyIdMatch = String(urlOrUsername).match(/\/stories\/[^/]+\/(\d+)/i);
  const targetStoryId = storyIdMatch ? storyIdMatch[1] : null;

  try {
    const apifyUrl = `https://api.apify.com/v2/acts/data-slayer~instagram-stories-scraper/run-sync-get-dataset-items?token=${APIFY_API_TOKEN}&timeout=45`;
    const response = await fetch(apifyUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usernames: [username] }),
    });

    if (!response.ok) {
      const errBody = await response.text();
      console.warn(`[apify stories error ${response.status}]:`, errBody);
      if (response.status === 401 || response.status === 402 || response.status === 403) {
        const err = new Error(`Apify story service unavailable (${response.status}).`);
        err.isStoryError = true;
        throw err;
      }
      return null;
    }

    const items = await response.json();
    if (!Array.isArray(items) || items.length === 0) {
      console.warn(`[apify stories] empty items array for @${username}`);
      return null;
    }

    // Check for "no stories" or "user not found" payload
    const firstItem = items[0];
    if (firstItem.error || firstItem.errorMessage) {
      const err = new Error(String(firstItem.errorMessage || firstItem.error));
      err.isStoryError = true;
      throw err;
    }
    if (
      firstItem.stories_count === 0 ||
      firstItem.status === "user_not_found" ||
      firstItem.status === "no_stories"
    ) {
      const err = new Error(
        `No active stories found for @${username}. Stories expire after 24 hours.`
      );
      err.isStoryEmpty = true;
      throw err;
    }

    // Filter valid story items
    const validStories = items.filter(
      (it) =>
        it.media_url ||
        it.video_url ||
        it.thumbnail_url ||
        it.display_url ||
        it.url ||
        it.video_versions?.[0]?.url ||
        it.image_versions2?.candidates?.[0]?.url
    );
    if (!validStories.length) {
      const err = new Error(
        `No active stories found for @${username}. Stories expire after 24 hours.`
      );
      err.isStoryEmpty = true;
      throw err;
    }

    // If target story ID was requested, sort it first
    let sortedStories = validStories;
    if (targetStoryId) {
      const target = validStories.find(
        (it) =>
          it.id === targetStoryId ||
          String(it.story_permalink || "").includes(targetStoryId)
      );
      if (target) {
        sortedStories = [target, ...validStories.filter((it) => it !== target)];
      }
    }

    const creatorName = firstItem.creator_username || username;
    const resources = sortedStories.map((item, idx) => {
      const videoCandidate = item.video_url || item.video_versions?.[0]?.url;
      const imageCandidate =
        item.image_versions2?.candidates?.[0]?.url ||
        item.display_url ||
        item.thumbnail_url;
      const isVid = Boolean(
        item.is_video ||
          item.story_type === "video" ||
          videoCandidate ||
          (typeof item.media_url === "string" && item.media_url.includes(".mp4"))
      );
      const mediaUrl =
        (isVid ? videoCandidate || item.media_url : item.media_url || imageCandidate) ||
        item.url;
      return {
        id: `story_${idx + 1}_${isVid ? "vid" : "img"}`,
        quality: 1080,
        ext: isVid ? "mp4" : "jpg",
        size: 0,
        sizeLabel: `Story ${idx + 1} (${isVid ? "Video" : "Photo"})`,
        hasAudio: isVid,
        fps: null,
        isImage: !isVid,
        directUrl: mediaUrl,
      };
    });

    return {
      title: `Story by @${creatorName} (${sortedStories.length} active)`,
      thumbnail: firstItem.thumbnail_url || firstItem.media_url || null,
      duration: null,
      uploader: `@${creatorName}`,
      isLive: false,
      resources,
      qualities: [1080],
      hasAudio: resources.some((r) => r.hasAudio),
      cookies: false,
    };
  } catch (err) {
    if (err.isStoryEmpty || err.isStoryError) throw err;
    console.error("[apify story fetch error]:", err?.message || err);
    return null;
  }
}

async function fetchFacebookStoriesViaApify(storyUrl) {
  if (!APIFY_API_TOKEN) return null;
  const cleanUrl = String(storyUrl || "").trim();
  if (!/(?:facebook\.com|fb\.com)\/stories\//i.test(cleanUrl)) return null;

  const apifyUrl = `https://api.apify.com/v2/acts/Of4W4BioHZO1cehJO/run-sync-get-dataset-items?token=${APIFY_API_TOKEN}&timeout=60`;
  const payloads = [
    { story_urls: [{ url: cleanUrl }] },
    { startUrls: [{ url: cleanUrl }] },
    { urls: [cleanUrl] },
  ];

  try {
    let items = null;
    for (const payload of payloads) {
      const response = await fetch(apifyUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (response.status === 400) {
        console.warn(`[apify fb stories 400 for ${Object.keys(payload)[0]}]:`, await response.text());
        continue;
      }
      if (!response.ok) {
        console.warn(`[apify fb stories error ${response.status}]:`, await response.text());
        return null;
      }

      items = await response.json();
      break;
    }

    if (!Array.isArray(items) || items.length === 0) {
      return null;
    }

    // Flatten if the actor returns a wrapper object containing a stories/items/media array
    const flatItems = [];
    for (const it of items) {
      if (Array.isArray(it?.stories)) {
        flatItems.push(...it.stories.map((s) => ({ ...it, ...s })));
      } else if (Array.isArray(it?.items)) {
        flatItems.push(...it.items.map((s) => ({ ...it, ...s })));
      } else if (Array.isArray(it?.media)) {
        flatItems.push(...it.media.map((s) => ({ ...it, ...s })));
      } else {
        flatItems.push(it);
      }
    }

    const firstItem = flatItems[0] || items[0];
    if (
      firstItem?.stories_count === 0 ||
      firstItem?.status === "no_stories" ||
      firstItem?.status === "not_found"
    ) {
      const err = new Error("No active Facebook stories found for this URL. Stories expire after 24 hours.");
      err.isStoryEmpty = true;
      throw err;
    }

    const getFbVideoUrl = (it) =>
      it?.hd_url ||
      it?.playable_url_quality_hd ||
      it?.video_url ||
      it?.videoUrl ||
      it?.playable_url ||
      it?.sd_url ||
      it?.video ||
      (typeof it?.media_url === "string" && it.media_url.includes(".mp4") ? it.media_url : null) ||
      (typeof it?.url === "string" && it.url.includes(".mp4") ? it.url : null);

    const getFbImageUrl = (it) =>
      it?.image_url ||
      it?.imageUrl ||
      it?.photo_url ||
      it?.media_url ||
      it?.thumbnail_url ||
      it?.thumbnailUrl ||
      it?.thumbnail ||
      it?.preview_image ||
      it?.image ||
      (typeof it?.url === "string" && !it.url.includes(".mp4") && !it.url.includes("facebook.com/stories")
        ? it.url
        : null);

    const validStories = flatItems.filter((it) => getFbVideoUrl(it) || getFbImageUrl(it));
    if (!validStories.length) {
      const err = new Error("No active Facebook stories found for this URL. Stories expire after 24 hours.");
      err.isStoryEmpty = true;
      throw err;
    }

    const creatorName =
      firstItem?.author_name ||
      firstItem?.page_name ||
      firstItem?.username ||
      firstItem?.user_name ||
      firstItem?.author?.name ||
      firstItem?.owner?.name ||
      "Facebook User";

    const resources = validStories.map((item, idx) => {
      const vidUrl = getFbVideoUrl(item);
      const imgUrl = getFbImageUrl(item);
      const isVid = Boolean(
        vidUrl ||
          item?.is_video ||
          item?.isVideo ||
          item?.media_type === "video" ||
          item?.type === "video" ||
          item?.story_type === "video"
      );
      const mediaUrl = isVid ? vidUrl || imgUrl : imgUrl || vidUrl;
      return {
        id: `story_${idx + 1}_${isVid ? "vid" : "img"}`,
        quality: 1080,
        ext: isVid ? "mp4" : "jpg",
        size: 0,
        sizeLabel: `Story ${idx + 1} (${isVid ? "Video" : "Photo"})`,
        hasAudio: isVid,
        fps: null,
        isImage: !isVid,
        directUrl: mediaUrl,
      };
    });

    return {
      title: `Facebook Story by ${creatorName} (${validStories.length} active)`,
      thumbnail:
        firstItem?.thumbnail_url ||
        firstItem?.thumbnailUrl ||
        firstItem?.thumbnail ||
        getFbImageUrl(firstItem) ||
        null,
      duration: null,
      uploader: creatorName,
      isLive: false,
      resources,
      qualities: [1080],
      hasAudio: resources.some((r) => r.hasAudio),
      cookies: false,
    };
  } catch (err) {
    if (err.isStoryEmpty) throw err;
    console.error("[apify fb story fetch error]:", err?.message || err);
    return null;
  }
}

// ---- Instagram Direct Fallback (when datacenter IP triggers empty media response) ----
async function fetchInstagramDirect(url, allowPhotoFallback = false) {
  if (String(url).includes("/stories/")) return null;
  const isReelOrVideo = /(?:reel|reels|tv)\//i.test(String(url));
  const m = String(url).match(/(?:reel|reels|p|tv|share\/(?:reel|p))\/([A-Za-z0-9_.-]+)/i);
  if (!m) return null;
  const shortcode = m[1];

  // Try official Instagram Media API first (supports single photos, videos, and multi-slide carousels!)
  try {
    const apiResult = await fetchInstagramApi(shortcode);
    if (apiResult) {
      return apiResult;
    }
  } catch (apiErr) {
    console.warn("[fetchInstagramApi top error]:", (apiErr && apiErr.message) || apiErr);
  }

  const fetchEmbedHtml = async (useProxy) => {
    const activeDispatcher = igProxyDispatcher;
    const res = await fetch(`https://www.instagram.com/p/${shortcode}/embed/captioned/`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        ...(SERVER_COOKIE_HEADER ? { Cookie: SERVER_COOKIE_HEADER } : {}),
      },
      signal: AbortSignal.timeout(8000),
      ...(useProxy && activeDispatcher ? { dispatcher: activeDispatcher } : {}),
    });
    if (!res.ok) return null;
    return await res.text();
  };

  try {
    let html = null;
    const hasAnyProxy = Boolean(igProxyDispatcher);
    if (hasAnyProxy) {
      try {
        html = await fetchEmbedHtml(true);
      } catch {}
    }
    if (!html) {
      try {
        html = await fetchEmbedHtml(false);
      } catch {}
    }
    if (!html) return null;

    let videoUrl = null;
    const vm =
      html.match(/"video_url"\s*:\s*"([^"]+)"/) ||
      html.match(/&quot;video_url&quot;\s*:\s*&quot;([^&]+)&quot;/i);
    if (vm) {
      videoUrl = vm[1].replace(/\\u0026/g, "&").replace(/\\\//g, "/");
      try {
        videoUrl = JSON.parse(`"${vm[1]}"`);
      } catch {}
    }

    const isVideoEmbed =
      isReelOrVideo ||
      /\\"is_video\\":\s*true|"is_video"\s*:\s*true|\\\\"is_video\\\\":\s*true|"product_type"\s*:\s*"clips"/i.test(
        html
      );

    // If this is a reel/video post but embed did not provide the video stream,
    // only return null if we don't allow falling back to photo!
    if (isVideoEmbed && !videoUrl && !allowPhotoFallback) {
      return null;
    }

    let thumbnail = null;
    const tm =
      html.match(/"display_url"\s*:\s*"([^"]+)"/) ||
      html.match(/&quot;display_url&quot;\s*:\s*&quot;([^&]+)&quot;/i);
    if (tm) {
      thumbnail = tm[1].replace(/\\u0026/g, "&").replace(/\\\//g, "/");
      try {
        thumbnail = JSON.parse(`"${tm[1]}"`);
      } catch {}
    }

    if (!thumbnail) {
      const im = html.match(/class="EmbeddedMediaImage"[^>]+src="([^"]+)"/);
      if (im) thumbnail = im[1].replace(/&amp;/g, "&");
    }

    if (!thumbnail) {
      const fallbackIm = html.match(/<img[^>]+src="([^"]+fbcdn\.net[^"]+)"/);
      if (fallbackIm) thumbnail = fallbackIm[1].replace(/&amp;/g, "&");
    }

    if (!videoUrl && !thumbnail) {
      // Direct GraphQL query fallback (supports photo posts, carousels, and reels)
      try {
        const activeDispatcher = igProxyDispatcher;
        const gqlUrl = `https://www.instagram.com/graphql/query/?doc_id=8845758582119845&variables=${encodeURIComponent(
          JSON.stringify({ shortcode })
        )}`;
        const gqlRes = await fetch(gqlUrl, {
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36",
            "X-IG-App-ID": "936619743392459",
            Accept: "*/*",
            ...(SERVER_COOKIE_HEADER ? { Cookie: SERVER_COOKIE_HEADER } : {}),
          },
          signal: AbortSignal.timeout(8000),
          ...(activeDispatcher ? { dispatcher: activeDispatcher } : {}),
        });
        if (gqlRes.ok) {
          const json = await gqlRes.json();
          const media = json?.data?.xdt_shortcode_media;
          if (media) {
            if (media.is_video && media.video_url) {
              videoUrl = media.video_url;
            }
            if (media.display_url) {
              thumbnail = media.display_url;
            }
          }
        }
      } catch (gqlErr) {
        console.warn("[ig graphql direct fallback error]:", (gqlErr && gqlErr.message) || gqlErr);
      }
    }

    if (!videoUrl && !thumbnail) return null;

    let title = videoUrl ? "Instagram Video" : "Instagram Photo";
    const cm = html.match(/<div[^>]+class="EmbeddedMediaCaption"[^>]*>(.*?)<\/div>/s);
    if (cm) {
      const clean = cm[1].replace(/<[^>]+>/g, " ").trim();
      if (clean) title = clean.slice(0, 80);
    }

    let uploader = null;
    const um = html.match(/class="EmbeddedMediaUser-username"[^>]*>([^<]+)</) || html.match(/class="UsernameText"[^>]*>([^<]+)</);
    if (um) uploader = um[1].trim();

    // Extract all photos if carousel
    const allImgs = [...html.matchAll(/class="EmbeddedMediaImage"[^>]+src="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));

    const resources = [];
    if (videoUrl) {
      resources.push({
        id: `ig_vid_${shortcode}`,
        quality: 720,
        ext: "mp4",
        size: 0,
        sizeLabel: "HD Video (MP4)",
        hasAudio: true,
        fps: 30,
        directUrl: videoUrl,
      });
    }

    if (allImgs.length > 1) {
      allImgs.forEach((img, idx) => {
        resources.push({
          id: `ig_img_${shortcode}_${idx + 1}`,
          quality: 1080,
          ext: "jpg",
          size: 0,
          sizeLabel: `Photo ${idx + 1} (JPG)`,
          hasAudio: false,
          fps: null,
          directUrl: img,
          isImage: true,
        });
      });
    } else if (thumbnail) {
      resources.push({
        id: `ig_img_${shortcode}`,
        quality: 1080,
        ext: "jpg",
        size: 0,
        sizeLabel: videoUrl ? "Cover Image (JPG)" : "HD Photo (JPG)",
        hasAudio: false,
        fps: null,
        isImage: true,
        directUrl: thumbnail,
      });
    }

    return {
      title,
      thumbnail,
      duration: null,
      uploader,
      isLive: false,
      resources,
      qualities: resources.map((r) => r.quality),
      hasAudio: Boolean(videoUrl),
      cookies: false,
      directUrl: videoUrl || thumbnail,
    };
  } catch {
    return null;
  }
}

// ---- routes ----
app.get(["/", "/health"], (req, res) => {
  let cookiesFileBytes = 0;
  let hasIgCookies = false;
  let hasYtCookies = false;
  try {
    if (fs.existsSync(COOKIES_PATH)) {
      const content = fs.readFileSync(COOKIES_PATH, "utf8");
      cookiesFileBytes = fs.statSync(COOKIES_PATH).size;
      hasIgCookies = content.includes(".instagram.com") && content.includes("sessionid");
      hasYtCookies = content.includes(".youtube.com") || content.includes(".google.com");
    }
  } catch {}
  res.json({
    ok: true,
    service: "toolverse-yt-backend",
    version: "2.5.7",
    innertubeDirect: true,
    ytDlpVersion,
    cookies: HAS_COOKIES,
    cookiesFileBytes,
    hasIgCookies,
    hasYtCookies,
    igEnvConfigured: Boolean(process.env.IG_SESSIONID || process.env.IG_COOKIES || process.env.IG_COOKIES_B64),
    hasServerCookieHeader: !!SERVER_COOKIE_HEADER,
    cookieHeaderLen: SERVER_COOKIE_HEADER ? SERVER_COOKIE_HEADER.length : 0,
    hasIgProxy: !!process.env.IG_PROXY_URL,
    hasApify: Boolean(APIFY_API_TOKEN),
    cachedEntries: parseCache.size,
    maxMinutes: Number(process.env.MAX_MINUTES || 10),
  });
});

app.get("/api/instagram/stories", async (req, res) => {
  const target = req.query.username || req.query.url;
  if (!target) {
    return res.status(400).json({ error: "Missing username or url parameter." });
  }
  try {
    const data = await fetchInstagramStoriesViaApify(target);
    if (!data) {
      return res.status(404).json({ error: "No active stories found or could not fetch stories." });
    }
    return res.json(data);
  } catch (err) {
    return res.status(404).json({ error: err.message || "Failed to fetch stories." });
  }
});

app.get("/api/facebook/stories", async (req, res) => {
  const target = req.query.url;
  if (!target) {
    return res.status(400).json({ error: "Missing url parameter." });
  }
  try {
    const data = await fetchFacebookStoriesViaApify(target);
    if (!data) {
      return res.status(404).json({ error: "No active Facebook stories found or could not fetch stories." });
    }
    return res.json(data);
  } catch (err) {
    return res.status(404).json({ error: err.message || "Failed to fetch Facebook stories." });
  }
});

app.all("/api/clear-cache", (req, res) => {
  parseCache.clear();
  res.json({ ok: true, cleared: true });
});

app.get("/api/test-embed", async (req, res) => {
  const shortcode = req.query.s || "DDPw7hYTirA";
  const results = {};
  try {
    const r1 = await fetch(`https://www.instagram.com/p/${shortcode}/embed/captioned/`, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36" },
      signal: AbortSignal.timeout(6000),
    });
    const t1 = await r1.text();
    results.direct = { status: r1.status, len: t1.length, title: t1.match(/<title>(.*?)<\/title>/)?.[1] };
  } catch (e) {
    results.direct = { error: e.message };
  }

  if (igProxyDispatcher) {
    try {
      const r2 = await fetch(`https://www.instagram.com/p/${shortcode}/embed/captioned/`, {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36" },
        signal: AbortSignal.timeout(6000),
        dispatcher: igProxyDispatcher,
      });
      const t2 = await r2.text();
      results.proxy = { status: r2.status, len: t2.length, title: t2.match(/<title>(.*?)<\/title>/)?.[1] };
    } catch (e) {
      results.proxy = { error: e.message };
    }
  }

  res.json(results);
});

function requireDebugEnabled(req, res, next) {
  const debugEnabled =
    process.env.ENABLE_DEBUG === "true" ||
    process.env.NODE_ENV !== "production";
  if (!debugEnabled) {
    return res.status(404).json({ error: "Not found." });
  }
  return next();
}

app.get("/api/diag", requireDebugEnabled, async (req, res) => {
  try {
    let rawCookies = "";
    if (fs.existsSync(COOKIES_PATH)) {
      rawCookies = fs.readFileSync(COOKIES_PATH, "utf8");
    }
    const lines = rawCookies.split("\n").filter((l) => l.trim() && !l.startsWith("#"));
    const domains = [...new Set(lines.map((l) => l.split("\t")[0]?.trim()).filter(Boolean))];
    const igLines = lines.filter((l) => l.includes("instagram.com"));
    const igCookieNames = igLines.map((l) => l.split("\t")[5]?.trim()).filter(Boolean);

    let testResult = null;
    if (req.query.test_url) {
      const testUrl = String(req.query.test_url);
      const withProxy = req.query.no_proxy !== "1";
      const noUserAgent = req.query.no_ua === "1";
      const args = ["--dump-json", "--no-warnings", testUrl];
      const t0 = Date.now();
      try {
        const out = await runYtDlp(args, 45000, null, { noProxy: !withProxy, noUserAgent });
        testResult = {
          success: true,
          ms: Date.now() - t0,
          stdoutLen: out.stdout.length,
          preview: out.stdout.slice(0, 300),
        };
      } catch (err) {
        testResult = {
          success: false,
          ms: Date.now() - t0,
          error: (err && err.message) || String(err),
        };
      }
    }

    // Inspect the exact instagram lines in cookies.txt (mask values)
    const igLinesMasked = igLines.map((l) => {
      const parts = l.split("\t");
      if (parts.length >= 7) {
        const val = parts[6];
        const masked = val.length > 8 ? `${val.slice(0, 4)}...${val.slice(-4)} (${val.length} chars)` : val;
        return `${parts[0]}\t${parts[5]}=${masked}`;
      }
      return l.slice(0, 50);
    });

    res.json({
      ok: true,
      cookiesPath: COOKIES_PATH,
      cookiesBytes: rawCookies.length,
      domains,
      igCookieNames,
      igLinesMasked,
      hasIgSession: igCookieNames.includes("sessionid"),
      hasIgProxy: Boolean(process.env.IG_PROXY_URL),
      ytDlpVersion,
      testResult,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/debug-direct", requireDebugEnabled, async (req, res) => {
  const videoId = String(req.query.v || "ni78Ft1bXPU").trim();
  const logs = [];
  const activeCookieHeader = SERVER_COOKIE_HEADER;
  const clients = [
    {
      clientName: "ANDROID",
      clientVersion: "20.10.38",
      androidSdkVersion: 31,
      osName: "Android",
      osVersion: "12",
      hl: "en",
      userAgent: "com.google.android.youtube/20.10.38 (Linux; U; ANDROID 11) gzip",
      isMobile: true,
    },
    {
      clientName: "WEB",
      clientVersion: "2.20241021.01.00",
      hl: "en",
      gl: "US",
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      isMobile: false,
    },
  ];
  for (const client of clients) {
    try {
      const { userAgent, isMobile, ...clientPayload } = client;
      const resp = await innertubePost(
        {
          videoId,
          contentCheckOk: true,
          racyCheckOk: true,
          context: { client: clientPayload },
        },
        { "User-Agent": userAgent, ...(isMobile ? {} : { Cookie: activeCookieHeader, Authorization: getSapisidHash(activeCookieHeader), Origin: "https://www.youtube.com", Referer: "https://www.youtube.com/" }) },
      );
      const formats = [...(resp.data?.streamingData?.formats || []), ...(resp.data?.streamingData?.adaptiveFormats || [])];
      logs.push({
        client: client.clientName,
        status: resp.status,
        playability: resp.data?.playabilityStatus?.status,
        reason: resp.data?.playabilityStatus?.reason,
        formatsCount: formats.length,
        directUrls: formats.filter((f) => f.url).length,
        error: resp.error,
      });
    } catch (e) {
      logs.push({ client: client.clientName, exception: e.message });
    }
  }
  res.json({ logs, hasIgProxy: !!process.env.IG_PROXY_URL });
});

app.get("/api/debug-player", requireDebugEnabled, async (req, res) => {
  const videoId = String(req.query.v || "Ph9WRhlPacY").trim();
  const activeCookieHeader = SERVER_COOKIE_HEADER;
  const sapisidHash = getSapisidHash(activeCookieHeader);

  let swStatus = null;
  let swLength = 0;
  let visitorData = null;
  try {
    const swRes = await httpsGet(
      "https://www.youtube.com/sw.js_data",
      activeCookieHeader ? { Cookie: activeCookieHeader } : {},
    );
    swStatus = swRes.status;
    swLength = swRes.text ? swRes.text.length : 0;
    let swText = swRes.text;
    if (swText.startsWith(")]}'")) swText = swText.slice(4);
    const swData = JSON.parse(swText);
    visitorData = swData?.[0]?.[2]?.[0]?.[0]?.[13];
  } catch (e) {
    swStatus = e.message;
  }

  const clients = [
    { clientName: "WEB", clientVersion: "2.20241021.01.00", hl: "en", gl: "US", ...(visitorData ? { visitorData } : {}) },
    { clientName: "ANDROID", clientVersion: "21.26.364", androidSdkVersion: 30, osName: "Android", osVersion: "11", ...(visitorData ? { visitorData } : {}), hl: "en" },
    { clientName: "VISIONOS", clientVersion: "1.02", deviceMake: "Apple", deviceModel: "RealityDevice17,1", osName: "visionOS", osVersion: "26.5.23O471", ...(visitorData ? { visitorData } : {}), hl: "en" },
    { clientName: "TVHTML5_SIMPLY_EMBEDDED_PLAYER", clientVersion: "2.0", hl: "en" },
  ];

  const results = [];
  for (const client of clients) {
    for (const withAuth of [true, false]) {
      const extraHeaders = {
        ...(activeCookieHeader ? { Cookie: activeCookieHeader } : {}),
        ...(withAuth && sapisidHash ? { Authorization: sapisidHash } : {}),
        "Origin": "https://www.youtube.com",
        "Referer": "https://www.youtube.com/",
      };
      if (client.clientName === "WEB") {
        extraHeaders["X-YouTube-Client-Name"] = "1";
        extraHeaders["X-YouTube-Client-Version"] = "2.20241021.01.00";
      }

      try {
        const resp = await innertubePost(
          { videoId, contentCheckOk: true, racyCheckOk: true, context: { client } },
          extraHeaders,
        );
        const ps = resp.data?.playabilityStatus;
        const sd = resp.data?.streamingData;
        const allFormats = [...(sd?.formats || []), ...(sd?.adaptiveFormats || [])];
        results.push({
          client: client.clientName,
          withAuth,
          httpStatus: resp.status,
          playability: ps?.status || null,
          reason: ps?.reason || null,
          formatsCount: allFormats.length,
          directUrlsCount: allFormats.filter((f) => f.url).length,
          rawError: resp.status !== 200 ? (resp.data || resp.text) : null,
        });
      } catch (err) {
        results.push({
          client: client.clientName,
          withAuth,
          error: err.message,
        });
      }
    }
  }

  res.json({
    videoId,
    hasServerCookies: HAS_COOKIES,
    cookieHeaderLen: activeCookieHeader ? activeCookieHeader.length : 0,
    hasSapisidHash: !!sapisidHash,
    swStatus,
    swLength,
    hasVisitorData: !!visitorData,
    results,
  });
});

app.get("/api/debug-ytdlp", requireDebugEnabled, async (req, res) => {
  const videoId = String(req.query.v || "Ph9WRhlPacY").trim();
  const testUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const startTime = Date.now();
  try {
    const fullArgs = [
      "--verbose",
      "--force-ipv4",
      "--js-runtimes",
      "node",
      ...(HAS_COOKIES ? ["--cookies", COOKIES_PATH] : []),
      "--geo-bypass",
      "--geo-bypass-country",
      "IN",
      "--no-check-certificates",
      "--user-agent",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36",
      "--socket-timeout",
      "8",
      "--dump-json",
      "--no-playlist",
      testUrl,
    ];
    const proc = spawn("yt-dlp", fullArgs, {
      timeout: 12000,
      env: {
        ...process.env,
        PATH: `/usr/local/bin:/usr/bin:/bin:${process.env.PATH || ""}`,
      },
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d) => { stdout += d; });
    proc.stderr.on("data", (d) => { stderr += d; });
    proc.on("close", (code, signal) => {
      res.json({
        durationMs: Date.now() - startTime,
        exitCode: code,
        signal,
        stdoutLength: stdout.length,
        stderr: stderr.split("\n").filter(Boolean),
      });
    });
    proc.on("error", (err) => {
      res.json({
        durationMs: Date.now() - startTime,
        error: err.message,
        stderr: stderr.split("\n").filter(Boolean),
      });
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Video metadata + full resource table.
async function fetchTikTokDirect(rawUrl) {
  try {
    const apiUrl = `https://www.tikwm.com/api/?url=${encodeURIComponent(rawUrl)}&hd=1`;
    const res = await fetch(apiUrl, {
      headers: { "User-Agent": "Toolverse/1.0" },
    });
    if (!res.ok) return null;
    const json = await res.json();
    const d = json?.data;
    if (!d) return null;

    const title = d.title || "TikTok Video";
    const uploader = d.author?.nickname
      ? `${d.author.nickname}${d.author.unique_id ? ` (@${d.author.unique_id})` : ""}`
      : null;
    const thumbnail = d.cover || d.origin_cover || null;
    const resources = [];

    if (d.hdplay) {
      resources.push({
        id: "tt-vid-hd",
        quality: 1080,
        ext: "mp4",
        size: Number(d.hd_size) || 0,
        sizeLabel: "HD (No Watermark)",
        hasAudio: true,
        fps: null,
        directUrl: d.hdplay,
      });
    }
    if (d.play) {
      resources.push({
        id: "tt-vid-sd",
        quality: 720,
        ext: "mp4",
        size: Number(d.size) || 0,
        sizeLabel: "No Watermark",
        hasAudio: true,
        fps: null,
        directUrl: d.play,
      });
    }
    if (Array.isArray(d.images)) {
      d.images.forEach((imgUrl, idx) => {
        if (imgUrl) {
          resources.push({
            id: `tt-img-${idx + 1}`,
            quality: 1080,
            ext: "jpg",
            size: 0,
            sizeLabel: "Original",
            hasAudio: false,
            fps: null,
            isImage: true,
            directUrl: imgUrl,
          });
        }
      });
    }

    if (resources.length === 0) return null;
    return { title, thumbnail, uploader, resources };
  } catch (err) {
    console.error("[tiktok] fetchTikTokDirect error:", err.message);
    return null;
  }
}

async function fetchLinkedInDirect(rawUrl) {
  try {
    const res = await fetch(rawUrl, {
      redirect: "follow",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });
    if (!res.ok) return null;
    const html = await res.text();

    let title =
      html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
      html.match(/<title>([^<]+)<\/title>/i)?.[1] ||
      "LinkedIn Post";
    title = title.replace(/\s*\|\s*LinkedIn.*$/i, "").trim();

    const ogImage =
      html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1] || null;
    const ogVideo =
      html.match(/<meta[^>]+property=["']og:video["'][^>]+content=["']([^"']+)["']/i)?.[1] || null;

    const resources = [];
    const seen = new Set();
    const addRes = (item) => {
      if (!item.directUrl || seen.has(item.directUrl)) return;
      seen.add(item.directUrl);
      resources.push(item);
    };

    if (ogVideo) {
      addRes({
        id: "li-vid-1",
        quality: 720,
        ext: "mp4",
        size: 0,
        sizeLabel: null,
        hasAudio: true,
        fps: null,
        directUrl: ogVideo.replace(/&amp;/g, "&"),
      });
    }

    const mp4Matches = html.match(/https:\/\/dms\.licdn\.com\/[^"'\s\\]+\.mp4[^"'\s\\]*/gi) || [];
    for (const m of mp4Matches) {
      addRes({
        id: `li-vid-${resources.length + 1}`,
        quality: 720,
        ext: "mp4",
        size: 0,
        sizeLabel: null,
        hasAudio: true,
        fps: null,
        directUrl: m.replace(/&amp;/g, "&"),
      });
    }

    if (resources.length === 0 && ogImage) {
      addRes({
        id: "li-img-1",
        quality: 1080,
        ext: "jpg",
        size: 0,
        sizeLabel: "Original",
        hasAudio: false,
        fps: null,
        isImage: true,
        directUrl: ogImage.replace(/&amp;/g, "&"),
      });
    }

    if (resources.length === 0) return null;
    return { title, thumbnail: ogImage, uploader: null, resources };
  } catch (err) {
    console.error("[linkedin] fetchLinkedInDirect error:", err.message);
    return null;
  }
}

async function fetchTwitterDirect(rawUrl) {
  try {
    const match = rawUrl.match(/(?:x\.com|twitter\.com)\/([^/]+)\/status\/(\d+)/i);
    if (!match) return null;
    const [, user, statusId] = match;
    const apiUrl = `https://api.fxtwitter.com/${user}/status/${statusId}`;
    const res = await fetch(apiUrl, {
      headers: { "User-Agent": "Toolverse/1.0" },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const tweet = data?.tweet;
    if (!tweet) return null;

    const title = (tweet.text || `Tweet by @${tweet.author?.screen_name || user}`).slice(0, 120);
    const uploader = tweet.author?.name
      ? `${tweet.author.name} (@${tweet.author.screen_name || user})`
      : `@${user}`;
    let thumbnail = tweet.media?.mosaic?.formats?.jpeg || null;

    const resources = [];
    const seen = new Set();
    const addRes = (item) => {
      if (!item.directUrl || seen.has(item.directUrl)) return;
      seen.add(item.directUrl);
      resources.push(item);
    };

    // Videos & GIFs
    if (Array.isArray(tweet.media?.videos)) {
      for (const v of tweet.media.videos) {
        if (v.url) {
          addRes({
            id: `x-vid-${resources.length + 1}`,
            quality: Number(v.height) || 720,
            ext: "mp4",
            size: 0,
            sizeLabel: null,
            hasAudio: v.type !== "gif",
            fps: null,
            directUrl: v.url,
          });
          if (!thumbnail && v.thumbnail_url) thumbnail = v.thumbnail_url;
        }
      }
    }

    // Photos
    if (Array.isArray(tweet.media?.photos)) {
      for (const p of tweet.media.photos) {
        if (p.url) {
          const extMatch = p.url.match(/\.(jpg|jpeg|png|webp|gif)(?:\?|$)/i);
          addRes({
            id: `x-img-${resources.length + 1}`,
            quality: Number(p.height) || 1080,
            ext: extMatch ? extMatch[1].toLowerCase() : "jpg",
            size: 0,
            sizeLabel: "Original",
            hasAudio: false,
            fps: null,
            isImage: true,
            directUrl: p.url,
          });
          if (!thumbnail) thumbnail = p.url;
        }
      }
    }

    if (resources.length === 0) return null;
    return { title, thumbnail, uploader, resources };
  } catch (err) {
    console.error("[twitter] fetchTwitterDirect error:", err.message);
    return null;
  }
}

async function fetchPinterestDirect(rawUrl) {
  try {
    const res = await fetch(rawUrl, {
      redirect: "follow",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    if (!res.ok) return null;
    const html = await res.text();

    let title = "Pinterest Pin";
    let uploader = null;
    let thumbnail = null;
    const resources = [];
    const seenUrls = new Set();

    const addResource = (item) => {
      if (!item.directUrl || seenUrls.has(item.directUrl)) return;
      seenUrls.add(item.directUrl);
      resources.push(item);
    };

    const metaTitle =
      html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
      html.match(/<title>([^<]+)<\/title>/i)?.[1];
    if (metaTitle) {
      title = metaTitle.replace(/\s*\|\s*Pinterest.*$/i, "").trim() || title;
    }

    const ogImage =
      html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i)?.[1];
    if (ogImage) thumbnail = ogImage;

    // 1. Parse __PWS_DATA__ JSON if present
    const pwsMatch = html.match(/<script[^>]+id=["']__PWS_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
    if (pwsMatch) {
      try {
        const pws = JSON.parse(pwsMatch[1]);
        const stack = [pws];
        while (stack.length > 0) {
          const node = stack.pop();
          if (!node || typeof node !== "object") continue;
          if (Array.isArray(node)) {
            for (const item of node) stack.push(item);
            continue;
          }

          if (!uploader && node.pinner && (node.pinner.full_name || node.pinner.username)) {
            uploader = node.pinner.full_name || node.pinner.username;
          }
          if (node.title && typeof node.title === "string" && node.title.trim()) {
            title = node.title.trim();
          } else if (node.grid_title && typeof node.grid_title === "string" && node.grid_title.trim()) {
            title = node.grid_title.trim();
          }

          // Video list
          if (node.videos && node.videos.video_list && typeof node.videos.video_list === "object") {
            const entries = Object.entries(node.videos.video_list);
            for (const [keyName, v] of entries) {
              if (v && typeof v.url === "string" && /\.mp4/i.test(v.url)) {
                const height = Number(v.height) || (keyName.includes("720") ? 720 : 480);
                addResource({
                  id: `pin-vid-${resources.length + 1}`,
                  quality: height,
                  ext: "mp4",
                  size: 0,
                  sizeLabel: null,
                  hasAudio: true,
                  fps: null,
                  directUrl: v.url,
                });
                if (!thumbnail && v.thumbnail) thumbnail = v.thumbnail;
              }
            }
          }

          // Original image
          if (node.images && node.images.orig && typeof node.images.orig.url === "string") {
            const imgUrl = node.images.orig.url;
            const extMatch = imgUrl.match(/\.(jpg|jpeg|png|webp|gif)(?:\?|$)/i);
            addResource({
              id: `pin-img-${resources.length + 1}`,
              quality: Number(node.images.orig.height) || 1080,
              ext: extMatch ? extMatch[1].toLowerCase() : "jpg",
              size: 0,
              sizeLabel: "Original",
              hasAudio: false,
              fps: null,
              isImage: true,
              directUrl: imgUrl,
            });
            if (!thumbnail) thumbnail = imgUrl;
          }

          for (const val of Object.values(node)) {
            if (val && typeof val === "object") stack.push(val);
          }
        }
      } catch {
        /* ignore JSON parse errors and fall back to regex */
      }
    }

    // 2. Fallback regex for MP4 URLs in HTML
    if (!resources.some((r) => !r.isImage)) {
      const mp4Matches = html.match(/https:\/\/v\d*\.pinimg\.com\/videos\/[^"'\s\\]+\.mp4/gi) || [];
      for (const mp4 of mp4Matches) {
        addResource({
          id: `pin-vid-${resources.length + 1}`,
          quality: mp4.includes("720p") ? 720 : 480,
          ext: "mp4",
          size: 0,
          sizeLabel: null,
          hasAudio: true,
          fps: null,
          directUrl: mp4,
        });
      }
    }

    // 3. Fallback to og:image (upgraded to /originals/ if possible)
    if (resources.length === 0 && ogImage) {
      const origUrl = ogImage.replace(/\/\d+x\d*\//, "/originals/");
      const extMatch = origUrl.match(/\.(jpg|jpeg|png|webp|gif)(?:\?|$)/i);
      addResource({
        id: "pin-img-1",
        quality: 1080,
        ext: extMatch ? extMatch[1].toLowerCase() : "jpg",
        size: 0,
        sizeLabel: "Original",
        hasAudio: false,
        fps: null,
        isImage: true,
        directUrl: origUrl,
      });
    }

    if (resources.length === 0) return null;
    // Sort videos first (highest quality), then images
    resources.sort((a, b) => {
      if (Boolean(a.isImage) !== Boolean(b.isImage)) return a.isImage ? 1 : -1;
      return (b.quality || 0) - (a.quality || 0);
    });

    return {
      title,
      thumbnail: thumbnail || resources[0]?.directUrl || null,
      uploader,
      resources,
    };
  } catch (err) {
    console.error("[pinterest] fetchPinterestDirect error:", err.message);
    return null;
  }
}

function decodeHtmlEntities(str) {
  if (!str) return "";
  return str
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&#x27;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .trim();
}

const ARCHIVE_EXT_RANK = {
  flac: 7,
  wav: 6,
  alac: 5,
  m4a: 4,
  mp3: 3,
  ogg: 2,
  opus: 1,
};

function isArchiveOrgUrl(rawUrl) {
  try {
    const host = new URL(rawUrl).hostname;
    return /(?:^|\.)archive\.org$/i.test(host);
  } catch {
    return false;
  }
}

async function resolveArchiveOrgItem(rawUrl) {
  const u = new URL(rawUrl);
  const m = u.pathname.match(/^\/(?:details|download)\/([^/]+)(?:\/(.+))?$/i);
  if (!m) return null;
  const identifier = decodeURIComponent(m[1]);
  const specificFile = m[2] ? decodeURIComponent(m[2]) : null;

  const metaRes = await fetch(`https://archive.org/metadata/${encodeURIComponent(identifier)}`, {
    headers: { "User-Agent": "Toolverse/1.0" },
  });
  if (!metaRes.ok) {
    throw new Error(`Archive.org metadata HTTP ${metaRes.status}`);
  }
  const data = await metaRes.json();
  const files = Array.isArray(data?.files) ? data.files : [];
  const meta = data?.metadata || {};
  const itemTitle = (Array.isArray(meta.title) ? meta.title[0] : meta.title) || identifier;
  const artist = (Array.isArray(meta.creator) ? meta.creator[0] : meta.creator) ||
    (Array.isArray(meta.artist) ? meta.artist[0] : meta.artist) ||
    null;
  const thumbnail = `https://archive.org/services/img/${encodeURIComponent(identifier)}`;

  const byBase = new Map();
  for (const f of files) {
    if (!f?.name || typeof f.name !== "string") continue;
    if (specificFile && f.name !== specificFile) continue;
    const extMatch = f.name.match(/\.([a-z0-9]+)$/i);
    if (!extMatch) continue;
    const ext = extMatch[1].toLowerCase();
    const rank = ARCHIVE_EXT_RANK[ext];
    if (!rank) continue;

    const base = f.name.slice(0, -extMatch[0].length);
    const existing = byBase.get(base);
    if (!existing || rank > existing.rank) {
      const encodedPath = f.name.split("/").map(encodeURIComponent).join("/");
      const directUrl = `https://archive.org/download/${encodeURIComponent(identifier)}/${encodedPath}`;
      const trackTitle = (f.title && String(f.title).trim()) ||
        path.posix.basename(base).replace(/[_-]+/g, " ").trim() ||
        itemTitle;
      const dur = Number(f.length);
      byBase.set(base, {
        rank,
        ext,
        title: trackTitle,
        artist: (f.artist && String(f.artist).trim()) || artist,
        duration: Number.isFinite(dur) && dur > 0 ? Math.round(dur) : null,
        size: f.size ? Number(f.size) : null,
        directUrl,
        url: directUrl,
        query: trackTitle,
      });
    }
  }

  const tracks = [...byBase.values()].map(({ rank: _r, ...rest }) => rest);
  return {
    identifier,
    title: itemTitle,
    artist,
    thumbnail,
    tracks,
  };
}

const LOSSLESS_FORMATS = new Set(["flac", "wav", "alac"]);

async function resolveBandcampFreeLossless(query) {
  try {
    if (!query || !query.trim()) return null;
    const searchUrl = `https://bandcamp.com/search?q=${encodeURIComponent(query.trim())}&item_type=t`;
    const sRes = await fetch(searchUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
      },
    });
    if (!sRes.ok) return null;
    const sHtml = await sRes.text();
    const trackMatches = [...sHtml.matchAll(/https:\/\/[a-z0-9-]+\.bandcamp\.com\/track\/[a-z0-9-]+/gi)];
    const seen = new Set();
    for (const m of trackMatches) {
      const trackUrl = m[0];
      if (seen.has(trackUrl)) continue;
      seen.add(trackUrl);
      if (seen.size > 2) break;

      const tRes = await fetch(trackUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
        },
      });
      if (!tRes.ok) continue;
      const tHtml = await tRes.text();
      const freeMatch = tHtml.match(/["']freeDownloadPage["']\s*:\s*["'](https?:[^"']+)["']/i) ||
        tHtml.match(/freeDownloadPage&quot;:&quot;(https?:[^&]+)&quot;/i);
      if (!freeMatch) continue;
      const dlPageUrl = freeMatch[1].replace(/\\\//g, "/");
      const dRes = await fetch(dlPageUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
        },
      });
      if (!dRes.ok) continue;
      const dHtml = await dRes.text();
      for (const fmt of ["flac", "wav", "alac"]) {
        const fmtRe = new RegExp(`"${fmt}"\\s*:\\s*\\{[^}]*"url"\\s*:\\s*"(https?:[^"]+)"`, "i");
        const uMatch = dHtml.match(fmtRe);
        if (uMatch) {
          return {
            directUrl: uMatch[1].replace(/\\\//g, "/"),
            ext: fmt,
          };
        }
      }
    }
  } catch {
    /* ignore and fall through */
  }
  return null;
}

async function searchArchiveOrgLossless(query) {
  try {
    const cleanQ = String(query || "").replace(/[^\p{L}\p{N}\s]/gu, " ").trim();
    if (!cleanQ) return null;
    const searchUrl = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(cleanQ)}+AND+mediatype:audio&fl[]=identifier,title,creator&rows=4&output=json`;
    const sRes = await fetch(searchUrl, { headers: { "User-Agent": "Toolverse/1.0" } });
    if (!sRes.ok) return null;
    const sJson = await sRes.json();
    const docs = sJson?.response?.docs || [];
    for (const doc of docs) {
      if (!doc?.identifier) continue;
      const item = await resolveArchiveOrgItem(`https://archive.org/details/${encodeURIComponent(doc.identifier)}`);
      if (!item || !item.tracks.length) continue;
      const losslessTrack = item.tracks.find((t) => LOSSLESS_FORMATS.has(t.ext));
      if (losslessTrack) {
        return {
          directUrl: losslessTrack.directUrl,
          ext: losslessTrack.ext,
          title: losslessTrack.title || item.title,
          artist: losslessTrack.artist || item.artist || "",
        };
      }
    }
  } catch {
    /* ignore and fall through */
  }
  return null;
}

async function downloadAndProcessDirectAudio(directUrl, srcExt, targetAf, id, dlTitle, musicArtist) {
  const srcPath = path.join(TMPDIR, `tvdl-${id}-src.${srcExt}`);
  const audioRes = await fetch(directUrl, { headers: { "User-Agent": "Toolverse/1.0" } });
  if (!audioRes.ok) {
    throw new Error(`Direct audio fetch failed (${audioRes.status})`);
  }
  const audioBuf = Buffer.from(await audioRes.arrayBuffer());
  await fsp.writeFile(srcPath, audioBuf);

  if (srcExt === targetAf || (srcExt === "alac" && targetAf === "alac")) {
    return srcPath;
  }

  const outExt = targetAf === "alac" ? "m4a" : targetAf;
  const directOutPath = path.join(TMPDIR, `tvdl-${id}.${outExt}`);
  const ffArgs = ["-y", "-i", srcPath, "-map", "0:a"];
  if (targetAf === "mp3") {
    ffArgs.push("-c:a", "libmp3lame", "-b:a", "320k", "-id3v2_version", "3");
  } else if (targetAf === "alac") {
    ffArgs.push("-c:a", "alac");
  } else if (targetAf === "ogg") {
    ffArgs.push("-c:a", "libvorbis", "-b:a", "256k");
  } else if (targetAf === "opus") {
    ffArgs.push("-c:a", "libopus", "-b:a", "128k");
  }
  if (dlTitle) ffArgs.push("-metadata", `title=${dlTitle}`);
  if (musicArtist) ffArgs.push("-metadata", `artist=${musicArtist}`);
  ffArgs.push(directOutPath);

  try {
    await new Promise((res, rej) => {
      const ff = spawn("ffmpeg", ffArgs, { stdio: "ignore" });
      ff.on("error", rej);
      ff.on("close", (code) => (code === 0 ? res() : rej(new Error(`ffmpeg exited ${code}`))));
    });
    return directOutPath;
  } finally {
    await fsp.unlink(srcPath).catch(() => {});
  }
}

function isMusicStreamUrl(rawUrl) {
  try {
    const host = new URL(rawUrl).hostname;
    return (
      /(?:^|\.)(?:open\.spotify\.com|music\.apple\.com|jiosaavn\.com|saavn\.com|gaana\.com|tidal\.com|deezer\.com|deezer\.page\.link|shazam\.com)$/i.test(
        host,
      ) || /^music\.amazon\.[a-z.]+$/i.test(host)
    );
  } catch {
    return false;
  }
}

function parseIsoDurationSeconds(iso) {
  if (!iso || typeof iso !== "string") return null;
  const m = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!m) return null;
  const total = (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
  return total > 0 ? total : null;
}

function extractMetaTag(html, propName) {
  return (
    html.match(new RegExp(`<meta[^>]+property=["']${propName}["'][^>]+content=["']([^"']+)["']`, "i"))?.[1] ||
    html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${propName}["']`, "i"))?.[1] ||
    null
  );
}

function extractMusicRecordingFromLdJson(html) {
  const scripts = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  const collectNodes = (node, out = []) => {
    if (!node || typeof node !== "object") return out;
    if (Array.isArray(node)) {
      for (const item of node) collectNodes(item, out);
      return out;
    }
    out.push(node);
    if (Array.isArray(node["@graph"])) collectNodes(node["@graph"], out);
    return out;
  };

  for (const m of scripts) {
    try {
      const parsed = JSON.parse(m[1]);
      for (const node of collectNodes(parsed)) {
        const t = node["@type"];
        const isRecording = t === "MusicRecording" || (Array.isArray(t) && t.includes("MusicRecording"));
        if (!isRecording || typeof node.name !== "string" || !node.name.trim()) continue;
        const trackName = decodeHtmlEntities(node.name);
        const rawArtists = Array.isArray(node.byArtist) ? node.byArtist : node.byArtist ? [node.byArtist] : [];
        const artists = rawArtists
          .map((a) => (typeof a === "string" ? a : a?.name))
          .filter((n) => typeof n === "string" && n.trim())
          .map((n) => decodeHtmlEntities(n));
        const imgRaw = Array.isArray(node.image) ? node.image[0] : node.image;
        const thumbnail = typeof imgRaw === "string" ? imgRaw : imgRaw?.url || null;
        const duration = parseIsoDurationSeconds(node.duration);
        const searchArtists = artists.slice(0, 2);
        return {
          title: trackName,
          artist: artists.length ? artists.join(", ") : null,
          thumbnail,
          duration,
          query: searchArtists.length ? `${trackName} ${searchArtists.join(" ")}` : trackName,
        };
      }
    } catch {
      /* ignore malformed ld+json block */
    }
  }
  return null;
}

function cleanMusicPageTitle(rawTitle) {
  const cleaned = decodeHtmlEntities(rawTitle)
    .replace(/\s*(?:MP3\s+)?Song\s+Download\s*:.*$/i, "")
    .replace(/\s*:\s*Song\s+Lyrics,\s*Music\s+Videos.*$/i, "")
    .replace(/\s*@\s*Gaana.*$/i, "")
    .replace(/\s*[-|]\s*(?:Spotify|Apple Music|Amazon Music|TIDAL|Deezer|Shazam|JioSaavn|Gaana).*$/i, "")
    .replace(/\s*\bon\s+(?:Apple Music|Spotify|Amazon Music|TIDAL|Deezer|Shazam|JioSaavn|Gaana)\b.*$/i, "")
    .replace(/^Listen\s+(?:(?:&|and)\s+Enjoy|to)\s+/i, "")
    .trim();
  if (
    !cleaned ||
    /^(?:Spotify|Apple Music|Amazon Music|TIDAL|Deezer|Shazam|JioSaavn|Gaana)$/i.test(cleaned) ||
    /deezer will soon be available/i.test(cleaned)
  ) {
    return null;
  }
  return cleaned;
}

async function resolveMusicStreamMeta(rawUrl) {
  let meta = null;
  let targetUrl = rawUrl;

  if (/open\.spotify\.com/i.test(targetUrl)) {
    const spTrackMatch = targetUrl.match(/open\.spotify\.com\/track\/([A-Za-z0-9]+)/i);
    if (spTrackMatch) {
      try {
        const embedRes = await fetch(`https://open.spotify.com/embed/track/${spTrackMatch[1]}`, {
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
          },
        });
        if (embedRes.ok) {
          const html = await embedRes.text();
          const nextMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
          if (nextMatch) {
            const nextJson = JSON.parse(nextMatch[1]);
            const entity = nextJson?.props?.pageProps?.state?.data?.entity;
            const title = entity?.name || entity?.title;
            if (title) {
              const artist =
                Array.isArray(entity?.artists) && entity.artists.length > 0
                  ? entity.artists.map((a) => a?.name).filter(Boolean).join(", ")
                  : entity?.subtitle || null;
              const coverSources = entity?.coverArt?.sources || [];
              const thumbnail =
                coverSources[0]?.url || coverSources[coverSources.length - 1]?.url || null;
              const duration =
                typeof entity?.duration === "number" ? Math.round(entity.duration / 1000) : null;
              meta = {
                title: decodeHtmlEntities(String(title)),
                artist: artist ? decodeHtmlEntities(String(artist)) : null,
                thumbnail,
                duration,
                query: artist ? `${title} ${artist}` : title,
              };
            }
          }
        }
      } catch {
        /* fall back to oembed */
      }
    }

    if (!meta) {
      const oembedRes = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(targetUrl)}`);
      if (oembedRes.ok) {
        const oe = await oembedRes.json();
        if (oe?.title) {
          const title = decodeHtmlEntities(oe.title);
          const artist = oe.author_name ? decodeHtmlEntities(oe.author_name) : null;
          meta = {
            title,
            artist,
            thumbnail: oe.thumbnail_url || null,
            duration: null,
            query: artist ? `${title} ${artist}` : title,
          };
        }
      }
    }
  }

  // Deezer public API (works even in regions where deezer.com HTML is geo-blocked)
  if (!meta && /deezer\.(?:com|page\.link)/i.test(targetUrl)) {
    try {
      let resolvedDeezerUrl = targetUrl;
      let dzMatch = resolvedDeezerUrl.match(/deezer\.com\/(?:[a-z]{2}\/)?(track|album)\/(\d+)/i);
      if (!dzMatch) {
        let hopUrl = targetUrl;
        for (let i = 0; i < 4 && !dzMatch; i++) {
          const hopRes = await fetch(hopUrl, { method: "GET", redirect: "manual" });
          const loc = hopRes.headers.get("location");
          if (!loc) break;
          const nextUrl = new URL(loc, hopUrl).toString();
          const destParam = (() => {
            try {
              const u = new URL(nextUrl);
              return u.searchParams.get("dest") || u.searchParams.get("awf") || "";
            } catch {
              return "";
            }
          })();
          const candidate = destParam || nextUrl;
          dzMatch = candidate.match(/deezer\.com\/(?:[a-z]{2}\/)?(track|album)\/(\d+)/i);
          if (dzMatch) {
            resolvedDeezerUrl = candidate;
            break;
          }
          hopUrl = nextUrl;
        }
      }
      if (dzMatch) {
        const [, kind, id] = dzMatch;
        const dzRes = await fetch(`https://api.deezer.com/${kind.toLowerCase()}/${id}`);
        if (dzRes.ok) {
          const dz = await dzRes.json();
          if (dz?.title) {
            const artist = dz.artist?.name || null;
            meta = {
              title: dz.title,
              artist,
              thumbnail: dz.album?.cover_xl || dz.album?.cover_big || dz.album?.cover_medium || dz.cover_xl || dz.cover_big || null,
              duration: typeof dz.duration === "number" ? dz.duration : null,
              query: artist ? `${dz.title} ${artist}` : dz.title,
            };
          }
        }
      }
    } catch {
      /* fall through to HTML / slug */
    }
  }

  // Normalize listen.tidal.com/<kind>/<id> -> tidal.com/browse/<kind>/<id> for SSR metadata
  if (!meta && /listen\.tidal\.com/i.test(targetUrl)) {
    targetUrl = targetUrl.replace(/\/\/listen\.tidal\.com\//i, "//tidal.com/browse/");
  }

  if (!meta) {
    let host = "";
    try {
      host = new URL(targetUrl).hostname;
    } catch {
      /* ignore */
    }
    const isAmazonMusic = /^music\.amazon\.[a-z.]+$/i.test(host);
    const isShazam = /(?:^|\.)shazam\.com$/i.test(host);
    const userAgent = isAmazonMusic
      ? "Twitterbot/1.0"
      : isShazam
        ? "facebookexternalhit/1.1"
        : "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
    const pageRes = await fetch(targetUrl, {
      redirect: "follow",
      headers: {
        "User-Agent": userAgent,
      },
    });
    if (pageRes.ok) {
      const html = await pageRes.text();
      const ogImage = extractMetaTag(html, "og:image");
      const musicDurationRaw = extractMetaTag(html, "music:duration");
      const musicDuration =
        musicDurationRaw && /^\d+$/.test(musicDurationRaw.trim()) ? Number(musicDurationRaw.trim()) : null;
      const ogTitleRaw =
        extractMetaTag(html, "og:title") ||
        html.match(/<title>([^<]+)<\/title>/i)?.[1];
      const cleanedOgTitle = ogTitleRaw ? cleanMusicPageTitle(ogTitleRaw) : null;

      meta = extractMusicRecordingFromLdJson(html);
      if (meta) {
        if (!meta.thumbnail && ogImage) meta.thumbnail = decodeHtmlEntities(ogImage);
        if (!meta.duration && musicDuration) meta.duration = musicDuration;
        if (!meta.artist && cleanedOgTitle) {
          const parts = cleanedOgTitle.split(/\s+[–—-]\s+/);
          if (parts.length >= 2) {
            meta.artist = parts.slice(1).join(" - ").trim();
            meta.query = `${meta.title} ${meta.artist}`;
          }
        }
      }
      if (!meta && cleanedOgTitle) {
        let title = cleanedOgTitle;
        let artist = null;
        if (isAmazonMusic || isShazam) {
          const parts = cleanedOgTitle.split(/\s+[–—-]\s+/);
          if (parts.length >= 2) {
            title = parts[0].trim();
            artist = parts.slice(1).join(" - ").trim();
          }
        }
        meta = {
          title,
          artist,
          thumbnail: ogImage ? decodeHtmlEntities(ogImage) : null,
          duration: musicDuration,
          query: artist ? `${title} ${artist}` : title,
        };
      }
    }
  }

  if (!meta && /gaana\.com/i.test(targetUrl)) {
    try {
      const slugMatch = new URL(targetUrl).pathname.match(/\/(?:song|album|playlist)\/([^/?#]+)/i);
      if (slugMatch?.[1]) {
        const slugTitle = slugMatch[1].replace(/(?:-\d+)+$/, "").replace(/-/g, " ").trim();
        if (slugTitle) {
          meta = { title: slugTitle, artist: null, thumbnail: null, duration: null, query: slugTitle };
        }
      }
    } catch {
      /* ignore */
    }
  }

  if (!meta && /shazam\.com/i.test(targetUrl)) {
    try {
      const slugMatch = new URL(targetUrl).pathname.match(/\/(?:song|track)\/\d+\/([^/?#]+)/i);
      if (slugMatch?.[1]) {
        const slugTitle = decodeURIComponent(slugMatch[1]).replace(/-/g, " ").trim();
        if (slugTitle) {
          meta = { title: slugTitle, artist: null, thumbnail: null, duration: null, query: slugTitle };
        }
      }
    } catch {
      /* ignore */
    }
  }

  return meta;
}

async function fetchSocialOgDirect(rawUrl) {
  try {
    const res = await fetch(rawUrl, {
      redirect: "follow",
      headers: {
        "User-Agent": "facebookexternalhit/1.1",
      },
    });
    if (!res.ok) return null;
    const html = await res.text();
    const videoUrl =
      extractMetaTag(html, "og:video:secure_url") ||
      extractMetaTag(html, "og:video") ||
      extractMetaTag(html, "twitter:player:stream");
    const imageUrl =
      extractMetaTag(html, "og:image:secure_url") ||
      extractMetaTag(html, "og:image");
    const titleRaw =
      extractMetaTag(html, "og:title") ||
      html.match(/<title>([^<]+)<\/title>/i)?.[1];
    const title = titleRaw ? decodeHtmlEntities(titleRaw) : "Social Media";
    const resources = [];
    if (videoUrl) {
      resources.push({
        format_id: "direct_mp4",
        quality: "HD MP4",
        ext: "mp4",
        url: decodeHtmlEntities(videoUrl),
        hasAudio: true,
        audioOnly: false,
      });
    } else if (imageUrl) {
      resources.push({
        format_id: "direct_img",
        quality: "Original Image",
        ext: "jpg",
        url: decodeHtmlEntities(imageUrl),
        hasAudio: false,
        audioOnly: false,
      });
    }
    if (!resources.length) return null;
    return {
      title,
      thumbnail: imageUrl ? decodeHtmlEntities(imageUrl) : null,
      duration: null,
      uploader: null,
      isLive: false,
      resources,
      qualities: resources.map((r) => r.quality),
      hasAudio: Boolean(videoUrl),
      cookies: HAS_COOKIES,
    };
  } catch {
    return null;
  }
}

app.post("/api/info", rateLimit(30), async (req, res) => {
  const { url, cookies } = req.body || {};
  if (!isValidUrl(url)) {
    return res.status(400).json({ error: "A valid video URL is required." });
  }
  const key = normalizeUrl(url);

  let tempCookiePath = null;
  let cookieHeader = null;
  if (cookies && typeof cookies === "string" && cookies.trim()) {
    try {
      const isIg = /instagram\.com|instagr\.am/i.test(key);
      const rawText = formatAsNetscapeCookies(cookies.trim(), isIg);
      if (rawText) {
        cookieHeader = netscapeToCookieHeader(rawText);
        tempCookiePath = path.join(TMPDIR, `cookies-${crypto.randomBytes(6).toString("hex")}.txt`);
        await fsp.writeFile(tempCookiePath, rawText, { mode: 0o600 });
        console.log(`[cookies] wrote ${rawText.length} bytes to ${tempCookiePath}`);
      }
    } catch (cookieErr) {
      console.error("[cookies] failed to write temp cookies:", cookieErr);
    }
  }

  // Visitor-cookie requests are never served from/written to the shared cache
  if (!tempCookiePath) {
    const cached = parseCache.get(key);
    const cachedVids = cached?.data?.resources?.filter((r) => !r.audioOnly) || [];
    if (cached && cached.expires > Date.now() && cachedVids.length > 1) {
      return res.json({ ...cached.data, cached: true });
    }
  }

  const activeCookieHeader = cookieHeader || SERVER_COOKIE_HEADER;

  // Fast direct Innertube resolution for YouTube (bypasses datacenter IP HTML bot wall)
  const vid = getYouTubeVideoId(key);
  let directFallback = null;
  if (vid) {
    const directYt = await fetchYouTubeDirect(vid, activeCookieHeader);
    if (directYt) {
      const vidQualities = directYt.resources?.filter((r) => !r.audioOnly) || [];
      if (vidQualities.length > 1) {
        if (!tempCookiePath) {
          parseCache.set(key, { data: directYt, expires: Date.now() + CACHE_MS });
        }
        return res.json(directYt);
      }
      directFallback = directYt;
    }
  }

  // Fast Apify Story lookup for Instagram Stories
  const isIgStory =
    /instagram\.com\/(?:stories|story)\/|share\/story|\/s\//i.test(key) ||
    key.startsWith("@");
  if (isIgStory) {
    try {
      const storyData = await fetchInstagramStoriesViaApify(key);
      if (storyData) {
        if (!tempCookiePath) {
          parseCache.set(key, { data: storyData, expires: Date.now() + 15 * 60 * 1000 });
        }
        return res.json(storyData);
      }
    } catch (storyErr) {
      if (storyErr.isStoryEmpty) {
        return res.status(404).json({ error: storyErr.message });
      }
      if (storyErr.isStoryError) {
        return res.status(502).json({ error: storyErr.message });
      }
    }
  }

  // Fast Apify Story lookup for Facebook Stories
  const isFbStory = /(?:facebook\.com|fb\.com)\/stories\//i.test(key);
  if (isFbStory) {
    try {
      const fbStoryData = await fetchFacebookStoriesViaApify(key);
      if (fbStoryData) {
        if (!tempCookiePath) {
          parseCache.set(key, { data: fbStoryData, expires: Date.now() + 15 * 60 * 1000 });
        }
        return res.json(fbStoryData);
      }
    } catch (fbStoryErr) {
      if (fbStoryErr.isStoryEmpty) {
        return res.status(404).json({ error: fbStoryErr.message });
      }
    }
  }

  // Fast direct lookup for Pinterest Pins (videos, GIFs, images, idea pins)
  const isPinterest = /(?:^|\.)(?:pinterest\.[a-z.]+|pin\.it)$/i.test(
    (() => {
      try {
        return new URL(key).hostname;
      } catch {
        return "";
      }
    })()
  );
  if (isPinterest) {
    try {
      const pinData = await fetchPinterestDirect(key);
      if (pinData && pinData.resources && pinData.resources.length > 0) {
        if (!tempCookiePath) {
          parseCache.set(key, { data: pinData, expires: Date.now() + CACHE_MS });
        }
        return res.json(pinData);
      }
    } catch (pinErr) {
      console.error("[pinterest] direct lookup failed, falling back to yt-dlp:", pinErr.message);
    }
  }

  // Fast direct lookup for X (Twitter) posts (videos, GIFs, photos)
  const isTwitter = /(?:^|\.)(?:x\.com|twitter\.com)$/i.test(
    (() => {
      try {
        return new URL(key).hostname;
      } catch {
        return "";
      }
    })()
  );
  if (isTwitter) {
    try {
      const xData = await fetchTwitterDirect(key);
      if (xData && xData.resources && xData.resources.length > 0) {
        if (!tempCookiePath) {
          parseCache.set(key, { data: xData, expires: Date.now() + CACHE_MS });
        }
        return res.json(xData);
      }
    } catch (xErr) {
      console.error("[twitter] direct lookup failed, falling back to yt-dlp:", xErr.message);
    }
  }

  // Fast direct lookup for TikTok (no-watermark MP4 + photo slideshows)
  const isTikTok = /(?:^|\.)tiktok\.com$/i.test(
    (() => {
      try {
        return new URL(key).hostname;
      } catch {
        return "";
      }
    })()
  );
  if (isTikTok) {
    try {
      const ttData = await fetchTikTokDirect(key);
      if (ttData && ttData.resources && ttData.resources.length > 0) {
        if (!tempCookiePath) {
          parseCache.set(key, { data: ttData, expires: Date.now() + CACHE_MS });
        }
        return res.json(ttData);
      }
    } catch (ttErr) {
      console.error("[tiktok] direct lookup failed, falling back to yt-dlp:", ttErr.message);
    }
  }

  // Internet Archive (archive.org) direct lossless/audio items
  if (isArchiveOrgUrl(key)) {
    try {
      const archiveItem = await resolveArchiveOrgItem(key);
      if (!archiveItem || archiveItem.tracks.length === 0) {
        return res.status(422).json({
          error: "No audio files found in this Internet Archive item.",
        });
      }
      const first = archiveItem.tracks[0];
      const payload = {
        title: archiveItem.tracks.length === 1 ? first.title : archiveItem.title,
        artist: first.artist || archiveItem.artist || null,
        uploader: "Internet Archive",
        thumbnail: archiveItem.thumbnail,
        duration: first.duration || null,
        resources: [
          {
            id: "audio",
            quality: `${first.ext.toUpperCase()} (Original)`,
            ext: first.ext,
            audioOnly: true,
            directUrl: first.directUrl,
            filesize: first.size || null,
          },
        ],
      };
      parseCache.set(key, { data: payload, expires: Date.now() + CACHE_MS });
      return res.json(payload);
    } catch (archiveErr) {
      return res.status(502).json({
        error: "Failed to read Internet Archive item.",
        detail: archiveErr.message,
      });
    }
  }

  // Music streaming links: resolve platform metadata (for UI & filename) + ytsearch1 (for audio download)
  const isMusicStream = isMusicStreamUrl(key);
  let effectiveKey = key;
  let musicMeta = null;
  if (isMusicStream) {
    try {
      musicMeta = await resolveMusicStreamMeta(key);
      if (musicMeta?.query) {
        effectiveKey = `ytsearch1:${musicMeta.query}`;
      }
    } catch (musicErr) {
      console.error("[music-stream] metadata lookup failed:", musicErr.message);
    }
    if (!musicMeta?.query) {
      return res.status(422).json({
        error: "Could not read track details from this music link. Please check the URL or try another track link.",
      });
    }
  }

  // Fast direct lookup for LinkedIn posts (videos + images)
  const isLinkedIn = /(?:^|\.)(?:linkedin\.com|lnkd\.in)$/i.test(
    (() => {
      try {
        return new URL(key).hostname;
      } catch {
        return "";
      }
    })()
  );
  if (isLinkedIn) {
    try {
      const liData = await fetchLinkedInDirect(key);
      if (liData && liData.resources && liData.resources.length > 0) {
        if (!tempCookiePath) {
          parseCache.set(key, { data: liData, expires: Date.now() + CACHE_MS });
        }
        return res.json(liData);
      }
    } catch (liErr) {
      console.error("[linkedin] direct lookup failed, falling back to yt-dlp:", liErr.message);
    }
  }

  // Fast direct fallback for Instagram photos/carousels
  // (Reels and videos prioritize yt-dlp first so full MP4 video qualities + audio formats are returned!)
  if (key.includes("instagram.com/") || key.includes("instagr.am/")) {
    const isReelOrVideo = /(?:reel|reels|tv)\//i.test(key);
    if (!isReelOrVideo) {
      const ig = await fetchInstagramDirect(key, true);
      if (ig) {
        if (!tempCookiePath) parseCache.set(key, { data: ig, expires: Date.now() + CACHE_MS });
        return res.json(ig);
      }
    }
  }

  const isIg = /instagram\.com|instagr\.am/i.test(key);

  try {
    const ytDlpArgs = ["--dump-json"];
    if (isIg) {
      ytDlpArgs.push("--ignore-no-formats-error");
    } else if (!key.includes("/stories/")) {
      ytDlpArgs.push("--no-playlist");
    }
    ytDlpArgs.push(effectiveKey);

    const { stdout } = await runYtDlpWithFallback(
      ytDlpArgs,
      60000,
      tempCookiePath,
      effectiveKey,
    );

    let info = null;
    try {
      info = JSON.parse(stdout);
    } catch {
      const lines = stdout.trim().split("\n").filter(Boolean);
      const parsedLines = [];
      for (const l of lines) {
        try {
          parsedLines.push(JSON.parse(l));
        } catch {}
      }

      const storyIdMatch = key.match(/\/stories\/[^/]+\/(\d+)/);
      if (storyIdMatch) {
        const targetId = storyIdMatch[1];
        info = parsedLines.find((p) => p.id === targetId || String(p.id).includes(targetId));
      }

      if (!info && parsedLines.length > 1) {
        // Multi-item carousel!
        info = {
          title: parsedLines[0].title || "Instagram Post",
          thumbnail: parsedLines[0].thumbnail || parsedLines[0].url,
          uploader: parsedLines[0].uploader || null,
          entries: parsedLines,
        };
      } else if (!info && parsedLines.length === 1) {
        info = parsedLines[0];
      }
    }

    if (!info) {
      throw new Error("Could not parse media details from output.");
    }

    const resources = buildResources(info);

    const data = {
      title: musicMeta?.title || info.title || "video",
      thumbnail: musicMeta?.thumbnail || info.thumbnail || null,
      duration: musicMeta?.duration || info.duration || null,
      artist: musicMeta?.artist || info.artist || info.creator || null,
      uploader: info.uploader || info.channel || null,
      isLive: !!info.is_live,
      resources,
      qualities: resources.filter((r) => !r.audioOnly).map((r) => r.quality),
      hasAudio: resources.some((r) => r.audioOnly || r.hasAudio),
      cookies: HAS_COOKIES || !!tempCookiePath,
    };
    if (!tempCookiePath) {
      parseCache.set(key, {
        data,
        resolvedYtUrl: isMusicStream ? (info.webpage_url || null) : null,
        searchQuery: musicMeta?.query || null,
        expires: Date.now() + CACHE_MS,
      });
    }
    return res.json(data);
  } catch (e) {
    console.error("[yt-dlp info error]:", (e && e.message) || e);
    if (directFallback) {
      if (!tempCookiePath) parseCache.set(key, { data: directFallback, expires: Date.now() + CACHE_MS });
      return res.json(directFallback);
    }
    if (vid) {
      const directYt = await fetchYouTubeDirect(vid, cookieHeader || SERVER_COOKIE_HEADER);
      if (directYt) {
        if (!tempCookiePath) parseCache.set(key, { data: directYt, expires: Date.now() + CACHE_MS });
        return res.json(directYt);
      }
    }
    if (key.includes("instagram.com/") || key.includes("instagr.am/")) {
      const ig = await fetchInstagramDirect(key, true);
      if (ig) {
        if (!tempCookiePath) parseCache.set(key, { data: ig, expires: Date.now() + CACHE_MS });
        return res.json(ig);
      }
    }
    if (/(?:threads\.(?:net|com)|snapchat\.com|sharechat\.com|mojapp\.in)/i.test(key)) {
      const socialDirect = await fetchSocialOgDirect(key);
      if (socialDirect) {
        if (!tempCookiePath) parseCache.set(key, { data: socialDirect, expires: Date.now() + CACHE_MS });
        return res.json(socialDirect);
      }
    }

    const hasIgSession = Boolean(
      tempCookiePath ||
      process.env.IG_SESSIONID ||
      process.env.IG_COOKIES ||
      (HAS_COOKIES && (() => {
        try {
          return fs.readFileSync(COOKIES_PATH, "utf8").includes("instagram.com");
        } catch {
          return false;
        }
      })())
    );

    const isInstagram = /instagram\.com|instagr\.am/i.test(key);
    const errText = String((e && e.message) || e);
    const isLoginRequired = /log in to access this content|login_required|sign in|only available to logged in users|login required|checkpoint_required|redirected to the login page|exceeded the rate-limit for accessing posts anonymously/i.test(errText);

    if (isInstagram && isLoginRequired) {
      const isStory = /stories\//i.test(key);
      return res.status(403).json({
        error: isStory
          ? "Instagram Stories require an active login session."
          : "Instagram login or session required.",
        detail: isStory
          ? "Meta restricts Instagram Stories to authenticated accounts. Provide your Instagram sessionid or cookies to unlock story downloads."
          : "Instagram requires authentication or an active session for this media. Add your Instagram sessionid or cookies below.",
        rawError: errText.slice(0, 300),
        needsCookies: true,
        isStory,
      });
    }

    const isMediaUnavailable = /media not found|unavailable|400: bad request/i.test(errText);
    if (isInstagram && isMediaUnavailable) {
      return res.status(404).json({
        error: "Instagram post not found or private.",
        detail: "This post may be from a private account, deleted, or restricted. Please check that the post link is public and accessible.",
        rawError: errText.slice(0, 200),
      });
    }

    if (!isInstagram && isLoginRequired) {
      return res.status(403).json({
        error: "YouTube sign in required.",
        detail: "YouTube requires authentication or bot verification for this video on cloud servers. Click 'Blocked? Use your own YouTube cookies' below to unlock.",
        rawError: errText.slice(0, 300),
        needsCookies: true,
      });
    }

    res.status(502).json({
      error: isInstagram ? "Could not fetch Instagram media info." : "Could not fetch video info.",
      detail: errText.slice(0, 200),
      hint: hasIgSession
        ? undefined
        : isInstagram
        ? "Instagram blocks datacenter servers from accessing private posts and stories without login. Set IG_SESSIONID in Render."
        : "Try adding your cookies in 'Blocked? Use your own YouTube cookies' below.",
      needsCookies: isInstagram && isLoginRequired,
    });
  } finally {
    if (tempCookiePath) {
      fsp.unlink(tempCookiePath).catch(() => {});
    }
  }
});

// Download a specific resource (or auto-pick by quality / audio flag).
const MAX_CONCURRENT_DOWNLOADS = Math.max(1, Number(process.env.MAX_CONCURRENT_DOWNLOADS || 1));
let activeDownloads = 0;
const downloadWaitQueue = [];

function acquireDownloadSlot(req) {
  if (activeDownloads < MAX_CONCURRENT_DOWNLOADS) {
    activeDownloads++;
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const entry = {
      resolve: () => {
        cleanup();
        activeDownloads++;
        resolve();
      },
      onAbort: () => {
        const idx = downloadWaitQueue.indexOf(entry);
        if (idx !== -1) downloadWaitQueue.splice(idx, 1);
        cleanup();
        reject(new Error("Client disconnected while waiting in download queue"));
      },
    };
    const cleanup = () => {
      if (req) req.off("close", entry.onAbort);
    };
    if (req) req.on("close", entry.onAbort);
    downloadWaitQueue.push(entry);
  });
}

function releaseDownloadSlot() {
  activeDownloads = Math.max(0, activeDownloads - 1);
  if (downloadWaitQueue.length > 0 && activeDownloads < MAX_CONCURRENT_DOWNLOADS) {
    const next = downloadWaitQueue.shift();
    next.resolve();
  }
}

const preparedFiles = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of preparedFiles) {
    if (v.expires < now) {
      preparedFiles.delete(k);
      fsp.unlink(v.filePath).catch(() => {});
    }
  }
}, 60000).unref();

app.get("/api/download", rateLimit(20), async (req, res) => {
  const { url, format_id, quality, audio, audio_format, cookies, start, end, prepare, prepared } = req.query;
  if (prepared && typeof prepared === "string") {
    const entry = preparedFiles.get(prepared);
    if (entry && entry.expires > Date.now() && fs.existsSync(entry.filePath)) {
      preparedFiles.delete(prepared);
      const cleanup = () => fsp.unlink(entry.filePath).catch(() => {});
      res.on("finish", cleanup);
      res.on("close", cleanup);
      return res.download(entry.filePath, entry.filename);
    }
    return res.status(410).json({ error: "Prepared file expired. Please try again." });
  }
  if (!isValidUrl(url)) {
    return res.status(400).json({ error: "A valid video URL is required." });
  }
  const audioOnly = audio === "1";
  const key = normalizeUrl(url);

  let tempCookiePath = null;
  let cookieHeader = null;
  if (cookies && typeof cookies === "string" && cookies.trim()) {
    try {
      const isIg = /instagram\.com|instagr\.am/i.test(key);
      const rawText = formatAsNetscapeCookies(cookies.trim(), isIg);
      if (rawText) {
        cookieHeader = netscapeToCookieHeader(rawText);
        tempCookiePath = path.join(TMPDIR, `cookies-${crypto.randomBytes(6).toString("hex")}.txt`);
        await fsp.writeFile(tempCookiePath, rawText, { mode: 0o600 });
      }
    } catch {}
  }

  // Direct stream fallback for Instagram & Stories
  const isDirectStory = format_id && String(format_id).startsWith("story_");
  const isDirectIg =
    format_id &&
    (String(format_id).startsWith("ig_") ||
      String(format_id).startsWith("slide_") ||
      isDirectStory);
  const queryDirectUrl = (req.query.direct_url || req.query.directUrl || "").trim();

  if (isDirectIg || queryDirectUrl) {
    const isImg =
      String(format_id).includes("_img_") ||
      String(format_id).startsWith("slide_img_") ||
      String(format_id).endsWith("_img") ||
      (queryDirectUrl && !queryDirectUrl.includes(".mp4") && !String(format_id).includes("_vid"));
    const cachedItem = parseCache.get(key)?.data?.resources?.find((r) => r.id === format_id);
    let directUrl = queryDirectUrl || cachedItem?.directUrl || parseCache.get(key)?.data?.directUrl;
    let title = parseCache.get(key)?.data?.title || (isImg ? "instagram_photo" : "instagram_reel");

    if (!directUrl && isDirectStory) {
      try {
        const isFbStoryUrl = /(?:facebook\.com|fb\.com)\/stories\//i.test(key);
        const storyData = isFbStoryUrl
          ? await fetchFacebookStoriesViaApify(key)
          : await fetchInstagramStoriesViaApify(key);
        const resItem = storyData?.resources?.find((r) => r.id === format_id);
        if (resItem?.directUrl) {
          directUrl = resItem.directUrl;
          title = storyData.title || title;
        }
      } catch {}
    }

    if (!directUrl) {
      const ig = await fetchInstagramDirect(key, true);
      const resItem = ig?.resources?.find((r) => r.id === format_id);
      if (resItem?.directUrl || ig?.directUrl) {
        directUrl = resItem?.directUrl || ig.directUrl;
        title = ig.title || title;
      }
    }

    // If still no directUrl and it's an image or slide, dump json from yt-dlp to extract the image
    if (!directUrl && isImg) {
      try {
        const out = await runYtDlpWithFallback(
          ["--dump-json", "--no-warnings", "--ignore-no-formats-error", key],
          30000,
          tempCookiePath,
          key
        );
        const lines = (out.stdout || "").trim().split("\n").filter(Boolean);
        const parsed = [];
        for (const l of lines) {
          try {
            parsed.push(JSON.parse(l));
          } catch {}
        }
        const slideIdxMatch = String(format_id).match(/_(\d+)$/);
        const slideIdx = slideIdxMatch ? parseInt(slideIdxMatch[1], 10) - 1 : 0;
        const entry = parsed[slideIdx] || parsed[0];
        if (entry) {
          directUrl =
            entry.url ||
            entry.thumbnail ||
            (entry.thumbnails && entry.thumbnails.length
              ? entry.thumbnails[entry.thumbnails.length - 1].url
              : null);
          title = entry.title || title;
        }
      } catch (dumpErr) {
        console.warn("[download image dump error]:", dumpErr?.message || dumpErr);
      }
    }

    if (directUrl) {
      try {
        const isFbMedia = /(?:facebook\.com|fb\.com|fbcdn\.net)/i.test(key + " " + directUrl);
        const streamRes = await fetch(directUrl, {
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            Accept: "*/*",
            Referer: isFbMedia ? "https://www.facebook.com/" : "https://www.instagram.com/",
          },
        });
        if (streamRes.ok && streamRes.body) {
          const ext = isImg ? "jpg" : "mp4";
          const contentType = isImg ? "image/jpeg" : "video/mp4";
          const filename = `${sanitizeFilename(title)}.${ext}`;
          res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
          res.setHeader("Content-Type", contentType);
          const contentLen = streamRes.headers.get("content-length");
          if (contentLen) res.setHeader("Content-Length", contentLen);
          const { Readable } = require("stream");
          Readable.fromWeb(streamRes.body).pipe(res);
          if (tempCookiePath) fsp.unlink(tempCookiePath).catch(() => {});
          return;
        }
        console.warn(`[direct stream] non-ok status ${streamRes.status} for ${directUrl.slice(0, 80)}`);
      } catch (streamErr) {
        console.error("Direct stream failed:", streamErr);
      }
    }

    if (isImg || isDirectStory) {
      // Do NOT spawn yt-dlp with synthetic format IDs like story_1_vid or slide_img_1
      if (tempCookiePath) fsp.unlink(tempCookiePath).catch(() => {});
      return res.status(502).json({
        error: isImg
          ? "Could not retrieve photo download stream."
          : "Could not retrieve story download stream.",
        detail: "Instagram media URL expired or blocked. Please reload and try again.",
      });
    }
  }

  const clean = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  // Pure-JS DES-ECB decryptor (OpenSSL 3 in Node 18+ disables legacy des-ecb)
  function decryptSaavnMediaUrl(encrypted) {
    if (!encrypted || typeof encrypted !== "string") return null;
    try {
      const IP = [58,50,42,34,26,18,10,2,60,52,44,36,28,20,12,4,62,54,46,38,30,22,14,6,64,56,48,40,32,24,16,8,57,49,41,33,25,17,9,1,59,51,43,35,27,19,11,3,61,53,45,37,29,21,13,5,63,55,47,39,31,23,15,7];
      const FP = [40,8,48,16,56,24,64,32,39,7,47,15,55,23,63,31,38,6,46,14,54,22,62,30,37,5,45,13,53,21,61,29,36,4,44,12,52,20,60,28,35,3,43,11,51,19,59,27,34,2,42,10,50,18,58,26,33,1,41,9,49,17,57,25];
      const E = [32,1,2,3,4,5,4,5,6,7,8,9,8,9,10,11,12,13,12,13,14,15,16,17,16,17,18,19,20,21,20,21,22,23,24,25,24,25,26,27,28,29,28,29,30,31,32,1];
      const P = [16,7,20,21,29,12,28,17,1,15,23,26,5,18,31,10,2,8,24,14,32,27,3,9,19,13,30,6,22,11,4,25];
      const PC1 = [57,49,41,33,25,17,9,1,58,50,42,34,26,18,10,2,59,51,43,35,27,19,11,3,60,52,44,36,63,55,47,39,31,23,15,7,62,54,46,38,30,22,14,6,61,53,45,37,29,21,13,5,28,20,12,4];
      const PC2 = [14,17,11,24,1,5,3,28,15,6,21,10,23,19,12,4,26,8,16,7,27,20,13,2,41,52,31,37,47,55,30,40,51,45,33,48,44,49,39,56,34,53,46,42,50,36,29,32];
      const SHIFTS = [1,1,2,2,2,2,2,2,1,2,2,2,2,2,2,1];
      const S = [
        [14,4,13,1,2,15,11,8,3,10,6,12,5,9,0,7,0,15,7,4,14,2,13,1,10,6,12,11,9,5,3,8,4,1,14,8,13,6,2,11,15,12,9,7,3,10,5,0,15,12,8,2,4,9,1,7,5,11,3,14,10,0,6,13],
        [15,1,8,14,6,11,3,4,9,7,2,13,12,0,5,10,3,13,4,7,15,2,8,14,12,0,1,10,6,9,11,5,0,14,7,11,10,4,13,1,5,8,12,6,9,3,2,15,13,8,10,1,3,15,4,2,11,6,7,12,0,5,14,9],
        [10,0,9,14,6,3,15,5,1,13,12,7,11,4,2,8,13,7,0,9,3,4,6,10,2,8,5,14,12,11,15,1,13,6,4,9,8,15,3,0,11,1,2,12,5,10,14,7,1,10,13,0,6,9,8,7,4,15,14,3,11,5,2,12],
        [7,13,14,3,0,6,9,10,1,2,8,5,11,12,4,15,13,8,11,5,6,15,0,3,4,7,2,12,1,10,14,9,10,6,9,0,12,11,7,13,15,1,3,14,5,2,8,4,3,15,0,6,10,1,13,8,9,4,5,11,12,7,2,14],
        [2,12,4,1,7,10,11,6,8,5,3,15,13,0,14,9,14,11,2,12,4,7,13,1,5,0,15,10,3,9,8,6,4,2,1,11,10,13,7,8,15,9,12,5,6,3,0,14,11,8,12,7,1,14,2,13,6,15,0,9,10,4,5,3],
        [12,1,10,15,9,2,6,8,0,13,3,4,14,7,5,11,10,15,4,2,7,12,9,5,6,1,13,14,0,11,3,8,9,14,15,5,2,8,12,3,7,0,4,10,1,13,11,6,4,3,2,12,9,5,15,10,11,14,1,7,6,0,8,13],
        [4,11,2,14,15,0,8,13,3,12,9,7,5,10,6,1,13,0,11,7,4,9,1,10,14,3,5,12,2,15,8,6,1,4,11,13,12,3,7,14,10,15,6,8,0,5,9,2,6,11,13,8,1,4,10,7,9,5,0,15,14,2,3,12],
        [13,2,8,4,6,15,11,1,10,9,3,14,5,0,12,7,1,15,13,8,10,3,7,4,12,5,6,11,0,14,9,2,7,11,4,1,9,12,14,2,0,6,10,13,15,3,5,8,2,1,14,7,4,10,8,13,15,12,9,0,3,5,6,11],
      ];
      const permute = (bits, table) => table.map((p) => bits[p - 1]);
      const bytesToBits = (buf) => {
        const bits = [];
        for (const b of buf) for (let i = 7; i >= 0; i--) bits.push((b >> i) & 1);
        return bits;
      };
      const bitsToBytes = (bits) => {
        const out = [];
        for (let i = 0; i < bits.length; i += 8) {
          let b = 0;
          for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
          out.push(b);
        }
        return out;
      };

      const keyBits = bytesToBits(Buffer.from("38346591", "utf8"));
      const k56 = permute(keyBits, PC1);
      let c = k56.slice(0, 28);
      let d = k56.slice(28, 56);
      const subkeys = [];
      for (let r = 0; r < 16; r++) {
        const sh = SHIFTS[r];
        c = c.slice(sh).concat(c.slice(0, sh));
        d = d.slice(sh).concat(d.slice(0, sh));
        subkeys.push(permute(c.concat(d), PC2));
      }

      const cipherBuf = Buffer.from(encrypted.trim(), "base64");
      if (cipherBuf.length === 0 || cipherBuf.length % 8 !== 0) return null;
      const plainBytes = [];
      for (let off = 0; off < cipherBuf.length; off += 8) {
        const block = permute(bytesToBits(cipherBuf.subarray(off, off + 8)), IP);
        let L = block.slice(0, 32);
        let R = block.slice(32, 64);
        for (let r = 15; r >= 0; r--) {
          const er = permute(R, E);
          const x = er.map((bit, i) => bit ^ subkeys[r][i]);
          const sOut = [];
          for (let box = 0; box < 8; box++) {
            const g = x.slice(box * 6, box * 6 + 6);
            const row = (g[0] << 1) | g[5];
            const col = (g[1] << 3) | (g[2] << 2) | (g[3] << 1) | g[4];
            const val = S[box][row * 16 + col];
            for (let b = 3; b >= 0; b--) sOut.push((val >> b) & 1);
          }
          const f = permute(sOut, P);
          const nextR = L.map((bit, i) => bit ^ f[i]);
          L = R;
          R = nextR;
        }
        plainBytes.push(...bitsToBytes(permute(R.concat(L), FP)));
      }
      const pad = plainBytes[plainBytes.length - 1];
      if (pad < 1 || pad > 8) return null;
      const decrypted = Buffer.from(plainBytes.slice(0, plainBytes.length - pad)).toString("utf8");
      if (!decrypted.startsWith("http")) return null;
      return decrypted.replace(/_(96|160)\.mp4$/i, "_320.mp4");
    } catch {
      return null;
    }
  }

  async function resolveJioSaavn320Audio(query, expectedTitle, expectedArtist) {
    const q = String(query || expectedTitle || "").trim();
    if (!q) return null;
    try {
      const apiUrl = `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0&cc=in&includeMetaTags=1&n=5&q=${encodeURIComponent(q)}`;
      const res = await fetch(apiUrl, {
        signal: AbortSignal.timeout(4000),
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        },
      });
      if (!res.ok) return null;
      const data = await res.json();
      const results = Array.isArray(data?.results) ? data.results : [];
      const targetTitle = clean(expectedTitle);
      const targetArtist = clean(expectedArtist);
      const targetTitleWords = targetTitle ? targetTitle.split(" ").filter(Boolean) : [];

      for (const item of results) {
        const songTitle = decodeHtmlEntities(item?.title || item?.song || "");
        const normTitle = clean(songTitle);
        if (!normTitle) continue;

        if (targetTitleWords.length > 0) {
          const hits = targetTitleWords.filter((w) => normTitle.includes(w)).length;
          if (hits / targetTitleWords.length < 0.7) continue;
        }

        const primaryArtists = decodeHtmlEntities(
          item?.more_info?.artistMap?.primary_artists?.map((a) => a.name).join(" ") ||
            item?.primary_artists ||
            item?.singers ||
            "",
        );
        const normArtists = clean(primaryArtists);
        if (targetArtist && normArtists) {
          const artistWords = targetArtist.split(" ").filter((w) => w.length > 2);
          const artistHit = artistWords.some((w) => normArtists.includes(w));
          if (!artistHit && normTitle !== targetTitle) continue;
        }

        const enc = item?.more_info?.encrypted_media_url || item?.encrypted_media_url;
        const url320 = decryptSaavnMediaUrl(enc);
        if (!url320) continue;

        const thumb = typeof item?.image === "string"
          ? item.image.replace("150x150", "500x500")
          : null;
        return {
          url: url320,
          title: songTitle || expectedTitle,
          artist: primaryArtists || expectedArtist,
          thumbnail: thumb,
        };
      }
    } catch {
      /* fall through to yt-dlp */
    }
    return null;
  }

  const id = crypto.randomBytes(8).toString("hex");
  const outTmpl = path.join(TMPDIR, `tvdl-${id}.%(ext)s`);
  const isMusicSearchPlatform = isMusicStreamUrl(key);

  let af = "mp3";
  let args;
  if (audioOnly) {
    af = ["mp3", "flac", "ogg", "opus", "wav", "m4a", "alac"].includes(String(audio_format))
      ? String(audio_format)
      : "mp3";
    args = ["-f", "ba/ba*/b/best", "-x", "--audio-format", af, "--audio-quality", "0"];
    if (!isMusicSearchPlatform) {
      args.push("--embed-metadata");
      if (af === "mp3") {
        args.push("--embed-thumbnail", "--convert-thumbnails", "jpg");
      }
    }
  } else if (format_id && /^[A-Za-z0-9_-]+$/.test(String(format_id))) {
    // Exact resource from /api/info; merge with compatible audio without re-encoding.
    const cleanId = String(format_id).replace(/^ye_/, "");
    const isMuxed = cleanId === "18" || cleanId === "22";
    args = isMuxed
      ? ["-f", cleanId]
      : [
          "-f",
          `${cleanId}+ba[ext=m4a]/${cleanId}+bestaudio/best`,
          "--merge-output-format",
          "mp4",
        ];
  } else {
    const q = Math.max(144, Math.min(2160, parseInt(quality, 10) || 720));
    args = [
      "-f",
      `bv*[height<=${q}][ext=mp4]+ba[ext=m4a]/b[height<=${q}][ext=mp4]/bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*[height<=${q}]+ba/b[height<=${q}]/b/best`,
      "--merge-output-format",
      "mp4",
    ];
  }

  const timeRe = /^(?:\d{1,2}:)?\d{1,2}(?::\d{1,2})?(?:\.\d+)?$/;
  const cleanStart = typeof start === "string" && timeRe.test(start.trim()) ? start.trim() : "";
  const cleanEnd = typeof end === "string" && timeRe.test(end.trim()) ? end.trim() : "";
  if (cleanStart || cleanEnd) {
    args.push("--download-sections", `*${cleanStart || "0"}-${cleanEnd || "inf"}`, "--force-keyframes-at-cuts");
  }

  const cleanupFiles = async () => {
    if (tempCookiePath) fsp.unlink(tempCookiePath).catch(() => {});
    try {
      const files = await fsp.readdir(TMPDIR);
      await Promise.all(
        files
          .filter((f) => f.startsWith(`tvdl-${id}.`))
          .map((f) => fsp.unlink(path.join(TMPDIR, f)).catch(() => {})),
      );
    } catch {
      /* ignore */
    }
  };

  try {
    const cachedEntry = parseCache.get(key);
    let dlTitle =
      (req.query.title && String(req.query.title).trim()) ||
      cachedEntry?.data?.title ||
      "";
    let musicArtist = cachedEntry?.data?.artist || cachedEntry?.data?.uploader || "";
    let musicThumbnail = cachedEntry?.data?.thumbnail || "";
    let dlTarget = key;

    if (audioOnly && isMusicSearchPlatform) {
      if (cachedEntry?.resolvedYtUrl) {
        dlTarget = cachedEntry.resolvedYtUrl;
      } else if (cachedEntry?.searchQuery) {
        dlTarget = `ytsearch1:${cachedEntry.searchQuery}`;
      } else {
        try {
          const meta = await resolveMusicStreamMeta(key);
          if (meta?.query) {
            dlTarget = `ytsearch1:${meta.query}`;
            if (!dlTitle && meta.title) dlTitle = meta.title;
            if (!musicArtist && meta.artist) musicArtist = meta.artist;
            if (!musicThumbnail && meta.thumbnail) musicThumbnail = meta.thumbnail;
          } else if (dlTitle) {
            dlTarget = `ytsearch1:${dlTitle}`;
          }
        } catch {
          if (dlTitle) dlTarget = `ytsearch1:${dlTitle}`;
        }
      }
    }
    let filePath = "";
    let usedDirect320 = false;

    if (audioOnly && isArchiveOrgUrl(key)) {
      const archiveItem = await resolveArchiveOrgItem(key);
      if (!archiveItem || archiveItem.tracks.length === 0) {
        throw new Error("No audio files found in this Internet Archive item.");
      }
      const track = archiveItem.tracks[0];
      if (!dlTitle) dlTitle = track.title || archiveItem.title;
      if (!musicArtist) musicArtist = track.artist || archiveItem.artist || "";
      filePath = await downloadAndProcessDirectAudio(
        track.directUrl,
        track.ext,
        af,
        id,
        dlTitle,
        musicArtist,
      );
      usedDirect320 = true;
    }

    // For lossless formats (flac/wav/alac) on music links: Bandcamp -> Archive.org -> JioSaavn -> yt-dlp
    if (audioOnly && !usedDirect320 && isMusicSearchPlatform && LOSSLESS_FORMATS.has(af)) {
      const searchQ = cachedEntry?.searchQuery || (musicArtist ? `${dlTitle} ${musicArtist}` : dlTitle);
      try {
        const bc = await resolveBandcampFreeLossless(searchQ);
        if (bc?.directUrl) {
          filePath = await downloadAndProcessDirectAudio(bc.directUrl, bc.ext, af, id, dlTitle, musicArtist);
          usedDirect320 = true;
        }
      } catch {
        usedDirect320 = false;
      }

      if (!usedDirect320) {
        try {
          const arc = await searchArchiveOrgLossless(searchQ);
          if (arc?.directUrl) {
            filePath = await downloadAndProcessDirectAudio(
              arc.directUrl,
              arc.ext,
              af,
              id,
              dlTitle || arc.title,
              musicArtist || arc.artist,
            );
            usedDirect320 = true;
          }
        } catch {
          usedDirect320 = false;
        }
      }
    }

    if (audioOnly && !usedDirect320 && isMusicSearchPlatform) {
      const searchQ = cachedEntry?.searchQuery || (musicArtist ? `${dlTitle} ${musicArtist}` : dlTitle);
      const saavn = await resolveJioSaavn320Audio(searchQ, dlTitle, musicArtist);
      if (saavn?.url) {
        const srcPath = path.join(TMPDIR, `tvdl-${id}-src.mp4`);
        const outExt = af === "alac" ? "m4a" : af;
        const directOutPath = path.join(TMPDIR, `tvdl-${id}.${outExt}`);
        const coverPath = path.join(TMPDIR, `tvdl-${id}-cover.jpg`);
        let hasCover = false;
        try {
          const audioRes = await fetch(saavn.url, { signal: AbortSignal.timeout(30000) });
          if (audioRes.ok) {
            const audioBuf = Buffer.from(await audioRes.arrayBuffer());
            if (audioBuf.length > 16384) {
              await fsp.writeFile(srcPath, audioBuf);
              const coverUrl = musicThumbnail || saavn.thumbnail;
              if (coverUrl && (af === "mp3" || af === "m4a" || af === "alac")) {
                try {
                  const imgRes = await fetch(coverUrl, { signal: AbortSignal.timeout(5000) });
                  if (imgRes.ok) {
                    const imgBuf = Buffer.from(await imgRes.arrayBuffer());
                    if (imgBuf.length > 0) {
                      await fsp.writeFile(coverPath, imgBuf);
                      hasCover = true;
                    }
                  }
                } catch {
                  hasCover = false;
                }
              }

              const ffArgs = ["-y", "-i", srcPath];
              if (hasCover) {
                ffArgs.push("-i", coverPath, "-map", "0:a", "-map", "1:0", "-c:v", "mjpeg", "-disposition:v:0", "attached_pic");
              } else {
                ffArgs.push("-map", "0:a");
              }
              if (af === "m4a") {
                ffArgs.push("-c:a", "copy");
              } else if (af === "alac") {
                ffArgs.push("-c:a", "alac");
              } else if (af === "mp3") {
                ffArgs.push("-c:a", "libmp3lame", "-b:a", "320k", "-id3v2_version", "3");
              } else if (af === "ogg") {
                ffArgs.push("-c:a", "libvorbis", "-b:a", "256k");
              } else if (af === "opus") {
                ffArgs.push("-c:a", "libopus", "-b:a", "128k");
              }
              ffArgs.push("-map_metadata", "-1");
              const finalTitle = dlTitle || saavn.title;
              const finalArtist = musicArtist || saavn.artist;
              if (finalTitle) ffArgs.push("-metadata", `title=${finalTitle}`);
              if (finalArtist) ffArgs.push("-metadata", `artist=${finalArtist}`);
              ffArgs.push(directOutPath);

              await new Promise((res, rej) => {
                const ff = spawn("ffmpeg", ffArgs, { stdio: "ignore" });
                ff.on("error", rej);
                ff.on("close", (code) => (code === 0 ? res() : rej(new Error(`ffmpeg exited ${code}`))));
              });
              filePath = directOutPath;
              usedDirect320 = true;
            }
          }
        } catch {
          usedDirect320 = false;
        } finally {
          await fsp.unlink(srcPath).catch(() => {});
          if (hasCover) await fsp.unlink(coverPath).catch(() => {});
        }
      }
    }

    if (!usedDirect320) {
      const dlExtra = key.includes("/stories/") ? [] : ["--no-playlist"];
      await acquireDownloadSlot(req);
      try {
        await runYtDlpWithFallback(
          [
            ...args,
            ...dlExtra,
            "--no-warnings",
            "--retries",
            "3",
            "--concurrent-fragments",
            "4",
            "--buffer-size",
            "1M",
            "--no-part",
            "-o",
            outTmpl,
            dlTarget,
          ],
          MAX_MS,
          tempCookiePath,
          dlTarget,
        );
      } finally {
        releaseDownloadSlot();
      }

      const files = (await fsp.readdir(TMPDIR)).filter((f) =>
        f.startsWith(`tvdl-${id}.`),
      );
      if (!files.length) throw new Error("download produced no file");
      filePath = path.join(TMPDIR, files[0]);

      // Strip any source/YouTube tags and embed clean platform title, artist, and square cover art
      if (audioOnly && isMusicSearchPlatform) {
        const cleanExt = af === "alac" ? "m4a" : af;
        const cleanOutPath = path.join(TMPDIR, `tvdl-${id}-clean.${cleanExt}`);
        const coverPath = path.join(TMPDIR, `tvdl-${id}-cover.jpg`);
        let hasCover = false;
        if (musicThumbnail && (af === "mp3" || af === "m4a" || af === "alac")) {
          try {
            const imgRes = await fetch(musicThumbnail);
            if (imgRes.ok) {
              const imgBuf = Buffer.from(await imgRes.arrayBuffer());
              if (imgBuf.length > 0) {
                await fsp.writeFile(coverPath, imgBuf);
                hasCover = true;
              }
            }
          } catch {
            hasCover = false;
          }
        }
        try {
          const ffArgs = ["-y", "-i", filePath];
          if (hasCover) {
            ffArgs.push("-i", coverPath, "-map", "0:a", "-map", "1:0", "-c:a", "copy", "-c:v", "mjpeg", "-disposition:v:0", "attached_pic");
          } else {
            ffArgs.push("-map", "0:a", "-c:a", "copy");
          }
          ffArgs.push("-map_metadata", "-1");
          if (af === "mp3") {
            ffArgs.push("-id3v2_version", "3");
          }
          if (dlTitle) ffArgs.push("-metadata", `title=${dlTitle}`);
          if (musicArtist) ffArgs.push("-metadata", `artist=${musicArtist}`);
          ffArgs.push(cleanOutPath);

          await new Promise((res, rej) => {
            const ff = spawn("ffmpeg", ffArgs, { stdio: "ignore" });
            ff.on("error", rej);
            ff.on("close", (code) => (code === 0 ? res() : rej(new Error(`ffmpeg exited ${code}`))));
          });
          await fsp.rename(cleanOutPath, filePath);
        } catch {
          await fsp.unlink(cleanOutPath).catch(() => {});
        } finally {
          if (hasCover) await fsp.unlink(coverPath).catch(() => {});
        }
      }
    }

    let title = (req.query.title && String(req.query.title).trim()) ||
      parseCache.get(key)?.data?.title ||
      "download";
    if (title === "download") {
      try {
        const r = await runYtDlpWithFallback(
          ["--print", "%(title)s", "--no-playlist", "--no-warnings", key],
          15000,
          tempCookiePath,
          key,
        );
        const t = r.stdout.trim().split("\n")[0];
        if (t) title = t;
      } catch {
        /* non-fatal */
      }
    }

    const actualExt = path.extname(filePath).slice(1);
    const ext = audioOnly ? (af === "alac" ? "m4a" : af) : (actualExt || "mp4");
    const filename = `${sanitizeFilename(title)}.${ext}`;
    if (prepare === "1") {
      if (tempCookiePath) fsp.unlink(tempCookiePath).catch(() => {});
      preparedFiles.set(id, { filePath, filename, expires: Date.now() + 3 * 60 * 1000 });
      return res.json({ ok: true, prepared: id });
    }
    const cleanup = () => {
      if (tempCookiePath) fsp.unlink(tempCookiePath).catch(() => {});
      fsp.unlink(filePath).catch(() => {});
    };
    res.on("finish", cleanup);
    res.on("close", cleanup);
    res.download(filePath, filename);
  } catch (e) {
    await cleanupFiles();
    if (!res.headersSent) {
      res.status(502).json({
        error: "Download failed.",
        detail: String((e && e.message) || e).slice(0, 200),
      });
    }
  }
});

function subtitleToCleanText(raw) {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let prev = "";
  for (const line of lines) {
    const t = line.trim();
    if (
      !t ||
      /^WEBVTT/i.test(t) ||
      /^(?:Kind|Language):/i.test(t) ||
      /^\d+$/.test(t) ||
      /-->/.test(t)
    ) {
      continue;
    }
    const clean = t.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    if (!clean || clean === prev) continue;
    prev = clean;
    out.push(clean);
  }
  return out.join("\n") + (out.length ? "\n" : "");
}

app.get("/api/subtitles", rateLimit(20), async (req, res) => {
  const { url, format = "srt", lang = "en.*,en", title: qTitle } = req.query;
  if (!isValidUrl(url)) {
    return res.status(400).json({ error: "A valid video URL is required." });
  }
  const fmt = ["srt", "vtt", "txt"].includes(String(format).toLowerCase())
    ? String(format).toLowerCase()
    : "srt";
  const subFmt = fmt === "srt" ? "srt" : "vtt";
  const safeLang = /^[A-Za-z0-9_.*,-]{1,32}$/.test(String(lang)) ? String(lang) : "en.*,en";
  const key = normalizeUrl(String(url));
  const clean = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  // Pure-JS DES-ECB decryptor (OpenSSL 3 in Node 18+ disables legacy des-ecb)
  function decryptSaavnMediaUrl(encrypted) {
    if (!encrypted || typeof encrypted !== "string") return null;
    try {
      const IP = [58,50,42,34,26,18,10,2,60,52,44,36,28,20,12,4,62,54,46,38,30,22,14,6,64,56,48,40,32,24,16,8,57,49,41,33,25,17,9,1,59,51,43,35,27,19,11,3,61,53,45,37,29,21,13,5,63,55,47,39,31,23,15,7];
      const FP = [40,8,48,16,56,24,64,32,39,7,47,15,55,23,63,31,38,6,46,14,54,22,62,30,37,5,45,13,53,21,61,29,36,4,44,12,52,20,60,28,35,3,43,11,51,19,59,27,34,2,42,10,50,18,58,26,33,1,41,9,49,17,57,25];
      const E = [32,1,2,3,4,5,4,5,6,7,8,9,8,9,10,11,12,13,12,13,14,15,16,17,16,17,18,19,20,21,20,21,22,23,24,25,24,25,26,27,28,29,28,29,30,31,32,1];
      const P = [16,7,20,21,29,12,28,17,1,15,23,26,5,18,31,10,2,8,24,14,32,27,3,9,19,13,30,6,22,11,4,25];
      const PC1 = [57,49,41,33,25,17,9,1,58,50,42,34,26,18,10,2,59,51,43,35,27,19,11,3,60,52,44,36,63,55,47,39,31,23,15,7,62,54,46,38,30,22,14,6,61,53,45,37,29,21,13,5,28,20,12,4];
      const PC2 = [14,17,11,24,1,5,3,28,15,6,21,10,23,19,12,4,26,8,16,7,27,20,13,2,41,52,31,37,47,55,30,40,51,45,33,48,44,49,39,56,34,53,46,42,50,36,29,32];
      const SHIFTS = [1,1,2,2,2,2,2,2,1,2,2,2,2,2,2,1];
      const S = [
        [14,4,13,1,2,15,11,8,3,10,6,12,5,9,0,7,0,15,7,4,14,2,13,1,10,6,12,11,9,5,3,8,4,1,14,8,13,6,2,11,15,12,9,7,3,10,5,0,15,12,8,2,4,9,1,7,5,11,3,14,10,0,6,13],
        [15,1,8,14,6,11,3,4,9,7,2,13,12,0,5,10,3,13,4,7,15,2,8,14,12,0,1,10,6,9,11,5,0,14,7,11,10,4,13,1,5,8,12,6,9,3,2,15,13,8,10,1,3,15,4,2,11,6,7,12,0,5,14,9],
        [10,0,9,14,6,3,15,5,1,13,12,7,11,4,2,8,13,7,0,9,3,4,6,10,2,8,5,14,12,11,15,1,13,6,4,9,8,15,3,0,11,1,2,12,5,10,14,7,1,10,13,0,6,9,8,7,4,15,14,3,11,5,2,12],
        [7,13,14,3,0,6,9,10,1,2,8,5,11,12,4,15,13,8,11,5,6,15,0,3,4,7,2,12,1,10,14,9,10,6,9,0,12,11,7,13,15,1,3,14,5,2,8,4,3,15,0,6,10,1,13,8,9,4,5,11,12,7,2,14],
        [2,12,4,1,7,10,11,6,8,5,3,15,13,0,14,9,14,11,2,12,4,7,13,1,5,0,15,10,3,9,8,6,4,2,1,11,10,13,7,8,15,9,12,5,6,3,0,14,11,8,12,7,1,14,2,13,6,15,0,9,10,4,5,3],
        [12,1,10,15,9,2,6,8,0,13,3,4,14,7,5,11,10,15,4,2,7,12,9,5,6,1,13,14,0,11,3,8,9,14,15,5,2,8,12,3,7,0,4,10,1,13,11,6,4,3,2,12,9,5,15,10,11,14,1,7,6,0,8,13],
        [4,11,2,14,15,0,8,13,3,12,9,7,5,10,6,1,13,0,11,7,4,9,1,10,14,3,5,12,2,15,8,6,1,4,11,13,12,3,7,14,10,15,6,8,0,5,9,2,6,11,13,8,1,4,10,7,9,5,0,15,14,2,3,12],
        [13,2,8,4,6,15,11,1,10,9,3,14,5,0,12,7,1,15,13,8,10,3,7,4,12,5,6,11,0,14,9,2,7,11,4,1,9,12,14,2,0,6,10,13,15,3,5,8,2,1,14,7,4,10,8,13,15,12,9,0,3,5,6,11],
      ];
      const permute = (bits, table) => table.map((p) => bits[p - 1]);
      const bytesToBits = (buf) => {
        const bits = [];
        for (const b of buf) for (let i = 7; i >= 0; i--) bits.push((b >> i) & 1);
        return bits;
      };
      const bitsToBytes = (bits) => {
        const out = [];
        for (let i = 0; i < bits.length; i += 8) {
          let b = 0;
          for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
          out.push(b);
        }
        return out;
      };

      const keyBits = bytesToBits(Buffer.from("38346591", "utf8"));
      const k56 = permute(keyBits, PC1);
      let c = k56.slice(0, 28);
      let d = k56.slice(28, 56);
      const subkeys = [];
      for (let r = 0; r < 16; r++) {
        const sh = SHIFTS[r];
        c = c.slice(sh).concat(c.slice(0, sh));
        d = d.slice(sh).concat(d.slice(0, sh));
        subkeys.push(permute(c.concat(d), PC2));
      }

      const cipherBuf = Buffer.from(encrypted.trim(), "base64");
      if (cipherBuf.length === 0 || cipherBuf.length % 8 !== 0) return null;
      const plainBytes = [];
      for (let off = 0; off < cipherBuf.length; off += 8) {
        const block = permute(bytesToBits(cipherBuf.subarray(off, off + 8)), IP);
        let L = block.slice(0, 32);
        let R = block.slice(32, 64);
        for (let r = 15; r >= 0; r--) {
          const er = permute(R, E);
          const x = er.map((bit, i) => bit ^ subkeys[r][i]);
          const sOut = [];
          for (let box = 0; box < 8; box++) {
            const g = x.slice(box * 6, box * 6 + 6);
            const row = (g[0] << 1) | g[5];
            const col = (g[1] << 3) | (g[2] << 2) | (g[3] << 1) | g[4];
            const val = S[box][row * 16 + col];
            for (let b = 3; b >= 0; b--) sOut.push((val >> b) & 1);
          }
          const f = permute(sOut, P);
          const nextR = L.map((bit, i) => bit ^ f[i]);
          L = R;
          R = nextR;
        }
        plainBytes.push(...bitsToBytes(permute(R.concat(L), FP)));
      }
      const pad = plainBytes[plainBytes.length - 1];
      if (pad < 1 || pad > 8) return null;
      const decrypted = Buffer.from(plainBytes.slice(0, plainBytes.length - pad)).toString("utf8");
      if (!decrypted.startsWith("http")) return null;
      return decrypted.replace(/_(96|160)\.mp4$/i, "_320.mp4");
    } catch {
      return null;
    }
  }

  async function resolveJioSaavn320Audio(query, expectedTitle, expectedArtist) {
    const q = String(query || expectedTitle || "").trim();
    if (!q) return null;
    try {
      const apiUrl = `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0&cc=in&includeMetaTags=1&n=5&q=${encodeURIComponent(q)}`;
      const res = await fetch(apiUrl, {
        signal: AbortSignal.timeout(4000),
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        },
      });
      if (!res.ok) return null;
      const data = await res.json();
      const results = Array.isArray(data?.results) ? data.results : [];
      const targetTitle = clean(expectedTitle);
      const targetArtist = clean(expectedArtist);
      const targetTitleWords = targetTitle ? targetTitle.split(" ").filter(Boolean) : [];

      for (const item of results) {
        const songTitle = decodeHtmlEntities(item?.title || item?.song || "");
        const normTitle = clean(songTitle);
        if (!normTitle) continue;

        if (targetTitleWords.length > 0) {
          const hits = targetTitleWords.filter((w) => normTitle.includes(w)).length;
          if (hits / targetTitleWords.length < 0.7) continue;
        }

        const primaryArtists = decodeHtmlEntities(
          item?.more_info?.artistMap?.primary_artists?.map((a) => a.name).join(" ") ||
            item?.primary_artists ||
            item?.singers ||
            "",
        );
        const normArtists = clean(primaryArtists);
        if (targetArtist && normArtists) {
          const artistWords = targetArtist.split(" ").filter((w) => w.length > 2);
          const artistHit = artistWords.some((w) => normArtists.includes(w));
          if (!artistHit && normTitle !== targetTitle) continue;
        }

        const enc = item?.more_info?.encrypted_media_url || item?.encrypted_media_url;
        const url320 = decryptSaavnMediaUrl(enc);
        if (!url320) continue;

        const thumb = typeof item?.image === "string"
          ? item.image.replace("150x150", "500x500")
          : null;
        return {
          url: url320,
          title: songTitle || expectedTitle,
          artist: primaryArtists || expectedArtist,
          thumbnail: thumb,
        };
      }
    } catch {
      /* fall through to yt-dlp */
    }
    return null;
  }

  const id = crypto.randomBytes(8).toString("hex");
  const outTmpl = path.join(TMPDIR, `tvsub-${id}.%(ext)s`);

  const cleanupFiles = async () => {
    try {
      const files = await fsp.readdir(TMPDIR);
      await Promise.all(
        files
          .filter((f) => f.startsWith(`tvsub-${id}.`))
          .map((f) => fsp.unlink(path.join(TMPDIR, f)).catch(() => {})),
      );
    } catch {
      /* ignore */
    }
  };

  try {
    await runYtDlpWithFallback(
      [
        "--skip-download",
        "--write-subs",
        "--write-auto-subs",
        "--sub-langs",
        safeLang,
        "--sub-format",
        subFmt,
        "--convert-subs",
        subFmt,
        "--no-playlist",
        "--no-warnings",
        "-o",
        outTmpl,
        key,
      ],
      60000,
      null,
      key,
    );

    const files = (await fsp.readdir(TMPDIR)).filter((f) =>
      f.startsWith(`tvsub-${id}.`),
    );
    if (!files.length) {
      await cleanupFiles();
      return res.status(404).json({
        error: "No subtitles or auto-captions found for this video.",
      });
    }

    const filePath = path.join(TMPDIR, files[0]);
    const baseTitle =
      (qTitle && String(qTitle).trim()) ||
      parseCache.get(key)?.data?.title ||
      "subtitles";
    const filename = `${sanitizeFilename(baseTitle)}.${fmt}`;

    if (fmt === "txt") {
      const raw = await fsp.readFile(filePath, "utf8");
      await cleanupFiles();
      const txt = subtitleToCleanText(raw);
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      return res.send(txt);
    }

    res.on("finish", () => {
      void cleanupFiles();
    });
    res.on("close", () => {
      void cleanupFiles();
    });
    return res.download(filePath, filename);
  } catch (e) {
    await cleanupFiles();
    if (!res.headersSent) {
      return res.status(502).json({
        error: "Failed to extract subtitles.",
        detail: String((e && e.message) || e).slice(0, 200),
      });
    }
  }
});

// Resolve album or playlist tracks (Spotify embed / yt-dlp flat-playlist).
app.post("/api/playlist", rateLimit(20), async (req, res) => {
  const { url } = req.body || {};
  if (!isValidUrl(url)) {
    return res.status(400).json({ error: "A valid playlist or album URL is required." });
  }
  const key = normalizeUrl(url);

  try {
    // 0. Internet Archive (archive.org) items with multiple tracks
    if (isArchiveOrgUrl(key)) {
      const archiveItem = await resolveArchiveOrgItem(key);
      if (archiveItem && archiveItem.tracks.length > 0) {
        return res.json({
          title: archiveItem.title,
          thumbnail: archiveItem.thumbnail,
          tracks: archiveItem.tracks.slice(0, 50),
        });
      }
    }

    // 1. Spotify album/playlist via embed page
    const spMatch = key.match(/open\.spotify\.com\/(playlist|album)\/([A-Za-z0-9]+)/i);
    if (spMatch) {
      const [, kind, spId] = spMatch;
      const embedRes = await fetch(`https://open.spotify.com/embed/${kind.toLowerCase()}/${spId}`, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
        },
      });
      if (embedRes.ok) {
        const html = await embedRes.text();
        const nextMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
        if (nextMatch) {
          const nextJson = JSON.parse(nextMatch[1]);
          const entity = nextJson?.props?.pageProps?.state?.data?.entity;
          const trackList = entity?.trackList || [];
          if (trackList.length > 0) {
            const tracks = trackList.slice(0, 50).map((t) => {
              const title = t.title || "Track";
              const artist = t.subtitle || "";
              const duration = typeof t.duration === "number" ? Math.round(t.duration / 1000) : null;
              const uriParts = String(t.uri || "").split(":");
              const trackUrl = uriParts[2] ? `https://open.spotify.com/track/${uriParts[2]}` : key;
              return {
                title,
                artist,
                duration,
                url: trackUrl,
                query: artist ? `${title} ${artist}` : title,
              };
            });
            return res.json({
              title: entity?.name || entity?.title || "Spotify Playlist",
              thumbnail: entity?.coverArt?.sources?.[0]?.url || null,
              tracks,
            });
          }
        }
      }
    }

    // 2. Fallback: yt-dlp --flat-playlist -J (YouTube, SoundCloud, etc.)
    const { stdout } = await runYtDlpWithFallback(
      ["--flat-playlist", "-J", "--no-warnings", "--playlist-end", "50", key],
      35000,
      null,
      key,
    );
    const parsed = JSON.parse(stdout);
    const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
    const tracks = entries
      .filter((e) => e && (e.title || e.url || e.id))
      .slice(0, 50)
      .map((e) => {
        const title = e.title || "Track";
        const artist = e.uploader || e.channel || e.artist || "";
        const entryUrl = e.webpage_url || e.url || (e.id ? `https://www.youtube.com/watch?v=${e.id}` : key);
        return {
          title,
          artist,
          duration: typeof e.duration === "number" ? Math.round(e.duration) : null,
          url: entryUrl,
          query: artist ? `${title} ${artist}` : title,
        };
      });
    return res.json({
      title: parsed.title || "Playlist",
      thumbnail: parsed.thumbnail || (parsed.thumbnails && parsed.thumbnails[0]?.url) || null,
      tracks,
    });
  } catch (e) {
    return res.status(502).json({
      error: "Failed to resolve playlist or album.",
      detail: String((e && e.message) || e).slice(0, 200),
    });
  }
});

app.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(
    `toolverse-yt-backend on :${PORT} (cookies: ${HAS_COOKIES ? "yes" : "no"})`,
  );
});