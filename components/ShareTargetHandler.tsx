"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { PluginListenerHandle } from "@capacitor/core";
import { isNative, ToolverseShareTarget } from "@/lib/capacitor";

export function ShareTargetHandler() {
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!isNative()) return;

    const routeIfNeeded = () => {
      if (!pathname?.startsWith("/file-share")) {
        router.push("/file-share/");
      }
    };

    void ToolverseShareTarget.getPendingFiles()
      .then(({ files }) => {
        if (Array.isArray(files) && files.length > 0) {
          routeIfNeeded();
        }
      })
      .catch(() => {});

    let listener: PluginListenerHandle | null = null;
    void ToolverseShareTarget.addListener("shareTargetReceived", () => {
      routeIfNeeded();
    })
      .then((handle) => {
        listener = handle;
      })
      .catch(() => {});

    return () => {
      void listener?.remove().catch(() => {});
    };
  }, [pathname, router]);

  return null;
}
