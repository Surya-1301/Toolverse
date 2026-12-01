"use client";

import { BackButton } from "@/components/BackButton";
import { Container } from "@/components/Container";
import { HowToUse } from "@/components/HowToUse";
import { P2pFileTransfer } from "@/components/P2pFileTransfer";
import { ArrowDownToLine, Copy, FileUp, QrCode, ShieldCheck, Wifi } from "lucide-react";

const howToSteps = [
  {
    title: "Select files",
    description:
      "Pick any file or drop multiple files (auto-zipped in-browser) with no server size limit.",
    icon: <FileUp className="h-5 w-5" />,
  },
  {
    title: "Share code, link, or QR",
    description:
      "Copy the share code or link, or scan the QR code from the receiving device.",
    icon: <QrCode className="h-5 w-5" />,
  },
  {
    title: "Direct encrypted transfer",
    description:
      "Files stream directly browser-to-browser via WebRTC with end-to-end DTLS encryption.",
    icon: <ShieldCheck className="h-5 w-5" />,
  },
  {
    title: "Zero server upload",
    description:
      "Nothing is uploaded to or stored on any server. Just keep the sender tab open until done.",
    icon: <Wifi className="h-5 w-5" />,
  },
  {
    title: "Receive from anywhere",
    description:
      "Open the link or enter the share code in the Receive tab to download immediately.",
    icon: <ArrowDownToLine className="h-5 w-5" />,
  },
  {
    title: "Send another anytime",
    description:
      "Click Reset to start a fresh server without reloading the page.",
    icon: <Copy className="h-5 w-5" />,
  },
];

export default function FileSharePage() {
  return (
    <Container className="py-12 sm:py-16">
      <div className="mb-8">
        <BackButton fallbackHref="/tools" />
      </div>

      <div className="mx-auto max-w-3xl text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
           File Sharing
        </h1>

        <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">
          Transfer files directly device-to-device with zero server upload and no file
          size limit.
        </p>
      </div>

      <P2pFileTransfer />

      <HowToUse
        title="How to use File Sharing"
        subtitle=""
        steps={howToSteps}
      />
    </Container>
  );
}
