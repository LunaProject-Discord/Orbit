import { useState, useSyncExternalStore } from "react";

/**
 * 開いた一覧に付ける動き (上から少しずらしながら出す)。最初に描いたときではなく、
 * 押して開いたときだけ付ける (useCollapsedIds の opened)。
 */
export const EXPAND_ANIMATION =
  "animate-in fade-in-0 slide-in-from-top-1 duration-150";

const EMPTY: ReadonlySet<string> = new Set();

/** key ごとの、最後に読んだ文字列と、それを読み取った ID の集まり。 */
const cache = new Map<
  string,
  { raw: string | null; ids: ReadonlySet<string> }
>();
const listeners = new Map<string, Set<() => void>>();

function parse(raw: string | null): ReadonlySet<string> {
  if (raw === null) return EMPTY;
  try {
    const saved: unknown = JSON.parse(raw);
    if (Array.isArray(saved)) {
      return new Set(saved.filter((id) => typeof id === "string"));
    }
  } catch {
    // 読めなければ、すべて開いた状態で始める。
  }
  return EMPTY;
}

/**
 * 折りたたんだ ID を読む。保存した文字列が前と同じなら、同じ Set を返す
 * (useSyncExternalStore が毎回描き直さないように)。
 */
function read(key: string): ReadonlySet<string> {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    // 読めなければ、このページで最後に覚えた状態を使う。
    return cache.get(key)?.ids ?? EMPTY;
  }
  const cached = cache.get(key);
  if (cached && cached.raw === raw) return cached.ids;
  const ids = parse(raw);
  cache.set(key, { raw, ids });
  return ids;
}

function notify(key: string) {
  for (const listener of listeners.get(key) ?? []) listener();
}

function write(key: string, ids: ReadonlySet<string>) {
  const raw = JSON.stringify([...ids]);
  cache.set(key, { raw, ids });
  try {
    window.localStorage.setItem(key, raw);
  } catch {
    // 保存できなくても、このページを開いている間は有効 (cache に残る)。
  }
  notify(key);
}

function subscribe(key: string, listener: () => void) {
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(listener);
  // ほかのウィンドウで開閉したときも合わせる。
  const onStorage = (event: StorageEvent) => {
    if (event.key === key || event.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    set.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * サイドバーで折りたたんだ項目 (アカウント・フォルダ・カレンダーのまとまり) の ID。
 * 端末ごとに localStorage の key へ覚えておき、開き直しても維持する。
 * メール (mail.sidebar-collapsed) とカレンダー (calendar.sidebar-collapsed) で同じ仕組みを使う。
 * 同じ key を使う画面どうし (広げたサイドバーと、折りたたんだ帯のポップアップ) は
 * 同じ状態を共有し、片方で開閉するともう片方にもすぐ反映する。
 */
export function useCollapsedIds(key: string) {
  const collapsed = useSyncExternalStore(
    (listener) => subscribe(key, listener),
    () => read(key),
    () => EMPTY,
  );
  /** 最後に押して開いた項目 (その中身だけを動かして出す)。 */
  const [opened, setOpened] = useState<string | null>(null);
  const toggle = (id: string) => {
    const current = read(key);
    setOpened(current.has(id) ? id : null);
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    write(key, next);
  };
  return { collapsed, toggle, opened };
}
