import fs from "node:fs";
import http from "node:http";

const DOCKER_SOCKET = "/var/run/docker.sock";

export const ALLOWED_SERVICES: Record<string, string> = {
  "yt-backend": "toolverse-yt-backend",
  "ye-backend": "toolverse-ye-backend",
  "image-backend": "toolverse-image-backend",
  caddy: "toolverse-caddy",
  "telegram-bot": "toolverse-telegram-bot",
};

export function hasDockerSocket(): boolean {
  try {
    return fs.existsSync(DOCKER_SOCKET);
  } catch {
    return false;
  }
}

function dockerRequest(
  method: "GET" | "POST",
  path: string,
): Promise<{ status: number; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath: DOCKER_SOCKET,
        path,
        method,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          resolve({
            status: res.statusCode || 500,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.on("error", reject);
    req.setTimeout(10_000, () => {
      req.destroy(new Error("Docker socket request timed out."));
    });
    req.end();
  });
}

export interface DockerContainerSummary {
  name: string;
  state: string;
  status: string;
  image: string;
}

export async function listToolverseContainers(): Promise<
  DockerContainerSummary[]
> {
  if (!hasDockerSocket()) {
    throw new Error("Docker socket (/var/run/docker.sock) is not mounted.");
  }
  const { status, body } = await dockerRequest(
    "GET",
    "/containers/json?all=true",
  );
  if (status >= 400) {
    throw new Error(`Docker API error (${status}): ${body.toString("utf8")}`);
  }
  const raw = JSON.parse(body.toString("utf8")) as Array<{
    Names?: string[];
    State?: string;
    Status?: string;
    Image?: string;
  }>;

  const allowedNames = new Set(Object.values(ALLOWED_SERVICES));
  return raw
    .map((c) => ({
      name: (c.Names?.[0] || "").replace(/^\//, ""),
      state: c.State || "unknown",
      status: c.Status || "",
      image: c.Image || "",
    }))
    .filter((c) => allowedNames.has(c.name));
}

function demuxDockerLogs(buf: Buffer): string {
  // Docker multiplexed stream frames have an 8-byte header: [type(1), 0,0,0, size(4 BE)]
  const lines: string[] = [];
  let offset = 0;
  while (offset + 8 <= buf.length) {
    const streamType = buf[offset];
    if (streamType !== 1 && streamType !== 2 && streamType !== 0) {
      return buf.toString("utf8");
    }
    const frameSize = buf.readUInt32BE(offset + 4);
    offset += 8;
    const end = Math.min(offset + frameSize, buf.length);
    lines.push(buf.subarray(offset, end).toString("utf8"));
    offset = end;
  }
  return lines.join("") || buf.toString("utf8");
}

export async function getContainerLogs(
  serviceAlias: string,
  tail = 40,
): Promise<string> {
  const containerName = ALLOWED_SERVICES[serviceAlias];
  if (!containerName) {
    throw new Error(
      `Unknown service "${serviceAlias}". Allowed: ${Object.keys(ALLOWED_SERVICES).join(", ")}`,
    );
  }
  if (!hasDockerSocket()) {
    throw new Error("Docker socket (/var/run/docker.sock) is not mounted.");
  }
  const safeTail = Math.min(Math.max(5, tail), 120);
  const { status, body } = await dockerRequest(
    "GET",
    `/containers/${encodeURIComponent(containerName)}/logs?stdout=true&stderr=true&tail=${safeTail}`,
  );
  if (status >= 400) {
    throw new Error(`Docker logs failed (${status}): ${body.toString("utf8")}`);
  }
  return demuxDockerLogs(body).trim() || "(no log output)";
}

export async function restartContainer(serviceAlias: string): Promise<string> {
  const containerName = ALLOWED_SERVICES[serviceAlias];
  if (!containerName) {
    throw new Error(
      `Unknown service "${serviceAlias}". Allowed: ${Object.keys(ALLOWED_SERVICES).join(", ")}`,
    );
  }
  if (!hasDockerSocket()) {
    throw new Error("Docker socket (/var/run/docker.sock) is not mounted.");
  }
  const { status, body } = await dockerRequest(
    "POST",
    `/containers/${encodeURIComponent(containerName)}/restart?t=5`,
  );
  if (status >= 400) {
    throw new Error(
      `Docker restart failed (${status}): ${body.toString("utf8")}`,
    );
  }
  return containerName;
}
