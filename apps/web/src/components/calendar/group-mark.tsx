"use client";

import { CalendarDaysIcon, CalendarIcon, RssIcon } from "lucide-react";
import { AccountMark } from "@/lib/account-icons";
import type { CalendarGroup } from "@/lib/calendar/groups";

/**
 * カレンダーのまとまり (groupCalendars) の印。アカウントならメールと同じアカウントの印、
 * それ以外は種類のアイコン (Orbit 内、購読、その他)。サイドバーの見出しと同じ見た目。
 */
export function CalendarGroupMark({ group }: { group: CalendarGroup }) {
  if (group.mark) {
    return (
      <AccountMark
        accounts={group.mark.accounts}
        account={group.mark.account}
      />
    );
  }
  const Icon =
    group.key === "local"
      ? CalendarIcon
      : group.key === "ics"
        ? RssIcon
        : CalendarDaysIcon;
  return <Icon className="size-4 text-muted-foreground" aria-hidden="true" />;
}
