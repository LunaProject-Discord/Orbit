/**
 * アプリ (デスクトップ版、スマホアプリ) の画面の自動更新。
 * 起動したら「問題なく起動した」とアプリ側へ伝え、しばらくしてから接続先のサーバーの
 * /app-update/manifest.json を確かめる。新しい版があれば裏で取得し、次に起動したときに切り替わる。
 * しくみは docs/app-update.md。
 */

import { useSyncExternalStore } from "react";
import { reloadSenderIcons } from "@/lib/sender-icon";
import { apiUrl } from "@/lib/server-url";
import {
  bodyPlatform,
  type Compatibility,
  compatibility,
  type DesktopBodyStatus,
  desktopBody,
  fetchServerInfo,
  type ServerInfo,
} from "./body";
import {
  BUILD_COMMIT,
  BUILD_VERSION,
  isNewerVersion,
  MIN_NATIVE_API,
  verifyManifest,
} from "./manifest";
import { type NativeUpdateInfo, nativeUpdater } from "./native";

export type UpdateStatus =
  /** 確かめていない */
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "up-to-date"; checkedAt: number }
  /** progress は 0〜100。アプリ側が進み具合を送らない (古いアプリ) ときは null */
  | { kind: "downloading"; version: string; progress: number | null }
  /** 取得済み。次に起動したときに切り替わる */
  | { kind: "ready"; version: string }
  /** 新しい画面はアプリ本体の更新が要る */
  | { kind: "native-required"; version: string }
  /** このビルドでは画面を更新しない (公開鍵が埋め込まれていない) */
  | { kind: "disabled" }
  | { kind: "error"; message: string };

/** アプリ本体の更新の状態 (lib/app-update/body.ts)。デスクトップ版だけ (スマホはストアで更新する)。 */
export type BodyStatus =
  /** ブラウザー、スマホアプリ、読み込む前 */
  { kind: "none" } | { kind: "desktop"; status: DesktopBodyStatus };

export type AppUpdateState = {
  /** アプリ側の情報。ブラウザー、または読み込む前は null。 */
  native: NativeUpdateInfo | null;
  /** アプリ側の機能が、この画面の必要とする版より古い (画面の更新を確かめられない)。 */
  nativeTooOld: boolean;
  status: UpdateStatus;
  /** 接続先のサーバーの情報。読み込む前、または古いサーバーでは null。 */
  server: ServerInfo | null;
  /** 接続先のサーバーと、この画面の API の版の範囲が重なるか。 */
  compatibility: Compatibility;
  body: BodyStatus;
};

/** 起動してから最初に確かめるまでの時間と、その後の間隔 (デスクトップ版のアプリ本体の更新と同じ)。 */
const FIRST_CHECK_MS = 20_000;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

let state: AppUpdateState = {
  native: null,
  nativeTooOld: false,
  status: { kind: "idle" },
  server: null,
  compatibility: "ok",
  body: { kind: "none" },
};
const listeners = new Set<() => void>();

function setState(next: Partial<AppUpdateState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const serverState: AppUpdateState = {
  native: null,
  nativeTooOld: false,
  status: { kind: "idle" },
  server: null,
  compatibility: "ok",
  body: { kind: "none" },
};

/** いまの状態 (テスト用)。 */
export function appUpdateState(): AppUpdateState {
  return state;
}

/** 設定の「バージョン情報」で使う。 */
export function useAppUpdate(): AppUpdateState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => serverState,
  );
}

/** 一覧の URL。画面とサーバーは同じ場所から配信している (deploy/Caddyfile)。 */
export function manifestUrl(server: string): string {
  return new URL("/app-update/manifest.json", server).toString();
}

/**
 * 一覧のファイルを取得する場所 (末尾は /)。画面と同じファイルを、HTML として扱われない形で配信している。
 * 通常の URL の HTML には、Cloudflare などの途中のサービスがスクリプトを差し込むことがあり、
 * 一覧の SHA-256 と一致しなくなるため (deploy/Caddyfile の /app-update/files/)。
 */
export function filesBaseUrl(server: string): string {
  return new URL("/app-update/files/", server).toString();
}

/** 取得の進み具合 (0〜100)。全体の大きさが 0 のときは null。 */
export function progressPercent(done: number, total: number): number | null {
  if (!(total > 0)) return null;
  return Math.max(0, Math.min(100, Math.floor((done / total) * 100)));
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return "不明なエラー";
}

async function refreshInfo(): Promise<NativeUpdateInfo | null> {
  const updater = nativeUpdater();
  if (!updater) return null;
  try {
    const native = await updater.info();
    setState({ native, nativeTooOld: native.nativeApi < MIN_NATIVE_API });
    return native;
  } catch {
    // アプリ側に機能が無い (この仕組みより前のアプリ) ときは、何もしない。
    return null;
  }
}

let checking: Promise<void> | null = null;

/** 新しい画面があるか確かめ、あれば取得する。manual は設定から押したとき。 */
export function checkForAppUpdate(): Promise<void> {
  checking ??= runCheck().finally(() => {
    checking = null;
  });
  return checking;
}

async function runCheck(): Promise<void> {
  const updater = nativeUpdater();
  if (!updater) return;
  const native = await refreshInfo();
  if (!native) return;
  if (!native.publicKey) {
    setState({ status: { kind: "disabled" } });
    return;
  }
  setState({ status: { kind: "checking" } });
  try {
    const server = apiUrl();
    const text = await updater.fetchManifest(manifestUrl(server));
    const result = await verifyManifest(text, native.publicKey);
    if (!result.ok) {
      setState({
        status: {
          kind: "error",
          message:
            result.reason === "unsupported"
              ? "この端末では、更新の署名を確かめられません。"
              : result.reason === "signature"
                ? "更新の署名が正しくありません。"
                : "更新の情報を読み取れませんでした。",
        },
      });
      return;
    }
    const { manifest } = result;
    // いま動いている画面の版と比べる (取得済みの版があれば、それより新しいときだけ取り直す)。
    const current = native.pending ?? BUILD_VERSION;
    // 同じコミットから作った画面なら、版 (ビルドした日時) が新しくても中身は同じなので取得しない。
    // アプリ本体に同梱した画面 (リリースのビルド) と、サーバーが配る画面 (デプロイのビルド) は
    // 同じコミットでも別々にビルドするので、本体を更新した直後に同じ画面を取り直していた。
    // 取得済みの版があるときは、次に起動したらそちらに切り替わるので、これまでどおり版で比べる。
    const sameAsRunning =
      !native.pending &&
      manifest.commit !== null &&
      manifest.commit === BUILD_COMMIT;
    if (sameAsRunning || !isNewerVersion(manifest.version, current)) {
      setState({
        status: native.pending
          ? { kind: "ready", version: native.pending }
          : { kind: "up-to-date", checkedAt: Date.now() },
      });
      return;
    }
    if (manifest.minNativeApi > native.nativeApi) {
      setState({
        status: { kind: "native-required", version: manifest.version },
      });
      return;
    }
    setState({
      status: {
        kind: "downloading",
        version: manifest.version,
        progress: null,
      },
    });
    const stopProgress = updater.onProgress(({ version, done, total }) => {
      if (version !== manifest.version || state.status.kind !== "downloading") {
        return;
      }
      setState({
        status: {
          kind: "downloading",
          version,
          progress: progressPercent(done, total),
        },
      });
    });
    try {
      await updater.download({
        version: manifest.version,
        baseUrl: filesBaseUrl(server),
        manifest: text,
        files: manifest.files,
      });
    } finally {
      stopProgress();
    }
    await refreshInfo();
    setState({ status: { kind: "ready", version: manifest.version } });
  } catch (error) {
    setState({ status: { kind: "error", message: errorMessage(error) } });
  }
}

// --- 接続先のサーバーの情報と、アプリ本体の更新 ---

/** 前に読んだサーバーの版 (接続先・版・コミット)。 */
let lastServerBuild: string | null = null;

/** 接続先のサーバーの情報を読み、アプリ本体の更新を確かめる。manual は設定から押したとき。 */
export async function refreshServerInfo(manual = false): Promise<void> {
  const server = apiUrl();
  const info = await fetchServerInfo(server);
  if (info) {
    // 開いている間にサーバーがデプロイされたら、差出人のアイコンを取り直す
    // (サーバーもデプロイで取り直す。lib/sender-icon.ts)。
    const build = `${server}|${info.version}|${info.commit ?? ""}`;
    if (lastServerBuild !== null && lastServerBuild !== build) {
      reloadSenderIcons();
    }
    lastServerBuild = build;
  }
  setState({
    server: info,
    compatibility: info ? compatibility(info.api) : "ok",
  });
  if (!info || bodyPlatform() !== "desktop") return;

  try {
    await desktopBody.configure(server, info.updates.appUpdate);
  } catch {
    // HTTPS ではないサーバー (開発中) や、この仕組みより前のアプリでは本体を更新しない。
  }
  try {
    setState({ body: { kind: "desktop", status: await desktopBody.status() } });
  } catch {
    setState({ body: { kind: "none" } });
  }
  if (manual) await desktopBody.check().catch(() => {});
}

/**
 * デスクトップ版: 本体の更新を入れて再起動する。見つかっただけの更新 (notify) は取得してから入れ、
 * 入れ終えている (macOS と Linux の auto) ときは再起動だけする。進み具合はイベントで届く。
 */
export async function installDesktopUpdateNow(): Promise<void> {
  await desktopBody.installNow();
}

// --- 設定の「バージョン情報」を開く (トレイの「更新を確認」、更新の知らせの「詳細」) ---

const openListeners = new Set<() => void>();

/** 設定の「バージョン情報」を開くよう求める。 */
export function openAppUpdateSettings(): void {
  for (const listener of openListeners) listener();
}

/** 設定の「バージョン情報」を開くよう求められたら呼ぶ。戻り値の関数で解除する。 */
export function onOpenAppUpdateSettings(listener: () => void): () => void {
  openListeners.add(listener);
  return () => openListeners.delete(listener);
}

/** 取得済みの画面にすぐ切り替える。 */
export async function applyAppUpdate(): Promise<void> {
  await nativeUpdater()?.apply();
}

let started = false;

/**
 * 起動時に一度だけ呼ぶ。画面が問題なく起動したことをアプリ側へ伝え、更新の確認を始める。
 * 戻り値の関数で止める。
 */
export function startAppUpdates(): () => void {
  const updater = nativeUpdater();
  if (!updater || started) return () => {};
  started = true;
  void updater
    .ready()
    .catch(() => {})
    .then(refreshInfo)
    .then((native) => {
      if (native?.pending) {
        setState({ status: { kind: "ready", version: native.pending } });
      }
    });
  // 接続先のサーバーの情報 (更新のしかた、互換性) は、起動してすぐ読む。
  void refreshServerInfo();
  // デスクトップ版の本体の更新の状態 (確認中、取得中など) は、変わるたびにアプリ側から届く。
  const stopStatus =
    bodyPlatform() === "desktop"
      ? desktopBody.onStatus((status) => {
          setState({ body: { kind: "desktop", status } });
        })
      : () => {};
  const stopOpen =
    bodyPlatform() === "desktop"
      ? desktopBody.onOpen(openAppUpdateSettings)
      : () => {};
  const first = window.setTimeout(() => {
    void checkForAppUpdate();
  }, FIRST_CHECK_MS);
  const interval = window.setInterval(() => {
    void checkForAppUpdate();
    void refreshServerInfo();
  }, CHECK_INTERVAL_MS);
  return () => {
    started = false;
    stopStatus();
    stopOpen();
    window.clearTimeout(first);
    window.clearInterval(interval);
  };
}
