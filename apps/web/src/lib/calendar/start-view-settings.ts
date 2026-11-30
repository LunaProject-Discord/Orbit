import { useSyncExternalStore } from "react";
import {
  type CalendarStartView,
  getSettings,
  type SharedSettings,
  saveCalendarStartView,
} from "@/lib/api";
import { parsePreferences } from "@/lib/preferences";

// ---------------------------------------------------------------------------
// カレンダーを開いたときの表示 (設定の「カレンダー > 表示」)。サーバーに保存してどの端末でも
// 同じにし、前回の内容を端末にも残す (オフラインで開いたときにも使えるように)。
// 「前回の表示」を選んだときの前回の表示そのものは、端末ごと (calendar-app の lastViewKey)。
// 以前は端末ごとの設定 (Preferences の calendarStartWide / calendarStartNarrow) だったので、
// サーバーにまだ無ければ、その値を最初の値にして保存する。
// ---------------------------------------------------------------------------

const CACHE_KEY = "calendar.start-view.v1";
/** 以前の端末ごとの設定。 */
const LEGACY_KEY = "mail.preferences.v1";

export const DEFAULT_CALENDAR_START_VIEW: CalendarStartView = {
  wide: "week",
  narrow: "3day",
};

const WIDE: readonly CalendarStartView["wide"][] = [
  "last",
  "day",
  "week",
  "month",
  "year",
  "agenda",
];
const NARROW: readonly CalendarStartView["narrow"][] = [
  "last",
  "day",
  "3day",
  "month",
  "year",
  "agenda",
];

let current: CalendarStartView | null = null;
/** 保存の途中で届いた取得結果に、選んだばかりの設定を上書きされないようにする。 */
let saving = 0;
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 形の正しい値だけを通す。 */
export function readCalendarStartView(
  value: unknown,
): CalendarStartView | null {
  if (!value || typeof value !== "object") return null;
  const { wide, narrow } = value as Record<string, unknown>;
  if (
    !WIDE.includes(wide as CalendarStartView["wide"]) ||
    !NARROW.includes(narrow as CalendarStartView["narrow"])
  ) {
    return null;
  }
  return {
    wide: wide as CalendarStartView["wide"],
    narrow: narrow as CalendarStartView["narrow"],
  };
}

/** 以前の端末ごとの設定。 */
function legacy(): CalendarStartView {
  try {
    const preferences = parsePreferences(
      storage()?.getItem(LEGACY_KEY) ?? null,
    );
    return {
      wide: preferences.calendarStartWide,
      narrow: preferences.calendarStartNarrow,
    };
  } catch {
    return DEFAULT_CALENDAR_START_VIEW;
  }
}

function cached(): CalendarStartView | null {
  try {
    return readCalendarStartView(
      JSON.parse(storage()?.getItem(CACHE_KEY) ?? "null"),
    );
  } catch {
    return null;
  }
}

function read(): CalendarStartView {
  if (current !== null) return current;
  current = cached() ?? legacy();
  return current;
}

function set(next: CalendarStartView) {
  const before = read();
  if (before.wide === next.wide && before.narrow === next.narrow) {
    // 値は同じでも、サーバーの値として控えに残す。
    try {
      storage()?.setItem(CACHE_KEY, JSON.stringify(next));
    } catch {
      // 残せなくても、このページを開いている間は有効。
    }
    return;
  }
  current = next;
  try {
    storage()?.setItem(CACHE_KEY, JSON.stringify(next));
  } catch {
    // 保存できなくても、このページを開いている間は有効。
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** カレンダーを開いたときの表示。変わると、使っている部品を描き直す。 */
export function useCalendarStartView(): CalendarStartView {
  return useSyncExternalStore(
    subscribe,
    read,
    () => DEFAULT_CALENDAR_START_VIEW,
  );
}

/**
 * サーバーから設定を取得し直す (起動時と、ほかの端末で変えたとき)。サーバーにまだ無く、
 * この端末に以前の設定 (標準以外) があれば、それをサーバーに保存する。
 */
export async function refreshCalendarStartView(
  load: () => Promise<Pick<SharedSettings, "calendarStartView">> = getSettings,
  save: (view: CalendarStartView) => Promise<void> = saveCalendarStartView,
): Promise<void> {
  try {
    const { calendarStartView } = await load();
    if (saving > 0) return;
    // 古いサーバー (項目が無い) は、端末の値をそのまま使う。
    if (calendarStartView === undefined) return;
    const server = readCalendarStartView(calendarStartView);
    if (server) {
      set(server);
      return;
    }
    const local = cached() ?? legacy();
    if (
      local.wide !== DEFAULT_CALENDAR_START_VIEW.wide ||
      local.narrow !== DEFAULT_CALENDAR_START_VIEW.narrow
    ) {
      await changeCalendarStartView(local, save);
    } else {
      set(DEFAULT_CALENDAR_START_VIEW);
    }
  } catch {
    // 取得できない間 (オフラインなど) は、前回の内容を使う。
  }
}

/**
 * 開いたときの表示を変える。画面にはすぐ反映し、サーバーに保存できなければ元に戻す。
 * 保存できたかを返す。
 */
export async function changeCalendarStartView(
  view: CalendarStartView,
  save: (view: CalendarStartView) => Promise<void> = saveCalendarStartView,
): Promise<boolean> {
  const previous = read();
  set(view);
  saving += 1;
  try {
    await save(view);
    return true;
  } catch {
    if (current === view) set(previous);
    return false;
  } finally {
    saving -= 1;
  }
}

/** テスト用: 保持している設定を捨てる。 */
export function resetCalendarStartViewForTest() {
  current = null;
  saving = 0;
}
