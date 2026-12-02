import { useMemo, useSyncExternalStore } from "react";
import type { Calendar } from "@/lib/calendar/api";

/**
 * カレンダーの表示 / 非表示は端末ごとに覚える (あおいさんの希望: 表示の状態をほかの端末に
 * 同期しない)。サーバーには送らず、localStorage の calendar.visibility にカレンダーの ID ごとの
 * 値を持つ。同じ端末のほかのウィンドウ (デスクトップ版・ほかのタブ) とは storage イベントで揃える。
 *
 * この端末でまだ切り替えていないカレンダーは、サーバーに残っている以前の値 (calendars.visible。
 * 端末ごとにする前に保存したもの) に従う。新しいカレンダーは表示する。
 */

export const VISIBILITY_KEY = "calendar.visibility";

type VisibilityMap = Readonly<Record<string, boolean>>;

const EMPTY: VisibilityMap = Object.freeze({});
let cache: { raw: string | null; value: VisibilityMap } | null = null;
/** localStorage に書けなかったときの値 (このページを開いている間だけ使う)。 */
let unsaved: VisibilityMap | null = null;
const listeners = new Set<() => void>();

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(VISIBILITY_KEY);
  } catch {
    return null;
  }
}

function parse(raw: string | null): VisibilityMap {
  if (!raw) return EMPTY;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return EMPTY;
    }
    const result: Record<string, boolean> = {};
    for (const [id, visible] of Object.entries(value)) {
      if (typeof visible === "boolean") result[id] = visible;
    }
    return result;
  } catch {
    return EMPTY;
  }
}

/** 端末に覚えている表示の値 (同じ内容なら同じオブジェクトを返す)。 */
export function storedVisibility(): VisibilityMap {
  if (typeof window === "undefined") return EMPTY;
  if (unsaved) return unsaved;
  const raw = readRaw();
  if (cache && cache.raw === raw) return cache.value;
  cache = { raw, value: parse(raw) };
  return cache.value;
}

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === VISIBILITY_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * カレンダーの表示をまとめて変えて、端末に覚える。保存できなくても (容量不足・プライベート
 * ブラウズなど)、このページを開いている間は有効にする。
 */
export function setCalendarVisibility(
  changes: Iterable<readonly [id: string, visible: boolean]>,
) {
  const next: Record<string, boolean> = { ...storedVisibility() };
  let changed = false;
  for (const [id, visible] of changes) {
    if (next[id] === visible) continue;
    next[id] = visible;
    changed = true;
  }
  if (!changed) return;
  try {
    window.localStorage.setItem(VISIBILITY_KEY, JSON.stringify(next));
    unsaved = null;
  } catch {
    // 保存できなければ、メモリーにだけ持つ。
    unsaved = next;
  }
  notify();
}

/** カレンダーの、この端末での表示の値。 */
export function visibleOn(
  calendar: Pick<Calendar, "id" | "visible">,
  stored: VisibilityMap,
): boolean {
  return stored[calendar.id] ?? calendar.visible;
}

/** カレンダーの一覧に、この端末での表示の値を重ねる (値が同じカレンダーはそのまま返す)。 */
export function applyVisibility(
  calendars: readonly Calendar[],
  stored: VisibilityMap,
): Calendar[] {
  return calendars.map((calendar) => {
    const visible = visibleOn(calendar, stored);
    return visible === calendar.visible ? calendar : { ...calendar, visible };
  });
}

/** 端末に覚えている表示の値を重ねたカレンダーの一覧。null はそのまま返す。 */
export function useLocalVisibility(
  calendars: readonly Calendar[] | null,
): Calendar[] | null {
  const stored = useSyncExternalStore(subscribe, storedVisibility, () => EMPTY);
  return useMemo(
    () => (calendars === null ? null : applyVisibility(calendars, stored)),
    [calendars, stored],
  );
}
