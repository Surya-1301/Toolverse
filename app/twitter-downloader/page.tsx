"use client";

import { Check, ClipboardPaste, Download, Film, Image as ImageIcon, Link2 } from "lucide-react";
import { SocialMediaDownloader } from "@/components/SocialMediaDownloader";

export default function TwitterDownloaderPage() {
  return (
    <SocialMediaDownloader
      platform="twitter"
      title="X / Twitter Video & GIF Downloader"
      subtitle="Download X (Twitter) videos, GIFs, and high-resolution images in MP4 & JPG — free, fast, private."
      inputLabel="X / Twitter Post URL"
      placeholder="https://x.com/user/status/... or https://twitter.com/user/status/..."
      invalidUrlMessage="Please enter a valid X or Twitter post URL (x.com or twitter.com)."
      defaultFilename="x_media"
      howToTitle="How to use the X / Twitter Downloader"
      dpdpPurpose="fetching and downloading public X (Twitter) videos, GIFs, and images from the URL you provide"
      howToSteps={[
        {
          title: "Find the X / Twitter post",
          description: "Open the tweet containing the video, GIF, or photo you want to save.",
          icon: <Film className="h-5 w-5" />,
        },
        {
          title: "Copy post link",
          description: "Click Share → Copy link to post to copy the x.com or twitter.com URL.",
          icon: <Link2 className="h-5 w-5" />,
        },
        {
          title: "Paste the URL",
          description: "Paste the link into the box above or use the clipboard button.",
          icon: <ClipboardPaste className="h-5 w-5" />,
        },
        {
          title: "Fetch media",
          description: "Click Fetch media to extract all available MP4 qualities and images.",
          icon: <Download className="h-5 w-5" />,
        },
        {
          title: "Pick quality or photo",
          description: "Choose your preferred HD MP4 video, GIF-as-MP4, or original photo.",
          icon: <ImageIcon className="h-5 w-5" />,
        },
        {
          title: "Save to device",
          description: "Download directly to your phone or desktop in seconds.",
          icon: <Check className="h-5 w-5" />,
        },
      ]}
    />
  );
}
