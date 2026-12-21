"use client";

import { BackButton } from "@/components/BackButton";

import {
  ArrowRight,
  Clapperboard,
  FileAudio,
  Music,
  MonitorUp,
} from "lucide-react";
import Link from "next/link";
import { Container } from "@/components/Container";

const tools = [
  {
    title: "YouTube Downloader",
    description:
      "Download YouTube videos up to 4K, MP3 audio, 4K thumbnails, and SRT/VTT/TXT subtitles.",
    href: "/youtube-downloader/",
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-6 w-6"
      >
        <path d="M2.5 17a24.12 24.12 0 0 1 0-10 2 2 0 0 1 1.4-1.4 49.56 49.56 0 0 1 16.2 0A2 2 0 0 1 21.5 7a24.12 24.12 0 0 1 0 10 2 2 0 0 1-1.4 1.4 49.55 49.55 0 0 1-16.2 0A2 2 0 0 1 2.5 17" />
        <path d="m10 15 5-3-5-3v6Z" />
      </svg>
    ),
  },
  {
    title: "FB & IG Downloader",
    description: "Download Facebook & Instagram reels, videos, posts, carousels, and stories in HD.",
    href: "/fb-ig-downloader/",
    icon: (
      <div className="flex items-center justify-center gap-1">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-[18px] w-[18px]"
        >
          <rect width="20" height="20" x="2" y="2" rx="5" ry="5" />
          <path d="M13 22v-9.5a3.5 3.5 0 0 1 3.5-3.5H18" />
          <path d="M10 14h6" />
        </svg>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-[18px] w-[18px]"
        >
          <rect width="20" height="20" x="2" y="2" rx="5" ry="5" />
          <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
          <line x1="17.5" x2="17.51" y1="6.5" y2="6.5" />
        </svg>
      </div>
    ),
  },
  {
    title: "All-in-One Video Downloader",
    description:
      "Download videos and images from social media and video platforms in HD.",
    href: "/video-downloader/",
    icon: <Clapperboard className="h-6 w-6" />,
  },
  {
    title: "Audio Downloader",
    description:
      "Download MP3, FLAC, M4A, OGG, WAV, and OPUS audio with playlist support.",
    href: "/music-downloader/",
    icon: <Music className="h-6 w-6" />,
  },
  {
    title: "Audio Converter",
    description:
      "Convert audio or extract MP3 from video files.",
    href: "/audio-converter/",
    icon: <FileAudio className="h-6 w-6" />,
  },
  {
    title: "Screen Recorder",
    description:
      "Record your screen, window, or browser tab and download it as a WebM video.",
    href: "/screen-recorder/",
    icon: <MonitorUp className="h-6 w-6" />,
  },
];

function RelatedToolCard({
  title,
  description,
  href,
  icon,
}: {
  title: string;
  description: string;
  href: string;
  icon: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="apple-glass group relative overflow-hidden rounded-3xl p-6 transition-all duration-200 hover:-translate-y-1 hover:border-sky-400/50 hover:bg-white/[0.07] hover:shadow-2xl hover:shadow-sky-500/15 max-sm:rounded-[22px] max-sm:p-4.5"
    >
      <div className="apple-specular opacity-60 group-hover:opacity-100 transition-opacity" />
      <div className="flex items-start gap-4 max-sm:gap-3.5">
        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-500/20 to-cyan-500/20 text-sky-300 border border-sky-400/20 shadow-md shadow-sky-500/10 transition group-hover:scale-105 group-hover:text-sky-200 light:text-sky-600 light:border-sky-500/20 max-sm:h-[54px] max-sm:w-[54px] max-sm:rounded-[18px] max-sm:[&>svg]:h-6 max-sm:[&>svg]:w-6">
          {icon}
        </div>

        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold text-white light:text-slate-900 max-sm:text-[17px] max-sm:leading-snug">{title}</h2>

          <p className="mt-2 text-sm leading-6 text-slate-400 light:text-slate-600 max-sm:mt-1.5 max-sm:text-[13.5px] max-sm:leading-relaxed max-sm:line-clamp-2">
            {description}
          </p>

          <div className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-sky-400 group-hover:text-sky-300 max-sm:mt-4 max-sm:text-[13.5px]">
            Open tool
            <ArrowRight className="h-4 w-4 transition group-hover:translate-x-1 max-sm:h-4 max-sm:w-4" />
          </div>
        </div>
      </div>
    </Link>
  );
}

export default function DownloadToolsPage() {
  return (
    <Container className="py-12 sm:py-16">
      <div className="mb-8">
        <BackButton fallbackHref="/tools" />
      </div>

      <div className="mx-auto mt-8 max-w-3xl text-center">
        <h1 className="text-3xl font-bold tracking-tight text-white sm:text-5xl light:text-slate-900">
          Download Tools
        </h1>

        <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">
          Download videos, music, reels, and convert audio — all from your browser.
        </p>
      </div>

      <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {tools.map((tool) => (
          <RelatedToolCard key={tool.title} {...tool} />
        ))}
      </div>
    </Container>
  );
}

