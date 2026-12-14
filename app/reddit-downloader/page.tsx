"use client";

import { Check, ClipboardPaste, Download, Film, Image as ImageIcon, Link2 } from "lucide-react";
import { SocialMediaDownloader } from "@/components/SocialMediaDownloader";

export default function RedditDownloaderPage() {
  return (
    <SocialMediaDownloader
      platform="reddit"
      title="Reddit Video Downloader"
      subtitle="Download Reddit videos with audio, GIFs, and gallery images in full HD — free, fast, private."
      inputLabel="Reddit Post URL"
      placeholder="https://www.reddit.com/r/.../comments/... or https://redd.it/..."
      invalidUrlMessage="Please enter a valid Reddit post URL (reddit.com or redd.it)."
      defaultFilename="reddit_media"
      howToTitle="How to use the Reddit Downloader"
      dpdpPurpose="fetching and downloading public Reddit videos, GIFs, and images from the URL you provide"
      howToSteps={[
        {
          title: "Open the Reddit post",
          description: "Find the Reddit post with the video, GIF, or image gallery you want.",
          icon: <Film className="h-5 w-5" />,
        },
        {
          title: "Copy the link",
          description: "Tap Share → Copy Link to copy the reddit.com or redd.it URL.",
          icon: <Link2 className="h-5 w-5" />,
        },
        {
          title: "Paste the URL",
          description: "Paste the link above or tap the clipboard button to paste automatically.",
          icon: <ClipboardPaste className="h-5 w-5" />,
        },
        {
          title: "Fetch media",
          description: "Click Fetch media to load the video (with merged audio) or images.",
          icon: <Download className="h-5 w-5" />,
        },
        {
          title: "Choose format",
          description: "Select the HD MP4 video or individual gallery images to save.",
          icon: <ImageIcon className="h-5 w-5" />,
        },
        {
          title: "Save offline",
          description: "The file downloads directly to your device with audio included.",
          icon: <Check className="h-5 w-5" />,
        },
      ]}
    />
  );
}
