import type { Calendar } from "@/lib/calendar/api";

/** 今日の印などに使う、カレンダーの色 (Orbit Calendar の色)。 */
export const CALENDAR_BRAND = "#F43F7A";

/** 色を選んでいないカレンダーに、並び順で割り当てる色。 */
const PALETTE = [
  "#0ea5e9",
  "#6366f1",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#f43f5e",
  "#14b8a6",
  "#64748b",
];

/**
 * カレンダーの色。
 * 1. アカウントの既定のカレンダーで、利用者が色を選んでいなければアカウントの色 (accountColor)
 * 2. カレンダーの色 (利用者が選んだ色か、同期先の色)
 * 3. 祝日は赤、ほかは並び順で PALETTE から
 */
export function calendarColor(
  calendar: Calendar | undefined,
  index = 0,
  accountColor?: (accountId: string) => string,
) {
  if (
    calendar?.accountDefault &&
    !calendar.colorCustom &&
    calendar.accountId &&
    accountColor
  ) {
    return accountColor(calendar.accountId);
  }
  if (calendar?.color) return calendar.color;
  if (calendar?.source === "holidays") return "#f43f5e";
  return PALETTE[index % PALETTE.length] as string;
}

/** 土日・祝日の文字色。 */
export function weekdayTone(weekday: number, holiday = false): string {
  if (weekday === 0 || holiday) return "text-rose-500";
  if (weekday === 6) return "text-sky-600 dark:text-sky-400";
  return "text-muted-foreground";
}

/** 色の相対輝度 (0〜1)。#rgb / #rrggbb 以外は null。 */
function luminance(color: string): number | null {
  const hex = color.trim().replace(/^#/, "");
  const full =
    hex.length === 3
      ? hex
          .split("")
          .map((digit) => digit + digit)
          .join("")
      : hex;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  const [r, g, b] = [0, 2, 4].map((start) => {
    const value = Number.parseInt(full.slice(start, start + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * 終日の予定 (カレンダーの色で塗る) の文字色。基本は白。黄色など、白では読めないほど明るい色
 * (白との明暗の比が 2 未満) のときだけ黒に近い色にする。
 */
export function allDayTextColor(color: string): string {
  const value = luminance(color);
  if (value === null) return "#ffffff";
  return 1.05 / (value + 0.05) < 2 ? "#1c1917" : "#ffffff";
}

/** 時刻付きの予定の地の色。カレンダーの色を、テーマの背景に合わせて薄くした色。 */
export function timedBackground(color: string): string {
  return `color-mix(in oklab, ${color} 16%, var(--background))`;
}
