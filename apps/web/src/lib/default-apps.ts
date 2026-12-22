/**
 * Orbit を OS の既定のメール (・カレンダー) アプリにしたときの、アプリ側とのつなぎ込み。
 *
 * - デスクトップ版: アプリ側 (apps/desktop の src/default_apps.rs) が mailto: / webcal: で起動されると、
 *   合図のイベントを送って URL を預かる。画面は take_pending_* で受け取る (起動直後に届いて
 *   取りこぼした分も、聞き始めたときに受け取る)。
 * - Android: アプリ側 (apps/mobile の ComposeIntents.java) が「メールを送る」の Intent を受けると、
 *   合図 (composeRequest) を送って中身を預かる。画面は takeComposeRequest で受け取る。
 * - iOS: 既定のメールアプリになるには Apple の許可 (Default Mail App Entitlement) が要るので、まだ無い。
 */

import {
  desktopPlatform,
  invokeDesktop,
  isDesktopApp,
  listenDesktop,
} from "@/lib/desktop/app";
import {
  type ComposeRequest,
  composeRequestFromNative,
  parseMailto,
  webcalToHttps,
} from "@/lib/mailto";
import { isNativeApp, loadAppShell } from "@/lib/native/app";

/** アプリ側のイベントとコマンドの名前 (apps/desktop の default_apps.rs と合わせる)。 */
export const DESKTOP_DEFAULT_APPS = {
  composeEvent: "desktop://compose-mailto",
  subscribeEvent: "desktop://subscribe-calendar",
  takeMailto: "take_pending_mailto",
  takeWebcal: "take_pending_webcal",
  status: "default_app_status",
  makeDefault: "make_default_app",
} as const;

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

/**
 * ほかのアプリから「メールを書いて」と頼まれたら呼ぶ (メールの画面で使う)。戻り値の関数で解除する。
 * デスクトップ版はメインウィンドウにだけ届く。ブラウザーでは何もしない。
 */
export function listenComposeRequests(
  listener: (request: ComposeRequest) => void,
): () => void {
  if (isDesktopApp()) {
    let active = true;
    const take = async () => {
      const urls = strings(
        await invokeDesktop<unknown>(DESKTOP_DEFAULT_APPS.takeMailto),
      );
      for (const url of urls) {
        const request = parseMailto(url);
        if (active && request) listener(request);
      }
    };
    const unlisten = listenDesktop<unknown>(
      DESKTOP_DEFAULT_APPS.composeEvent,
      () => void take(),
    );
    void take();
    return () => {
      active = false;
      unlisten();
    };
  }
  if (isNativeApp()) {
    let active = true;
    let remove: (() => void) | null = null;
    const take = async () => {
      try {
        const { AppShell } = await loadAppShell();
        const { request } = await AppShell.takeComposeRequest();
        const parsed = composeRequestFromNative(request);
        if (active && parsed) listener(parsed);
      } catch {
        // 古いアプリ本体では受け取れない。
      }
    };
    void (async () => {
      try {
        const { AppShell } = await loadAppShell();
        const handle = await AppShell.addListener(
          "composeRequest",
          () => void take(),
        );
        if (!active) void handle.remove();
        else remove = () => void handle.remove();
      } catch {
        // 古いアプリ本体では受け取れない。
      }
      void take();
    })();
    return () => {
      active = false;
      remove?.();
    };
  }
  return () => {};
}

/**
 * 「メールを書いて」と頼まれた合図だけを受け取る (中身は受け取らない)。メールの画面を出していないときに、
 * メールの画面へ移るために使う (中身は、移った先の listenComposeRequests が受け取る)。
 * デスクトップ版は、メールのウィンドウへ直接届くので要らない。
 */
export function onNativeComposeRequest(listener: () => void): () => void {
  if (!isNativeApp()) return () => {};
  let active = true;
  let remove: (() => void) | null = null;
  void (async () => {
    try {
      const { AppShell } = await loadAppShell();
      const handle = await AppShell.addListener("composeRequest", () => {
        if (active) listener();
      });
      if (!active) void handle.remove();
      else remove = () => void handle.remove();
    } catch {
      // 古いアプリ本体では受け取れない。
    }
  })();
  return () => {
    active = false;
    remove?.();
  };
}

/**
 * webcal: のリンクから「このカレンダーを購読して」と頼まれたら、https: にした URL で呼ぶ
 * (カレンダーの画面で使う)。デスクトップ版だけ。戻り値の関数で解除する。
 */
export function listenSubscribeRequests(
  listener: (url: string) => void,
): () => void {
  if (!isDesktopApp()) return () => {};
  let active = true;
  const take = async () => {
    const urls = strings(
      await invokeDesktop<unknown>(DESKTOP_DEFAULT_APPS.takeWebcal),
    );
    for (const url of urls) {
      const https = webcalToHttps(url);
      if (active && https) listener(https);
    }
  };
  const unlisten = listenDesktop<unknown>(
    DESKTOP_DEFAULT_APPS.subscribeEvent,
    () => void take(),
  );
  void take();
  return () => {
    active = false;
    unlisten();
  };
}

/**
 * 既定のアプリにする方法。
 * - settings: OS の設定画面 (Windows の「既定のアプリ」) を開くので、そこで選んでもらう。
 * - prompt: OS が確認を出す (macOS)。
 * - direct: その場で設定できる (Linux)。
 * - chooser: リンクを押したときの選択画面で「常時」を選んでもらう (Android)。
 */
export type DefaultAppMethod = "settings" | "prompt" | "direct" | "chooser";

export type DefaultAppStatus = {
  method: DefaultAppMethod;
  /** メール (mailto:) の既定のアプリが Orbit か。分からなければ null。 */
  mail: boolean | null;
  /** カレンダー (webcal:) の既定のアプリが Orbit か。扱わない OS や、分からなければ null。 */
  calendar: boolean | null;
  /** いまメールの既定になっているほかのアプリの名前 (Android)。分からなければ null。 */
  currentMailApp: string | null;
  /** 既定のアプリの設定を外すために、そのアプリの設定を開ける (Android)。 */
  canOpenCurrentAppSettings: boolean;
};

function optionalBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function toStatus(
  value: unknown,
  fallback: DefaultAppMethod,
): DefaultAppStatus | null {
  if (typeof value !== "object" || value === null) return null;
  const data = value as Record<string, unknown>;
  const method =
    data.method === "settings" ||
    data.method === "prompt" ||
    data.method === "direct" ||
    data.method === "chooser"
      ? data.method
      : fallback;
  return {
    method,
    mail: optionalBoolean(data.mail),
    calendar: optionalBoolean(data.calendar),
    currentMailApp:
      typeof data.currentMailApp === "string" && data.currentMailApp !== ""
        ? data.currentMailApp
        : null,
    canOpenCurrentAppSettings: data.canOpenCurrentAppSettings === true,
  };
}

/** この端末で既定のアプリを選べるか (デスクトップ版か Android アプリ)。 */
export function canBecomeDefaultApp(): boolean {
  if (isDesktopApp()) return true;
  if (!isNativeApp()) return false;
  const platform = (
    window as unknown as { Capacitor?: { getPlatform?: () => string } }
  ).Capacitor?.getPlatform?.();
  return platform === "android";
}

/** 既定のアプリかどうかを OS に尋ねる。古いアプリ本体などで分からなければ null。 */
export async function defaultAppStatus(): Promise<DefaultAppStatus | null> {
  if (isDesktopApp()) {
    const fallback = desktopPlatform() === "macos" ? "prompt" : "settings";
    return toStatus(
      await invokeDesktop<unknown>(DESKTOP_DEFAULT_APPS.status),
      fallback,
    );
  }
  if (isNativeApp()) {
    try {
      const { AppShell } = await loadAppShell();
      return toStatus(await AppShell.defaultMailAppStatus(), "chooser");
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * 既定のアプリにする (OS の設定画面を開く、OS の確認を出す、など)。
 * 頼めたら true、頼めなかったら false (古いアプリ本体など)。
 */
export async function makeDefaultApp(): Promise<boolean> {
  if (isDesktopApp()) {
    return (
      (await invokeDesktop<boolean>(DESKTOP_DEFAULT_APPS.makeDefault)) === true
    );
  }
  if (isNativeApp()) {
    try {
      const { AppShell } = await loadAppShell();
      const { opened } = await AppShell.openDefaultMailAppSettings();
      return opened === true;
    } catch {
      return false;
    }
  }
  return false;
}
