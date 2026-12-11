"use client";

import { useEffect } from "react";
import { isDesktopApp } from "@/lib/desktop/app";

/**
 * 本文の外でのピンチで画面全体が拡大されないようにする。
 * - タッチ画面の 2 本指: html の touch-action (globals.css) と viewport の userScalable で止める。
 * - Safari / WKWebView の GestureEvent (iOS のタッチ、macOS のトラックパッド): ここで止める。
 *   iOS の Safari は viewport の userScalable を無視するため、Web でも止める。
 * - トラックパッドのピンチ (WebView2 では Ctrl を押したホイールとして届く): デスクトップ版だけ止める。
 *   Web ブラウザーでは Ctrl+ホイールの拡大 (文字を大きくして読む使い方) を残す。
 * 本文はピンチで拡大できるよう、WebView のピンチを有効にしている (src-tauri/src/browser.rs)。
 * 本文 (iframe) の中のピンチは、本文の側で受け取って本文だけを拡大する (lib/body-fit.ts の bindPinch)。
 */
export function AppPageZoomGuard() {
  useEffect(() => {
    const desktop = isDesktopApp();
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) event.preventDefault();
    };
    const onGesture = (event: Event) => event.preventDefault();
    if (desktop) window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("gesturestart", onGesture);
    window.addEventListener("gesturechange", onGesture);
    return () => {
      if (desktop) window.removeEventListener("wheel", onWheel);
      window.removeEventListener("gesturestart", onGesture);
      window.removeEventListener("gesturechange", onGesture);
    };
  }, []);

  return null;
}
