import { useSyncExternalStore } from "react";

/**
 * 本文の大きさ (横に長い本文を枠の幅に合わせて縮めるか) を決める処理と、
 * メールごとに選んだ「幅に合わせる」のオン / オフ。
 *
 * メールごとの選択は端末 (localStorage) に覚える。レイアウトが崩れるメールで一度オフにしたら、
 * 開き直してもオフのままにするため。古いものから捨て、MAX_ENTRIES 件までにとどめる。
 */

/** 幅に合わせて縮めるときの、いちばん小さい倍率 (これより縮めると読めない)。 */
export const MIN_FIT_ZOOM = 0.5;
/**
 * 本文の倍率を決める。
 * natural は縮める前の中身の幅 (右の余白込み)、available は枠の幅。
 * fit が true なら、横に長い本文を枠の幅に収まるまで縮める (MIN_FIT_ZOOM まで)。
 * 拡大縮小 (ピンチ) はブラウザー / OS の標準の拡大に任せるので、ここでは扱わない。
 */
export function bodyZoom({
  natural,
  available,
  fit,
}: {
  natural: number;
  available: number;
  fit: boolean;
}): number {
  if (!fit || available <= 0 || natural <= available + 1) return 1;
  return Math.max(MIN_FIT_ZOOM, available / natural);
}

/** CSS の zoom に入れる値。1 なら指定しない (空文字)。 */
export function zoomStyle(zoom: number): string {
  // 切り捨てる (切り上げると、幅に合わせたときにわずかにはみ出す)。
  const rounded = Math.floor(zoom * 1000) / 1000;
  return Math.abs(rounded - 1) < 0.001 ? "" : String(rounded);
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
// 本文だけを拡大縮小する (2 本指の広げる・つまむ、トラックパッドのピンチ)
// ---------------------------------------------------------------------------

/** 指で広げるときの、いちばん大きい倍率。 */
export const MAX_PINCH_SCALE = 4;

/** 指で変えた倍率を、使える範囲 (等倍〜MAX_PINCH_SCALE) に収める。 */
export function clampPinchScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(MAX_PINCH_SCALE, Math.max(1, scale));
}

/**
 * 指で広げすぎた (縮めすぎた) ときの倍率。範囲の外へは、指の動きより小さく、引っ張られるように
 * 動かす (指を離すと範囲の端へ戻す)。範囲の中はそのまま。
 */
export function rubberPinchScale(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  if (raw < 1) return raw ** RUBBER_POWER;
  if (raw > MAX_PINCH_SCALE) {
    return MAX_PINCH_SCALE * (raw / MAX_PINCH_SCALE) ** RUBBER_POWER;
  }
  return raw;
}

/** 範囲の外へ引っ張ったときの効き方 (小さいほど重い)。 */
const RUBBER_POWER = 0.15;

/**
 * ピンチの途中で、本文をどれだけずらして描くか (1 つの向きの分)。
 * 指で押さえた中身の位置 (point: 拡大していないときの、本文の枠の左上から) が、
 * 指の間 (finger: 画面の座標) に来るようにする。origin はずらす前の本文の枠の左上 (画面の座標)。
 * 指を離したあとスクロールで同じ見た目にできる範囲 (min〜max) に収める。
 */
export function pinchOffset({
  point,
  finger,
  origin,
  scale,
  min,
  max,
}: {
  point: number;
  finger: number;
  origin: number;
  scale: number;
  min: number;
  max: number;
}): number {
  const offset = finger - point * scale - origin;
  return Math.min(Math.max(min, offset), Math.max(min, max));
}

/**
 * 倍率を from から to へ変えたあとも、指の間にあった中身が同じ場所に残るよう、スクロール位置を決める。
 * scroll は変える前のスクロール位置、point は拡大していないときの中身の位置
 * (枠の左上から、指の間まで)。
 */
export function keepPoint(
  scroll: number,
  point: number,
  from: number,
  to: number,
): number {
  return Math.max(0, scroll + point * (to - from));
}

/**
 * Ctrl を押したホイール (トラックパッドのピンチも、この形で届く) の 1 回分の倍率の変化。
 * 行単位で届くマウスのホイールは 1 行を 16px として扱う。マウスは 1 目盛りで大きな値が届くので、
 * 1 回分を抑える (1 目盛りで約 1.1 倍)。トラックパッドは細かい値で続けて届くので、そのまま使う。
 */
export function wheelZoomFactor(deltaY: number, deltaMode: number): number {
  const delta = deltaMode === 1 ? deltaY * 16 : deltaY;
  return Math.exp(-Math.max(-10, Math.min(10, delta)) * 0.01);
}

type PinchTarget = {
  /** いまの倍率。 */
  scale: () => number;
  /**
   * 倍率を変える (トラックパッドのピンチ、Ctrl+ホイール)。
   * x / y は指の間の位置 (本文の文書の表示領域の左上から、CSS px)。
   */
  scaleTo: (scale: number, x: number, y: number) => void;
  /**
   * 2 本指のピンチを始める。distance は指の間の距離、x / y は指の間の位置
   * (どちらも本文の文書の座標。本文を拡大して描いていると、画面の上の長さとは違う)。
   */
  begin: (distance: number, x: number, y: number) => void;
  /** 2 本指のピンチの途中 (値は begin と同じ)。描画のたびに 1 回にまとめて呼ぶ。 */
  move: (distance: number, x: number, y: number) => void;
  /** 2 本指のピンチを終える (指を離した)。 */
  end: () => void;
};

/** Safari の拡大縮小の動き (GestureEvent)。型の定義に無いので、使う分だけ書く。 */
type SafariGesture = Event & {
  scale: number;
  clientX: number;
  clientY: number;
};

/**
 * 本文の iframe の中の文書で、2 本指の拡大縮小 (ピンチ) と、トラックパッドのピンチ
 * (Chromium / WebView2 では Ctrl を押したホイール、Safari / WKWebView では GestureEvent) を受け取る。
 * ブラウザーの拡大 (画面全体) は止め、本文の倍率だけを変える。1 本指の動き (スクロールや
 * 前後のメールへのスワイプ) には触れない。倍率の変更は描画のたびに 1 回にまとめる。
 * 戻り値を呼ぶと登録を外す。
 */
export function bindPinch(doc: Document, target: PinchTarget): () => void {
  const root = doc.documentElement;
  const view = doc.defaultView;
  // 2 本指の動きでブラウザーが画面全体を拡大しないようにする (1 本指のスクロールはそのまま)。
  root.style.touchAction = "pan-x pan-y";
  let start = false;
  let gestureScale: number | null = null;
  let frame = 0;
  let pending: { scale: number; x: number; y: number } | null = null;
  /** 2 本指のピンチの、まだ反映していない動き。 */
  let pendingMove: { distance: number; x: number; y: number } | null = null;
  const flush = () => {
    if (frame && view) view.cancelAnimationFrame(frame);
    frame = 0;
    const next = pending;
    pending = null;
    if (next) target.scaleTo(next.scale, next.x, next.y);
    const moved = pendingMove;
    pendingMove = null;
    if (moved && start) target.move(moved.distance, moved.x, moved.y);
  };
  const request = () => {
    if (frame || !view) return;
    frame = view.requestAnimationFrame(() => {
      frame = 0;
      flush();
    });
  };
  const schedule = (scale: number, x: number, y: number) => {
    pending = { scale: clampPinchScale(scale), x, y };
    request();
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
  const finish = () => {
    if (!start) return;
    // 離す前の最後の動きを反映してから終える。
    flush();
    start = false;
    target.end();
  };
  const onStart = (event: TouchEvent) => {
    if (event.touches.length !== 2) return;
    const pinch = measure(event.touches);
    if (!pinch || pinch.distance < 1) return;
    finish();
    start = true;
    target.begin(pinch.distance, pinch.x, pinch.y);
  };
  const onMove = (event: TouchEvent) => {
    if (!start || event.touches.length < 2) return;
    if (event.cancelable) event.preventDefault();
    const pinch = measure(event.touches);
    if (!pinch) return;
    pendingMove = pinch;
    request();
  };
  const onEnd = (event: TouchEvent) => {
    if (event.touches.length < 2) finish();
  };
  const onWheel = (event: WheelEvent) => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    schedule(
      (pending?.scale ?? target.scale()) *
        wheelZoomFactor(event.deltaY, event.deltaMode),
      event.clientX,
      event.clientY,
    );
  };
  const onGestureStart = (event: Event) => {
    event.preventDefault();
    // iPhone などでは指の動き (touch) でも届くので、そちらを使う。
    gestureScale = start ? null : target.scale();
  };
  const onGestureChange = (event: Event) => {
    event.preventDefault();
    if (gestureScale === null || start) return;
    const gesture = event as SafariGesture;
    schedule(gestureScale * gesture.scale, gesture.clientX, gesture.clientY);
  };
  const onGestureEnd = (event: Event) => {
    event.preventDefault();
    gestureScale = null;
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
    frame = 0;
    pending = null;
    pendingMove = null;
    if (start) {
      start = false;
      target.end();
    }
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
