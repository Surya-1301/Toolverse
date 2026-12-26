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
    "LogLevel=ERROR",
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

const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export async function manageAzureEnv(
  action: "list" | "set" | "rm",
  key?: string,
  value?: string,
): Promise<string> {
  if (action !== "list") {
    if (!key || !ENV_KEY_RE.test(key)) {
      throw new Error(
        "Invalid env key. Use letters, digits, and underscores (e.g. COOKIES_B64).",
      );
    }
  }

  const payloadB64 = Buffer.from(
    JSON.stringify({
      action,
      key: key || "",
      value: value ?? "",
    }),
    "utf8",
  ).toString("base64");

  const pyScript = [
    "import base64, json, os, subprocess, sys",
    `p = json.loads(base64.b64decode('${payloadB64}').decode('utf-8'))`,
    "env_path = os.path.expanduser('~/Toolverse/download-server/.env')",
    "os.makedirs(os.path.dirname(env_path), exist_ok=True)",
    "lines = open(env_path, 'r', encoding='utf-8').read().splitlines() if os.path.exists(env_path) else []",
    "act, key, val = p['action'], p['key'], p['value']",
    "def mask(v):",
    "  return '***' if len(v) <= 6 else f'{v[:3]}...{v[-3:]} ({len(v)} chars)'",
    "if act == 'list':",
    "  items = []",
    "  for l in lines:",
    "    s = l.strip()",
    "    if not s or s.startswith('#') or '=' not in s: continue",
    "    k, v = s.split('=', 1)",
    "    items.append(f'{k.strip()} = {mask(v.strip())}')",
    "  print('\\n'.join(sorted(items)) if items else '(no env vars in .env)')",
    "  sys.exit(0)",
    "new_lines = []",
    "found = False",
    "for l in lines:",
    "  s = l.strip()",
    "  if s and not s.startswith('#') and '=' in s and s.split('=', 1)[0].strip() == key:",
    "    found = True",
    "    if act == 'set':",
    "      new_lines.append(f'{key}={val}')",
    "    continue",
    "  new_lines.append(l)",
    "if act == 'set' and not found:",
    "  new_lines.append(f'{key}={val}')",
    "if act == 'rm' and not found:",
    "  print(f'{key} was not present in .env')",
    "  sys.exit(0)",
    "with open(env_path, 'w', encoding='utf-8') as f:",
    "  f.write('\\n'.join(new_lines).rstrip('\\n') + '\\n' if new_lines else '')",
    "compose_dir = os.path.expanduser('~/Toolverse/download-server')",
    "res = subprocess.run(['docker', 'compose', '-f', 'docker-compose.azure.yml', 'up', '-d', '--no-build', 'yt-backend', 'ye-backend', 'image-backend', 'caddy'], cwd=compose_dir, capture_output=True, text=True)",
    "verb = f'Set {key}={mask(val)}' if act == 'set' else f'Removed {key}'",
    "status = 'containers reconciled' if res.returncode == 0 else f'compose warning: {res.stderr.strip()}'",
    "print(f'{verb} ({status})')",
  ].join("\n");

  const pyB64 = Buffer.from(pyScript, "utf8").toString("base64");
  return runAzureSshCommand(
    `python3 -c "import base64; exec(base64.b64decode('${pyB64}').decode('utf-8'))"`,
  );
}
