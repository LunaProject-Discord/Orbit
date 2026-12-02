"use client";

import type { DefaultReminder } from "@orbit/core/calendar-notifications";
import { useEffect, useId, useState } from "react";
import { DefaultReminderRows } from "@/components/calendar/reminder-rows";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import type { Calendar, DefaultCalendarReminder } from "@/lib/calendar/api";
import {
  defaultMinutesText,
  OUTLOOK_SINGLE_REMINDER,
  refreshCalendarNotificationSettings,
  settingDefaultReminders,
  useCalendarNotificationSettings,
} from "@/lib/calendar/notification-settings";

/** 既定の通知の変更 (変えた欄だけ)。null は全体の設定に従う。 */
export type DefaultRemindersChanges = {
  defaultReminders?: DefaultCalendarReminder[] | null;
  defaultAllDayReminders?: DefaultCalendarReminder[] | null;
};

/**
 * 保存してある既定の通知を、画面の行にする (null は全体の設定に従う)。通知の方法が
 * display 以外 (メール) の行も、分と有効・無効で出す。
 */
export function rowsOf(
  list: readonly DefaultCalendarReminder[] | null | undefined,
): DefaultReminder[] | null {
  if (!list) return null;
  return list.map((reminder) => ({
    minutes: reminder.minutes,
    enabled: reminder.enabled !== false,
  }));
}

/**
 * 画面の行を保存する形にする。同じ位置のもとの通知の方法 (メールなど) は、分が同じなら残す。
 * enabled は無効のときだけ持つ (有効な行は今までと同じ形)。
 */
export function remindersOf(
  rows: readonly DefaultReminder[] | null,
  saved: readonly DefaultCalendarReminder[] | null | undefined,
): DefaultCalendarReminder[] | null {
  if (rows === null) return null;
  return rows.map((row, index) => {
    const before = saved?.[index];
    const method =
      before && before.minutes === row.minutes ? before.method : "display";
    return row.enabled
      ? { method, minutes: row.minutes }
      : { method, minutes: row.minutes, enabled: false };
  });
}

const same = (
  a: readonly DefaultReminder[] | null,
  b: readonly DefaultReminder[] | null,
) => JSON.stringify(a) === JSON.stringify(b);

/**
 * カレンダーの「既定の通知」(段取り 9、設計 10 章)。終日の予定と時刻のある予定のそれぞれに
 * 行を並べる枠があり、「通知を追加」で行を足す。行ごとに有効・無効を切り替えられる。
 * 「全体の設定に従う」なら、設定の「予定の通知」の既定を使う。相手側に既定を持たない
 * カレンダー (Orbit 内・購読) だけで開く。
 */
export function DefaultRemindersDialog({
  calendar,
  busy,
  error,
  onSave,
  onClose,
}: {
  /** 設定するカレンダー。null なら閉じている。 */
  calendar: Calendar | null;
  busy: boolean;
  error: string | null;
  onSave: (changes: DefaultRemindersChanges) => void;
  onClose: () => void;
}) {
  const id = useId();
  const settings = useCalendarNotificationSettings();
  const [timed, setTimed] = useState<DefaultReminder[] | null>(null);
  const [allDay, setAllDay] = useState<DefaultReminder[] | null>(null);
  const calendarId = calendar?.id;
  const singleReminder = calendar?.source === "microsoft";
  const savedTimed = calendar?.defaultReminders;
  const savedAllDay = calendar?.defaultAllDayReminders;
  useEffect(() => {
    if (!calendarId) return;
    setTimed(rowsOf(savedTimed));
    setAllDay(rowsOf(savedAllDay));
    void refreshCalendarNotificationSettings();
  }, [calendarId, savedTimed, savedAllDay]);
  const save = () => {
    const changes: DefaultRemindersChanges = {};
    if (!same(timed, rowsOf(savedTimed))) {
      changes.defaultReminders = remindersOf(timed, savedTimed);
    }
    if (!same(allDay, rowsOf(savedAllDay))) {
      changes.defaultAllDayReminders = remindersOf(allDay, savedAllDay);
    }
    if (Object.keys(changes).length === 0) onClose();
    else onSave(changes);
  };
  const fields = [
    {
      key: "all-day",
      label: "終日の予定",
      description: "「既定の通知を使う」にしている、終日の予定に使います。",
      allDay: true,
      value: allDay,
      set: setAllDay,
    },
    {
      key: "timed",
      label: "時刻のある予定",
      description: "「既定の通知を使う」にしている、時刻のある予定に使います。",
      allDay: false,
      value: timed,
      set: setTimed,
    },
  ];
  return (
    <Dialog
      open={calendar !== null}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      {/* 入力するフォームなので、スマホ幅でも中央のダイアログにする (Mail のフォームと同じ)。 */}
      <DialogContent className="gap-4 sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>既定の通知</DialogTitle>
          <DialogDescription>
            このカレンダーの予定のうち、「既定の通知を使う」にしている予定に使います。終日の予定と時刻のある予定で、それぞれ「通知を追加」で足せます。
          </DialogDescription>
        </DialogHeader>
        {calendar && (
          <form
            id="default-reminders-form"
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy) save();
            }}
          >
            <p className="truncate text-muted-foreground text-sm">
              {calendar.name}
            </p>
            {fields.map((field) => {
              const inherit = settingDefaultReminders(settings, field.allDay);
              const inheritText = defaultMinutesText(
                inherit.filter((row) => row.enabled).map((row) => row.minutes),
                field.allDay,
              );
              return (
                <section
                  key={field.key}
                  className="flex flex-col gap-2"
                  data-default-reminders={field.key}
                  aria-labelledby={`${id}-${field.key}`}
                >
                  <div>
                    <h3
                      id={`${id}-${field.key}`}
                      className="font-medium text-sm"
                    >
                      {field.label}
                    </h3>
                    <p className="text-muted-foreground text-xs leading-relaxed">
                      {field.description}
                    </p>
                  </div>
                  {/* biome-ignore lint/a11y/noLabelWithoutControl: Checkbox が中の入力になる */}
                  <label className="flex items-start gap-2 text-sm">
                    <Checkbox
                      className="mt-0.5"
                      checked={field.value === null}
                      disabled={busy}
                      onCheckedChange={(checked) =>
                        // 外したら、全体の設定の行から始める。
                        field.set(
                          checked === true
                            ? null
                            : inherit.map((row) => ({ ...row })),
                        )
                      }
                    />
                    <span>
                      全体の設定に従う
                      <span className="text-muted-foreground">
                        {" "}
                        ({inheritText})
                      </span>
                    </span>
                  </label>
                  {field.value !== null && (
                    <DefaultReminderRows
                      allDay={field.allDay}
                      rows={field.value}
                      label={`${field.label}の既定の通知`}
                      disabled={busy}
                      {...(singleReminder
                        ? { max: 1, maxNote: OUTLOOK_SINGLE_REMINDER }
                        : {})}
                      onChange={field.set}
                    />
                  )}
                </section>
              );
            })}
            {error && <p className="text-destructive text-sm">{error}</p>}
          </form>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            キャンセル
          </Button>
          <Button type="submit" form="default-reminders-form" disabled={busy}>
            {busy && <Spinner />}
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
