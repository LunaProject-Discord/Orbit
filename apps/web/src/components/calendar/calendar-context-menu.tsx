"use client";

import {
  CalendarDaysIcon,
  CalendarPlusIcon,
  CheckIcon,
  CircleHelpIcon,
  PanelRightOpenIcon,
  PencilIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { Temporal } from "temporal-polyfill";
import type { RsvpChoice } from "@/components/calendar/rsvp-buttons";
import type { DisplayItem } from "@/components/calendar/types";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { formatMonthDayWeekday } from "@/lib/calendar/dates";

/** 右クリック (スマホは長押し) した場所。 */
export type CalendarMenuTarget =
  | { kind: "item"; item: DisplayItem; anchor: HTMLElement }
  | { kind: "day"; day: Temporal.PlainDate; minutes: number | null };

/** 1 日の分の上限 (23:30 の枠)。 */
const LAST_SLOT = 23 * 60 + 30;

/**
 * 押した要素から、メニューの対象を求める。予定 (data-calendar-item) が先、無ければ日
 * (data-calendar-day)。時間の格子の列 (data-calendar-hour に 1 時間の高さ) では、押した高さから
 * 30 分単位の時刻も求める。どちらでもなければ null (メニューを出さない)。
 */
export function resolveCalendarMenuTarget(
  target: EventTarget | null,
  clientY: number,
  findItem: (key: string) => DisplayItem | undefined,
): CalendarMenuTarget | null {
  if (!(target instanceof Element)) return null;
  const itemElement = target.closest<HTMLElement>("[data-calendar-item]");
  if (itemElement) {
    const item = findItem(itemElement.dataset.calendarItem ?? "");
    return item ? { kind: "item", item, anchor: itemElement } : null;
  }
  const dayElement = target.closest<HTMLElement>("[data-calendar-day]");
  if (!dayElement?.dataset.calendarDay) return null;
  let day: Temporal.PlainDate;
  try {
    day = Temporal.PlainDate.from(dayElement.dataset.calendarDay);
  } catch {
    return null;
  }
  const hour = Number(dayElement.dataset.calendarHour);
  if (!(hour > 0)) return { kind: "day", day, minutes: null };
  const rect = dayElement.getBoundingClientRect();
  const minutes = Math.floor((((clientY - rect.top) / hour) * 60) / 30) * 30;
  return {
    kind: "day",
    day,
    minutes: Math.min(LAST_SLOT, Math.max(0, minutes)),
  };
}

/**
 * 予定の表示 (日・週・月・年・一覧) の右クリックメニュー。スマホ幅では長押しで下から出るシートになる
 * (Mail のメールの一覧と同じ部品)。予定の上では予定の操作、空いている所ではその日・時刻の操作を出す。
 */
export function CalendarContextMenu({
  children,
  findItem,
  canRespond,
  onOpen,
  onEdit,
  onDelete,
  onRespond,
  onCreate,
  onShowDay,
  onHold,
}: {
  children: ReactNode;
  findItem: (key: string) => DisplayItem | undefined;
  /** その予定に出欠を返せるか (招待された予定で、カレンダーに書き込めるとき)。 */
  canRespond: (item: DisplayItem) => boolean;
  onOpen: (item: DisplayItem, anchor: HTMLElement) => void;
  onEdit: (item: DisplayItem) => void;
  onDelete: (item: DisplayItem) => void;
  onRespond: (item: DisplayItem, status: RsvpChoice) => void;
  onCreate: (day: Temporal.PlainDate, minutes: number | null) => void;
  /** その日の表示へ移る (今その日だけを出しているなら null)。 */
  onShowDay: ((day: Temporal.PlainDate) => void) | null;
  /**
   * 予定を長押ししてメニューが開こうとした。true を返すとメニューを出さない (予定をつかんで
   * ドラッグする)。open を呼ぶと、あとからメニューを出せる。
   */
  onHold?: (item: DisplayItem, open: () => void) => boolean;
}) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<CalendarMenuTarget | null>(null);
  /** 開く直前に押した場所 (右クリックと長押しの始まりで覚える)。 */
  const pending = useRef<CalendarMenuTarget | null>(null);
  const capture = (element: EventTarget | null, clientY: number) => {
    pending.current = resolveCalendarMenuTarget(element, clientY, findItem);
  };

  const menu = (() => {
    if (!target) return null;
    if (target.kind === "item") {
      const { item, anchor } = target;
      const respond = canRespond(item);
      return (
        <>
          <ContextMenuItem onClick={() => onOpen(item, anchor)}>
            <PanelRightOpenIcon />
            開く
          </ContextMenuItem>
          {!item.readOnly && (
            <ContextMenuItem onClick={() => onEdit(item)}>
              <PencilIcon />
              編集
            </ContextMenuItem>
          )}
          {respond && (
            <>
              <ContextMenuSeparator />
              <ContextMenuGroup>
                <ContextMenuLabel>出欠</ContextMenuLabel>
                <ContextMenuItem onClick={() => onRespond(item, "accepted")}>
                  <CheckIcon />
                  参加
                </ContextMenuItem>
                <ContextMenuItem onClick={() => onRespond(item, "tentative")}>
                  <CircleHelpIcon />
                  未定
                </ContextMenuItem>
                <ContextMenuItem onClick={() => onRespond(item, "declined")}>
                  <XIcon />
                  不参加
                </ContextMenuItem>
              </ContextMenuGroup>
            </>
          )}
          {!item.readOnly && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem
                variant="destructive"
                onClick={() => onDelete(item)}
              >
                <Trash2Icon />
                削除
              </ContextMenuItem>
            </>
          )}
        </>
      );
    }
    const { day, minutes } = target;
    const time =
      minutes === null
        ? ""
        : ` ${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
    return (
      <ContextMenuGroup>
        <ContextMenuLabel>
          {formatMonthDayWeekday(day)}
          {time}
        </ContextMenuLabel>
        <ContextMenuItem onClick={() => onCreate(day, minutes)}>
          <CalendarPlusIcon />
          ここに予定を作成
        </ContextMenuItem>
        {onShowDay && (
          <ContextMenuItem onClick={() => onShowDay(day)}>
            <CalendarDaysIcon />
            この日を表示
          </ContextMenuItem>
        )}
      </ContextMenuGroup>
    );
  })();

  return (
    <ContextMenu
      open={open}
      onOpenChange={(next) => {
        if (next) {
          // 予定でも日でもない所 (見出しなど) では出さない。
          const held = pending.current;
          if (!held) return;
          if (
            held.kind === "item" &&
            onHold?.(held.item, () => {
              setTarget(held);
              setOpen(true);
            })
          ) {
            return;
          }
          setTarget(held);
        }
        setOpen(next);
      }}
    >
      <ContextMenuTrigger
        render={<div className="flex min-h-0 flex-1 flex-col" />}
        onContextMenuCapture={(event) => capture(event.target, event.clientY)}
        onTouchStartCapture={(event) => {
          const touch = event.touches[0];
          if (touch) capture(event.target, touch.clientY);
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56">{menu}</ContextMenuContent>
    </ContextMenu>
  );
}
