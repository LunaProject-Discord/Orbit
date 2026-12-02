import type { Calendar } from "@/lib/calendar/api";

/**
 * 誕生日と祝日のカレンダーを、それぞれ 1 つにまとめる (設計 9: サービスの誕生日を 1 つの
 * 「誕生日」に。祝日も同じく、あおいさんの希望)。Google・Outlook のアカウントごとの誕生日・祝日の
 * カレンダーと Orbit のものを、サイドバーでは「誕生日」「祝日」1 つずつとして出し、表示・通知の
 * 切り替えはまとめた全部に効かせる。予定は同じ日に同じ名前のものを 1 つにする (dedupeMerged)。
 *
 * アカウントの祝日のうち国や地域が分かったもの (サーバーが holidayRegion を付ける) は、まとめる
 * 前に除く (isHiddenAccountHolidays)。その国や地域はサーバーが Orbit の祝日の設定に足すので、
 * Orbit の祝日として出る (docs/holidays.md)。まとめるのは、国や地域が分からないアカウントの祝日
 * (宗教の祝日など) と古いサーバーのときだけ。
 */

export type MergeKind = "birthdays" | "holidays";

const KINDS: readonly { kind: MergeKind; id: string; name: string }[] = [
  { kind: "holidays", id: "orbit:holidays", name: "祝日" },
  { kind: "birthdays", id: "orbit:birthdays", name: "誕生日" },
];

/** まとめた「誕生日」の ID (サーバーのカレンダーの ID とは重ならない)。 */
export const MERGED_BIRTHDAYS_ID = "orbit:birthdays";
export const MERGED_HOLIDAYS_ID = "orbit:holidays";

/**
 * 画面に出さないアカウントの祝日のカレンダーか (国や地域が分かり、Orbit の祝日で出すもの)。
 * サイドバー・予定の表示・検索・カレンダーの選択・通知の設定のどこにも出さない
 * (端末の控えの client と、listCalendars が除く)。
 */
export function isHiddenAccountHolidays(
  calendar: Pick<Calendar, "source" | "holidayRegion">,
): boolean {
  return (
    calendar.source !== "holidays" &&
    typeof calendar.holidayRegion === "string" &&
    calendar.holidayRegion !== ""
  );
}

/** まとめる種類のカレンダーなら、その種類。 */
export function mergeKindOf(
  calendar: Pick<Calendar, "source" | "birthdays" | "holidays">,
): MergeKind | null {
  if (calendar.source === "birthdays" || calendar.birthdays === true) {
    return "birthdays";
  }
  if (calendar.source === "holidays" || calendar.holidays === true) {
    return "holidays";
  }
  return null;
}

export function isBirthdays(
  calendar: Pick<Calendar, "source" | "birthdays" | "holidays">,
) {
  return mergeKindOf(calendar) === "birthdays";
}

const membersOf = new WeakMap<Calendar, readonly Calendar[]>();

/** まとめたカレンダーなら、その中身のカレンダー。ほかは、そのカレンダーだけ。 */
export function mergedMembers(calendar: Calendar): readonly Calendar[] {
  return membersOf.get(calendar) ?? [calendar];
}

export function isMergedCalendar(calendar: Calendar): boolean {
  return membersOf.has(calendar);
}

/**
 * まとめた見かけのカレンダーを、種類ごとに作る (無い種類は作らない)。中身は Orbit のもの
 * (source が種類と同じ) を先にし、色はいちばん先のカレンダーのもの、表示・通知は 1 つでも
 * オンならオン。
 */
export function mergeCalendars(calendars: readonly Calendar[]): Calendar[] {
  const result: Calendar[] = [];
  for (const { kind, id, name } of KINDS) {
    const members = calendars
      .filter(
        (calendar) =>
          mergeKindOf(calendar) === kind && !isHiddenAccountHolidays(calendar),
      )
      .sort((a, b) => Number(b.source === kind) - Number(a.source === kind));
    const first = members[0];
    if (!first) continue;
    const merged: Calendar = {
      ...first,
      id,
      accountId: null,
      source: kind,
      name,
      description: null,
      readOnly: true,
      visible: members.some((calendar) => calendar.visible),
      url: null,
      pollIntervalSeconds: null,
      lastError:
        members.find((calendar) => calendar.lastError)?.lastError ?? null,
      scheduling: "none",
      imipAccountId: null,
      imipSender: null,
      schedulingBlocked: null,
      primary: null,
      accessRole: null,
      notify:
        first.notify === undefined
          ? undefined
          : members.some((calendar) => calendar.notify === true),
      notifyDefault: false,
      defaultRemindersEditable: false,
      birthdays: kind === "birthdays",
      holidays: kind === "holidays",
    };
    membersOf.set(merged, members);
    result.push(merged);
  }
  return result;
}

/** まとめた先の色に使う、いちばん先のカレンダー。まとめる種類でなければ、そのまま。 */
export function mergeColorSource(
  calendar: Calendar,
  merged: readonly Calendar[],
): Calendar {
  const kind = mergeKindOf(calendar);
  if (!kind) return calendar;
  const target = merged.find((entry) => entry.source === kind);
  return (target && mergedMembers(target)[0]) ?? calendar;
}

/**
 * まとめる種類 (誕生日・祝日) の予定のうち、同じ種類で同じ日に同じ名前 (空白の違いは無視) の
 * ものを 1 つにする (複数のサービスに同じ誕生日・祝日があるとき)。ほかの予定はそのまま。
 */
export function dedupeMerged<T>(
  items: readonly T[],
  info: (item: T) => { kind: MergeKind | null; title: string; day: string },
): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const { kind, title, day } = info(item);
    if (!kind) return true;
    const key = `${kind}\u0000${day}\u0000${title.replace(/\s+/g, "")}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
