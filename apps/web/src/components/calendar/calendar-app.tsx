"use client";

import { inviteRole } from "@orbit/core/event-invite";
import { isHolidayObservance } from "@orbit/core/holiday-regions";
import { cn } from "cn";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  MenuIcon,
  PlusIcon,
  SearchIcon,
} from "lucide-react";
import {
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { Temporal } from "temporal-polyfill";
import { AddAccountDialog } from "@/components/accounts/add-account-dialog";
import {
  AddCalendarDialog,
  type AddCalendarInput,
} from "@/components/calendar/add-calendar-dialog";
import { AgendaList } from "@/components/calendar/agenda-list";
import { AgendaScroller } from "@/components/calendar/agenda-scroller";
import {
  type CalendarAppearance,
  CalendarAppearanceDialog,
} from "@/components/calendar/calendar-appearance-dialog";
import { CalendarContextMenu } from "@/components/calendar/calendar-context-menu";
import { CalendarSidebar } from "@/components/calendar/calendar-sidebar";
import { calendarColor } from "@/components/calendar/colors";
import {
  type ConflictBusy,
  ConflictList,
  ConflictsButton,
} from "@/components/calendar/conflict-list";
import { dayDots } from "@/components/calendar/day-dots";
import { useDeleteUndo } from "@/components/calendar/delete-undo";
import { EventDetail } from "@/components/calendar/event-detail";
import { EventEditor } from "@/components/calendar/event-editor";
import { RollingText, WeekTitle } from "@/components/calendar/header-title";
import { ImipSenderDialog } from "@/components/calendar/imip-sender-dialog";
import { MobileMonth } from "@/components/calendar/mobile-month";
import { MonthGrid } from "@/components/calendar/month-grid";
import { PeriodSwipe } from "@/components/calendar/period-swipe";
import type { RsvpChoice } from "@/components/calendar/rsvp-buttons";
import {
  type ChangeScope,
  ScopeDialog,
} from "@/components/calendar/scope-dialog";
import { SearchResults } from "@/components/calendar/search-results";
import { TimeGrid } from "@/components/calendar/time-grid";
import {
  type DisplayItem,
  itemTitle,
  type SelectHandler,
} from "@/components/calendar/types";
import {
  type DragPreview,
  useEventDrag,
} from "@/components/calendar/use-event-drag";
import { CalendarViewMenu } from "@/components/calendar/view-menu";
import { YearView } from "@/components/calendar/year-view";
import { rememberSearch, SearchBox } from "@/components/mail/search-bar";
import { useSidebarPeek } from "@/components/mail/sidebar-rail";
import { SyncIndicator } from "@/components/mail/sync-indicator";
import { NOTICE_MS, showNotice } from "@/components/mail/toasts";
import { ToolbarButton } from "@/components/toolbar-button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { accountColorHex } from "@/lib/account-colors";
import type { CalendarStartView } from "@/lib/api";
import { type Account, ApiError, NetworkError, type User } from "@/lib/api";
import {
  type Calendar,
  type CalendarEvent,
  calendarScheduling,
  createCalendar,
  deleteCalendar,
  type EventFields,
  type EventRange,
  refreshCalendar,
  subscribeCalendar,
  updateCalendar,
} from "@/lib/calendar/api";
import {
  calendarSyncStatus,
  conflictActionLabel,
  conflictMessage,
  conflictSummary,
  pendingState,
} from "@/lib/calendar/conflict-labels";
import {
  AGENDA_DAYS,
  type CalendarView,
  daysBetween,
  type LocalOccurrence,
  localTimeZone,
  parsePlainDate,
  shiftDate,
  shortMonthTitle,
  todayIn,
  toLocal,
  viewRange,
  viewTitle,
  weekTitleParts,
} from "@/lib/calendar/dates";
import { defaultCalendarFor } from "@/lib/calendar/default-calendar";
import {
  attendeeEditableChanges,
  type EventForm,
  eventFormOf,
  formChanges,
  newEventForm,
  shiftMasterTime,
} from "@/lib/calendar/event-form";
import {
  groupCalendars,
  inSidebarOrder,
  reorderChanges,
} from "@/lib/calendar/groups";
import {
  colorsDaysAsHoliday,
  refreshHolidaySettings,
  useHolidaySettings,
} from "@/lib/calendar/holiday-settings";
import {
  readLastCalendarId,
  writeLastCalendarId,
} from "@/lib/calendar/last-calendar";
import {
  dedupeMerged,
  mergeCalendars,
  mergeColorSource,
  mergedMembers,
  mergeKindOf,
} from "@/lib/calendar/merged-calendars";
import { moveNotifiesAttendees } from "@/lib/calendar/move";
import {
  type CalendarClient,
  type ConflictAction,
  type ConflictItem,
  isHeld,
  OfflineCalendarClient,
  OfflineUnavailableError,
  peekSavedCalendars,
  type QueuedOp,
  saveCalendarsSnapshot,
  useCalendarData,
} from "@/lib/calendar/offline";
import type { RespondOptions } from "@/lib/calendar/offline/types";
import {
  findOpeningItem,
  nextOpeningStep,
  type OpeningEvent,
  sameRecurrenceId,
} from "@/lib/calendar/open-event";
import {
  buildCalendarRoute,
  type CalendarDateTarget,
  type CalendarEventTarget,
  isCalendarPath,
  NEW_CALENDAR_EVENT,
  OPEN_CALENDAR_DATE,
  OPEN_CALENDAR_EVENT,
  openCalendarEvent,
  parseCalendarEventRoute,
  parseCalendarRoute,
  takeNewCalendarEventRequest,
  toCalendarEventTarget,
} from "@/lib/calendar/route";
import { canRespondTo } from "@/lib/calendar/rsvp";
import {
  calendarNameSuggestions,
  calendarSearchGrammar,
} from "@/lib/calendar/search-grammar";
import {
  DEFAULT_EVENT_SEARCH_SORT,
  type EventSearchSort,
  nextEventSearchSort,
} from "@/lib/calendar/search-sort";
import {
  refreshCalendarStartView,
  useCalendarStartView,
} from "@/lib/calendar/start-view-settings";
import {
  setCalendarVisibility,
  useLocalVisibility,
} from "@/lib/calendar/visibility";
import { useDateStyle } from "@/lib/date-format-settings";
import { isDesktopApp } from "@/lib/desktop/app";
import { setAppBackHandler } from "@/lib/native/app";
import { publishWidgetCalendars } from "@/lib/native/widgets";
import {
  listAccounts,
  loadSavedSidebar,
  peekSidebar,
  useOnline,
} from "@/lib/offline";
import { usePageTitle } from "@/lib/page-title";
import { usePreferences } from "@/lib/preferences";
import { completeQuery } from "@/lib/search-input";
import { openSettings } from "@/lib/settings-route";
import { isTypingTarget, resolveShortcut } from "@/lib/shortcuts";
import { sidebarAccountOrder, useSidebarOrder } from "@/lib/sidebar-categories";
import {
  loadSidebarFolded,
  SIDEBAR_FOLD_KEY_LABEL,
  storeSidebarFolded,
} from "@/lib/sidebar-fold";
import { useMediaQuery } from "@/lib/use-media-query";
import { useSidebarDrawer } from "@/lib/use-sidebar-drawer";
import { randomUuid } from "@/lib/uuid";
import { withTransition } from "@/lib/view-transition";

/** 一覧で前後それぞれに足せる期間の数 (1 回 AGENDA_DAYS 日、合わせて約 1 年)。 */
const AGENDA_MAX_EXTRA = 12;

const DESKTOP_VIEWS: { value: CalendarView; label: string }[] = [
  { value: "day", label: "日" },
  { value: "week", label: "週" },
  { value: "month", label: "月" },
  { value: "year", label: "年" },
  { value: "agenda", label: "予定一覧" },
];
const MOBILE_VIEWS: { value: CalendarView; label: string }[] = [
  { value: "day", label: "日" },
  { value: "3day", label: "3 日" },
  { value: "month", label: "月" },
  { value: "year", label: "年" },
  { value: "agenda", label: "一覧" },
];

const SAVE_ERROR = "保存できませんでした。もう一度お試しください。";
const OFFLINE_SAVE_ERROR =
  "接続していないので保存できません。接続してからもう一度お試しください。";
const STORAGE_ERROR =
  "変更を端末に保存できませんでした。送り終わるまで、このタブを閉じないでください。";
const CONFLICT_TOAST = "calendar-conflict";
/** 検索欄の入力 (「/」で移る先)。 */
const SEARCH_INPUT_ID = "calendar-search-input";
/** 検索を閉じるために履歴を戻したあと、戻れたか (popstate) を待つ長さ (ミリ秒)。Mail と同じ。 */
const BACK_PENDING_TIMEOUT_MS = 1000;
/** 検索欄の入力が止まってから検索を始めるまでの時間 (Mail と同じ)。 */
const SEARCH_DELAY_MS = 300;
/** アカウントの一覧を読み込む前の、空の一覧 (描画のたびに作り直さない)。 */
const NO_ACCOUNTS: Account[] = [];
/**
 * 予定の表示 (日・週・月など) の枠。前後の移動や表示の切り替えでは、この枠だけを動かして入れ替える
 * (globals.css の「画面の切り替えの動き」の calendar-body)。
 */
const CONTENT_BOX =
  "flex min-h-0 flex-1 flex-col [view-transition-name:calendar-body]";

/** 検索を開いた履歴か (戻る操作で検索を閉じるために積む)。 */
function isSearchEntry(): boolean {
  return window.history.state?.calendarSearch === true;
}

type EditorState = {
  title: string;
  form: EventForm;
  /** 編集中の回。新しい予定なら null。 */
  item: DisplayItem | null;
};

/** Orbit Calendar の画面。 */
export function CalendarApp({ user }: { user: User }) {
  const timeZone = useMemo(() => localTimeZone(), []);
  const wide = useMediaQuery("(min-width: 1024px)");
  // 768px 以上ではサイドバーを常に出す (Mail と同じ md)。狭い画面では左から引き出す。
  const medium = useMediaQuery("(min-width: 768px)");
  const [now, setNow] = useState(() => Temporal.Now.zonedDateTimeISO(timeZone));
  const today = now.toPlainDate();
  // 日付と時刻の書式が変わったら、見出しなどを描き直す。
  const dateStyle = useDateStyle();

  const startSetting = useCalendarStartView();
  // 開いたときの表示はどの端末でも同じ (サーバーの設定)。届くまでは前回の控えを使う。
  useEffect(() => {
    void refreshCalendarStartView();
  }, []);
  const initialRoute = useMemo(
    () => parseCalendarRoute(window.location.pathname),
    [],
  );
  const [view, setView] = useState<CalendarView | null>(initialRoute.view);
  const [date, setDate] = useState<Temporal.PlainDate>(
    () => initialRoute.date ?? todayIn(timeZone),
  );
  // 広い画面には 3 日が無いので、週にして見せる (狭い画面では週も選べる)。
  const shownView: CalendarView = (() => {
    const chosen = view ?? startView(medium, startSetting);
    if (medium && chosen === "3day") return "week";
    // スマホには週の表示が無い (狭くて読めないため)。週の URL や前に選んだ週は 3 日で出す。
    if (!medium && chosen === "week") return "3day";
    return chosen;
  })();

  // アカウントの一覧 (サイドバーの見出しの名前・アイコン・色)。前に取得したものがあれば
  // すぐ出す。無ければ、読み込み終えるまで null (メールと同じく、サイドバーに出さない)。
  const [loadedAccounts, setLoadedAccounts] = useState<Account[] | null>(
    () => peekSidebar()?.accounts ?? null,
  );
  /** アカウントの一覧を取得できなかった (端末にも保存が無い)。 */
  const [accountsFailed, setAccountsFailed] = useState(false);
  /** メールのサイドバーの並び。アカウントはどこでもサイドバーに見えている順に並べる。 */
  const sidebarOrder = useSidebarOrder();
  const accounts = useMemo(
    () =>
      loadedAccounts
        ? sidebarAccountOrder(loadedAccounts, sidebarOrder)
        : NO_ACCOUNTS,
    [loadedAccounts, sidebarOrder],
  );
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarShown, setSidebarShown] = useState(true);
  const [selected, setSelected] = useState<{
    item: DisplayItem;
    anchor: HTMLElement;
  } | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** 確認してから消す予定 (decline: 不参加で返事をして削除。organizer: 参加者に取り消しが届く)。 */
  const [confirmDelete, setConfirmDelete] = useState<{
    item: DisplayItem;
    mode: "decline" | "organizer";
  } | null>(null);
  /** 参加者に取り消しと新しい招待が届くことを確かめてから、別のカレンダーへ移す。 */
  const [confirmMove, setConfirmMove] = useState<{ form: EventForm } | null>(
    null,
  );
  const [scope, setScope] = useState<
    | {
        action: "save";
        form: EventForm;
        item: DisplayItem;
        /** 編集の画面から (editor) か、ドラッグで動かした (drag) か。 */
        via: "editor" | "drag";
      }
    | { action: "delete"; item: DisplayItem }
    | null
  >(null);
  const [addOpen, setAddOpen] = useState(false);
  /** 購読する URL を入れてカレンダーの追加を開いた (webcal: のリンクから)。 */
  const [addInitialUrl, setAddInitialUrl] = useState<string | null>(null);
  /** 「アカウントを追加」の画面 (Mail と共通)。 */
  const [accountAddOpen, setAccountAddOpen] = useState(false);
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Calendar | null>(null);
  /** 「招待メールの送信元」を開いているカレンダー。 */
  const [appearanceCalendar, setAppearanceCalendar] = useState<Calendar | null>(
    null,
  );
  const [senderCalendar, setSenderCalendar] = useState<Calendar | null>(null);
  const [senderBusy, setSenderBusy] = useState(false);
  const [senderError, setSenderError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CalendarEvent[] | null>(null);
  /** results を探した検索の語 (結果で目立たせる語と、最近の検索に残す語)。 */
  const [searchedQuery, setSearchedQuery] = useState("");
  /** 検索結果の並び順 (既定は古い順)。 */
  const [searchSort, setSearchSort] = useState<EventSearchSort>(
    DEFAULT_EVENT_SEARCH_SORT,
  );
  const searchSortRef = useRef(searchSort);
  searchSortRef.current = searchSort;
  /** 検索ごとに増やし、古い応答で新しい結果を上書きしないようにする。 */
  const searchRequest = useRef(0);
  const [conflictsOpen, setConflictsOpen] = useState(false);
  const [conflictBusy, setConflictBusy] = useState<ConflictBusy>(null);
  const online = useOnline();
  /**
   * 通知から開く予定 (/calendar/events/<ID>?o=<回>、段取り 9)。控えから探して日付を移し
   * (located)、表示中の回が出たら詳細を開く。控えに無ければ pull してから探し、無ければ閉じる。
   */
  const [opening, setOpening] = useState<OpeningEvent | null>(() =>
    parseCalendarEventRoute(window.location.pathname, window.location.search),
  );
  /** URL から開いた詳細の位置 (押した予定の要素が無いので、画面の中ほどに置く)。 */
  const openAnchorRef = useRef<HTMLSpanElement | null>(null);

  // 広い画面でサイドバーを閉じているかは、Mail の折りたたみと同じ設定に覚える (F9 で切り替え)。
  useEffect(() => {
    setSidebarShown(!loadSidebarFolded());
  }, []);
  /**
   * 予定一覧で、いま上に留まっている月 (上の帯の見出しに出す)。一覧は前後へ伸びながら
   * スクロールし続けるので、開いた日ではなく見ている位置の月を出す。
   */
  const [agendaMonth, setAgendaMonth] = useState<Temporal.PlainDate | null>(
    null,
  );
  // 開く日が変わると一覧を作り直すので、date でもつなぎ直す。
  // biome-ignore lint/correctness/useExhaustiveDependencies: date は一覧を作り直したときの合図
  useEffect(() => {
    if (shownView !== "agenda") {
      setAgendaMonth(null);
      return;
    }
    const scroller = document.querySelector<HTMLElement>(
      "[data-agenda-scroller]",
    );
    if (!scroller) return;
    const update = () => {
      const top = scroller.getBoundingClientRect().top + 1;
      let key: string | null = null;
      for (const section of scroller.querySelectorAll<HTMLElement>(
        "[data-agenda-month]",
      )) {
        if (key !== null && section.getBoundingClientRect().top > top) break;
        key = section.dataset.agendaMonth ?? null;
      }
      setAgendaMonth((current) => {
        if (!key) return null;
        const next = Temporal.PlainDate.from(`${key}-01`);
        return current && Temporal.PlainDate.compare(current, next) === 0
          ? current
          : next;
      });
    };
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    // 前後に期間を足したときも見出しを合わせる。
    const observer = new MutationObserver(update);
    observer.observe(scroller, { childList: true, subtree: true });
    return () => {
      scroller.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [shownView, date]);
  const toggleSidebar = () => {
    withTransition(
      "sidebar",
      () => {
        setSidebarShown((current) => {
          storeSidebarFolded(current);
          return !current;
        });
      },
      sidebarShown ? "close" : "open",
    );
  };
  const asideRef = useRef<HTMLElement>(null);
  /** 広い画面でサイドバーを閉じている間、左端にカーソルを寄せると一時的に出す (Mail と同じ)。 */
  const peekRef = useRef<HTMLElement>(null);
  const sidebarPeek = useSidebarPeek(peekRef, medium && !sidebarShown);
  const backdropRef = useRef<HTMLButtonElement>(null);
  // スマホ幅で引き出したサイドバー: 左端からのスワイプで開閉、Esc と戻る操作で閉じる (Mail と共通)。
  useSidebarDrawer({
    asideRef,
    backdropRef,
    open: sidebarOpen,
    onOpenChange: setSidebarOpen,
  });

  // 今の時刻の線を 1 分ごとに動かす。
  useEffect(() => {
    const timer = setInterval(
      () => setNow(Temporal.Now.zonedDateTimeISO(timeZone)),
      60_000,
    );
    return () => clearInterval(timer);
  }, [timeZone]);

  // 表示と日付を URL に残す (再読み込みやブックマークで同じ表示に戻れるように)。
  // 設定のダイアログを開いている間 (URL が /settings/…) は書き換えない。閉じると開く前の URL に戻る。
  useEffect(() => {
    if (!isCalendarPath(window.location.pathname)) return;
    const path = buildCalendarRoute(shownView, date);
    if (window.location.pathname !== path) {
      window.history.replaceState(window.history.state, "", path);
    }
  }, [shownView, date]);
  // 戻る操作で検索の履歴を離れたときに、URL を今の表示に書き直すため。
  const routeRef = useRef({ view: shownView, date });
  routeRef.current = { view: shownView, date };
  /** 検索を開いた履歴 (isSearchEntry) の上にいるか。 */
  const inSearchEntryRef = useRef(false);
  const mediumRef = useRef(medium);
  mediumRef.current = medium;
  useEffect(() => {
    const onPopState = () => {
      // 設定のダイアログの履歴では、後ろのカレンダーの表示はそのままにする。
      if (!isCalendarPath(window.location.pathname)) return;
      // 検索は履歴に積んでいるので、戻る操作で閉じる (進む操作ではスマホの検索画面を開き直す)。
      if (isSearchEntry()) {
        inSearchEntryRef.current = true;
        if (!mediumRef.current) setSearchOpen(true);
        return;
      }
      if (inSearchEntryRef.current) {
        inSearchEntryRef.current = false;
        setSearchOpen(false);
        setQuery("");
        setResults(null);
        // 表示と日付は履歴に積まない (検索中に動かしていれば、今の表示のまま)。
        const { view: current, date: day } = routeRef.current;
        window.history.replaceState(
          window.history.state,
          "",
          buildCalendarRoute(current, day),
        );
        return;
      }
      const target = parseCalendarEventRoute(
        window.location.pathname,
        window.location.search,
      );
      if (target) {
        setOpening(target);
        return;
      }
      const route = parseCalendarRoute(window.location.pathname);
      if (route.view) setView(route.view);
      if (route.date) setDate(route.date);
    };
    // 通知を押した (カレンダーの画面を開いているとき)。
    const onOpenEvent = (event: Event) => {
      const target = (event as CustomEvent<CalendarEventTarget>).detail;
      if (target) setOpening({ ...target });
    };
    window.addEventListener("popstate", onPopState);
    // ウィジェットの日を押した (カレンダーの画面を開いているとき)。
    const onOpenDate = (event: Event) => {
      const target = (event as CustomEvent<CalendarDateTarget>).detail;
      const day = parsePlainDate(target.date);
      if (!day) return;
      setSelected(null);
      setView(target.view);
      setDate(day);
    };
    window.addEventListener(OPEN_CALENDAR_EVENT, onOpenEvent);
    window.addEventListener(OPEN_CALENDAR_DATE, onOpenDate);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener(OPEN_CALENDAR_EVENT, onOpenEvent);
      window.removeEventListener(OPEN_CALENDAR_DATE, onOpenDate);
    };
  }, []);

  // デスクトップ版を既定のカレンダーアプリにしているとき、webcal: のリンクから購読を頼まれた。
  // 購読の URL を入れた状態で、カレンダーの追加を開く (届けるウィンドウはアプリ側が決める)。
  useEffect(() => {
    if (!isDesktopApp()) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    void import("@/lib/default-apps").then(({ listenSubscribeRequests }) => {
      if (cancelled) return;
      stop = listenSubscribeRequests((url) => {
        setSidebarOpen(false);
        setAddError(null);
        setAddInitialUrl(url);
        setAddOpen(true);
      });
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  // デスクトップ版で予定の通知が押された。カレンダーは専用のウィンドウなので、このウィンドウで
  // 受け取って開く (届けるウィンドウはアプリ側が決める。apps/desktop の launch.rs)。
  useEffect(() => {
    if (!isDesktopApp()) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    void import("@/lib/desktop/reminders").then(
      ({ listenDesktopOpenEvent }) => {
        if (cancelled) return;
        stop = listenDesktopOpenEvent((target) =>
          openCalendarEvent(
            toCalendarEventTarget(target.eventId, target.recurrenceId),
          ),
        );
      },
    );
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  const range = useMemo(() => viewRange(shownView, date), [shownView, date]);
  // 一覧で前後に足した期間の数。表示する期間 (date・表示の種類) が変わったら 0 に戻す。
  const agendaKey = `${shownView}:${date.toString()}`;
  const [agendaExtra, setAgendaExtra] = useState({
    key: agendaKey,
    before: 0,
    after: 0,
  });
  const extra =
    agendaExtra.key === agendaKey ? agendaExtra : { before: 0, after: 0 };
  const extendAgenda = useCallback(
    (side: "before" | "after") =>
      setAgendaExtra((current) => {
        const base =
          current.key === agendaKey
            ? current
            : { key: agendaKey, before: 0, after: 0 };
        if (base[side] >= AGENDA_MAX_EXTRA) return current;
        return { ...base, [side]: base[side] + 1 };
      }),
    [agendaKey],
  );
  /** 日・3 日・週で、前後に描いておく隣の期間の日数 (スワイプ中に途切れずに見せる)。 */
  const pad =
    shownView === "agenda" || shownView === "month" || shownView === "year"
      ? 0
      : range.from.until(range.to).days;
  /** 予定を読む期間。一覧では前後に足した分も、スワイプできる表示では前後の期間も含める。 */
  const dataRange = useMemo(() => {
    if (shownView === "agenda") {
      return {
        from: range.from.subtract({ days: AGENDA_DAYS * extra.before }),
        to: range.to.add({ days: AGENDA_DAYS * extra.after }),
      };
    }
    if (shownView === "year") {
      // 前後の年も描いておく (横に払う途中に見せる)。
      return {
        from: range.from.subtract({ years: 1 }),
        to: range.to.add({ years: 1 }),
      };
    }
    if (shownView === "month") {
      // 月は、前後の月も描いておく (縦にずらす途中に見せる)。
      const first = date.with({ day: 1 });
      return {
        from: viewRange("month", first.subtract({ months: 1 })).from,
        to: viewRange("month", first.add({ months: 1 })).to,
      };
    }
    return {
      from: range.from.subtract({ days: pad }),
      to: range.to.add({ days: pad }),
    };
  }, [shownView, range, extra.before, extra.after, date, pad]);

  // 読み書きは端末の控え (CalendarClient) を通す。サーバーとの同期、SSE、
  // 送信待ちは client が受け持つ (ここで SSE を張ると接続が 2 本になる)。
  const rangeQuery = useMemo(
    () => ({
      from: dataRange.from.toString(),
      to: dataRange.to.toString(),
      timeZone,
    }),
    [dataRange, timeZone],
  );
  const {
    client,
    calendars: syncedCalendars,
    data,
    queue,
    conflicts,
    storageFailed,
  } = useCalendarData(rangeQuery);
  // サイドバーの小さな月のカレンダーが出している月。表示中の期間とは別に読み、予定のある日に点を出す。
  const [miniMonth, setMiniMonth] = useState(() => date.with({ day: 1 }));
  const miniQuery = useMemo(() => {
    const { from, to } = viewRange("month", miniMonth);
    return { from: from.toString(), to: to.toString(), timeZone };
  }, [miniMonth, timeZone]);
  const { data: miniData } = useCalendarData(miniQuery, client);
  // 表示 / 非表示は端末ごと (サーバーへ送らない)。端末に覚えた値を重ねて使う。
  const calendars = useLocalVisibility(syncedCalendars);
  // 前に取得したカレンダーの一覧 (localStorage の控え)。端末の保存先を開くまでの間、
  // サイドバーと予定の色に使う (アカウントの一覧と同じく、読み込み中の Skeleton を出さない)。
  // 予定の作成や「読み込み済み」の判定は、これまでどおり calendars (保存先から読んだもの) で行う。
  const [savedCalendars] = useState(peekSavedCalendars);
  const savedShown = useLocalVisibility(
    syncedCalendars === null ? savedCalendars : null,
  );
  const shownCalendars = calendars ?? savedShown;
  useEffect(() => {
    if (syncedCalendars) saveCalendarsSnapshot(syncedCalendars);
  }, [syncedCalendars]);

  // 端末に書けなかった (容量不足など)。送信待ちはこのタブのメモリーにしか無い。
  useEffect(() => {
    if (storageFailed) showNotice(STORAGE_ERROR);
  }, [storageFailed]);

  // アカウントの一覧 (サイドバーの見出し)。端末に保存してある一覧 (メールと共通) を
  // サーバーの応答より先に出す。サーバーから先に届いていれば、そちらを使う。
  useEffect(() => {
    let cancelled = false;
    void loadSavedSidebar().then((saved) => {
      if (cancelled || !saved) return;
      setLoadedAccounts((current) => current ?? saved.accounts);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  // サーバーから取得する。カレンダーが変わったら (アカウントの追加など) 読み直す。
  useEffect(() => {
    if (calendars === null) return;
    const controller = new AbortController();
    listAccounts(controller.signal)
      .then((list) => {
        setLoadedAccounts(list);
        setAccountsFailed(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setAccountsFailed(true);
      });
    return () => controller.abort();
  }, [calendars]);

  // 通知から開く予定を控えから探し、その日へ移る。
  // biome-ignore lint/correctness/useExhaustiveDependencies: data は控えが変わった (同期が進んだ) ときに探し直すため
  useEffect(() => {
    if (!opening || opening.located || opening.pulling || !client) return;
    if (!(client instanceof OfflineCalendarClient)) {
      setOpening(null);
      return;
    }
    const step = nextOpeningStep(
      opening,
      client.reminderSnapshot(),
      calendars !== null,
      timeZone,
    );
    if (step.type === "wait") return;
    if (step.type === "close") {
      // 見つからなければ、カレンダーを開いたままにする。
      setOpening(null);
      return;
    }
    if (step.type === "pull") {
      setOpening({ ...opening, pulling: true });
      void client
        .pull()
        .finally(() =>
          setOpening((current) =>
            current?.eventId === opening.eventId
              ? { ...current, pulling: false, pulled: true }
              : current,
          ),
        );
      return;
    }
    setSelected(null);
    setDate(step.day);
    setOpening({
      ...opening,
      located: true,
      day: step.day,
      masterId: step.masterId,
    });
  }, [opening, client, calendars, data, timeZone]);

  /** 作ったカレンダーなどを、SSE を待たずに取り込む。 */
  const pullNow = useCallback(() => {
    if (client instanceof OfflineCalendarClient) void client.pull();
  }, [client]);

  const calendarIndex = useMemo(() => {
    const map = new Map<string, { calendar: Calendar; index: number }>();
    for (const [index, calendar] of (shownCalendars ?? []).entries()) {
      map.set(calendar.id, { calendar, index });
    }
    return map;
  }, [shownCalendars]);
  // 誕生日・祝日のカレンダーは 1 つずつにまとめて出す (色もまとめた先の 1 色)。
  const merged = useMemo(
    () => mergeCalendars(shownCalendars ?? []),
    [shownCalendars],
  );
  const colorOf = useCallback(
    (calendar: Calendar) => {
      const target = mergeColorSource(calendar, merged);
      return calendarColor(
        target,
        calendarIndex.get(target.id)?.index ?? 0,
        (accountId) => accountColorHex(accounts, accountId),
      );
    },
    [calendarIndex, merged, accounts],
  );
  const groups = useMemo(
    () =>
      groupCalendars(shownCalendars ?? [], accounts, {
        // 一覧を取得できなかったときだけ、名前の分からないアカウントのまとまりを出す。
        unknownAccounts: accountsFailed,
        order: sidebarOrder,
      }),
    [shownCalendars, accounts, accountsFailed, sidebarOrder],
  );
  /** 検索欄の calendar: の候補 (サイドバーと同じまとまりのカレンダーの名前)。 */
  const calendarNameOptions = useCallback(
    (text: string) => calendarNameSuggestions(groups, text),
    [groups],
  );
  // 書き込めるカレンダー。サイドバーと同じ順 (アカウントの並び → アカウントの中の並び) にし、
  // 予定を作るときの既定 (先頭) や選択肢の順を、サイドバーで並び替えた順に合わせる。
  const writable = useMemo(
    () =>
      inSidebarOrder(
        (calendars ?? []).filter((calendar) => !calendar.readOnly),
        groups,
      ),
    [calendars, groups],
  );

  const eventsById = useMemo(
    () => new Map((data?.events ?? []).map((event) => [event.id, event])),
    [data],
  );
  // アカウントの色で出すカレンダー (色を選んでいない既定のカレンダー) があれば、アカウントの
  // 一覧が分かるまで予定を描かない (仮の色で描いてから色が変わり、ちらつくため。サイドバーと同じ)。
  const colorsReady =
    loadedAccounts !== null ||
    accountsFailed ||
    !(calendars ?? []).some(
      (calendar) =>
        calendar.accountDefault && !calendar.colorCustom && calendar.accountId,
    );
  // ホーム画面のウィジェット (Android) を、この端末での表示 / 非表示と色に合わせる。
  useEffect(() => {
    if (shownCalendars === null || !colorsReady) return;
    void publishWidgetCalendars(
      shownCalendars.map((calendar) => ({
        id: calendar.id,
        visible: calendar.visible,
        color: colorOf(calendar),
      })),
    );
  }, [shownCalendars, colorsReady, colorOf]);

  /** 読んだ期間の予定を、描く予定 (色付き、隠したカレンダーを除く) にする。 */
  const toItems = useCallback(
    (range: EventRange | null): DisplayItem[] => {
      if (!range || !colorsReady) return [];
      const events = new Map(range.events.map((event) => [event.id, event]));
      const result: DisplayItem[] = [];
      for (const occurrence of range.occurrences) {
        const event = events.get(occurrence.eventId);
        const master = events.get(occurrence.masterId);
        if (!event) continue;
        const entry = calendarIndex.get(event.calendarId);
        if (entry && !entry.calendar.visible) continue;
        const local = toLocal(occurrence, timeZone);
        if (!local) continue;
        result.push({
          key: `${occurrence.eventId}:${occurrence.recurrenceId ?? ""}`,
          local,
          event,
          color: entry ? colorOf(entry.calendar) : calendarColor(undefined, 0),
          pending: event.attendees.some(
            (attendee) => attendee.self && attendee.status === "needs_action",
          ),
          declined: event.attendees.some(
            (attendee) => attendee.self && attendee.status === "declined",
          ),
          repeating:
            occurrence.recurrenceId !== null &&
            Boolean(master?.rrule || master?.rdates.length),
          readOnly: entry?.calendar.readOnly ?? true,
        });
      }
      // 複数のサービスにある同じ誕生日・祝日は 1 つにする。
      return dedupeMerged(result, (item) => {
        const calendar = calendarIndex.get(item.event.calendarId)?.calendar;
        return {
          kind: calendar ? mergeKindOf(calendar) : null,
          title: itemTitle(item),
          day: item.local.firstDay.toString(),
        };
      });
    },
    [colorsReady, calendarIndex, timeZone, colorOf],
  );
  const items = useMemo(() => toItems(data), [toItems, data]);
  const miniDots = useMemo(
    () => dayDots(toItems(miniData)),
    [toItems, miniData],
  );

  // 予定のドラッグ (日時の変更)。動かしている間と、繰り返しの予定の範囲を選ぶまでは、動かした先に描く。
  const [heldMove, setHeldMove] = useState<DragPreview | null>(null);
  // 招待された予定は日時を変えられない (返事と通知だけ)。
  const canMove = (item: DisplayItem) =>
    !item.readOnly &&
    item.event.status !== "cancelled" &&
    inviteRole(item.event) !== "attendee";
  const drag = useEventDrag({
    findItem: (key) => items.find((item) => item.key === key),
    canMove,
    timeZone,
    onDrop: (item, local) => moveItem(item, local, null),
  });
  const movePreview = drag.preview ?? heldMove;
  const shownItems = useMemo(
    () =>
      movePreview
        ? items.map((item) =>
            item.key === movePreview.key
              ? { ...item, local: movePreview.local }
              : item,
          )
        : items,
    [items, movePreview],
  );
  const movingKey = drag.heldKey ?? heldMove?.key ?? null;

  // 移った日の回が表示に出たら、詳細を開く。
  useEffect(() => {
    if (!opening?.located || !opening.day || !data) return;
    if (
      Temporal.PlainDate.compare(opening.day, range.from) < 0 ||
      Temporal.PlainDate.compare(opening.day, range.to) >= 0
    ) {
      return;
    }
    const item = findOpeningItem(opening, items);
    setOpening(null);
    if (window.location.pathname.startsWith("/calendar/events/")) {
      window.history.replaceState(
        window.history.state,
        "",
        buildCalendarRoute(shownView, opening.day),
      );
    }
    const anchor = openAnchorRef.current;
    if (item && anchor) setSelected({ item, anchor });
  }, [opening, data, items, range, shownView]);

  const holidaySettings = useHolidaySettings();
  useEffect(() => {
    void refreshHolidaySettings();
  }, []);
  const holidays = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      const calendar = calendarIndex.get(item.event.calendarId)?.calendar;
      // 休日の色にするのは、いちばん上の国や地域の祝日だけ。
      if (!calendar || !colorsDaysAsHoliday(calendar, holidaySettings))
        continue;
      // 行事 (大晦日など) は休日ではないので、色を変えない。
      if (isHolidayObservance(item.event)) continue;
      for (
        let day = item.local.firstDay;
        Temporal.PlainDate.compare(day, item.local.lastDay) <= 0;
        day = day.add({ days: 1 })
      ) {
        set.add(day.toString());
      }
    }
    return set;
  }, [items, calendarIndex, holidaySettings]);
  const busyDays = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) set.add(item.local.firstDay.toString());
    return set;
  }, [items]);

  /**
   * その日 (と表示) へ移る。animate が true なら、前後の向きに合わせて中身をずらしながら入れ替える
   * (指で払ったときは PeriodSwipe が動かしているので false)。
   */
  const goTo = (
    next: Temporal.PlainDate,
    nextView?: CalendarView,
    animate = true,
  ) => {
    const update = () => {
      setSelected(null);
      setDate(next);
      if (nextView) setView(nextView);
    };
    const order = Temporal.PlainDate.compare(next, date);
    if (!animate || (order === 0 && (!nextView || nextView === view))) {
      update();
      return;
    }
    // 月は縦にずらして移るので、ボタンで移るときも縦に動かす。
    const vertical = shownView === "month";
    const kind =
      nextView && nextView !== view
        ? "swap"
        : vertical
          ? order > 0
            ? "up"
            : "down"
          : order > 0
            ? "next"
            : "prev";
    withTransition(kind, update);
  };
  // 「前回の表示」のために、選んだ表示を画面の幅ごとに覚える (開いたときの既定の表示のままなら
  // 覚えない)。
  useEffect(() => {
    if (view === null) return;
    try {
      window.localStorage.setItem(lastViewKey(medium), shownView);
    } catch {
      // 保存できなくても表示はそのまま
    }
  }, [view, medium, shownView]);

  const changeView = (next: CalendarView) => {
    if (next === view) return;
    withTransition("swap", () => {
      setSelected(null);
      setView(next);
    });
  };

  const onSelect: SelectHandler = (item, anchor) => {
    setSelected({ item, anchor });
  };

  // 前回追加したカレンダーを既定にする (端末ごと)。
  const defaultCalendarId = () =>
    defaultCalendarFor(writable, readLastCalendarId());

  const openCreate = (day: Temporal.PlainDate, minutes: number | null) => {
    const calendarId = defaultCalendarId();
    if (!calendarId) {
      setAddInitialUrl(null);
      setAddOpen(true);
      return;
    }
    setSaveError(null);
    setSidebarOpen(false);
    setEditor({
      title: "予定を作成",
      item: null,
      form: newEventForm({ calendarId, date: day, minutes, timeZone }),
    });
  };
  // ウィジェットの「+」(Android) から、予定の作成を頼まれた。カレンダーの一覧が分かってから開く。
  const [newEventWanted, setNewEventWanted] = useState(false);
  useEffect(() => {
    const take = () => {
      if (takeNewCalendarEventRequest()) setNewEventWanted(true);
    };
    take();
    window.addEventListener(NEW_CALENDAR_EVENT, take);
    return () => window.removeEventListener(NEW_CALENDAR_EVENT, take);
  }, []);
  const openNewEventRef = useRef(() => {});
  openNewEventRef.current = () => {
    // 書きかけの予定があれば、そのままにする。
    if (editor === null) openCreate(today, nextHour(now));
  };
  const calendarsReady = calendars !== null;
  useEffect(() => {
    if (!newEventWanted || !calendarsReady) return;
    setNewEventWanted(false);
    openNewEventRef.current();
  }, [newEventWanted, calendarsReady]);

  const openEdit = (item: DisplayItem) => {
    setSelected(null);
    setSaveError(null);
    setEditor({
      title: "予定を編集",
      item,
      form: eventFormOf(item.event, item.local),
    });
  };

  // 予定をダブルクリックしたら編集画面を開く (1 回目のクリックで出た詳細の吹き出しは閉じる)。
  // 書き込めない予定は、詳細の吹き出しのまま。
  const openEditFromDoubleClick = (event: ReactMouseEvent) => {
    if (event.button !== 0 || editor !== null) return;
    const key = (event.target as Element).closest<HTMLElement>(
      "[data-calendar-item]",
    )?.dataset.calendarItem;
    const item = key ? items.find((candidate) => candidate.key === key) : null;
    if (!item || item.readOnly) return;
    event.preventDefault();
    openEdit(item);
  };

  const masterOf = (item: DisplayItem): CalendarEvent | undefined =>
    item.event.parentId ? eventsById.get(item.event.parentId) : item.event;

  /**
   * 表示中の同じ回 (原本と recurrenceId で探す)。送り終えると仮の例外の ID が
   * サーバーの ID に替わるので、開いたときの item の ID は使わない。
   */
  const currentItem = useCallback(
    (item: DisplayItem): DisplayItem | null =>
      items.find((other) => sameOccurrence(other, item)) ?? null,
    [items],
  );

  /**
   * 開いていた予定 (opened) の変更を送る。開いたときの値と比べて、変えた項目だけを送る
   * (ほかの端末の変更を上書きしない)。繰り返しの予定で範囲をまだ選んでいなければ、範囲の確認を
   * 出して false を返す。送れない値なら例外を投げる。
   */
  const applyChanges = (
    opened: DisplayItem,
    item: DisplayItem,
    form: EventForm,
    chosen: ChangeScope | null,
    via: "editor" | "drag",
  ): boolean => {
    if (!client) throw new Error("client");
    const before = eventFormOf(opened.event, opened.local);
    const formed = formChanges(form, timeZone, before);
    if (!formed) throw new Error("invalid");
    // 招待された予定は、通知と予定あり / 空きだけを送る (10 章の 2)。
    const changes =
      inviteRole(opened.event) === "attendee"
        ? attendeeEditableChanges(formed)
        : formed;
    if (Object.keys(changes).length === 0) return true;
    const recurrenceId = itemRecurrenceId(item);
    if (item.repeating && chosen === null) {
      setScope({ action: "save", form, item, via });
      return false;
    }
    if (item.repeating && chosen === "this" && recurrenceId) {
      const { recurrence: _ignored, ...rest } = changes;
      const masterId = item.event.parentId ?? item.event.id;
      client.updateOccurrence(masterId, recurrenceId, rest);
    } else if (item.repeating && chosen === "all") {
      const master = masterOf(item);
      if (!master) throw new Error("master");
      const forMaster: EventFields = { ...changes };
      if (changes.time) {
        forMaster.time = shiftMasterTime(master, item.local, changes.time);
      }
      client.updateEvent(master.id, forMaster);
    } else {
      client.updateEvent(item.event.id, changes);
    }
    return true;
  };

  /** ドラッグで動かした予定の日時を変える。 */
  const moveItem = (
    target: DisplayItem,
    local: LocalOccurrence,
    chosen: ChangeScope | null,
  ) => {
    const item = currentItem(target) ?? target;
    try {
      const form = eventFormOf(target.event, local);
      if (!applyChanges(target, item, form, chosen, "drag")) {
        // 範囲を選ぶまで、動かした先に描いておく。
        setHeldMove({ key: target.key, local, dayOnly: false });
      }
    } catch {
      showNotice("予定を変更できませんでした。もう一度お試しください。");
    }
  };

  const save = (
    form: EventForm,
    chosen: ChangeScope | null,
    moveConfirmed = false,
  ) => {
    if (!editor) return;
    if (!client) {
      setSaveError(SAVE_ERROR);
      return;
    }
    const opened = editor.item;
    const item = opened ? (currentItem(opened) ?? opened) : null;
    setSaveError(null);
    try {
      const moveTo =
        opened && item && form.calendarId !== opened.event.calendarId
          ? form.calendarId
          : null;
      if (opened && item && moveTo) {
        // 別のカレンダーへ移す。繰り返しの予定は、すべての回をまとめて移す
        // (「この回だけ」は移せないので、範囲は聞かない)。
        const from = calendarOf(opened.event.calendarId);
        const to = calendarOf(moveTo);
        if (!moveConfirmed && moveNotifiesAttendees(form, from, to)) {
          setConfirmMove({ form });
          return;
        }
        const scoped: ChangeScope | null = item.repeating ? "all" : chosen;
        if (!applyChanges(opened, item, form, scoped, "editor")) return;
        client.moveEvent(item.event.parentId ?? item.event.id, moveTo);
        writeLastCalendarId(moveTo);
        setEditor(null);
        return;
      }
      if (!opened || !item) {
        const fields = formChanges(form, timeZone, null);
        if (!fields?.time) throw new Error("invalid");
        client.createEvent({
          ...fields,
          time: fields.time,
          id: randomUuid(),
          calendarId: form.calendarId,
        });
        writeLastCalendarId(form.calendarId);
      } else if (!applyChanges(opened, item, form, chosen, "editor")) {
        return;
      }
      // 保存を待たずに閉じる (表示はその場で変わり、送信待ちから順に送られる)。
      setEditor(null);
    } catch (error) {
      setSaveError(writeFailure(error));
    }
  };

  // 削除の「元に戻す」(Mail の削除と同じトースト・時間)。
  const deleteWithUndo = useDeleteUndo();

  const remove = (target: DisplayItem, chosen: ChangeScope | null) => {
    const item = currentItem(target) ?? target;
    if (item.repeating && chosen === null) {
      setScope({ action: "delete", item });
      return;
    }
    setSelected(null);
    if (!client) {
      showNotice("削除できませんでした。もう一度お試しください。");
      return;
    }
    try {
      deleteWithUndo(
        client,
        item.repeating && chosen === "this"
          ? "この回を削除しました"
          : item.repeating && chosen === "all"
            ? "すべての回を削除しました"
            : "予定を削除しました",
        undoFailure(item, calendarOf(item.event.calendarId)),
        () => {
          if (item.repeating && chosen === "this") {
            const recurrenceId = itemRecurrenceId(item);
            const masterId = item.event.parentId ?? item.event.id;
            if (recurrenceId) client.deleteOccurrence(masterId, recurrenceId);
          } else if (item.repeating && chosen === "all") {
            client.deleteEvent(item.event.parentId ?? item.event.id);
          } else {
            client.deleteEvent(item.event.id);
          }
        },
      );
    } catch (error) {
      showNotice(
        error instanceof OfflineUnavailableError
          ? "接続していないので削除できません。"
          : "削除できませんでした。もう一度お試しください。",
      );
    }
  };

  /**
   * 削除のボタン。招待された予定は「不参加で返事をして削除」の 1 つの操作にし (10 章の 3)、
   * 参加者のいる自分の予定は、取り消しの連絡が届くことを確かめてから消す。
   */
  const requestDelete = (target: DisplayItem) => {
    const item = currentItem(target) ?? target;
    const role = inviteRole(item.event);
    const calendar = calendarIndex.get(item.event.calendarId)?.calendar;
    // 返事を送れる招待だけ「不参加にして削除」。古いサーバー (scheduling が無い) と、
    // self がアカウントの持ち主でない共有カレンダーでは、ふつうの削除にする。
    if (role === "attendee" && canRespondTo(item.event, calendar, accounts)) {
      setConfirmDelete({ item, mode: "decline" });
      return;
    }
    if (
      role === "organizer" &&
      !item.repeating &&
      calendarScheduling(calendar) !== "none" &&
      item.event.attendees.some((attendee) => !attendee.self)
    ) {
      setConfirmDelete({ item, mode: "organizer" });
      return;
    }
    remove(item, null);
  };

  /** 不参加で返事をしてから消す。返事は消す前に積む (送信待ちは返事を捨てない)。 */
  const declineAndRemove = (target: DisplayItem) => {
    const item = currentItem(target) ?? target;
    setSelected(null);
    if (!client) {
      showNotice("削除できませんでした。もう一度お試しください。");
      return;
    }
    try {
      // 返事も削除と一緒に待たせる (元に戻すと、まだ送っていない返事も取り消す)。
      deleteWithUndo(
        client,
        "不参加にして削除しました",
        "すでに不参加の返事を送ったため、元に戻せませんでした。",
        () => {
          client.respond(item.event.id, "declined");
          const recurrenceId = itemRecurrenceId(item);
          if (item.event.parentId && recurrenceId) {
            // 例外の行 (この回だけ招待が変わったもの) は、その回だけを消す。
            client.deleteOccurrence(item.event.parentId, recurrenceId);
          } else {
            client.deleteEvent(item.event.id);
          }
        },
      );
    } catch (error) {
      showNotice(
        error instanceof OfflineUnavailableError
          ? "接続していないので削除できません。"
          : "削除できませんでした。もう一度お試しください。",
      );
    }
  };

  const respond = (
    item: DisplayItem,
    status: RsvpChoice,
    options?: RespondOptions,
  ) => {
    if (!client) {
      showNotice("返事を送れませんでした。もう一度お試しください。");
      return;
    }
    try {
      client.respond((currentItem(item) ?? item).event.id, status, options);
    } catch (error) {
      showNotice(
        error instanceof OfflineUnavailableError
          ? "接続していないので返事を送れません。"
          : "返事を送れませんでした。もう一度お試しください。",
      );
    }
  };

  // 表示の切り替えは端末に覚えるだけ (lib/calendar/visibility.ts)。まとめた「誕生日」
  // 「祝日」は、中身のカレンダーをすべて同じ表示にする。
  const toggleCalendar = (calendar: Calendar) =>
    setCalendarVisibility(
      mergedMembers(calendar).map(
        (member) => [member.id, !calendar.visible] as const,
      ),
    );

  /** カレンダーの表示をまとめて変える (まとめた「誕生日」「祝日」は中身ごと)。 */
  const setCalendarsVisible = (
    targets: readonly Calendar[],
    visible: boolean,
  ) =>
    setCalendarVisibility(
      targets.flatMap((target) =>
        mergedMembers(target).map((member) => [member.id, visible] as const),
      ),
    );
  /**
   * アカウント (まとまり) の中のカレンダーを並び替えた。ids はまとまりの新しい表示順。
   * 並び順はメールのフォルダと同じく、どの端末でも同じにする (表示順 sortOrder をサーバーへ
   * 保存する)。端末の送信待ちを通すので、つながっていなくてもすぐ並びが変わり、後で送る。
   */
  const reorderCalendars = (group: readonly Calendar[], ids: string[]) => {
    try {
      for (const [id, sortOrder] of reorderChanges(group, ids)) {
        client?.updateCalendar(id, { sortOrder });
      }
    } catch {
      showNotice("並び順を保存できませんでした。");
    }
  };
  /** 並び替えたカレンダーを、既定の順 (名前の順) に戻す。 */
  const resetCalendarOrder = (group: readonly Calendar[]) => {
    try {
      for (const calendar of group) {
        if (calendar.sortOrder !== null) {
          client?.updateCalendar(calendar.id, { sortOrder: null });
        }
      }
    } catch {
      showNotice("並び順を保存できませんでした。");
    }
  };
  /** そのカレンダーだけを表示し、ほかのカレンダーを隠す。 */
  const showOnlyCalendar = (calendar: Calendar) =>
    showOnlyCalendars([calendar]);
  /** 渡したカレンダー (アカウントのカレンダーなど) だけを表示し、ほかのカレンダーを隠す。 */
  const showOnlyCalendars = (targets: readonly Calendar[]) => {
    const keep = new Set(
      targets.flatMap((target) =>
        mergedMembers(target).map((member) => member.id),
      ),
    );
    setCalendarVisibility(
      (shownCalendars ?? []).map(
        (other) => [other.id, keep.has(other.id)] as const,
      ),
    );
  };

  const addCalendar = async (input: AddCalendarInput) => {
    setAddBusy(true);
    setAddError(null);
    try {
      await (input.kind === "local"
        ? await createCalendar({
            name: input.name,
            color: input.color,
            timeZone,
          })
        : await subscribeCalendar({
            url: input.url,
            name: input.name || undefined,
            color: input.color,
            timeZone,
          }));
      setAddOpen(false);
      setAddInitialUrl(null);
      pullNow();
    } catch (error) {
      setAddError(addFailure(error));
    } finally {
      setAddBusy(false);
    }
  };

  const openAppearance = (calendar: Calendar) => {
    setSidebarOpen(false);
    setAppearanceCalendar(calendar);
  };
  const saveAppearance = (calendar: Calendar, changes: CalendarAppearance) => {
    if (Object.keys(changes).length === 0) return;
    try {
      // まとめた「誕生日」「祝日」は、中身のカレンダーをすべて同じ色にする。
      for (const member of mergedMembers(calendar)) {
        client?.updateCalendar(member.id, changes);
      }
    } catch {
      showNotice("見た目を保存できませんでした。");
    }
  };

  const openSenderSetting = (calendar: Calendar) => {
    setSidebarOpen(false);
    setSenderError(null);
    setSenderCalendar(calendar);
  };
  const saveSender = async (accountId: string | null) => {
    const target = senderCalendar;
    if (!target) return;
    setSenderBusy(true);
    setSenderError(null);
    try {
      await updateCalendar(target.id, { imipAccountId: accountId });
      setSenderCalendar(null);
      pullNow();
    } catch (error) {
      setSenderError(
        error instanceof ApiError && error.code === "receive_only"
          ? "このアカウントは受信専用のため、送信元にできません。"
          : error instanceof ApiError && error.code === "imip_unsupported"
            ? "このカレンダーでは送信元を選べません。"
            : error instanceof NetworkError
              ? "接続していないので保存できません。"
              : "保存できませんでした。もう一度お試しください。",
      );
    } finally {
      setSenderBusy(false);
    }
  };

  const refreshSubscription = async (calendar: Calendar) => {
    try {
      const next = await refreshCalendar(calendar.id);
      if (next.lastError) showNotice(next.lastError);
      else showNotice(`「${next.name}」を更新しました。`, "info");
      pullNow();
    } catch {
      showNotice("更新できませんでした。");
    }
  };

  const removeCalendar = async (calendar: Calendar) => {
    try {
      await deleteCalendar(calendar.id);
      pullNow();
    } catch {
      showNotice("削除できませんでした。");
    }
  };

  const runSearch = async (text: string) => {
    const trimmed = text.trim();
    const request = ++searchRequest.current;
    if (!trimmed) {
      setResults(null);
      return;
    }
    if (!client) return;
    try {
      // サーバーに届かなければ、client が端末の控えから探す。
      // after: などの日付は、画面で使っているタイムゾーンで区切る。
      const found = await client.search(
        trimmed,
        searchSortRef.current,
        timeZone,
      );
      if (request !== searchRequest.current) return;
      setResults(found);
      setSearchedQuery(trimmed);
      // 広い画面の検索も、戻る操作で閉じられるよう履歴に積む (スマホは開いたときに積んである)。
      pushSearchEntry();
    } catch {
      if (request !== searchRequest.current) return;
      showNotice("検索できませんでした。");
    }
  };
  const runSearchRef = useRef(runSearch);
  runSearchRef.current = runSearch;
  // 検索欄の入力が止まったら検索する (Mail と同じ)。並び順を変えたときは、すぐに探し直す。
  // 値をまだ入れていない演算子 (「title:」だけなど) は除いて探し、語が変わらなければ探し直さない。
  const searchText = completeQuery(query, calendarSearchGrammar);
  const searchedSortRef = useRef(searchSort);
  // biome-ignore lint/correctness/useExhaustiveDependencies: client は用意できたときに探し直すきっかけとして使う
  useEffect(() => {
    const sortChanged = searchedSortRef.current !== searchSort;
    searchedSortRef.current = searchSort;
    if (!searchText) {
      searchRequest.current += 1;
      return;
    }
    const timer = setTimeout(
      () => void runSearchRef.current(searchText),
      sortChanged ? 0 : SEARCH_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [searchText, searchSort, client]);
  /** 検索を開いたことを履歴に積む (戻る操作で閉じられるよう。Mail の検索画面と同じ)。 */
  const pushSearchEntry = () => {
    if (isSearchEntry()) return;
    inSearchEntryRef.current = true;
    const url = `${window.location.pathname}${window.location.search}`;
    window.history.pushState(
      { ...window.history.state, calendarSearch: true },
      "",
      url,
    );
  };
  /** スマホの検索画面を開く。 */
  const openSearch = () => {
    setSidebarOpen(false);
    setSearchOpen(true);
    pushSearchEntry();
  };
  /** 検索を閉じる。履歴に積んだ分は戻る (popstate で閉じた状態に合わせる)。 */
  const closeSearch = () => {
    setSearchOpen(false);
    setQuery("");
    setResults(null);
    setSearchedQuery("");
    if (!isSearchEntry()) return;
    window.history.back();
    // Android の WebView では戻れないことがある。そのときは、印だけ外す。
    window.setTimeout(() => {
      if (!isSearchEntry()) return;
      inSearchEntryRef.current = false;
      window.history.replaceState(
        { ...window.history.state, calendarSearch: undefined },
        "",
      );
    }, BACK_PENDING_TIMEOUT_MS);
  };
  const searchActive = searchOpen || results !== null;

  // Android の戻るボタン: 開いている検索を閉じる。引き出したサイドバーとシートは
  // lib/sheet-back.ts が先に閉じる。表示と日付の移動は戻さない。閉じるものが無ければ false。
  const appBackRef = useRef<() => boolean>(() => false);
  appBackRef.current = () => {
    if (!searchActive) return false;
    closeSearch();
    return true;
  };
  useEffect(() => setAppBackHandler(() => appBackRef.current()), []);

  // ショートカットキー (Mail と同じ): F9 でサイドバー、/ で検索。
  const { shortcuts } = usePreferences();
  const shortcutRef = useRef<(event: KeyboardEvent) => void>(() => {});
  shortcutRef.current = (event) => {
    const command = resolveShortcut(event);
    if (command !== "toggleSidebar" && command !== "search") return;
    if (isTypingTarget(event.target)) return;
    if (
      document.querySelector(
        '[role="dialog"], [role="alertdialog"], [role="menu"]',
      )
    ) {
      return;
    }
    event.preventDefault();
    if (command === "toggleSidebar") {
      toggleSidebar();
      return;
    }
    if (!medium) {
      if (!searchOpen) openSearch();
      return;
    }
    const input = document.getElementById(SEARCH_INPUT_ID);
    if (input instanceof HTMLInputElement) {
      input.focus();
      input.select();
    }
  };
  useEffect(() => {
    if (!shortcuts) return;
    const onKeyDown = (event: KeyboardEvent) => shortcutRef.current(event);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [shortcuts]);

  // 開いている詳細は、表示中の同じ回に持ち直す (送り終えて ID が替わっても閉じない。
  // 予定が消えたら閉じる)。
  const selectedItem = selected
    ? (currentItem(selected.item) ?? (data ? null : selected.item))
    : null;
  useEffect(() => {
    if (selected && !selectedItem) setSelected(null);
  }, [selected, selectedItem]);
  // queue が変わると client の中身も変わるので、描画ごとに数え直す (件数は少ない)。
  const selectedPending =
    selectedItem && client
      ? pendingState(pendingOf(client, selectedItem))
      : null;

  const calendarOf = useCallback(
    (id: string | null) => (id ? calendarIndex.get(id)?.calendar : undefined),
    [calendarIndex],
  );
  const syncStatus = calendarSyncStatus({
    online,
    // 「元に戻す」を受け付けている間の削除は、まだ送信待ちに数えない (Mail と同じ)。
    pending: queue.filter((op) => op.state === "pending" && !isHeld(op)).length,
    loaded: calendars !== null,
  });

  const resolveConflict = async (
    item: ConflictItem,
    action: ConflictAction,
  ) => {
    if (!client) return;
    setConflictBusy({ id: item.id, action });
    try {
      await client.resolveConflict(item.id, action);
    } catch (error) {
      showNotice(
        error instanceof NetworkError ||
          error instanceof OfflineUnavailableError
          ? "接続していないので、いまは操作できません。接続してからもう一度お試しください。"
          : error instanceof ApiError && error.code === "not_resendable"
            ? "このメールはもう送り直せません (予定が変わったか、送る相手が変わっています)。閉じてください。"
            : error instanceof ApiError && error.code === "invite_limit"
              ? "招待メールの送信数が上限に達しました。しばらくしてからもう一度お試しください。"
              : "操作できませんでした。もう一度お試しください。",
      );
    } finally {
      setConflictBusy(null);
    }
  };
  const resolveRef = useRef(resolveConflict);
  resolveRef.current = resolveConflict;
  const calendarOfRef = useRef(calendarOf);
  calendarOfRef.current = calendarOf;

  // 新しく届いた競合は、1 件につき 1 回だけトーストで知らせる
  // (開いたときに既にあったものは、一覧の件数だけで知らせる)。
  const seenConflicts = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (calendars === null) return;
    const seen = seenConflicts.current;
    if (!seen) {
      seenConflicts.current = new Set(conflicts.map((item) => item.id));
      return;
    }
    const fresh = conflicts.filter((item) => !seen.has(item.id));
    for (const item of fresh) seen.add(item.id);
    if (fresh.length === 0) return;
    const options = {
      id: CONFLICT_TOAST,
      duration: NOTICE_MS,
      closeButton: true,
    };
    const first = fresh[0];
    const primary = first?.actions.find((action) => action !== "dismiss");
    if (fresh.length === 1 && first && primary) {
      toast(conflictMessage(first, calendarOfRef.current(first.calendarId)), {
        ...options,
        action: {
          label: conflictActionLabel(first, primary),
          onClick: () => void resolveRef.current(first, primary),
        },
      });
    } else {
      toast(conflictSummary(fresh.length), {
        ...options,
        action: { label: "確認する", onClick: () => setConflictsOpen(true) },
      });
    }
  }, [conflicts, calendars]);
  const selectedCalendar = selectedItem
    ? calendarIndex.get(selectedItem.event.calendarId)?.calendar
    : undefined;
  const selectedAccount = selectedCalendar?.accountId
    ? accounts.find((account) => account.id === selectedCalendar.accountId)
    : undefined;

  const views = medium ? DESKTOP_VIEWS : MOBILE_VIEWS;
  const showSidebar = medium && sidebarShown;

  const content = results ? (
    <SearchResults
      query={searchedQuery}
      events={results}
      calendars={calendarIndex}
      colorOf={colorOf}
      timeZone={timeZone}
      sort={searchSort}
      onSort={(key) =>
        setSearchSort((current) => nextEventSearchSort(current, key))
      }
      onOpen={(event, day) => {
        // 検索結果から開いたら、その検索を「最近の検索」に残す (Mail と同じ)。
        rememberSearch(searchedQuery, calendarSearchGrammar);
        closeSearch();
        goTo(day, "day");
        void event;
      }}
    />
  ) : shownView === "month" ? (
    medium ? (
      // 月は、スマホと同じく縦にずらして前後の月へ移る (指で払う、ホイール、タッチパッド)。
      <MonthGrid
        month={date.with({ day: 1 })}
        items={shownItems}
        movingKey={movingKey}
        today={today}
        holidays={holidays}
        selectedKey={selectedItem?.key ?? null}
        onSelect={onSelect}
        onSelectDay={(day) => goTo(day, "day")}
        onShiftMonth={(direction) =>
          goTo(shiftDate("month", date, direction), undefined, false)
        }
      />
    ) : (
      <MobileMonth
        month={date.with({ day: 1 })}
        selected={date}
        items={shownItems}
        movingKey={movingKey}
        today={today}
        holidays={holidays}
        selectedKey={selectedItem?.key ?? null}
        onSelect={onSelect}
        onSelectDay={(day) =>
          day.month === date.month ? setDate(day) : goTo(day)
        }
        // 一覧を払って移るときは、枠が自分で動かしているので、画面の切り替えの動きは付けない。
        onShiftDay={(day) =>
          day.month === date.month ? setDate(day) : goTo(day, undefined, false)
        }
        onShiftMonth={(direction) =>
          goTo(shiftDate("month", date, direction), undefined, false)
        }
      />
    )
  ) : shownView === "agenda" ? (
    // 一覧は縦にスクロールし続けられる (端に近づいたら前後の期間を足す)。
    <AgendaScroller
      from={dataRange.from}
      to={dataRange.to}
      canExtend={{
        before: extra.before < AGENDA_MAX_EXTRA,
        after: extra.after < AGENDA_MAX_EXTRA,
      }}
      onExtend={extendAgenda}
    >
      <AgendaList
        compact={!medium}
        items={items}
        from={dataRange.from}
        to={dataRange.to}
        today={today}
        holidays={holidays}
        selectedKey={selectedItem?.key ?? null}
        onSelect={onSelect}
      />
    </AgendaScroller>
  ) : shownView === "year" ? (
    // 年も、横に払って前後の年へ移る (縦にスクロールしない高さなら、縦のホイールでも移る)。
    <PeriodSwipe
      axis="x"
      crossWheel
      className="flex-1"
      resetKey={`year:${date.year}`}
      onShift={(direction) =>
        goTo(shiftDate("year", date, direction), undefined, false)
      }
    >
      <YearView
        year={date.with({ month: 1, day: 1 })}
        today={today}
        holidays={holidays}
        busyDays={busyDays}
        compact={!medium}
        pad
        onSelectDay={(day) => goTo(day, "day")}
        onSelectMonth={(month) => goTo(month, "month")}
      />
    </PeriodSwipe>
  ) : (
    // 日・3 日・週は、横に払って前後の期間へ移る。
    <PeriodSwipe
      axis="x"
      className="flex-1"
      resetKey={`${shownView}:${date.toString()}`}
      onShift={(direction) =>
        goTo(shiftDate(shownView, date, direction), undefined, false)
      }
    >
      <TimeGrid
        days={daysBetween(dataRange.from, dataRange.to)}
        pad={pad}
        items={shownItems}
        movingKey={movingKey}
        canMove={canMove}
        timeZone={timeZone}
        today={today}
        now={now}
        holidays={holidays}
        selectedKey={selectedItem?.key ?? null}
        compact={!medium}
        dayHeader={!(medium && shownView === "day")}
        onSelect={onSelect}
        onCreateAt={(day, minutes) => openCreate(day, minutes)}
        onSelectDay={(day) => goTo(day, "day")}
      />
    </PeriodSwipe>
  );

  const sidebar = (
    <CalendarSidebar
      user={user}
      groups={groups}
      loading={
        shownCalendars === null || (loadedAccounts === null && !accountsFailed)
      }
      colorOf={colorOf}
      today={today}
      selected={date}
      selectedRange={range}
      dots={miniDots}
      onMiniMonthChange={setMiniMonth}
      canCreate={calendars !== null}
      online={online}
      syncStatus={syncStatus}
      onSelectDate={(day) => {
        setSidebarOpen(false);
        goTo(day);
      }}
      onCreateEvent={() => openCreate(date, nextHour(now))}
      onToggleCalendar={toggleCalendar}
      onShowOnly={showOnlyCalendar}
      onShowOnlyGroup={showOnlyCalendars}
      onSetVisible={setCalendarsVisible}
      onReorder={reorderCalendars}
      onResetOrder={resetCalendarOrder}
      onAddCalendar={() => {
        setSidebarOpen(false);
        setAddError(null);
        setAddInitialUrl(null);
        setAddOpen(true);
      }}
      onAddAccount={() => {
        setSidebarOpen(false);
        setAccountAddOpen(true);
      }}
      onRefreshCalendar={(calendar) => void refreshSubscription(calendar)}
      onRemoveCalendar={(calendar) => setRemoving(calendar)}
      onChooseSender={openSenderSetting}
      onEditAppearance={openAppearance}
      onOpenSettings={() => {
        setSidebarOpen(false);
        openSettings();
      }}
      onToggleSidebar={medium ? toggleSidebar : null}
      onNavigate={() => setSidebarOpen(false)}
    />
  );

  // ヘッダーに出す期間の見出し。広い画面は「2026年12月」「2026年第49週 (11月〜12月)」など、
  // 狭い画面は「12月」など。
  const weekTitle = weekTitleParts(date);
  const periodTitle = medium
    ? shownView === "week"
      ? `${weekTitle.week} (${weekTitle.months})`
      : shownView === "agenda" && agendaMonth
        ? viewTitle("month", agendaMonth, today, dateStyle)
        : viewTitle(shownView, date, today, dateStyle)
    : shownView === "year"
      ? viewTitle("year", date)
      : shortMonthTitle(
          shownView === "agenda" && agendaMonth
            ? agendaMonth
            : shownView === "month"
              ? date
              : range.from,
          today,
        );
  // タブの題名も、ヘッダーの期間の見出しにする (予定のダイアログや検索の間も変えない)。
  usePageTitle(periodTitle);

  return (
    // はみ出しは overflow-clip で切る。overflow-hidden だと、拡大して中身が幅に収まらないとき
    // フォーカスなどで横にずれ、サイドバー (ロゴ) の左側が見切れる。
    <div className="flex h-[calc(100dvh-var(--titlebar-height))] shrink-0 overflow-clip">
      {/* 狭い画面では、サイドバーを左から重ねて出す (Mail と同じ作り)。 */}
      {/* 閉じている間も置いておく (スワイプで開く途中に、開き具合に合わせて暗くするため)。 */}
      <button
        ref={backdropRef}
        type="button"
        aria-label="メニューを閉じる"
        tabIndex={sidebarOpen ? 0 : -1}
        onClick={() => setSidebarOpen(false)}
        className={cn(
          "fixed inset-0 top-(--titlebar-height) z-30 bg-black/30 md:hidden",
          !sidebarOpen && "hidden",
        )}
      />
      <aside
        ref={asideRef}
        id="calendar-sidebar"
        className={cn(
          "fixed inset-y-0 top-(--titlebar-height) left-0 z-40 w-72 max-w-[85vw] transition-transform duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] md:translate-x-0",
          // 広い画面で閉じたときは、帯を残さずに消す (ハンバーガーはヘッダーの左端に出す)。
          sidebarShown
            ? "md:static md:z-auto md:w-(--sidebar-width) md:[view-transition-name:app-sidebar]"
            : "md:hidden",
          sidebarOpen
            ? "translate-x-0"
            : "invisible -translate-x-full md:visible",
        )}
      >
        {/* 広い画面で閉じている間は、下の左端の枠から出す (同じものを 2 つ描かない)。 */}
        <div className="h-full border-r">
          {medium && !sidebarShown ? null : sidebar}
        </div>
      </aside>
      {medium && !sidebarShown && (
        // 左端の細い枠。カーソルを寄せるとサイドバーを重ねて出し、離れると戻す
        // (Mail の折りたたんだサイドバーと同じ動き。useSidebarPeek)。
        <aside
          ref={peekRef}
          aria-label="サイドバー"
          className={cn(
            "fixed inset-y-0 top-(--titlebar-height) left-0 z-40 hidden md:block",
            sidebarPeek ? "w-(--sidebar-width)" : "w-2",
          )}
        >
          <div
            inert={!sidebarPeek}
            className={cn(
              "absolute inset-y-0 left-0 w-(--sidebar-width) border-r bg-sidebar shadow-xl transition-[opacity,translate,visibility] duration-150",
              !sidebarPeek &&
                "pointer-events-none invisible -translate-x-2 opacity-0",
            )}
          >
            {sidebar}
          </div>
        </aside>
      )}
      {/* @container/pane: 検索欄の幅を、Mail と同じく置き場所の幅で決める (狭いと虫めがねだけ)。 */}
      {/* data-sidebar-resize: サイドバーの開閉の間、幅を少しずつ変える (globals.css)。 */}
      <main
        data-sidebar-resize=""
        onDoubleClick={openEditFromDoubleClick}
        className="@container/pane relative flex min-w-0 flex-1 flex-col [view-transition-name:app-main]"
      >
        <span
          ref={openAnchorRef}
          aria-hidden="true"
          className="pointer-events-none absolute top-1/4 left-1/3 size-0"
        />
        {medium ? (
          <header
            data-titlebar=""
            className="flex h-14 shrink-0 items-center gap-2 border-b px-4"
          >
            {!showSidebar && (
              // Mail の折りたたんだサイドバーの帯のハンバーガーと同じ位置 (x8) と大きさ。
              <ToolbarButton
                label="サイドバーを開く"
                shortcut={SIDEBAR_FOLD_KEY_LABEL}
                aria-controls="calendar-sidebar"
                aria-expanded={false}
                // 開閉の間、サイドバーの中のハンバーガーと同じものとしてその場に留める (globals.css)。
                className="-ml-2 [view-transition-name:calendar-menu-button]"
                onClick={toggleSidebar}
              >
                <MenuIcon />
              </ToolbarButton>
            )}
            {!showSidebar && (
              // サイドバーを折りたたんでいる間は、サイドバーの「予定を作成」の代わりにここへ置く。
              <Button
                size="sm"
                disabled={calendars === null}
                onClick={() => openCreate(date, nextHour(now))}
              >
                <PlusIcon />
                作成
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => goTo(today)}>
              今日
            </Button>
            <ToolbarButton
              label="前へ"
              onClick={() => goTo(shiftDate(shownView, date, -1))}
            >
              <ChevronLeftIcon />
            </ToolbarButton>
            <ToolbarButton
              label="次へ"
              onClick={() => goTo(shiftDate(shownView, date, 1))}
            >
              <ChevronRightIcon />
            </ToolbarButton>
            {!results && shownView === "week" ? (
              // 週は「2026年第49週 (11月〜12月)」。収まらなければ 2 行にする。
              <WeekTitle className="ml-1" {...weekTitle} />
            ) : (
              <h1
                data-search-fill=""
                className="ml-1 min-w-0 shrink font-semibold text-lg"
              >
                {/* 予定一覧は、スクロールして見ている月が変わると、文字を上下にずらして入れ替える。 */}
                <RollingText
                  key={results ? "search" : shownView}
                  text={results ? "検索結果" : periodTitle}
                  order={agendaMonth?.toString() ?? ""}
                  roll={!results && shownView === "agenda"}
                />
              </h1>
            )}
            <div className="ml-auto flex shrink-0 items-center gap-2">
              {!showSidebar && (
                <SyncIndicator status={syncStatus} short className="shrink-0" />
              )}
              <ConflictsButton
                count={conflicts.length}
                compact={!wide}
                onClick={() => setConflictsOpen(true)}
              />
              <SegmentedControl
                label="表示"
                items={views}
                value={results ? null : shownView}
                onChange={(next) => {
                  if (results) closeSearch();
                  changeView(next);
                }}
              />
              {/* 検索欄は Mail と同じく右端。フォーカスすると左へ広がり、表示の切り替えに重なる。 */}
              <SearchBox
                key="popup"
                variant="popup"
                grammar={calendarSearchGrammar}
                inputId={SEARCH_INPUT_ID}
                nameSuggestions={calendarNameOptions}
                placeholder="検索"
                value={{ text: query }}
                onChange={({ text }) => {
                  setQuery(text);
                  if (!text && results) closeSearch();
                }}
                onSubmit={(text) => {
                  setQuery(text);
                  void runSearch(completeQuery(text, calendarSearchGrammar));
                }}
              />
            </div>
          </header>
        ) : searchOpen ? (
          // スマホの検索画面。アプリバーを検索欄にする (Mail と同じ)。
          <header
            data-titlebar=""
            className="flex h-14 shrink-0 items-center border-b px-4"
          >
            <SearchBox
              key="screen"
              variant="screen"
              grammar={calendarSearchGrammar}
              inputId={SEARCH_INPUT_ID}
              nameSuggestions={calendarNameOptions}
              placeholder="予定を検索"
              autoFocus
              value={{ text: query }}
              onChange={({ text }) => {
                setQuery(text);
                if (!text) setResults(null);
              }}
              onSubmit={(text) => {
                setQuery(text);
                void runSearch(completeQuery(text, calendarSearchGrammar));
              }}
              onClose={closeSearch}
              className="h-full flex-1"
            />
          </header>
        ) : (
          <header
            data-titlebar=""
            className="flex h-14 shrink-0 items-center gap-2 border-b px-4"
          >
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="メニューを開く"
              aria-controls="calendar-sidebar"
              aria-expanded={sidebarOpen}
              onClick={() => setSidebarOpen(true)}
              className="-ml-2 pointer-coarse:-ml-2.5"
            >
              <MenuIcon />
            </Button>
            <h1 className="min-w-0 shrink font-semibold text-lg">
              <RollingText
                key={shownView}
                text={periodTitle}
                order={agendaMonth?.toString() ?? ""}
                roll={shownView === "agenda"}
              />
            </h1>
            <div className="min-w-0 flex-1" />
            <SyncIndicator status={syncStatus} short className="shrink-0" />
            <ConflictsButton
              count={conflicts.length}
              compact
              onClick={() => setConflictsOpen(true)}
            />
            <ToolbarButton label="予定を検索" shortcut="/" onClick={openSearch}>
              <SearchIcon />
            </ToolbarButton>
            {/* 今日の日付を出した枠付きのボタン。大きさと角は Mail のアイコンボタン (40×40) と同じ。 */}
            <ToolbarButton
              label="今日へ"
              variant="outline"
              className="font-semibold text-xs"
              onClick={() => goTo(today)}
            >
              {today.day}
            </ToolbarButton>
            {/* 表示の切り替えは「…」のメニュー (スマホ幅では下から出るシート)。 */}
            <CalendarViewMenu
              views={views}
              value={shownView}
              onChange={changeView}
            />
          </header>
        )}
        {results ? (
          <div className={cn(CONTENT_BOX, "animate-in fade-in-0 duration-150")}>
            {content}
          </div>
        ) : (
          // 右クリック (スマホは長押し) のメニュー。予定の上では予定の操作、空いている所ではその日の操作。
          <CalendarContextMenu
            findItem={(key) => items.find((item) => item.key === key)}
            canRespond={(item) =>
              !item.readOnly &&
              item.event.status !== "cancelled" &&
              canRespondTo(
                item.event,
                calendarIndex.get(item.event.calendarId)?.calendar,
                accounts,
              )
            }
            onOpen={onSelect}
            onEdit={openEdit}
            onDelete={requestDelete}
            onRespond={respond}
            onCreate={openCreate}
            onShowDay={shownView === "day" ? null : (day) => goTo(day, "day")}
            onHold={drag.hold}
          >
            <div className={CONTENT_BOX} {...drag.rootProps}>
              {content}
            </div>
          </CalendarContextMenu>
        )}
        {!medium && (
          <Button
            aria-label="予定を作成"
            // Mail の「作成」ボタンと同じ形と大きさ (タッチの端末では高さ 44px)。
            className="absolute right-4 bottom-4 z-10 h-14 gap-2 rounded-2xl px-5 text-base shadow-lg [&_svg]:size-5"
            onClick={() => openCreate(date, nextHour(now))}
          >
            <PlusIcon />
            作成
          </Button>
        )}
        {/* 指で月の表示の日へ動かしている間は、指の上に予定の名前を出す (指で隠れないように)。 */}
        {drag.ghost && (
          <div
            className="pointer-events-none fixed z-[80] max-w-48 -translate-x-1/2 -translate-y-full truncate rounded-md px-2 py-1 font-medium text-white text-xs shadow-lg"
            style={{
              left: drag.ghost.x,
              top: drag.ghost.y - 28,
              background: drag.ghost.item.color,
            }}
          >
            {itemTitle(drag.ghost.item)}
          </div>
        )}
      </main>

      <EventDetail
        item={selectedItem}
        anchor={selected?.anchor ?? null}
        calendar={selectedCalendar}
        calendarLabel={[selectedCalendar?.name, selectedAccount?.email]
          .filter(Boolean)
          .join(" · ")}
        pending={selectedPending}
        offline={!online}
        onShowConflicts={() => {
          setSelected(null);
          setConflictsOpen(true);
        }}
        onEdit={
          selectedItem && !selectedItem.readOnly
            ? () => openEdit(selectedItem)
            : null
        }
        onDelete={
          selectedItem && !selectedItem.readOnly
            ? () => requestDelete(selectedItem)
            : null
        }
        onRespond={
          selectedItem && !selectedItem.readOnly
            ? (status, options) => respond(selectedItem, status, options)
            : null
        }
        accounts={accounts}
        onClose={() => setSelected(null)}
      />
      <EventEditor
        open={editor !== null}
        title={editor?.title ?? ""}
        initial={editor?.form ?? null}
        existing={Boolean(editor?.item)}
        role={editor?.item ? inviteRole(editor.item.event) : "organizer"}
        online={online}
        organizer={editor?.item?.event.organizer ?? null}
        accounts={accounts}
        onChooseSender={online ? openSenderSetting : null}
        calendars={
          editor?.item && inviteRole(editor.item.event) !== "organizer"
            ? // 招待された予定は、別のカレンダーへ移せない (作り直すと自分が主催者になる)。
              writable.filter(
                (calendar) => calendar.id === editor.form.calendarId,
              )
            : writable
        }
        originalCalendarId={editor?.item?.event.calendarId ?? null}
        repeating={editor?.item?.repeating ?? false}
        colorOf={colorOf}
        timeZone={timeZone}
        busy={false}
        error={saveError}
        onSave={(form) => save(form, null)}
        onClose={() => setEditor(null)}
      />
      <AlertDialog
        open={confirmMove !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmMove(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>別のカレンダーへ移しますか?</AlertDialogTitle>
            <AlertDialogDescription>
              移動先で予定を作り直すため、参加者に取り消しと新しい招待が届きます。参加者の出欠の返事もやり直しになります。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>キャンセル</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const target = confirmMove;
                setConfirmMove(null);
                if (target) save(target.form, null, true);
              }}
            >
              移す
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <ScopeDialog
        action={scope?.action ?? null}
        note={
          scope
            ? scopeNote(scope, calendarOf(scope.item.event.calendarId))
            : null
        }
        onChoose={(chosen) => {
          const current = scope;
          setScope(null);
          if (!current) return;
          if (current.action === "save" && current.via === "drag") {
            setHeldMove(null);
            try {
              applyChanges(
                current.item,
                current.item,
                current.form,
                chosen,
                "drag",
              );
            } catch {
              showNotice(
                "予定を変更できませんでした。もう一度お試しください。",
              );
            }
          } else if (current.action === "save") save(current.form, chosen);
          else remove(current.item, chosen);
        }}
        onCancel={() => {
          setScope(null);
          setHeldMove(null);
        }}
      />
      <ConflictList
        open={conflictsOpen}
        items={conflicts}
        calendarOf={calendarOf}
        colorOf={colorOf}
        eventOf={(id) => (id ? eventsById.get(id) : undefined)}
        timeZone={timeZone}
        busy={conflictBusy}
        onAction={(item, action) => void resolveConflict(item, action)}
        onClose={() => setConflictsOpen(false)}
      />
      <CalendarAppearanceDialog
        calendar={appearanceCalendar}
        color={appearanceCalendar ? colorOf(appearanceCalendar) : "#737373"}
        accountDefault={appearanceCalendar?.accountDefault === true}
        onSave={saveAppearance}
        onClose={() => setAppearanceCalendar(null)}
      />
      <ImipSenderDialog
        calendar={senderCalendar}
        accounts={accounts}
        busy={senderBusy}
        error={senderError}
        onSave={(accountId) => void saveSender(accountId)}
        onOpenSettings={() => {
          setSenderCalendar(null);
          openSettings({ group: "common", page: "accounts" });
        }}
        onClose={() => setSenderCalendar(null)}
      />
      <AddCalendarDialog
        open={addOpen}
        initialUrl={addInitialUrl}
        busy={addBusy}
        error={addError}
        onCreate={(input) => void addCalendar(input)}
        onClose={() => {
          setAddOpen(false);
          setAddInitialUrl(null);
        }}
        onAddAccount={() => {
          setAddOpen(false);
          setAddInitialUrl(null);
          setAccountAddOpen(true);
        }}
      />
      <AddAccountDialog
        open={accountAddOpen}
        onOpenChange={setAccountAddOpen}
        origin="calendar"
        onCreated={(added) => {
          showNotice(
            added.kind === "caldav" && added.merged
              ? "iCloud のメールのアカウントで、カレンダーの同期を始めました。"
              : "アカウントを追加しました。カレンダーを同期しています。",
            "info",
          );
          pullNow();
        }}
      />
      <AlertDialog
        open={confirmDelete !== null}
        onOpenChange={(next) => {
          if (!next) setConfirmDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmDelete?.mode === "decline"
                ? "不参加にして削除しますか？"
                : "予定を削除しますか？"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDelete?.mode === "decline"
                ? confirmDelete.item.event.parentId
                  ? "この回に不参加で返事をして、カレンダーから削除します。"
                  : confirmDelete.item.repeating
                    ? "すべての回に不参加で返事をして、カレンダーから削除します。"
                    : "不参加で返事をして、カレンダーから削除します。"
                : confirmDelete
                  ? cancelNote(calendarOf(confirmDelete.item.event.calendarId))
                  : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>キャンセル</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const target = confirmDelete;
                setConfirmDelete(null);
                if (!target) return;
                if (target.mode === "decline") declineAndRemove(target.item);
                else remove(target.item, null);
              }}
            >
              {confirmDelete?.mode === "decline" ? "不参加にして削除" : "削除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={removing !== null}
        onOpenChange={(next) => {
          if (!next) setRemoving(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {removing?.source === "ics"
                ? `「${removing?.name}」の購読をやめますか？`
                : `「${removing?.name}」を削除しますか？`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {removing?.source === "ics"
                ? "このカレンダーの予定が表示されなくなります。URL を登録し直せば、また表示できます。"
                : "このカレンダーの予定もすべて削除されます。元に戻せません。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>キャンセル</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const target = removing;
                setRemoving(null);
                if (target) void removeCalendar(target);
              }}
            >
              {removing?.source === "ics" ? "購読をやめる" : "削除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** 同じ回か (原本と recurrenceId で比べる)。 */
function sameOccurrence(a: DisplayItem, b: DisplayItem): boolean {
  if (a.key === b.key) return true;
  return (
    a.local.occurrence.masterId === b.local.occurrence.masterId &&
    sameRecurrenceId(
      a.local.occurrence.recurrenceId,
      b.local.occurrence.recurrenceId,
    )
  );
}

/**
 * その回に関わる送信待ち。原本への「この回だけ」の操作は、その回のものだけを数える
 * (ほかの回の変更で、すべての回に「未送信」が出ないように)。
 */
function pendingOf(client: CalendarClient, item: DisplayItem): QueuedOp[] {
  const recurrenceId = itemRecurrenceId(item);
  return client
    .pendingFor(item.event.id)
    .filter(
      (op) =>
        op.recurrenceId === null ||
        recurrenceId === null ||
        sameRecurrenceId(op.recurrenceId, recurrenceId),
    );
}

/** 繰り返しの予定を消すとき、参加者に取り消しの連絡が届くなら添える (変更の連絡は編集画面で出す)。 */
function scopeNote(
  scope: { action: "save" | "delete"; item: DisplayItem },
  calendar: Calendar | undefined,
): string | null {
  const { event } = scope.item;
  if (
    scope.action !== "delete" ||
    inviteRole(event) !== "organizer" ||
    calendarScheduling(calendar) === "none" ||
    !event.attendees.some((attendee) => !attendee.self)
  ) {
    return null;
  }
  return cancelNote(calendar);
}

/** 削除を元に戻せなかった (もう送っていた) ときの知らせ。 */
function undoFailure(
  item: DisplayItem,
  calendar: Calendar | undefined,
): string {
  const role = inviteRole(item.event);
  const notified =
    role === "organizer" &&
    calendarScheduling(calendar) !== "none" &&
    item.event.attendees.some((attendee) => !attendee.self);
  if (!notified)
    return "すでにサーバーへ反映済みのため、元に戻せませんでした。";
  return calendarScheduling(calendar) === "mail"
    ? "すでに参加者に取り消しのメールを送ったため、元に戻せませんでした。"
    : "すでに参加者に取り消しの連絡が届いているため、元に戻せませんでした。";
}

/** 参加者のいる自分の予定を消すときの注記 (Orbit が送るならメール、サービスなら連絡)。 */
function cancelNote(calendar: Calendar | undefined): string {
  return calendarScheduling(calendar) === "mail"
    ? "参加者に取り消しのメールを送ります。"
    : "参加者に取り消しの連絡が届きます。";
}

/** 書き込めなかった理由。 */
function writeFailure(error: unknown): string {
  return error instanceof OfflineUnavailableError
    ? OFFLINE_SAVE_ERROR
    : SAVE_ERROR;
}

/** 回の recurrenceId (元の開始。サーバーが返した回の値)。 */
function itemRecurrenceId(item: DisplayItem): string | null {
  return item.local.occurrence.recurrenceId;
}

/** 新しい予定の開始 (次の正時。23 時を過ぎたら 23 時)。 */
function nextHour(now: Temporal.ZonedDateTime): number {
  return Math.min(now.hour + 1, 23) * 60;
}

/** カレンダーを足せなかった理由。購読はサーバーが理由の文を返す。 */
function addFailure(error: unknown): string {
  if (error instanceof NetworkError) {
    return "サーバーに接続できませんでした。";
  }
  if (error instanceof ApiError) {
    const message = (error.body as { message?: unknown } | null)?.message;
    if (typeof message === "string") return message;
    if (error.code === "too_many_calendars") {
      return "これ以上カレンダーを追加できません。";
    }
  }
  return "追加できませんでした。もう一度お試しください。";
}

/** 前回の表示を覚えておく key。広い画面とスマホで別々。 */
function lastViewKey(medium: boolean): string {
  return `calendar.last-view.${medium ? "wide" : "narrow"}`;
}

/** カレンダーを開いたときの表示 (設定の「表示」の「開いたときの表示」)。 */
function startView(medium: boolean, setting: CalendarStartView): CalendarView {
  const chosen = medium ? setting.wide : setting.narrow;
  if (chosen !== "last") return chosen;
  const fallback: CalendarView = medium ? "week" : "3day";
  try {
    const saved = window.localStorage.getItem(lastViewKey(medium));
    const allowed = (medium ? DESKTOP_VIEWS : MOBILE_VIEWS).map(
      (option) => option.value,
    );
    return allowed.includes(saved as CalendarView)
      ? (saved as CalendarView)
      : fallback;
  } catch {
    return fallback;
  }
}
