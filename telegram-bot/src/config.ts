import "dotenv/config";
import fs from "node:fs";
import path from "node:path";

function stripTrailingSlash(url: string | undefined, fallback = ""): string {
  const value = (url || fallback).trim();
  return value.replace(/\/+$/, "");
}

export const CONFIG = {
  botToken: (process.env.TELEGRAM_BOT_TOKEN || "").trim(),
  telegramApiRoot: stripTrailingSlash(
    process.env.TELEGRAM_API_ROOT,
    "https://api.telegram.org",
  ),
  maxUploadMb: Math.max(
    1,
    Number(
      process.env.TELEGRAM_MAX_UPLOAD_MB ||
        (process.env.TELEGRAM_API_ROOT ? 1024 : 48),
    ),
  ),
  botMode: (process.env.BOT_MODE || "polling").trim().toLowerCase(),
  webhookUrl: stripTrailingSlash(process.env.WEBHOOK_URL),
  port: Number(process.env.PORT || 3001),
  webUrl: stripTrailingSlash(
    process.env.TOOLVERSE_WEB_URL,
    "https://toolversee.site",
  ),
  apiBase: stripTrailingSlash(
    process.env.TOOLVERSE_API_BASE,
    "https://api.toolversee.site",
  ),
  ytBackend: stripTrailingSlash(
    process.env.TOOLVERSE_YT_BACKEND,
    "https://toolverse-backend.centralindia.cloudapp.azure.com",
  ),
  imageBackend: stripTrailingSlash(
    process.env.TOOLVERSE_IMAGE_BACKEND,
    "https://toolverse-backend.centralindia.cloudapp.azure.com",
  ),
  adminIds: new Set(
    (process.env.ADMIN_TELEGRAM_IDS || "")
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0),
  ),
  allowedGroupIds: new Set(
    (process.env.ALLOWED_GROUP_IDS || "")
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n !== 0),
  ),
  groupAllowedCommands: new Set(
    (process.env.GROUP_ALLOWED_COMMANDS || "")
      .split(",")
      .map((s) => s.trim().replace(/^\//, "").toLowerCase())
      .filter(Boolean),
  ),
  groupAutoDetect: (process.env.GROUP_AUTO_DETECT || "false").trim().toLowerCase() === "true",
  sshHost: (process.env.AZURE_VM_HOST || "toolverse-backend.centralindia.cloudapp.azure.com").trim(),
  sshUser: (process.env.AZURE_VM_USER || "azureuser").trim(),
  sshPort: Number(process.env.AZURE_VM_PORT || 22),
  sshKey: (process.env.AZURE_VM_SSH_KEY || "").trim(),
  sshKeyPath: (process.env.AZURE_VM_SSH_KEY_PATH || "").trim(),
};

const POLICY_PATH = path.resolve(process.cwd(), "group-policy.json");

export function loadGroupPolicy(): void {
  try {
    if (!fs.existsSync(POLICY_PATH)) return;
    const raw = JSON.parse(fs.readFileSync(POLICY_PATH, "utf8")) as {
      allowedGroupIds?: number[];
      groupAllowedCommands?: string[];
      groupAutoDetect?: boolean;
    };
    if (Array.isArray(raw.allowedGroupIds)) {
      CONFIG.allowedGroupIds.clear();
      for (const id of raw.allowedGroupIds) {
        if (Number.isInteger(id) && id !== 0) CONFIG.allowedGroupIds.add(id);
      }
    }
    if (Array.isArray(raw.groupAllowedCommands)) {
      CONFIG.groupAllowedCommands.clear();
      for (const c of raw.groupAllowedCommands) {
        const clean = String(c).trim().replace(/^\//, "").toLowerCase();
        if (clean) CONFIG.groupAllowedCommands.add(clean);
      }
    }
    if (typeof raw.groupAutoDetect === "boolean") {
      CONFIG.groupAutoDetect = raw.groupAutoDetect;
    }
  } catch {
    /* ignore corrupt policy file */
  }
}

export function saveGroupPolicy(): void {
  try {
    fs.writeFileSync(
      POLICY_PATH,
      JSON.stringify(
        {
          allowedGroupIds: [...CONFIG.allowedGroupIds],
          groupAllowedCommands: [...CONFIG.groupAllowedCommands],
          groupAutoDetect: CONFIG.groupAutoDetect,
        },
        null,
        2,
      ),
      "utf8",
    );
  } catch {
    /* ignore write error on read-only fs */
  }
}

loadGroupPolicy();

export function assertBotToken(): string {
  if (!CONFIG.botToken) {
    throw new Error(
      "Missing TELEGRAM_BOT_TOKEN. Copy .env.example to .env and set your token from @BotFather.",
    );
  }
  return CONFIG.botToken;
}
