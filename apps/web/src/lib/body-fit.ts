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
