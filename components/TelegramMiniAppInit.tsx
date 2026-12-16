"use client";

import { useEffect } from "react";

interface TelegramWebApp {
  ready: () => void;
  expand: () => void;
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebApp;
    };
  }
}

export function TelegramMiniAppInit() {
  useEffect(() => {
    const wa = window.Telegram?.WebApp;
    if (!wa) return;
    try {
      wa.ready();
      wa.expand();
    } catch {
      // Ignore if not running inside Telegram WebView
    }
  }, []);

  return null;
}
