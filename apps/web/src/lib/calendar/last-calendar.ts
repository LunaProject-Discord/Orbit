/**
 * 前回、新しい予定を追加したカレンダー (端末ごと。2026-12-02 あおいさん指定で、次の予定の追加先の既定にする)。
 * localStorage が使えない環境では覚えない。
 */
const KEY = "calendar.last-created-calendar.v1";

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readLastCalendarId(): string | null {
  try {
    const value = storage()?.getItem(KEY) ?? null;
    return value && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

export function writeLastCalendarId(id: string): void {
  try {
    storage()?.setItem(KEY, id);
  } catch {
    // 覚えられなくても予定の追加はできる。
  }
}
