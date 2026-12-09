"use client";

import type { BaseUIEvent } from "@base-ui/react/types";
import { cn } from "cn";
import {
  ChevronRightIcon,
  CircleAlertIcon,
  LayersPlusIcon,
  ListPlusIcon,
  MenuIcon,
  SettingsIcon,
  UserPlusIcon,
} from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Hint } from "@/components/hint";
import {
  type ComposeHandler,
  RailComposeButton,
} from "@/components/mail/compose-button";
import {
  FLYOUT_CLASS,
  FlyoutAccount,
  FlyoutBody,
  type FlyoutFolderMenuInfo,
  FlyoutMenu,
  FlyoutMenuOpenContext,
  FlyoutRow,
  type FlyoutSelection,
  useFlyoutCollapsed,
} from "@/components/mail/rail-flyout";
import {
  AccountMenuItems,
  type CategoryActions,
  CategoryMenu,
  CategoryMenuItems,
  FolderMenuItems,
  type SidebarMenuActions,
  type SidebarOrderKind,
  saveSidebarOrder,
  type ViewMenuActions,
  ViewMenuItems,
} from "@/components/mail/sidebar-menus";
import { SyncIndicator } from "@/components/mail/sync-indicator";
import { BuiltinMark, UnifiedMark } from "@/components/mail/unified-mark";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ACCOUNT_ON_CLASS } from "@/lib/account-colors";
import { AccountDot, AccountMark } from "@/lib/account-icons";
import type { Account, MailboxSummary, UnifiedState } from "@/lib/api";
import { buildMailboxTree, type MailboxNode } from "@/lib/mailboxes";
import {
  hoveredOverlayScrollbarOwner,
  overlayScrollbarOwner,
} from "@/lib/overlay-scrollbars";
import type { SidebarView } from "@/lib/route";
import {
  groupSidebar,
  orderSections,
  sidebarAccountOrder,
  toggleCategoryFolded,
  useFoldedCategories,
} from "@/lib/sidebar-categories";
import {
  PEEK_CLOSE_DELAY,
  PEEK_EDGE_WIDTH,
  PEEK_OPEN_DELAY,
  SIDEBAR_FOLD_KEY_LABEL,
} from "@/lib/sidebar-fold";
import type { SyncStatus } from "@/lib/sync-status";
import {
  builtinLabel,
  builtinStyle,
  type SidebarEntry,
  sidebarEntries,
} from "@/lib/unified";

/**
 * サイドバーを折りたたむ / 広げたままにするボタン (ハンバーガーメニューのアイコン)。
 * 帯とサイドバーの同じ位置に置く。
 */
export function SidebarFoldButton({
  folded,
  onToggle,
  className,
}: {
  folded: boolean;
  onToggle: () => void;
  className?: string;
}) {
  const label = folded
    ? "サイドバーを広げたままにする"
    : "サイドバーを折りたたむ";
  return (
    <Hint label={label} shortcut={SIDEBAR_FOLD_KEY_LABEL}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        aria-expanded={!folded}
        aria-controls="mail-sidebar"
        onClick={onToggle}
        className={className}
      >
        <MenuIcon />
      </Button>
    </Hint>
  );
}

type RailProps = {
  accounts: Account[] | null;
  mailboxes: MailboxSummary[] | null;
  selectedAccountId: string | null;
  /** 開いているフォルダ。アカウントの受信トレイ (またはアカウント全体) なら null。 */
  selectedMailboxId: string | null;
  /** フォルダの一覧を表示している (下書きやスター付きなどではない)。 */
  folderView: boolean;
  draftCount: number;
  draftsSelected: boolean;
  special: SidebarView | null;
  outgoingCount: number;
  outgoingFailed: boolean;
  onSelect: (accountId: string | null, mailboxId: string | null) => void;
  onSelectDrafts: () => void;
  onSelectSpecial: (view: SidebarView) => void;
  /** 統合フォルダと、サイドバー上部の項目の並び順。 */
  unified: UnifiedState;
  selectedUnifiedId: string | null;
  onSelectUnified: (id: string) => void;
  /** アカウントを並び替えた。ids は新しい表示順。 */
  onReorderAccounts: (ids: string[]) => void;
  /** 同じ親を持つフォルダを並び替えた。ids は新しい表示順。 */
  onReorderMailboxes: (ids: string[]) => void;
  /** サイドバー上部の項目を並び替えた。keys は、見えている項目の新しい表示順。 */
  onReorderViews: (keys: string[]) => void;
  /** ポップアップの各行の右クリックメニューから呼ぶ操作 (広げたサイドバーと同じ)。 */
  menuActions: SidebarMenuActions;
  viewActions: ViewMenuActions;
  categoryActions: CategoryActions;
  /** アカウントを追加する (帯の空いている所の右クリックメニュー)。 */
  onAdd: () => void;
  onCompose: ComposeHandler | null;
  onToggleFold: () => void;
  /** 同期の状況。設定の上に印だけを出す。 */
  syncStatus?: SyncStatus;
  /** サイドバーが上に重なっている間は true。隠れている帯を操作や読み上げの対象から外す。 */
  inert: boolean;
  className?: string;
};

/** 帯の項目 1 つ分の表示 (帯とポップアップで共通)。 */
type ViewInfo = {
  key: string;
  label: string;
  icon: React.ReactNode;
  /** 右上の点の説明 (未読数など)。null なら点を出さない。 */
  badge: string | null;
  badgeTone: keyof typeof badgeTones;
  /** ポップアップに出す数。 */
  count: number;
  selected: boolean;
  onClick: () => void;
};

/**
 * 折りたたんだサイドバーの代わりに出す、アイコンだけの細い帯。
 * 帯の項目はそのまま押して使う。サイドバーを一時的に重ねるのは、
 * カーソルをウィンドウの左端 (またはそのすぐ近く) に寄せたときだけ (useSidebarPeek)。
 * 項目は等間隔に並べる (名前とアドレスの 2 行になるアカウントも 1 行と同じ高さ)。
 * アカウントとカテゴリは、乗せるか押すと右にポップアップを出し、中のフォルダなどを選べる。
 * 帯の項目とポップアップの各行では、右クリック (タッチでは長押し) で広げたサイドバーと同じメニューを出せる。
 * カテゴリの区切りは、押すとカテゴリを開閉する (ポップアップは乗せたときに出る)。
 */
export function SidebarRail({
  accounts,
  mailboxes,
  selectedAccountId,
  selectedMailboxId,
  folderView,
  draftCount,
  draftsSelected,
  special,
  outgoingCount,
  outgoingFailed,
  onSelect,
  onSelectDrafts,
  onSelectSpecial,
  unified,
  selectedUnifiedId,
  onSelectUnified,
  onReorderAccounts,
  onReorderMailboxes,
  onReorderViews,
  menuActions,
  viewActions,
  categoryActions,
  onAdd,
  onCompose,
  onToggleFold,
  syncStatus,
  inert,
  className,
}: RailProps) {
  /** 開いているポップアップ (アカウントかカテゴリの ID)。 */
  const [flyout, setFlyout] = useState<string | null>(null);
  // 左端に寄せてサイドバーが重なったら、帯のポップアップは閉じる。
  useEffect(() => {
    if (inert) setFlyout(null);
  }, [inert]);
  /**
   * ポップアップの行の右クリックメニューを開いている。その間は、カーソルがポップアップから
   * 離れても (メニューの上へ動かしても) ポップアップを閉じない。閉じるとメニューも消えてしまう。
   */
  const menuOpenRef = useRef(false);
  /** メニューを開いている間に来た「閉じる」。メニューを閉じた後、カーソルが外にあれば閉じる。 */
  const pendingCloseRef = useRef<string | null>(null);
  /** メニューを閉じた後の、カーソルの位置の確認を取りやめる。 */
  const stopWatchRef = useRef<(() => void) | null>(null);
  useEffect(() => () => stopWatchRef.current?.(), []);
  const flyoutProps = (key: string) => ({
    open: flyout === key,
    onOpenChange: (open: boolean) => {
      if (!open && menuOpenRef.current) {
        pendingCloseRef.current = key;
        return;
      }
      pendingCloseRef.current = null;
      setFlyout((current) => (open ? key : current === key ? null : current));
    },
  });
  const close = () => {
    pendingCloseRef.current = null;
    stopWatchRef.current?.();
    setFlyout(null);
  };
  const handleMenuOpenChange = (open: boolean) => {
    menuOpenRef.current = open;
    stopWatchRef.current?.();
    if (open) return;
    const key = pendingCloseRef.current;
    pendingCloseRef.current = null;
    if (key === null) return;
    // メニューの上へ動かしたときに見送った分。メニューが消えた後、次にカーソルを動かしたときに
    // ポップアップにも帯の項目にも乗っていなければ閉じる (乗っていれば、開いたまま続きを操作できる)。
    const onMove = (event: PointerEvent) => {
      stopWatchRef.current?.();
      const target = event.target;
      if (target instanceof Element && target.closest("[data-rail-flyout]")) {
        return;
      }
      setFlyout((current) => (current === key ? null : current));
    };
    stopWatchRef.current = () => {
      document.removeEventListener("pointermove", onMove);
      stopWatchRef.current = null;
    };
    document.addEventListener("pointermove", onMove);
  };

  const unreadByAccount = new Map<string, number>();
  const byAccount = new Map<string, MailboxSummary[]>();
  for (const mailbox of mailboxes ?? []) {
    const list = byAccount.get(mailbox.accountId);
    if (list) list.push(mailbox);
    else byAccount.set(mailbox.accountId, [mailbox]);
    if (mailbox.specialUse !== "inbox") continue;
    unreadByAccount.set(
      mailbox.accountId,
      (unreadByAccount.get(mailbox.accountId) ?? 0) + mailbox.unreadCount,
    );
  }
  const treeOf = (accountId: string) =>
    buildMailboxTree(byAccount.get(accountId) ?? []);
  const inboxUnread = [...unreadByAccount.values()].reduce(
    (sum, count) => sum + count,
    0,
  );
  const groups = groupSidebar(unified, accounts ?? []);
  const folded = useFoldedCategories();
  const selection: FlyoutSelection = {
    folderView,
    selectedAccountId,
    selectedMailboxId,
  };
  const selectFolder = (accountId: string | null, mailboxId: string | null) => {
    close();
    onSelect(accountId, mailboxId);
  };

  // ここから、ポップアップの行の右クリックメニュー (広げたサイドバーと同じ中身)。
  /** ポップアップを閉じてから呼ぶ (ダイアログや設定を開く操作)。 */
  const closing =
    <Args extends unknown[]>(action: (...args: Args) => void) =>
    (...args: Args) => {
      close();
      action(...args);
    };
  // 並び替えや既読、同期のように、その場で済む操作では、ポップアップを開いたままにする。
  const flyoutMenuActions: SidebarMenuActions = {
    ...menuActions,
    onEditSignature: closing(menuActions.onEditSignature),
    onDeleteAccount: closing(menuActions.onDeleteAccount),
    onOpenSettings: closing(menuActions.onOpenSettings),
    onReauth: closing(menuActions.onReauth),
    onCreateFolder: closing(menuActions.onCreateFolder),
    onRenameFolder: closing(menuActions.onRenameFolder),
    onDeleteFolder: closing(menuActions.onDeleteFolder),
    onCustomizeFolder: closing(menuActions.onCustomizeFolder),
  };
  const flyoutViewActions: ViewMenuActions = {
    ...viewActions,
    onCreate: closing(viewActions.onCreate),
    onEdit: closing(viewActions.onEdit),
    onEditBuiltin: closing(viewActions.onEditBuiltin),
    onDelete: closing(viewActions.onDelete),
    onManage: closing(viewActions.onManage),
  };
  const flyoutCategoryActions = {
    onCreate: closing(categoryActions.onCreate),
    onRename: closing(categoryActions.onRename),
    onDelete: closing(categoryActions.onDelete),
  };
  const sections = orderSections(groups, unified.sectionOrder);
  const sectionKeys = sections.map((section) => section.key);
  const reorder = (kind: SidebarOrderKind, ids: string[]) =>
    saveSidebarOrder(
      kind,
      ids,
      {
        accountIds: (accounts ?? []).map((account) => account.id),
        viewKeys: sidebarEntries(unified).visible.map((entry) => entry.key),
      },
      {
        onReorderAccounts,
        onReorderMailboxes,
        onReorderViews,
        categoryActions,
      },
    );
  /** 項目 (アカウントや統合フォルダ) を入れるカテゴリを選ぶ、子メニュー。 */
  const categoryMenu = (key: string, category: string | null) => (
    <CategoryMenu
      categories={unified.categories}
      current={category}
      onAssign={(next) => categoryActions.onAssign(key, next)}
      onCreate={closing(() => categoryActions.onCreate(key))}
    />
  );
  /** アカウントの名前の行のメニュー。category はアカウントが入っているカテゴリ (無ければ null)。 */
  const accountMenu = (
    account: Account,
    ids: string[],
    category: string | null,
    /** ポップアップの中のメニューなら true (ダイアログなどを開く前にポップアップを閉じる)。 */
    inFlyout = true,
  ) => (
    <AccountMenuItems
      account={account}
      accountIds={ids}
      mailboxes={byAccount.get(account.id) ?? []}
      // ポップアップではアカウントのフォルダをいつも出しているので、開閉の項目は出さない。
      open
      onOpen={() => selectFolder(account.id, null)}
      onReorder={(next) =>
        reorder(category === null ? "sections" : "account", next)
      }
      actions={inFlyout ? flyoutMenuActions : menuActions}
      categoryMenu={categoryMenu(account.id, category)}
    />
  );
  /** 帯の項目の右クリックメニューを開いたら、出ていたポップアップは閉じる (メニューと重なるため)。 */
  const handleRailMenuOpenChange = (open: boolean) => {
    if (open) close();
  };
  const folderMenu = (account: Account) => (info: FlyoutFolderMenuInfo) => (
    <FolderMenuItems
      account={account}
      mailbox={info.node.mailbox}
      unread={info.node.mailbox.unreadCount}
      siblings={info.siblings}
      hasChildren={info.node.children.length > 0}
      open={info.open}
      onOpen={info.onOpen}
      onToggle={info.onToggle}
      onReorder={(next) => reorder("mailbox", next)}
      actions={flyoutMenuActions}
    />
  );

  const viewInfo = (entry: SidebarEntry): ViewInfo => {
    if (entry.folder) {
      const { folder } = entry;
      return {
        key: entry.key,
        label: folder.name,
        icon: <UnifiedMark folder={folder} />,
        badge: folder.unreadCount > 0 ? `未読 ${folder.unreadCount} 件` : null,
        badgeTone: "unread",
        count: folder.unreadCount,
        selected: selectedUnifiedId === folder.id,
        onClick: () => onSelectUnified(folder.id),
      };
    }
    const view = entry.builtin;
    const count =
      view === "inbox"
        ? inboxUnread
        : view === "drafts"
          ? draftCount
          : view === "outgoing"
            ? outgoingCount
            : 0;
    const problem = view === "outgoing" && outgoingFailed;
    return {
      key: entry.key,
      label: builtinLabel(unified, view),
      icon: problem ? (
        <CircleAlertIcon className="text-destructive" />
      ) : (
        <BuiltinMark view={view} style={builtinStyle(unified, view)} />
      ),
      badge:
        count > 0
          ? view === "inbox"
            ? `未読 ${count} 件`
            : problem
              ? `送信できなかったメールあり、${count} 件`
              : `${count} 件`
          : null,
      badgeTone: view === "inbox" ? "unread" : problem ? "problem" : "muted",
      count,
      selected:
        view === "inbox"
          ? folderView && selectedAccountId === null
          : view === "drafts"
            ? draftsSelected
            : special === view,
      onClick: () => {
        if (view === "inbox") onSelect(null, null);
        else if (view === "drafts") onSelectDrafts();
        else onSelectSpecial(view);
      },
    };
  };
  /** keys は同じ並び (カテゴリなし、または同じカテゴリ) の見えている項目、category は入っているカテゴリ。 */
  const renderView = (
    entry: SidebarEntry,
    keys: string[],
    category: string | null,
  ) => {
    const info = viewInfo(entry);
    return (
      <RailItem
        key={info.key}
        label={info.label}
        badge={info.badge}
        badgeTone={info.badgeTone}
        selected={info.selected}
        onClick={info.onClick}
        menu={
          <ViewMenuItems
            entry={entry}
            keys={keys}
            onOpen={info.onClick}
            onReorder={(next) => reorder("view", next)}
            actions={viewActions}
            categoryMenu={categoryMenu(entry.key, category)}
          />
        }
        onMenuOpenChange={handleRailMenuOpenChange}
      >
        {info.icon}
      </RailItem>
    );
  };
  /** カテゴリのポップアップの中の 1 項目。keys は同じカテゴリの見えている項目 (いまの表示順)。 */
  const renderFlyoutView = (
    entry: SidebarEntry,
    keys: string[],
    category: string,
  ) => {
    const info = viewInfo(entry);
    return (
      <FlyoutMenu
        key={info.key}
        menu={
          <ViewMenuItems
            entry={entry}
            keys={keys}
            onOpen={closing(info.onClick)}
            onReorder={(next) => reorder("view", next)}
            actions={flyoutViewActions}
            categoryMenu={categoryMenu(entry.key, category)}
          />
        }
        className="flex items-center"
      >
        <FlyoutRow
          icon={info.icon}
          label={info.label}
          count={info.count}
          selected={info.selected}
          onClick={() => {
            close();
            info.onClick();
          }}
        />
      </FlyoutMenu>
    );
  };
  /** ids は同じ並びの項目、category はアカウントが入っているカテゴリ (無ければ null)。 */
  const renderAccount = (
    account: Account,
    ids: string[],
    category: string | null,
  ) => {
    const unread = unreadByAccount.get(account.id) ?? 0;
    const name = account.displayName || account.email;
    const problem =
      account.status === "auth_required" ||
      account.status === "error" ||
      account.status === "disabled";
    return (
      <RailItem
        key={account.id}
        label={name}
        badge={
          problem
            ? "同期に問題があります"
            : unread > 0
              ? `未読 ${unread} 件`
              : null
        }
        badgeTone={problem ? "problem" : "unread"}
        selected={folderView && selectedAccountId === account.id}
        onClick={() => {}}
        menu={accountMenu(account, ids, category, false)}
        onMenuOpenChange={handleRailMenuOpenChange}
        flyout={{
          ...flyoutProps(account.id),
          // 中身は開いている間だけ組み立てる (フォルダのツリーを毎回作らないため)。
          content: flyout === account.id && (
            <AccountFlyout
              account={account}
              accounts={accounts ?? []}
              tree={treeOf(account.id)}
              unread={unread}
              selection={selection}
              onSelect={selectFolder}
              menu={accountMenu(account, ids, category)}
              folderMenu={folderMenu(account)}
            />
          ),
        }}
        // サイドバーのアカウントの行と同じく、上に 8px 空ける (並びの先頭では空けない)。
        // 名前を設定したアカウント (サイドバーでは 2 行) も、帯では他と同じ間隔で並べる。
        className="mt-2 first:mt-0"
      >
        {account.icon ? (
          // アイコンや絵文字を選んでいるアカウントは、サイドバーと同じ印を出す。
          <AccountMark accounts={accounts ?? []} account={account} />
        ) : (
          <AccountDot
            accounts={accounts ?? []}
            accountId={account.id}
            className={cn(
              "flex size-5 items-center justify-center font-semibold text-[10px] uppercase leading-none",
              ACCOUNT_ON_CLASS,
            )}
          >
            {[...name][0] ?? ""}
          </AccountDot>
        )}
      </RailItem>
    );
  };
  return (
    <FlyoutMenuOpenContext.Provider value={handleMenuOpenChange}>
      <div
        inert={inert}
        className={cn(
          "h-full w-12 flex-col items-center border-r bg-sidebar text-sidebar-foreground",
          className,
        )}
      >
        {/* デスクトップ版では、この行もタイトルバーを兼ねる (ドラッグだけ。幅が狭く、ボタンの分の余白は空けられない)。
          macOS では信号機ボタンがこの帯に重なるので、開くボタンは一覧の見出しの左端に出す (mail-app.tsx)。 */}
        <div
          data-titlebar="drag"
          className="flex h-14 w-full shrink-0 items-center justify-center"
        >
          <SidebarFoldButton
            folded
            onToggle={onToggleFold}
            className="in-[[data-desktop=macos]]:hidden"
          />
        </div>
        {onCompose && (
          <div className="shrink-0 pb-2">
            <RailComposeButton
              accounts={sidebarAccountOrder(accounts ?? [], unified)}
              onCompose={onCompose}
            />
          </div>
        )}
        {/* 項目の無いところを右クリックすると、追加のメニューを出す (広げたサイドバーと同じ)。 */}
        <ContextMenu onOpenChange={handleRailMenuOpenChange}>
          <ContextMenuTrigger
            render={
              <nav
                aria-label="メールアカウントとフォルダ (折りたたみ中)"
                data-scrollbar-hidden=""
                // 横幅いっぱいに取り、項目の左右の空きでも右クリックメニューを出せるようにする。
                className="flex min-h-0 w-full flex-1 flex-col items-center gap-0.5 overflow-y-auto overflow-x-hidden py-1"
              />
            }
          >
            {groups.views.map((entry) =>
              renderView(
                entry,
                groups.views.map((view) => view.key),
                null,
              ),
            )}
            {sections.map((section) => {
              if (section.account) {
                return renderAccount(section.account, sectionKeys, null);
              }
              const { category, views, accounts: members } = section.group;
              const viewKeys = views.map((entry) => entry.key);
              const memberIds = members.map((account) => account.id);
              const isFolded = folded.has(category.id);
              const unread = members.reduce(
                (sum, account) => sum + (unreadByAccount.get(account.id) ?? 0),
                0,
              );
              return (
                // サイドバーのカテゴリと同じく、上に 8px 空ける。
                <div
                  key={category.id}
                  className="mt-2 flex shrink-0 flex-col items-center first:mt-0"
                >
                  {/* カテゴリの区切り。押すとカテゴリを開閉し、乗せると中身をポップアップで出す。 */}
                  <RailItem
                    label={`${category.name} (${isFolded ? "折りたたみ中" : "カテゴリ"})`}
                    badge={isFolded && unread > 0 ? `未読 ${unread} 件` : null}
                    selected={false}
                    onClick={() => toggleCategoryFolded(category.id)}
                    expanded={!isFolded}
                    menu={
                      <CategoryMenuItems
                        category={category}
                        ids={sectionKeys}
                        folded={isFolded}
                        onToggle={() => toggleCategoryFolded(category.id)}
                        onReorder={(next) => reorder("sections", next)}
                        actions={categoryActions}
                      />
                    }
                    onMenuOpenChange={handleRailMenuOpenChange}
                    flyout={{
                      ...flyoutProps(category.id),
                      content: flyout === category.id && (
                        <CategoryFlyout
                          name={category.name}
                          menu={
                            <CategoryMenuItems
                              category={category}
                              ids={sectionKeys}
                              folded={isFolded}
                              onToggle={() => toggleCategoryFolded(category.id)}
                              onReorder={(next) => reorder("sections", next)}
                              actions={flyoutCategoryActions}
                            />
                          }
                          views={views.map((entry) =>
                            renderFlyoutView(entry, viewKeys, category.id),
                          )}
                          members={members}
                          accountMenu={(account) =>
                            accountMenu(account, memberIds, category.id)
                          }
                          folderMenu={folderMenu}
                          accounts={accounts ?? []}
                          treeOf={treeOf}
                          unreadOf={(id) => unreadByAccount.get(id) ?? 0}
                          selection={selection}
                          onSelect={selectFolder}
                        />
                      ),
                    }}
                    className="h-6"
                  >
                    <span
                      aria-hidden="true"
                      className="flex w-6 items-center gap-0.5 text-muted-foreground"
                    >
                      <span className="h-px flex-1 bg-border" />
                      <ChevronRightIcon
                        className={cn(
                          "size-3! transition-transform",
                          !isFolded && "rotate-90",
                        )}
                      />
                      <span className="h-px flex-1 bg-border" />
                    </span>
                  </RailItem>
                  {!isFolded && (
                    <div className="flex flex-col items-center gap-0.5">
                      {views.map((entry) =>
                        renderView(entry, viewKeys, category.id),
                      )}
                      {members.map((account) =>
                        renderAccount(account, memberIds, category.id),
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </ContextMenuTrigger>
          <ContextMenuContent className="w-60">
            <ContextMenuItem onClick={onAdd}>
              <UserPlusIcon />
              アカウントを追加…
            </ContextMenuItem>
            <ContextMenuItem onClick={viewActions.onCreate}>
              <LayersPlusIcon />
              統合フォルダを追加…
            </ContextMenuItem>
            <ContextMenuItem onClick={() => categoryActions.onCreate()}>
              <ListPlusIcon />
              カテゴリを追加…
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
        <div className="flex shrink-0 flex-col items-center py-2">
          {syncStatus && (
            // サイドバーの下の「同期済み」などと同じ。帯では印だけを出す。
            <SyncIndicator
              status={syncStatus}
              iconOnly
              className="h-8 justify-center"
            />
          )}
          <RailItem
            label="設定"
            selected={special === "settings"}
            onClick={() => onSelectSpecial("settings")}
          >
            <SettingsIcon />
          </RailItem>
        </div>
      </div>
    </FlyoutMenuOpenContext.Provider>
  );
}

/** アカウントのポップアップ。名前の行 (アカウント全体) と、フォルダのツリー。 */
function AccountFlyout(
  props: Omit<
    React.ComponentProps<typeof FlyoutAccount>,
    "collapsed" | "opened" | "onToggle"
  >,
) {
  const { collapsed, opened, toggle } = useFlyoutCollapsed();
  return (
    <FlyoutAccount
      {...props}
      collapsed={collapsed}
      opened={opened}
      onToggle={toggle}
    />
  );
}

/**
 * カテゴリのポップアップ。見出しの下に、中の項目とアカウントを並べる。
 * アカウントごとにフォルダを折りたためる (アカウントが多いと長くなるため)。開閉は広げたサイドバーと共有する。
 */
function CategoryFlyout({
  name,
  views,
  members,
  accounts,
  treeOf,
  unreadOf,
  selection,
  onSelect,
  menu,
  accountMenu,
  folderMenu,
}: {
  name: string;
  /** 見出しを右クリックしたときのメニューの中身。 */
  menu: React.ReactNode;
  accountMenu: (account: Account) => React.ReactNode;
  folderMenu: (
    account: Account,
  ) => (info: FlyoutFolderMenuInfo) => React.ReactNode;
  views: React.ReactNode[];
  members: Account[];
  accounts: Account[];
  treeOf: (accountId: string) => MailboxNode[];
  unreadOf: (accountId: string) => number;
  selection: FlyoutSelection;
  onSelect: (accountId: string, mailboxId: string | null) => void;
}) {
  const { collapsed, opened, toggle } = useFlyoutCollapsed();
  return (
    <>
      <FlyoutMenu menu={menu} className="px-1.5 pt-0.5 pb-1">
        <PopoverTitle className="truncate text-muted-foreground text-xs">
          {name}
        </PopoverTitle>
      </FlyoutMenu>
      {views}
      {members.map((account) => (
        <FlyoutAccount
          key={account.id}
          account={account}
          accounts={accounts}
          tree={treeOf(account.id)}
          unread={unreadOf(account.id)}
          selection={selection}
          collapsed={collapsed}
          opened={opened}
          onToggle={toggle}
          foldable
          onSelect={onSelect}
          menu={accountMenu(account)}
          folderMenu={folderMenu(account)}
        />
      ))}
      {views.length === 0 && members.length === 0 && (
        <p className="px-1.5 py-1 text-muted-foreground text-xs">
          このカテゴリには何も入っていません
        </p>
      )}
    </>
  );
}

const badgeTones = {
  unread: "bg-primary",
  muted: "bg-muted-foreground/60",
  problem: "bg-destructive",
};

/** ポップアップの開閉と中身。 */
type RailFlyout = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  content: React.ReactNode;
};

/** 乗せてからポップアップを出すまでと、離れてから閉じるまでの時間 (ミリ秒)。 */
const FLYOUT_OPEN_DELAY = 150;
const FLYOUT_CLOSE_DELAY = 200;

function RailItem({
  label,
  badge = null,
  badgeTone = "unread",
  selected,
  onClick,
  flyout,
  expanded,
  menu,
  onMenuOpenChange,
  className,
  children,
}: {
  label: string;
  /** 右上の点の説明 (未読数など)。null なら点を出さない。 */
  badge?: string | null;
  badgeTone?: keyof typeof badgeTones;
  selected: boolean;
  onClick: () => void;
  /**
   * 乗せるか押すと右に出すポップアップ。expanded を渡さなければ、押したときは onClick ではなく
   * これを開く。
   */
  flyout?: RailFlyout;
  /**
   * 開閉する項目 (カテゴリの区切り) の、いまの開き具合。渡すと、押したときに onClick を呼び、
   * ポップアップは乗せたときだけ出す。
   */
  expanded?: boolean;
  /** 右クリックメニューの中身。 */
  menu?: React.ReactNode;
  onMenuOpenChange?: (open: boolean) => void;
  className?: string;
  children: React.ReactNode;
}) {
  const accessibleLabel = badge ? `${label} (${badge})` : label;
  const buttonClass = cn(
    "relative flex size-8 shrink-0 items-center justify-center rounded-md outline-none transition-colors hover:bg-sidebar-accent focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-4",
    selected && "bg-sidebar-accent text-sidebar-accent-foreground",
    flyout?.open && "bg-sidebar-accent",
    className,
  );
  const content = (
    <>
      {children}
      {badge && (
        <span
          aria-hidden="true"
          className={cn(
            "absolute top-1 right-1 size-2 rounded-full ring-2 ring-sidebar",
            badgeTones[badgeTone],
          )}
        />
      )}
    </>
  );
  /** 右クリックメニューで包む。メニューが無ければ、そのまま返す。 */
  const withMenu = (item: React.ReactNode) =>
    menu ? (
      <ContextMenu
        {...(onMenuOpenChange ? { onOpenChange: onMenuOpenChange } : {})}
      >
        {item}
        <ContextMenuContent className="w-60">{menu}</ContextMenuContent>
      </ContextMenu>
    ) : (
      item
    );
  if (flyout) {
    const trigger = (
      <PopoverTrigger
        openOnHover
        delay={FLYOUT_OPEN_DELAY}
        closeDelay={FLYOUT_CLOSE_DELAY}
        data-rail-flyout=""
        aria-label={accessibleLabel}
        aria-current={selected ? "page" : undefined}
        className={buttonClass}
        {...(expanded !== undefined
          ? {
              // 押したときはカテゴリを開閉する。ポップアップの開閉 (Base UI の既定の動き) は止め、
              // ポップアップは乗せたときだけ出す。
              onClick: (event: BaseUIEvent<React.MouseEvent>) => {
                event.preventBaseUIHandler();
                onClick();
              },
            }
          : {
              // アカウントのアイコンは、押しても閉じず、開く方へだけ働かせる。乗せて開いた
              // ポップアップを押して閉じてしまうと、フォルダを見ようとしたのに消えてしまう。
              onClick: (event: BaseUIEvent<React.MouseEvent>) => {
                event.preventBaseUIHandler();
                flyout.onOpenChange(true);
              },
            })}
        // メニューがあるときの中身は、外側の ContextMenuTrigger から渡す
        // (ここで children を undefined と書くと、渡された中身を打ち消してしまう)。
        {...(menu ? {} : { children: content })}
      />
    );
    return withMenu(
      <Popover open={flyout.open} onOpenChange={flyout.onOpenChange}>
        {menu ? (
          // 右クリックを受ける要素と、ポップアップを出すボタンを、同じ 1 つの要素にする。
          <ContextMenuTrigger render={trigger}>{content}</ContextMenuTrigger>
        ) : (
          trigger
        )}
        <PopoverContent
          side="right"
          align="start"
          sideOffset={12}
          alignOffset={-6}
          // 縦の位置合わせは、はみ出したときも「端を入れ替える (start ⇄ end)」のではなく、
          // 最小限だけずらす。入れ替えると、フォルダを開閉して中身の高さが変わっただけで、
          // ポップアップが大きく飛んでしまう。
          collisionAvoidance={{
            side: "flip",
            align: "shift",
            fallbackAxisSide: "none",
          }}
          data-rail-flyout=""
          className={FLYOUT_CLASS}
        >
          {flyout.content && <FlyoutBody>{flyout.content}</FlyoutBody>}
        </PopoverContent>
      </Popover>,
    );
  }
  const button = (
    <button
      type="button"
      onClick={onClick}
      aria-label={accessibleLabel}
      aria-current={selected ? "page" : undefined}
      className={buttonClass}
      {...(menu ? {} : { children: content })}
    />
  );
  return withMenu(
    <Hint label={accessibleLabel} side="right">
      {menu ? (
        <ContextMenuTrigger render={button}>{content}</ContextMenuTrigger>
      ) : (
        button
      )}
    </Hint>,
  );
}

/** メニューを開いている間と、並び替えのドラッグ中は、カーソルが離れても閉じない。 */
function sidebarBusy(aside: HTMLElement): boolean {
  return (
    document.querySelector('[role="menu"], [role="dialog"]') !== null ||
    aside.querySelector('[aria-pressed="true"]') !== null ||
    // サイドバーのスクロールバーは外に重ねて描いているので、その上にいる間も中として扱う。
    aside.contains(hoveredOverlayScrollbarOwner())
  );
}

/**
 * 折りたたんだサイドバーを一時的に広げる。
 * マウスでは、カーソルをウィンドウの左端 (左から PEEK_EDGE_WIDTH の範囲) に寄せると広がり、
 * サイドバーから離れると戻る。帯の項目の上に乗せただけでは広げない (帯をそのまま押せるように)。
 * タッチ操作では、帯の項目以外の所 (空いている所) を押すと広がり、外を押すと戻る。
 */
export function useSidebarPeek(
  asideRef: RefObject<HTMLElement | null>,
  enabled: boolean,
) {
  const [peek, setPeek] = useState(false);
  const peekRef = useRef(false);
  peekRef.current = peek;
  const insideRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const aside = asideRef.current;
    if (!enabled || !aside) return;
    /** 広げる待ち時間中か。 */
    let opening = false;
    const clear = () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
      opening = false;
    };
    const tryClose = () => {
      timerRef.current = null;
      if (insideRef.current) return;
      if (sidebarBusy(aside)) {
        timerRef.current = setTimeout(tryClose, PEEK_CLOSE_DELAY);
        return;
      }
      setPeek(false);
    };
    /** カーソルの位置を見て、左端なら広げる準備、離れたら準備を取りやめる。 */
    const track = (event: PointerEvent) => {
      if (event.pointerType === "touch" || peekRef.current) return;
      if (isAtLeftEdge(event.clientX)) {
        if (opening) return;
        clear();
        opening = true;
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          opening = false;
          setPeek(true);
        }, PEEK_OPEN_DELAY);
      } else if (opening) {
        clear();
      }
    };
    const onEnter = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      insideRef.current = true;
      if (peekRef.current) clear();
      else track(event);
    };
    const onLeave = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      insideRef.current = false;
      clear();
      if (peekRef.current)
        timerRef.current = setTimeout(tryClose, PEEK_CLOSE_DELAY);
    };
    // タッチ操作では、帯の空いている所を押すと広げる (項目を押したときはその操作だけ行う)。
    const onClick = (event: MouseEvent) => {
      if (peekRef.current) return;
      const target = event.target;
      if (target instanceof Element && target.closest("button, a")) return;
      setPeek(true);
    };
    const onDocumentDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node) || aside.contains(target)) return;
      if (aside.contains(overlayScrollbarOwner(target))) return;
      // サイドバーから開いたメニューやダイアログの中は、外として扱わない。
      if (
        target instanceof Element &&
        target.closest('[role="menu"], [role="dialog"]')
      ) {
        return;
      }
      insideRef.current = false;
      clear();
      setPeek(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || sidebarBusy(aside)) return;
      clear();
      setPeek(false);
    };
    aside.addEventListener("pointerenter", onEnter);
    aside.addEventListener("pointermove", track);
    aside.addEventListener("pointerleave", onLeave);
    aside.addEventListener("click", onClick);
    document.addEventListener("pointerdown", onDocumentDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      clear();
      insideRef.current = false;
      aside.removeEventListener("pointerenter", onEnter);
      aside.removeEventListener("pointermove", track);
      aside.removeEventListener("pointerleave", onLeave);
      aside.removeEventListener("click", onClick);
      document.removeEventListener("pointerdown", onDocumentDown);
      document.removeEventListener("keydown", onKeyDown);
      setPeek(false);
    };
  }, [asideRef, enabled]);

  return enabled && peek;
}

/** カーソルがウィンドウの左端 (またはそのすぐ近く) にあるか。 */
export function isAtLeftEdge(clientX: number): boolean {
  return clientX < PEEK_EDGE_WIDTH;
}
