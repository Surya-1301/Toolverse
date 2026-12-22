const stripSlash = (u: string) => u.trim().replace(/\/+$/, "");

/** yt-dlp backend: YouTube, Instagram Reels, and Music downloaders. */
export const PRIVATE_YT_BACKEND = stripSlash(
  process.env.NEXT_PUBLIC_YT_BACKEND || "https://toolverse-backend.centralindia.cloudapp.azure.com",
);

/** YoutubeExplode backend (.NET 8): specialized alternative for YouTube. */
export const PRIVATE_YE_BACKEND = stripSlash(
  process.env.NEXT_PUBLIC_YE_BACKEND || "https://toolverse-backend.centralindia.cloudapp.azure.com/ye",
);

export const PRIVATE_YT_KEY = "";
