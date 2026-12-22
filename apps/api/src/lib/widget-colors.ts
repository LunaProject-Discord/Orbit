import { isBirthdaysCalendar, isHolidaysCalendar } from "@orbit/core";

/**
 * ウィジェットに出すカレンダーの色。画面 (apps/web の components/calendar/colors.ts と
 * lib/account-colors.ts) と同じ決め方にする。画面を開いたことのある端末では、画面が伝えた色を
 * 端末の側で優先するので、ここで決める色は、まだ伝わっていないカレンダーに使われる。
 */

/** 色を選んでいないカレンダーに、並び順で割り当てる色。 */
const CALENDAR_PALETTE = [
  "#0ea5e9",
  "#6366f1",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#f43f5e",
  "#14b8a6",
  "#64748b",
] as const;

/** 色を選んでいないアカウントに、追加した順で割り当てる色。 */
const ACCOUNT_PALETTE = [
  "#0ea5e9",
  "#8b5cf6",
  "#10b981",
  "#f59e0b",
  "#f43f5e",
  "#14b8a6",
  "#f97316",
  "#64748b",
] as const;

const HOLIDAYS_COLOR = "#f43f5e";
const HEX = /^#[0-9a-f]{6}$/i;

type ColoredCalendar = {
  id: string;
  accountId: string | null;
  source: string;
  color: string | null;
  colorCustom: boolean;
  accountDefault: boolean;
};

/**
 * カレンダーの ID ごとの色 ("#rrggbb")。calendars は画面での並び順、accounts は追加した順に渡す。
 */
export function widgetCalendarColors(
  calendars: readonly ColoredCalendar[],
  accounts: readonly { id: string; color: string | null }[],
): Map<string, string> {
  const accountColors = new Map(
    accounts.map((account, index) => [
      account.id,
      account.color && HEX.test(account.color)
        ? account.color
        : (ACCOUNT_PALETTE[index % ACCOUNT_PALETTE.length] as string),
    ]),
  );
  return new Map(
    calendars.map((calendar, index) => {
      const account =
        calendar.accountDefault && !calendar.colorCustom && calendar.accountId
          ? accountColors.get(calendar.accountId)
          : undefined;
      const own =
        calendar.color && HEX.test(calendar.color) ? calendar.color : null;
      const fallback =
        calendar.source === "holidays"
          ? HOLIDAYS_COLOR
          : (CALENDAR_PALETTE[index % CALENDAR_PALETTE.length] as string);
      return [calendar.id, account ?? own ?? fallback];
    }),
  );
}

/** 画面で 1 つにまとめて出すカレンダーの種類 (誕生日・祝日)。ほかは null。 */
export function mergedKind(
  calendar: Parameters<typeof isBirthdaysCalendar>[0] &
    Parameters<typeof isHolidaysCalendar>[0],
): "birthdays" | "holidays" | null {
  if (isBirthdaysCalendar(calendar)) return "birthdays";
  if (isHolidaysCalendar(calendar)) return "holidays";
  return null;
}
