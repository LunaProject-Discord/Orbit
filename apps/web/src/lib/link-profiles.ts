import { useSyncExternalStore } from "react";
import { invokeDesktop } from "@/lib/desktop/app";

// ---------------------------------------------------------------------------
// リンクを開くブラウザーとプロファイル (設定の「共通 > リンク」、デスクトップ版のみ)。
// メール本文や予定のリンクを、そのアカウントに選んだブラウザーのプロファイルで開く。
// プロファイルのフォルダー名は端末ごとに違うので、端末 (localStorage) にだけ保存する。
// 選び方:
// - auto: アカウントと同じアドレスでサインインしているプロファイル。無ければ既定のブラウザー。
// - default: 常に既定のブラウザー。
// - profile: 選んだブラウザーとプロファイル。見つからなければ既定のブラウザー。
// アプリ全体の選び方 (既定は auto) と、アカウントごとの選び方がある。アカウントで選んで
// いなければ (行が無ければ)、アプリ全体の選び方に従う。
// 実際に探して起動するのはアプリ側 (apps/desktop/src-tauri/src/link_browsers.rs)。
// ---------------------------------------------------------------------------

export type LinkProfileChoice =
  | { mode: "auto" }
  | { mode: "default" }
  | { mode: "profile"; browser: string; profile: string };

/** この端末で見つかったブラウザー (アプリ側の list_browser_profiles)。 */
export type LinkBrowser = {
  id: string;
  name: string;
  profiles: LinkBrowserProfile[];
};

export type LinkBrowserProfile = {
  /** Chromium 系はフォルダー名 ("Default"、"Profile 2")、Firefox はプロファイルの名前。 */
  id: string;
  name: string;
  /** ブラウザーにサインインしているアカウントのアドレス。 */
  email: string | null;
};

const STORAGE_KEY = "orbit.link-profiles.v1";
/**
 * アプリ全体の選び方を置く行 (アカウントの行と同じ保存先に置く)。アカウントの ID は UUID なので
 * 重ならない。この行を知らない古い画面では、どのアカウントにも当たらないので無視される。
 */
export const APP_DEFAULT_KEY = "*";
const AUTO: LinkProfileChoice = { mode: "auto" };
const EMPTY: Readonly<Record<string, LinkProfileChoice>> = Object.freeze({});

let current: Readonly<Record<string, LinkProfileChoice>> | null = null;
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 形の正しい選び方だけを通す。 */
export function readLinkProfileChoice(
  value: unknown,
): LinkProfileChoice | null {
  if (!value || typeof value !== "object") return null;
  const { mode, browser, profile } = value as Record<string, unknown>;
  if (mode === "auto" || mode === "default") return { mode };
  if (
    mode === "profile" &&
    typeof browser === "string" &&
    browser.length > 0 &&
    typeof profile === "string" &&
    profile.length > 0
  ) {
    return { mode, browser, profile };
  }
  return null;
}

/** 保存した値 (アカウント ID → 選び方) を読む。壊れた行は捨てる。 */
export function parseLinkProfiles(
  text: string | null,
): Record<string, LinkProfileChoice> {
  const result: Record<string, LinkProfileChoice> = {};
  if (!text) return result;
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return result;
    }
    for (const [accountId, raw] of Object.entries(value)) {
      const choice = readLinkProfileChoice(raw);
      if (choice) result[accountId] = choice;
    }
  } catch {
    // 読めなければ、すべて自動。
  }
  return result;
}

function read(): Readonly<Record<string, LinkProfileChoice>> {
  if (current) return current;
  current = parseLinkProfiles(storage()?.getItem(STORAGE_KEY) ?? null);
  return current;
}

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // ほかのウィンドウ (デスクトップ版の別ウィンドウ) で変えた分も読み直す。
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    current = null;
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * アカウントのリンクを開く先の選び方。アカウントで選んでいなければアプリ全体の選び方、
 * それも選んでいなければ自動。
 */
export function linkProfileChoice(accountId: string): LinkProfileChoice {
  const saved = read();
  return saved[accountId] ?? saved[APP_DEFAULT_KEY] ?? AUTO;
}

/** アプリ全体の選び方 (選んでいなければ自動)。 */
export function appLinkProfileChoice(
  saved: Readonly<Record<string, LinkProfileChoice>> = read(),
): LinkProfileChoice {
  return saved[APP_DEFAULT_KEY] ?? AUTO;
}

function save(next: Record<string, LinkProfileChoice>) {
  current = next;
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 保存できなくても、このページを開いている間は有効。
  }
  notify();
}

/**
 * アカウントのリンクを開く先を選ぶ。null はアプリ全体の設定に従う (行を消す)。
 */
export function setLinkProfileChoice(
  accountId: string,
  choice: LinkProfileChoice | null,
): void {
  const next = { ...read() };
  if (choice === null) delete next[accountId];
  else next[accountId] = choice;
  save(next);
}

/** アプリ全体のリンクを開く先を選ぶ。自動 (既定) に戻すときは行を消す。 */
export function setAppLinkProfileChoice(choice: LinkProfileChoice): void {
  const next = { ...read() };
  if (choice.mode === "auto") delete next[APP_DEFAULT_KEY];
  else next[APP_DEFAULT_KEY] = choice;
  save(next);
}

/**
 * アカウント ID → 選び方 (アプリ全体の選び方は APP_DEFAULT_KEY の行)。変わると、使っている
 * 部品を描き直す。
 */
export function useLinkProfileChoices(): Readonly<
  Record<string, LinkProfileChoice>
> {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}

/** この端末のブラウザーとプロファイル。アプリ側に頼めなければ null (ブラウザー、古いアプリ)。 */
export function listLinkBrowsers(): Promise<LinkBrowser[] | null> {
  return invokeDesktop<LinkBrowser[]>("list_browser_profiles");
}

/**
 * アプリ側の open_external_url に添える、開く先の指定。
 * 既定のブラウザーで開くときは空のオブジェクト (今までと同じ呼び方)。
 */
export function linkOpenArgs(
  choice: LinkProfileChoice,
  address: string | null,
): { target?: { browser: string; profile: string }; email?: string } {
  switch (choice.mode) {
    case "default":
      return {};
    case "profile":
      return { target: { browser: choice.browser, profile: choice.profile } };
    case "auto":
      return address ? { email: address } : {};
  }
}

/** 自動のとき、アドレスが一致するプロファイル (設定画面で「自動」の行に添えて見せる)。 */
export function matchingProfile(
  browsers: readonly LinkBrowser[],
  address: string,
): { browser: LinkBrowser; profile: LinkBrowserProfile } | null {
  const wanted = address.trim().toLowerCase();
  if (!wanted) return null;
  for (const browser of browsers) {
    const profile = browser.profiles.find(
      (item) => item.email?.toLowerCase() === wanted,
    );
    if (profile) return { browser, profile };
  }
  return null;
}

/** テスト用: 読み込んだ値を捨てる。 */
export function resetLinkProfilesForTest(): void {
  current = null;
}
