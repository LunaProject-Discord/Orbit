import type { SenderIconSource } from "@/lib/api";

/**
 * 差出人のアイコンの端末の控え (IndexedDB)。アプリを開き直したときに、一覧のアイコンを
 * 通信を待たずにすぐ出すために使う (出したあとで、サーバーにまとめて確かめる)。
 * IndexedDB が使えない環境 (テストなど) では何もしない。
 */

/** 控えの 1 件。キーは「アドレス|取得元」(sender-icon.ts と同じ)。 */
export type StoredIcon = {
  key: string;
  /** 見つからなかったものは null (bytes も null)。 */
  source: SenderIconSource | null;
  contentType: string | null;
  bytes: ArrayBuffer | null;
  /** サーバーの iconHash。分からなければ null。 */
  hash: string | null;
  savedAt: number;
};

const DB_NAME = "orbit-sender-icons";
const TABLE = "icons";
/** 控えておく数。超えたら古いものから消す。 */
export const MAX_STORED_ICONS = 1000;
/** 控えの読み込みを待つ上限。読めない WebView などで、アイコンの取得まで止めないため。 */
const OPEN_TIMEOUT_MS = 500;

let opening: Promise<IDBDatabase | null> | null = null;

function available() {
  return typeof indexedDB !== "undefined";
}

function open(): Promise<IDBDatabase | null> {
  if (!available()) return Promise.resolve(null);
  opening ??= new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(TABLE)) {
          req.result.createObjectStore(TABLE, { keyPath: "key" });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        // ほかのタブが消そうとしたら (ログアウト)、こちらは閉じて譲る。
        db.onversionchange = () => {
          db.close();
          opening = null;
        };
        resolve(db);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
}

/** 控えをすべて読む。読めなければ (時間がかかりすぎたときも) 空。 */
export async function loadStoredIcons(): Promise<StoredIcon[]> {
  if (!available()) return [];
  const read = (async () => {
    const db = await open();
    if (!db) return [];
    return await new Promise<StoredIcon[]>((resolve) => {
      try {
        const req = db
          .transaction(TABLE, "readonly")
          .objectStore(TABLE)
          .getAll();
        req.onsuccess = () => resolve((req.result as StoredIcon[]) ?? []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  })();
  const timeout = new Promise<StoredIcon[]>((resolve) =>
    setTimeout(() => resolve([]), OPEN_TIMEOUT_MS),
  );
  const icons = await Promise.race([read, timeout]);
  if (icons.length > MAX_STORED_ICONS) {
    const sorted = [...icons].sort((a, b) => b.savedAt - a.savedAt);
    void deleteStoredIcons(
      sorted.slice(MAX_STORED_ICONS).map((icon) => icon.key),
    );
    return sorted.slice(0, MAX_STORED_ICONS);
  }
  return icons;
}

/** 控えに書く (同じキーは置き換える)。失敗しても何もしない。 */
export async function saveStoredIcon(icon: StoredIcon): Promise<void> {
  const db = await open();
  if (!db) return;
  try {
    const tx = db.transaction(TABLE, "readwrite");
    tx.objectStore(TABLE).put(icon);
    await done(tx);
  } catch {
    // 控えられなくても、次に開いたときに取り直すだけ。
  }
}

async function deleteStoredIcons(keys: string[]): Promise<void> {
  const db = await open();
  if (!db || keys.length === 0) return;
  try {
    const tx = db.transaction(TABLE, "readwrite");
    const store = tx.objectStore(TABLE);
    for (const key of keys) store.delete(key);
    await done(tx);
  } catch {
    // 消せなければ、次に読んだときにまた消す。
  }
}

/** 控えを消す (ログアウトしたとき)。 */
export async function clearStoredIcons(): Promise<void> {
  if (!available()) return;
  const db = await opening?.catch(() => null);
  db?.close();
  opening = null;
  await new Promise<void>((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}
