"use client";

import { useEffect } from "react";
import { isDesktopApp } from "@/lib/desktop/app";

/**
 * デスクトップ版で、本文の外でのピンチ (トラックパッド) で画面全体が拡大されないようにする。
 * 本文はピンチで拡大できるよう、WebView のピンチを有効にしている (src-tauri/src/browser.rs)。
 * 本文 (iframe) の中のピンチは、本文の側で受け取って本文だけを拡大する (lib/body-fit.ts の bindPinch)。
 * WebView2 ではピンチが Ctrl を押したホイールとして、WKWebView では GestureEvent として届く。
 */
export function AppPageZoomGuard() {
  useEffect(() => {
    if (!isDesktopApp()) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) event.preventDefault();
    };
    const onGesture = (event: Event) => event.preventDefault();
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("gesturestart", onGesture);
    window.addEventListener("gesturechange", onGesture);
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("gesturestart", onGesture);
      window.removeEventListener("gesturechange", onGesture);
    };
  }, []);

  return null;
}
