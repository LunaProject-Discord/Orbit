"use client";

import { cn } from "cn";
import {
  BellIcon,
  CalendarDaysIcon,
  ClockIcon,
  MapPinIcon,
  PencilIcon,
  RepeatIcon,
  Trash2Icon,
  UserRoundIcon,
  UsersIcon,
  VideoIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useMemo } from "react";
import { LocationMap } from "@/components/calendar/location-map";
import { PendingBadge } from "@/components/calendar/pending-badge";
import {
  RsvpButtons,
  type RsvpChoice,
} from "@/components/calendar/rsvp-buttons";
import { type DisplayItem, itemTitle } from "@/components/calendar/types";
import { Hint } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent } from "@/components/ui/popover";
import type {
  Attendee,
  Calendar,
  CalendarEvent,
  Reminder,
} from "@/lib/calendar/api";
import type { PendingState } from "@/lib/calendar/conflict-labels";
import {
  formatOccurrenceExact,
  formatOccurrenceWhen,
} from "@/lib/calendar/dates";
import type { ImipAccount } from "@/lib/calendar/imip";
import {
  allDayReminderLabel,
  type CalendarNotificationSettingsState,
  calendarDefaultMinutes,
  refreshCalendarNotificationSettings,
  reminderTimeText,
  useCalendarNotificationSettings,
} from "@/lib/calendar/notification-settings";
import type { RespondOptions } from "@/lib/calendar/offline/types";
import { describeRule } from "@/lib/calendar/recurrence-label";
import {
  canRespondTo,
  type RsvpAccount,
  rsvpDelivery,
  rsvpExtras,
} from "@/lib/calendar/rsvp";
import { useDateStyle } from "@/lib/date-format-settings";

const STATUS: Record<Attendee["status"], { label: string; tone: string }> = {
  accepted: { label: "参加", tone: "text-emerald-600 dark:text-emerald-500" },
  declined: { label: "不参加", tone: "text-rose-500 dark:text-rose-400" },
  tentative: { label: "未定", tone: "text-amber-600 dark:text-amber-500" },
  needs_action: { label: "未返信", tone: "text-muted-foreground" },
  delegated: { label: "代理", tone: "text-muted-foreground" },
};

export function reminderLabel(reminder: Reminder): string {
  const unit = reminderTimeText(reminder.minutes);
  return reminder.method === "email" ? `${unit}にメール` : `${unit}に通知`;
}

/**
 * 予定の通知の表示。終日の予定は「当日 9:00 に通知」の形で出す。既定の通知は、カレンダーの
 * 既定 (終日・時刻ありそれぞれ) があればそれ、無ければ利用者ごとの既定 (段取り 9、設計 2.1)。
 * サーバーが予定の通知に対応していない (古いサーバー) ときは、今までどおりカレンダーの既定。
 */
export function eventReminderLabels(
  event: Pick<CalendarEvent, "useDefaultReminders" | "reminders">,
  allDay: boolean,
  calendar:
    | Pick<Calendar, "defaultReminders" | "defaultAllDayReminders">
    | undefined,
  settings: CalendarNotificationSettingsState,
): string[] {
  const label = allDay ? allDayReminderLabel : reminderLabel;
  if (!event.useDefaultReminders) return event.reminders.map(label);
  if (settings.status === "unsupported") {
    return (calendar?.defaultReminders ?? [])
      .filter((reminder) => reminder.enabled !== false)
      .map(label);
  }
  return calendarDefaultMinutes(calendar, allDay, settings).map((minutes) =>
    label({ method: "display", minutes }),
  );
}

/**
 * 出欠のボタンの下の注記。繰り返しでは返事が届く範囲を、Orbit が返事のメールを送る
 * カレンダーでは送信元のアドレスを、主催者に届かないカレンダーではそのことを添える
 * (10 章の 4: 推奨 A、imip-design 12.3)。
 */
export function rsvpNote(
  item: Pick<DisplayItem, "repeating"> & {
    event: Pick<CalendarEvent, "parentId"> &
      Partial<Pick<CalendarEvent, "attendees">>;
  },
  calendar: Calendar | undefined,
  accounts: readonly ImipAccount[] | null = null,
  /** 「主催者に返事を送る」の状態。false なら、届け方の代わりに知らせないことを添える。 */
  notify = true,
): string | null {
  const notes: string[] = [];
  if (item.event.parentId) notes.push("この回だけに返事します");
  else if (item.repeating) notes.push("すべての回に返事します");
  if (!notify) {
    notes.push("主催者には知らせず、出欠だけを変えます");
  } else if (calendar?.source === "caldav" || calendar?.source === "local") {
    const delivery = rsvpDelivery(
      { attendees: item.event.attendees ?? [] },
      calendar,
      accounts,
    );
    if (delivery.via === "mail") {
      notes.push(`返事は ${delivery.from} から主催者にメールで送ります`);
    } else if (delivery.via === "none") {
      notes.push(
        delivery.reason === "no_sender"
          ? "主催者には通知されません (返事を送れるメールアカウントがありません)"
          : "主催者には通知されません (このカレンダーにだけ記録します)",
      );
    }
  }
  return notes.length > 0 ? notes.join("\n") : null;
}

/** 招待メールの送信の状態の文言 (imip-design 6.5、12.3)。送り終えていれば null。 */
export function inviteDeliveryLabel(
  event: Pick<CalendarEvent, "inviteDelivery">,
): string | null {
  switch (event.inviteDelivery) {
    case "pending":
      return "招待メールを送信中";
    case "failed":
      return "招待メールを送れませんでした";
    default:
      return null;
  }
}

/** 自分の出欠 (未返信と代理は null)。 */
function myStatus(event: CalendarEvent): Attendee["status"] | null {
  const status = event.attendees.find((attendee) => attendee.self)?.status;
  return status === "accepted" ||
    status === "tentative" ||
    status === "declined"
    ? status
    : null;
}

/** HTML のメモ (Graph などから届く) を、そのまま文字として見せられる形にする。 */
function plainText(value: string): string {
  if (!/<[a-z][\s\S]*>/i.test(value)) return value;
  const doc = new DOMParser().parseFromString(value, "text/html");
  return doc.body.textContent ?? "";
}

type DetailProps = {
  calendar: Calendar | undefined;
  calendarLabel: string;
  /** 送信待ちの状態 (無ければ null)。 */
  pending?: PendingState | null;
  /** サーバーに届かない状態か。 */
  offline?: boolean;
  /** 送信できなかった操作の「確認する」(反映されなかった変更の一覧を開く)。 */
  onShowConflicts?: (() => void) | null;
  onEdit: (() => void) | null;
  onDelete: (() => void) | null;
  /** 出欠を返す (返せない予定・画面では null)。 */
  onRespond?: ((status: RsvpChoice, options: RespondOptions) => void) | null;
  /**
   * アカウントの一覧 (self の参加者がアカウントの持ち主かの判定と、返事のメールの
   * 送信元に使う)。
   */
  accounts?: readonly (RsvpAccount & ImipAccount)[] | null;
  onClose: () => void;
};

function DetailBody({
  item,
  calendar,
  calendarLabel,
  pending = null,
  offline = false,
  onShowConflicts = null,
  onEdit,
  onDelete,
  onRespond = null,
  accounts = null,
  onClose,
}: DetailProps & { item: DisplayItem }) {
  const { event, local } = item;
  // 出欠のボタン: 招待された予定で、取り消されておらず、カレンダーに書き込めるとき (7.1)。
  // 出欠に対応していない古いサーバーと、self がアカウントの持ち主でない共有カレンダーでは出さない。
  const canRespond =
    onRespond !== null &&
    !item.readOnly &&
    event.status !== "cancelled" &&
    canRespondTo(event, calendar, accounts);
  const extras = rsvpExtras(event, calendar, accounts);
  const notificationSettings = useCalendarNotificationSettings();
  // 既定の通知を使う予定は、利用者ごとの既定 (設定) を出すことがある。
  useEffect(() => {
    void refreshCalendarNotificationSettings();
  }, []);
  const reminders = eventReminderLabels(
    event,
    local.allDay,
    calendar,
    notificationSettings,
  );
  // カレンダーの通知がオフなら、通知の時刻に添えて知らせる (段取り 9、設計 2.5)。
  const muted = calendar?.notify === false;
  const counts = event.attendees.reduce(
    (acc, attendee) => {
      acc[attendee.status] = (acc[attendee.status] ?? 0) + 1;
      return acc;
    },
    {} as Partial<Record<Attendee["status"], number>>,
  );
  const delivery = inviteDeliveryLabel(event);
  const dateStyle = useDateStyle();
  const when = formatOccurrenceWhen(local, undefined, dateStyle);
  return (
    <div
      // 高さが足りないとき (スマホのシートは画面の 80% まで) は、見出しと出欠のボタンを残して
      // 間の詳細だけをスクロールする。シートの外へはみ出すと出欠のボタンが画面の下に隠れて押せない。
      className="flex min-h-0 flex-col gap-3"
      // 会議の URL などのリンクを、このアカウントに選んだブラウザーのプロファイルで開く (デスクトップ版)。
      data-link-account={calendar?.accountId ?? undefined}
    >
      <div className="flex shrink-0 items-start gap-3">
        <span
          className="mt-1.5 size-3 shrink-0 rounded-sm"
          style={{ background: item.color }}
        />
        <div className="min-w-0 flex-1">
          {/* デスクトップ版で文字を選べる範囲 (それ以外の画面の文字は選べない。globals.css)。 */}
          <p
            className="break-words font-display font-semibold text-lg leading-snug"
            data-selectable
          >
            {itemTitle(item)}
          </p>
          <p className="text-muted-foreground text-sm">
            <Hint label={formatOccurrenceExact(local, dateStyle)}>
              <span className="cursor-default">{when}</span>
            </Hint>
          </p>
        </div>
        <div className="-mt-1 -mr-1 flex shrink-0">
          {onEdit && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="編集"
              onClick={onEdit}
            >
              <PencilIcon />
            </Button>
          )}
          {onDelete && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="削除"
              onClick={() => {
                // 確認のダイアログ (AlertDialog、z-50) より吹き出し (Popover、z-[70]) が手前に
                // 重なって押せなくならないよう、先に詳細を閉じてから削除に進む
                // (Mail の人物カードが、操作の前にカードを閉じるのと同じ)。
                onClose();
                onDelete();
              }}
            >
              <Trash2Icon />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="閉じる"
            onClick={onClose}
            className="max-sm:hidden"
          >
            <XIcon />
          </Button>
        </div>
      </div>
      <div className="-mx-4 flex min-h-0 flex-col gap-3 overflow-y-auto overscroll-contain px-4">
        <PendingBadge
          state={pending}
          offline={offline}
          onShowDetails={onShowConflicts}
          className="ml-6"
        />
        <div className="flex flex-col gap-2 text-sm">
          {item.repeating && (
            <p className="flex items-center gap-3">
              <RepeatIcon className="size-4 shrink-0 text-muted-foreground" />
              {describeRule(item.event.rrule) ?? "繰り返し"}
            </p>
          )}
          {event.conferenceUrl && (
            <p className="flex min-w-0 items-center gap-3">
              <VideoIcon className="size-4 shrink-0 text-muted-foreground" />
              <a
                href={event.conferenceUrl}
                target="_blank"
                rel="noreferrer"
                className="truncate text-primary underline-offset-4 hover:underline"
              >
                オンライン会議に参加
              </a>
            </p>
          )}
          {event.location && (
            <div className="flex items-start gap-3">
              <MapPinIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <span className="break-words" data-selectable>
                  {event.location}
                </span>
                <LocationMap location={event.location} />
              </div>
            </div>
          )}
          {reminders.length > 0 && (
            <p className="flex items-start gap-3">
              <BellIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span>
                <span className={cn(muted && "text-muted-foreground")}>
                  {reminders.join("、")}
                </span>
                {muted && (
                  <span className="block text-muted-foreground text-xs">
                    このカレンダーの通知はオフです
                  </span>
                )}
              </span>
            </p>
          )}
          <p className="flex items-center gap-3">
            <CalendarDaysIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate">{calendarLabel}</span>
          </p>
          {event.attendees.length > 0 && (
            <div className="flex items-start gap-3">
              <UsersIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p>
                  参加者 {event.attendees.length} 人{" "}
                  <span className="text-muted-foreground text-xs">
                    {(
                      [
                        "accepted",
                        "tentative",
                        "declined",
                        "needs_action",
                      ] as const
                    )
                      .filter((status) => counts[status])
                      .map(
                        (status) => `${STATUS[status].label} ${counts[status]}`,
                      )
                      .join(" · ")}
                  </span>
                </p>
                <ul className="mt-1.5 flex flex-col gap-1">
                  {event.attendees.map((attendee) => {
                    const name = attendee.name || attendee.email;
                    const organizer =
                      event.organizer?.email.toLowerCase() ===
                      attendee.email.toLowerCase();
                    const comment = attendee.comment?.trim();
                    return (
                      <li
                        key={attendee.email}
                        className="flex items-start gap-2 text-sm"
                      >
                        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[11px]">
                          <UserRoundIcon className="size-3.5 text-muted-foreground" />
                        </span>
                        <span className="flex min-h-6 min-w-0 flex-1 flex-col justify-center">
                          <span className="truncate">
                            {name}
                            {attendee.self && " (自分)"}{" "}
                            {organizer && (
                              <span className="text-muted-foreground text-xs">
                                主催者
                              </span>
                            )}
                          </span>
                          {comment && (
                            <span
                              className="line-clamp-3 whitespace-pre-wrap break-words text-muted-foreground text-xs"
                              data-selectable
                            >
                              {comment}
                            </span>
                          )}
                        </span>
                        <span
                          className={cn(
                            "shrink-0 text-xs leading-6",
                            STATUS[attendee.status].tone,
                          )}
                        >
                          {STATUS[attendee.status].label}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                {delivery && (
                  <p
                    className={cn(
                      "mt-1.5 flex flex-wrap items-center gap-x-2 text-xs",
                      event.inviteDelivery === "failed"
                        ? "text-destructive"
                        : "text-muted-foreground",
                    )}
                  >
                    {delivery}
                    {event.inviteDelivery === "failed" && onShowConflicts && (
                      <button
                        type="button"
                        onClick={onShowConflicts}
                        className="text-primary underline-offset-4 outline-none hover:underline focus-visible:underline"
                      >
                        確認する
                      </button>
                    )}
                  </p>
                )}
              </div>
            </div>
          )}
          {event.description && (
            <p className="flex items-start gap-3">
              <ClockIcon className="invisible size-4 shrink-0" />
              <span
                className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-muted-foreground"
                data-selectable
              >
                {plainText(event.description)}
              </span>
            </p>
          )}
        </div>
      </div>
      {canRespond && onRespond && (
        <div className="shrink-0 border-t pt-3">
          <RsvpButtons
            value={myStatus(event)}
            onChange={onRespond}
            note={(notify) => rsvpNote(item, calendar, accounts, notify)}
            allowComment={extras.comment}
            allowSilent={extras.silent}
          />
        </div>
      )}
    </div>
  );
}

/**
 * 予定の見えている部分を基準にする。期間の長い終日の帯や、前後の期間まで描いた表示 (横にずらす
 * ための帯) では、予定の要素が画面の外まで伸びているので、そのままだと詳細が画面の端に寄る。
 * はみ出しを隠している親 (overflow が visible 以外) の枠で切り取った範囲を返す。
 */
/** これより幅の広い予定は、詳細を横ではなく下に出す (px)。1 日の列 (週の表示) より十分に広い幅。 */
const WIDE_ANCHOR_PX = 320;

function clippedAnchor(element: HTMLElement) {
  return {
    contextElement: element,
    getBoundingClientRect: () => {
      const rect = element.getBoundingClientRect();
      let left = rect.left;
      let right = rect.right;
      let top = rect.top;
      let bottom = rect.bottom;
      for (
        let parent = element.parentElement;
        parent;
        parent = parent.parentElement
      ) {
        const style = getComputedStyle(parent);
        const clip = parent.getBoundingClientRect();
        if (style.overflowX !== "visible") {
          left = Math.max(left, clip.left);
          right = Math.min(right, clip.right);
        }
        if (style.overflowY !== "visible") {
          top = Math.max(top, clip.top);
          bottom = Math.min(bottom, clip.bottom);
        }
      }
      // まったく見えていなければ (切り取ると幅が無くなる)、元の位置のまま。
      if (right <= left || bottom <= top) return rect;
      return DOMRect.fromRect({
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
      });
    },
  };
}

/** 押した場所の予定 (data-calendar-item) の key。予定の外なら null。 */
function pressedItemKey(event: Event | undefined): string | null {
  const target = event?.target;
  if (!(target instanceof Element)) return null;
  return (
    target.closest<HTMLElement>("[data-calendar-item]")?.dataset.calendarItem ??
    null
  );
}

/**
 * 予定の詳細。広い画面では予定の横に出し、狭い画面では下から出るシートにする。
 */
export function EventDetail({
  item,
  anchor,
  onClose,
  ...rest
}: DetailProps & {
  item: DisplayItem | null;
  anchor: HTMLElement | null;
}) {
  const visibleAnchor = useMemo(
    () => (anchor ? clippedAnchor(anchor) : null),
    [anchor],
  );
  // 横に長い予定 (何日にもわたる終日の帯など) は、横に出す余地が無いので下に出す。
  const side =
    visibleAnchor &&
    visibleAnchor.getBoundingClientRect().width > WIDE_ANCHOR_PX
      ? "bottom"
      : "right";
  return (
    <Popover
      open={item !== null}
      onOpenChange={(open, details) => {
        if (open) return;
        // 開いている予定をもう一度押した (ダブルクリックの 2 回目など) ときは閉じない。
        // 閉じると、続くクリックですぐ開き直して吹き出しがちらつく。
        if (
          item &&
          details.reason === "outside-press" &&
          pressedItemKey(details.event) === item.key
        ) {
          details.cancel();
          return;
        }
        onClose();
      }}
    >
      {item && (
        <PopoverContent
          anchor={visibleAnchor}
          side={side}
          align="start"
          sideOffset={8}
          className="max-h-(--available-height) w-[380px] max-w-[calc(100vw-2rem)] p-4"
        >
          <DetailBody item={item} onClose={onClose} {...rest} />
        </PopoverContent>
      )}
    </Popover>
  );
}
