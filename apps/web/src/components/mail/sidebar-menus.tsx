"use client";

import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  EyeOffIcon,
  FolderCogIcon,
  FolderOpenIcon,
  FolderPenIcon,
  FolderPlusIcon,
  InboxIcon,
  LayersPlusIcon,
  ListChecksIcon,
  ListPlusIcon,
  ListRestartIcon,
  ListTreeIcon,
  LogInIcon,
  MailCheckIcon,
  PencilIcon,
  RefreshCwIcon,
  SettingsIcon,
  SignatureIcon,
  Trash2Icon,
} from "lucide-react";
import {
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import {
  type Account,
  type MailboxSummary,
  oauthProviderOf,
  type SidebarCategory,
  type UnifiedFolder,
} from "@/lib/api";
import { moveBy } from "@/lib/mailboxes";
import { mergeSubsetOrder } from "@/lib/sidebar-categories";
import type { BuiltinView, SidebarEntry } from "@/lib/unified";

/** サイドバーの右クリックメニューから呼ぶ操作。 */
export type SidebarMenuActions = {
  /** フォルダの未読のメールを、すべて既読にする。 */
  onMarkAllRead: (mailbox: MailboxSummary) => void;
  /** 並び替えたフォルダを、既定の順に戻す。 */
  onResetOrder: (mailboxIds: string[]) => void;
  /** 次の定期確認を待たずに、いますぐ同期する。 */
  onSyncNow: (account: Account) => void;
  onEditSignature: (account: Account) => void;
  onDeleteAccount: (account: Account) => void;
  onOpenSettings: () => void;
  onReauth: (account: Account) => void;
  /** フォルダを作る。parent が null ならアカウントの最上位に作る。 */
  onCreateFolder: (account: Account, parent: MailboxSummary | null) => void;
  onRenameFolder: (mailbox: MailboxSummary) => void;
  onDeleteFolder: (mailbox: MailboxSummary) => void;
  /** アプリ内での役割・表示名・アイコン・色を変える。 */
  onCustomizeFolder: (mailbox: MailboxSummary) => void;
};

/** カテゴリの見出しの右クリックメニューなどから呼ぶ操作。 */
export type CategoryActions = {
  /** 新しいカテゴリを作る。key を渡すと、その項目を作ったカテゴリへ入れる。 */
  onCreate: (key?: string) => void;
  onRename: (category: SidebarCategory) => void;
  onDelete: (category: SidebarCategory) => void;
  /**
   * 項目を別のカテゴリへ移す。categoryId が null ならカテゴリから外す。
   * sectionOrder を渡すと、カテゴリなしのアカウントとカテゴリの並びも一緒に保存する。
   */
  onAssign: (
    key: string,
    categoryId: string | null,
    sectionOrder?: string[],
  ) => void;
  /** カテゴリを並び替えた。ids は新しい表示順。 */
  onReorder: (ids: string[]) => void;
  /** カテゴリなしのアカウントとカテゴリを、混ぜて並び替えた。keys は新しい表示順。 */
  onReorderSections: (keys: string[]) => void;
};

/** サイドバー上部の項目 (初めからある項目と統合フォルダ) の右クリックメニューから呼ぶ操作。 */
export type ViewMenuActions = {
  onCreate: () => void;
  onEdit: (folder: UnifiedFolder) => void;
  /** 初めからある項目の名前・アイコン・色を変える。 */
  onEditBuiltin: (view: BuiltinView) => void;
  onDelete: (folder: UnifiedFolder) => void;
  /** 項目をサイドバーから隠す。key は初めからある項目の名前か、統合フォルダの ID。 */
  onHide: (key: string) => void;
  /** 表示する項目を選ぶ画面 (設定) を開く。 */
  onManage: () => void;
};

/**
 * 並び替える単位。sections はカテゴリなしのアカウントとカテゴリを混ぜた並び、
 * account と view は 1 つのカテゴリの中、mailbox は同じ親を持つフォルダ。
 */
export type SidebarOrderKind =
  | "sections"
  | "account"
  | "view"
  | "category"
  | "mailbox";

/** 並び替えた結果の保存先。 */
export type SidebarOrderHandlers = {
  /** アカウントを並び替えた。ids はすべてのアカウントの新しい表示順。 */
  onReorderAccounts: (ids: string[]) => void;
  /** 同じ親を持つフォルダを並び替えた。ids は新しい表示順。 */
  onReorderMailboxes: (ids: string[]) => void;
  /** サイドバー上部の項目を並び替えた。keys は、見えている項目の新しい表示順。 */
  onReorderViews: (keys: string[]) => void;
  categoryActions: Pick<CategoryActions, "onReorder" | "onReorderSections">;
};

/**
 * 同じ並び (カテゴリの中など) の新しい順 ids を、全体の並びに戻して保存する。
 * 広げたサイドバーと、折りたたみ中の帯のポップアップで共通。
 */
export function saveSidebarOrder(
  kind: SidebarOrderKind,
  ids: string[],
  all: {
    /** すべてのアカウントの ID (いまの表示順)。 */
    accountIds: readonly string[];
    /** サイドバー上部の、見えている項目すべて (いまの表示順)。 */
    viewKeys: readonly string[];
  },
  handlers: SidebarOrderHandlers,
) {
  if (kind === "sections") {
    // カテゴリなしのアカウントとカテゴリを混ぜた並び。アカウントの順番も変わっていれば保存する。
    const accountOrder = ids.filter((key) => all.accountIds.includes(key));
    const current = all.accountIds.filter((key) => accountOrder.includes(key));
    if (accountOrder.join() !== current.join()) {
      handlers.onReorderAccounts(
        mergeSubsetOrder(all.accountIds, accountOrder),
      );
    }
    handlers.categoryActions.onReorderSections(ids);
  } else if (kind === "account") {
    handlers.onReorderAccounts(mergeSubsetOrder(all.accountIds, ids));
  } else if (kind === "view") {
    handlers.onReorderViews(mergeSubsetOrder(all.viewKeys, ids));
  } else if (kind === "category") handlers.categoryActions.onReorder(ids);
  else handlers.onReorderMailboxes(ids);
}

/** 上へ / 下へ動かす 2 項目。ids は同じ並びの項目 (いまの表示順)。 */
export function MoveItems({
  id,
  ids,
  onReorder,
}: {
  id: string;
  ids: string[];
  onReorder: (ids: string[]) => void;
}) {
  const up = moveBy(ids, id, -1);
  const down = moveBy(ids, id, 1);
  return (
    <>
      <ContextMenuItem disabled={!up} onClick={() => up && onReorder(up)}>
        <ArrowUpIcon />
        上へ移動
        <ContextMenuShortcut>Alt+↑</ContextMenuShortcut>
      </ContextMenuItem>
      <ContextMenuItem disabled={!down} onClick={() => down && onReorder(down)}>
        <ArrowDownIcon />
        下へ移動
        <ContextMenuShortcut>Alt+↓</ContextMenuShortcut>
      </ContextMenuItem>
    </>
  );
}

/** カテゴリを持たない項目を表す、ラジオの値。 */
const NO_CATEGORY = "";

/**
 * 項目 (アカウントや統合フォルダ) を入れるカテゴリを選ぶ、子メニュー。
 * カテゴリが 1 つも無ければ、作るだけの項目を出す。
 */
export function CategoryMenu({
  categories,
  current,
  onAssign,
  onCreate,
}: {
  categories: readonly SidebarCategory[];
  /** いま入っているカテゴリの ID。入っていなければ null。 */
  current: string | null;
  onAssign: (categoryId: string | null) => void;
  /** 新しいカテゴリを作って、この項目を入れる。 */
  onCreate: () => void;
}) {
  if (categories.length === 0) {
    return (
      <ContextMenuItem onClick={onCreate}>
        <ListPlusIcon />
        新しいカテゴリに入れる…
      </ContextMenuItem>
    );
  }
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger className="gap-2">
        <ListTreeIcon />
        カテゴリ
      </ContextMenuSubTrigger>
      <ContextMenuSubContent className="w-56" title="カテゴリ">
        <ContextMenuRadioGroup
          value={current ?? NO_CATEGORY}
          onValueChange={(value: string) =>
            onAssign(value === NO_CATEGORY ? null : value)
          }
        >
          <ContextMenuRadioItem value={NO_CATEGORY} closeOnClick>
            カテゴリなし
          </ContextMenuRadioItem>
          {categories.map((category) => (
            <ContextMenuRadioItem
              key={category.id}
              value={category.id}
              closeOnClick
            >
              <span className="truncate">{category.name}</span>
            </ContextMenuRadioItem>
          ))}
        </ContextMenuRadioGroup>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={onCreate}>
          <ListPlusIcon />
          新しいカテゴリ…
        </ContextMenuItem>
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}

/** サイドバーのフォルダを右クリックしたときのメニューの中身。 */
export function FolderMenuItems({
  account,
  mailbox,
  unread,
  siblings,
  hasChildren,
  open,
  onOpen,
  onToggle,
  onReorder,
  actions,
}: {
  account: Account;
  mailbox: MailboxSummary;
  /** このフォルダの未読数 (中のフォルダは含めない)。 */
  unread: number;
  /** 同じ親を持つフォルダ (いまの表示順)。 */
  siblings: MailboxSummary[];
  hasChildren: boolean;
  /** 中のフォルダを表示している。 */
  open: boolean;
  onOpen: () => void;
  onToggle: () => void;
  onReorder: (ids: string[]) => void;
  actions: SidebarMenuActions;
}) {
  const ids = siblings.map((sibling) => sibling.id);
  const sorted = siblings.some((sibling) => sibling.sortOrder !== null);
  return (
    <>
      <ContextMenuItem onClick={onOpen}>
        <FolderOpenIcon />
        開く
      </ContextMenuItem>
      <ContextMenuItem
        disabled={unread === 0}
        onClick={() => actions.onMarkAllRead(mailbox)}
      >
        <MailCheckIcon />
        すべて既読にする
      </ContextMenuItem>
      {hasChildren && (
        <ContextMenuItem onClick={onToggle}>
          {open ? <ChevronsDownUpIcon /> : <ChevronsUpDownIcon />}
          {open ? "中のフォルダを折りたたむ" : "中のフォルダを表示"}
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
      <MoveItems id={mailbox.id} ids={ids} onReorder={onReorder} />
      <ContextMenuItem
        disabled={!sorted}
        onClick={() => actions.onResetOrder(ids)}
      >
        <ListRestartIcon />
        並び順を元に戻す
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onClick={() => actions.onCreateFolder(account, mailbox)}>
        <FolderPlusIcon />
        新しいサブフォルダ…
      </ContextMenuItem>
      <ContextMenuItem onClick={() => actions.onCustomizeFolder(mailbox)}>
        <FolderCogIcon />
        役割と見た目を変更…
      </ContextMenuItem>
      {/* 受信トレイなどの役割があるフォルダは、名前の変更や削除ができない。 */}
      {mailbox.specialUse === null && !mailbox.detectedSpecialUse && (
        <>
          <ContextMenuItem onClick={() => actions.onRenameFolder(mailbox)}>
            <FolderPenIcon />
            名前を変更…
          </ContextMenuItem>
          <ContextMenuItem
            variant="destructive"
            disabled={hasChildren}
            onClick={() => actions.onDeleteFolder(mailbox)}
          >
            <Trash2Icon />
            フォルダを削除…
          </ContextMenuItem>
        </>
      )}
    </>
  );
}

/** サイドバーのアカウントを右クリックしたときのメニューの中身。 */
export function AccountMenuItems({
  account,
  accountIds,
  mailboxes,
  open,
  onOpen,
  onToggle,
  onReorder,
  actions,
  categoryMenu,
}: {
  account: Account;
  /** 同じ並びのアカウント (いまの表示順)。 */
  accountIds: string[];
  /** このアカウントのフォルダ。 */
  mailboxes: MailboxSummary[];
  /** フォルダを表示している。 */
  open: boolean;
  onOpen: () => void;
  /** フォルダの開閉。開閉できない場所 (帯のポップアップ) では渡さない。 */
  onToggle?: (() => void) | undefined;
  onReorder: (ids: string[]) => void;
  actions: SidebarMenuActions;
  /** カテゴリを選ぶ子メニュー (CategoryMenu)。 */
  categoryMenu?: React.ReactNode;
}) {
  const sorted = mailboxes.filter((mailbox) => mailbox.sortOrder !== null);
  const provider =
    account.status === "auth_required" ? oauthProviderOf(account) : null;
  return (
    <>
      <ContextMenuItem onClick={onOpen}>
        <InboxIcon />
        受信トレイを開く
      </ContextMenuItem>
      <ContextMenuItem onClick={() => actions.onSyncNow(account)}>
        <RefreshCwIcon />
        今すぐ同期
      </ContextMenuItem>
      <ContextMenuItem onClick={() => actions.onCreateFolder(account, null)}>
        <FolderPlusIcon />
        新しいフォルダ…
      </ContextMenuItem>
      {provider && (
        <ContextMenuItem onClick={() => actions.onReauth(account)}>
          <LogInIcon />
          {provider === "google" ? "Google" : "Microsoft"} にログインし直す
        </ContextMenuItem>
      )}
      {onToggle && mailboxes.length > 0 && (
        <ContextMenuItem onClick={onToggle}>
          {open ? <ChevronsDownUpIcon /> : <ChevronsUpDownIcon />}
          {open ? "フォルダを折りたたむ" : "フォルダを表示"}
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
      <MoveItems id={account.id} ids={accountIds} onReorder={onReorder} />
      {categoryMenu}
      <ContextMenuItem
        disabled={sorted.length === 0}
        onClick={() =>
          actions.onResetOrder(sorted.map((mailbox) => mailbox.id))
        }
      >
        <ListRestartIcon />
        フォルダの並び順を元に戻す
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onClick={() => actions.onEditSignature(account)}>
        <SignatureIcon />
        署名を編集
      </ContextMenuItem>
      <ContextMenuItem onClick={actions.onOpenSettings}>
        <SettingsIcon />
        設定を開く
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem
        variant="destructive"
        onClick={() => actions.onDeleteAccount(account)}
      >
        <Trash2Icon />
        アカウントを削除
      </ContextMenuItem>
    </>
  );
}

/** サイドバー上部の項目 (初めからある項目か、統合フォルダ) を右クリックしたときのメニューの中身。 */
export function ViewMenuItems({
  entry,
  keys,
  onOpen,
  onReorder,
  actions,
  categoryMenu,
}: {
  entry: SidebarEntry;
  /** 同じ並び (カテゴリなし、または同じカテゴリ) の見えている項目 (いまの表示順)。 */
  keys: string[];
  onOpen: () => void;
  onReorder: (keys: string[]) => void;
  actions: ViewMenuActions;
  /** カテゴリを選ぶ子メニュー (CategoryMenu)。 */
  categoryMenu?: React.ReactNode;
}) {
  const { folder } = entry;
  return (
    <>
      <ContextMenuItem onClick={onOpen}>
        <FolderOpenIcon />
        開く
      </ContextMenuItem>
      <ContextMenuItem
        onClick={() =>
          folder ? actions.onEdit(folder) : actions.onEditBuiltin(entry.builtin)
        }
      >
        <PencilIcon />
        {folder ? "編集…" : "名前・アイコン・色を変更…"}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <MoveItems id={entry.key} ids={keys} onReorder={onReorder} />
      {categoryMenu}
      <ContextMenuItem onClick={() => actions.onHide(entry.key)}>
        <EyeOffIcon />
        サイドバーから隠す
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onClick={actions.onCreate}>
        <LayersPlusIcon />
        統合フォルダを作成…
      </ContextMenuItem>
      <ContextMenuItem onClick={actions.onManage}>
        <ListChecksIcon />
        表示する項目を選ぶ…
      </ContextMenuItem>
      {folder && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem
            variant="destructive"
            onClick={() => actions.onDelete(folder)}
          >
            <Trash2Icon />
            削除…
          </ContextMenuItem>
        </>
      )}
    </>
  );
}

/** カテゴリの見出しを右クリックしたときのメニューの中身。 */
export function CategoryMenuItems({
  category,
  ids,
  folded,
  onToggle,
  onReorder,
  actions,
}: {
  category: SidebarCategory;
  /** 同じ並びの項目 (カテゴリなしのアカウントとカテゴリ) の ID (いまの表示順)。 */
  ids: string[];
  folded: boolean;
  onToggle: () => void;
  onReorder: (ids: string[]) => void;
  actions: Pick<CategoryActions, "onCreate" | "onRename" | "onDelete">;
}) {
  return (
    <>
      <ContextMenuItem onClick={onToggle}>
        {folded ? <ChevronsUpDownIcon /> : <ChevronsDownUpIcon />}
        {folded ? "開く" : "折りたたむ"}
      </ContextMenuItem>
      <ContextMenuItem onClick={() => actions.onRename(category)}>
        <PencilIcon />
        名前を変更…
      </ContextMenuItem>
      <ContextMenuSeparator />
      <MoveItems id={category.id} ids={ids} onReorder={onReorder} />
      <ContextMenuSeparator />
      <ContextMenuItem onClick={() => actions.onCreate()}>
        <ListPlusIcon />
        新しいカテゴリ…
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem
        variant="destructive"
        onClick={() => actions.onDelete(category)}
      >
        <Trash2Icon />
        カテゴリを削除
      </ContextMenuItem>
    </>
  );
}
