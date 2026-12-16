import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { CONFIG } from "../config.js";

const execFileAsync = promisify(execFile);
const TEMP_KEY_PATH = path.join(os.tmpdir(), "toolverse-azure-ssh-key");

function resolveKeyPath(): string {
  if (CONFIG.sshKeyPath) {
    if (!fs.existsSync(CONFIG.sshKeyPath)) {
      throw new Error(`SSH key file not found at ${CONFIG.sshKeyPath}`);
    }
    return CONFIG.sshKeyPath;
  }

  if (!CONFIG.sshKey) {
    throw new Error(
      "AZURE_VM_SSH_KEY (or AZURE_VM_SSH_KEY_PATH) is not set in .env.",
    );
  }

  let keyContent = CONFIG.sshKey;
  if (!keyContent.includes("-----BEGIN")) {
    // Support base64-encoded private keys in .env
    keyContent = Buffer.from(keyContent, "base64").toString("utf8");
  } else {
    keyContent = keyContent.replace(/\\n/g, "\n");
  }

  if (!keyContent.endsWith("\n")) {
    keyContent += "\n";
  }

  fs.writeFileSync(TEMP_KEY_PATH, keyContent, { mode: 0o600 });
  fs.chmodSync(TEMP_KEY_PATH, 0o600);
  return TEMP_KEY_PATH;
}

export async function runAzureSshCommand(command: string): Promise<string> {
  if (!CONFIG.sshHost || !CONFIG.sshUser) {
    throw new Error("AZURE_VM_HOST and AZURE_VM_USER must be configured.");
  }

  const keyPath = resolveKeyPath();
  const args = [
    "-i",
    keyPath,
    "-p",
    String(CONFIG.sshPort || 22),
    "-o",
    "StrictHostKeyChecking=accept-new",
    "-o",
    "BatchMode=yes",
    "-o",
    "ConnectTimeout=10",
    `${CONFIG.sshUser}@${CONFIG.sshHost}`,
    command,
  ];

  try {
    const { stdout, stderr } = await execFileAsync("ssh", args, {
      timeout: 30_000,
      maxBuffer: 1024 * 1024,
    });
    const combined = [stdout, stderr].filter(Boolean).join("\n").trim();
    return combined || "(command exited 0 with no output)";
  } catch (err) {
    const e = err as {
      code?: number | string;
      stdout?: string;
      stderr?: string;
      message?: string;
    };
    const details = [e.stdout, e.stderr, e.message].filter(Boolean).join("\n").trim();
    throw new Error(details || "SSH command failed.");
  }
}
