import { useEffect, useSyncExternalStore } from "react";
import {
  brandForPath,
  FAVICON_PNG_ID,
  FAVICON_SVG_ID,
  faviconHref,
  type PageBrand,
} from "@/lib/favicon";

export type { PageBrand } from "@/lib/favicon";

/**
 * タブの題名とファビコン、デスクトップ版のウィンドウの名前を、開いている画面に合わせる。
 *
 * 題名は「<画面の名前> - <アプリ名>」(画面の名前が無ければアプリ名だけ)。
 * - アプリ (mail / calendar / orbit) は usePageBrand で、画面の名前は usePageTitle で登録する。
 * - ブラウザーのタブでは、メールの画面だけ先頭に受信トレイの未読数を付ける (「(3) 受信トレイ - Orbit Mail」)。
 *   デスクトップ版のウィンドウの名前と細いタイトルバーには付けない (タスクバーのバッジで出すため)。
 * - ファビコンは layout.tsx の head の link (lib/favicon.ts) の href を書き換える。
 *   読み込み直後は FAVICON_SCRIPT が URL のパスから決め、React が動き出したらここが受け持つ。
 */

export const PAGE_BRAND_NAMES: Record<PageBrand, string> = {
  mail: "Orbit Mail",
  calendar: "Orbit Calendar",
  orbit: "Orbit",
};

/**
 * 画面の名前の優先度。React の effect は子から先に走るので、登録の順ではなくこの値で決める。
 * 同じ優先度なら、後から登録した方を出す。
 */
export const PAGE_TITLE_PRIORITY = {
  /** アプリの画面 (メールの一覧・開いているメール、カレンダーの期間)。 */
  app: 0,
  /** アプリの上に出すダイアログ (設定)。 */
  dialog: 1,
  /** 作成専用・メール専用のウィンドウ。 */
  window: 2,
} as const;

/** 題名の先頭に付ける未読数 (999 を超えたら「999+」)。 */
function unreadLabel(count: number): string {
  return count > 999 ? "999+" : String(count);
}

/**
 * 題名を組み立てる。brand が null (まだどの画面も登録していない) ならアプリ名は Orbit。
 * 未読数はメールの画面のときだけ付け、desktop (ウィンドウの名前・細いタイトルバー) では付けない。
 */
export function formatPageTitle({
  brand,
  title,
  unread = 0,
  desktop = false,
}: {
  brand: PageBrand | null;
  title: string | null;
  unread?: number;
  desktop?: boolean;
}): string {
  const app = PAGE_BRAND_NAMES[brand ?? "orbit"];
  const base = brand && title ? `${title} - ${app}` : app;
  if (desktop || brand !== "mail" || unread <= 0) return base;
  return `(${unreadLabel(unread)}) ${base}`;
}

export type PageTitleState = {
  brand: PageBrand | null;
  title: string | null;
  unread: number;
};

let nextId = 0;
const brands: { id: number; brand: PageBrand }[] = [];
const titles: { id: number; title: string; priority: number }[] = [];
let unread = 0;
const INITIAL: PageTitleState = { brand: null, title: null, unread: 0 };
let state: PageTitleState = INITIAL;
const listeners = new Set<() => void>();

/** 登録されたものから、いま出す題名を選ぶ (優先度が高いもの、同じなら後から登録したもの)。 */
function pickTitle(): string | null {
  let best: (typeof titles)[number] | null = null;
  for (const entry of titles) {
    if (
      !best ||
      entry.priority > best.priority ||
      (entry.priority === best.priority && entry.id > best.id)
    ) {
      best = entry;
    }
  }
  return best?.title ?? null;
}

function setHref(id: string, href: string) {
  const link = document.getElementById(id);
  if (link && link.getAttribute("href") !== href) {
    link.setAttribute("href", href);
  }
}

function applyToDocument(next: PageTitleState) {
  if (typeof document === "undefined") return;
  document.title = formatPageTitle(next);
  const brand = next.brand ?? brandForPath(window.location.pathname);
  setHref(FAVICON_SVG_ID, faviconHref(brand, "svg"));
  setHref(FAVICON_PNG_ID, faviconHref(brand, "png"));
}

function update() {
  const next: PageTitleState = {
    brand: brands.at(-1)?.brand ?? null,
    title: pickTitle(),
    unread,
  };
  if (
    next.brand === state.brand &&
    next.title === state.title &&
    next.unread === state.unread
  ) {
    return;
  }
  state = next;
  applyToDocument(next);
  for (const listener of listeners) listener();
}

function remove<T extends { id: number }>(list: T[], id: number) {
  const index = list.findIndex((entry) => entry.id === id);
  if (index >= 0) list.splice(index, 1);
}

/** 今の画面のアプリを登録する (null なら登録しない)。外すと前に登録したものに戻る。 */
export function usePageBrand(brand: PageBrand | null): void {
  useEffect(() => {
    if (!brand) return;
    const id = ++nextId;
    brands.push({ id, brand });
    update();
    return () => {
      remove(brands, id);
      update();
    };
  }, [brand]);
}

/** 画面の名前を登録する (null なら登録しない)。外すと下の優先度のものに戻る。 */
export function usePageTitle(
  title: string | null,
  priority: number = PAGE_TITLE_PRIORITY.app,
): void {
  useEffect(() => {
    if (!title) return;
    const id = ++nextId;
    titles.push({ id, title, priority });
    update();
    return () => {
      remove(titles, id);
      update();
    };
  }, [title, priority]);
}

/** 受信トレイの未読数 (ブラウザーのタブの題名の先頭に出す)。 */
export function setPageUnread(count: number): void {
  unread = Math.max(0, count);
  update();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** いまの題名の状態。デスクトップ版のタイトルバーが使う。 */
export function usePageTitleState(): PageTitleState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => INITIAL,
  );
}

/** デスクトップ版のウィンドウの名前と細いタイトルバーに出す名前 (未読数なし)。 */
export function windowTitleOf(current: PageTitleState): string {
  return formatPageTitle({ ...current, desktop: true });
}

/** テスト用: 登録をすべて消す。 */
export function resetPageTitleForTest(): void {
  brands.length = 0;
  titles.length = 0;
  unread = 0;
  state = INITIAL;
}

/** 製品名の付かない Orbit の画面 (ログイン、管理画面など) の題名を登録する。 */
export function useOrbitPageTitle(title: string): void {
  usePageBrand("orbit");
  usePageTitle(title);
}
