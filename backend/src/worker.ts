export interface Env {
  DB: D1Database;
  FILES_BUCKET: R2Bucket;
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
}

type ExpiryValue = "never" | "1h" | "1d" | "7d" | "30d";

const FRONTEND_ORIGIN = "https://toolversee.site";
const ALLOWED_ORIGINS = new Set([
  "https://toolversee.site",
  "https://www.toolversee.site",
  "https://toolversee.pages.dev",
  "http://localhost:3000",
  "https://localhost",
  "capacitor://localhost",
]);

function resolveCorsOrigin(request?: Request) {
  const origin = request?.headers.get("Origin")?.replace(/\/+$/, "");
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    return origin;
  }
  return FRONTEND_ORIGIN;
}

const corsHeaders = {
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-Requested-With, Accept, Origin",
  "Access-Control-Max-Age": "86400",
};

function withCors(headers?: HeadersInit) {
  return {
    ...corsHeaders,
    ...(headers || {}),
  };
}

function applyResponseHeaders(response: Response, request: Request): Response {
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", resolveCorsOrigin(request));
  headers.set("Vary", "Origin");
  if (!headers.has("X-Content-Type-Options")) {
    headers.set("X-Content-Type-Options", "nosniff");
  }
  if (!headers.has("Referrer-Policy")) {
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function json(data: unknown, init?: ResponseInit) {
  return Response.json(data, {
    ...init,
    headers: withCors(init?.headers),
  });
}

function error(message: string, status = 400) {
  return json({ error: message }, { status });
}

function notFound(message = "Not found.") {
  return error(message, 404);
}

function gone(message = "This item has expired.") {
  return error(message, 410);
}

function createId(length = 8) {
  const chars =
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let id = "";

  crypto.getRandomValues(new Uint8Array(length)).forEach((value) => {
    id += chars[value % chars.length];
  });

  return id;
}

function createSlug(length = 6) {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let slug = "";

  crypto.getRandomValues(new Uint8Array(length)).forEach((value) => {
    slug += chars[value % chars.length];
  });

  return slug;
}

function getExpiresAt(expiry: string | null | undefined) {
  const value = (expiry || "never") as ExpiryValue;

  if (value === "never") return null;

  const now = Date.now();

  if (value === "1h") {
    return new Date(now + 60 * 60 * 1000).toISOString();
  }

  if (value === "1d") {
    return new Date(now + 24 * 60 * 60 * 1000).toISOString();
  }

  if (value === "7d") {
    return new Date(now + 7 * 24 * 60 * 60 * 1000).toISOString();
  }

  if (value === "30d") {
    return new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString();
  }

  return null;
}

function isExpired(expiresAt: string | null) {
  if (!expiresAt) return false;
  return Date.now() > new Date(expiresAt).getTime();
}

function sanitizeSlug(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

function validateUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function getExtensionFromName(name: string) {
  const index = name.lastIndexOf(".");

  if (index === -1) return "";

  return name.slice(index).toLowerCase().slice(0, 20);
}

function cacheHeaders(contentType: string) {
  return withCors({
    "Content-Type": contentType,
    "Cache-Control": "public, max-age=31536000, immutable",
  });
}

async function route(request: Request, env: Env) {
  const url = new URL(request.url);
  const pathname = url.pathname;

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: corsHeaders,
    });
  }

  if (pathname === "/") {
    return json({
      name: "Toolverse API",
      status: "ok",
    });
  }

const VOICE_MAP: Record<string, string> = {
  // English US Male
  "en-US-GuyNeural": "en_us_006",
  "en-US-ChristopherNeural": "en_us_007",
  "en-US-EricNeural": "en_us_009",
  "en-US-DavidNeural": "en_us_010",
  // English US Female
  "en-US-JennyNeural": "en_us_001",
  "en-US-AriaNeural": "en_us_002",
  "en-US-MichelleNeural": "en_us_001",
  // English UK
  "en-GB-RyanNeural": "en_uk_001",
  "en-GB-SoniaNeural": "en_uk_003",
  // English Australia
  "en-AU-WilliamNeural": "en_au_002",
  "en-AU-ChloeNeural": "en_au_001",
  // Spanish
  "es-ES-AlvaroNeural": "es_002",
  "es-ES-ElviraNeural": "es_002",
  // French
  "fr-FR-HenriNeural": "fr_001",
  "fr-FR-DeniseNeural": "fr_001",
  // German
  "de-DE-ConradNeural": "de_001",
  "de-DE-KatjaNeural": "de_002",
  // Japanese
  "ja-JP-KeitaNeural": "jp_006",
  "ja-JP-NanamiNeural": "jp_001",
};

async function synthesizeNeuralTTSFull(
  text: string,
  voiceKey: string,
): Promise<Uint8Array | null> {
  const ttsVoice = VOICE_MAP[voiceKey] || voiceKey || "en_us_006";

  const sentences = text.match(/[^.!?\n]+[.!?\n]+|[^.!?\n]+/g) || [text];
  const chunks: string[] = [];
  let currentChunk = "";

  for (const s of sentences) {
    const trimmed = s.trim();
    if (!trimmed) continue;
    if ((currentChunk + " " + trimmed).trim().length <= 250) {
      currentChunk = (currentChunk + " " + trimmed).trim();
    } else {
      if (currentChunk) chunks.push(currentChunk);
      if (trimmed.length <= 250) {
        currentChunk = trimmed;
      } else {
        const words = trimmed.split(/\s+/);
        currentChunk = "";
        for (const w of words) {
          if ((currentChunk + " " + w).trim().length <= 250) {
            currentChunk = (currentChunk + " " + w).trim();
          } else {
            if (currentChunk) chunks.push(currentChunk);
            currentChunk = w.slice(0, 250);
          }
        }
      }
    }
  }
  if (currentChunk) chunks.push(currentChunk);

  const buffers: Uint8Array[] = [];
  for (const chunk of chunks.slice(0, 15)) {
    try {
      const res = await fetch("https://ottsy.weilbyte.dev/api/generation", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
        },
        body: JSON.stringify({ text: chunk, voice: ttsVoice }),
      });
      if (res.ok) {
        const data = (await res.json()) as { success?: boolean; data?: string };
        if (data.success && data.data) {
          const binString = atob(data.data);
          const bytes = new Uint8Array(binString.length);
          for (let i = 0; i < binString.length; i++) {
            bytes[i] = binString.charCodeAt(i);
          }
          buffers.push(bytes);
        }
      }
    } catch (e) {
      console.warn("Chunk TTS error:", e);
    }
  }

  if (!buffers.length) return null;

  const totalLength = buffers.reduce((sum, b) => sum + b.byteLength, 0);
  const combined = new Uint8Array(totalLength);
  let offset = 0;
  for (const buf of buffers) {
    combined.set(buf, offset);
    offset += buf.byteLength;
  }
  return combined;
}

  /**
   * TEXT TO SPEECH (TTS) AUDIO GENERATOR & DOWNLOAD
   */
  if (pathname === "/api/tts" && (request.method === "GET" || request.method === "POST")) {
    let text = "";
    let lang = "en";
    let voice = "";
    let rate = 1;
    let pitch = 1;

    if (request.method === "POST") {
      try {
        const body = await request.json<{
          text?: string;
          lang?: string;
          voice?: string;
          rate?: number;
          pitch?: number;
        }>();
        text = String(body.text || "").trim();
        lang = String(body.lang || "en").trim();
        voice = String(body.voice || "").trim();
        if (typeof body.rate === "number") rate = body.rate;
        if (typeof body.pitch === "number") pitch = body.pitch;
      } catch {}
    }
    if (!text) {
      text = String(url.searchParams.get("text") || "").trim();
    }
    if (!lang || lang === "en") {
      lang = String(url.searchParams.get("lang") || "en").trim();
    }
    if (!voice) {
      voice = String(url.searchParams.get("voice") || "").trim();
    }

    if (!text) {
      return error("Text is required for speech synthesis.");
    }

    // Default to Guy (Male) if voice not specified
    const selectedVoice = voice || "en-US-GuyNeural";

    // 1. Try high-quality Neural Male/Female synthesis
    const neuralAudio = await synthesizeNeuralTTSFull(text, selectedVoice);
    if (neuralAudio && neuralAudio.byteLength > 0) {
      return new Response(neuralAudio as unknown as BodyInit, {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": "audio/mpeg",
          "Content-Disposition": 'attachment; filename="speech.mp3"',
          "Cache-Control": "public, max-age=86400",
        },
      });
    }

    // 2. Fallback to Google Translate TTS chunks
    const dialectLang = lang.replace("_", "-");
    const primaryLang = dialectLang.split("-")[0].toLowerCase() || "en";

    const sentences = text.match(/[^.!?\n]+[.!?\n]+|[^.!?\n]+/g) || [text];
    const chunks: string[] = [];
    let currentChunk = "";

    for (const s of sentences) {
      const trimmed = s.trim();
      if (!trimmed) continue;
      if ((currentChunk + " " + trimmed).trim().length <= 180) {
        currentChunk = (currentChunk + " " + trimmed).trim();
      } else {
        if (currentChunk) chunks.push(currentChunk);
        if (trimmed.length <= 180) {
          currentChunk = trimmed;
        } else {
          const words = trimmed.split(/\s+/);
          currentChunk = "";
          for (const w of words) {
            if ((currentChunk + " " + w).trim().length <= 180) {
              currentChunk = (currentChunk + " " + w).trim();
            } else {
              if (currentChunk) chunks.push(currentChunk);
              currentChunk = w.slice(0, 180);
            }
          }
        }
      }
    }
    if (currentChunk) chunks.push(currentChunk);

    const audioBuffers: ArrayBuffer[] = [];
    for (const chunk of chunks.slice(0, 30)) {
      try {
        let ttsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(dialectLang)}&q=${encodeURIComponent(chunk)}`;
        let res = await fetch(ttsUrl, {
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            Referer: "https://translate.google.com/",
          },
        });
        if (!res.ok && dialectLang !== primaryLang) {
          ttsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(primaryLang)}&q=${encodeURIComponent(chunk)}`;
          res = await fetch(ttsUrl, {
            headers: {
              "User-Agent":
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
              Referer: "https://translate.google.com/",
            },
          });
        }
        if (res.ok) {
          audioBuffers.push(await res.arrayBuffer());
        }
      } catch (e) {
        console.warn("TTS chunk fetch error:", e);
      }
    }

    if (!audioBuffers.length) {
      return error("Failed to generate speech audio.", 502);
    }

    const totalLength = audioBuffers.reduce((sum, b) => sum + b.byteLength, 0);
    const combined = new Uint8Array(totalLength);
    let offset = 0;
    for (const buf of audioBuffers) {
      combined.set(new Uint8Array(buf), offset);
      offset += buf.byteLength;
    }

    return new Response(combined, {
      status: 200,
      headers: {
        ...corsHeaders,
        "Content-Type": "audio/mpeg",
        "Content-Disposition": 'attachment; filename="speech.mp3"',
        "Cache-Control": "public, max-age=86400",
      },
    });
  }

  /**
   * PASTE COUNT
   */

  if (pathname === "/api/paste/count" && request.method === "GET") {
    const result = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM pastes",
    ).first<{ count: number | string }>();

    return json({
      count: Number(result?.count || 0),
    });
  }

  /**
   * PASTE CREATE
   */

  if (pathname === "/api/paste/create" && request.method === "POST") {
    const body = await request.json<{
      content?: string;
      language?: string;
      expiry?: string;
      customAlias?: string;
    }>();

    const content = String(body.content || "").trim();

    if (!content) {
      return error("Paste content is required.");
    }

    const language = String(body.language || "plain_text");
    const expiresAt = getExpiresAt(body.expiry);

    let id = sanitizeSlug(String(body.customAlias || ""));

    if (id) {
      if (!/^[a-z0-9-]{3,40}$/.test(id)) {
        return error(
          "Alias must be 3-40 characters and use lowercase letters, numbers, or hyphens.",
        );
      }

      const existing = await env.DB.prepare(
        "SELECT id FROM pastes WHERE id = ?",
      )
        .bind(id)
        .first<{ id: string }>();

      if (existing) {
        return error("This paste alias is already taken.", 409);
      }
    } else {
      id = createSlug(8);

      while (
        await env.DB.prepare("SELECT id FROM pastes WHERE id = ?")
          .bind(id)
          .first()
      ) {
        id = createSlug(8);
      }
    }

    const createdAt = new Date().toISOString();

    await env.DB.prepare(
      `
      INSERT INTO pastes (id, content, language, created_at, expires_at, views)
      VALUES (?, ?, ?, ?, ?, 0)
      `,
    )
      .bind(id, content, language, createdAt, expiresAt)
      .run();

    return json({
      id,
      url: `/paste/${id}`,
      rawUrl: `/raw/${id}`,
      expiresAt,
    });
  }

  /**
   * PASTE GET + AUTOSAVE UPDATE
   */

  const pasteMatch = pathname.match(/^\/api\/paste\/([^/]+)$/);

  if (pasteMatch && request.method === "GET") {
    const id = pasteMatch[1];

    const paste = await env.DB.prepare(
      `
      SELECT id, content, language, created_at, expires_at, views
      FROM pastes
      WHERE id = ?
      `,
    )
      .bind(id)
      .first<{
        id: string;
        content: string;
        language: string;
        created_at: string;
        expires_at: string | null;
        views: number;
      }>();

    if (!paste) return notFound("Paste not found.");

    if (isExpired(paste.expires_at)) {
      await env.DB.prepare("DELETE FROM pastes WHERE id = ?").bind(id).run();
      return gone("This paste has expired.");
    }

    await env.DB.prepare("UPDATE pastes SET views = views + 1 WHERE id = ?")
      .bind(id)
      .run();

    return json({
      id: paste.id,
      content: paste.content,
      language: paste.language,
      createdAt: paste.created_at,
      expiresAt: paste.expires_at,
      views: paste.views + 1,
    });
  }

  if (pasteMatch && request.method === "PUT") {
    const id = pasteMatch[1];

    const body = await request.json<{
      content?: string;
      language?: string;
    }>();

    const content = String(body.content ?? "");
    const language = String(body.language || "plain_text");

    const existing = await env.DB.prepare(
      `
      SELECT id, expires_at
      FROM pastes
      WHERE id = ?
      `,
    )
      .bind(id)
      .first<{
        id: string;
        expires_at: string | null;
      }>();

    if (!existing) {
      return notFound("Paste not found.");
    }

    if (isExpired(existing.expires_at)) {
      await env.DB.prepare("DELETE FROM pastes WHERE id = ?").bind(id).run();
      return gone("This paste has expired.");
    }

    await env.DB.prepare(
      `
      UPDATE pastes
      SET content = ?, language = ?
      WHERE id = ?
      `,
    )
      .bind(content, language, id)
      .run();

    return json({
      id,
      content,
      language,
      saved: true,
    });
  }

  /**
   * RAW PASTE
   */

  const rawMatch = pathname.match(/^\/raw\/([^/]+)$/);

  if (rawMatch && request.method === "GET") {
    const id = rawMatch[1];

    const paste = await env.DB.prepare(
      "SELECT content, expires_at FROM pastes WHERE id = ?",
    )
      .bind(id)
      .first<{ content: string; expires_at: string | null }>();

    if (!paste) return notFound("Paste not found.");

    if (isExpired(paste.expires_at)) {
      await env.DB.prepare("DELETE FROM pastes WHERE id = ?").bind(id).run();
      return gone("This paste has expired.");
    }

    return new Response(paste.content, {
      headers: withCors({
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      }),
    });
  }

  /**
   * URL SHORTENER GLOBAL STATS
   * Exact totals from the links table for the URL Shortener page.
   */

  if (pathname === "/api/shorten/stats" && request.method === "GET") {
    const stats = await env.DB.prepare(
      `
      SELECT
        COUNT(*) AS total,
        COALESCE(SUM(clicks), 0) AS clicks,
        COALESCE(
          SUM(
            CASE
              WHEN expires_at IS NULL OR expires_at > ? THEN 1
              ELSE 0
            END
          ),
          0
        ) AS active
      FROM links
      `,
    )
      .bind(new Date().toISOString())
      .first<{
        total: number | string;
        clicks: number | string;
        active: number | string;
      }>();

    return json({
      total: Number(stats?.total || 0),
      clicks: Number(stats?.clicks || 0),
      active: Number(stats?.active || 0),
    });
  }

  /**
   * URL SHORTENER CREATE
   */

  if (pathname === "/api/shorten" && request.method === "POST") {
    const body = await request.json<{
      longUrl?: string;
      url?: string;
      customSlug?: string;
      expiry?: string;
    }>();

    const originalUrl = String(body.longUrl || body.url || "").trim();

    if (!validateUrl(originalUrl)) {
      return error(
        "Please enter a valid URL starting with http:// or https://.",
      );
    }

    const expiresAt = getExpiresAt(body.expiry);

    let slug = sanitizeSlug(String(body.customSlug || ""));

    if (slug) {
      if (!/^[a-z0-9-]{3,40}$/.test(slug)) {
        return error(
          "Custom alias must be 3-40 characters and use lowercase letters, numbers, or hyphens.",
        );
      }

      const existing = await env.DB.prepare(
        "SELECT slug FROM links WHERE slug = ?",
      )
        .bind(slug)
        .first();

      if (existing) {
        return error("This short alias is already taken.", 409);
      }
    } else {
      slug = createSlug(6);

      while (
        await env.DB.prepare("SELECT slug FROM links WHERE slug = ?")
          .bind(slug)
          .first()
      ) {
        slug = createSlug(6);
      }
    }

    const createdAt = new Date().toISOString();

    await env.DB.prepare(
      `
      INSERT INTO links (slug, original_url, created_at, expires_at, clicks)
      VALUES (?, ?, ?, ?, 0)
      `,
    )
      .bind(slug, originalUrl, createdAt, expiresAt)
      .run();

    return json({
      slug,
      url: `/s/${slug}`,
      longUrl: originalUrl,
      originalUrl,
      clicks: 0,
      expiresAt,
    });
  }

  /**
   * URL SHORTENER STATS
   */

  const linkStatsMatch = pathname.match(/^\/api\/shorten\/([^/]+)$/);

  if (linkStatsMatch && request.method === "GET") {
    const slug = linkStatsMatch[1];

    const link = await env.DB.prepare(
      `
      SELECT slug, original_url, created_at, expires_at, clicks
      FROM links
      WHERE slug = ?
      `,
    )
      .bind(slug)
      .first<{
        slug: string;
        original_url: string;
        created_at: string;
        expires_at: string | null;
        clicks: number;
      }>();

    if (!link) return notFound("Short URL not found.");

    if (isExpired(link.expires_at)) {
      await env.DB.prepare("DELETE FROM links WHERE slug = ?").bind(slug).run();

      return gone("This short URL has expired.");
    }

    return json({
      slug: link.slug,
      longUrl: link.original_url,
      originalUrl: link.original_url,
      createdAt: link.created_at,
      expiresAt: link.expires_at,
      clicks: link.clicks,
    });
  }

  /**
   * WORKER SHORTLINK REDIRECT
   */

  const redirectMatch = pathname.match(/^\/s\/([^/]+)$/);

  if (redirectMatch && request.method === "GET") {
    const slug = redirectMatch[1];

    const link = await env.DB.prepare(
      "SELECT original_url, expires_at FROM links WHERE slug = ?",
    )
      .bind(slug)
      .first<{ original_url: string; expires_at: string | null }>();

    if (!link) {
      return Response.redirect(`${FRONTEND_ORIGIN}/url-shortener`, 302);
    }

    if (isExpired(link.expires_at)) {
      await env.DB.prepare("DELETE FROM links WHERE slug = ?").bind(slug).run();

      return Response.redirect(
        `${FRONTEND_ORIGIN}/url-shortener?error=expired`,
        302,
      );
    }

    await env.DB.prepare("UPDATE links SET clicks = clicks + 1 WHERE slug = ?")
      .bind(slug)
      .run();

    return Response.redirect(link.original_url, 302);
  }

  /**
   * UPLOAD & SHARE STATS
   * Exact totals from the database for the Upload & Share page.
   */

  if (pathname === "/api/upload/stats" && request.method === "GET") {
    const [filesResult, imagesResult] = await Promise.all([
      env.DB.prepare(
        "SELECT COUNT(*) AS count, COALESCE(SUM(size), 0) AS size, COALESCE(SUM(downloads), 0) AS downloads FROM files",
      ).first<{
        count: number | string;
        size: number | string;
        downloads: number | string;
      }>(),
      env.DB.prepare(
        "SELECT COUNT(*) AS count, COALESCE(SUM(size), 0) AS size, COALESCE(SUM(views), 0) AS views FROM images",
      ).first<{
        count: number | string;
        size: number | string;
        views: number | string;
      }>(),
    ]);

    const filesCount = Number(filesResult?.count || 0);
    const imagesCount = Number(imagesResult?.count || 0);
    const filesSize = Number(filesResult?.size || 0);
    const imagesSize = Number(imagesResult?.size || 0);
    const fileDownloads = Number(filesResult?.downloads || 0);
    const imageViews = Number(imagesResult?.views || 0);

    return json({
      filesHosted: filesCount + imagesCount,
      totalViews: fileDownloads + imageViews,
      storageUsed: filesSize + imagesSize,
      files: filesCount,
      images: imagesCount,
    });
  }

  /**
   * IMAGE UPLOAD
   */

  if (pathname === "/api/image/upload" && request.method === "POST") {
    const formData = await request.formData();

    const file = formData.get("file");
    const expiry = String(formData.get("expiry") || "never");

    const encrypted = String(formData.get("encrypted") || "false") === "true";
    const encryptionAlgorithm = String(
      formData.get("encryptionAlgorithm") || "",
    );
    const encryptionIv = String(formData.get("encryptionIv") || "");
    const encryptionMetadataIv = String(
      formData.get("encryptionMetadataIv") || "",
    );
    const encryptedMetadata = String(formData.get("encryptedMetadata") || "");

    if (!(file instanceof File)) {
      return error("Image file is required.");
    }

    if (
      !encrypted &&
      (!file.type.startsWith("image/") || file.type === "image/svg+xml")
    ) {
      return error(
        "Please upload a valid raster image file (PNG, JPG, WebP, GIF, AVIF).",
      );
    }

    const maxSize = 25 * 1024 * 1024;

    if (file.size > maxSize) {
      return error("Image is too large. Max size is 25 MB.");
    }

    if (
      encrypted &&
      (!encryptionIv || !encryptionMetadataIv || !encryptedMetadata)
    ) {
      return error("Encryption metadata is missing.");
    }

    let id = createId(8);

    while (
      await env.DB.prepare("SELECT id FROM images WHERE id = ?")
        .bind(id)
        .first()
    ) {
      id = createId(8);
    }

    const extension = encrypted
      ? ".enc"
      : getExtensionFromName(file.name) || ".img";
    const key = `images/${id}${extension}`;
    const arrayBuffer = await file.arrayBuffer();

    await env.FILES_BUCKET.put(key, arrayBuffer, {
      httpMetadata: {
        contentType: encrypted
          ? "application/octet-stream"
          : file.type || "application/octet-stream",
      },
    });

    const createdAt = new Date().toISOString();
    const expiresAt = getExpiresAt(expiry);

    await env.DB.prepare(
      `
      INSERT INTO images (
        id, original_name, mime_type, size, width, height,
        created_at, expires_at, views, r2_key, encrypted,
        encryption_algorithm, encryption_kdf, encryption_iterations,
        encryption_salt, encryption_iv, encryption_metadata_iv, encrypted_metadata
      )
      VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
    )
      .bind(
        id,
        encrypted ? "Encrypted image" : file.name,
        encrypted
          ? "application/octet-stream"
          : file.type || "application/octet-stream",
        file.size,
        createdAt,
        expiresAt,
        key,
        encrypted ? 1 : 0,
        encrypted ? encryptionAlgorithm || "AES-GCM-256" : null,
        null,
        null,
        null,
        encrypted ? encryptionIv : null,
        encrypted ? encryptionMetadataIv : null,
        encrypted ? encryptedMetadata : null,
      )
      .run();

    return json({
      id,
      url: `/i/${id}`,
      directUrl: `/api/image/${id}/direct`,
      originalName: encrypted ? "Encrypted image" : file.name,
      mimeType: encrypted
        ? "application/octet-stream"
        : file.type || "application/octet-stream",
      size: file.size,
      width: null,
      height: null,
      expiresAt,
      views: 0,
      encrypted,
    });
  }

  /**
   * IMAGE META
   */

  const imageMetaMatch = pathname.match(/^\/api\/image\/([^/]+)\/meta$/);

  if (imageMetaMatch && request.method === "GET") {
    const id = imageMetaMatch[1];

    const image = await env.DB.prepare(
      `
      SELECT id, original_name, mime_type, size, width, height,
             created_at, expires_at, views, r2_key, encrypted,
             encryption_algorithm, encryption_kdf, encryption_iterations,
             encryption_salt, encryption_iv, encryption_metadata_iv, encrypted_metadata
      FROM images
      WHERE id = ?
      `,
    )
      .bind(id)
      .first<{
        id: string;
        original_name: string;
        mime_type: string;
        size: number;
        width: number | null;
        height: number | null;
        created_at: string;
        expires_at: string | null;
        views: number;
        r2_key: string;
        encrypted?: number;
        encryption_algorithm?: string | null;
        encryption_kdf?: string | null;
        encryption_iterations?: number | null;
        encryption_salt?: string | null;
        encryption_iv?: string | null;
        encryption_metadata_iv?: string | null;
        encrypted_metadata?: string | null;
      }>();

    if (!image) return notFound("Image not found.");

    if (isExpired(image.expires_at)) {
      await env.FILES_BUCKET.delete(image.r2_key);
      await env.DB.prepare("DELETE FROM images WHERE id = ?").bind(id).run();
      return gone("This image has expired.");
    }

    return json({
      id: image.id,
      originalName: image.original_name,
      mimeType: image.mime_type,
      size: image.size,
      width: image.width,
      height: image.height,
      createdAt: image.created_at,
      expiresAt: image.expires_at,
      views: image.views,
      directUrl: `/api/image/${id}/direct`,
      encrypted: Boolean(image.encrypted),
      encryption: image.encrypted
        ? {
            algorithm: image.encryption_algorithm || "AES-GCM-256",
            kdf: image.encryption_kdf,
            iterations: image.encryption_iterations,
            salt: image.encryption_salt,
            iv: image.encryption_iv,
            metadataIv: image.encryption_metadata_iv,
            encryptedMetadata: image.encrypted_metadata,
          }
        : null,
    });
  }

  /**
   * IMAGE DIRECT
   */

  const imageDirectMatch = pathname.match(/^\/(?:api\/image\/([^/]+)\/direct|i\/([^/]+))$/);

  if (imageDirectMatch && request.method === "GET") {
    const id = imageDirectMatch[1] || imageDirectMatch[2];

    const image = await env.DB.prepare(
      `
      SELECT mime_type, expires_at, r2_key, encrypted
      FROM images
      WHERE id = ?
      `,
    )
      .bind(id)
      .first<{
        mime_type: string;
        expires_at: string | null;
        r2_key: string;
        encrypted?: number;
      }>();

    if (!image) return notFound("Image not found.");

    if (isExpired(image.expires_at)) {
      await env.FILES_BUCKET.delete(image.r2_key);
      await env.DB.prepare("DELETE FROM images WHERE id = ?").bind(id).run();
      return gone("This image has expired.");
    }

    const object = await env.FILES_BUCKET.get(image.r2_key);

    if (!object) {
      return notFound("Image file missing.");
    }

    await env.DB.prepare("UPDATE images SET views = views + 1 WHERE id = ?")
      .bind(id)
      .run();

    const contentType = image.encrypted
      ? "application/octet-stream"
      : image.mime_type || "application/octet-stream";
    const extraHeaders: Record<string, string> = {};
    if (contentType === "image/svg+xml") {
      extraHeaders["Content-Security-Policy"] = "sandbox";
      extraHeaders["Content-Disposition"] = "attachment";
    }

    return new Response(object.body, {
      headers: {
        ...cacheHeaders(contentType),
        ...extraHeaders,
      },
    });
  }

  /**
   * FILE UPLOAD
   */

  if (pathname === "/api/file/upload" && request.method === "POST") {
    const formData = await request.formData();

    const file = formData.get("file");
    const expiry = String(formData.get("expiry") || "never");

    const encrypted = String(formData.get("encrypted") || "false") === "true";
    const encryptionAlgorithm = String(
      formData.get("encryptionAlgorithm") || "",
    );
    const encryptionIv = String(formData.get("encryptionIv") || "");
    const encryptionMetadataIv = String(
      formData.get("encryptionMetadataIv") || "",
    );
    const encryptedMetadata = String(formData.get("encryptedMetadata") || "");

    if (!(file instanceof File)) {
      return error("File is required.");
    }

    const maxSize = 100 * 1024 * 1024;

    if (file.size > maxSize) {
      return error("File is too large. Max size is 100 MB.");
    }

    if (
      encrypted &&
      (!encryptionIv || !encryptionMetadataIv || !encryptedMetadata)
    ) {
      return error("Encryption metadata is missing.");
    }

    let id = createId(8);

    while (
      await env.DB.prepare("SELECT id FROM files WHERE id = ?").bind(id).first()
    ) {
      id = createId(8);
    }

    const extension = encrypted ? ".enc" : getExtensionFromName(file.name);
    const key = `files/${id}${extension}`;
    const arrayBuffer = await file.arrayBuffer();

    await env.FILES_BUCKET.put(key, arrayBuffer, {
      httpMetadata: {
        contentType: encrypted
          ? "application/octet-stream"
          : file.type || "application/octet-stream",
      },
    });

    const createdAt = new Date().toISOString();
    const expiresAt = getExpiresAt(expiry);

    await env.DB.prepare(
      `
      INSERT INTO files (
        id, original_name, mime_type, size,
        created_at, expires_at, downloads, r2_key, encrypted,
        encryption_algorithm, encryption_kdf, encryption_iterations,
        encryption_salt, encryption_iv, encryption_metadata_iv, encrypted_metadata
      )
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
    )
      .bind(
        id,
        encrypted ? "Encrypted file" : file.name,
        encrypted
          ? "application/octet-stream"
          : file.type || "application/octet-stream",
        file.size,
        createdAt,
        expiresAt,
        key,
        encrypted ? 1 : 0,
        encrypted ? encryptionAlgorithm || "AES-GCM-256" : null,
        null,
        null,
        null,
        encrypted ? encryptionIv : null,
        encrypted ? encryptionMetadataIv : null,
        encrypted ? encryptedMetadata : null,
      )
      .run();

    return json({
      id,
      url: `/f/${id}`,
      downloadUrl: `/api/file/${id}/download`,
      originalName: encrypted ? "Encrypted file" : file.name,
      mimeType: encrypted
        ? "application/octet-stream"
        : file.type || "application/octet-stream",
      size: file.size,
      expiresAt,
      downloads: 0,
      encrypted,
    });
  }

  /**
   * FILE META
   */

  const fileMetaMatch = pathname.match(/^\/api\/file\/([^/]+)\/meta$/);

  if (fileMetaMatch && request.method === "GET") {
    const id = fileMetaMatch[1];

    const file = await env.DB.prepare(
      `
      SELECT id, original_name, mime_type, size,
             created_at, expires_at, downloads, r2_key, encrypted,
             encryption_algorithm, encryption_kdf, encryption_iterations,
             encryption_salt, encryption_iv, encryption_metadata_iv, encrypted_metadata
      FROM files
      WHERE id = ?
      `,
    )
      .bind(id)
      .first<{
        id: string;
        original_name: string;
        mime_type: string;
        size: number;
        created_at: string;
        expires_at: string | null;
        downloads: number;
        r2_key: string;
        encrypted?: number;
        encryption_algorithm?: string | null;
        encryption_kdf?: string | null;
        encryption_iterations?: number | null;
        encryption_salt?: string | null;
        encryption_iv?: string | null;
        encryption_metadata_iv?: string | null;
        encrypted_metadata?: string | null;
      }>();

    if (!file) return notFound("File not found.");

    if (isExpired(file.expires_at)) {
      await env.FILES_BUCKET.delete(file.r2_key);
      await env.DB.prepare("DELETE FROM files WHERE id = ?").bind(id).run();
      return gone("This file has expired.");
    }

    return json({
      id: file.id,
      originalName: file.original_name,
      mimeType: file.mime_type,
      size: file.size,
      createdAt: file.created_at,
      expiresAt: file.expires_at,
      downloads: file.downloads,
      downloadUrl: `/api/file/${id}/download`,
      encrypted: Boolean(file.encrypted),
      encryption: file.encrypted
        ? {
            algorithm: file.encryption_algorithm || "AES-GCM-256",
            kdf: file.encryption_kdf,
            iterations: file.encryption_iterations,
            salt: file.encryption_salt,
            iv: file.encryption_iv,
            metadataIv: file.encryption_metadata_iv,
            encryptedMetadata: file.encrypted_metadata,
          }
        : null,
    });
  }

  /**
   * FILE DOWNLOAD
   */

  const fileDownloadMatch = pathname.match(/^\/(?:api\/file\/([^/]+)\/download|f\/([^/]+))$/);

  if (fileDownloadMatch && request.method === "GET") {
    const id = fileDownloadMatch[1] || fileDownloadMatch[2];

    const file = await env.DB.prepare(
      `
      SELECT original_name, mime_type, expires_at, r2_key, encrypted
      FROM files
      WHERE id = ?
      `,
    )
      .bind(id)
      .first<{
        original_name: string;
        mime_type: string;
        expires_at: string | null;
        r2_key: string;
        encrypted?: number;
      }>();

    if (!file) return notFound("File not found.");

    if (isExpired(file.expires_at)) {
      await env.FILES_BUCKET.delete(file.r2_key);
      await env.DB.prepare("DELETE FROM files WHERE id = ?").bind(id).run();
      return gone("This file has expired.");
    }

    const object = await env.FILES_BUCKET.get(file.r2_key);

    if (!object) {
      return notFound("File missing.");
    }

    await env.DB.prepare(
      "UPDATE files SET downloads = downloads + 1 WHERE id = ?",
    )
      .bind(id)
      .run();

    return new Response(object.body, {
      headers: withCors({
        "Content-Type": file.encrypted
          ? "application/octet-stream"
          : file.mime_type || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${(
          file.encrypted ? "encrypted-file.enc" : file.original_name
        ).replace(/"/g, "")}"`,
        "Cache-Control": "private, max-age=0, no-store",
        "X-Content-Type-Options": "nosniff",
      }),
    });
  }

  /**
   * PDF COMPRESSION PLACEHOLDER
   */

  if (pathname === "/api/pdf/compress" && request.method === "POST") {
    return error(
      "PDF compression is not enabled on the Cloudflare Worker backend yet. Use client-side compression or a Node/WASM-compatible compressor.",
      501,
    );
  }

  /**
   * IP ADDRESS INFO
   *
   * Resolves the caller's public IP from Cloudflare's headers and augments
   * it with geolocation + ASN data from `request.cf` (no outbound call).
   */

  if (pathname === "/api/ip" && request.method === "GET") {
    const requested = url.searchParams.get("ip")?.trim() || "";

    // If a specific IP was requested, look it up via a public geo-IP service.
    if (requested) {
      const ip = requested
        .replace(/^\[?/, "")
        .replace(/\]?$/, "")
        .replace(/^::ffff:/, "");

      try {
        const res = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, {
          headers: { Accept: "application/json" },
        });
        const j = (await res.json()) as Record<string, unknown>;

        if (j.success === false) {
          return error(
            typeof j.message === "string" ? j.message : "Invalid IP address.",
            400,
          );
        }

        const connection = (j.connection || {}) as Record<string, unknown>;
        return json({
          ip: typeof j.ip === "string" ? j.ip : ip,
          country: typeof j.country === "string" ? j.country : null,
          countryCode: typeof j.country_code === "string" ? j.country_code : null,
          city: typeof j.city === "string" ? j.city : null,
          region: typeof j.region === "string" ? j.region : null,
          regionCode: typeof j.region_code === "string" ? j.region_code : null,
          continent: typeof j.continent === "string" ? j.continent : null,
          latitude: typeof j.latitude === "number" || typeof j.latitude === "string" ? String(j.latitude) : null,
          longitude: typeof j.longitude === "number" || typeof j.longitude === "string" ? String(j.longitude) : null,
          timezone:
            typeof j.timezone === "object" && j.timezone && typeof (j.timezone as { id?: unknown }).id === "string"
              ? (j.timezone as { id: string }).id
              : null,
          postalCode: typeof j.postal === "string" ? j.postal : null,
          metroCode: null,
          asn:
            typeof connection.asn === "number" || typeof connection.asn === "string"
              ? String(connection.asn)
              : null,
          asOrganization:
            typeof connection.org === "string" ? connection.org : null,
          isp: typeof connection.isp === "string" ? connection.isp : null,
        });
      } catch {
        return error("Could not look up that IP address.", 502);
      }
    }

    const cf = (request as Request & { cf?: Record<string, unknown> }).cf;
    const forwarded = request.headers.get("X-Forwarded-For") || "";
    const publicIp =
      request.headers.get("CF-Connecting-IP") ||
      forwarded.split(",")[0].trim() ||
      "";

    return json({
      ip: publicIp || null,
      country: typeof cf?.country === "string" ? cf.country : null,
      countryCode: typeof cf?.country === "string" ? cf.country : null,
      city: typeof cf?.city === "string" ? cf.city : null,
      region: typeof cf?.region === "string" ? cf.region : null,
      regionCode: typeof cf?.regionCode === "string" ? cf.regionCode : null,
      continent: typeof cf?.continent === "string" ? cf.continent : null,
      latitude: typeof cf?.latitude === "string" ? cf.latitude : null,
      longitude: typeof cf?.longitude === "string" ? cf.longitude : null,
      timezone: typeof cf?.timezone === "string" ? cf.timezone : null,
      postalCode: typeof cf?.postalCode === "string" ? cf.postalCode : null,
      metroCode: typeof cf?.metroCode === "string" ? cf.metroCode : null,
      asn: typeof cf?.asn === "number" || typeof cf?.asn === "string" ? String(cf.asn) : null,
      asOrganization:
        typeof cf?.asOrganization === "string" ? cf.asOrganization : null,
      isp: typeof cf?.isp === "string" ? cf.isp : null,
    });
  }

  /**
   * SSL CERTIFICATE CHECKER
   *
   * Queries Certificate Transparency logs (crt.sh) for the certificate
   * history of a domain and returns the deduped, most recent entries.
   */

  if (pathname === "/api/ssl" && request.method === "GET") {
    const raw = url.searchParams.get("domain") || "";

    const domain = raw
      .trim()
      .replace(/^https?:\/\//i, "")
      .replace(/\/.*$/, "")
      .toLowerCase();

    if (!domain) {
      return error("Please provide a domain (e.g. example.com).");
    }

    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) {
      return error("Please enter a valid domain name.");
    }

    let response: Response;

    try {
      response = await fetch(
        `https://crt.sh/?q=%25.${encodeURIComponent(domain)}&output=json`,
      );
    } catch {
      return error("Could not reach the certificate transparency service.", 502);
    }

    if (!response.ok) {
      return error("Certificate transparency service is unavailable.", 502);
    }

    let entries: unknown;

    try {
      entries = JSON.parse(await response.text());
    } catch {
      return error("Unexpected response from certificate transparency service.");
    }

    if (!Array.isArray(entries)) {
      return error("No certificate data returned for this domain.");
    }

    type CertEntry = {
      issuer_name?: string;
      common_name?: string;
      name_value?: string;
      not_before?: string;
      not_after?: string;
      serial_number?: string;
    };

    const seen = new Set<string>();
    const certificates: CertEntry[] = [];

    for (const rawEntry of entries as CertEntry[]) {
      const key = [
        rawEntry.common_name || "",
        rawEntry.issuer_name || "",
        rawEntry.not_after || "",
      ].join("|");

      if (seen.has(key)) continue;
      seen.add(key);

      certificates.push({
        issuer_name: rawEntry.issuer_name || "",
        common_name: rawEntry.common_name || "",
        name_value: rawEntry.name_value || "",
        not_before: rawEntry.not_before || "",
        not_after: rawEntry.not_after || "",
        serial_number: rawEntry.serial_number || "",
      });
    }

    certificates.sort((a, b) =>
      (b.not_before || "").localeCompare(a.not_before || ""),
    );

    return json({
      domain,
      certificateCount: certificates.length,
      certificates: certificates.slice(0, 20),
    });
  }

  return notFound("Route not found.");
}

let p2pTablesReady = false;

async function ensureP2pTables(db: D1Database) {
  if (p2pTablesReady) return;
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS p2p_rooms (
      room_id TEXT PRIMARY KEY,
      offer TEXT,
      answer TEXT,
      sender_ice TEXT NOT NULL DEFAULT '[]',
      receiver_ice TEXT NOT NULL DEFAULT '[]',
      file_name TEXT,
      file_size INTEGER,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    )
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS p2p_peers (
      peer_id TEXT PRIMARY KEY,
      network_key TEXT NOT NULL,
      alias TEXT NOT NULL,
      device_type TEXT NOT NULL,
      last_seen INTEGER NOT NULL
    )
  `).run();
  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_p2p_peers_network ON p2p_peers(network_key, last_seen)
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS p2p_invites (
      room_id TEXT PRIMARY KEY,
      network_key TEXT NOT NULL,
      from_peer_id TEXT NOT NULL,
      from_alias TEXT NOT NULL,
      from_device_type TEXT NOT NULL,
      to_peer_id TEXT NOT NULL,
      file_name TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    )
  `).run();
  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_p2p_invites_to ON p2p_invites(to_peer_id, status, expires_at)
  `).run();
  p2pTablesReady = true;
}

const NEARBY_DEVICE_TYPES = new Set(["phone", "tablet", "laptop", "desktop"]);
const NEARBY_PEER_TTL_MS = 25_000;
const NEARBY_INVITE_TTL_MS = 2 * 60 * 1000;

async function getNearbyNetworkKey(request: Request): Promise<string> {
  const rawIp =
    request.headers.get("CF-Connecting-IP")?.trim() ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "local-dev";
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`toolverse-nearby-v1:${rawIp}`),
  );
  return Array.from(new Uint8Array(digest).slice(0, 16), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

async function handleP2pRoutes(
  pathname: string,
  request: Request,
  env: Env,
): Promise<Response | null> {
  if (!pathname.startsWith("/api/p2p/")) return null;

  if (pathname === "/api/p2p/ice-servers" && request.method === "GET") {
    const fallbackStun = [
      { urls: "stun:stun.cloudflare.com:3478" },
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
    ];

    const turnKeyId = env.TURN_KEY_ID?.trim();
    const turnToken = env.TURN_KEY_API_TOKEN?.trim();
    if (!turnKeyId || !turnToken) {
      return json({ iceServers: fallbackStun, turnEnabled: false });
    }

    try {
      const cfRes = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(turnKeyId)}/credentials/generate-ice-servers`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${turnToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ ttl: 3600 }),
        },
      );

      if (!cfRes.ok) {
        return json({ iceServers: fallbackStun, turnEnabled: false });
      }

      const data = (await cfRes.json()) as {
        iceServers?: unknown;
      };
      const rawServers = Array.isArray(data.iceServers)
        ? data.iceServers
        : data.iceServers
          ? [data.iceServers]
          : [];

      if (rawServers.length === 0) {
        return json({ iceServers: fallbackStun, turnEnabled: false });
      }

      return json({
        iceServers: [...rawServers, ...fallbackStun],
        turnEnabled: true,
      });
    } catch {
      return json({ iceServers: fallbackStun, turnEnabled: false });
    }
  }

  await ensureP2pTables(env.DB);
  const now = Date.now();

  // ---- LocalSend-style same-network Nearby discovery ----
  if (pathname === "/api/p2p/nearby/heartbeat" && request.method === "POST") {
    const body = (await request.json().catch(() => null)) as {
      peerId?: string;
      alias?: string;
      deviceType?: string;
    } | null;

    const peerId = body?.peerId?.trim() || "";
    const alias = (body?.alias?.trim() || "Device").slice(0, 32);
    const deviceType = NEARBY_DEVICE_TYPES.has(body?.deviceType || "")
      ? (body?.deviceType as string)
      : "desktop";

    if (!/^[a-zA-Z0-9_-]{6,48}$/.test(peerId)) {
      return error("Invalid peerId.", 400);
    }

    const networkKey = await getNearbyNetworkKey(request);
    const staleCutoff = now - NEARBY_PEER_TTL_MS;

    await env.DB.prepare("DELETE FROM p2p_peers WHERE last_seen < ?")
      .bind(staleCutoff)
      .run();
    await env.DB.prepare("DELETE FROM p2p_invites WHERE expires_at < ?")
      .bind(now)
      .run();

    await env.DB.prepare(
      `
      INSERT INTO p2p_peers (peer_id, network_key, alias, device_type, last_seen)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(peer_id) DO UPDATE SET
        network_key = excluded.network_key,
        alias = excluded.alias,
        device_type = excluded.device_type,
        last_seen = excluded.last_seen
      `,
    )
      .bind(peerId, networkKey, alias, deviceType, now)
      .run();

    const peersRes = await env.DB.prepare(
      `
      SELECT peer_id, alias, device_type
      FROM p2p_peers
      WHERE network_key = ? AND peer_id != ? AND last_seen >= ?
      ORDER BY last_seen DESC
      LIMIT 24
      `,
    )
      .bind(networkKey, peerId, staleCutoff)
      .all<{ peer_id: string; alias: string; device_type: string }>();

    const invitesRes = await env.DB.prepare(
      `
      SELECT room_id, from_alias, from_device_type, file_name, file_size, created_at
      FROM p2p_invites
      WHERE network_key = ? AND to_peer_id = ? AND status = 'pending' AND expires_at >= ?
      ORDER BY created_at DESC
      LIMIT 5
      `,
    )
      .bind(networkKey, peerId, now)
      .all<{
        room_id: string;
        from_alias: string;
        from_device_type: string;
        file_name: string;
        file_size: number;
        created_at: number;
      }>();

    return json({
      peers: (peersRes.results ?? []).map((p) => ({
        peerId: p.peer_id,
        alias: p.alias,
        deviceType: p.device_type,
      })),
      invites: (invitesRes.results ?? []).map((inv) => ({
        roomId: inv.room_id,
        fromAlias: inv.from_alias,
        fromDeviceType: inv.from_device_type,
        fileName: inv.file_name,
        fileSize: inv.file_size,
        createdAt: inv.created_at,
      })),
    });
  }

  const nearbyPeerDeleteMatch = pathname.match(/^\/api\/p2p\/nearby\/peer\/([^/]+)$/);
  if (nearbyPeerDeleteMatch && request.method === "DELETE") {
    const peerId = nearbyPeerDeleteMatch[1].trim();
    if (!/^[a-zA-Z0-9_-]{6,48}$/.test(peerId)) {
      return error("Invalid peerId.", 400);
    }
    const networkKey = await getNearbyNetworkKey(request);
    await env.DB.prepare(
      "DELETE FROM p2p_peers WHERE peer_id = ? AND network_key = ?",
    )
      .bind(peerId, networkKey)
      .run();
    await env.DB.prepare(
      "DELETE FROM p2p_invites WHERE network_key = ? AND (from_peer_id = ? OR to_peer_id = ?)",
    )
      .bind(networkKey, peerId, peerId)
      .run();
    return json({ ok: true });
  }

  if (pathname === "/api/p2p/nearby/invite" && request.method === "POST") {
    const body = (await request.json().catch(() => null)) as {
      roomId?: string;
      fromPeerId?: string;
      fromAlias?: string;
      fromDeviceType?: string;
      toPeerId?: string;
      fileName?: string;
      fileSize?: number;
    } | null;

    const roomId = body?.roomId?.trim().toLowerCase() || "";
    const fromPeerId = body?.fromPeerId?.trim() || "";
    const toPeerId = body?.toPeerId?.trim() || "";
    const fromAlias = (body?.fromAlias?.trim() || "Device").slice(0, 32);
    const fromDeviceType = NEARBY_DEVICE_TYPES.has(body?.fromDeviceType || "")
      ? (body?.fromDeviceType as string)
      : "desktop";
    const fileName = (body?.fileName?.trim() || "file").slice(0, 180);
    const fileSize =
      typeof body?.fileSize === "number" && Number.isFinite(body.fileSize) && body.fileSize >= 0
        ? Math.floor(body.fileSize)
        : 0;

    if (
      !/^[a-z0-9-]{4,32}$/.test(roomId) ||
      !/^[a-zA-Z0-9_-]{6,48}$/.test(fromPeerId) ||
      !/^[a-zA-Z0-9_-]{6,48}$/.test(toPeerId)
    ) {
      return error("Invalid invite payload.", 400);
    }

    const networkKey = await getNearbyNetworkKey(request);

    await env.DB.prepare(
      `
      INSERT INTO p2p_invites (
        room_id, network_key, from_peer_id, from_alias, from_device_type,
        to_peer_id, file_name, file_size, status, created_at, expires_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
      ON CONFLICT(room_id) DO UPDATE SET
        to_peer_id = excluded.to_peer_id,
        file_name = excluded.file_name,
        file_size = excluded.file_size,
        status = 'pending',
        created_at = excluded.created_at,
        expires_at = excluded.expires_at
      `,
    )
      .bind(
        roomId,
        networkKey,
        fromPeerId,
        fromAlias,
        fromDeviceType,
        toPeerId,
        fileName,
        fileSize,
        now,
        now + NEARBY_INVITE_TTL_MS,
      )
      .run();

    return json({ ok: true, roomId });
  }

  const inviteRespondMatch = pathname.match(
    /^\/api\/p2p\/nearby\/invite\/([^/]+)\/respond$/,
  );
  if (inviteRespondMatch && request.method === "POST") {
    const roomId = inviteRespondMatch[1].trim().toLowerCase();
    const body = (await request.json().catch(() => null)) as {
      peerId?: string;
      action?: "accept" | "decline";
    } | null;

    const peerId = body?.peerId?.trim() || "";
    const action = body?.action;
    if (
      !/^[a-z0-9-]{4,32}$/.test(roomId) ||
      !/^[a-zA-Z0-9_-]{6,48}$/.test(peerId) ||
      (action !== "accept" && action !== "decline")
    ) {
      return error("Invalid response payload.", 400);
    }

    const nextStatus = action === "accept" ? "accepted" : "declined";
    const networkKey = await getNearbyNetworkKey(request);

    await env.DB.prepare(
      `
      UPDATE p2p_invites
      SET status = ?
      WHERE room_id = ? AND to_peer_id = ? AND network_key = ?
      `,
    )
      .bind(nextStatus, roomId, peerId, networkKey)
      .run();

    return json({ ok: true, status: nextStatus });
  }

  const inviteStatusMatch = pathname.match(/^\/api\/p2p\/nearby\/invite\/([^/]+)$/);
  if (inviteStatusMatch && request.method === "GET") {
    const roomId = inviteStatusMatch[1].trim().toLowerCase();
    const networkKey = await getNearbyNetworkKey(request);
    const row = await env.DB.prepare(
      "SELECT status, expires_at FROM p2p_invites WHERE room_id = ? AND network_key = ?",
    )
      .bind(roomId, networkKey)
      .first<{ status: string; expires_at: number }>();

    if (!row || row.expires_at < now) {
      return json({ status: "expired" });
    }
    return json({ status: row.status });
  }

  // Create or update signaling room
  if (pathname === "/api/p2p/room" && request.method === "POST") {
    const body = (await request.json().catch(() => null)) as {
      roomId?: string;
      offer?: unknown;
      senderIce?: unknown[];
      fileName?: string;
      fileSize?: number;
    } | null;

    const roomId = body?.roomId?.trim().toLowerCase();
    if (!roomId || !/^[a-z0-9-]{4,32}$/.test(roomId)) {
      return error("Invalid roomId.", 400);
    }

    await env.DB.prepare("DELETE FROM p2p_rooms WHERE expires_at < ?")
      .bind(now)
      .run();

    await env.DB.prepare(
      `
      INSERT INTO p2p_rooms (room_id, offer, answer, sender_ice, receiver_ice, file_name, file_size, created_at, expires_at)
      VALUES (?, ?, NULL, ?, '[]', ?, ?, ?, ?)
      ON CONFLICT(room_id) DO UPDATE SET
        offer = excluded.offer,
        answer = NULL,
        sender_ice = excluded.sender_ice,
        receiver_ice = '[]',
        file_name = excluded.file_name,
        file_size = excluded.file_size,
        expires_at = excluded.expires_at
      `,
    )
      .bind(
        roomId,
        body?.offer ? JSON.stringify(body.offer) : null,
        JSON.stringify(Array.isArray(body?.senderIce) ? body.senderIce : []),
        body?.fileName || "file",
        typeof body?.fileSize === "number" ? body.fileSize : 0,
        now,
        now + 15 * 60 * 1000,
      )
      .run();

    return json({ ok: true, roomId });
  }

  // Get room state (offer/answer/ICE/metadata)
  const roomGetMatch = pathname.match(/^\/api\/p2p\/room\/([^/]+)$/);
  if (roomGetMatch && request.method === "GET") {
    const roomId = roomGetMatch[1].trim().toLowerCase();
    const row = await env.DB.prepare(
      `SELECT room_id, offer, answer, sender_ice, receiver_ice, file_name, file_size, expires_at
       FROM p2p_rooms WHERE room_id = ?`,
    )
      .bind(roomId)
      .first<{
        room_id: string;
        offer: string | null;
        answer: string | null;
        sender_ice: string;
        receiver_ice: string;
        file_name: string | null;
        file_size: number | null;
        expires_at: number;
      }>();

    if (!row || row.expires_at < now) {
      return notFound("Room not found or expired.");
    }

    return json({
      roomId: row.room_id,
      offer: row.offer ? JSON.parse(row.offer) : null,
      answer: row.answer ? JSON.parse(row.answer) : null,
      senderIce: JSON.parse(row.sender_ice || "[]"),
      receiverIce: JSON.parse(row.receiver_ice || "[]"),
      fileName: row.file_name,
      fileSize: row.file_size,
    });
  }

  // Delete room
  if (roomGetMatch && request.method === "DELETE") {
    const roomId = roomGetMatch[1].trim().toLowerCase();
    await env.DB.prepare("DELETE FROM p2p_rooms WHERE room_id = ?")
      .bind(roomId)
      .run();
    return json({ ok: true });
  }

  // Post receiver answer
  const answerMatch = pathname.match(/^\/api\/p2p\/room\/([^/]+)\/answer$/);
  if (answerMatch && request.method === "POST") {
    const roomId = answerMatch[1].trim().toLowerCase();
    const body = (await request.json().catch(() => null)) as {
      answer?: unknown;
      receiverIce?: unknown[];
    } | null;

    if (!body?.answer) return error("Missing SDP answer.", 400);

    const existing = await env.DB.prepare(
      "SELECT receiver_ice, expires_at FROM p2p_rooms WHERE room_id = ?",
    )
      .bind(roomId)
      .first<{ receiver_ice: string; expires_at: number }>();

    if (!existing || existing.expires_at < now) {
      return notFound("Room not found or expired.");
    }

    const mergedIce = [
      ...(JSON.parse(existing.receiver_ice || "[]") as unknown[]),
      ...(Array.isArray(body.receiverIce) ? body.receiverIce : []),
    ];

    await env.DB.prepare(
      "UPDATE p2p_rooms SET answer = ?, receiver_ice = ? WHERE room_id = ?",
    )
      .bind(JSON.stringify(body.answer), JSON.stringify(mergedIce), roomId)
      .run();

    return json({ ok: true });
  }

  // Append ICE candidates
  const iceMatch = pathname.match(/^\/api\/p2p\/room\/([^/]+)\/ice$/);
  if (iceMatch && request.method === "POST") {
    const roomId = iceMatch[1].trim().toLowerCase();
    const body = (await request.json().catch(() => null)) as {
      role?: "sender" | "receiver";
      candidates?: unknown[];
    } | null;

    if (
      !body ||
      (body.role !== "sender" && body.role !== "receiver") ||
      !Array.isArray(body.candidates)
    ) {
      return error("Invalid ICE payload.", 400);
    }

    const row = await env.DB.prepare(
      "SELECT sender_ice, receiver_ice, expires_at FROM p2p_rooms WHERE room_id = ?",
    )
      .bind(roomId)
      .first<{ sender_ice: string; receiver_ice: string; expires_at: number }>();

    if (!row || row.expires_at < now) {
      return notFound("Room not found or expired.");
    }

    const col = body.role === "sender" ? "sender_ice" : "receiver_ice";
    const current = JSON.parse(
      body.role === "sender" ? row.sender_ice : row.receiver_ice,
    ) as unknown[];
    const next = [...current, ...body.candidates].slice(0, 64);

    await env.DB.prepare(`UPDATE p2p_rooms SET ${col} = ? WHERE room_id = ?`)
      .bind(JSON.stringify(next), roomId)
      .run();

    return json({ ok: true });
  }

  return notFound("P2P route not found.");
}

async function purgeExpiredRecords(env: Env) {
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();

  await env.DB.prepare(
    "DELETE FROM pastes WHERE expires_at IS NOT NULL AND expires_at <= ?",
  )
    .bind(nowIso)
    .run();

  await env.DB.prepare(
    "DELETE FROM links WHERE expires_at IS NOT NULL AND expires_at <= ?",
  )
    .bind(nowIso)
    .run();

  const expiredImages = await env.DB.prepare(
    "SELECT id, r2_key FROM images WHERE expires_at IS NOT NULL AND expires_at <= ? LIMIT 100",
  )
    .bind(nowIso)
    .all<{ id: string; r2_key: string | null }>();

  for (const row of expiredImages.results ?? []) {
    if (row.r2_key) {
      await env.FILES_BUCKET.delete(row.r2_key).catch(() => {});
    }
    await env.DB.prepare("DELETE FROM images WHERE id = ?").bind(row.id).run();
  }

  const expiredFiles = await env.DB.prepare(
    "SELECT id, r2_key FROM files WHERE expires_at IS NOT NULL AND expires_at <= ? LIMIT 100",
  )
    .bind(nowIso)
    .all<{ id: string; r2_key: string | null }>();

  for (const row of expiredFiles.results ?? []) {
    if (row.r2_key) {
      await env.FILES_BUCKET.delete(row.r2_key).catch(() => {});
    }
    await env.DB.prepare("DELETE FROM files WHERE id = ?").bind(row.id).run();
  }

  try {
    await env.DB.prepare("DELETE FROM p2p_rooms WHERE expires_at <= ?")
      .bind(nowMs)
      .run();
    await env.DB.prepare("DELETE FROM p2p_peers WHERE last_seen <= ?")
      .bind(nowMs - NEARBY_PEER_TTL_MS)
      .run();
    await env.DB.prepare("DELETE FROM p2p_invites WHERE expires_at <= ?")
      .bind(nowMs)
      .run();
  } catch {
    // p2p tables are created lazily on first P2P session
  }
}

export default {
  async fetch(request: Request, env: Env) {
    try {
      const url = new URL(request.url);
      if (request.method !== "OPTIONS" && url.pathname.startsWith("/api/p2p/")) {
        const p2pResponse = await handleP2pRoutes(url.pathname, request, env);
        if (p2pResponse) return applyResponseHeaders(p2pResponse, request);
      }
      const response = await route(request, env);
      return applyResponseHeaders(response, request);
    } catch (caughtError) {
      console.error(caughtError);

      return applyResponseHeaders(
        json(
          {
            error:
              caughtError instanceof Error
                ? caughtError.message
                : "Internal server error.",
          },
          {
            status: 500,
          },
        ),
        request,
      );
    }
  },

  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ) {
    ctx.waitUntil(purgeExpiredRecords(env));
  },
};
