"use client";

import type { DefaultReminder } from "@orbit/core/calendar-notifications";
import { DESKTOP_QUIET_MINUTES_OPTIONS } from "@orbit/core/desktop-presence";
import {
  type HolidayLanguage,
  type HolidayRegion,
  type HolidaySettings,
  MAX_HOLIDAY_REGIONS,
} from "@orbit/core/holiday-regions";
import type { ImageSender, RemoteImageMode } from "@orbit/core/remote-images";
import type { SenderBrandListStatus } from "@orbit/core/sender-brands";
import { cn } from "cn";
import {
  ArrowLeftIcon,
  AtSignIcon,
  BellIcon,
  BellOffIcon,
  CalendarDaysIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  Clock3Icon,
  FlagIcon,
  GlobeIcon,
  InfoIcon,
  Link2Icon,
  ListIcon,
  LogOutIcon,
  type LucideIcon,
  MailOpenIcon,
  MonitorIcon,
  MoonIcon,
  PaletteIcon,
  PanelLeftIcon,
  PointerIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  ServerIcon,
  ShieldCheckIcon,
  SignatureIcon,
  SunIcon,
  Trash2Icon,
  TypeIcon,
  UserPlusIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { calendarColor } from "@/components/calendar/colors";
import { CalendarGroupMark } from "@/components/calendar/group-mark";
import { DefaultReminderRows } from "@/components/calendar/reminder-rows";
import { Hint } from "@/components/hint";
import { AboutSettings } from "@/components/mail/about-settings";
import {
  AccountCategorySections,
  sameAccount,
} from "@/components/mail/account-category-sections";
import { AccountFeaturesSetting } from "@/components/mail/account-features-setting";
import {
  AccountServerDialog,
  canEditServer,
} from "@/components/mail/account-server-dialog";
import { ColorPicker } from "@/components/mail/color-picker";
import { DefaultAppSettings } from "@/components/mail/default-app-settings";
import { FontPicker } from "@/components/mail/font-picker";
import { IconPicker } from "@/components/mail/icon-picker";
import { LinkProfilesSettings } from "@/components/mail/link-profiles-settings";
import { SecuritySettings } from "@/components/mail/security-settings";
import { PopNotice, popDeleteOptions } from "@/components/mail/server-settings";
import {
  SharedMailboxDialog,
  sharedSentToOptions,
} from "@/components/mail/shared-mailbox-dialog";
import { SyncIndicator } from "@/components/mail/sync-indicator";
import { showNotice } from "@/components/mail/toasts";
import { useTheme } from "@/components/theme-provider";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  ACCOUNT_DOT_CLASS,
  ACCOUNT_TEXT_CLASS,
  accountColorHex,
  accountColorStyle,
} from "@/lib/account-colors";
import { type AccountIconName, AccountMark } from "@/lib/account-icons";
import {
  showsAccountPhoto,
  squarePhoto,
  useAccountPhoto,
} from "@/lib/account-photo";
import type { CalendarStartView } from "@/lib/api";
import {
  type Account,
  type ComposeFormat,
  getSenderBrandListStatus,
  getSettings,
  isReceiveOnly,
  type NotificationAction,
  oauthProviderOf,
  removeAccountPhoto,
  type SharedSentTo,
  type SwipeSettings,
  saveDesktopQuietMinutes,
  type User,
  updateAccount,
  uploadAccountPhoto,
} from "@/lib/api";
import {
  type Calendar,
  calendarNotifySupported,
  listCalendars,
} from "@/lib/calendar/api";
import { groupCalendars } from "@/lib/calendar/groups";
import {
  availableHolidayRegions,
  changeHolidaySettings,
  holidayCalendarOf,
  refreshHolidaySettings,
  selectedHolidayRegions,
  useHolidaySettings,
} from "@/lib/calendar/holiday-settings";
import {
  mergeCalendars,
  mergeColorSource,
  mergedMembers,
} from "@/lib/calendar/merged-calendars";
import {
  CalendarNotifyUnsupportedError,
  changeCalendarNotificationSettings,
  deviceCalendarEnabledFrom,
  refreshCalendarNotificationSettings,
  saveCalendarNotify,
  setDeviceCalendarNotifications,
  useCalendarNotificationSettings,
  useStoredDeviceCalendarNotifications,
} from "@/lib/calendar/notification-settings";
import {
  changeCalendarStartView,
  refreshCalendarStartView,
  useCalendarStartView,
} from "@/lib/calendar/start-view-settings";
import { htmlHasContent } from "@/lib/compose";
import {
  changeDefaultComposeFormat,
  refreshComposeFormat,
  useDefaultComposeFormat,
} from "@/lib/compose-format-settings";
import { changeDateStyle, useDateStyle } from "@/lib/date-format-settings";
import { canBecomeDefaultApp } from "@/lib/default-apps";
import { isDesktopApp } from "@/lib/desktop/app";
import type { FontKind } from "@/lib/font-kind";
import {
  DATE_FORMAT_MAX_LENGTH,
  type DateFormats,
  type DateStyle,
  formatDateWith,
  formatFullDate,
} from "@/lib/format";
import {
  refreshImageSenders,
  removeImageSender,
  useRemoteImageSettings,
} from "@/lib/image-senders";
import { isImeKey } from "@/lib/ime";
import { preloadLocalFonts, useFontListSupport } from "@/lib/local-fonts";
import { isNativeApp } from "@/lib/native/app";
import {
  changeNotificationActions,
  MAX_NOTIFICATION_ACTIONS,
  NOTIFICATION_ACTIONS,
  refreshNotificationActions,
  toggleNotificationAction,
  useNotificationActions,
} from "@/lib/notification-actions";
import type { NotificationStatus } from "@/lib/notifications";
import { PAGE_TITLE_PRIORITY, usePageTitle } from "@/lib/page-title";
import {
  BODY_FONT_SIZES,
  BODY_LINE_HEIGHTS,
  COMPOSE_PLACE_KEYS,
  type ComposeKind,
  type ComposePlace,
  cleanFontName,
  DEFAULT_PREFERENCES,
  FONT_SIZES,
  MARK_READ_DELAYS,
  type MessagePlace,
  messagePlace,
  messagePlacePatch,
  resetPreferences,
  updatePreferences,
  usePreferences,
} from "@/lib/preferences";
import { senderBrandListText } from "@/lib/sender-brand-status";
import {
  changeSenderIconGravatar,
  useSenderIconGravatar,
} from "@/lib/sender-icon-settings";
import {
  DEFAULT_SETTINGS_PAGE,
  hasSettingsDetail,
  SETTINGS_GROUPS,
  SETTINGS_PAGES,
  type SettingsGroup,
  type SettingsPageRef,
  sameSettingsPage,
} from "@/lib/settings-route";
import { useSidebarOrder } from "@/lib/sidebar-categories";
import {
  changeSwipeSettings,
  SWIPE_ACTIONS,
  useSwipeSettings,
} from "@/lib/swipe";
import type { SyncStatus } from "@/lib/sync-status";
import {
  clearWheelLog,
  setWheelLogEnabled,
  useWheelLog,
  wheelLogText,
} from "@/lib/wheel-log";

const notificationDescriptions: Record<NotificationStatus, string> = {
  unsupported: "このブラウザーでは、新着メールを通知できません。",
  off: "新着メールが届いても、通知しません。",
  blocked:
    "ブラウザーの設定で、このサイトの通知が拒否されています。通知を受け取るには、ブラウザーの設定で許可してください。",
  page: "新着メールを通知します。この画面を開いている間だけ届きます。",
  push: "新着メールを通知します。この画面を閉じていても届きます。",
};

/** スマホアプリでの説明 (許可するのはブラウザーではなく端末)。 */
const nativeNotificationDescriptions: Record<NotificationStatus, string> = {
  ...notificationDescriptions,
  unsupported:
    "このサーバー、またはこのアプリでは、新着メールの通知が設定されていません。",
  blocked:
    "端末の設定で、このアプリの通知が許可されていません。通知を受け取るには、端末の設定で許可してください。",
  push: "新着メールを通知します。アプリを閉じていても届きます。",
};

/** デスクトップ版での説明 (ウィンドウを閉じても通知領域に残って受け取る)。 */
const desktopNotificationDescriptions: Record<NotificationStatus, string> = {
  ...notificationDescriptions,
  page: "新着メールを通知します。ウィンドウを閉じていても、アプリを終了するまで届きます。",
};

const accountProblems: Partial<Record<Account["status"], string>> = {
  auth_required: "再ログインが必要です",
  error: "同期でエラーが発生しています",
  disabled: "同期を停止しています",
};

const themes = [
  { value: "light", label: "ライト", icon: SunIcon },
  { value: "dark", label: "ダーク", icon: MoonIcon },
  { value: "system", label: "システム", icon: MonitorIcon },
] as const;

const shortcuts: [keys: string, action: string][] = [
  ["J / ↓、K / ↑", "次のメール、前のメール"],
  ["U / Esc", "メールを閉じる、選択を解除"],
  ["C", "新規作成"],
  ["R、Shift+R、F", "返信、全員に返信、転送"],
  ["/", "検索"],
  ["X", "メールを選択"],
  ["M", "既読と未読を切り替え"],
  ["Shift+I、Shift+U", "既読にする、未読にする"],
  ["S", "スターを付ける、外す"],
  ["E / A", "アーカイブ"],
  ["# / Delete", "削除"],
  ["V", "移動"],
  ["Z", "直前の削除・移動を元に戻す"],
];

type PageInfo = {
  label: string;
  summary: string;
  description: string;
  icon: LucideIcon;
};

/** 設定の分類の名前。連絡先はアプリが無いのでページも無く、一覧に出さない。 */
const GROUP_LABELS: Record<SettingsGroup, string> = {
  common: "共通",
  mail: "メール",
  calendar: "カレンダー",
  contacts: "連絡先",
};

/** 設定のページの名前と説明。並びは SETTINGS_PAGES の順。 */
const PAGES: {
  [G in SettingsGroup]: Record<(typeof SETTINGS_PAGES)[G][number], PageInfo>;
} = {
  common: {
    accounts: {
      label: "アカウント",
      summary: "メールアカウントの追加、表示名、色、アイコン",
      description:
        "アカウントの追加と、アカウントごとの設定ができます。アカウントを選ぶと、表示名・色・アイコンや署名、サーバー設定を変えられます。並び順は、サイドバーでドラッグして変えられます。",
      icon: AtSignIcon,
    },
    appearance: {
      label: "外観",
      summary: "テーマ、文字の大きさ、アニメーション",
      description:
        "このページの設定は、この端末 (ブラウザー) にだけ保存されます。",
      icon: PaletteIcon,
    },
    fonts: {
      label: "フォント",
      summary: "画面とメール本文のフォント",
      description:
        "このページの設定は、この端末 (ブラウザー) にだけ保存されます。",
      icon: TypeIcon,
    },
    datetime: {
      label: "日付と時刻",
      summary: "日付と時刻の形式",
      description: "日付と時刻の表示形式を選びます。",
      icon: Clock3Icon,
    },
    notifications: {
      label: "この端末の通知",
      summary: "新着メールと予定の通知のオン・オフ",
      description:
        "通知を受け取るかどうかは、端末 (ブラウザー) ごとに切り替えます。通知する内容は、メールとカレンダーの「通知」で選べます。",
      icon: BellIcon,
    },
    links: {
      label: "リンク",
      summary: "リンクを開くブラウザーとプロファイル",
      description:
        "メール本文や予定のリンクを、アカウントごとに選んだブラウザーのプロファイルで開きます。この端末にだけ保存されます。",
      icon: Link2Icon,
    },
    security: {
      label: "ログインとセキュリティ",
      summary: "名前、メールアドレス、パスワード、2 段階認証、パスキー",
      description:
        "Orbit での名前と、ログインに使うメールアドレス、パスワード、2 段階認証、パスキーを設定します。メールアカウント (Gmail など) の設定とは別です。",
      icon: ShieldCheckIcon,
    },
    system: {
      label: "同期と端末",
      summary: "同期の状況、ログアウト、設定の初期化",
      description:
        "同期の状況の確認、ログアウト、この端末の設定の初期化ができます。",
      icon: RefreshCwIcon,
    },
    about: {
      label: "バージョン情報",
      summary: "アプリと画面の版、画面の更新",
      description:
        "アプリと画面の版、接続先のサーバーの版と更新の方針を確認します。アプリでは、アプリ本体と画面の更新もここで確認できます。",
      icon: InfoIcon,
    },
  },
  mail: {
    list: {
      label: "メール一覧",
      summary: "行の間隔、プレビュー、マーク",
      description:
        "このページの設定は、この端末 (ブラウザー) にだけ保存されます。",
      icon: ListIcon,
    },
    reading: {
      label: "メールの表示",
      summary:
        "既読のタイミング、外部の画像、差出人のアイコン、見出し、簡易返信欄、返信の引用",
      description:
        "Gravatar の利用以外の設定は、この端末 (ブラウザー) にだけ保存されます。",
      icon: MailOpenIcon,
    },
    actions: {
      label: "操作",
      summary: "スワイプ、ショートカットキー",
      description:
        "スワイプの操作以外の設定は、この端末 (ブラウザー) にだけ保存されます。",
      icon: PointerIcon,
    },
    sidebar: {
      label: "サイドバー",
      summary: "項目の並び替え、統合フォルダ",
      description: "サイドバーの項目の並び順と、統合フォルダを設定します。",
      icon: PanelLeftIcon,
    },
    signatures: {
      label: "作成と署名",
      summary:
        "メールの形式 (書式付き・テキスト)、アカウント・連絡先・会話ごとの署名",
      description: "メールの作成時の形式と、署名を設定します。",
      icon: SignatureIcon,
    },
    notifications: {
      label: "メールの通知",
      summary: "アカウントごとの通知、通知に付けるボタン",
      description:
        "新着メールを通知するアカウントと、通知に付けるボタンを選びます。この端末で通知するかどうかは、共通の「この端末の通知」で切り替えます。",
      icon: BellIcon,
    },
  },
  calendar: {
    display: {
      label: "表示",
      summary: "開いたときの表示",
      description:
        "カレンダーを開いたときの表示を選びます。「前回の表示」を選ぶと、端末ごとに前回の表示で開きます。",
      icon: CalendarDaysIcon,
    },
    holidays: {
      label: "祝日",
      summary: "祝日を表示する国や地域、祝日名の言語",
      description: "祝日を表示する国や地域と、祝日名の言語を選びます。",
      icon: FlagIcon,
    },
    notifications: {
      label: "予定の通知",
      summary: "招待と変更の通知、終日の予定、カレンダーごとの通知",
      description:
        "予定のリマインダーと招待の通知を設定します。この端末で通知するかどうかは、共通の「この端末の通知」で切り替えます。",
      icon: BellIcon,
    },
  },
  contacts: {},
};

function pageInfo(page: SettingsPageRef): PageInfo {
  return (PAGES[page.group] as Record<string, PageInfo>)[page.page] as PageInfo;
}

function pageKey(page: SettingsPageRef): string {
  return `${page.group}/${page.page}`;
}

type Props = {
  user: User;
  /** 読み込み前は null。 */
  accounts: Account[] | null;
  /** 開いているページ。null ならページを選んでいない (狭い画面では分類とページの一覧)。 */
  page: SettingsPageRef | null;
  onPageChange: (page: SettingsPageRef | null) => void;
  /** アカウントのページで詳細を開いているアカウントの ID。null なら一覧。 */
  detail: string | null;
  /** アカウントの詳細を開く (ID) か、一覧へ戻る (null)。 */
  onDetailChange: (account: string | null) => void;
  /** 設定を閉じて、開く前の画面へ戻る。 */
  onClose: () => void;
  notificationStatus: NotificationStatus;
  notificationBusy: boolean;
  onNotificationChange: (enabled: boolean) => void;
  syncStatus: SyncStatus;
  /** いまサーバーに接続している端末の数 (この端末を含む)。 */
  devices: number;
  onAdd: () => void;
  onDelete: (account: Account) => void;
  onEditSignature: (account: Account) => void;
  onReauth: (account: Account) => void;
  /** 表示名や色を変えたアカウントを、画面に反映する。 */
  onAccountUpdated: (account: Account) => void;
  onSignOut: () => void;
  /** 「サイドバーの項目と統合フォルダ」の節 (どの端末でも同じ内容になる設定)。 */
  sidebarItems: React.ReactNode;
  /** 「連絡先・会話ごとの署名」の節。 */
  signatureRules: React.ReactNode;
};

/**
 * 設定のダイアログ。共通・メール・カレンダーの分類ごとに、ページに分かれている。
 * どのアプリから開いても同じダイアログで、背後には開いた元のアプリの画面が残る。
 *
 * 広い画面では大きな中央のダイアログで、左に分類とページの一覧、右に選んだページを並べる。
 * 狭い画面 (スマホ幅) では画面いっぱいに広げ、一覧からページへ入り、見出しの「戻る」で一覧へ
 * 戻る。どちらの並びにするかはダイアログの幅で決める (コンテナクエリ) ので、表示の切り替えは
 * CSS だけで行う。
 */
export function SettingsView(props: Props) {
  const { page, onPageChange, detail, onDetailChange, accounts, onClose } =
    props;
  // 開いている間は、タブの題名を「設定 - Orbit Mail」にする (ページごとには変えない)。
  usePageTitle("設定", PAGE_TITLE_PRIORITY.dialog);
  const calendarSettings = useCalendarNotificationSettings();
  useEffect(() => {
    void refreshCalendarNotificationSettings();
  }, []);
  // カレンダーの無いサーバー (古いサーバー) では、カレンダーの分類を出さない。
  const groups = SETTINGS_GROUPS.filter(
    (group) =>
      SETTINGS_PAGES[group].length > 0 &&
      !(group === "calendar" && calendarSettings.status === "unsupported"),
  );
  const shown =
    page && groups.includes(page.group) ? page : DEFAULT_SETTINGS_PAGE;
  const current = pageInfo(shown);
  const accountProblem =
    accounts?.some((account) => accountProblems[account.status]) ?? false;
  /** 詳細を開いているアカウント。読み込み中は undefined、見つからなければ null。 */
  const detailAccount =
    detail && hasSettingsDetail(shown)
      ? accounts === null
        ? undefined
        : (accounts.find((account) => account.id === detail) ?? null)
      : null;
  // 削除したアカウント (ほかの端末で消したものも) の詳細は、一覧へ戻す。
  const missingDetail = detail !== null && detailAccount === null;
  useEffect(() => {
    if (missingDetail) onDetailChange(null);
  }, [missingDetail, onDetailChange]);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        data-settings-dialog=""
        className={cn(
          "@container flex flex-col gap-0 overflow-hidden p-0",
          // 広い画面: 大きな中央のダイアログ。
          "sm:h-[min(48rem,calc(100dvh-4rem))] sm:w-[min(68rem,calc(100vw-4rem))] sm:max-w-none",
          // スマホ幅: 画面いっぱい (以前の設定画面の狭い画面と同じ動き)。
          "max-sm:inset-0 max-sm:top-(--titlebar-height) max-sm:h-[calc(100dvh-var(--titlebar-height))] max-sm:max-h-none max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none max-sm:pt-[env(safe-area-inset-top)] max-sm:pb-[env(safe-area-inset-bottom)] max-sm:ring-0 max-sm:data-closed:zoom-out-100 max-sm:data-open:zoom-in-100",
        )}
      >
        <header
          data-titlebar=""
          className="flex h-14 shrink-0 items-center gap-2 border-b px-4"
        >
          {/* 狭い画面では常に「戻る」を出す。アカウントの詳細ではアカウントの一覧へ、ページでは
              設定の一覧へ、一覧では設定を閉じて元の画面へ戻る。 */}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={
              detailAccount
                ? "アカウントの一覧へ戻る"
                : page
                  ? "設定の一覧へ戻る"
                  : "設定を閉じる"
            }
            data-settings-back=""
            onClick={() =>
              detailAccount
                ? onDetailChange(null)
                : page
                  ? onPageChange(null)
                  : onClose()
            }
            className="-ml-2 @3xl:hidden"
          >
            <ArrowLeftIcon />
          </Button>
          <DialogTitle className="min-w-0 flex-1 truncate font-semibold text-lg leading-normal">
            <span className={cn(page && "@max-3xl:hidden")}>設定</span>
            {page && (
              <span className="@3xl:hidden">
                {detailAccount
                  ? detailAccount.displayName || detailAccount.email
                  : pageInfo(shown).label}
              </span>
            )}
          </DialogTitle>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="設定を閉じる"
            data-settings-close=""
            onClick={onClose}
            className="-mr-2"
          >
            <XIcon />
          </Button>
        </header>
        <div className="flex min-h-0 flex-1">
          <nav
            aria-label="設定のページ"
            className={cn(
              "min-h-0 w-full overflow-y-auto p-2 @3xl:w-60 @3xl:shrink-0 @3xl:border-r",
              page && "@max-3xl:hidden",
            )}
          >
            {groups.map((group) => (
              <section
                key={group}
                aria-labelledby={`settings-group-${group}`}
                data-settings-group={group}
                className="mb-2 last:mb-0"
              >
                <h2
                  id={`settings-group-${group}`}
                  className="px-3 pt-2 pb-1 font-medium text-muted-foreground text-xs"
                >
                  {GROUP_LABELS[group]}
                </h2>
                <ul className="flex flex-col gap-0.5">
                  {SETTINGS_PAGES[group].map((id) => {
                    const ref = { group, page: id } as SettingsPageRef;
                    const item = pageInfo(ref);
                    const selected = sameSettingsPage(page, ref);
                    return (
                      <li key={id}>
                        <button
                          type="button"
                          aria-current={
                            sameSettingsPage(shown, ref) ? "page" : undefined
                          }
                          data-settings-page-link={pageKey(ref)}
                          onClick={() => onPageChange(ref)}
                          className={cn(
                            "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 @3xl:py-1.5",
                            selected && "bg-muted font-medium",
                            // ページを選んでいなくても、広い画面では最初のページが出ている。
                            page === null &&
                              sameSettingsPage(ref, DEFAULT_SETTINGS_PAGE) &&
                              "@3xl:bg-muted @3xl:font-medium",
                          )}
                        >
                          <item.icon
                            aria-hidden="true"
                            className="size-4 shrink-0 text-muted-foreground"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate">{item.label}</span>
                            <span className="block truncate font-normal text-muted-foreground text-xs @3xl:hidden">
                              {item.summary}
                            </span>
                          </span>
                          {group === "common" &&
                            id === "accounts" &&
                            accountProblem && (
                              <CircleAlertIcon
                                role="img"
                                aria-label="確認が必要なアカウントがあります"
                                className="size-4 shrink-0 text-destructive"
                              />
                            )}
                          <ChevronRightIcon
                            aria-hidden="true"
                            className="size-4 shrink-0 text-muted-foreground @3xl:hidden"
                          />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </nav>
          <div
            // ページを切り替えたら (アカウントの一覧と詳細の間も)、先頭から表示する。
            key={`${pageKey(shown)}/${detailAccount?.id ?? ""}`}
            data-settings-page={pageKey(shown)}
            className={cn(
              "min-h-0 min-w-0 flex-1 overflow-y-auto",
              !page && "@max-3xl:hidden",
            )}
          >
            <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 sm:p-6">
              {detailAccount && accounts ? (
                <AccountDetail
                  account={detailAccount}
                  accounts={accounts}
                  onBack={() => onDetailChange(null)}
                  onDelete={props.onDelete}
                  onEditSignature={props.onEditSignature}
                  onReauth={props.onReauth}
                  onUpdated={props.onAccountUpdated}
                  onOpenAccount={onDetailChange}
                />
              ) : (
                <>
                  <div className="flex flex-col gap-1">
                    <h2 className="font-semibold text-lg @max-3xl:hidden">
                      {current.label}
                    </h2>
                    <DialogDescription className="text-muted-foreground text-sm">
                      {current.description}
                    </DialogDescription>
                  </div>
                  {detail && hasSettingsDetail(shown) && accounts === null ? (
                    <p className="text-muted-foreground text-sm">読み込み中…</p>
                  ) : (
                    <SettingsPage {...props} shown={shown} />
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SettingsPage({ shown, ...props }: Props & { shown: SettingsPageRef }) {
  switch (shown.group) {
    case "common":
      switch (shown.page) {
        case "accounts":
          return <AccountsPage {...props} />;
        case "appearance":
          return <AppearancePage />;
        case "fonts":
          return <FontsPage />;
        case "datetime":
          return <DateTimePage />;
        case "notifications":
          return <DeviceNotificationsPage {...props} />;
        case "links":
          return <LinkProfilesSettings accounts={props.accounts} />;
        case "security":
          return <SecuritySettings user={props.user} />;
        case "system":
          return <SystemPage {...props} />;
        case "about":
          return <AboutSettings />;
      }
      break;
    case "mail":
      switch (shown.page) {
        case "list":
          return <ListPage />;
        case "reading":
          return <ReadingPage />;
        case "actions":
          return <ActionsPage />;
        case "sidebar":
          return props.sidebarItems;
        case "signatures":
          return <SignaturesPage {...props} />;
        case "notifications":
          return <MailNotificationsPage {...props} />;
      }
      break;
    case "calendar":
      switch (shown.page) {
        case "display":
          return <CalendarDisplayPage />;
        case "holidays":
          return <CalendarHolidaysPage />;
        case "notifications":
          return <CalendarNotificationsPage accounts={props.accounts} />;
      }
      break;
    case "contacts":
      break;
  }
  return null;
}

/**
 * アカウントの一覧の並び。共有メールボックスは、権限を持つ親のアカウントのすぐ下に置く
 * (親が一覧に無ければ、ふつうのアカウントと同じ段に置く)。並びはサイドバーと同じ順。
 */
export function accountTree(
  accounts: readonly Account[],
): { account: Account; nested: boolean }[] {
  const ids = new Set(accounts.map((account) => account.id));
  const childrenOf = new Map<string, Account[]>();
  for (const account of accounts) {
    const parent = account.sharedParentId;
    if (parent && parent !== account.id && ids.has(parent)) {
      childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), account]);
    }
  }
  const rows: { account: Account; nested: boolean }[] = [];
  for (const account of accounts) {
    const parent = account.sharedParentId;
    if (parent && parent !== account.id && ids.has(parent)) continue;
    rows.push({ account, nested: false });
    for (const child of childrenOf.get(account.id) ?? []) {
      rows.push({ account: child, nested: true });
    }
  }
  return rows;
}

/** アカウントの種類 (受信方式、共有メールボックス) の一言。 */
function accountKindLabel(account: Account, accounts: readonly Account[]) {
  if (account.sharedParentId) {
    const parent = accounts.find((item) => item.id === account.sharedParentId);
    return `共有メールボックス${parent ? ` ・ ${parent.email} の権限で使用` : ""}`;
  }
  // 送信サーバーを設定していないアカウントは、受信だけに使う。
  return `受信: ${RECEIVING_LABELS[account.protocol]}${isReceiveOnly(account) ? " ・ 受信専用" : ""}`;
}

/**
 * 設定のアカウントのページ (一覧)。アイコン・名前・アドレス・種類だけを並べ、押すとその
 * アカウントの詳細へ入る。共有メールボックスは、親のアカウントの下に字下げして並べる。
 */
function AccountsPage({ accounts, onAdd, onDetailChange }: Props) {
  return (
    <>
      {accounts === null ? (
        <p className="text-muted-foreground text-sm">読み込み中…</p>
      ) : (
        accounts.length > 0 && (
          <AccountCategorySections
            items={accountTree(accounts)}
            accountOf={({ account, nested }) =>
              (nested &&
                accounts.find((item) => item.id === account.sharedParentId)) ||
              account
            }
          >
            {(rows) => (
              <ul
                aria-label="アカウント"
                className="flex flex-col divide-y overflow-hidden rounded-lg border"
              >
                {rows.map(({ account, nested }) => {
                  const problem = accountProblems[account.status];
                  return (
                    <li key={account.id}>
                      <button
                        type="button"
                        data-settings-account={account.id}
                        onClick={() => onDetailChange(account.id)}
                        className={cn(
                          "flex w-full items-center gap-3 px-3 py-2.5 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset",
                          nested && "pl-12",
                        )}
                      >
                        <AccountMark accounts={accounts} account={account} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-sm">
                            {account.displayName || account.email}
                          </span>
                          <span className="block truncate text-muted-foreground text-xs">
                            {account.email}
                          </span>
                          <span className="block truncate text-muted-foreground text-xs">
                            {accountKindLabel(account, accounts)}
                          </span>
                        </span>
                        {problem && (
                          <CircleAlertIcon
                            role="img"
                            aria-label={problem}
                            className="size-4 shrink-0 text-destructive"
                          />
                        )}
                        <ChevronRightIcon
                          aria-hidden="true"
                          className="size-4 shrink-0 text-muted-foreground"
                        />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </AccountCategorySections>
        )
      )}
      <div>
        <Button variant="outline" onClick={onAdd}>
          <UserPlusIcon />
          アカウントを追加
        </Button>
      </div>
    </>
  );
}

function AppearancePage() {
  const { theme, setTheme } = useTheme();
  const preferences = usePreferences();
  const set = updatePreferences;
  // テーマはこの端末に保存した値なので、サーバーで作った HTML と食い違わないよう、表示してから読む。
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return (
    <>
      <Section title="テーマ">
        <div
          role="radiogroup"
          aria-label="テーマ"
          className="grid grid-cols-3 gap-2"
        >
          {themes.map((item) => {
            const selected = mounted && theme === item.value;
            return (
              // biome-ignore lint/a11y/useSemanticElements: 見た目をボタンにそろえるため、radio の役割を持つボタンにしている
              <button
                key={item.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setTheme(item.value)}
                className={cn(
                  "flex items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-4",
                  selected && "border-primary bg-muted font-medium",
                )}
              >
                <item.icon aria-hidden="true" />
                {item.label}
              </button>
            );
          })}
        </div>
      </Section>
      <Section title="画面">
        <SettingGroup>
          <SelectRow
            label="文字の大きさ"
            description="画面全体の文字を、同じ比率で拡大・縮小します。"
            value={preferences.fontSize}
            onChange={(fontSize) => set({ fontSize })}
            options={FONT_SIZES.map((size) => [
              size,
              size === 100 ? "100% (標準)" : `${size}%`,
            ])}
          />
          <SwitchRow
            label="アニメーションを減らす"
            description="画面の切り替えなどのアニメーションを止めます。オフのときは、端末の設定に従います。"
            checked={preferences.motion === "off"}
            onChange={(off) => set({ motion: off ? "off" : "system" })}
          />
        </SettingGroup>
      </Section>
    </>
  );
}

function FontsPage() {
  const preferences = usePreferences();
  const set = updatePreferences;
  // フォントの一覧を取れる環境か。尋ねずに取れるときは、選んでいるフォントの名前を出すために先に取る。
  const fontList = useFontListSupport();
  useEffect(() => {
    void preloadLocalFonts();
  }, []);
  return (
    <>
      <Section title="画面のフォント">
        <SettingGroup>
          <SelectRow
            label="基本のフォント"
            description="画面全体に使うフォントです。標準は Gen Interface JP です。"
            value={preferences.font}
            onChange={(font) => set({ font })}
            options={[
              ["default", "標準 (Gen Interface JP)"],
              ["system", "システム標準"],
              ["sans", "ゴシック体"],
              ["serif", "明朝体"],
              ["mono", "等幅"],
              [
                "custom",
                fontList === "none" ? "名前を指定" : "フォント一覧から選ぶ",
              ],
            ]}
          />
          {preferences.font === "custom" &&
            (fontList === "none" ? (
              <CustomFontRow
                value={preferences.customFont}
                onChange={(customFont) => set({ customFont })}
              />
            ) : (
              <FontPickerRow
                label="使うフォント"
                description="この端末に入っているフォントから選びます。選ばなければ標準のフォントになります。"
                emptyLabel="未選択"
                value={preferences.customFont}
                onChange={(customFont) => set({ customFont })}
              />
            ))}
        </SettingGroup>
      </Section>

      <Section
        title="種類ごとのフォント"
        description="画面とメール本文の両方で、「ゴシック体」「明朝体」「等幅」を選んだときに使うフォントです。"
      >
        <SettingGroup>
          <FontPickerRow
            label="ゴシック体のフォント"
            description="基本のフォントや本文の標準フォントで「ゴシック体」を選んだときに使います。"
            emptyLabel="自動"
            fontKind="sans"
            value={preferences.sansFont}
            onChange={(sansFont) => set({ sansFont })}
          />
          <FontPickerRow
            label="明朝体のフォント"
            description="「明朝体」を選んだときに使います。"
            emptyLabel="自動"
            fontKind="serif"
            value={preferences.serifFont}
            onChange={(serifFont) => set({ serifFont })}
          />
          <FontPickerRow
            label="等幅のフォント"
            description="「等幅」を選んだときと、メール本文のコードなどの等幅の部分に使います。"
            emptyLabel="自動"
            fontKind="mono"
            value={preferences.monoFont}
            onChange={(monoFont) => set({ monoFont })}
          />
        </SettingGroup>
      </Section>

      <Section
        title="メール本文"
        description="メール側でフォントや文字の大きさが指定されている場合は、そちらが優先されます。"
      >
        <SettingGroup>
          <SelectRow
            label="本文の標準フォント"
            description="フォントが指定されていないメールに使います。"
            value={preferences.bodyFont}
            onChange={(bodyFont) => set({ bodyFont })}
            options={[
              ["sans", "ゴシック体 (標準)"],
              ["serif", "明朝体"],
              ["mono", "等幅"],
              // 一覧を取れない環境でも、ほかの端末と同じ形の設定を読めるよう、選んであれば出す。
              ...(fontList !== "none" || preferences.bodyFont === "custom"
                ? ([["custom", "フォント一覧から選ぶ"]] as const)
                : []),
            ]}
          />
          {preferences.bodyFont === "custom" && fontList !== "none" && (
            <FontPickerRow
              label="本文に使うフォント"
              description="この端末に入っているフォントから選びます。選ばなければゴシック体になります。"
              emptyLabel="未選択"
              value={preferences.bodyCustomFont}
              onChange={(bodyCustomFont) => set({ bodyCustomFont })}
            />
          )}
          <SelectRow
            label="本文の文字の大きさ"
            value={preferences.bodyFontSize}
            onChange={(bodyFontSize) => set({ bodyFontSize })}
            options={BODY_FONT_SIZES.map((size) => [
              size,
              size === 14 ? "14 px (標準)" : `${size} px`,
            ])}
          />
          <SelectRow
            label="本文の行間"
            value={preferences.bodyLineHeight}
            onChange={(bodyLineHeight) => set({ bodyLineHeight })}
            options={BODY_LINE_HEIGHTS.map((height) => [
              height,
              height === 1.6 ? "1.6 (標準)" : String(height),
            ])}
          />
        </SettingGroup>
      </Section>
    </>
  );
}

/** デスクトップ版の「作成画面を開く場所」。新規作成・返信と転送・下書きの続きで別々に選ぶ。 */
function ComposePlaceRows() {
  const preferences = usePreferences();
  const options: [ComposePlace, string][] = [
    ["pane", "メールを表示する部分"],
    ["popup", "浮かぶ窓"],
    ["window", "新しいウィンドウ"],
  ];
  const rows: {
    kind: ComposeKind;
    label: string;
    description?: string;
  }[] = [
    { kind: "new", label: "新規作成を開く場所" },
    {
      kind: "reply",
      label: "返信・転送を開く場所",
      description:
        "メールを表示する部分では、Outlook と同じく、作成画面の下に元の会話を表示します。",
    },
    { kind: "draft", label: "下書きの続きを開く場所" },
  ];
  return (
    <>
      {rows.map(({ kind, label, description }) => {
        const key = COMPOSE_PLACE_KEYS[kind];
        return (
          <SelectRow<ComposePlace>
            key={kind}
            label={label}
            description={description}
            value={preferences[key]}
            onChange={(place) => updatePreferences({ [key]: place })}
            options={options.map(([value, name]) => [
              value,
              value === DEFAULT_PREFERENCES[key] ? `${name} (標準)` : name,
            ])}
          />
        );
      })}
    </>
  );
}

function ListPage() {
  const preferences = usePreferences();
  const set = updatePreferences;
  return (
    <>
      <Section title="画面の配置">
        <SettingGroup>
          <SelectRow<MessagePlace>
            label="メールを表示する場所"
            description={
              isDesktopApp()
                ? "開いたメールを一覧の右と下のどちらに表示するか、新しいウィンドウで開くかです。右と下は幅の広い画面 (1024px 以上) で使われ、境目をドラッグして一覧の大きさを変えられます。新しいウィンドウでは、一覧でメールを押すと新しいウィンドウで開きます (キーで前後のメールへ移るときは、このウィンドウの中で開きます)。"
                : "開いたメールを一覧の右と下のどちらに表示するかです。幅の広い画面 (1024px 以上) で使われ、境目をドラッグして一覧の大きさを変えられます。"
            }
            value={messagePlace(preferences, isDesktopApp())}
            onChange={(place) => set(messagePlacePatch(place))}
            options={[
              ["right", "右 (標準)"],
              ["bottom", "下"],
              ...(isDesktopApp()
                ? ([["window", "新しいウィンドウ"]] as const)
                : []),
            ]}
          />
          {isDesktopApp() && <ComposePlaceRows />}
        </SettingGroup>
      </Section>
      <Section title="行の表示">
        <SettingGroup>
          <SelectRow
            label="一覧の表示"
            description="テーブル表示では、件名・差出人・日時などを列に分けて並べます。見出しを押すと並べ替え、ドラッグで列の入れ替えや幅の変更ができます。幅の狭い画面ではカード表示になります。"
            value={preferences.listLayout}
            onChange={(listLayout) => set({ listLayout })}
            options={[
              ["cards", "カード (標準)"],
              ["table", "テーブル"],
            ]}
          />
          <SelectRow
            label="行の間隔"
            value={preferences.density}
            onChange={(density) => set({ density })}
            options={[
              ["compact", "狭い"],
              ["standard", "標準"],
              ["comfortable", "広い"],
            ]}
          />
          <SelectRow
            label="本文のプレビュー"
            description="カード表示で、件名の下に表示する本文の行数です。"
            value={preferences.previewLines}
            onChange={(previewLines) => set({ previewLines })}
            options={[
              [0, "表示しない"],
              [1, "1 行"],
              [2, "2 行 (標準)"],
              [3, "3 行"],
            ]}
          />
          <SwitchRow
            label="添付・スター・返信済みのマーク"
            checked={preferences.showListIcons}
            onChange={(showListIcons) => set({ showListIcons })}
          />
        </SettingGroup>
      </Section>
      <Section title="アカウントのマーク">
        <SettingGroup>
          <SwitchRow
            label="アカウントのマーク"
            description="複数のアカウントのメールが並ぶ一覧で、どのアカウントのメールかを示します。"
            checked={preferences.showAccountMark}
            onChange={(showAccountMark) => set({ showAccountMark })}
          />
          <SelectRow
            label="アカウントのマークの種類"
            description="アイコンや絵文字を設定していないアカウントは、どちらでも色の点になります。"
            value={preferences.accountMarkStyle}
            onChange={(accountMarkStyle) => set({ accountMarkStyle })}
            options={[
              ["icon", "設定したアイコン (標準)"],
              ["dot", "色の点だけ"],
            ]}
          />
        </SettingGroup>
      </Section>
    </>
  );
}

function DateTimePage() {
  const style = useDateStyle();
  const [error, setError] = useState(false);
  const change = (patch: Partial<DateStyle>) => {
    setError(false);
    void changeDateStyle(patch).then((saved) => setError(!saved));
  };
  return (
    <>
      <Section
        title="形式"
        description="Windows の「地域」の設定と同じ書き方で選べます。今年の日付には月日、今年以外の日付には短い日付を使います。メールの見出しとカレンダーの日の見出しは長い日付、ホバーで出す正確な日時は長い日付と長い時刻です。"
      >
        <SettingGroup>
          {DATE_FORMAT_FIELDS.map((field) => (
            <DateFormatRow
              key={field.key}
              field={field}
              value={style[field.key]}
              onChange={(value) => change({ [field.key]: value })}
            />
          ))}
        </SettingGroup>
        <DateFormatHelp />
      </Section>
      <Section title="今日・昨日・明日">
        <SettingGroup>
          <SwitchRow
            label="近い日付を言葉で表示"
            description="一昨日から明後日までの日付を「今日 9:05」「昨日 18:40」「明日 8:00」のように出します。メールとカレンダーの両方に効きます。オフにすると、どの日付も上の書式で出します。"
            checked={style.relativeDays}
            onChange={(relativeDays) => change({ relativeDays })}
          />
        </SettingGroup>
      </Section>
      <Section title="メール一覧">
        <SettingGroup>
          <SelectRow
            label="一覧の日付"
            description={
              style.relativeDays
                ? "一昨日までのメールは、どちらを選んでも「今日 9:05」のように出します。"
                : undefined
            }
            value={style.listDate}
            onChange={(listDate) => change({ listDate })}
            options={
              style.relativeDays
                ? [
                    ["auto", "一昨日より前は日付だけ"],
                    ["datetime", "一昨日より前も日付と時刻"],
                  ]
                : [
                    ["auto", "今日は時刻、それ以外は日付"],
                    ["datetime", "常に日付と時刻"],
                  ]
            }
          />
        </SettingGroup>
        {error && (
          <p role="alert" className="text-destructive text-xs">
            日付と時刻の形式を保存できませんでした。通信の状態を確認して、もう一度選んでください。
          </p>
        )}
      </Section>
    </>
  );
}

function ReadingPage() {
  const preferences = usePreferences();
  const senderIconGravatar = useSenderIconGravatar();
  const [gravatarError, setGravatarError] = useState(false);
  const set = updatePreferences;
  return (
    <>
      <Section title="既読">
        <SettingGroup>
          <SelectRow
            label="既読にするタイミング"
            description="メールを開いたときの動作です。"
            value={preferences.markRead}
            onChange={(markRead) => set({ markRead })}
            options={[
              ["immediately", "開いたらすぐ"],
              ["delay", "少し待ってから"],
              ["never", "自動では既読にしない"],
            ]}
          />
          {preferences.markRead === "delay" && (
            <SelectRow
              label="既読にするまでの時間"
              value={preferences.markReadDelay}
              onChange={(markReadDelay) => set({ markReadDelay })}
              options={MARK_READ_DELAYS.map((seconds) => [
                seconds,
                `${seconds} 秒`,
              ])}
            />
          )}
        </SettingGroup>
      </Section>
      <Section
        title="本文"
        description="本文のフォント、文字の大きさ、行間は「フォント」で選べます。"
      >
        <SettingGroup>
          <SelectRow
            label="外部の画像"
            description={REMOTE_IMAGE_DESCRIPTIONS[preferences.remoteImages]}
            value={preferences.remoteImages}
            onChange={(remoteImages) => set({ remoteImages })}
            options={[
              ["auto", "自動 (推奨)"],
              ["all", "すべて表示"],
              ["confirm", "常に確認"],
            ]}
          />
          <SwitchRow
            label="本文を画面の幅に合わせる"
            description="横に長いメールを、画面の幅に収まるよう縮小して表示します。レイアウトが崩れるメールは、メールの「その他の操作」(会話では各メールの見出しの右クリック・長押し) からメールごとにオフにできます。本文は 2 本指やタッチパッドのピンチで拡大・縮小できます。"
            checked={preferences.bodyAutoFit}
            onChange={(bodyAutoFit) => set({ bodyAutoFit })}
          />
        </SettingGroup>
        <ImageSendersList />
      </Section>
      <Section
        title="差出人のアイコン"
        description="送信元のロゴ (BIMI。認証局の証明書でロゴの持ち主を確認できたものだけ)、Gravatar、送信元のサイトのアイコンの順に探し、無ければ人のアイコンを表示します。なりすましの疑いがあるメールでは、ロゴとサイトのアイコンを使いません。画像はサーバーが取得するので、メールを開いたことは相手に伝わりません。"
      >
        <SettingGroup>
          <SwitchRow
            label="メール一覧に表示"
            description="カード表示の各行の左に表示します。"
            checked={preferences.senderIconInList}
            onChange={(senderIconInList) => set({ senderIconInList })}
          />
          <SwitchRow
            label="メールの詳細に表示"
            description="開いたメールの見出しと、会話の各メールに表示します。"
            checked={preferences.senderIconInMessage}
            onChange={(senderIconInMessage) => set({ senderIconInMessage })}
          />
          <SwitchRow
            label="プロフィールカードと宛先の候補に表示"
            description="名前を押したときのカードと、宛先を入力するときの候補に表示します。宛先の相手は送信元を確認できないので、証明書で確認できたロゴと Gravatar だけを使います。"
            checked={preferences.senderIconInProfile}
            onChange={(senderIconInProfile) => set({ senderIconInProfile })}
          />
        </SettingGroup>
        <SettingGroup>
          <SwitchRow
            label="Gravatar を使う"
            description="差出人のアドレスから作った値 (ハッシュ) をサーバーが Gravatar に送って、登録された画像を探します。"
            checked={senderIconGravatar}
            onChange={(gravatar) => {
              setGravatarError(false);
              void changeSenderIconGravatar(gravatar).then((saved) =>
                setGravatarError(!saved),
              );
            }}
          />
        </SettingGroup>
        {gravatarError && (
          <p role="alert" className="text-destructive text-xs">
            Gravatar
            の設定を保存できませんでした。通信の状態を確認して、もう一度お試しください。
          </p>
        )}
      </Section>
      <Section
        title="なりすましの警告"
        description="表示名が有名な会社やサービスの名前なのに、アドレスがその公式のドメインでないメールに警告を出します。判定に使う会社やサービスの一覧は、サーバーが 1 日 1 回更新します。"
      >
        <SenderBrandListNote />
      </Section>
      <Section title="見出しと返信">
        <SettingGroup>
          <SwitchRow
            label="見出しを折りたたむ"
            description="差出人、宛先、日時、件名を 2 行にまとめて、本文を広く表示します。メールの見出しのボタンでも切り替えられます。"
            checked={preferences.messageHeader === "collapsed"}
            onChange={(collapsed) =>
              set({ messageHeader: collapsed ? "collapsed" : "expanded" })
            }
          />
          <SwitchRow
            label="簡易返信欄"
            description="メールの下に、すぐに返信を書ける欄を表示します。"
            checked={preferences.quickReply}
            onChange={(quickReply) => set({ quickReply })}
          />
          <SwitchRow
            label="元のメールの見た目のまま引用"
            description="返信や転送で、元のメールの画像・文字の色・背景色・表のレイアウトを保って引用します。オフにすると、文字と簡単な書式だけを引用します。開封の追跡用の画像は引用しません。"
            checked={preferences.quoteOriginal}
            onChange={(quoteOriginal) => set({ quoteOriginal })}
          />
        </SettingGroup>
      </Section>
    </>
  );
}

/** 外部の画像の設定の説明 (選んでいる値に合わせる)。 */
const REMOTE_IMAGE_DESCRIPTIONS: Record<RemoteImageMode, string> = {
  auto: "迷惑メールでは表示しません。それ以外のメールでは、開封を知らせる追跡用と判定した画像を外して表示します。",
  all: "すべての画像を表示します。メールを開いたことが差出人に伝わる場合があります。",
  confirm:
    "メールごとに表示するかを確認します。下の差出人のメールは確認せずに表示します (追跡用と判定した画像は外します)。",
};

/**
 * 画像を常に表示する差出人の一覧と、追跡の判定に使うリストの状態。
 * 差出人は、外部の画像を表示したときに出る「今後も画像を表示しますか?」から足す。
 */
function ImageSendersList() {
  const { senders, lists } = useRemoteImageSettings();
  const dateStyle = useDateStyle();
  // ほかの端末で変えた内容を、ページを開いたときに取り込む。
  useEffect(() => {
    void refreshImageSenders();
  }, []);
  const remove = (sender: ImageSender) => {
    void removeImageSender(sender.id).then((removed) => {
      if (!removed) {
        showNotice(
          `${sender.value} を一覧から外せませんでした。通信の状態を確認して、もう一度お試しください。`,
        );
      }
    });
  };
  const listNames = [
    ...new Set(lists.map((list) => list.title || "フィルタリングリスト")),
  ].join("、");
  const fetched = lists
    .map((list) => list.fetchedAt)
    .filter((value): value is string => value !== null)
    .sort();
  return (
    <>
      <div className="flex flex-col gap-2">
        <h4 className="font-medium text-sm">画像を常に表示する差出人</h4>
        {senders.length === 0 ? (
          <p className="rounded-lg border border-dashed p-3 text-muted-foreground text-sm">
            まだありません。「常に確認」の設定でメールの画像を表示したときに、差出人のアドレスかドメインを追加できます。
          </p>
        ) : (
          <ul className="flex flex-col divide-y rounded-lg border">
            {senders.map((sender) => (
              <li key={sender.id} className="flex items-center gap-3 p-3">
                <span
                  aria-hidden="true"
                  className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground [&>svg]:size-4"
                >
                  {sender.kind === "address" ? <AtSignIcon /> : <GlobeIcon />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-sm">{sender.value}</p>
                  <p className="truncate text-muted-foreground text-xs">
                    {sender.kind === "address"
                      ? "アドレス"
                      : "ドメイン (このドメインのすべてのアドレス)"}
                  </p>
                </div>
                <Hint label="一覧から外す">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`${sender.value} を一覧から外す`}
                    onClick={() => remove(sender)}
                  >
                    <Trash2Icon />
                  </Button>
                </Hint>
              </li>
            ))}
          </ul>
        )}
      </div>
      {lists.length > 0 && (
        <p className="text-muted-foreground text-xs">
          {fetched[0]
            ? `追跡の判定には ${listNames} を使っています (最終更新: ${formatFullDate(fetched[0], dateStyle)})。`
            : `追跡の判定に使う ${listNames} は、まだ取得できていません。`}
        </p>
      )}
    </>
  );
}

/** なりすましの判定に使う組織の一覧の状態。取得できなければ何も出さない。 */
function SenderBrandListNote() {
  const dateStyle = useDateStyle();
  const [status, setStatus] = useState<SenderBrandListStatus | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    getSenderBrandListStatus(controller.signal)
      .then(setStatus)
      .catch(() => {});
    return () => controller.abort();
  }, []);
  if (!status) return null;
  return (
    <p className="text-muted-foreground text-xs">
      {senderBrandListText(status, dateStyle)}
    </p>
  );
}

function ActionsPage() {
  const preferences = usePreferences();
  const set = updatePreferences;
  const swipe = useSwipeSettings();
  const [swipeError, setSwipeError] = useState(false);
  const changeSwipe = (patch: Partial<SwipeSettings>) => {
    setSwipeError(false);
    void changeSwipeSettings(patch).then((saved) => setSwipeError(!saved));
  };
  return (
    <>
      <Section
        title="スワイプしたときの操作"
        description="メール一覧の行を左右にスワイプしたときの操作です。その行でできない操作 (アーカイブ先が無い場合など) は、スワイプしても実行されません。"
      >
        <SettingGroup>
          <SelectRow
            label="左へスワイプ"
            value={swipe.left}
            onChange={(left) => changeSwipe({ left })}
            options={SWIPE_ACTIONS}
          />
          <SelectRow
            label="右へスワイプ"
            value={swipe.right}
            onChange={(right) => changeSwipe({ right })}
            options={SWIPE_ACTIONS}
          />
        </SettingGroup>
        {swipeError && (
          <p role="alert" className="text-destructive text-xs">
            スワイプ操作を保存できませんでした。通信の状態を確認して、もう一度選んでください。
          </p>
        )}
      </Section>

      <Section title="スワイプの動作">
        <SettingGroup>
          <SelectRow
            label="開いているメールのスワイプ"
            description="メールを開いた画面を左右にスワイプしたときの動作です。「一覧と同じ操作」を選ぶと、上の「スワイプしたときの操作」で選んだ操作を実行します。"
            value={preferences.messageSwipe}
            onChange={(messageSwipe) => set({ messageSwipe })}
            options={[
              ["navigate", "前後のメールへ移動 (標準)"],
              ["actions", "一覧と同じ操作"],
              ["off", "なし"],
            ]}
          />
          <SwitchRow
            label="トラックパッドでスワイプ"
            description="2 本指で横へスクロールして、一覧の行や開いているメールをスワイプします。"
            checked={preferences.trackpadSwipe}
            onChange={(trackpadSwipe) => set({ trackpadSwipe })}
          />
          <WheelLogRow />
        </SettingGroup>
      </Section>

      <Section title="ショートカットキー">
        <SettingGroup>
          <SwitchRow
            label="ショートカットキー"
            description="J / K や C などの 1 文字のキーで操作します。"
            checked={preferences.shortcuts}
            onChange={(shortcuts) => set({ shortcuts })}
          />
        </SettingGroup>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 rounded-lg border p-3 text-sm">
          {shortcuts.map(([keys, action]) => (
            <div key={keys} className="contents">
              <dt>
                <kbd className="rounded border bg-muted px-1.5 py-0.5 font-sans text-xs">
                  {keys}
                </kbd>
              </dt>
              <dd className="text-muted-foreground">{action}</dd>
            </div>
          ))}
        </dl>
      </Section>
    </>
  );
}

/** 共通の「この端末の通知」: この端末で新着メールと予定を通知するか。 */
function DeviceNotificationsPage({
  notificationStatus,
  notificationBusy,
  onNotificationChange,
}: Props) {
  const notifying =
    notificationStatus === "page" || notificationStatus === "push";
  const canToggleNotification =
    notificationStatus !== "unsupported" && notificationStatus !== "blocked";
  const calendarSettings = useCalendarNotificationSettings();
  useEffect(() => {
    void refreshCalendarNotificationSettings({ force: true });
  }, []);
  const calendarReady = calendarSettings.status === "ready";
  return (
    <Section title={calendarReady ? "この端末の通知" : "新着メールの通知"}>
      <div className="flex items-center gap-3 rounded-lg border p-3">
        {/* アイコンは説明の行ではなく、1 行目 (オン / オフ) の高さにそろえる。 */}
        <span className="flex h-5 shrink-0 items-center self-start">
          {notifying ? (
            <BellIcon className="size-4 shrink-0" aria-hidden="true" />
          ) : (
            <BellOffIcon
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-medium text-sm">
            {calendarReady ? "新着メール" : "この端末の通知"}:{" "}
            {notifying ? "オン" : "オフ"}
          </p>
          <p className="text-muted-foreground text-xs leading-relaxed">
            {
              (isNativeApp()
                ? nativeNotificationDescriptions
                : isDesktopApp()
                  ? desktopNotificationDescriptions
                  : notificationDescriptions)[notificationStatus]
            }
          </p>
        </div>
        {canToggleNotification && (
          <Button
            variant="outline"
            size="sm"
            disabled={notificationBusy}
            onClick={() => onNotificationChange(!notifying)}
          >
            {notifying ? "オフにする" : "オンにする"}
          </Button>
        )}
      </div>
      {calendarReady && (
        <DeviceCalendarNotificationCard
          notificationStatus={notificationStatus}
        />
      )}
      <DesktopQuietSetting />
    </Section>
  );
}

/** 「止める時間」の選択肢の呼び名。 */
function desktopQuietLabel(minutes: number): string {
  return minutes === 0 ? "止めない" : `${minutes} 分`;
}

/**
 * デスクトップ版を使っている間、スマホへの通知を止める時間 (すべての端末に共通、サーバーに保存)。
 * 古いサーバー (設定が返らない) では出さない。
 */
function DesktopQuietSetting() {
  const [minutes, setMinutes] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    getSettings()
      .then((settings) => {
        if (cancelled) return;
        if (typeof settings.desktopQuietMinutes === "number") {
          setMinutes(settings.desktopQuietMinutes);
        }
      })
      .catch(() => {
        // 取得できない間 (オフラインなど) は出さない。
      });
    return () => {
      cancelled = true;
    };
  }, []);
  if (minutes === null) return null;
  const change = (next: number) => {
    const previous = minutes;
    setMinutes(next);
    setFailed(false);
    saveDesktopQuietMinutes(next).catch(() => {
      setMinutes(previous);
      setFailed(true);
    });
  };
  return (
    <div className="flex flex-col gap-2">
      <SettingGroup>
        <SelectRow
          label="デスクトップ版を使っている間はスマホに通知しない"
          description="パソコンのデスクトップ版で最後に操作してから、この時間がたつまでは、スマホ (アプリとブラウザー) にメールと予定の通知を送りません。席を外して時間がたてば、スマホにも届きます。すべての端末に共通の設定です。"
          value={minutes}
          onChange={change}
          options={DESKTOP_QUIET_MINUTES_OPTIONS.map(
            (value) => [value, desktopQuietLabel(value)] as const,
          )}
        />
      </SettingGroup>
      {failed && (
        <p className="text-destructive text-xs">
          設定を保存できませんでした。時間をおいてもう一度お試しください。
        </p>
      )}
    </div>
  );
}

/** メールの「メールの通知」: アカウントごとの通知と、通知に付けるボタン。 */
function MailNotificationsPage({ accounts, onAccountUpdated }: Props) {
  const [accountError, setAccountError] = useState(false);
  const changeAccountNotify = (account: Account, notifyNewMail: boolean) => {
    // 押してすぐ画面に反映し、保存できなければ元に戻す。
    onAccountUpdated({ ...account, notifyNewMail });
    setAccountError(false);
    updateAccount(account.id, { notifyNewMail })
      .then(onAccountUpdated)
      .catch(() => {
        onAccountUpdated(account);
        setAccountError(true);
      });
  };
  const notificationActions = useNotificationActions();
  const [notificationActionsError, setNotificationActionsError] =
    useState(false);
  // ほかの端末で変えた内容を、ページを開いたときに取り込む。
  useEffect(() => {
    void refreshNotificationActions();
  }, []);
  const changeNotificationAction = (id: NotificationAction, on: boolean) => {
    setNotificationActionsError(false);
    void changeNotificationActions(
      toggleNotificationAction(notificationActions, id, on),
    ).then((saved) => setNotificationActionsError(!saved));
  };
  return (
    <>
      {accounts && accounts.length > 0 && (
        <Section
          title="アカウントごとの通知"
          description={`新着メールを通知するアカウントを選べます。${
            isNativeApp()
              ? "通知の音や表示のしかたは、Android の設定の「通知」から、アカウントごとに変えられます。"
              : ""
          }`}
        >
          <AccountCategorySections items={accounts} accountOf={sameAccount}>
            {(list) => (
              <SettingGroup>
                {list.map((account) => (
                  <SwitchRow
                    key={account.id}
                    label={account.displayName || account.email}
                    description={
                      account.displayName ? account.email : undefined
                    }
                    checked={account.notifyNewMail}
                    onChange={(on) => changeAccountNotify(account, on)}
                  />
                ))}
              </SettingGroup>
            )}
          </AccountCategorySections>
          {accountError && (
            <p role="alert" className="text-destructive text-xs">
              変更を保存できませんでした。通信の状態を確認して、もう一度お試しください。
            </p>
          )}
        </Section>
      )}
      <Section title="通知に付けるボタン">
        <SettingGroup>
          <div className="px-3 py-2.5">
            <p className="text-muted-foreground text-xs leading-relaxed">
              通知から、メールを開かずに操作できます。
              {MAX_NOTIFICATION_ACTIONS} つまで選べ、選んだ順に並びます
              (ブラウザーの通知では、先頭の 2
              つしか表示されないことがあります)。
              変更は、次に届く通知から反映されます。
            </p>
            <p className="mt-1 text-xs" data-notification-action-order>
              {notificationActions.length > 0
                ? `現在の並び: ${notificationActions
                    .map(
                      (id) =>
                        NOTIFICATION_ACTIONS.find((action) => action.id === id)
                          ?.label ?? id,
                    )
                    .join("、")}`
                : "ボタンは付けません。"}
            </p>
          </div>
          {NOTIFICATION_ACTIONS.map((action) => {
            const checked = notificationActions.includes(action.id);
            return (
              <SwitchRow
                key={action.id}
                label={action.label}
                description={action.description}
                checked={checked}
                disabled={
                  !checked &&
                  notificationActions.length >= MAX_NOTIFICATION_ACTIONS
                }
                onChange={(on) => changeNotificationAction(action.id, on)}
              />
            );
          })}
        </SettingGroup>
        {notificationActionsError && (
          <p role="alert" className="text-destructive text-xs">
            通知に付けるボタンを保存できませんでした。通信の状態を確認して、もう一度選んでください。
          </p>
        )}
      </Section>
    </>
  );
}

/** カレンダーの「表示」: 開いたときの表示 (広い画面とスマホで別々)。 */
function CalendarDisplayPage() {
  const setting = useCalendarStartView();
  const [error, setError] = useState(false);
  useEffect(() => {
    void refreshCalendarStartView();
  }, []);
  const set = (patch: Partial<CalendarStartView>) => {
    setError(false);
    void changeCalendarStartView({ ...setting, ...patch }).then((ok) =>
      setError(!ok),
    );
  };
  return (
    <Section title="開いたときの表示">
      <SettingGroup>
        <SelectRow
          label="パソコン・タブレット"
          description="幅の広い画面 (768px 以上) で、カレンダーを開いたときの表示です。"
          value={setting.wide}
          onChange={(wide) => set({ wide })}
          options={[
            ["last", "前回の表示"],
            ["day", "日"],
            ["week", "週 (標準)"],
            ["month", "月"],
            ["year", "年"],
            ["agenda", "予定一覧"],
          ]}
        />
        <SelectRow
          label="スマートフォン"
          description="幅の狭い画面で、カレンダーを開いたときの表示です。"
          value={setting.narrow}
          onChange={(narrow) => set({ narrow })}
          options={[
            ["last", "前回の表示"],
            ["day", "日"],
            ["3day", "3 日 (標準)"],
            ["month", "月"],
            ["year", "年"],
            ["agenda", "一覧"],
          ]}
        />
      </SettingGroup>
      {error && (
        <p role="alert" className="text-destructive text-xs">
          開いたときの表示を保存できませんでした。通信の状態を確認して、もう一度選んでください。
        </p>
      )}
    </Section>
  );
}

/** 祝日名の言語の選択肢。 */
const HOLIDAY_LANGUAGE_OPTIONS: readonly (readonly [
  HolidayLanguage,
  string,
])[] = [
  ["ja", "日本語"],
  ["en", "英語"],
  ["local", "その国や地域の言語"],
];

/** 国や地域を足す選択肢の、何も選んでいない状態の値。 */
const HOLIDAY_ADD_NONE = "";

/**
 * カレンダーの「祝日」: 祝日を表示する国や地域 (複数) と、祝日名の言語。祝日はサーバーが
 * Google カレンダーの公開している祝日のカレンダーから取得する。
 */
function CalendarHolidaysPage() {
  const settings = useHolidaySettings();
  const [calendars, setCalendars] = useState<Calendar[] | null>(null);
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const addId = useId();
  const loadCalendars = useCallback((signal?: AbortSignal) => {
    listCalendars(signal)
      .then(setCalendars)
      .catch(() => {
        // 取得できなければ (オフラインなど)、取得の状態を出さない。
      });
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void refreshHolidaySettings({ force: true });
    loadCalendars(controller.signal);
    return () => controller.abort();
  }, [loadCalendars]);
  if (settings.status === "loading") {
    return <p className="text-muted-foreground text-sm">読み込み中…</p>;
  }
  if (settings.status === "error") {
    return (
      <p role="alert" className="text-destructive text-xs">
        祝日の設定を読み込めませんでした。通信の状態を確認して、ページを開き直してください。
      </p>
    );
  }
  if (settings.status !== "ready") {
    return (
      <p className="text-muted-foreground text-sm">
        このサーバーでは、祝日の国や地域を選べません。サーバーを更新すると選べるようになります。
      </p>
    );
  }
  const value = settings.value;
  const selected = selectedHolidayRegions(value);
  const available = availableHolidayRegions(value);
  const full = selected.length >= MAX_HOLIDAY_REGIONS;
  const change = (next: HolidaySettings) => {
    setError(false);
    setSaving(true);
    void changeHolidaySettings(next).then((saved) => {
      setSaving(false);
      setError(!saved);
      // 足した国や地域の取得の状態を出し直す。
      loadCalendars();
    });
  };
  const regionName = (region: HolidayRegion) =>
    value.language === "en" ? region.en : region.ja;
  const status = (region: HolidayRegion): string | undefined => {
    // 保存中は、足したばかりの国や地域のカレンダーがまだ無い。
    if (calendars === null) return undefined;
    const calendar = holidayCalendarOf(calendars, region, value);
    if (!calendar) return saving ? "祝日を取得しています…" : undefined;
    if (calendar.lastError) {
      return region.id === "jp"
        ? `${calendar.lastError} 取得できるまでは、Orbit が持っている祝日を表示します。`
        : calendar.lastError;
    }
    if (!calendar.lastSyncedAt) {
      return region.id === "jp"
        ? "祝日をまだ取得していません。取得できるまでは、Orbit が持っている祝日を表示します。"
        : "祝日をまだ取得していません。しばらくすると表示されます。";
    }
    return undefined;
  };
  return (
    <>
      <Section
        title="国や地域"
        description="選んだ国や地域の祝日を、カレンダーの「祝日」にまとめて表示します。祝日は Google カレンダーが公開している祝日のデータから 1 日に 1 回取得し、取得できないときは前回の祝日をそのまま表示します。"
      >
        <SettingGroup>
          {selected.length === 0 && (
            <div className="px-3 py-2.5">
              <p className="text-muted-foreground text-sm">
                国や地域を選んでいないので、祝日は表示しません。
              </p>
            </div>
          )}
          {selected.map((region) => (
            <SettingRow
              key={region.id}
              label={regionName(region)}
              description={status(region)}
            >
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`${regionName(region)}の祝日を外す`}
                title="外す"
                onClick={() =>
                  change({
                    ...value,
                    regions: value.regions.filter((id) => id !== region.id),
                  })
                }
              >
                <XIcon />
              </Button>
            </SettingRow>
          ))}
          <SettingRow
            label="国や地域を追加"
            labelFor={addId}
            description={
              full
                ? `選べるのは ${MAX_HOLIDAY_REGIONS} か所までです。`
                : undefined
            }
          >
            <Select
              items={[
                { value: HOLIDAY_ADD_NONE, label: "選択…" },
                ...available.map((region) => ({
                  value: region.id,
                  label: regionName(region),
                })),
              ]}
              value={HOLIDAY_ADD_NONE}
              disabled={full || available.length === 0}
              onValueChange={(id) => {
                if (!id || value.regions.includes(id)) return;
                change({ ...value, regions: [...value.regions, id] });
              }}
            >
              <SelectTrigger id={addId} size="sm" className="max-w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end" className="w-auto">
                {available.map((region) => (
                  <SelectItem key={region.id} value={region.id}>
                    {regionName(region)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingRow>
        </SettingGroup>
        {selected.length > 1 && (
          <SettingGroup>
            <SelectRow
              label="休日の色にする祝日"
              description="この国や地域の祝日の日付を、日曜日と同じ色にします。ほかの国や地域の祝日は、予定として表示するだけです。"
              value={selected[0]?.id ?? ""}
              onChange={(id) =>
                change({
                  ...value,
                  regions: [id, ...value.regions.filter((item) => item !== id)],
                })
              }
              options={selected.map((region) => [
                region.id,
                regionName(region),
              ])}
            />
          </SettingGroup>
        )}
        {error && (
          <p role="alert" className="text-destructive text-xs">
            変更を保存できませんでした。通信の状態を確認して、もう一度お試しください。
          </p>
        )}
      </Section>
      <Section title="祝日名">
        <SettingGroup>
          <SelectRow
            label="祝日名の言語"
            description="Google のデータで日本語の名前があるのは日本の祝日だけなので、「日本語」ではほかの国や地域の祝日は英語になります。「その国や地域の言語」では、ドイツの祝日はドイツ語、韓国の祝日は韓国語のように表示します。"
            value={value.language}
            onChange={(language) => change({ ...value, language })}
            options={HOLIDAY_LANGUAGE_OPTIONS}
          />
        </SettingGroup>
      </Section>
      <Section title="行事">
        <SettingGroup>
          <SwitchRow
            label="祝日以外の行事も表示"
            description="大晦日・ひな祭り・クリスマスなど、休みではない行事も表示します。行事の日は休日の色にしません。"
            checked={value.observances}
            onChange={(observances) => change({ ...value, observances })}
          />
        </SettingGroup>
      </Section>
    </>
  );
}

/** カレンダーの「予定の通知」: 予定の通知の内容と、カレンダーごとの通知。 */
function CalendarNotificationsPage({
  accounts,
}: {
  accounts: Account[] | null;
}) {
  const calendarSettings = useCalendarNotificationSettings();
  useEffect(() => {
    void refreshCalendarNotificationSettings({ force: true });
  }, []);
  if (calendarSettings.status === "loading") {
    return <p className="text-muted-foreground text-sm">読み込み中…</p>;
  }
  if (calendarSettings.status === "error") {
    return (
      <p role="alert" className="text-destructive text-xs">
        予定の通知の設定を読み込めませんでした。通信の状態を確認して、ページを開き直してください。
      </p>
    );
  }
  if (calendarSettings.status !== "ready") return null;
  return (
    <>
      <CalendarNotificationSection />
      <CalendarNotifyList accounts={accounts} />
    </>
  );
}

/** この端末で、予定の通知がどこまで届くか (設計 10 章の 1)。 */
function deviceCalendarDescription(status: NotificationStatus): string {
  if (isNativeApp()) {
    return "予定の通知を出します。アプリを閉じていても届きますが、リマインダーは数分遅れることがあります。";
  }
  if (isDesktopApp()) {
    const windows =
      typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);
    return windows
      ? "予定の通知を出します。アプリを終了していても、予約済みのリマインダーは届きます。"
      : "予定の通知を出します。ウィンドウを閉じていても、アプリを終了するまで届きます。";
  }
  return status === "push"
    ? "予定の通知を出します。この画面を閉じていても届きます。"
    : "予定の通知を出します。この画面を開いている間だけ届きます。";
}

/**
 * この端末の予定の通知 (localStorage の calendar.notifications)。未設定は新着メールと同じ。
 * 通知そのもの (ブラウザー・端末の許可と送り先の登録) は新着メールの欄で入れる。
 */
function DeviceCalendarNotificationCard({
  notificationStatus,
}: {
  notificationStatus: NotificationStatus;
}) {
  const stored = useStoredDeviceCalendarNotifications();
  const available =
    notificationStatus === "page" || notificationStatus === "push";
  const enabled = available && deviceCalendarEnabledFrom(stored, available);
  return (
    <div
      className="flex items-center gap-3 rounded-lg border p-3"
      data-device-calendar-notifications
    >
      <span className="flex h-5 shrink-0 items-center self-start">
        {enabled ? (
          <BellIcon className="size-4 shrink-0" aria-hidden="true" />
        ) : (
          <BellOffIcon
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-medium text-sm">予定: {enabled ? "オン" : "オフ"}</p>
        <p className="text-muted-foreground text-xs leading-relaxed">
          {!available
            ? "この端末の通知をオンにすると、予定のリマインダーと招待の通知も選べます。"
            : enabled
              ? deviceCalendarDescription(notificationStatus)
              : "予定のリマインダーや招待が届いても、この端末には通知しません。"}
        </p>
      </div>
      {available && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => setDeviceCalendarNotifications(!enabled)}
        >
          {enabled ? "オフにする" : "オンにする"}
        </Button>
      )}
    </div>
  );
}

/** 予定の通知 (設計 10 章の 2)。 */
function CalendarNotificationSection() {
  const settings = useCalendarNotificationSettings();
  const [error, setError] = useState(false);
  if (settings.status !== "ready") return null;
  const { calendarNotifications: value, timeZone } = settings.value;
  const change = (
    patch: Parameters<typeof changeCalendarNotificationSettings>[0],
  ) => {
    setError(false);
    void changeCalendarNotificationSettings(patch).then((saved) =>
      setError(!saved),
    );
  };
  const deviceTimeZone = currentTimeZone();
  return (
    <Section title="予定の通知">
      <SettingGroup>
        <div className="px-3 py-2.5">
          <p className="text-muted-foreground text-xs leading-relaxed">
            カレンダーの予定の通知を設定します。
          </p>
        </div>
        <SwitchRow
          label="新しい招待"
          description="ほかの人から予定に招待されたときに知らせます。"
          checked={value.invites}
          onChange={(invites) => change({ invites })}
        />
        <SwitchRow
          label="招待された予定の変更と取り消し"
          description="招待された予定の日時や場所が変わったとき、取り消されたときに知らせます。"
          checked={value.changes}
          onChange={(changes) => change({ changes })}
        />
        <ReminderRowsSetting
          label="終日の予定の既定の通知"
          description="「既定の通知を使う」にしている終日の予定に使います。「当日」「前日」「何日前」と時刻で決めます。カレンダーごと・予定ごとに変えることもできます。"
          allDay
          rows={value.allDayReminders}
          onChange={(allDayReminders) => change({ allDayReminders })}
        />
        <ReminderRowsSetting
          label="時刻のある予定の既定の通知"
          description="「既定の通知を使う」にしている時刻のある予定に使います。開始の何分・何時間・何日・何週前かで決めます。Google・Outlook のカレンダーでは、新しく作る予定にこの通知を書き込みます (通知が 1 つも無いときは、それぞれのサービスの既定)。Outlook は通知を 1 つしか持てないので、いちばん早いものを登録し、2 回目以降は Outlook の再通知で知らせます。"
          allDay={false}
          rows={value.timedReminders}
          onChange={(timedReminders) => change({ timedReminders })}
        />
        <SwitchRow
          label="通知に予定の内容を出す"
          description="オフにすると、サーバーから届く通知には予定の題名や場所を出さず、「予定のリマインダー」「新しい招待」とだけ出します。"
          checked={value.detail === "full"}
          onChange={(on) => change({ detail: on ? "full" : "private" })}
        />
        <SettingRow
          label="タイムゾーン"
          description="終日の予定の通知の時刻を決めるのに使います。"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm" data-calendar-time-zone>
              {timeZone ?? "未設定"}
              {timeZone !== null && timeZone === deviceTimeZone && (
                <span className="text-muted-foreground"> (この端末と同じ)</span>
              )}
            </span>
            {deviceTimeZone && timeZone !== deviceTimeZone && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => change({ timeZone: deviceTimeZone })}
              >
                この端末に合わせる
              </Button>
            )}
          </div>
        </SettingRow>
      </SettingGroup>
      {error && (
        <p role="alert" className="text-destructive text-xs">
          予定の通知の設定を保存できませんでした。通信の状態を確認して、もう一度お試しください。
        </p>
      )}
    </Section>
  );
}

function currentTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  } catch {
    return null;
  }
}

/**
 * カレンダーごとの通知 (設計 2.5、10 章の 3)。メールの「アカウントごとの通知」と同じ形で、
 * サイドバーと同じまとまり (アカウントごと、Orbit、購読、その他) に分けて、見出しにアカウントの
 * 印・名前・アドレスを出す。誕生日・祝日はサイドバーと同じく 1 つずつにまとめ、切り替えは
 * 中身のカレンダーすべてに効かせる。
 */
function CalendarNotifyList({ accounts }: { accounts: Account[] | null }) {
  const [calendars, setCalendars] = useState<Calendar[] | null>(null);
  // アカウントの並びとカテゴリの見出しは、メールのサイドバーに合わせる。
  const order = useSidebarOrder();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    listCalendars(controller.signal)
      .then(setCalendars)
      .catch(() => {
        // 取得できなければ (オフラインなど) 節を出さない。
      });
    return () => controller.abort();
  }, []);
  // 古いサーバー (notify が無い) とカレンダーが無いときは出さない。
  const shown = calendars?.filter(calendarNotifySupported) ?? [];
  if (shown.length === 0 || calendars === null) return null;
  const groups = groupCalendars(shown, accounts ?? [], {
    // アカウントの一覧を取得できていなければ、名前の分からないまとまりも出す。
    unknownAccounts: accounts === null,
    order,
  }).filter((group) => group.calendars.length > 0);
  // 色はサイドバー (calendar-app の colorOf) と同じ決め方にする。
  const merged = mergeCalendars(calendars);
  const colorOf = (calendar: Calendar) => {
    const target = mergeColorSource(calendar, merged);
    return calendarColor(
      target,
      Math.max(
        0,
        calendars.findIndex((item) => item.id === target.id),
      ),
      (accountId) => accountColorHex(accounts ?? [], accountId),
    );
  };
  const replace = (list: readonly Calendar[]) =>
    setCalendars(
      (current) =>
        current?.map(
          (item) => list.find((changed) => changed.id === item.id) ?? item,
        ) ?? null,
    );
  const toggle = (calendar: Calendar, on: boolean) => {
    // まとめた「誕生日」「祝日」は、中身のカレンダーをすべて同じ設定にする。
    const members = mergedMembers(calendar);
    // 押してすぐ画面に反映し、保存できなければ元に戻す。
    replace(members.map((member) => ({ ...member, notify: on })));
    setError(null);
    Promise.all(
      members.map((member) => saveCalendarNotify(member, { notify: on })),
    )
      .then(replace)
      .catch((reason) => {
        replace(members);
        setError(
          reason instanceof CalendarNotifyUnsupportedError
            ? "このサーバーでは、カレンダーごとの通知を変えられません。"
            : "変更を保存できませんでした。通信の状態を確認して、もう一度お試しください。",
        );
      });
  };
  return (
    <Section
      title="カレンダーごとの通知"
      description="予定のリマインダーと招待を通知するカレンダーを選べます。購読・祝日・誕生日のカレンダーは、最初はオフです。"
    >
      <AccountCategorySections
        items={groups}
        accountOf={(group) => group.mark?.account ?? { id: group.key }}
      >
        {(list) => (
          <div className="flex flex-col gap-3">
            {list.map((group) => (
              <SettingGroup key={group.key}>
                <div
                  className="flex items-center gap-3 px-3 py-2.5"
                  data-calendar-notify-group={group.key}
                >
                  <span className="flex size-6 shrink-0 items-center justify-center">
                    <CalendarGroupMark group={group} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-sm">{group.name}</p>
                    {group.sub && (
                      <p className="truncate text-muted-foreground text-xs">
                        {group.sub}
                      </p>
                    )}
                  </div>
                </div>
                {group.calendars.map((calendar) => (
                  <SwitchRow
                    key={calendar.id}
                    label={calendar.name}
                    leading={
                      <span
                        aria-hidden="true"
                        className="mt-1 size-3 shrink-0 rounded-sm"
                        style={{ backgroundColor: colorOf(calendar) }}
                      />
                    }
                    checked={calendar.notify === true}
                    onChange={(on) => toggle(calendar, on)}
                  />
                ))}
              </SettingGroup>
            ))}
          </div>
        )}
      </AccountCategorySections>
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
    </Section>
  );
}

function SignaturesPage({
  accounts,
  onEditSignature,
  signatureRules,
  onAccountUpdated,
}: Props) {
  const defaultFormat = useDefaultComposeFormat();
  const [formatError, setFormatError] = useState(false);
  // ほかの端末で変えた内容を、ページを開いたときに取り込む。
  useEffect(() => {
    void refreshComposeFormat();
  }, []);
  const changeAccountFormat = (
    account: Account,
    composeFormat: ComposeFormat | null,
  ) => {
    // 選んですぐ画面に反映し、保存できなければ元に戻す。
    onAccountUpdated({ ...account, composeFormat });
    setFormatError(false);
    updateAccount(account.id, { composeFormat })
      .then(onAccountUpdated)
      .catch(() => {
        onAccountUpdated(account);
        setFormatError(true);
      });
  };
  return (
    <>
      <Section
        title="メールの形式"
        description="新しいメールや返信を書き始めるときの形式です。作成画面の「その他のオプション」で、メールごとに切り替えられます。テキストのみで書いたメールは、書式を付けずに送ります。"
      >
        <SettingGroup>
          <SelectRow
            label="既定の形式"
            value={defaultFormat}
            onChange={(format) => {
              setFormatError(false);
              void changeDefaultComposeFormat(format).then((saved) =>
                setFormatError(!saved),
              );
            }}
            options={[
              ["html", "書式付き (HTML)"],
              ["text", "テキストのみ"],
            ]}
          />
        </SettingGroup>
        {accounts && accounts.length > 1 && (
          <AccountCategorySections items={accounts} accountOf={sameAccount}>
            {(list) => (
              <SettingGroup>
                {list.map((account) => (
                  <SelectRow<"default" | ComposeFormat>
                    key={account.id}
                    label={account.displayName || account.email}
                    description={
                      account.displayName ? account.email : undefined
                    }
                    value={account.composeFormat ?? "default"}
                    onChange={(value) =>
                      changeAccountFormat(
                        account,
                        value === "default" ? null : value,
                      )
                    }
                    options={[
                      ["default", "既定に従う"],
                      ["html", "書式付き (HTML)"],
                      ["text", "テキストのみ"],
                    ]}
                  />
                ))}
              </SettingGroup>
            )}
          </AccountCategorySections>
        )}
        {formatError && (
          <p role="alert" className="text-destructive text-xs">
            メールの形式を保存できませんでした。通信の状態を確認して、もう一度お試しください。
          </p>
        )}
      </Section>
      <Section
        title="アカウントの署名"
        description="連絡先や会話ごとの署名が設定されていないときに使います。"
      >
        {accounts === null ? (
          <p className="text-muted-foreground text-sm">読み込み中…</p>
        ) : accounts.length === 0 ? (
          <p className="rounded-lg border border-dashed p-3 text-muted-foreground text-sm">
            メールアカウントがありません。
          </p>
        ) : (
          <AccountCategorySections items={accounts} accountOf={sameAccount}>
            {(list) => (
              <ul className="flex flex-col divide-y rounded-lg border">
                {list.map((account) => {
                  const has =
                    account.signatureHtml !== null &&
                    htmlHasContent(account.signatureHtml);
                  return (
                    <li
                      key={account.id}
                      className="flex items-center gap-3 p-3"
                    >
                      <AccountMark accounts={accounts} account={account} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-sm">
                          {account.displayName || account.email}
                        </p>
                        <p className="truncate text-muted-foreground text-xs">
                          {has ? "設定済み" : "未設定"}
                        </p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={`${account.email} の署名を${has ? "編集" : "設定"}`}
                        onClick={() => onEditSignature(account)}
                      >
                        <SignatureIcon />
                        {has ? "編集" : "設定"}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </AccountCategorySections>
        )}
      </Section>
      {signatureRules}
    </>
  );
}

function SystemPage({ user, syncStatus, devices, onSignOut }: Props) {
  return (
    <>
      <Section title="同期">
        <div className="flex flex-col gap-2 rounded-lg border p-3">
          <SyncIndicator status={syncStatus} />
          <p className="text-muted-foreground text-xs">
            {devices > 0
              ? `現在接続している端末: ${devices} 台 (この端末を含む)`
              : "現在接続している端末の数は、サーバーに接続すると表示されます。"}
          </p>
        </div>
      </Section>

      <Section title="ログイン中の利用者">
        <div className="flex items-center gap-3 rounded-lg border p-3">
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium text-sm">{user.name}</p>
            <p className="truncate text-muted-foreground text-xs">
              {user.email}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={onSignOut}>
            <LogOutIcon />
            ログアウト
          </Button>
        </div>
      </Section>

      {canBecomeDefaultApp() && (
        <Section title="既定のアプリ">
          <DefaultAppSettings />
        </Section>
      )}

      <Section
        title="この端末の設定"
        description="外観、フォント、メール一覧、メールの表示と、操作のうちこの端末に保存している設定を、初期設定に戻します。アカウントや署名など、サーバーに保存している設定は変わりません。"
      >
        <div>
          <Button variant="outline" size="sm" onClick={resetPreferences}>
            <RotateCcwIcon />
            この端末の設定を初期設定に戻す
          </Button>
        </div>
      </Section>
    </>
  );
}

function Section(props: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h3 className="font-semibold text-base">{props.title}</h3>
        {props.description && (
          <p className="text-muted-foreground text-sm">{props.description}</p>
        )}
      </div>
      {props.children}
    </section>
  );
}

/** プロフィール写真が無いときの説明。Google で写真の権限が無ければ、ログインし直すボタンを出す。 */
function AccountPhotoMissing({
  account,
  onReauth,
}: {
  account: Account;
  onReauth: Props["onReauth"];
}) {
  if (account.photoConsent === "required") {
    return (
      <>
        <p className="text-muted-foreground text-xs max-sm:text-sm">
          Google の写真を使うには、Google にログインし直してください。
          メールやカレンダーは、ログインし直さなくてもこのまま使えます。画像を選んで載せることもできます。
        </p>
        <Button
          variant="outline"
          size="sm"
          className="max-sm:h-10"
          onClick={() => onReauth(account)}
        >
          Google にログインし直す
        </Button>
      </>
    );
  }
  return (
    <p className="text-muted-foreground text-xs max-sm:text-sm">
      {account.photoConsent === "granted"
        ? "このアカウントにはプロフィール写真がありません。画像を選んで載せることもできます。"
        : "画像を選ぶと、このアカウントのアイコンにできます。"}
    </p>
  );
}

/** 表示名・アイコン・色の見出し。Label (leading-none) と同じ高さにそろえる。 */
const FIELD_LABEL_CLASS = "font-medium text-sm leading-none";

/**
 * 設定のアカウントの詳細 (/settings/common/accounts/<ID>)。表示名・アイコン・色、使う機能、
 * 受信の設定、署名・サーバー設定、削除を、節に分けて並べる。
 */
function AccountDetail({
  account,
  accounts,
  onBack,
  onDelete,
  onEditSignature,
  onReauth,
  onUpdated,
  onOpenAccount,
}: {
  account: Account;
  accounts: Account[];
  /** アカウントの一覧へ戻る。 */
  onBack: () => void;
  onDelete: Props["onDelete"];
  onEditSignature: Props["onEditSignature"];
  onReauth: Props["onReauth"];
  onUpdated: Props["onAccountUpdated"];
  /** ほかのアカウント (共有メールボックスと親) の詳細へ移る。 */
  onOpenAccount: (account: string) => void;
}) {
  const id = useId();
  const [name, setName] = useState(account.displayName ?? "");
  const [error, setError] = useState<string | null>(null);
  // ほかの端末で変わった表示名を、入力していない間は反映する。
  const [shownName, setShownName] = useState(account.displayName);
  if (shownName !== account.displayName) {
    setShownName(account.displayName);
    setName(account.displayName ?? "");
  }
  const problem = accountProblems[account.status];
  const provider = oauthProviderOf(account);
  const [editingServer, setEditingServer] = useState(false);
  const [addingShared, setAddingShared] = useState(false);
  const color = accountColorHex(accounts, account.id);
  /** 共有メールボックスなら、権限を持つ親のアカウント (一覧に無ければ undefined)。 */
  const shared = Boolean(account.sharedParentId);
  const sharedParent = shared
    ? accounts.find((item) => item.id === account.sharedParentId)
    : undefined;

  const save = (patch: Parameters<typeof updateAccount>[1]) => {
    setError(null);
    updateAccount(account.id, patch)
      .then(onUpdated)
      .catch(() => {
        setError("変更を保存できませんでした。もう一度お試しください。");
        setName(account.displayName ?? "");
      });
  };
  const saveName = () => {
    const next = name.trim() || null;
    if (next !== account.displayName) save({ displayName: next });
  };
  const chooseColor = (next: string | null) => {
    if (next === account.color) return;
    saveNow({ color: next });
  };
  const photoUrl = useAccountPhoto(account.id, account.photoHash);
  const photoShown = showsAccountPhoto(account);
  const chooseIcon = (next: AccountIconName | null) => {
    // 「アイコンを外す」は、写真も出さずに色の点にする。
    if (next === null) {
      if (account.icon !== null || photoShown) {
        saveNow({ icon: null, photoIcon: false });
      }
      return;
    }
    if (next === account.icon) return;
    saveNow({ icon: next });
  };
  const choosePhoto = () => saveNow({ icon: null, photoIcon: true });
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const uploadPhoto = (file: File) => {
    setPhotoBusy(true);
    setPhotoError(null);
    squarePhoto(file)
      .then((image) => uploadAccountPhoto(account.id, image))
      .then((updated) => {
        onUpdated(updated);
        // 載せた画像は、選んでいたアイコンより優先して使う。
        if (updated.icon !== null || updated.photoIcon === false) {
          return updateAccount(account.id, {
            icon: null,
            photoIcon: true,
          }).then(onUpdated);
        }
      })
      .catch(() =>
        setPhotoError(
          "画像を載せられませんでした。JPEG・PNG・GIF・WebP の画像をお試しください。",
        ),
      )
      .finally(() => setPhotoBusy(false));
  };
  const removePhoto = () => {
    setPhotoBusy(true);
    setPhotoError(null);
    removeAccountPhoto(account.id)
      .then(onUpdated)
      .catch(() =>
        setPhotoError("画像を外せませんでした。もう一度お試しください。"),
      )
      .finally(() => setPhotoBusy(false));
  };
  const saveNow = (
    patch:
      | { color: string | null }
      | { icon: AccountIconName | null }
      | { icon: null; photoIcon: boolean }
      | { allowLegacyTls: boolean }
      | { pushConnections: number | null }
      | { popLeaveOnServer: boolean }
      | { popDeleteAfterDays: number | null }
      | { sharedSentTo: SharedSentTo },
  ) => {
    // 押してすぐ画面に反映し、保存できなければ元に戻す。
    onUpdated({ ...account, ...patch });
    setError(null);
    updateAccount(account.id, patch)
      .then(onUpdated)
      .catch(() => {
        onUpdated(account);
        setError("変更を保存できませんでした。もう一度お試しください。");
      });
  };

  const title = account.displayName || account.email;
  /** この親のアカウントにぶら下がる共有メールボックス。 */
  const sharedChildren = shared
    ? []
    : accounts.filter((item) => item.sharedParentId === account.id);
  const canAddShared =
    account.protocol === "graph" && !shared && account.mailEnabled !== false;
  const signatureSet = Boolean(
    account.signatureHtml && htmlHasContent(account.signatureHtml),
  );
  /** 受信の節に出す行があるか (IMAP・POP3 だけ)。 */
  const hasReceiving =
    account.protocol === "imap" || account.protocol === "pop3";
  const reauthLabel =
    provider === "google"
      ? "Google にログインし直す"
      : "Microsoft にログインし直す";

  return (
    <div
      className="flex flex-col gap-8"
      data-settings-account-detail={account.id}
    >
      <div className="flex flex-col gap-3">
        {/* 広い画面だけ。狭い画面では見出しの「戻る」で一覧へ戻る。 */}
        <Button
          variant="ghost"
          size="sm"
          onClick={onBack}
          data-settings-account-back=""
          className="-ml-2 self-start text-muted-foreground @max-3xl:hidden"
        >
          <ChevronLeftIcon />
          アカウント
        </Button>
        <div className="flex items-center gap-3">
          <AccountMark accounts={accounts} account={account} size="lg" />
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-semibold text-lg">{title}</h2>
            <DialogDescription className="truncate text-muted-foreground text-sm">
              {account.email}
            </DialogDescription>
            <p className="truncate text-muted-foreground text-xs">
              {accountKindLabel(account, accounts)}
            </p>
          </div>
        </div>
        {problem && (
          <div className="flex flex-col items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
            <p className="flex items-start gap-1.5 text-destructive text-sm">
              <CircleAlertIcon
                className="mt-0.5 size-4 shrink-0"
                aria-hidden="true"
              />
              <span className="line-clamp-4">
                {account.lastError
                  ? `${problem}: ${account.lastError}`
                  : problem}
              </span>
            </p>
            {account.status === "auth_required" && provider ? (
              <Button size="sm" onClick={() => onReauth(account)}>
                {reauthLabel}
              </Button>
            ) : (
              !shared &&
              canEditServer(account) && (
                <Button size="sm" onClick={() => setEditingServer(true)}>
                  <ServerIcon />
                  サーバー設定を確認
                </Button>
              )
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="text-destructive text-xs">
            {error}
          </p>
        )}
      </div>

      <Section title="表示">
        {/* スマホ幅は 1 行目に表示名、2 行目にアイコンと色。広い画面ではアイコン・表示名・色を 1 行に。 */}
        <div className="flex flex-wrap items-start gap-x-3 gap-y-3">
          <div className="flex flex-col gap-2">
            <span id={`${id}-icon`} className={FIELD_LABEL_CLASS}>
              アイコン
            </span>
            <IconPicker
              compact
              value={account.icon}
              onChange={chooseIcon}
              labelledBy={`${id}-icon`}
              colorClass={ACCOUNT_TEXT_CLASS}
              dotClass={ACCOUNT_DOT_CLASS}
              colorStyle={accountColorStyle(color)}
              photo={
                account.photoConsent === undefined
                  ? undefined
                  : {
                      url: photoUrl,
                      selected:
                        account.icon === null && account.photoIcon !== false,
                      onSelect: choosePhoto,
                      uploaded: account.photoSource === "upload",
                      onUpload: uploadPhoto,
                      onRemoveUpload: removePhoto,
                      busy: photoBusy,
                      error: photoError,
                      missing: (
                        <AccountPhotoMissing
                          account={account}
                          onReauth={onReauth}
                        />
                      ),
                    }
              }
            />
          </div>
          <div className="order-first flex min-w-0 basis-full flex-col gap-2 sm:order-none sm:flex-1 sm:basis-0">
            <Label htmlFor={`${id}-name`}>表示名</Label>
            <Input
              id={`${id}-name`}
              value={name}
              maxLength={200}
              placeholder={account.email}
              autoComplete="off"
              onChange={(event) => setName(event.target.value)}
              onBlur={saveName}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !isImeKey(event.nativeEvent)) {
                  event.currentTarget.blur();
                }
              }}
              className="h-9"
            />
          </div>
          <div className="flex flex-col gap-2">
            <span id={`${id}-color`} className={FIELD_LABEL_CLASS}>
              色
            </span>
            <ColorPicker
              value={color}
              chosen={account.color !== null}
              onChange={chooseColor}
              labelledBy={`${id}-color`}
              triggerClassName="h-9 pointer-coarse:h-11"
            />
          </div>
        </div>
      </Section>

      {/* 共有メールボックスはメールだけ (カレンダーは扱わない)。 */}
      {!shared && (
        <AccountFeaturesSetting account={account} onUpdated={onUpdated} />
      )}

      {shared && (
        <Section title="共有メールボックス">
          <div className="flex flex-wrap items-start gap-3">
            <div className="min-w-0 flex-1 basis-48">
              <p id={`${id}-shared-sent`} className="font-medium text-sm">
                送ったメールの控え
              </p>
              <p className="text-muted-foreground text-xs leading-relaxed">
                この共有メールボックスから送ったメールを、どちらの送信済みに残すかを選びます。
              </p>
            </div>
            <Select
              items={sharedSentToOptions(sharedParent?.email ?? "自分")}
              value={account.sharedSentTo ?? "shared"}
              onValueChange={(next) => {
                if (next === "shared" || next === "parent") {
                  saveNow({ sharedSentTo: next });
                }
              }}
            >
              <SelectTrigger
                size="sm"
                aria-labelledby={`${id}-shared-sent`}
                className="max-w-full shrink-0"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end" className="w-auto">
                {sharedSentToOptions(sharedParent?.email ?? "自分").map(
                  (option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ),
                )}
              </SelectContent>
            </Select>
          </div>
          {sharedParent && (
            <div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => onOpenAccount(sharedParent.id)}
              >
                <UsersIcon />
                {sharedParent.displayName || sharedParent.email} の設定を開く
              </Button>
            </div>
          )}
        </Section>
      )}

      {hasReceiving && (
        <Section title="受信">
          <div className="flex flex-col gap-4">
            {/* 接続先を手で設定したアカウントだけ。Gmail や iCloud は新しい TLS に対応している。 */}
            {(account.protocol === "imap" || account.protocol === "pop3") &&
              (account.provider === "generic" || account.allowLegacyTls) && (
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p id={`${id}-legacy-tls`} className="font-medium text-sm">
                      古い TLS のサーバーへの接続を許可する
                    </p>
                    <p className="text-muted-foreground text-xs leading-relaxed">
                      安全な再ネゴシエーション (RFC 5746)
                      に対応していないサーバー向けです。安全性が下がるため、接続できない場合にだけオンにしてください。
                    </p>
                  </div>
                  <Switch
                    aria-labelledby={`${id}-legacy-tls`}
                    checked={account.allowLegacyTls}
                    onCheckedChange={(checked) =>
                      saveNow({ allowLegacyTls: checked })
                    }
                  />
                </div>
              )}

            {/* Microsoft (Graph) は変更通知で全フォルダの変化が届き、POP3 にはフォルダが無いので、IMAP のアカウントだけ。 */}
            {account.protocol === "imap" && (
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p
                    id={`${id}-push-connections`}
                    className="font-medium text-sm"
                  >
                    受信トレイ以外のフォルダの変更をすぐに受け取る
                  </p>
                  <p className="text-muted-foreground text-xs leading-relaxed">
                    受信トレイ以外のフォルダ用に追加する接続の本数です。対応しているサーバーでは、1
                    本ですべてのフォルダの変更を受け取ります。対応していないサーバーでは、迷惑メールや送信済みなどの重要なフォルダから順に
                    1 本ずつ使い、残りのフォルダは 2
                    分ごとに確認します。ほかのメールソフトで「接続が多すぎる」と表示される場合は、減らしてください。
                  </p>
                </div>
                <Select
                  items={PUSH_CONNECTION_OPTIONS}
                  value={String(account.pushConnections ?? "auto")}
                  onValueChange={(next) =>
                    saveNow({
                      pushConnections: next === "auto" ? null : Number(next),
                    })
                  }
                >
                  <SelectTrigger
                    size="sm"
                    aria-labelledby={`${id}-push-connections`}
                    className="shrink-0"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent align="end" className="w-auto">
                    {PUSH_CONNECTION_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {/* POP3 のアカウントだけ。受信したメールをサーバーに残すかどうかと、消すまでの日数。 */}
            {account.protocol === "pop3" && (
              <>
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p id={`${id}-pop-leave`} className="font-medium text-sm">
                      受信したメールをサーバーに残す
                    </p>
                    <p className="text-muted-foreground text-xs leading-relaxed">
                      オフにすると、受信したメールをサーバーから削除します。ほかの端末やメールソフトでは受け取れなくなります。
                    </p>
                  </div>
                  <Switch
                    aria-labelledby={`${id}-pop-leave`}
                    checked={account.popLeaveOnServer}
                    onCheckedChange={(checked) =>
                      saveNow({ popLeaveOnServer: checked })
                    }
                  />
                </div>
                {account.popLeaveOnServer && (
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p
                        id={`${id}-pop-delete`}
                        className="font-medium text-sm"
                      >
                        サーバーから削除するまでの日数
                      </p>
                      <p className="text-muted-foreground text-xs leading-relaxed">
                        受信してから選んだ日数がたったメールを、サーバーから削除します。このアプリで完全に削除したメールは、日数に関係なくサーバーからも削除します。
                      </p>
                    </div>
                    <Select
                      items={popDeleteOptions(account.popDeleteAfterDays)}
                      value={
                        account.popDeleteAfterDays === null
                          ? "never"
                          : String(account.popDeleteAfterDays)
                      }
                      onValueChange={(next) =>
                        saveNow({
                          popDeleteAfterDays:
                            next === "never" || next === null
                              ? null
                              : Number(next),
                        })
                      }
                    >
                      <SelectTrigger
                        size="sm"
                        aria-labelledby={`${id}-pop-delete`}
                        className="shrink-0"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent align="end" className="w-auto">
                        {popDeleteOptions(account.popDeleteAfterDays).map(
                          (option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ),
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <PopNotice />
              </>
            )}
          </div>
        </Section>
      )}

      <Section
        title="署名"
        description="このアカウントから送るメールに付ける署名です。連絡先・会話ごとの署名は、メールの「作成と署名」で設定します。"
      >
        <div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onEditSignature(account)}
          >
            <SignatureIcon />
            {signatureSet ? "署名を編集" : "署名を設定"}
          </Button>
        </div>
      </Section>

      {/* 共有メールボックスは、親のアカウントの接続を使う。 */}
      {!shared && (
        <Section
          title="サーバー"
          description="受信・送信のサーバーへの接続を確認・変更します。"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEditingServer(true)}
            >
              <ServerIcon />
              サーバー設定
            </Button>
            {account.status === "auth_required" && provider && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => onReauth(account)}
              >
                {reauthLabel}
              </Button>
            )}
          </div>
        </Section>
      )}

      {(canAddShared || sharedChildren.length > 0) && (
        <Section
          title="共有メールボックス"
          description="このアカウントの権限で使う共有メールボックスです。アカウントの一覧では、このアカウントの下に並びます。"
        >
          {sharedChildren.length > 0 && (
            <ul className="flex flex-col divide-y overflow-hidden rounded-lg border">
              {sharedChildren.map((child) => (
                <li key={child.id}>
                  <button
                    type="button"
                    data-settings-account={child.id}
                    onClick={() => onOpenAccount(child.id)}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
                  >
                    <AccountMark accounts={accounts} account={child} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-sm">
                        {child.displayName || child.email}
                      </span>
                      <span className="block truncate text-muted-foreground text-xs">
                        {child.email}
                      </span>
                    </span>
                    <ChevronRightIcon
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {canAddShared && (
            <div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setAddingShared(true)}
              >
                <UsersIcon />
                共有メールボックスを追加
              </Button>
            </div>
          )}
        </Section>
      )}

      <Section
        title="アカウントを削除"
        description={
          shared
            ? "この共有メールボックスを Orbit から削除します。メールサーバー上のメールは削除されません。"
            : "このアカウントを Orbit から削除します。同期済みのメールは Orbit から消えますが、メールサーバー上のメールは削除されません。"
        }
      >
        <div>
          <Button
            variant="outline"
            size="sm"
            aria-label={`${account.email} を削除`}
            onClick={() => onDelete(account)}
            className="text-destructive hover:text-destructive"
          >
            <Trash2Icon />
            削除
          </Button>
        </div>
      </Section>
      <AccountServerDialog
        account={editingServer ? account : null}
        onOpenChange={setEditingServer}
        onUpdated={onUpdated}
        onReauth={onReauth}
      />
      <SharedMailboxDialog
        parent={addingShared ? account : null}
        onOpenChange={setAddingShared}
        onAdded={onUpdated}
      />
    </div>
  );
}

/** 設定の行をまとめる枠。行の間に区切り線を引く。 */
function SettingGroup({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col divide-y rounded-lg border">{children}</div>
  );
}

function SettingRow(props: {
  label: string;
  labelFor?: string;
  labelId?: string;
  description?: string | undefined;
  /** 名前の左に出す印 (カレンダーの色など)。 */
  leading?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2.5">
      {props.leading && (
        <div className="flex min-w-0 flex-1 basis-48 items-start gap-2.5">
          {props.leading}
          <SettingRowLabel {...props} />
        </div>
      )}
      {!props.leading && <SettingRowLabel {...props} />}
      {props.children}
    </div>
  );
}

function SettingRowLabel(props: {
  label: string;
  labelFor?: string;
  labelId?: string;
  description?: string | undefined;
}) {
  return (
    <div className="min-w-0 flex-1 basis-48">
      {props.labelFor ? (
        <label htmlFor={props.labelFor} className="font-medium text-sm">
          {props.label}
        </label>
      ) : (
        <span id={props.labelId} className="font-medium text-sm">
          {props.label}
        </span>
      )}
      {props.description && (
        <p className="text-muted-foreground text-xs leading-relaxed">
          {props.description}
        </p>
      )}
    </div>
  );
}

type DateFormatField = {
  key: Exclude<keyof DateFormats, "relativeDays">;
  label: string;
  /** 選択肢に出す書式 (先頭が標準)。 */
  presets: readonly string[];
};

/** 日時の書式の設定項目。選択肢は Windows (日本語) の選択肢に合わせた。 */
const DATE_FORMAT_FIELDS: readonly DateFormatField[] = [
  {
    key: "shortDateFormat",
    label: "短い日付",
    presets: [
      "yyyy/MM/dd",
      "yyyy/M/d",
      "yy/MM/dd",
      "yy/M/d",
      "yyyy-MM-dd",
      "yyyy.MM.dd",
    ],
  },
  {
    key: "monthDayFormat",
    label: "月日 (今年の日付)",
    presets: ["M/d", "MM/dd", "M月d日", "M/d (ddd)"],
  },
  {
    key: "longDateFormat",
    label: "長い日付",
    presets: [
      "yyyy年M月d日 (ddd)",
      "yyyy年M月d日",
      "yyyy年MM月dd日",
      "yyyy年M月d日 dddd",
      "yyyy/M/d (ddd)",
    ],
  },
  {
    key: "shortTimeFormat",
    label: "短い時刻",
    presets: ["H:mm", "HH:mm", "tth:mm", "tt h:mm", "tt hh:mm"],
  },
  {
    key: "longTimeFormat",
    label: "長い時刻",
    presets: ["H:mm:ss", "HH:mm:ss", "tth:mm:ss", "tt h:mm:ss", "tt hh:mm:ss"],
  },
];

const CUSTOM_FORMAT = "custom";

/** 日時の書式を選ぶ行。選択肢から選ぶか、「カスタム」で書式を入力する。 */
function DateFormatRow(props: {
  field: DateFormatField;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const { field } = props;
  const isPreset = field.presets.includes(props.value);
  const [custom, setCustom] = useState(!isPreset);
  const [draft, setDraft] = useState(props.value);
  // 見本は、書式の違い (M と MM、H と h など) が見える固定の日時にする。
  const sample = new Date(2026, 0, 5, 14, 5, 9);
  const preview = formatDateWith(sample, custom ? draft : props.value);
  const options = [
    ...field.presets.map((format, index) => ({
      value: format,
      label: `${formatDateWith(sample, format)}${index === 0 ? " (標準)" : ""}`,
    })),
    { value: CUSTOM_FORMAT, label: "カスタム…" },
  ];
  const commit = () => {
    const next = draft.slice(0, DATE_FORMAT_MAX_LENGTH);
    if (!next.trim()) {
      setDraft(props.value);
      return;
    }
    props.onChange(next);
  };
  return (
    <div className="flex flex-col gap-2 px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-48">
          <label htmlFor={id} className="font-medium text-sm">
            {field.label}
          </label>
          <p className="text-muted-foreground text-xs tabular-nums leading-relaxed">
            例: {preview || "(空)"}
          </p>
        </div>
        <Select
          items={options}
          value={custom ? CUSTOM_FORMAT : props.value}
          onValueChange={(next) => {
            if (next === null) return;
            if (next === CUSTOM_FORMAT) {
              setDraft(props.value);
              setCustom(true);
              return;
            }
            setCustom(false);
            setDraft(next);
            props.onChange(next);
          }}
        >
          <SelectTrigger id={id} size="sm" className="max-w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end" className="w-auto">
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {custom && (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label={`${field.label}の書式`}
            value={draft}
            maxLength={DATE_FORMAT_MAX_LENGTH}
            autoComplete="off"
            spellCheck={false}
            placeholder={field.presets[0]}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !isImeKey(event.nativeEvent)) {
                event.currentTarget.blur();
              }
            }}
            className="h-8 min-w-0 flex-1 basis-48 font-mono"
          />
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              const standard = field.presets[0] ?? "";
              setCustom(false);
              setDraft(standard);
              props.onChange(standard);
            }}
          >
            標準に戻す
          </Button>
        </div>
      )}
    </div>
  );
}

/** カスタムの書式で使える記号の一覧。 */
const DATE_FORMAT_TOKENS: readonly (readonly [
  token: string,
  meaning: string,
])[] = [
  ["yyyy / yy", "年 (2026 / 26)"],
  ["M / MM", "月 (1 / 01)"],
  ["d / dd", "日 (5 / 05)"],
  ["ddd / dddd", "曜日 (火 / 火曜日)"],
  ["H / HH", "時、24 時間制 (9 / 09)"],
  ["h / hh", "時、12 時間制 (9 / 09)"],
  ["tt", "午前 / 午後"],
  ["m / mm", "分 (5 / 05)"],
  ["s / ss", "秒 (5 / 05)"],
  ["'文字'", "囲んだ文字をそのまま出す"],
];

function DateFormatHelp() {
  return (
    <Collapsible className="rounded-lg border">
      <CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left font-medium text-sm hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[panel-open]:rotate-90" />
        カスタムの書式で使える記号
      </CollapsibleTrigger>
      <CollapsibleContent className="px-3 pb-3">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
          {DATE_FORMAT_TOKENS.map(([token, meaning]) => (
            <div key={token} className="contents">
              <dt className="font-mono">{token}</dt>
              <dd className="text-muted-foreground">{meaning}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-muted-foreground text-xs">
          ほかの文字 (年・月・日・/・: など) はそのまま出ます。
        </p>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** 選択肢から 1 つ選ぶ行。値は文字列でも数でもよい。 */
function SelectRow<T extends string | number>(props: {
  label: string;
  description?: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly (readonly [value: T, label: string])[];
}) {
  const id = useId();
  return (
    <SettingRow
      label={props.label}
      labelFor={id}
      description={props.description}
    >
      <Select
        items={props.options.map(([value, label]) => ({
          value: String(value),
          label,
        }))}
        value={String(props.value)}
        onValueChange={(next) => {
          const option = props.options.find(
            ([value]) => String(value) === next,
          );
          if (option) props.onChange(option[0]);
        }}
      >
        <SelectTrigger id={id} size="sm" className="max-w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end" className="w-auto">
          {props.options.map(([value, label]) => (
            <SelectItem key={String(value)} value={String(value)}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingRow>
  );
}

/**
 * 既定の通知の行の一覧を置く欄 (予定の通知)。名前と説明の下に、行を並べる枠を出す。
 * 「通知を追加」で行を足し、行ごとに有効・無効を切り替える。
 */
function ReminderRowsSetting(props: {
  label: string;
  description?: string;
  allDay: boolean;
  rows: readonly DefaultReminder[];
  onChange: (rows: DefaultReminder[]) => void;
}) {
  return (
    <div
      className="flex flex-col gap-2 px-3 py-2.5"
      data-reminder-setting={props.allDay ? "all-day" : "timed"}
    >
      <div className="min-w-0">
        <span className="font-medium text-sm">{props.label}</span>
        {props.description && (
          <p className="text-muted-foreground text-xs leading-relaxed">
            {props.description}
          </p>
        )}
      </div>
      <DefaultReminderRows
        allDay={props.allDay}
        rows={props.rows}
        label={props.label}
        onChange={props.onChange}
      />
    </div>
  );
}

/** ほかのフォルダ用に足す接続の本数の選択肢 (サーバー側の上限は 8 本)。 */
/** アカウントの一覧に出す受信方式の名前。 */
const RECEIVING_LABELS: Record<Account["protocol"], string> = {
  imap: "IMAP",
  pop3: "POP3",
  graph: "Microsoft Graph",
};

const PUSH_CONNECTION_OPTIONS = [
  { value: "auto", label: "自動" },
  { value: "0", label: "使わない" },
  ...[1, 2, 3, 4, 5, 6, 8].map((count) => ({
    value: String(count),
    label: `${count} 本まで`,
  })),
];

/**
 * トラックパッドの動きの記録 (スワイプの反応の調査用)。オンにしてからスワイプし、
 * 記録をコピーして送ってもらう。記録はこの端末のメモリーにだけ残る。
 */
function WheelLogRow() {
  const log = useWheelLog();
  const id = useId();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(wheelLogText());
      showNotice(`${log.count} 件の記録をコピーしました。`, "info");
    } catch {
      showNotice("記録をコピーできませんでした。");
    }
  };
  return (
    <SettingRow
      label="トラックパッドの動きを記録"
      labelId={id}
      description="スワイプの反応を調べるためのものです。オンにしてスワイプしたあと「コピー」を押し、内容を送ってください。最新の 3000 件だけをこの端末に残し、ほかへは送りません。"
    >
      <div className="flex items-center gap-2">
        {log.enabled && (
          <>
            <span className="text-muted-foreground text-xs tabular-nums">
              {log.count} 件
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={log.count === 0}
              onClick={copy}
            >
              コピー
            </Button>
            <Button variant="ghost" size="sm" onClick={clearWheelLog}>
              消去
            </Button>
          </>
        )}
        <Switch
          aria-labelledby={id}
          checked={log.enabled}
          onCheckedChange={(checked) => setWheelLogEnabled(checked)}
        />
      </div>
    </SettingRow>
  );
}

/** オンとオフを切り替える行。 */
function SwitchRow(props: {
  label: string;
  description?: string;
  /** 名前の左に出す印 (カレンダーの色など)。 */
  leading?: React.ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <SettingRow
      label={props.label}
      labelId={id}
      description={props.description}
      leading={props.leading}
    >
      <Switch
        aria-labelledby={id}
        checked={props.checked}
        disabled={props.disabled}
        onCheckedChange={(checked) => props.onChange(checked)}
      />
    </SettingRow>
  );
}

/** この端末に入っているフォントの一覧から選ぶ行。 */
function FontPickerRow(props: {
  label: string;
  description: string;
  emptyLabel: string;
  fontKind?: FontKind;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <SettingRow
      label={props.label}
      labelId={id}
      description={props.description}
    >
      <FontPicker
        labelledBy={id}
        value={props.value}
        onChange={props.onChange}
        emptyLabel={props.emptyLabel}
        fontKind={props.fontKind}
      />
    </SettingRow>
  );
}

/** フォントを名前で指定する行。入力を終えたときに反映する。 */
function CustomFontRow(props: {
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const [name, setName] = useState(props.value);
  return (
    <SettingRow
      label="フォントの名前"
      labelFor={id}
      description="この端末に入っているフォントの名前を入力します (例: BIZ UDPGothic)。見つからなければ標準のフォントになります。"
    >
      <Input
        id={id}
        value={name}
        maxLength={100}
        autoComplete="off"
        spellCheck={false}
        placeholder="フォントの名前"
        onChange={(event) => setName(event.target.value)}
        onBlur={() => {
          const cleaned = cleanFontName(name);
          setName(cleaned);
          props.onChange(cleaned);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !isImeKey(event.nativeEvent)) {
            event.currentTarget.blur();
          }
        }}
        className="h-8 w-48"
      />
    </SettingRow>
  );
}
