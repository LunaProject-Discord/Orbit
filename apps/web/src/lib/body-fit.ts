import { useSyncExternalStore } from "react";

/**
 * 本文の大きさ (横に長い本文を枠の幅に合わせて縮めるか、指で拡大縮小した倍率) を決める処理と、
 * メールごとに選んだ「幅に合わせる」のオン / オフ。
 *
 * メールごとの選択は端末 (localStorage) に覚える。レイアウトが崩れるメールで一度オフにしたら、
 * 開き直してもオフのままにするため。古いものから捨て、MAX_ENTRIES 件までにとどめる。
 */

/** 幅に合わせて縮めるときの、いちばん小さい倍率 (これより縮めると読めない)。 */
export const MIN_FIT_ZOOM = 0.5;
/** 指で縮めるときの、いちばん小さい倍率。幅に収まる倍率がこれより大きければ、そこまで。 */
export const MIN_PINCH_ZOOM = 0.25;
/** 指で広げるときの、いちばん大きい倍率。 */
export const MAX_PINCH_ZOOM = 4;

/**
 * 本文の倍率を決める。
 * natural は縮める前の中身の幅 (右の余白込み)、available は枠の幅。
 * fit が true なら、横に長い本文を枠の幅に収まるまで縮める (MIN_FIT_ZOOM まで)。
 * scale は指で拡大縮小した分 (幅に合わせた倍率に掛ける)。
 * 戻り値の zoom は使う倍率、min / max は指で変えられる範囲 (min は幅にちょうど収まる倍率)。
 */
export function bodyZoom({
  natural,
  available,
  fit,
  scale,
}: {
  natural: number;
  available: number;
  fit: boolean;
  scale: number;
}): { zoom: number; base: number; min: number; max: number } {
  const overflowing = natural > available + 1 && available > 0;
  const fits = overflowing ? Math.max(MIN_PINCH_ZOOM, available / natural) : 1;
  const base = fit ? Math.max(MIN_FIT_ZOOM, fits) : 1;
  const min = Math.min(fits, base);
  const max = MAX_PINCH_ZOOM;
  const zoom = clamp(base * scale, min, max);
  return { zoom, base, min, max };
}

/** CSS の zoom に入れる値。1 なら指定しない (空文字)。 */
export function zoomStyle(zoom: number): string {
  // 切り捨てる (切り上げると、幅に合わせたときにわずかにはみ出す)。
  const rounded = Math.floor(zoom * 1000) / 1000;
  return Math.abs(rounded - 1) < 0.001 ? "" : String(rounded);
}

/**
 * 倍率を変えたあとも、指の間 (focus、枠の左上からの位置) にあった中身が同じ場所に来るよう、
 * スクロール位置を決め直す。scroll は変える前のスクロール位置、ratio は新しい倍率 / 前の倍率。
 */
export function keepFocus(
  scroll: number,
  focus: number,
  ratio: number,
): number {
  return Math.max(0, (scroll + focus) * ratio - focus);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// ---------------------------------------------------------------------------
// メールごとの「幅に合わせる」のオン / オフ
// ---------------------------------------------------------------------------

const KEY = "mail.body-fit.v1";
const MAX_ENTRIES = 500;

/** メールの ID と、選んだオン / オフ。後ろほど新しい。 */
type Overrides = [string, boolean][];

let current: Overrides | null = null;
const listeners = new Set<() => void>();

export function parseOverrides(raw: string | null): Overrides {
  let saved: unknown;
  try {
    saved = JSON.parse(raw ?? "null");
  } catch {
    return [];
  }
  if (!Array.isArray(saved)) return [];
  return saved
    .filter(
      (entry): entry is [string, boolean] =>
        Array.isArray(entry) &&
        typeof entry[0] === "string" &&
        typeof entry[1] === "boolean",
    )
    .slice(-MAX_ENTRIES);
}

function read(): Overrides {
  if (current) return current;
  try {
    current = parseOverrides(window.localStorage.getItem(KEY));
  } catch {
    current = [];
  }
  return current;
}

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // ほかのタブで変えた分も反映する。
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== KEY) return;
    current = null;
    emit();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function lookup(overrides: Overrides, id: string): boolean | null {
  for (let index = overrides.length - 1; index >= 0; index -= 1) {
    const entry = overrides[index];
    if (entry?.[0] === id) return entry[1];
  }
  return null;
}

/** このメールで選んだオン / オフ。選んでいなければ null (設定に従う)。 */
export function bodyFitOverride(id: string): boolean | null {
  return lookup(read(), id);
}

/** このメールで選んだオン / オフ。選び直すと描き直す。 */
export function useBodyFitOverride(id: string): boolean | null {
  return useSyncExternalStore(
    subscribe,
    () => lookup(read(), id),
    () => null,
  );
}

/**
 * このメールの「幅に合わせる」を決める。設定と同じ値 (fallback) を選んだときは、
 * 覚えた分を消す (設定を変えたら、そのメールも設定に従う)。
 */
export function setBodyFitOverride(
  id: string,
  value: boolean,
  fallback: boolean,
) {
  const rest = read().filter(([key]) => key !== id);
  current = (
    value === fallback ? rest : [...rest, [id, value] as [string, boolean]]
  ).slice(-MAX_ENTRIES);
  try {
    if (current.length === 0) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // 保存できなくても、このページを開いている間は有効。
  }
  emit();
}

/** テスト用に、読み込んだ値を捨てる。 */
export function resetBodyFitForTest() {
  current = null;
}

// ---------------------------------------------------------------------------
// 指 (2 本指の広げる・つまむ) とトラックパッドで、本文を拡大縮小する
// ---------------------------------------------------------------------------

type PinchTarget = {
  /** いまの倍率。 */
  zoom: () => number;
  /** 倍率を変える。x / y は指の間の位置 (本文の枠の左上から)。 */
  zoomTo: (zoom: number, x: number, y: number) => void;
};

/** Safari の拡大縮小の動き (GestureEvent)。型の定義に無いので、使う分だけ書く。 */
type SafariGesture = Event & {
  scale: number;
  clientX: number;
  clientY: number;
};

/**
 * 本文の iframe の中の文書で、2 本指の拡大縮小 (ピンチ) と、トラックパッドのピンチ
 * (Ctrl を押したホイールとして届く。Safari は GestureEvent) を受け取って倍率を変える。
 * 画面全体が拡大されないよう、ブラウザーの拡大は止める。1 本指の動き (スクロールや
 * 前後のメールへのスワイプ) には触れない。戻り値を呼ぶと登録を外す。
 */
export function bindPinch(doc: Document, target: PinchTarget): () => void {
  const root = doc.documentElement;
  const view = doc.defaultView;
  // 2 本指の動きでブラウザーが画面ごと拡大しないようにする (1 本指のスクロールはそのまま)。
  root.style.touchAction = "pan-x pan-y";
  let start: { distance: number; zoom: number } | null = null;
  let gestureZoom: number | null = null;
  let frame = 0;
  let pending: { zoom: number; x: number; y: number } | null = null;
  const schedule = (zoom: number, x: number, y: number) => {
    pending = { zoom, x, y };
    if (frame || !view) return;
    frame = view.requestAnimationFrame(() => {
      frame = 0;
      const next = pending;
      pending = null;
      if (next) target.zoomTo(next.zoom, next.x, next.y);
    });
  };
  const measure = (touches: TouchList) => {
    const a = touches[0];
    const b = touches[1];
    if (!a || !b) return null;
    return {
      distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
      x: (a.clientX + b.clientX) / 2,
      y: (a.clientY + b.clientY) / 2,
    };
  };
  const onStart = (event: TouchEvent) => {
    if (event.touches.length !== 2) return;
    const pinch = measure(event.touches);
    if (!pinch || pinch.distance < 1) return;
    start = { distance: pinch.distance, zoom: target.zoom() };
  };
  const onMove = (event: TouchEvent) => {
    if (!start) return;
    if (event.touches.length < 2) return;
    if (event.cancelable) event.preventDefault();
    const pinch = measure(event.touches);
    if (!pinch) return;
    schedule((start.zoom * pinch.distance) / start.distance, pinch.x, pinch.y);
  };
  const onEnd = (event: TouchEvent) => {
    if (event.touches.length < 2) start = null;
  };
  const onWheel = (event: WheelEvent) => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    // 行単位で届くマウスのホイールは、1 行を 16px として扱う。トラックパッドのピンチは
    // 細かい値で続けて届き、マウスのホイールは 1 目盛りで大きな値が届くので、1 回分を抑える
    // (1 目盛りで約 1.1 倍)。
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
    const factor = Math.exp(-Math.max(-10, Math.min(10, delta)) * 0.01);
    schedule(
      (pending?.zoom ?? target.zoom()) * factor,
      event.clientX,
      event.clientY,
    );
  };
  const onGestureStart = (event: Event) => {
    event.preventDefault();
    // iPhone などでは、指の動き (touch) でも届くので、そちらを使う。
    gestureZoom = start ? null : target.zoom();
  };
  const onGestureChange = (event: Event) => {
    event.preventDefault();
    if (gestureZoom === null || start) return;
    const gesture = event as SafariGesture;
    schedule(gestureZoom * gesture.scale, gesture.clientX, gesture.clientY);
  };
  const onGestureEnd = (event: Event) => {
    event.preventDefault();
    gestureZoom = null;
  };
  doc.addEventListener("touchstart", onStart, { passive: true });
  doc.addEventListener("touchmove", onMove, { passive: false });
  doc.addEventListener("touchend", onEnd);
  doc.addEventListener("touchcancel", onEnd);
  doc.addEventListener("wheel", onWheel, { passive: false });
  doc.addEventListener("gesturestart", onGestureStart);
  doc.addEventListener("gesturechange", onGestureChange);
  doc.addEventListener("gestureend", onGestureEnd);
  return () => {
    if (frame && view) view.cancelAnimationFrame(frame);
    doc.removeEventListener("touchstart", onStart);
    doc.removeEventListener("touchmove", onMove);
    doc.removeEventListener("touchend", onEnd);
    doc.removeEventListener("touchcancel", onEnd);
    doc.removeEventListener("wheel", onWheel);
    doc.removeEventListener("gesturestart", onGestureStart);
    doc.removeEventListener("gesturechange", onGestureChange);
    doc.removeEventListener("gestureend", onGestureEnd);
  };
}

/** 要素を縦にスクロールしている、いちばん近い外側の枠。 */
export function scrollParentOf(element: Element): Element | null {
  let node = element.parentElement;
  while (node) {
    const overflow = getComputedStyle(node).overflowY;
    if (
      (overflow === "auto" || overflow === "scroll") &&
      node.scrollHeight > node.clientHeight
    ) {
      return node;
    }
    node = node.parentElement;
  }
  return document.scrollingElement;
}
