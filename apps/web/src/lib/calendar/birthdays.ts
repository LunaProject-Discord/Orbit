import type { Calendar } from "@/lib/calendar/api";

/**
 * 誕生日のカレンダーを 1 つにまとめる (設計 9: サービスの誕生日を 1 つの「誕生日」に)。
 * Google・Outlook のアカウントごとの誕生日のカレンダーと、Orbit の誕生日のカレンダーを
 * サイドバーでは「誕生日」1 つとして出し、表示・通知の切り替えはまとめた全部に効かせる。
 * 予定は同じ日に同じ名前のものを 1 つにする (dedupeBirthdays)。
 */

/** まとめた「誕生日」の ID (サーバーのカレンダーの ID とは重ならない)。 */
export const MERGED_BIRTHDAYS_ID = "orbit:birthdays";

export function isBirthdays(calendar: Pick<Calendar, "source" | "birthdays">) {
  return calendar.source === "birthdays" || calendar.birthdays === true;
}

const membersOf = new WeakMap<Calendar, readonly Calendar[]>();

/** まとめた「誕生日」なら、その中身のカレンダー。ほかは、そのカレンダーだけ。 */
export function birthdayMembers(calendar: Calendar): readonly Calendar[] {
  return membersOf.get(calendar) ?? [calendar];
}

export function isMergedBirthdays(calendar: Calendar): boolean {
  return membersOf.has(calendar);
}

/**
 * 誕生日のカレンダーをまとめた、見かけのカレンダーを作る。1 つも無ければ null。
 * 色は最初のカレンダーのもの、表示・通知は 1 つでもオンならオン。
 */
export function mergeBirthdays(
  calendars: readonly Calendar[],
): Calendar | null {
  const members = calendars.filter(isBirthdays);
  const first = members[0];
  if (!first) return null;
  const merged: Calendar = {
    ...first,
    id: MERGED_BIRTHDAYS_ID,
    accountId: null,
    source: "birthdays",
    name: "誕生日",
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
    birthdays: true,
  };
  membersOf.set(merged, members);
  return merged;
}

/** 同じ人の誕生日を見分ける名前 (空白の違いは無視する)。 */
function birthdayKey(title: string, day: string): string {
  return `${day}\u0000${title.replace(/\s+/g, "")}`;
}

/**
 * 誕生日のカレンダーの予定のうち、同じ日に同じ名前のものを 1 つにする
 * (複数のサービスに同じ人の誕生日があるとき)。ほかの予定はそのまま。
 */
export function dedupeBirthdays<T>(
  items: readonly T[],
  info: (item: T) => { birthday: boolean; title: string; day: string },
): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const { birthday, title, day } = info(item);
    if (!birthday) return true;
    const key = birthdayKey(title, day);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
