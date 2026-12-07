"use client";

import {
  type Announcements,
  type CollisionDetection,
  closestCenter,
  DndContext,
  type DragEndEvent,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "cn";
import {
  BellIcon,
  BellOffIcon,
  BellRingIcon,
  CalendarPlusIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  CircleAlertIcon,
  EllipsisIcon,
  EyeIcon,
  EyeOffIcon,
  ListRestartIcon,
  MenuIcon,
  PaletteIcon,
  PlusIcon,
  RefreshCwIcon,
  SendIcon,
  SettingsIcon,
  Trash2Icon,
  UserPlusIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Temporal } from "temporal-polyfill";
import { AppSwitcher } from "@/components/brand/app-switcher";
import type { DayDot } from "@/components/calendar/day-dots";
import {
  type DefaultRemindersChanges,
  DefaultRemindersDialog,
} from "@/components/calendar/default-reminders-dialog";
import { CalendarGroupMark } from "@/components/calendar/group-mark";
import { MiniMonth } from "@/components/calendar/mini-month";
import { Hint } from "@/components/hint";
import { MoveItems } from "@/components/mail/sidebar-menus";
import { SyncIndicator } from "@/components/mail/sync-indicator";
import { showNotice } from "@/components/mail/toasts";
import { SidebarAddButton } from "@/components/sidebar-add-button";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import type { User } from "@/lib/api";
import {
  type Calendar,
  calendarDefaultRemindersEditable,
  calendarNotifySupported,
} from "@/lib/calendar/api";
import {
  type CalendarGroup,
  groupReordered,
  groupSortable,
} from "@/lib/calendar/groups";
import { imipConfigurable } from "@/lib/calendar/imip";
import { mergedMembers } from "@/lib/calendar/merged-calendars";
import {
  CalendarNotifyUnsupportedError,
  overlayCalendar,
  saveCalendarNotify,
} from "@/lib/calendar/notification-settings";
import { EXPAND_ANIMATION, useCollapsedIds } from "@/lib/collapsed-ids";
import { moveBy, moveTo } from "@/lib/mailboxes";
import type { SyncStatus } from "@/lib/sync-status";

/** オフライン中に押せないボタンに添える説明。 */
const NEEDS_CONNECTION = "接続していないときは使えません";

/** カレンダーのメニューの部品 (「…」のメニューと右クリックのメニューで同じ項目を出すため)。 */
type MenuParts = {
  Item: typeof DropdownMenuItem | typeof ContextMenuItem;
  CheckboxItem:
    | typeof DropdownMenuCheckboxItem
    | typeof ContextMenuCheckboxItem;
  Separator: typeof DropdownMenuSeparator | typeof ContextMenuSeparator;
};
const DROPDOWN_PARTS: MenuParts = {
  Item: DropdownMenuItem,
  CheckboxItem: DropdownMenuCheckboxItem,
  Separator: DropdownMenuSeparator,
};
const CONTEXT_PARTS: MenuParts = {
  Item: ContextMenuItem,
  CheckboxItem: ContextMenuCheckboxItem,
  Separator: ContextMenuSeparator,
};

export function CalendarSidebar({
  user,
  groups,
  loading = false,
  colorOf,
  today,
  selected,
  selectedRange,
  dots,
  onMiniMonthChange,
  canCreate,
  online = true,
  syncStatus = null,
  onSelectDate,
  onCreateEvent,
  onToggleCalendar,
  onShowOnly,
  onShowOnlyGroup,
  onSetVisible,
  onReorder = null,
  onResetOrder = null,
  onAddCalendar,
  onAddAccount,
  onRefreshCalendar,
  onRemoveCalendar,
  onChooseSender = null,
  onEditAppearance = null,
  onOpenSettings,
  onToggleSidebar,
  onNavigate,
  onCalendarUpdated,
}: {
  user: User;
  groups: CalendarGroup[];
  /**
   * カレンダーとアカウントの一覧を読み込んでいる途中か。その間はまとまりを出さず、
   * メールのサイドバーと同じ仮の行を出す (仮の名前から後で変わるのを見せない)。
   */
  loading?: boolean;
  colorOf: (calendar: Calendar) => string;
  today: Temporal.PlainDate;
  selected: Temporal.PlainDate;
  selectedRange: { from: Temporal.PlainDate; to: Temporal.PlainDate };
  /** 小さな月のカレンダーに出す、日ごとの予定の点。 */
  dots: ReadonlyMap<string, readonly DayDot[]>;
  /** 小さな月のカレンダーで出す月が変わった (その月の予定を読む)。 */
  onMiniMonthChange?: (month: Temporal.PlainDate) => void;
  canCreate: boolean;
  /**
   * サーバーに届くか。届かない間は、接続が要る操作 (カレンダーの追加・削除、
   * 購読の更新) を押せなくする。
   */
  online?: boolean;
  /** 同期の表示 (null なら出さない)。 */
  syncStatus?: SyncStatus | null;
  onSelectDate: (date: Temporal.PlainDate) => void;
  onCreateEvent: () => void;
  onToggleCalendar: (calendar: Calendar) => void;
  /** そのカレンダーだけを表示し、ほかを隠す。 */
  onShowOnly: (calendar: Calendar) => void;
  /** まとまり (アカウント) のカレンダーだけを表示し、ほかを隠す (名前を押したとき)。 */
  onShowOnlyGroup: (calendars: readonly Calendar[]) => void;
  /** まとまり (アカウント) のカレンダーをまとめて表示する / 隠す。 */
  onSetVisible: (calendars: readonly Calendar[], visible: boolean) => void;
  /**
   * まとまり (アカウント) の中のカレンダーを並び替えた。calendars はまとまりのカレンダー、
   * ids は新しい表示順。null なら並び替えられない。
   */
  onReorder?: ((calendars: readonly Calendar[], ids: string[]) => void) | null;
  /** まとまりのカレンダーの並び順を、既定の順に戻す。null なら項目を出さない。 */
  onResetOrder?: ((calendars: readonly Calendar[]) => void) | null;
  onAddCalendar: () => void;
  /** アカウントを追加する (Mail と同じ追加の画面)。 */
  onAddAccount: () => void;
  /** 購読を今すぐ取得し直す。 */
  onRefreshCalendar: (calendar: Calendar) => void;
  /** カレンダーを消す (購読ならやめる)。確認は呼んだ側で出す。 */
  onRemoveCalendar: (calendar: Calendar) => void;
  /** カレンダーの「招待メールの送信元」を開く (無ければメニューに出さない)。 */
  onChooseSender?: ((calendar: Calendar) => void) | null;
  /** カレンダーの名前・説明・色を変える画面を開く。null なら項目を出さない。 */
  onEditAppearance?: ((calendar: Calendar) => void) | null;
  onOpenSettings: () => void;
  /** 広い画面でサイドバーを閉じる。null なら出さない。 */
  onToggleSidebar: (() => void) | null;
  /** アプリを切り替える前に呼ぶ。 */
  onNavigate?: () => void;
  /**
   * 通知の設定を保存したカレンダー (段取り 9)。渡さなくても、同期で控えが追い付くまで
   * サイドバーの中で保存した値を出す。
   */
  onCalendarUpdated?: (calendar: Calendar) => void;
}) {
  const notify = useCalendarNotifyState(onCalendarUpdated);
  // 折りたたんだアカウント (まとまり) は、メールと同じく端末ごとに覚えておく。
  const {
    collapsed: folded,
    toggle: toggleGroup,
    opened: openedGroup,
  } = useCollapsedIds("calendar.sidebar-collapsed");
  const allCalendars = loading
    ? []
    : groups.flatMap((group) => group.calendars);
  const drag = useCalendarDrag(onReorder, groups);
  return (
    <div className="relative flex h-full flex-col bg-sidebar text-sidebar-foreground">
      {/* 余白と並びはメールのサイドバー (account-sidebar.tsx) と同じにする。 */}
      {/* デスクトップ版では、この行がタイトルバーを兼ねる (components/desktop/title-bar.tsx)。 */}
      <div
        data-titlebar=""
        className="flex h-14 shrink-0 items-center gap-2 px-4"
      >
        {onToggleSidebar && (
          <Hint label="サイドバーを閉じる">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="サイドバーを閉じる"
              // 開閉の間、上のバーのハンバーガーと同じものとしてその場に留める (globals.css)。
              className="-ml-2 [view-transition-name:calendar-menu-button]"
              onClick={onToggleSidebar}
            >
              <MenuIcon />
            </Button>
          </Hint>
        )}
        <span className="flex flex-1 items-center">
          <AppSwitcher
            current="calendar"
            className="-ml-2"
            onNavigate={onNavigate}
          />
        </span>
      </div>
      {/* 左右の端は、下の項目の行 (選択中の背景) と同じ位置にする。 */}
      <div className="shrink-0 px-2 pb-2">
        <Button
          className="w-full justify-center gap-2"
          disabled={!canCreate}
          onClick={onCreateEvent}
        >
          <PlusIcon />
          予定を作成
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <MiniMonth
          today={today}
          selected={selected}
          selectedRange={selectedRange}
          dots={dots}
          onMonthChange={onMiniMonthChange}
          onSelect={onSelectDate}
        />
        {/* 小さなカレンダーの右下。すべてのカレンダーをまとめて表示する / 隠す。 */}
        {/* 上 (小さなカレンダーの下の余白 12px - 4px) と下 (4px + 一覧の上の余白 4px) を同じ 8px にする。 */}
        <div className="-mt-1 flex justify-end gap-1 px-3 pb-1">
          <Button
            variant="ghost"
            size="xs"
            className="text-muted-foreground"
            disabled={allCalendars.every((calendar) => calendar.visible)}
            onClick={() => onSetVisible(allCalendars, true)}
          >
            すべて表示
          </Button>
          <Button
            variant="ghost"
            size="xs"
            className="text-muted-foreground"
            disabled={allCalendars.every((calendar) => !calendar.visible)}
            onClick={() => onSetVisible(allCalendars, false)}
          >
            すべて非表示
          </Button>
        </div>
        <nav
          aria-label="カレンダー"
          className="flex flex-col gap-0.5 px-2 py-1"
          onClickCapture={drag.suppressClick}
        >
          <DndContext
            sensors={drag.sensors}
            collisionDetection={sameGroup}
            modifiers={[restrictToVerticalAxis]}
            accessibility={{ announcements: dragAnnouncements }}
            onDragStart={drag.onDragStart}
            onDragEnd={drag.onDragEnd}
            onDragCancel={drag.onDragCancel}
          >
            {loading && (
              <div className="flex flex-col gap-2 px-2 py-2" aria-hidden="true">
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-5 w-32" />
              </div>
            )}
            {(loading ? [] : groups).map((group) => {
              const isFolded = folded.has(group.key);
              // メールのフォルダと同じく、ドラッグか Alt+↑↓ (右クリックの「上へ移動」など) で
              // まとまりの中だけ並び替えられる。
              const sortable = onReorder !== null && groupSortable(group);
              const ids = group.calendars.map((calendar) => calendar.id);
              const reorder = (next: string[], id: string, label: string) => {
                onReorder?.(group.calendars, next);
                drag.announce(id, label, next);
              };
              // カレンダーが無い (同期の失敗だけを見せている) まとまりは開閉できない。
              const foldable = group.calendars.length > 0;
              const toggle = () => toggleGroup(group.key);
              const mark = group.error ? (
                <CircleAlertIcon
                  className="size-4 text-destructive"
                  aria-hidden="true"
                />
              ) : (
                <CalendarGroupMark group={group} />
              );
              const label = (
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{group.name}</span>
                  {group.sub && (
                    <span className="block truncate font-normal text-muted-foreground text-xs">
                      {group.sub}
                    </span>
                  )}
                  {group.error && (
                    <span
                      title={group.error}
                      className="mt-0.5 line-clamp-3 block font-normal text-destructive text-xs"
                    >
                      同期できません: {group.error}
                    </span>
                  )}
                </span>
              );
              return (
                <div key={group.key} className="relative mt-2 first:mt-0">
                  <ContextMenu lazy>
                    <ContextMenuTrigger
                      render={<div className="flex items-start" />}
                    >
                      <GroupToggle
                        open={!isFolded}
                        label={`${group.name} のカレンダー`}
                        onClick={foldable ? toggle : null}
                      >
                        {mark}
                      </GroupToggle>
                      {foldable ? (
                        // 名前を押すと開閉する (左の印でもできる)。そのまとまりのカレンダーだけを
                        // 表示するのは、ポインターを載せると右端に出るボタンで行う
                        // (カレンダーの行の「…」と同じ出し方)。
                        <div className="group/account relative flex min-w-0 flex-1 rounded-md transition-colors hover:bg-sidebar-accent">
                          <button
                            type="button"
                            aria-expanded={!isFolded}
                            onClick={toggle}
                            className={cn(
                              GROUP_LABEL,
                              // 右端の目のボタンが見えている間だけ、その幅を空ける
                              // (見えていないときは、アカウント名をその幅まで出す)。
                              "select-none outline-none focus-visible:ring-3 focus-visible:ring-ring/50 group-focus-within/account:pr-9 group-hover/account:pr-9 pointer-coarse:pr-11 [@media(hover:none)]:pr-9",
                            )}
                          >
                            {label}
                          </button>
                          <Hint label="このアカウントだけ表示">
                            <button
                              type="button"
                              aria-label={`${group.name} のカレンダーだけ表示`}
                              onClick={() => onShowOnlyGroup(group.calendars)}
                              className="absolute top-0.5 right-1 flex size-7 items-center justify-center rounded-md text-muted-foreground opacity-0 outline-none transition-opacity hover:bg-sidebar hover:text-foreground focus-visible:opacity-100 focus-visible:ring-3 focus-visible:ring-ring/50 group-hover/account:opacity-100 pointer-coarse:top-1 pointer-coarse:size-9 [@media(hover:none)]:opacity-100"
                            >
                              <EyeIcon className="size-4" />
                            </button>
                          </Hint>
                        </div>
                      ) : (
                        <div className={GROUP_LABEL}>{label}</div>
                      )}
                    </ContextMenuTrigger>
                    {foldable && (
                      <ContextMenuContent className="w-56">
                        <ContextMenuItem
                          onClick={() => onShowOnlyGroup(group.calendars)}
                        >
                          <EyeIcon />
                          これだけ表示
                        </ContextMenuItem>
                        <ContextMenuItem
                          onClick={() => onSetVisible(group.calendars, true)}
                        >
                          <EyeIcon />
                          すべて表示
                        </ContextMenuItem>
                        <ContextMenuItem
                          onClick={() => onSetVisible(group.calendars, false)}
                        >
                          <EyeOffIcon />
                          すべて非表示
                        </ContextMenuItem>
                        <ContextMenuSeparator />
                        <ContextMenuItem onClick={toggle}>
                          {isFolded ? <ChevronDownIcon /> : <ChevronUpIcon />}
                          {isFolded ? "開く" : "折りたたむ"}
                        </ContextMenuItem>
                      </ContextMenuContent>
                    )}
                  </ContextMenu>
                  {!isFolded && foldable && (
                    <SortableContext
                      items={ids}
                      strategy={verticalListSortingStrategy}
                    >
                      <div
                        className={cn(
                          "flex flex-col gap-0.5",
                          openedGroup === group.key && EXPAND_ANIMATION,
                        )}
                      >
                        {group.calendars.map((listed) => {
                          const calendar = notify.view(listed);
                          const color = colorOf(calendar);
                          const subscription = calendar.source === "ics";
                          const removable =
                            calendar.source === "local" || subscription;
                          const senderSetting =
                            onChooseSender !== null &&
                            imipConfigurable(calendar);
                          // 通知の項目は、サーバーが対応しているとき (応答に notify がある) だけ出す。
                          const notifySetting =
                            calendarNotifySupported(calendar);
                          const reminderSetting =
                            calendarDefaultRemindersEditable(calendar);
                          const appearance = onEditAppearance !== null;
                          const menu =
                            appearance ||
                            removable ||
                            senderSetting ||
                            notifySetting;
                          // 種類の既定ではオンなのに、利用者がオフにしたカレンダーに印を出す。
                          const muted =
                            calendar.notify === false &&
                            calendar.notifyDefault !== false;
                          // 「…」のメニューと右クリック (長押し) のメニューで同じ項目を出す。
                          const menuItems = (M: MenuParts) => (
                            <>
                              {appearance && (
                                <M.Item
                                  onClick={() => onEditAppearance?.(listed)}
                                >
                                  <PaletteIcon />
                                  見た目を変更…
                                </M.Item>
                              )}
                              {appearance &&
                                (notifySetting ||
                                  reminderSetting ||
                                  subscription ||
                                  senderSetting ||
                                  removable) && <M.Separator />}
                              {notifySetting && (
                                <M.CheckboxItem
                                  checked={calendar.notify === true}
                                  disabled={!online}
                                  title={online ? undefined : NEEDS_CONNECTION}
                                  onCheckedChange={(checked) =>
                                    notify.toggle(calendar, checked)
                                  }
                                >
                                  <BellIcon />
                                  通知
                                </M.CheckboxItem>
                              )}
                              {reminderSetting && (
                                <M.Item
                                  disabled={!online}
                                  title={online ? undefined : NEEDS_CONNECTION}
                                  onClick={() => notify.openDefaults(calendar)}
                                >
                                  <BellRingIcon />
                                  既定の通知…
                                </M.Item>
                              )}
                              {notifySetting &&
                                (subscription ||
                                  senderSetting ||
                                  removable) && <M.Separator />}
                              {subscription && (
                                <M.Item
                                  disabled={!online}
                                  title={online ? undefined : NEEDS_CONNECTION}
                                  onClick={() => onRefreshCalendar(calendar)}
                                >
                                  <RefreshCwIcon />
                                  今すぐ更新
                                </M.Item>
                              )}
                              {senderSetting && (
                                <M.Item
                                  disabled={!online}
                                  title={online ? undefined : NEEDS_CONNECTION}
                                  onClick={() => onChooseSender?.(calendar)}
                                >
                                  <SendIcon />
                                  招待メールの送信元
                                </M.Item>
                              )}
                              {removable && (
                                <M.Item
                                  variant="destructive"
                                  disabled={!online}
                                  title={online ? undefined : NEEDS_CONNECTION}
                                  onClick={() => onRemoveCalendar(calendar)}
                                >
                                  <Trash2Icon />
                                  {subscription ? "購読をやめる" : "削除"}
                                </M.Item>
                              )}
                            </>
                          );
                          return (
                            <SortableCalendar
                              key={calendar.id}
                              id={calendar.id}
                              data={{
                                group: group.key,
                                ids,
                                label: calendar.name,
                              }}
                              enabled={sortable}
                              onKeyboardMove={(next) =>
                                reorder(next, calendar.id, calendar.name)
                              }
                            >
                              {(handle, dragging) => (
                                // 字下げはメールのアカウントの中のフォルダと同じ (色の四角は x40、名前は x64)。
                                <ContextMenu
                                  lazy
                                  onOpenChange={drag.onMenuOpenChange}
                                >
                                  <ContextMenuTrigger
                                    render={
                                      <div className="flex items-center pl-1.5" />
                                    }
                                  >
                                    <span
                                      className="size-5 shrink-0"
                                      aria-hidden="true"
                                    />
                                    <div className="group/calendar relative flex min-w-0 flex-1 items-center rounded-md transition-colors hover:bg-sidebar-accent has-[[aria-expanded=true]]:bg-sidebar-accent">
                                      {/* biome-ignore lint/a11y/useSemanticElements: 色付きの四角を出すため、ボタンにチェックボックスの役割を持たせる */}
                                      <button
                                        type="button"
                                        role="checkbox"
                                        aria-checked={calendar.visible}
                                        onClick={() =>
                                          onToggleCalendar(calendar)
                                        }
                                        className={cn(
                                          "flex min-w-0 flex-1 touch-manipulation select-none items-center gap-2 rounded-md py-1.5 pr-2 pl-1.5 text-left text-sm pointer-coarse:min-h-11 outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                                          menu && "pr-9 pointer-coarse:pr-11",
                                          dragging && "bg-sidebar-accent",
                                        )}
                                        {...handle}
                                      >
                                        <span
                                          className="flex size-4 shrink-0 items-center justify-center rounded-[4px] border-2"
                                          style={{
                                            borderColor: color,
                                            background: calendar.visible
                                              ? color
                                              : "transparent",
                                          }}
                                        >
                                          {calendar.visible && (
                                            <CheckIcon
                                              className="size-3 text-white"
                                              strokeWidth={3}
                                            />
                                          )}
                                        </span>
                                        <span
                                          className={cn(
                                            "min-w-0 flex-1 truncate",
                                            !calendar.visible &&
                                              "text-muted-foreground",
                                          )}
                                        >
                                          {calendar.name}
                                        </span>
                                        {muted && (
                                          <BellOffIcon
                                            role="img"
                                            aria-label="通知オフ"
                                            className="size-3.5 shrink-0 text-muted-foreground"
                                          />
                                        )}
                                        {subscription && calendar.lastError && (
                                          <CircleAlertIcon
                                            className="size-4 shrink-0 text-destructive"
                                            aria-label={calendar.lastError}
                                          >
                                            <title>{calendar.lastError}</title>
                                          </CircleAlertIcon>
                                        )}
                                      </button>
                                      {menu && (
                                        <DropdownMenu>
                                          <DropdownMenuTrigger
                                            aria-label={`「${calendar.name}」のメニュー`}
                                            className="absolute right-1 flex size-7 items-center justify-center rounded-md text-muted-foreground opacity-0 outline-none transition-opacity hover:bg-sidebar hover:text-foreground focus-visible:opacity-100 focus-visible:ring-3 focus-visible:ring-ring/50 group-hover/calendar:opacity-100 aria-expanded:opacity-100 pointer-coarse:size-9 [@media(hover:none)]:opacity-100"
                                          >
                                            <EllipsisIcon className="size-4" />
                                          </DropdownMenuTrigger>
                                          <DropdownMenuContent
                                            align="end"
                                            className="w-52"
                                          >
                                            {menuItems(DROPDOWN_PARTS)}
                                          </DropdownMenuContent>
                                        </DropdownMenu>
                                      )}
                                    </div>
                                  </ContextMenuTrigger>
                                  <ContextMenuContent className="w-56">
                                    <ContextMenuItem
                                      onClick={() => onShowOnly(calendar)}
                                    >
                                      <EyeIcon />
                                      このカレンダーだけ表示
                                    </ContextMenuItem>
                                    {sortable && (
                                      <>
                                        <ContextMenuSeparator />
                                        <MoveItems
                                          id={calendar.id}
                                          ids={ids}
                                          onReorder={(next) =>
                                            reorder(
                                              next,
                                              calendar.id,
                                              calendar.name,
                                            )
                                          }
                                        />
                                        {onResetOrder && group.mark && (
                                          <ContextMenuItem
                                            disabled={!groupReordered(group)}
                                            onClick={() =>
                                              onResetOrder(group.calendars)
                                            }
                                          >
                                            <ListRestartIcon />
                                            並び順を元に戻す
                                          </ContextMenuItem>
                                        )}
                                      </>
                                    )}
                                    {menu && <ContextMenuSeparator />}
                                    {menuItems(CONTEXT_PARTS)}
                                  </ContextMenuContent>
                                </ContextMenu>
                              )}
                            </SortableCalendar>
                          );
                        })}
                      </div>
                    </SortableContext>
                  )}
                </div>
              );
            })}
          </DndContext>
          <span className="sr-only" aria-live="polite">
            {drag.announcement}
          </span>
          {/* 追加のボタン。メールの「アカウントを追加」と同じ部品。 */}
          <div className="mt-1 flex flex-col gap-0.5">
            <SidebarAddButton
              icon={<CalendarPlusIcon />}
              onClick={onAddCalendar}
              disabled={!online}
              title={online ? undefined : NEEDS_CONNECTION}
            >
              カレンダーを追加
            </SidebarAddButton>
            <SidebarAddButton
              icon={<UserPlusIcon />}
              onClick={onAddAccount}
              disabled={!online}
              title={online ? undefined : NEEDS_CONNECTION}
            >
              アカウントを追加
            </SidebarAddButton>
          </div>
        </nav>
      </div>
      {syncStatus && (
        <SyncIndicator
          status={syncStatus}
          // アイコンと文字を、上の項目のアイコンの列 (16px) と文字の列 (40px) に揃える。
          className="shrink-0 gap-2.5 border-t py-2 pr-2 pl-4"
        />
      )}
      <DefaultRemindersDialog
        calendar={notify.defaults}
        busy={notify.defaultsBusy}
        error={notify.defaultsError}
        onSave={notify.saveDefaults}
        onClose={notify.closeDefaults}
      />
      <div className="flex shrink-0 items-center gap-2 border-t py-3 pr-2 pl-4">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium text-sm">{user.name}</p>
          <p className="truncate text-muted-foreground text-xs">{user.email}</p>
        </div>
        <Hint label="設定" side="top">
          <Button
            variant="outline"
            size="icon"
            aria-label="設定"
            onClick={onOpenSettings}
          >
            <SettingsIcon />
          </Button>
        </Hint>
      </div>
    </div>
  );
}

/** 並び替えられるカレンダーの行に持たせる情報。同じ group (まとまり) の中でだけ入れ替える。 */
type SortData = {
  group: string;
  /** 同じまとまりのカレンダーの ID (いまの表示順)。 */
  ids: string[];
  /** 読み上げに使う名前。 */
  label: string;
};

/** 同じまとまりのカレンダーの上にだけ落とせるようにする。 */
const sameGroup: CollisionDetection = (args) => {
  const active = args.active.data.current as SortData | undefined;
  return closestCenter({
    ...args,
    droppableContainers: args.droppableContainers.filter(
      (container) =>
        (container.data.current as SortData | undefined)?.group ===
        active?.group,
    ),
  });
};

const labelOf = (item: { data: { current?: unknown } }) =>
  (item.data.current as SortData | undefined)?.label ?? "";

/** ドラッグ中の読み上げ (メールのサイドバーと同じ)。結果は別に知らせる。 */
const dragAnnouncements: Announcements = {
  onDragStart: ({ active }) => `${labelOf(active)} を動かしています`,
  onDragOver: () => undefined,
  onDragEnd: () => undefined,
  onDragCancel: ({ active }) => `${labelOf(active)} の移動を取り消しました`,
};

/**
 * カレンダーの並び替え (ドラッグ) の状態。メールのサイドバー (account-sidebar.tsx) と同じく、
 * マウスは少し動かすと、タッチは長押しでドラッグを始める。
 */
function useCalendarDrag(
  onReorder: ((calendars: readonly Calendar[], ids: string[]) => void) | null,
  groups: readonly CalendarGroup[],
) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 250, tolerance: 8 },
    }),
  );
  const [announcement, setAnnouncement] = useState("");
  /** ドラッグの直後に起きるクリックで、表示 / 非表示が切り替わらないようにする。 */
  const draggedRef = useRef(false);
  /** タッチの長押しでメニューを開いたとき、指を離すまでクリックを抑える。 */
  const menuPressRef = useRef(false);
  /** キーボードで動かした行。並び替えの後もフォーカスを保つ。 */
  const refocusRef = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 並びが変わるたびにフォーカスを戻す。
  useEffect(() => {
    const id = refocusRef.current;
    if (!id) return;
    refocusRef.current = null;
    document
      .querySelector<HTMLElement>(`[data-calendar-sort-id="${id}"]`)
      ?.focus();
  }, [groups]);

  const announce = (id: string, label: string, ids: string[]) => {
    refocusRef.current = id;
    setAnnouncement(
      `${label} を ${ids.length} 件中 ${ids.indexOf(id) + 1} 番目に移動しました`,
    );
  };

  return {
    sensors,
    announcement,
    announce,
    suppressClick: (event: React.MouseEvent) => {
      if (!draggedRef.current) return;
      event.preventDefault();
      event.stopPropagation();
    },
    onDragStart: () => {
      draggedRef.current = true;
    },
    onDragEnd: ({ active, over }: DragEndEvent) => {
      setTimeout(() => {
        draggedRef.current = false;
      }, 0);
      const data = active.data.current as SortData | undefined;
      if (!data || !over || !onReorder) return;
      const id = String(active.id);
      const ids = moveTo(data.ids, id, String(over.id));
      const group = groups.find((entry) => entry.key === data.group);
      if (!ids || !group) return;
      onReorder(group.calendars, ids);
      setAnnouncement(
        `${data.label} を ${ids.length} 件中 ${ids.indexOf(id) + 1} 番目に移動しました`,
      );
    },
    onDragCancel: () => {
      // メニューを開くために取り消したときは、指を離すまでクリックを抑えたままにする。
      if (!menuPressRef.current) draggedRef.current = false;
    },
    /**
     * タッチでは、長押しがドラッグの開始と右クリックメニューの両方に当たる。動かさずに
     * 押し続けてメニューが開いたら、始まっていたドラッグを取り消す (メールと同じ)。
     */
    onMenuOpenChange: (open: boolean) => {
      if (!open || !draggedRef.current) return;
      menuPressRef.current = true;
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", code: "Escape" }),
      );
      const release = () => {
        window.removeEventListener("touchend", release, true);
        window.removeEventListener("touchcancel", release, true);
        setTimeout(() => {
          menuPressRef.current = false;
          draggedRef.current = false;
        }, 50);
      };
      window.addEventListener("touchend", release, true);
      window.addEventListener("touchcancel", release, true);
    },
  };
}

/**
 * 並び替えられるカレンダーの行。行のボタンにドラッグの受け口と Alt+↑↓ を付ける
 * (メールのフォルダの行と同じ)。enabled でなければ何も付けない。
 */
function SortableCalendar(props: {
  id: string;
  data: SortData;
  enabled: boolean;
  onKeyboardMove: (ids: string[]) => void;
  children: (
    handle: Record<string, unknown> | undefined,
    dragging: boolean,
  ) => React.ReactNode;
}) {
  const sortable = useSortable({
    id: props.id,
    data: props.data,
    disabled: !props.enabled,
  });
  const handle = props.enabled
    ? {
        ...sortable.listeners,
        "data-calendar-sort-id": props.id,
        "aria-keyshortcuts": "Alt+ArrowUp Alt+ArrowDown",
        onKeyDown: (event: React.KeyboardEvent) => {
          if (!event.altKey || event.ctrlKey || event.metaKey) return;
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault();
          const ids = moveBy(
            props.data.ids,
            props.id,
            event.key === "ArrowUp" ? -1 : 1,
          );
          if (ids) props.onKeyboardMove(ids);
        },
      }
    : undefined;
  return (
    <div
      ref={sortable.setNodeRef}
      style={{
        transform: CSS.Translate.toString(sortable.transform),
        transition: sortable.transition,
      }}
      className={cn("relative", sortable.isDragging && "z-10 opacity-70")}
    >
      {props.children(handle, sortable.isDragging)}
    </div>
  );
}

/** まとまりの見出し (名前と補足の 2 行)。メールのアカウントの行 (SidebarItem) と同じ作り。 */
const GROUP_LABEL =
  "flex min-w-0 flex-1 items-start gap-2 rounded-md py-1.5 pr-2 pl-1 text-left text-sm pointer-coarse:py-3";

/**
 * まとまりの印。印の上にポインターを置くか、キーボードで選ぶと開閉の矢印に入れ替わり、
 * 押すとカレンダーの一覧を折りたたむ / 開く。メールの AccountToggle と同じ動き。
 */
function GroupToggle(props: {
  open: boolean;
  label: string;
  /** null なら開閉できない (印だけを出す)。 */
  onClick: (() => void) | null;
  children: React.ReactNode;
}) {
  // 左に 4px 空けて、印の中心をアイコンの列 (24px) に揃える。
  // タッチ操作では名前の行が上下に 6px ずつ広がるので、同じだけ下げて中心を揃える。
  const frame =
    "mt-1 ml-1 flex size-6 shrink-0 items-center justify-center pointer-coarse:mt-2.5";
  if (!props.onClick) return <span className={frame}>{props.children}</span>;
  return (
    <Hint label={props.open ? "折りたたむ" : "開く"}>
      <button
        type="button"
        aria-expanded={props.open}
        aria-label={`${props.label}を${props.open ? "折りたたむ" : "開く"}`}
        onClick={props.onClick}
        className={cn(
          frame,
          "group/toggle relative pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5 rounded-sm outline-none transition-colors hover:bg-sidebar-accent focus-visible:ring-3 focus-visible:ring-ring/50",
        )}
      >
        <span className="flex transition-opacity group-hover/toggle:opacity-0 group-focus-visible/toggle:opacity-0">
          {props.children}
        </span>
        <ChevronRightIcon
          aria-hidden="true"
          className={cn(
            "absolute size-3.5 text-muted-foreground opacity-0 transition-[opacity,transform] group-hover/toggle:opacity-100 group-focus-visible/toggle:opacity-100",
            props.open && "rotate-90",
          )}
        />
      </button>
    </Hint>
  );
}

/**
 * カレンダーごとの通知のオン・オフと既定の通知 (段取り 9)。サーバーへ直接保存し、
 * 同期で控えが追い付くまでは保存した値を重ねて出す。
 */
function useCalendarNotifyState(
  onCalendarUpdated: ((calendar: Calendar) => void) | undefined,
) {
  const [saved, setSaved] = useState<ReadonlyMap<string, Calendar>>(new Map());
  const [pending, setPending] = useState<
    ReadonlyMap<string, Partial<Calendar>>
  >(new Map());
  const [defaults, setDefaults] = useState<Calendar | null>(null);
  const [defaultsBusy, setDefaultsBusy] = useState(false);
  const [defaultsError, setDefaultsError] = useState<string | null>(null);

  const remember = (calendar: Calendar) => {
    setSaved((current) => new Map(current).set(calendar.id, calendar));
    onCalendarUpdated?.(calendar);
  };
  const withPending = (id: string, value: Partial<Calendar> | null) =>
    setPending((current) => {
      const next = new Map(current);
      if (value) next.set(id, value);
      else next.delete(id);
      return next;
    });

  return {
    view: (calendar: Calendar) =>
      overlayCalendar(
        calendar,
        saved.get(calendar.id),
        pending.get(calendar.id),
      ),
    toggle: (calendar: Calendar, on: boolean) => {
      // 押してすぐ画面に反映し、保存できなければ元に戻す。
      withPending(calendar.id, { notify: on });
      // まとめた「誕生日」「祝日」は、中身のカレンダーをすべて同じ設定にする。
      Promise.all(
        mergedMembers(calendar).map((member) =>
          saveCalendarNotify(member, { notify: on }),
        ),
      )
        .then((list) => {
          for (const saved of list) remember(saved);
        })
        .catch((error) =>
          showNotice(
            error instanceof CalendarNotifyUnsupportedError
              ? "このサーバーでは、カレンダーごとの通知を変えられません。"
              : "通知の設定を保存できませんでした。もう一度お試しください。",
          ),
        )
        .finally(() => withPending(calendar.id, null));
    },
    defaults,
    defaultsBusy,
    defaultsError,
    openDefaults: (calendar: Calendar) => {
      setDefaultsError(null);
      setDefaults(calendar);
    },
    closeDefaults: () => setDefaults(null),
    saveDefaults: (changes: DefaultRemindersChanges) => {
      const target = defaults;
      if (!target) return;
      setDefaultsBusy(true);
      setDefaultsError(null);
      saveCalendarNotify(target, changes)
        .then((calendar) => {
          remember(calendar);
          setDefaults(null);
        })
        .catch((error) =>
          setDefaultsError(
            error instanceof CalendarNotifyUnsupportedError
              ? "このサーバーでは、既定の通知を変えられません。"
              : "保存できませんでした。もう一度お試しください。",
          ),
        )
        .finally(() => setDefaultsBusy(false));
    },
  };
}
