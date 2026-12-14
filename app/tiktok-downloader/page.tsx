"use client";

import { Check, ClipboardPaste, Download, Film, Link2, Music } from "lucide-react";
import { SocialMediaDownloader } from "@/components/SocialMediaDownloader";

export default function TikTokDownloaderPage() {
  return (
    <SocialMediaDownloader
      platform="tiktok"
      title="TikTok Downloader"
      subtitle="Download TikTok videos without watermark, photo slideshows, and MP3 audio in HD — free, fast, private."
      inputLabel="TikTok URL"
      placeholder="https://www.tiktok.com/@user/video/... or https://vm.tiktok.com/..."
      invalidUrlMessage="Please enter a valid TikTok URL (tiktok.com or vm.tiktok.com)."
      defaultFilename="tiktok_video"
      howToTitle="How to use the TikTok Downloader"
      dpdpPurpose="fetching and downloading public TikTok videos, slideshows, and audio from the URL you provide"
      howToSteps={[
        {
          title: "Open the TikTok post",
          description: "Find the TikTok video or photo slideshow you want to save.",
          icon: <Film className="h-5 w-5" />,
        },
        {
          title: "Copy the link",
          description: "Tap Share → Copy link to copy the tiktok.com or vm.tiktok.com URL.",
          icon: <Link2 className="h-5 w-5" />,
        },
        {
          title: "Paste the URL",
          description: "Paste the link above or tap the clipboard button to fill it automatically.",
          icon: <ClipboardPaste className="h-5 w-5" />,
        },
        {
          title: "Fetch media",
          description: "Click Fetch media to load watermark-free MP4, photo slides, and MP3 options.",
          icon: <Download className="h-5 w-5" />,
        },
        {
          title: "Choose format",
          description: "Pick No-Watermark MP4, original photos, or MP3 sound.",
          icon: <Music className="h-5 w-5" />,
        },
        {
          title: "Save offline",
          description: "The file downloads directly to your device for offline viewing.",
          icon: <Check className="h-5 w-5" />,
        },
      ]}
    />
  );
}
