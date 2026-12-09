"use client";

import { cn } from "cn";
import { CalendarDaysIcon, CalendarIcon, RssIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AccountMark } from "@/lib/account-icons";
import type { Account } from "@/lib/api";
import type { Calendar } from "@/lib/calendar/api";
import { type CalendarGroup, groupCalendars } from "@/lib/calendar/groups";
import { listAccounts } from "@/lib/offline";
import { useSidebarOrder } from "@/lib/sidebar-categories";

/** 渡されなければ、アカウントの一覧を読む (メールの招待の画面など)。 */
function usePickerAccounts(
  given: readonly Account[] | null | undefined,
): readonly Account[] {
  const [loaded, setLoaded] = useState<readonly Account[] | null>(null);
  const load = given === undefined && loaded === null;
  useEffect(() => {
    if (!load) return;
    const controller = new AbortController();
    listAccounts(controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) setLoaded(list);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [load]);
  return given ?? loaded ?? [];
}

/** まとまりの印。アカウントならメールと同じアカウントの印、それ以外は種類のアイコン (サイドバーと同じ)。 */
function GroupMark({ group }: { group: CalendarGroup }) {
  if (group.mark) {
    // 印が色の点だけのときも、ほかの印と同じ 20px の枠の中央に置く (下の色の四角とそろえる)。
    return (
      <span className="flex size-5 shrink-0 items-center justify-center">
        <AccountMark
          accounts={group.mark.accounts}
          account={group.mark.account}
          size="sm"
        />
      </span>
    );
  }
  const Icon =
    group.key === "local"
      ? CalendarIcon
      : group.key === "ics"
        ? RssIcon
        : CalendarDaysIcon;
  return (
    <span className="flex size-5 shrink-0 items-center justify-center">
      <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
    </span>
  );
}

/** カレンダーの色の四角 (サイドバーのチェックボックスと同じ形)。 */
function ColorSwatch({ color }: { color: string }) {
  return (
    <span
      aria-hidden="true"
      className="size-3 shrink-0 rounded-[3px]"
      style={{ background: color }}
    />
  );
}

/**
 * カレンダーを選ぶ欄。一覧はアカウントごとのまとまりに分け、見出しにアカウントの印と名前、
 * 各カレンダーにその色を出す (サイドバーと同じ並び)。欄には、選んだカレンダーの色と名前の
 * 右に、アカウントの印と名前を小さく出す。
 */
export function CalendarPicker({
  label,
  value,
  calendars,
  accounts: givenAccounts,
  colorOf,
  onChange,
  disabled = false,
  className,
}: {
  label: string;
  value: string;
  calendars: readonly Calendar[];
  /** アカウントの一覧。渡さなければ読む。 */
  accounts?: readonly Account[] | null;
  colorOf: (calendar: Calendar) => string;
  onChange: (calendarId: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const accounts = usePickerAccounts(givenAccounts);
  const order = useSidebarOrder();
  const groups = useMemo(
    () =>
      // 選べなくならないよう、アカウントの一覧に無いアカウントのカレンダーも出す。
      groupCalendars(calendars, accounts, {
        unknownAccounts: true,
        order,
      }).filter((group) => group.calendars.length > 0),
    [calendars, accounts, order],
  );
  const groupOf = (calendarId: string) =>
    groups.find((group) =>
      group.calendars.some((calendar) => calendar.id === calendarId),
    );
  const items = calendars.map((calendar) => ({
    value: calendar.id,
    label: calendar.name,
  }));

  return (
    <Select
      items={items}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (typeof next === "string") onChange(next);
      }}
    >
      <SelectTrigger
        aria-label={label}
        className={cn("*:data-[slot=select-value]:min-w-0", className)}
      >
        <SelectValue>
          {(selected: string | null) => {
            const calendar = calendars.find((entry) => entry.id === selected);
            if (!calendar) return null;
            const group = groupOf(calendar.id);
            return (
              <span className="flex min-w-0 items-center gap-3">
                <span className="flex min-w-0 shrink items-center gap-2">
                  <ColorSwatch color={colorOf(calendar)} />
                  <span className="min-w-0 truncate">{calendar.name}</span>
                </span>
                {group && (
                  <span className="flex min-w-0 shrink-[2] items-center gap-1.5 text-muted-foreground text-xs">
                    <GroupMark group={group} />
                    <span className="min-w-0 truncate">{group.name}</span>
                  </span>
                )}
              </span>
            );
          }}
        </SelectValue>
      </SelectTrigger>
      <SelectContent
        align="start"
        className="w-auto min-w-(--anchor-width) max-w-[calc(100vw-1rem)]"
      >
        {groups.map((group) => (
          <SelectGroup key={group.key}>
            <SelectLabel
              // スマホのシートでは、項目と同じ左右の余白にする (globals.css)。
              data-menu-sheet-label=""
              className="flex items-center gap-2 pt-2 font-medium text-foreground"
            >
              <GroupMark group={group} />
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{group.name}</span>
                {group.sub && (
                  <span className="truncate font-normal text-muted-foreground">
                    {group.sub}
                  </span>
                )}
              </span>
            </SelectLabel>
            {group.calendars.map((calendar) => (
              <SelectItem
                key={calendar.id}
                value={calendar.id}
                // 見出しの下に入れ子にする: 色の四角を見出しの名前の位置まで字下げする
                // (サイドバーのアカウントの中のカレンダーと同じ)。シートは余白が広い (globals.css)。
                className="pl-9 [[data-menu-sheet]_&]:pl-[2.625rem]!"
              >
                <span className="flex size-5 shrink-0 items-center justify-center">
                  <ColorSwatch color={colorOf(calendar)} />
                </span>
                {calendar.name}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}
