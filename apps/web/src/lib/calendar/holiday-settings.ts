import {
  HOLIDAY_REGIONS,
  type HolidayRegion,
  type HolidaySettings,
  holidayIcsUrl,
  holidayRegion,
} from "@orbit/core/holiday-regions";
import { useSyncExternalStore } from "react";
import {
  type Calendar,
  getHolidaySettings,
  saveHolidaySettings,
} from "@/lib/calendar/api";

/**
 * 祝日のカレンダーの設定 (国や地域と祝日名の言語)。すべての端末で共通で、サーバーに保存する。
 * 祝日は Google カレンダーの公開している祝日のカレンダーからサーバーが取得する。
 */

export type HolidaySettingsState =
  /** まだ取得していない、または取得中。 */
  | { status: "loading"; value: null }
  | { status: "ready"; value: HolidaySettings }
  /** サーバーが祝日の設定に対応していない (古いサーバー)。 */
  | { status: "unsupported"; value: null }
  /** 取得できなかった (オフラインなど)。 */
  | { status: "error"; value: null };

const LOADING: HolidaySettingsState = { status: "loading", value: null };

let state: HolidaySettingsState = LOADING;
let loading: Promise<void> | null = null;
let saving = 0;
const listeners = new Set<() => void>();

function setState(next: HolidaySettingsState) {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 祝日の設定。変わると、使っている部品を描き直す。 */
export function useHolidaySettings(): HolidaySettingsState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => LOADING,
  );
}

/** サーバーから取得し直す。force でなければ、取得済みのときは何もしない。 */
export function refreshHolidaySettings(
  options: {
    force?: boolean;
    load?: () => Promise<HolidaySettings | null>;
  } = {},
): Promise<void> {
  if (
    !options.force &&
    (state.status === "ready" || state.status === "unsupported")
  ) {
    return Promise.resolve();
  }
  if (loading) return loading;
  const load = options.load ?? (() => getHolidaySettings());
  loading = load()
    .then((value) => {
      if (saving > 0) return;
      setState(
        value
          ? { status: "ready", value }
          : { status: "unsupported", value: null },
      );
    })
    .catch(() => {
      if (state.status !== "ready") setState({ status: "error", value: null });
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

/** 設定を変える。画面にはすぐ反映し、保存できなければ元に戻す。保存できたかを返す。 */
export async function changeHolidaySettings(
  next: HolidaySettings,
  save: (value: HolidaySettings) => Promise<void> = saveHolidaySettings,
): Promise<boolean> {
  if (state.status !== "ready") return false;
  const previous = state;
  const shown: HolidaySettingsState = { status: "ready", value: next };
  setState(shown);
  saving += 1;
  try {
    await save(next);
    return true;
  } catch {
    // 途中でほかの変更が入っていなければ元に戻す。
    if (state === shown) setState(previous);
    return false;
  } finally {
    saving -= 1;
  }
}

/** テスト用。 */
export function resetHolidaySettingsForTest(
  next: HolidaySettingsState = LOADING,
) {
  state = next;
  loading = null;
  saving = 0;
}

/** 選んだ国や地域 (知らない ID は除く)。 */
export function selectedHolidayRegions(
  settings: HolidaySettings,
): HolidayRegion[] {
  return settings.regions.flatMap((id) => holidayRegion(id) ?? []);
}

/** まだ選んでいない国や地域 (追加の選択肢)。 */
export function availableHolidayRegions(
  settings: HolidaySettings,
): HolidayRegion[] {
  return HOLIDAY_REGIONS.filter(
    (region) => !settings.regions.includes(region.id),
  );
}

/** 国や地域の祝日のカレンダー (取得元の URL で見分ける)。 */
export function holidayCalendarOf<T extends Pick<Calendar, "source" | "url">>(
  calendars: readonly T[],
  region: HolidayRegion,
  settings: HolidaySettings,
): T | undefined {
  const url = holidayIcsUrl(region, settings.language, settings.observances);
  return calendars.find(
    (calendar) => calendar.source === "holidays" && calendar.url === url,
  );
}

/**
 * 日付を休日の色にする祝日のカレンダーか。いちばん上の国や地域の祝日だけを休日として扱う
 * (ほかの国や地域の祝日は、予定として出すだけ)。設定が分からないあいだと古いサーバーでは、
 * Orbit の祝日のカレンダーすべて。
 */
export function colorsDaysAsHoliday(
  calendar: Pick<Calendar, "source" | "url">,
  settings: HolidaySettingsState,
): boolean {
  if (calendar.source !== "holidays") return false;
  if (settings.status !== "ready") return true;
  const first = selectedHolidayRegions(settings.value)[0];
  if (!first) return false;
  // 取得元の分からない祝日のカレンダー (古い控え) は、これまでどおり休日として扱う。
  if (!calendar.url) return true;
  return (
    calendar.url ===
    holidayIcsUrl(first, settings.value.language, settings.value.observances)
  );
}
