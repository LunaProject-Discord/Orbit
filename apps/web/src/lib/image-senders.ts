import {
  cleanImageSender,
  type ImageFilterListStatus,
  type ImageSender,
  type ImageSenderKind,
  type RemoteImageSettings,
} from "@orbit/core/remote-images";
import { useSyncExternalStore } from "react";
import {
  ApiError,
  createImageSender,
  deleteImageSender,
  getRemoteImageSettings,
} from "@/lib/api";
import { randomUuid } from "@/lib/uuid";

/**
 * 画像を常に表示する差出人 (外部の画像の設定が「常に確認」のときに使う) と、
 * 追跡の判定に使うリストの状態。サーバーに保存してどの端末でも同じにし、
 * 前回の内容を端末にも残す (起動直後やオフラインでも使えるように)。
 */

const CACHE_KEY = "mail.remote-images.v1";

const EMPTY: RemoteImageSettings = { senders: [], lists: [] };

function isSender(value: unknown): value is ImageSender {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    (record.kind === "address" || record.kind === "domain") &&
    typeof record.value === "string" &&
    typeof record.createdAt === "string"
  );
}

function isList(value: unknown): value is ImageFilterListStatus {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  const nullableString = (item: unknown) =>
    item === null || typeof item === "string";
  return (
    typeof record.url === "string" &&
    nullableString(record.title) &&
    nullableString(record.fetchedAt) &&
    (record.rules === null || typeof record.rules === "number") &&
    nullableString(record.lastError)
  );
}

/** 保存してあった内容やサーバーの応答を読む。形の合わないものは捨てる。 */
export function parseRemoteImageSettings(saved: unknown): RemoteImageSettings {
  const record =
    typeof saved === "object" && saved !== null
      ? (saved as Record<string, unknown>)
      : {};
  return {
    senders: Array.isArray(record.senders)
      ? record.senders.filter(isSender)
      : [],
    lists: Array.isArray(record.lists) ? record.lists.filter(isList) : [],
  };
}

let current: RemoteImageSettings | null = null;
/** 追加や削除の途中で届いた取得結果に、変えたばかりの内容を上書きされないようにする。 */
let saving = 0;
const listeners = new Set<() => void>();

function read(): RemoteImageSettings {
  if (current) return current;
  try {
    current = parseRemoteImageSettings(
      JSON.parse(window.localStorage.getItem(CACHE_KEY) ?? "null"),
    );
  } catch {
    current = EMPTY;
  }
  return current;
}

function set(next: RemoteImageSettings) {
  current = next;
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(next));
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

/** 画像を常に表示する差出人と、リストの状態。変わると、使っている部品を描き直す。 */
export function useRemoteImageSettings(): RemoteImageSettings {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}

/** 画像を常に表示する差出人。 */
export function useImageSenders(): readonly ImageSender[] {
  return useRemoteImageSettings().senders;
}

/** サーバーから取得し直す (起動時と、ほかの端末で変えたとき)。 */
export async function refreshImageSenders(
  load: () => Promise<unknown> = getRemoteImageSettings,
): Promise<void> {
  try {
    const loaded = parseRemoteImageSettings(await load());
    if (saving === 0) set(loaded);
  } catch (error) {
    // この API が無い古いサーバーでは、何も許可していないものとして動く。
    if (error instanceof ApiError && error.status === 404) {
      if (saving === 0) set(EMPTY);
    }
    // 取得できない間 (オフラインなど) は、前回の内容を使う。
  }
}

/**
 * 画像を常に表示する差出人を足す。画面にはすぐ反映し、保存できなければ元に戻す。
 * 保存できたか (すでに足してあったときも true) を返す。
 */
export async function addImageSender(
  kind: ImageSenderKind,
  value: string,
  save: (
    kind: ImageSenderKind,
    value: string,
  ) => Promise<ImageSender> = createImageSender,
): Promise<boolean> {
  const cleaned = cleanImageSender(kind, value);
  if (cleaned === null) return false;
  const exists = (item: ImageSender) =>
    item.kind === kind && item.value === cleaned;
  if (read().senders.some(exists)) return true;
  const pending: ImageSender = {
    id: `pending-${randomUuid()}`,
    kind,
    value: cleaned,
    createdAt: new Date().toISOString(),
  };
  set({ ...read(), senders: [...read().senders, pending] });
  saving += 1;
  try {
    const saved = await save(kind, cleaned);
    const others = read().senders.filter(
      (item) => item.id !== pending.id && item.id !== saved.id,
    );
    set({ ...read(), senders: [...others, saved] });
    return true;
  } catch {
    set({
      ...read(),
      senders: read().senders.filter((item) => item.id !== pending.id),
    });
    return false;
  } finally {
    saving -= 1;
  }
}

/** 画像を常に表示する差出人を外す。画面にはすぐ反映し、外せなければ元に戻す。 */
export async function removeImageSender(
  id: string,
  remove: (id: string) => Promise<void> = deleteImageSender,
): Promise<boolean> {
  const target = read().senders.find((item) => item.id === id);
  if (!target) return true;
  set({
    ...read(),
    senders: read().senders.filter((item) => item.id !== id),
  });
  saving += 1;
  try {
    await remove(id);
    return true;
  } catch (error) {
    // すでにほかの端末で外してあれば、外せたものとして扱う。
    if (error instanceof ApiError && error.status === 404) return true;
    if (!read().senders.some((item) => item.id === id)) {
      set({ ...read(), senders: [...read().senders, target] });
    }
    return false;
  } finally {
    saving -= 1;
  }
}

/** テスト用: 保持している内容を捨てる。 */
export function resetImageSendersForTest() {
  current = null;
  saving = 0;
}
