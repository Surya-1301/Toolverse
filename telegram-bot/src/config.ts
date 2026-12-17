import "dotenv/config";
import fs from "node:fs";
import path from "node:path";

function stripTrailingSlash(url: string | undefined, fallback = ""): string {
  const value = (url || fallback).trim();
  return value.replace(/\/+$/, "");
}

export const CONFIG = {
  botToken: (process.env.TELEGRAM_BOT_TOKEN || "").trim(),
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
  perGroupCommands: new Map<number, Set<string>>(),
  groupCooldownSec: Math.max(0, Number(process.env.GROUP_COOLDOWN_SEC ?? 15) || 0),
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
      perGroupCommands?: Record<string, string[]>;
      groupCooldownSec?: number;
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
    if (raw.perGroupCommands && typeof raw.perGroupCommands === "object") {
      CONFIG.perGroupCommands.clear();
      for (const [gidStr, cmds] of Object.entries(raw.perGroupCommands)) {
        const gid = Number(gidStr);
        if (!Number.isInteger(gid) || gid === 0 || !Array.isArray(cmds)) continue;
        const set = new Set(
          cmds.map((c) => String(c).trim().replace(/^\//, "").toLowerCase()).filter(Boolean),
        );
        CONFIG.perGroupCommands.set(gid, set);
      }
    }
    if (typeof raw.groupCooldownSec === "number" && raw.groupCooldownSec >= 0) {
      CONFIG.groupCooldownSec = raw.groupCooldownSec;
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
    const perGroupObj: Record<string, string[]> = {};
    for (const [gid, set] of CONFIG.perGroupCommands.entries()) {
      perGroupObj[String(gid)] = [...set];
    }
    fs.writeFileSync(
      POLICY_PATH,
      JSON.stringify(
        {
          allowedGroupIds: [...CONFIG.allowedGroupIds],
          groupAllowedCommands: [...CONFIG.groupAllowedCommands],
          perGroupCommands: perGroupObj,
          groupCooldownSec: CONFIG.groupCooldownSec,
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

export interface GroupStatEntry {
  title?: string;
  totalCommands: number;
  downloads: number;
  commands: Record<string, number>;
  lastActiveAt: string;
}

const STATS_PATH = path.resolve(process.cwd(), "group-stats.json");
export const groupStats = new Map<number, GroupStatEntry>();

function loadGroupStats(): void {
  try {
    if (!fs.existsSync(STATS_PATH)) return;
    const raw = JSON.parse(fs.readFileSync(STATS_PATH, "utf8")) as Record<string, GroupStatEntry>;
    if (!raw || typeof raw !== "object") return;
    for (const [gidStr, entry] of Object.entries(raw)) {
      const gid = Number(gidStr);
      if (Number.isInteger(gid) && gid !== 0 && entry) {
        groupStats.set(gid, entry);
      }
    }
  } catch {
    /* ignore corrupt stats file */
  }
}

export function saveGroupStats(): void {
  try {
    const obj: Record<string, GroupStatEntry> = {};
    for (const [gid, entry] of groupStats.entries()) {
      obj[String(gid)] = entry;
    }
    fs.writeFileSync(STATS_PATH, JSON.stringify(obj, null, 2), "utf8");
  } catch {
    /* ignore write error */
  }
}

loadGroupStats();

export function assertBotToken(): string {
  if (!CONFIG.botToken) {
    throw new Error(
      "Missing TELEGRAM_BOT_TOKEN. Copy .env.example to .env and set your token from @BotFather.",
    );
  }
  return CONFIG.botToken;
}
