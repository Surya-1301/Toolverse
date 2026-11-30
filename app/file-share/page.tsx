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
      "Copy the room code or link, or scan the QR code from the receiving device.",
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
      "Open the link or enter the room code in the Receive tab to download immediately.",
    icon: <ArrowDownToLine className="h-5 w-5" />,
  },
  {
    title: "Send another anytime",
    description:
      "Click Reset to start a fresh room without reloading the page.",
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

      {/* Desktop/tablet: HowToUse card layout. */}
      <div className="hidden md:block">
        <HowToUse
          title="How to use File Sharing"
          subtitle=""
          steps={howToSteps}
        />
      </div>

      {/* Mobile only: compact row layout. */}
      <section className="mt-10 md:hidden" aria-labelledby="mobile-how-to-use-title">
        <div className="mx-auto max-w-xl">
          <h2
            id="mobile-how-to-use-title"
            className="text-center text-2xl font-bold tracking-tight text-white light:text-slate-900"
          >
            How to use File Sharing
          </h2>

          <div className="mt-6 space-y-3">
            {howToSteps.slice(0, 4).map((step) => (
              <div
                key={step.title}
                className="flex items-center gap-4 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-4 light:border-slate-900/10 light:bg-white"
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/5 text-slate-300 ring-1 ring-white/10 light:bg-slate-100 light:text-slate-700 light:ring-slate-200">
                  {step.icon}
                </div>

                <div className="min-w-0 flex-1 text-left">
                  <h3 className="text-sm font-semibold text-white light:text-slate-900">
                    {step.title}
                  </h3>
                  <p className="mt-1 text-xs leading-5 text-slate-400 light:text-slate-600">
                    {step.description}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </Container>
  );
}
