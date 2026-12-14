"use client";

import type { InviteRole } from "@orbit/core/event-invite";
import { clampReminderMinutes } from "@orbit/core/reminders";
import { cn } from "cn";
import {
  BellIcon,
  CalendarDaysIcon,
  ClockIcon,
  MapPinIcon,
  PlusIcon,
  RepeatIcon,
  TextIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useId, useState } from "react";
import { CalendarPicker } from "@/components/calendar/calendar-picker";
import { LocationInput } from "@/components/calendar/location-input";
import { LocationMap } from "@/components/calendar/location-map";
import {
  ReminderValueInput,
  useRowKeys,
} from "@/components/calendar/reminder-rows";
import { SimpleSelect } from "@/components/calendar/simple-select";
import { RecipientInput } from "@/components/mail/recipient-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/date-picker";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import type { Account } from "@/lib/api";
import {
  type Calendar,
  type CalendarEvent,
  calendarScheduling,
  type Reminder,
} from "@/lib/calendar/api";
import {
  type EventForm,
  formTime,
  inviteFormView,
} from "@/lib/calendar/event-form";
import { blockedSenderAddress, inviteSenderAddress } from "@/lib/calendar/imip";
import { rememberEventLocation } from "@/lib/calendar/locations";
import {
  ALL_DAY_REMINDER_NEW,
  calendarDefaultMinutes,
  defaultMinutesText,
  newEventDefaultMinutes,
  nextReminderMinutes,
  OUTLOOK_SNOOZE_NOTE,
  refreshCalendarNotificationSettings,
  useCalendarNotificationSettings,
} from "@/lib/calendar/notification-settings";
import { describeRule } from "@/lib/calendar/recurrence-label";

function timeZoneLabel(timeZone: string): string {
  const offset = new Intl.DateTimeFormat("ja-JP", {
    timeZone,
    timeZoneName: "shortOffset",
  })
    .formatToParts(new Date())
    .find((part) => part.type === "timeZoneName")?.value;
  return offset ? `${timeZone} (${offset})` : timeZone;
}

function Field({
  icon: Icon,
  children,
}: {
  icon: typeof ClockIcon;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <Icon className="mt-2.5 size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">{children}</div>
    </div>
  );
}

/** 参加者の欄を囲む枠 (Input と同じ見た目)。 */
const ATTENDEE_BOX =
  "flex min-h-9 pointer-coarse:min-h-11 w-full min-w-0 items-center rounded-md border border-input bg-transparent px-2.5 py-0.5 pointer-coarse:py-0 shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30";

/**
 * 終日 ⇄ 時刻ありを切り替えたときの、予定ごとの通知 (レビュー L10)。分の意味が変わる
 * (時刻ありは開始の何分前、終日は開始日の 0:00 の何分前) ので、値はそのまま使わず、
 * 終日なら allDayMinutes (終日の予定の既定)、時刻ありなら 10 分前に置き換える。同じ値は 1 つにまとめる。
 */
export function switchedReminders(
  reminders: readonly Reminder[],
  wasAllDay: boolean,
  allDay: boolean,
  allDayMinutes: number,
): Reminder[] {
  if (wasAllDay === allDay) return [...reminders];
  const minutes =
    clampReminderMinutes(allDay ? allDayMinutes : 10, allDay) ?? 0;
  const seen = new Set<string>();
  return reminders
    .map((reminder) => ({ ...reminder, minutes }))
    .filter((reminder) => {
      const key = `${reminder.method}:${reminder.minutes}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** 予定の作成・編集。 */
export function EventEditor({
  open,
  title,
  initial,
  existing = false,
  role = "organizer",
  online = true,
  organizer = null,
  accounts = null,
  calendars,
  colorOf,
  timeZone,
  busy,
  error,
  onSave,
  onChooseSender = null,
  originalCalendarId = null,
  repeating = false,
  onClose,
}: {
  open: boolean;
  title: string;
  initial: EventForm | null;
  /** 既にある予定の編集か (initial が開いたときの値になる)。 */
  existing?: boolean;
  /** 予定に対する自分の役割 (新しい予定は organizer)。 */
  role?: InviteRole;
  /** サーバーに届くか (注記の言い方を変える)。 */
  online?: boolean;
  /** 既にある予定の主催者 (招待メールの送信元のアドレスになる)。 */
  organizer?: CalendarEvent["organizer"];
  /** アカウントの一覧 (受信専用の送信元のアドレスを出すのに使う)。 */
  accounts?: readonly Account[] | null;
  /** 予定を入れられるカレンダー。 */
  calendars: Calendar[];
  colorOf: (calendar: Calendar) => string;
  timeZone: string;
  busy: boolean;
  error: string | null;
  onSave: (form: EventForm) => void;
  /** カレンダーの「招待メールの送信元」を開く (無ければ「送信元を選ぶ」を出さない)。 */
  onChooseSender?: ((calendar: Calendar) => void) | null;
  /** 既にある予定の、開いたときのカレンダー (別のカレンダーへ移すときの注記に使う)。 */
  originalCalendarId?: string | null;
  /** 繰り返しの予定か (移すとすべての回が移る)。 */
  repeating?: boolean;
  onClose: () => void;
}) {
  const id = useId();
  const [form, setForm] = useState<EventForm | null>(initial);
  useEffect(() => {
    setForm(initial);
  }, [initial]);
  const notificationSettings = useCalendarNotificationSettings();
  useEffect(() => {
    if (open) void refreshCalendarNotificationSettings();
  }, [open]);
  const reminderKeys = useRowKeys(form?.reminders.length ?? 0);
  if (!form) return null;
  const set = <K extends keyof EventForm>(key: K, value: EventForm[K]) =>
    setForm((current) => (current ? { ...current, [key]: value } : current));
  const valid = formTime(form, timeZone) !== null;
  const selectedCalendar = calendars.find(
    (calendar) => calendar.id === form.calendarId,
  );
  const invite = inviteFormView({
    form,
    before: existing ? initial : null,
    role,
    scheduling: calendarScheduling(selectedCalendar),
    timeZone,
    online,
    sender: inviteSenderAddress(selectedCalendar, existing ? organizer : null),
    schedulingBlocked: selectedCalendar?.schedulingBlocked ?? null,
    blockedAddress: selectedCalendar
      ? blockedSenderAddress(selectedCalendar, accounts)
      : null,
  });
  const locked = invite.locked;
  const canSave = valid && invite.blocked === null;

  // 開始を動かしたら、終わりも同じだけ動かす (長さを保つ)。
  const moveStart = (date: string, time: string) => {
    setForm((current) => {
      if (!current) return current;
      const before = formTime(current, timeZone);
      const next = { ...current, startDate: date, startTime: time };
      if (!before || before.allDay) {
        if (current.allDay && date > current.endDate) next.endDate = date;
        return next;
      }
      const length = Date.parse(before.endAt) - Date.parse(before.startAt);
      const start = formTime(
        { ...next, endDate: date, endTime: time },
        timeZone,
      );
      if (!start || start.allDay) return next;
      const end = new Date(Date.parse(start.startAt) + length);
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).formatToParts(end);
      const part = (type: string) =>
        parts.find((entry) => entry.type === type)?.value ?? "";
      next.endDate = `${part("year")}-${part("month")}-${part("day")}`;
      next.endTime = `${part("hour")}:${part("minute")}`;
      return next;
    });
  };

  const repeatOptions = [
    { value: "none", label: "繰り返さない" },
    { value: "daily", label: "毎日" },
    { value: "weekly", label: "毎週" },
    { value: "monthly", label: "毎月" },
    { value: "yearly", label: "毎年" },
    ...(form.customRule
      ? [
          {
            value: "custom",
            label: describeRule(form.customRule) ?? "カスタム",
          },
        ]
      : []),
  ];
  // 予定の通知に対応したサーバーだけが、終日の予定の「当日 ○時」(負の分) を受け付ける。
  const notificationsReady = notificationSettings.status === "ready";
  // 既定の通知: カレンダーの既定 (終日・時刻ありそれぞれ) か、無ければ利用者ごとの既定。
  // 新しい予定で、Google・Outlook の時刻のある予定と CalDAV (iCloud など) の予定なら、既定を予定に書き込む。
  const writtenDefault = existing
    ? null
    : newEventDefaultMinutes(
        selectedCalendar,
        form.allDay,
        notificationSettings,
      );
  const defaultMinutes = notificationsReady
    ? (writtenDefault ??
      calendarDefaultMinutes(
        selectedCalendar,
        form.allDay,
        notificationSettings,
      ))
    : null;
  // 保存する値。設定の既定を書き込むときは、予定ごとの通知にする。
  const saved = (): EventForm =>
    form.useDefaultReminders && writtenDefault
      ? {
          ...form,
          useDefaultReminders: false,
          reminders: writtenDefault.map((minutes) => ({
            method: "display",
            minutes,
          })),
        }
      : form;
  // 終日に切り替えたときの通知の値: 終日の既定のうち当日にいちばん近いもの (無ければ当日 9:00)。
  // 古いサーバーは前日 9:00。
  const switchedAllDayMinutes = notificationsReady
    ? (calendarDefaultMinutes(
        selectedCalendar,
        true,
        notificationSettings,
      )[0] ?? ALL_DAY_REMINDER_NEW)
    : 900;
  // Google・Microsoft には当日の時刻 (負の分) を書けないので、Orbit の中だけで鳴らす (A2)。
  const providerName =
    selectedCalendar?.source === "google"
      ? "Google カレンダー"
      : selectedCalendar?.source === "microsoft"
        ? "Outlook"
        : null;
  const orbitOnlyNote =
    form.allDay &&
    providerName &&
    form.reminders.some((reminder) => reminder.minutes < 0)
      ? `当日の時刻の通知は ${providerName} には登録されず、Orbit だけで通知します。`
      : null;
  const updateReminder = (index: number, reminder: Reminder | null) => {
    const list = [...form.reminders];
    if (reminder) list[index] = reminder;
    else {
      reminderKeys.remove(index);
      list.splice(index, 1);
    }
    set("reminders", list);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      {/* 広い画面は中央のダイアログ。狭い画面は Mail の作成画面と同じ全画面にし、
          上の帯に「閉じる」・題・「保存」を並べる (compose-window.tsx と同じ作り)。
          中身 (フォーム) だけをスクロールさせ、見出しと「保存」はいつも見える位置に置く。 */}
      <DialogContent
        showCloseButton={false}
        className={cn(
          "flex flex-col gap-4 [--dialog-edge:0px] [--dialog-pad:0px] sm:max-w-[560px]",
          "max-sm:inset-0 max-sm:top-(--titlebar-height) max-sm:max-h-none max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:gap-0 max-sm:rounded-none max-sm:p-0 max-sm:ring-0 max-sm:data-closed:animate-none max-sm:data-open:animate-none",
        )}
      >
        <div
          // 狭い画面の全画面の帯は、デスクトップ版ではタイトルバーを兼ねる。
          data-titlebar=""
          className="flex shrink-0 items-center gap-1 max-sm:h-14 max-sm:border-b max-sm:px-2 sm:pr-8"
        >
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="閉じる"
            disabled={busy}
            onClick={onClose}
            className="sm:hidden"
          >
            <XIcon />
          </Button>
          <DialogTitle className="min-w-0 flex-1 truncate max-sm:font-semibold max-sm:text-base max-sm:leading-normal">
            {title}
          </DialogTitle>
          <Button
            type="submit"
            form={`${id}-form`}
            disabled={!canSave || busy}
            className="shrink-0 sm:hidden"
          >
            {busy && <Spinner />}
            {invite.saveLabel}
          </Button>
        </div>
        <form
          id={`${id}-form`}
          // 入力欄のフォーカスの枠 (ring-3) がスクロールの枠で切れないよう、広い画面では四方に 4px の
          // 余白を取り、同じだけ外へ広げて位置は変えない。
          className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto max-sm:px-4 max-sm:pt-4 max-sm:pb-[max(1rem,env(safe-area-inset-bottom))] sm:-m-1 sm:max-h-[min(70dvh_+_0.5rem,648px)] sm:p-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSave && !busy) {
              rememberEventLocation(form.location);
              onSave(saved());
            }
          }}
        >
          <Input
            autoFocus
            aria-label="タイトル"
            placeholder="タイトル"
            disabled={locked}
            value={form.summary}
            onChange={(event) => set("summary", event.target.value)}
            // フォームがスクロールするほど長いときに、縦に縮まないようにする。
            className="shrink-0"
          />
          <Field icon={ClockIcon}>
            <div className="flex flex-wrap items-center gap-2">
              {/* 開始・終了をそれぞれ「日付 時刻」でまとめ、狭い画面では行ごとに折り返す */}
              <div className="flex items-center gap-2">
                <DatePicker
                  aria-label="開始日"
                  disabled={locked}
                  value={form.startDate}
                  onChange={(value) => {
                    // 開始日は空にできない (「クリア」は無視する)。
                    if (value) moveStart(value, form.startTime);
                  }}
                />
                {!form.allDay && (
                  <Input
                    type="time"
                    aria-label="開始時刻"
                    disabled={locked}
                    step={300}
                    value={form.startTime}
                    onChange={(event) =>
                      moveStart(form.startDate, event.target.value)
                    }
                    className="w-auto tabular-nums"
                  />
                )}
                <span className="text-muted-foreground">〜</span>
              </div>
              <div className="flex items-center gap-2">
                <DatePicker
                  aria-label="終了日"
                  disabled={locked}
                  value={form.endDate}
                  onChange={(value) => {
                    if (value) set("endDate", value);
                  }}
                />
                {!form.allDay && (
                  <Input
                    type="time"
                    aria-label="終了時刻"
                    disabled={locked}
                    step={300}
                    value={form.endTime}
                    onChange={(event) => set("endTime", event.target.value)}
                    className="w-auto tabular-nums"
                  />
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              {/* biome-ignore lint/a11y/noLabelWithoutControl: Checkbox が中の入力になる */}
              <label className="flex items-center gap-2">
                <Checkbox
                  disabled={locked}
                  checked={form.allDay}
                  onCheckedChange={(checked) =>
                    setForm((current) =>
                      current
                        ? {
                            ...current,
                            allDay: checked === true,
                            reminders: switchedReminders(
                              current.reminders,
                              current.allDay,
                              checked === true,
                              switchedAllDayMinutes,
                            ),
                          }
                        : current,
                    )
                  }
                />
                終日
              </label>
              {!form.allDay && (
                <span className="text-muted-foreground">
                  タイムゾーン: {timeZoneLabel(timeZone)}
                </span>
              )}
            </div>
            {!valid && (
              <p className="text-destructive text-sm">
                終わりが始まりより前になっています。
              </p>
            )}
          </Field>
          <Field icon={RepeatIcon}>
            <div className="flex flex-wrap items-center gap-2">
              <SimpleSelect
                label="繰り返し"
                disabled={locked}
                value={form.preset}
                options={repeatOptions}
                onChange={(value) =>
                  set("preset", value as EventForm["preset"])
                }
              />
              {form.preset !== "none" && form.preset !== "custom" && (
                // biome-ignore lint/a11y/noLabelWithoutControl: Input が中の入力になる
                <label className="flex items-center gap-2 text-sm">
                  <span className="text-muted-foreground">終わり</span>
                  <DatePicker
                    aria-label="繰り返しの最後の日"
                    disabled={locked}
                    value={form.until}
                    min={form.startDate}
                    onChange={(value) => set("until", value)}
                  />
                </label>
              )}
            </div>
          </Field>
          <Field icon={UsersIcon}>
            {invite.attendees === "edit" ? (
              <div className={ATTENDEE_BOX}>
                <RecipientInput
                  id={`${id}-attendees`}
                  value={form.attendees}
                  onChange={(value) => set("attendees", value)}
                  placeholder="参加者を追加"
                />
              </div>
            ) : (
              <div
                className={cn(
                  ATTENDEE_BOX,
                  "flex-wrap gap-1.5",
                  invite.attendees === "disabled" &&
                    "cursor-not-allowed opacity-60",
                )}
              >
                {form.attendees.list.length === 0 && (
                  <span className="text-muted-foreground text-sm">
                    参加者を追加
                  </span>
                )}
                {form.attendees.list.map((entry) => {
                  const name = entry.name?.trim() || entry.address;
                  return (
                    <span
                      key={entry.address}
                      title={entry.address}
                      className={cn(
                        "inline-flex h-7 max-w-full pointer-coarse:h-9 items-center gap-1 rounded-full border bg-muted/60 pl-2.5 text-sm",
                        invite.attendees === "remove_only" ? "pr-1" : "pr-2.5",
                      )}
                    >
                      <span className="truncate">{name}</span>
                      {invite.attendees === "remove_only" && (
                        <button
                          type="button"
                          aria-label={`${name} を参加者から外す`}
                          onClick={() =>
                            set("attendees", {
                              list: form.attendees.list.filter(
                                (other) => other !== entry,
                              ),
                              text: "",
                            })
                          }
                          className="relative flex size-5 shrink-0 items-center justify-center rounded-full pointer-coarse:size-7 text-muted-foreground outline-none hover:bg-foreground/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                        >
                          <XIcon className="size-3.5" />
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>
            )}
            {invite.note && (
              <p
                className={cn(
                  "text-xs",
                  invite.warning ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {invite.note}
                {invite.chooseSender && onChooseSender && selectedCalendar && (
                  <>
                    {" "}
                    <button
                      type="button"
                      onClick={() => onChooseSender(selectedCalendar)}
                      className="whitespace-nowrap text-primary underline-offset-4 outline-none hover:underline focus-visible:underline"
                    >
                      送信元を選ぶ
                    </button>
                  </>
                )}
              </p>
            )}
          </Field>
          <Field icon={MapPinIcon}>
            <LocationInput
              aria-label="場所"
              disabled={locked}
              placeholder="場所またはオンライン会議"
              value={form.location}
              onValueChange={(value) => set("location", value)}
            />
            <LocationMap location={form.location} delay={800} />
          </Field>
          <Field icon={BellIcon}>
            {/* biome-ignore lint/a11y/noLabelWithoutControl: Checkbox が中の入力になる */}
            <label className="flex min-h-9 items-center gap-2 text-sm">
              <Checkbox
                checked={form.useDefaultReminders}
                onCheckedChange={(checked) =>
                  set("useDefaultReminders", checked === true)
                }
              />
              {defaultMinutes
                ? "既定の通知を使う"
                : "カレンダーの既定の通知を使う"}
              {defaultMinutes && (
                <span className="text-muted-foreground">
                  ({defaultMinutesText(defaultMinutes, form.allDay)})
                </span>
              )}
            </label>
            {!form.useDefaultReminders && (
              <div className="flex flex-col gap-2">
                {form.reminders.length > 0 && (
                  <ul
                    className="flex flex-col divide-y rounded-lg border"
                    aria-label="通知"
                  >
                    {form.reminders.map((reminder, index) => (
                      <li
                        key={reminderKeys.keys[index]}
                        className="flex items-center gap-2 py-1.5 pr-1.5 pl-2.5"
                        data-reminder-row
                      >
                        <div className="min-w-0 flex-1">
                          <ReminderValueInput
                            allDay={form.allDay}
                            minutes={reminder.minutes}
                            allowSameDay={notificationsReady}
                            onChange={(minutes) =>
                              updateReminder(index, {
                                method: reminder.method,
                                minutes,
                              })
                            }
                          />
                        </div>
                        {reminder.method === "email" && (
                          <span className="shrink-0 text-muted-foreground text-xs">
                            メール
                          </span>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label="通知を削除"
                          onClick={() => updateReminder(index, null)}
                        >
                          <XIcon />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                {form.reminders.length < 5 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="self-start text-muted-foreground"
                    onClick={() =>
                      set("reminders", [
                        ...form.reminders,
                        {
                          method: "display",
                          minutes: form.allDay
                            ? notificationsReady
                              ? nextReminderMinutes(
                                  form.reminders.map((item) => item.minutes),
                                  true,
                                )
                              : 900
                            : nextReminderMinutes(
                                form.reminders.map((item) => item.minutes),
                                false,
                              ),
                        },
                      ])
                    }
                  >
                    <PlusIcon />
                    通知を追加
                  </Button>
                )}
                {selectedCalendar?.source === "microsoft" &&
                  form.reminders.length > 1 && (
                    <p
                      className="text-muted-foreground text-xs"
                      data-outlook-snooze
                    >
                      {OUTLOOK_SNOOZE_NOTE}
                    </p>
                  )}
                {orbitOnlyNote && (
                  <p
                    className="text-muted-foreground text-xs"
                    data-orbit-only-reminder
                  >
                    {orbitOnlyNote}
                  </p>
                )}
              </div>
            )}
          </Field>
          <Field icon={CalendarDaysIcon}>
            <div className="flex min-w-0 items-center gap-2">
              <CalendarPicker
                label="カレンダー"
                value={form.calendarId}
                disabled={locked}
                calendars={calendars}
                accounts={accounts}
                colorOf={colorOf}
                onChange={(value) => set("calendarId", value)}
                className="min-w-0 flex-1 justify-between"
              />
              <SimpleSelect
                label="予定あり / 空き"
                value={form.busy ? "busy" : "free"}
                options={[
                  { value: "busy", label: "予定あり" },
                  { value: "free", label: "空き" },
                ]}
                onChange={(value) => set("busy", value === "busy")}
                className="shrink-0"
              />
            </div>
            {existing && role !== "organizer" ? (
              <p
                className="text-muted-foreground text-xs"
                data-calendar-move-note
              >
                招待された予定は、別のカレンダーへ移せません。
              </p>
            ) : existing &&
              repeating &&
              originalCalendarId !== null &&
              form.calendarId !== originalCalendarId ? (
              <p
                className="text-muted-foreground text-xs"
                data-calendar-move-note
              >
                繰り返しの予定は、すべての回が移ります。
              </p>
            ) : null}
          </Field>
          <Field icon={TextIcon}>
            <Textarea
              aria-label="メモ"
              placeholder="メモ"
              disabled={locked}
              value={form.description}
              onChange={(event) => set("description", event.target.value)}
              className="min-h-20"
            />
            {invite.descriptionNote && (
              <p className="text-muted-foreground text-xs">
                {invite.descriptionNote}
              </p>
            )}
          </Field>
          {error && <p className="text-destructive text-sm">{error}</p>}
        </form>
        {/* 狭い画面では「保存」を上の帯に置くので、下のボタンは出さない (Mail の作成画面と同じ)。 */}
        <DialogFooter className="shrink-0 max-sm:hidden">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            キャンセル
          </Button>
          <Button type="submit" form={`${id}-form`} disabled={!canSave || busy}>
            {busy && <Spinner />}
            {invite.saveLabel}
          </Button>
        </DialogFooter>
        {/* 広い画面の「閉じる」(共通の部品と同じ位置)。狭い画面では上の帯の × を使う。 */}
        <DialogClose
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              className="absolute top-4 right-4 max-sm:hidden"
            />
          }
        >
          <XIcon />
          <span className="sr-only">閉じる</span>
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}
