/**
 * スマホアプリ (Capacitor) の中で動いているときだけ使う、端末側の機能への入口。
 * Capacitor のプラグインは、アプリの中でだけ読み込む (Web 版の読み込みを重くしない)。
 */

import { backLog, enableBackLog, locationSummary } from "@/lib/back-log";
import { closeTopSheet, sheetSummary } from "@/lib/sheet-back";

type CapacitorWindow = {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
  };
};

/** スマホアプリ (Android / iOS) の中で動いているか。 */
export function isNativeApp(): boolean {
  if (typeof window === "undefined") return false;
  return (
    (window as unknown as CapacitorWindow).Capacitor?.isNativePlatform?.() ===
    true
  );
}

export type ThemeMode = "light" | "dark" | "system";

/** 画面のテーマの値を、端末へ伝える 3 つの値にそろえる。 */
export function toThemeMode(theme: string | undefined): ThemeMode {
  return theme === "light" || theme === "dark" ? theme : "system";
}

/**
 * 戻るボタン (Android) を押したときの動き。
 * 画面内で戻れるなら 1 つ戻り、戻れなければアプリを閉じずに裏へ回す
 * (メールアプリは開いたままにしておくほうが、通知から戻るのが速い)。
 */
export function backAction(canGoBack: boolean): "back" | "minimize" {
  return canGoBack ? "back" : "minimize";
}

/** 起動画面を隠す。画面の最初の描画が済んだら呼ぶ。 */
export async function hideSplash(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const { SplashScreen } = await import("@capacitor/splash-screen");
    await SplashScreen.hide();
  } catch {
    // 隠せなくても、端末側が数秒後に自動で隠す。
  }
}

/** 予定のウィジェットに伝える、カレンダーごとの表示 / 非表示と色 (#RRGGBB)。 */
export type WidgetCalendar = { id: string; visible: boolean; color: string };

type AppShell = {
  setTheme(options: { mode: ThemeMode }): Promise<void>;
  /** 端末 (OS) がダークか。アプリの中で選んだテーマには左右されない。 */
  getSystemTheme(): Promise<{ dark: unknown }>;
  addListener(
    event: "systemThemeChange",
    listener: (data: { dark: unknown }) => void,
  ): Promise<{ remove(): Promise<void> }>;
  addListener(
    event: "composeRequest",
    listener: () => void,
  ): Promise<{ remove(): Promise<void> }>;
  /**
   * ほかのアプリから頼まれた「メールを書く」を 1 度だけ受け取る (無ければ request は null)。
   * 中身は lib/mailto.ts の composeRequestFromNative で読む (apps/mobile の ComposeIntents.java)。
   */
  takeComposeRequest(): Promise<{ request: unknown }>;
  /** メール (mailto:) の既定のアプリが Orbit Mail か (lib/default-apps.ts)。 */
  defaultMailAppStatus(): Promise<unknown>;
  /**
   * 既定のメールアプリを選ぶ画面を出す。ほかのアプリが既定ならそのアプリの設定を、
   * そうでなければ OS のアプリの選択画面 (「常時」を選べる) を開く。
   */
  openDefaultMailAppSettings(): Promise<{ opened: unknown }>;
  isPushConfigured(): Promise<{ configured: boolean }>;
  /** 端末に入っているフォント (apps/mobile の FontCatalog)。形は lib/local-fonts.ts で確かめる。 */
  listFonts(): Promise<{ fonts: unknown }>;
  /** 接続先とログインを、ほかの Orbit のアプリが引き継げるように保存する (lib/native/shared-config.ts)。 */
  publishSharedConfig(options: {
    serverUrl: string;
    sessionToken: string;
  }): Promise<void>;
  /** 既読・移動・削除したメールの新着の通知を消す (lib/native/push.ts)。古いアプリには無い。 */
  dismissMailNotifications(options: { messageIds: string[] }): Promise<void>;
  /** いま出ているメールごとの新着の通知の、メールの ID。古いアプリには無い。 */
  activeMailNotifications(): Promise<{ messageIds: unknown }>;
  /** 予定のウィジェットに、カレンダーの表示と色を伝える (lib/native/widgets.ts)。古いアプリには無い。 */
  setWidgetCalendars(options: { calendars: WidgetCalendar[] }): Promise<void>;
  /** Android の自動入力を許すかどうか (lib/app-autofill.ts)。 */
  setAutofillAllowed(options: { allowed: boolean }): Promise<void>;
  /** ほかの Orbit のアプリの接続先とログインを探す。 */
  findSharedConfig(): Promise<{
    found: boolean;
    serverUrl?: unknown;
    sessionToken?: unknown;
  }>;
  /*
   * 添付ファイルの保存と、別のアプリで開く (lib/native/files.ts)。
   * beginFile で一時ファイルを作り、appendFile で中身 (base64、元データで 512KB 以下ずつ) を順に足し、
   * saveFile (保存先を選ぶ画面を出す。やめたら false) か openFile (開けるアプリが無ければ false) を呼ぶ。
   */
  beginFile(): Promise<{ id: string }>;
  appendFile(options: { id: string; data: string }): Promise<void>;
  saveFile(options: {
    id: string;
    name: string;
    mimeType: string;
  }): Promise<{ saved: boolean }>;
  openFile(options: {
    id: string;
    name: string;
    mimeType: string;
  }): Promise<{ opened: boolean }>;
};

// Capacitor のプラグインは、どんな名前のメソッドも端末側へ取り次ぐ Proxy になっている。
// Promise の結果としてそのまま返すと、Promise が then を呼ぼうとして失敗するので、
// 必ずオブジェクトに包んで受け渡す。
let shell: Promise<{ AppShell: AppShell }> | null = null;

/** このアプリ専用のプラグイン (apps/mobile の AppShellPlugin)。 */
export function loadAppShell(): Promise<{ AppShell: AppShell }> {
  shell ??= import("@capacitor/core").then(({ registerPlugin }) => ({
    AppShell: registerPlugin<AppShell>("AppShell"),
  }));
  return shell;
}

/** アプリのテーマを端末へ伝え、ステータスバーなどの色をそろえる。 */
export async function applyNativeTheme(mode: ThemeMode): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const { AppShell } = await loadAppShell();
    await AppShell.setTheme({ mode });
  } catch {
    // 伝えられなくても、バーの色が端末の設定のままになるだけ。
  }
}

/**
 * 端末 (OS) のライト / ダークを受け取る。起動時の値と、その後に OS 側で切り替わるたびに呼ぶ。
 * Android の WebView は、起動中に OS 側を切り替えても prefers-color-scheme が変わらないことがあるため、
 * 端末側から直接伝える。スマホアプリでなければ何もしない。戻り値の関数で解除する。
 */
export function listenNativeSystemDark(
  listener: (dark: boolean) => void,
): () => void {
  if (!isNativeApp()) return () => {};
  let cancelled = false;
  let remove: (() => void) | null = null;
  const receive = (data: { dark: unknown }) => {
    if (!cancelled && typeof data?.dark === "boolean") listener(data.dark);
  };
  void (async () => {
    try {
      const { AppShell } = await loadAppShell();
      const handle = await AppShell.addListener("systemThemeChange", receive);
      if (cancelled) {
        void handle.remove();
        return;
      }
      remove = () => void handle.remove();
      receive(await AppShell.getSystemTheme());
    } catch {
      // 古いアプリ本体では受け取れないので、prefers-color-scheme の値のままにする。
    }
  })();
  return () => {
    cancelled = true;
    remove?.();
  };
}

/**
 * アプリ専用の URL (jp.lunaproject.orbit.mail://…) で開かれたときに、その URL を受け取る。
 * 外のブラウザーでのログインから戻るときに使う。戻り値の関数で解除する。
 */
export function listenAppUrl(listener: (url: string) => void): () => void {
  if (!isNativeApp()) return () => {};
  let cancelled = false;
  let remove: (() => void) | null = null;
  void (async () => {
    try {
      const { App } = await import("@capacitor/app");
      const handle = await App.addListener("appUrlOpen", ({ url }) =>
        listener(url),
      );
      if (cancelled) void handle.remove();
      else remove = () => void handle.remove();
    } catch {
      // 受け取れなければ、ログイン後にアプリへ戻っても追加されない (Web 版で追加できる)。
    }
  })();
  return () => {
    cancelled = true;
    remove?.();
  };
}

/**
 * 戻るボタンで、画面の中の 1 つ上の表示へ戻る処理 (メールを閉じるなど)。閉じたら true。
 * 画面左上の「←」と同じ閉じ方をする。Android の WebView では、URL の履歴を戻す
 * (history.back) が何も起こさないことがあるため、履歴には頼らない。
 */
const appBackHandlers: (() => boolean)[] = [];

/**
 * 画面の中で戻る処理を登録する。戻り値の関数で解除する。
 * 後に登録したものが使われ、解除すると前の登録に戻る (カレンダーの上で設定を開いて閉じたとき、
 * 設定を受け持つメールの画面の登録が外れて、カレンダーの登録に戻るように)。
 */
export function setAppBackHandler(handler: () => boolean): () => void {
  appBackHandlers.push(handler);
  return () => {
    const index = appBackHandlers.lastIndexOf(handler);
    if (index >= 0) appBackHandlers.splice(index, 1);
  };
}

/** 最後に登録した「画面の中で戻る処理」を呼ぶ。閉じたら true。 */
export function runAppBackHandler(): boolean {
  return appBackHandlers.at(-1)?.() ?? false;
}

/** history.back() のあと、戻れたか (popstate) を待つ長さ (ミリ秒)。戻れなければアプリを裏へ回す。 */
const HISTORY_BACK_TIMEOUT_MS = 500;

/** 戻るボタンの処理を登録する。戻り値の関数で解除する。 */
export function listenBackButton(): () => void {
  if (!isNativeApp()) return () => {};
  enableBackLog();
  const onPopState = () => backLog(`popstate ${locationSummary()}`);
  window.addEventListener("popstate", onPopState);
  let cancelled = false;
  let remove: (() => void) | null = null;
  void (async () => {
    try {
      const { App } = await import("@capacitor/app");
      const handle = await App.addListener("backButton", ({ canGoBack }) => {
        backLog(
          `戻るボタン canGoBack=${canGoBack} ${locationSummary()} シート=[${sheetSummary()}]`,
        );
        // 下から出るシートが開いていれば、画面は戻さずにシートだけを閉じる。
        if (closeTopSheet()) return;
        // 開いているメールや設定のページなどは、画面の中で閉じる。
        if (runAppBackHandler()) {
          backLog("画面の中で戻る");
          return;
        }
        if (backAction(canGoBack) === "back") {
          backLog("history.back()");
          // 戻れなかったとき (popstate が来ない) は、端末の既定と同じくアプリを裏へ回す。
          let moved = false;
          const onMoved = () => {
            moved = true;
          };
          window.addEventListener("popstate", onMoved, { once: true });
          window.history.back();
          window.setTimeout(() => {
            window.removeEventListener("popstate", onMoved);
            if (moved) return;
            backLog("履歴を戻せなかったので、アプリを裏へ回す");
            void App.minimizeApp();
          }, HISTORY_BACK_TIMEOUT_MS);
        } else {
          backLog("アプリを裏へ回す");
          void App.minimizeApp();
        }
      });
      if (cancelled) void handle.remove();
      else {
        remove = () => void handle.remove();
        backLog("戻るボタンの受け取りを登録");
      }
    } catch (error) {
      backLog(`戻るボタンの受け取りを登録できない: ${String(error)}`);
      // 登録できなければ、端末の既定の動き (画面内で戻る) になる。
    }
  })();
  return () => {
    cancelled = true;
    remove?.();
    window.removeEventListener("popstate", onPopState);
  };
}
