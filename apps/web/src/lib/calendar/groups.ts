import type { Account } from "@/lib/api";
import type { Calendar } from "@/lib/calendar/api";
import { mergeCalendars, mergeKindOf } from "@/lib/calendar/merged-calendars";
import {
  type SidebarOrder,
  sidebarAccountOrder,
} from "@/lib/sidebar-categories";

/** サイドバーのカレンダーのまとまり (アカウントごと、Orbit 内、購読、その他)。 */
export type CalendarGroup = {
  key: string;
  name: string;
  /** アドレスとサービスの名前など。 */
  sub: string | null;
  /** アカウントのカレンダーの同期に失敗した理由 (calendarError)。無ければ null。 */
  error: string | null;
  calendars: Calendar[];
  /**
   * 見出しの左に出すアカウントの印 (メールのサイドバーと同じ AccountMark)。アカウントの
   * まとまりでなければ null (種類ごとのアイコンを出す)。
   */
  mark?: { account: Account; accounts: readonly Account[] } | null;
};

function sortCalendars(calendars: Calendar[]): Calendar[] {
  return [...calendars].sort(
    (a, b) =>
      (a.sortOrder ?? Number.POSITIVE_INFINITY) -
        (b.sortOrder ?? Number.POSITIVE_INFINITY) ||
      a.name.localeCompare(b.name, "ja"),
  );
}

/**
 * カレンダーをサイドバーのまとまりに分ける。アカウントの並び順は Orbit 全体で共通
 * (メールのサイドバーに見えている順。order を渡さなければアカウントの並び順 sortOrder)。
 */
export function groupCalendars(
  calendars: readonly Calendar[],
  accounts: readonly Account[],
  options: {
    /**
     * アカウントの一覧に無いアカウントのカレンダーを、「アカウント」という仮の名前の
     * まとまりで出すか。既定では出さない (一覧を読み直すと名前とアイコンが分かるので、
     * 仮の名前から後で変わるのを見せない)。一覧を取得できなかったときに true にする。
     */
    unknownAccounts?: boolean;
    /** メールのサイドバーの並び (カテゴリに入れたアカウントの位置)。useSidebarOrder で得る。 */
    order?: SidebarOrder | null;
  } = {},
): CalendarGroup[] {
  const groups: CalendarGroup[] = [];
  const byAccount = new Map<string, Calendar[]>();
  const local: Calendar[] = [];
  const subscribed: Calendar[] = [];
  const other: Calendar[] = [];
  // 誕生日・祝日のカレンダー (アカウントのものを含む) は、「その他」の「祝日」「誕生日」
  // 1 つずつにまとめる。
  other.push(...mergeCalendars(calendars));
  for (const calendar of calendars) {
    if (mergeKindOf(calendar)) continue;
    if (calendar.accountId) {
      const list = byAccount.get(calendar.accountId) ?? [];
      list.push(calendar);
      byAccount.set(calendar.accountId, list);
    } else if (calendar.source === "local") local.push(calendar);
    else if (calendar.source === "ics") subscribed.push(calendar);
    else other.push(calendar);
  }
  for (const account of sidebarAccountOrder(accounts, options.order)) {
    const list = byAccount.get(account.id);
    const error = account.calendarEnabled
      ? (account.calendarError ?? null)
      : null;
    // カレンダーがまだ 1 つも無くても、同期に失敗していれば、その理由を見せるために出す。
    if (!list && !error) continue;
    byAccount.delete(account.id);
    groups.push({
      key: account.id,
      name: account.displayName || account.email,
      // メールのサイドバーと同じく、名前があるときだけ下にアドレスを出す (サービスの名前は出さない)。
      sub: account.displayName ? account.email : null,
      error,
      calendars: sortCalendars(list ?? []),
      mark: { account, accounts },
    });
  }
  // アカウントの一覧に無いアカウントのカレンダー。
  for (const [key, list] of options.unknownAccounts ? byAccount : []) {
    groups.push({
      key,
      name: "アカウント",
      sub: null,
      error: null,
      calendars: sortCalendars(list),
    });
  }
  if (local.length > 0) {
    groups.push({
      key: "local",
      name: "Orbit",
      sub: "このサーバーだけ",
      error: null,
      calendars: sortCalendars(local),
    });
  }
  if (subscribed.length > 0) {
    groups.push({
      key: "ics",
      name: "購読",
      sub: "ICS",
      error: null,
      calendars: sortCalendars(subscribed),
    });
  }
  if (other.length > 0) {
    groups.push({
      key: "other",
      name: "その他",
      sub: null,
      error: null,
      calendars: sortCalendars(other),
    });
  }
  return groups;
}

/**
 * まとまりの中のカレンダーを並び替えられるか。「その他」には、まとめた「祝日」「誕生日」
 * (中身が複数のカレンダー) が入るので並び替えない。
 */
export function groupSortable(group: CalendarGroup): boolean {
  return group.key !== "other" && group.calendars.length > 1;
}

/**
 * まとまりの中の新しい並び (ids) を、カレンダーごとの表示順 (sortOrder) の変更にする。
 * 表示順はまとまりの中だけで比べるので、0 から振り直す。値が変わらないものは含めない。
 */
export function reorderChanges(
  calendars: readonly Calendar[],
  ids: readonly string[],
): [id: string, sortOrder: number][] {
  const byId = new Map(calendars.map((calendar) => [calendar.id, calendar]));
  return ids.flatMap((id, index) =>
    byId.has(id) && byId.get(id)?.sortOrder !== index
      ? [[id, index] as [string, number]]
      : [],
  );
}

/** まとまりの中で、並び替えたことがある (表示順を持つ) カレンダーがあるか。 */
export function groupReordered(group: CalendarGroup): boolean {
  return group.calendars.some((calendar) => calendar.sortOrder !== null);
}

/**
 * カレンダーをサイドバーと同じ順に並べる (予定を作るときの既定のカレンダーや、
 * カレンダーの選択肢に使う)。サイドバーに出ていないもの (アカウントの一覧を読み込む前など)
 * は、元の順のまま後ろに付ける。
 */
export function inSidebarOrder(
  calendars: readonly Calendar[],
  groups: readonly CalendarGroup[],
): Calendar[] {
  const position = new Map<string, number>();
  for (const group of groups) {
    for (const calendar of group.calendars) {
      if (!position.has(calendar.id)) position.set(calendar.id, position.size);
    }
  }
  return calendars
    .map((calendar, index) => ({ calendar, index }))
    .sort(
      (a, b) =>
        (position.get(a.calendar.id) ?? position.size + a.index) -
        (position.get(b.calendar.id) ?? position.size + b.index),
    )
    .map(({ calendar }) => calendar);
}
