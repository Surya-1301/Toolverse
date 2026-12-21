export type NearbyDeviceType = "phone" | "tablet" | "laptop" | "desktop";

export type NearbyIdentity = {
  peerId: string;
  alias: string;
  deviceType: NearbyDeviceType;
};

const ALIAS_KEY = "toolverse_device_alias";
const PEER_ID_KEY = "toolverse_nearby_peer_id";

const ADJECTIVES = [
  "Amber",
  "Azure",
  "Bright",
  "Calm",
  "Cedar",
  "Cobalt",
  "Coral",
  "Crisp",
  "Drift",
  "Ember",
  "Frost",
  "Gold",
  "Harbor",
  "Jade",
  "Lively",
  "Misty",
  "Nova",
  "Pine",
  "Rapid",
  "River",
  "Silver",
  "Solar",
  "Swift",
  "Velvet",
];

const ANIMALS = [
  "Badger",
  "Condor",
  "Dolphin",
  "Falcon",
  "Finch",
  "Fox",
  "Gecko",
  "Hawk",
  "Heron",
  "Koala",
  "Lemur",
  "Lynx",
  "Marten",
  "Otter",
  "Owl",
  "Panda",
  "Puffin",
  "Raven",
  "Robin",
  "Seal",
  "Spark",
  "Swan",
  "Tiger",
  "Wolf",
];

function randomItem<T>(list: T[]): T {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return list[arr[0] % list.length];
}

export function generateRandomAlias(): string {
  return `${randomItem(ADJECTIVES)} ${randomItem(ANIMALS)}`;
}

export function detectNearbyDeviceType(): NearbyDeviceType {
  if (typeof navigator === "undefined") return "desktop";
  const ua = navigator.userAgent || "";
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua)) return "tablet";
  if (/Android/i.test(ua) && !/Mobile/i.test(ua)) return "tablet";
  if (/iPhone|iPod|Android.*Mobile|Mobile/i.test(ua)) return "phone";
  if (/Macintosh|Mac OS X|Windows NT|CrOS/i.test(ua)) return "laptop";
  return "desktop";
}

function generatePeerId(): string {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  return (
    "p_" +
    Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
  );
}

export function loadOrCreateIdentity(): NearbyIdentity {
  let peerId = "";
  let alias = "";

  try {
    peerId = sessionStorage.getItem(PEER_ID_KEY) || "";
    if (!/^[a-zA-Z0-9_-]{6,48}$/.test(peerId)) {
      peerId = generatePeerId();
      sessionStorage.setItem(PEER_ID_KEY, peerId);
    }
  } catch {
    peerId = generatePeerId();
  }

  try {
    alias = (localStorage.getItem(ALIAS_KEY) || "").trim().slice(0, 32);
    if (!alias) {
      alias = generateRandomAlias();
      localStorage.setItem(ALIAS_KEY, alias);
    }
  } catch {
    alias = generateRandomAlias();
  }

  return {
    peerId,
    alias,
    deviceType: detectNearbyDeviceType(),
  };
}

export function saveDeviceAlias(alias: string): string {
  const clean = alias.trim().slice(0, 32) || generateRandomAlias();
  try {
    localStorage.setItem(ALIAS_KEY, clean);
  } catch {
    // ignore storage errors
  }
  return clean;
}
