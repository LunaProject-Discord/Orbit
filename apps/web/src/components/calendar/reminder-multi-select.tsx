"use client";

import { MAX_DEFAULT_NOTIFICATIONS } from "@orbit/core/calendar-notifications";
import {
  ALL_DAY_DEFAULT_CHOICES,
  TIMED_DEFAULT_CHOICES,
} from "@orbit/core/reminders";
import { ChevronDownIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  allDayReminderText,
  defaultMinutesText,
  reminderTimeText,
} from "@/lib/calendar/notification-settings";

/** 選択の見た目 (設定の SelectRow の SelectTrigger と同じ形)。 */
const TRIGGER =
  "flex h-8 w-fit max-w-full items-center justify-between gap-1.5 rounded-md border border-input bg-transparent py-2 pr-2 pl-2.5 text-sm pointer-coarse:min-h-11 whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30 dark:hover:bg-input/50";

/** 選んでいる分の表示 (「10 分前、1 時間前」「通知しない」「全体の設定に従う (…)」)。 */
export function reminderSelectionText(
  value: readonly number[] | null,
  allDay: boolean,
  inherit?: readonly number[],
): string {
  if (value === null) {
    return `全体の設定に従う (${defaultMinutesText(inherit ?? [], allDay)})`;
  }
  return defaultMinutesText(value, allDay);
}

/**
 * 既定の通知を複数選ぶメニュー (段取り 9)。選択肢 (終日は ALL_DAY_DEFAULT_CHOICES、時刻ありは
 * TIMED_DEFAULT_CHOICES) をチェックで選び、選んだものを「10 分前、1 時間前」のように並べて出す。
 * 何も選ばなければ「通知しない」。inherit を渡すと「全体の設定に従う」(値は null) も選べる。
 */
export function ReminderMultiSelect({
  id,
  label,
  allDay,
  value,
  inherit,
  disabled,
  onChange,
}: {
  id?: string;
  /** 読み上げの名前 (見出しと結び付けないとき)。 */
  label?: string;
  allDay: boolean;
  /** 選んでいる分。null は「全体の設定に従う」(inherit を渡したときだけ)。 */
  value: readonly number[] | null;
  /** 「全体の設定に従う」を出すときの、全体の設定の分。 */
  inherit?: readonly number[];
  disabled?: boolean;
  onChange: (next: number[] | null) => void;
}) {
  const presets: readonly number[] = allDay
    ? ALL_DAY_DEFAULT_CHOICES
    : TIMED_DEFAULT_CHOICES;
  const selected = value ?? [];
  // 選択肢に無い値 (ほかの端末や同期先で選んだ値) も、いまの値として出す。
  const choices = [...new Set([...presets, ...selected])].sort((a, b) => a - b);
  const full = selected.length >= MAX_DEFAULT_NOTIFICATIONS;
  const text = (minutes: number) =>
    allDay ? allDayReminderText(minutes) : reminderTimeText(minutes);
  const toggle = (minutes: number, on: boolean) => {
    const next = on
      ? [...selected.filter((item) => item !== minutes), minutes]
      : selected.filter((item) => item !== minutes);
    onChange(next.sort((a, b) => a - b));
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        id={id}
        aria-label={label}
        disabled={disabled}
        className={TRIGGER}
      >
        <span className="truncate">
          {reminderSelectionText(value, allDay, inherit)}
        </span>
        <ChevronDownIcon
          aria-hidden="true"
          className="pointer-events-none size-4 shrink-0 text-muted-foreground"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto">
        {inherit && (
          <>
            <DropdownMenuGroup>
              <DropdownMenuCheckboxItem
                checked={value === null}
                onCheckedChange={(checked) =>
                  // 外したら、全体の設定の値から選び始める。
                  onChange(checked ? null : [...inherit])
                }
              >
                <span className="flex flex-col">
                  全体の設定に従う
                  <span className="text-muted-foreground text-xs">
                    {defaultMinutesText(inherit, allDay)}
                  </span>
                </span>
              </DropdownMenuCheckboxItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuGroup>
          <DropdownMenuCheckboxItem
            checked={value !== null && selected.length === 0}
            onCheckedChange={(checked) => {
              if (checked) onChange([]);
            }}
          >
            通知しない
          </DropdownMenuCheckboxItem>
          {choices.map((minutes) => {
            const checked = value !== null && selected.includes(minutes);
            return (
              <DropdownMenuCheckboxItem
                key={minutes}
                checked={checked}
                disabled={!checked && full}
                onCheckedChange={(on) => toggle(minutes, on)}
              >
                {text(minutes)}
              </DropdownMenuCheckboxItem>
            );
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
