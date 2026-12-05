"use client";

import { useEffect, useState } from "react";

/**
 * 画面のキーボードがレイアウトの表示領域 (innerHeight) の下端に重なっている高さ (px)。
 *
 * Android のアプリ (Capacitor) では、キーボードを出しても `position: fixed` の下端がキーボードの
 * 下に潜ることがある。見えている領域 (visualViewport) の下端を測って、その分だけ全画面の部品の
 * 下端を持ち上げる。重なっていなければ 0 (ブラウザーなど、元から正しく縮む環境では何も変わらない)。
 */
export function keyboardOverlap(
  innerHeight: number,
  viewport: { height: number; offsetTop: number },
): number {
  const overlap = innerHeight - (viewport.height + viewport.offsetTop);
  // 小数点の誤差や、拡大表示 (ピンチ) の端数は無視する。
  return overlap >= 1 ? Math.round(overlap) : 0;
}

export function useKeyboardInset(enabled = true): number {
  const [inset, setInset] = useState(0);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!enabled || !viewport) {
      setInset(0);
      return;
    }
    const update = () => {
      // ピンチで拡大している間は、キーボードと区別できないので持ち上げない。
      setInset(
        viewport.scale > 1.01
          ? 0
          : keyboardOverlap(window.innerHeight, viewport),
      );
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [enabled]);

  return inset;
}
