"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Download, FileText, Flag, Mail, Newspaper, ShieldCheck } from "lucide-react";
import { isNative } from "@/lib/capacitor";

const footerLinks = [
  {
    label: "Blog",
    href: "/blog/",
    icon: Newspaper,
    hideInNative: false,
  },
  {
    label: "Privacy",
    href: "/privacy/",
    icon: ShieldCheck,
    hideInNative: false,
  },
  {
    label: "Terms",
    href: "/terms/",
    icon: FileText,
    hideInNative: false,
  },
  {
    label: "Contact",
    href: "/contact/",
    icon: Mail,
    hideInNative: false,
  },
  {
    label: "Abuse",
    href: "/report-abuse/",
    icon: Flag,
    hideInNative: false,
  },
  {
    label: "Download app",
    href: "https://downloadtoolverse.dpdns.org/",
    icon: Download,
    hideInNative: true,
  },
];

export function FooterNav() {
  const [native, setNative] = useState(false);

  useEffect(() => {
    setNative(isNative());
  }, []);

  const visibleLinks = native
    ? footerLinks.filter((item) => !item.hideInNative)
    : footerLinks;

  return (
    <nav
      aria-label="Footer navigation"
      className={
        native
          ? "flex items-center justify-between gap-2 sm:flex-wrap sm:justify-start sm:gap-x-5 sm:gap-y-2"
          : "grid grid-cols-3 gap-x-3 gap-y-3 sm:flex sm:flex-wrap sm:items-center sm:gap-x-5 sm:gap-y-2"
      }
    >
      {visibleLinks.map((item) => {
        const Icon = item.icon;

        return (
          <Link
            key={item.href}
            href={item.href}
            {...(item.href.startsWith("http")
              ? {
                  target: "_blank",
                  rel: "noopener noreferrer",
                }
              : {})}
            className="group inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-slate-500 transition hover:text-sky-300 sm:gap-2 sm:text-sm light:text-slate-600 light:hover:text-sky-700"
          >
            <Icon className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:text-sky-300 light:text-slate-500" />
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
