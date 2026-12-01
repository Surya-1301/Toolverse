import Link from "next/link";
import { ShieldCheck } from "lucide-react";

interface DpdpNoticeProps {
  /** Short description of what is transmitted and why. */
  purpose: string;
  className?: string;
}

/**
 * Concise DPDP point-of-collection notice for server-backed tools.
 */
export function DpdpNotice({ purpose, className = "" }: DpdpNoticeProps) {
  return (
    <p
      className={`flex items-start gap-2 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2 text-xs leading-relaxed text-slate-400 light:border-slate-200 light:bg-slate-50 light:text-slate-600 ${className}`}
    >
      <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400 light:text-sky-600" />
      <span>
        <strong className="font-medium text-slate-300 light:text-slate-800">
          Privacy Notice (DPDP):
        </strong>{" "}
        {purpose} By submitting, you consent to this processing.{" "}
        <Link
          href="/privacy/"
          className="underline decoration-sky-400/50 underline-offset-2 hover:text-sky-300 light:hover:text-sky-700"
        >
          Privacy Policy
        </Link>
        .
      </span>
    </p>
  );
}
