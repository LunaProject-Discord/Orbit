"use client";

import { useEffect, useId, useState } from "react";
import { ReminderMultiSelect } from "@/components/calendar/reminder-multi-select";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import type { Calendar, Reminder } from "@/lib/calendar/api";
import {
  refreshCalendarNotificationSettings,
  settingDefaultMinutes,
  useCalendarNotificationSettings,
} from "@/lib/calendar/notification-settings";

/** 既定の通知の変更 (変えた欄だけ)。null は全体の設定に従う。 */
export type DefaultRemindersChanges = {
  defaultReminders?: Reminder[] | null;
  defaultAllDayReminders?: Reminder[] | null;
};

/** 保存してある既定の通知を、選んでいる分にする (null は全体の設定に従う)。 */
function minutesOf(list: readonly Reminder[] | null | undefined) {
  if (!list) return null;
  return [...new Set(list.map((reminder) => reminder.minutes))].sort(
    (a, b) => a - b,
  );
}

/** 選んだ分を保存する形にする。もとの通知の方法 (メールなど) は残す。 */
function remindersOf(
  minutes: readonly number[] | null,
  saved: readonly Reminder[] | null | undefined,
): Reminder[] | null {
  if (minutes === null) return null;
  return minutes.map(
    (value) =>
      saved?.find((reminder) => reminder.minutes === value) ?? {
        method: "display",
        minutes: value,
      },
  );
}

const same = (a: readonly number[] | null, b: readonly number[] | null) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * カレンダーの「既定の通知」(段取り 9、設計 10 章)。終日の予定と時刻のある予定のそれぞれで、
 * 複数選べる。「全体の設定に従う」なら、設定の「予定の通知」の既定を使う。相手側に既定を
 * 持たないカレンダー (Orbit 内・購読) だけで開く。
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
  const [timed, setTimed] = useState<number[] | null>(null);
  const [allDay, setAllDay] = useState<number[] | null>(null);
  const calendarId = calendar?.id;
  const savedTimed = calendar?.defaultReminders;
  const savedAllDay = calendar?.defaultAllDayReminders;
  useEffect(() => {
    if (!calendarId) return;
    setTimed(minutesOf(savedTimed));
    setAllDay(minutesOf(savedAllDay));
    void refreshCalendarNotificationSettings();
  }, [calendarId, savedTimed, savedAllDay]);
  const save = () => {
    const changes: DefaultRemindersChanges = {};
    if (!same(timed, minutesOf(savedTimed))) {
      changes.defaultReminders = remindersOf(timed, savedTimed);
    }
    if (!same(allDay, minutesOf(savedAllDay))) {
      changes.defaultAllDayReminders = remindersOf(allDay, savedAllDay);
    }
    if (Object.keys(changes).length === 0) onClose();
    else onSave(changes);
  };
  const fields = [
    {
      key: "timed",
      label: "時刻のある予定",
      description: "「既定の通知を使う」にしている、時刻のある予定に使います。",
      allDay: false,
      value: timed,
      set: setTimed,
    },
    {
      key: "all-day",
      label: "終日の予定",
      description: "「既定の通知を使う」にしている、終日の予定に使います。",
      allDay: true,
      value: allDay,
      set: setAllDay,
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
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>既定の通知</DialogTitle>
          <DialogDescription>
            このカレンダーの予定のうち、「既定の通知を使う」にしている予定に使います。終日の予定と時刻のある予定で、それぞれ複数選べます。
          </DialogDescription>
        </DialogHeader>
        {calendar && (
          <form
            id="default-reminders-form"
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy) save();
            }}
          >
            <p className="truncate text-muted-foreground text-sm">
              {calendar.name}
            </p>
            <div className="flex flex-col divide-y rounded-lg border">
              {fields.map((field) => (
                <div
                  key={field.key}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2.5"
                  data-default-reminders={field.key}
                >
                  <div className="min-w-0 flex-1 basis-40">
                    <label
                      htmlFor={`${id}-${field.key}`}
                      className="font-medium text-sm"
                    >
                      {field.label}
                    </label>
                    <p className="text-muted-foreground text-xs leading-relaxed">
                      {field.description}
                    </p>
                  </div>
                  <ReminderMultiSelect
                    id={`${id}-${field.key}`}
                    allDay={field.allDay}
                    value={field.value}
                    inherit={settingDefaultMinutes(settings, field.allDay)}
                    disabled={busy}
                    onChange={field.set}
                  />
                </div>
              ))}
            </div>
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
