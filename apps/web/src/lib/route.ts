import type { SearchParams } from "@/lib/api";
import { MAIL_PATH } from "@/lib/app-navigation";
import { emptyFilters, isSearchActive } from "@/lib/search";
import { filtersToText } from "@/lib/search-input";
import {
  buildSettingsRoute,
  isSettingsPath,
  parseSettingsRoute,
} from "@/lib/settings-route";

/**
 * 画面の状態のうち、URL に残すもの。再読み込みやブックマーク、ブラウザーの「戻る」で
 * 同じ表示に戻れるようにする。
 *
 * 表示はパスで表す (/mail/accounts/<ID>/folders/<ID>/messages/<ID> など)。検索の内容だけは
 * ? 以降に置く。設定は、どのアプリの上にも出すダイアログなので lib/settings-route.ts で扱う。
 *
 * Web は静的ファイルとして出力し、Tauri / Capacitor にも同梱するので、Next.js のページは
 * "/" の 1 つだけで、パスはこのファイルが読み取る。知らないパスを開いたときに同じ画面を
 * 返すのは、配信する側の役目 (Caddy の設定、サービスワーカー、not-found.tsx)。
 */
export type MailRoute = {
  /** 表示するアカウント。null なら全アカウント。 */
  accountId: string | null;
  /** 表示するフォルダ。null なら受信トレイ。 */
  mailboxId: string | null;
  /** 表示する統合フォルダ。null なら通常のフォルダ。 */
  unifiedId: string | null;
  /** 下書きの一覧を表示している。 */
  drafts: boolean;
  /** フォルダ以外の表示 (スター付き、送信待ち)。null ならフォルダの一覧。 */
  special: SpecialView | null;
  /** 開いているメール。 */
  messageId: string | null;
  /** 会話の全体ではなく、会話の中のその 1 通だけを開いている (一覧で会話を広げて選んだとき)。 */
  single: boolean;
  /** 作成画面で開いている下書きの ID。まだ何も書いていない新規のメールは "new"。 */
  composeId: string | null;
  /** 実行中の検索。null なら通常の一覧。 */
  search: SearchParams | null;
};

/** フォルダに結び付かない表示。 */
export type SpecialView = "starred" | "outgoing";
const SPECIAL_VIEWS: readonly string[] = ["starred", "outgoing"];
/** サイドバーで選べる、フォルダ以外の項目 (設定はダイアログを開く)。 */
export type SidebarView = SpecialView | "settings";

/** 以前のメールの URL (/mail が付く前) の、最初の部分。 */
const LEGACY_MAIL_HEADS: readonly string[] = [
  "accounts",
  "unified",
  "messages",
  "drafts",
  "starred",
  "outgoing",
  "compose",
];

export const emptyRoute: MailRoute = {
  accountId: null,
  mailboxId: null,
  unifiedId: null,
  drafts: false,
  special: null,
  messageId: null,
  single: false,
  composeId: null,
  search: null,
};

/** 作成画面で、まだ何も書いていない新規のメールを指す値。 */
export const NEW_COMPOSE = "new";

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function idOf(params: URLSearchParams, name: string): string | null {
  const value = params.get(name);
  return value && ID.test(value) ? value.toLowerCase() : null;
}

function dateOf(params: URLSearchParams, name: string): string {
  const value = params.get(name) ?? "";
  return DATE.test(value) ? value : "";
}

/** 一覧を表す URL に付ける、検索の内容を読み取る。 */
function searchOf(params: URLSearchParams): SearchParams | null {
  // 以前の絞り込み条件 (from= など) は、検索欄の書き方 (from:…) にして読む。
  const search: SearchParams = {
    text: filtersToText(params.get("q") ?? "", {
      from: params.get("from") ?? "",
      to: params.get("to") ?? "",
      subject: params.get("subject") ?? "",
      since: dateOf(params, "since"),
      until: dateOf(params, "until"),
      hasAttachment: params.get("attachment") === "1",
      unread: params.get("unread") === "1",
      flagged: params.get("starred") === "1",
    }),
    filters: emptyFilters,
    scope: params.get("in") === "folder" ? "folder" : "all",
  };
  return isSearchActive(search) ? search : null;
}

/** 以前の URL (すべて ? 以降に置いていた形) にだけ現れる名前。 */
const LEGACY_KEYS = ["account", "folder", "message", "view", "compose"];

/**
 * 以前の形の URL (/?account=…&folder=…&message=… など) を読み取る。
 * ブックマークや、古い版が出した通知から開けるように残している。
 * 開くと canonicalAppUrl がいまの形の URL に書き換える。
 */
function parseLegacyRoute(params: URLSearchParams): MailRoute {
  const compose = params.get("compose");
  const composeId = compose === NEW_COMPOSE ? compose : idOf(params, "compose");
  const view = params.get("view");
  if (view === "drafts") {
    return { ...emptyRoute, drafts: true, composeId };
  }
  if (view && SPECIAL_VIEWS.includes(view)) {
    return {
      ...emptyRoute,
      special: view as SpecialView,
      messageId: view === "starred" ? idOf(params, "message") : null,
      single: false,
      composeId,
    };
  }
  return {
    accountId: idOf(params, "account"),
    mailboxId: idOf(params, "folder"),
    unifiedId: null,
    drafts: false,
    special: null,
    messageId: idOf(params, "message"),
    single: false,
    composeId,
    search: searchOf(params),
  };
}

/** パスがメールの画面か (/mail、/mail/…)。 */
export function isMailPath(pathname: string): boolean {
  return pathname === MAIL_PATH || pathname.startsWith(`${MAIL_PATH}/`);
}

function splitUrl(url: string): { path: string; params: URLSearchParams } {
  const mark = url.indexOf("?");
  const path = mark === -1 ? url : url.slice(0, mark);
  const params = new URLSearchParams(mark === -1 ? "" : url.slice(mark + 1));
  return { path, params };
}

/** 新しいウィンドウの種類 (lib/windows.ts の ?window=…&fresh=1)。古い URL を書き換えても残す。 */
const WINDOW_KEYS = ["window", "fresh"];

/**
 * 以前の形の URL を、いまの形にする。いまの形 (または知らない形) なら null。
 *
 *   /  /?q=…                        → /mail  /mail?q=…
 *   /?account=…&message=… など      → /mail/accounts/…/messages/…
 *   /?view=settings                 → /settings
 *   /accounts/…  /drafts  /starred  /outgoing  /unified/…  /messages/…  /compose/…
 *                                   → /mail/accounts/… など (? 以降もそのまま)
 *   /settings/<カテゴリ>            → /settings/<分類>/<ページ> (/settings/fonts → /settings/common/fonts)
 *
 * ブックマーク、古い版が出した通知 (サービスワーカーが組み立てた /messages/<ID>)、
 * サービスワーカーが保存した画面、古いアプリ・古いサーバーが覚えている URL から来る。
 */
export function canonicalAppUrl(url: string): string | null {
  const { path, params } = splitUrl(url);
  const segments = path.split("/").filter((segment) => segment !== "");
  const query = params.toString();
  if (segments.length === 0) {
    if (!LEGACY_KEYS.some((key) => params.has(key))) {
      return `${MAIL_PATH}${query === "" ? "" : `?${query}`}`;
    }
    if (params.get("view") === "settings") return buildSettingsRoute(null);
    const built = buildRoute(parseLegacyRoute(params));
    const extra = new URLSearchParams();
    for (const key of WINDOW_KEYS) {
      const value = params.get(key);
      if (value !== null) extra.set(key, value);
    }
    const tail = extra.toString();
    if (tail === "") return built;
    return `${built}${built.includes("?") ? "&" : "?"}${tail}`;
  }
  const head = segments[0] as string;
  const joined = `/${segments.join("/")}`;
  if (LEGACY_MAIL_HEADS.includes(head)) {
    return `${MAIL_PATH}${joined}${query === "" ? "" : `?${query}`}`;
  }
  if (isSettingsPath(joined)) {
    const settings = parseSettingsRoute(joined);
    const canonical = buildSettingsRoute(
      settings?.page ?? null,
      settings?.account ?? null,
    );
    return canonical === path ? null : canonical;
  }
  return null;
}

/**
 * URL (パスと ? 以降) から、メールの画面の状態を読み取る。形の合わない部分は無いものとして扱う。
 * 以前の形 (/mail が付く前の /accounts/… や /?account=…) も読む。
 *
 *   /mail                                         すべての受信トレイ
 *   /mail/accounts/<ID>                           アカウントの受信トレイ
 *   /mail/accounts/<ID>/folders/<ID>              フォルダ
 *   /mail/unified/<ID>                            統合フォルダ
 *   …/messages/<ID>                               メール (会話) を開いた状態
 *   …/messages/<ID>/single                        会話の中の 1 通だけを開いた状態
 *   /mail/drafts  /mail/starred  /mail/outgoing   フォルダ以外の表示
 *   …/compose/<下書きの ID>  …/compose/new        作成画面を開いた状態
 *   …?q=<語>&from=…                               検索 (一覧の URL に付ける)
 */
export function parseRoute(url: string): MailRoute {
  const { path, params } = splitUrl(canonicalAppUrl(url) ?? url);
  const all = path.split("/").filter((segment) => segment !== "");
  // メールの画面でない URL (設定・カレンダーなど) は、すべての受信トレイとして扱う。
  if (all[0] !== "mail") return { ...emptyRoute };
  const segments = all.slice(1);
  if (segments.length === 0) {
    return { ...emptyRoute, search: searchOf(params) };
  }

  let index = 0;
  /** 次が「名前/ID」の並びなら、その ID を取り出して先へ進む。 */
  const take = (name: string): string | null => {
    const value = segments[index + 1];
    if (segments[index] !== name || !value || !ID.test(value)) return null;
    index += 2;
    return value.toLowerCase();
  };

  const route: MailRoute = { ...emptyRoute };
  const head = segments[0] as string;
  if (head === "drafts") {
    route.drafts = true;
    index = 1;
  } else if (SPECIAL_VIEWS.includes(head)) {
    route.special = head as SpecialView;
    index = 1;
    // スター付きの一覧では、メールを開ける。
    if (head === "starred") route.messageId = take("messages");
  } else {
    route.unifiedId = take("unified");
    if (!route.unifiedId) {
      route.accountId = take("accounts");
      route.mailboxId = take("folders");
    }
    route.messageId = take("messages");
    route.search = searchOf(params);
  }
  if (route.messageId && segments[index] === "single") {
    route.single = true;
    index += 1;
  }
  if (segments[index] === "compose") {
    const value = segments[index + 1] ?? "";
    route.composeId =
      value === NEW_COMPOSE
        ? value
        : ID.test(value)
          ? value.toLowerCase()
          : null;
  }
  return route;
}

/** 一覧の場所 (どのフォルダを出しているか)。 */
export type MailPlace = Pick<
  MailRoute,
  "accountId" | "mailboxId" | "unifiedId" | "special"
>;

/**
 * ホーム画面のウィジェットから渡された URL のうち、一覧の場所だけを読み取る。
 * 無い (通知や古いサーバー) か、メールの一覧でなければ、すべての受信トレイ。
 */
export function mailPlaceOf(path: unknown): MailPlace {
  const route =
    typeof path === "string" && isMailPath(path)
      ? parseRoute(path)
      : emptyRoute;
  return {
    accountId: route.accountId,
    mailboxId: route.mailboxId,
    unifiedId: route.unifiedId,
    special: route.special === "starred" ? route.special : null,
  };
}

/**
 * 画面の状態を URL (パスと ? 以降) にする。何も選んでいなければ "/mail"。
 * 同じ状態は必ず同じ文字列になるので、文字列どうしを比べて変化を判定できる。
 */
export function buildRoute(route: MailRoute): string {
  const segments: string[] = [];
  const params = new URLSearchParams();
  if (route.drafts) {
    segments.push("drafts");
  } else if (route.special) {
    segments.push(route.special);
    if (route.special === "starred" && route.messageId) {
      segments.push("messages", route.messageId);
      if (route.single) segments.push("single");
    }
  } else {
    if (route.unifiedId) segments.push("unified", route.unifiedId);
    else {
      if (route.accountId) segments.push("accounts", route.accountId);
      if (route.mailboxId) segments.push("folders", route.mailboxId);
    }
    if (route.messageId) {
      segments.push("messages", route.messageId);
      if (route.single) segments.push("single");
    }
    const search = route.search;
    if (search && isSearchActive(search)) {
      const { filters } = search;
      if (search.text !== "") params.set("q", search.text);
      if (filters.from !== "") params.set("from", filters.from);
      if (filters.to !== "") params.set("to", filters.to);
      if (filters.subject !== "") params.set("subject", filters.subject);
      if (DATE.test(filters.since)) params.set("since", filters.since);
      if (DATE.test(filters.until)) params.set("until", filters.until);
      if (filters.hasAttachment) params.set("attachment", "1");
      if (filters.unread) params.set("unread", "1");
      if (filters.flagged) params.set("starred", "1");
      if (search.scope === "folder") params.set("in", "folder");
    }
  }
  if (route.composeId) segments.push("compose", route.composeId);
  const query = params.toString();
  const path =
    segments.length === 0 ? MAIL_PATH : `${MAIL_PATH}/${segments.join("/")}`;
  return `${path}${query === "" ? "" : `?${query}`}`;
}

/** 検索の内容が同じか。同じなら、一覧を読み込み直さずに済む。 */
export function sameSearch(
  a: SearchParams | null,
  b: SearchParams | null,
): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.text === b.text &&
    a.scope === b.scope &&
    (Object.keys(emptyFilters) as (keyof typeof emptyFilters)[]).every(
      (key) => a.filters[key] === b.filters[key],
    )
  );
}

/**
 * 状態が変わったときの、ブラウザーの履歴の扱い。
 * - push: 履歴に積む。「戻る」で前の表示に戻れる。
 * - replace: いまの履歴を書き換える (検索欄の入力や、メールからメールへの移動)。
 * - close: メールや作成画面を閉じた。開く前の表示が 1 つ前の履歴にあればそこへ戻り、
 *   無ければ書き換える (閉じたあとの「戻る」で、閉じたものがまた開かないように)。
 */
export type HistoryMode = "push" | "replace" | "close";

export function historyMode(current: MailRoute, next: MailRoute): HistoryMode {
  if (
    current.accountId !== next.accountId ||
    current.mailboxId !== next.mailboxId ||
    current.unifiedId !== next.unifiedId ||
    current.drafts !== next.drafts ||
    current.special !== next.special
  ) {
    return "push";
  }
  const opened =
    (!current.messageId && next.messageId) ||
    (!current.composeId && next.composeId);
  if (opened) return "push";
  const closed =
    (current.messageId && !next.messageId) ||
    (current.composeId && !next.composeId);
  return closed ? "close" : "replace";
}

/**
 * ログイン後に戻る先として使える URL か。このアプリの中のパスだけを通す
 * (//example.com のような、ほかのサイトへ移る値は通さない)。
 */
export function safeReturnPath(value: string | null): string | null {
  if (!value || !value.startsWith("/")) return null;
  if (value.startsWith("//") || value.includes("\\")) return null;
  // URL の解釈で取り除かれる文字 (タブ、改行など) を挟むと、/ と / がつながって
  // ほかのサイトを指す値になるので、制御文字と空白を含む値は通さない。
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code <= 0x20 || code === 0x7f) return null;
  }
  if (value === "/" || value.startsWith("/login")) return null;
  // 最後に、実際に URL として解釈しても同じサイトの中に留まることを確かめる。
  try {
    const base = "https://orbit.invalid";
    if (new URL(value, base).origin !== base) return null;
  } catch {
    return null;
  }
  return value;
}
