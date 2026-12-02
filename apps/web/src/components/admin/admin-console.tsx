"use client";

import { cn } from "cn";
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  GlobeIcon,
  KeyRoundIcon,
  LockKeyholeIcon,
  LogOutIcon,
  type LucideIcon,
  ShieldCheckIcon,
  Trash2Icon,
  UserCogIcon,
  UserPlusIcon,
  UsersIcon,
} from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { AdminAuthProvider, useAdminAuth } from "@/components/admin/admin-auth";
import { AdminLogin } from "@/components/admin/admin-login";
import { InvitationSettings } from "@/components/admin/invitation-settings";
import { RegistrationSettings } from "@/components/admin/registration-settings";
import {
  PasswordLoginSettings,
  SsoSettings,
} from "@/components/admin/sso-settings";
import { OrbitLogo } from "@/components/brand/orbit-logo";
import {
  type SecurityClient,
  SecurityPanel,
} from "@/components/mail/security-settings";
import { showNotice } from "@/components/mail/toasts";
import { ThemeToggle } from "@/components/theme-toggle";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  type Admin,
  type AdminMember,
  adminPasskeyApi,
  changeAdminName,
  changeAdminPassword,
  confirmAdminTwoFactor,
  deleteAdminPasskey,
  deleteMember,
  disableAdminTwoFactor,
  disableMember,
  enableMember,
  fetchAdminSecurity,
  listAdminPasskeys,
  listAdmins,
  listMembers,
  type Member,
  regenerateAdminBackupCodes,
  renameAdminPasskey,
  startAdminTwoFactor,
} from "@/lib/admin-api";
import {
  ADMIN_GROUPS,
  ADMIN_PAGES,
  type AdminGroup,
  type AdminPage,
  adminPagePath,
  DEFAULT_ADMIN_PAGE,
  parseAdminUrl,
} from "@/lib/admin-route";
import { ApiError, NetworkError } from "@/lib/api";
import { useDateStyle } from "@/lib/date-format-settings";
import { formatShortDate } from "@/lib/format";
import { registerPasskey } from "@/lib/passkey";
import { isBundledApp } from "@/lib/server-url";

const GROUP_LABELS: Record<AdminGroup, string> = {
  members: "利用者と登録",
  login: "利用者のログイン",
  admins: "管理者",
};

type PageInfo = {
  label: string;
  /** 狭い画面の一覧で、名前の下に出す短い説明。 */
  summary: string;
  /** ページの先頭に出す説明。 */
  description: string;
  icon: LucideIcon;
};

/** 管理画面のページの名前と説明。並びは ADMIN_PAGES の順。 */
const PAGES: Record<AdminPage, PageInfo> = {
  users: {
    label: "利用者",
    summary: "利用者の一覧と無効化",
    description:
      "このサーバーで Orbit (メール・カレンダー・連絡先) を使っている人です。データは利用者ごとに分かれていて、管理画面からも中身は見えません。退職した人やシングルサインオン先で削除された人は、無効にするとログインできなくなります。",
    icon: UsersIcon,
  },
  invitations: {
    label: "招待",
    summary: "招待リンクの作成と使用状況",
    description:
      "招待リンクを作成して、このサーバーの利用者を増やします。リンクを開いた人は、自分で名前・メールアドレス・パスワードを決めて登録します。",
    icon: UserPlusIcon,
  },
  registration: {
    label: "新規登録",
    summary: "インスタンスの公開 (招待なしの登録)",
    description:
      "招待されていない人も、このサーバーで利用者を作れるようにするかを決めます。",
    icon: GlobeIcon,
  },
  password: {
    label: "パスワード",
    summary: "パスワードでのログインの許可",
    description:
      "一般の利用者がパスワードでログインできるかを決めます。管理者のログインには影響しません。",
    icon: LockKeyholeIcon,
  },
  sso: {
    label: "シングルサインオン",
    summary: "ほかのサービスのアカウントでログイン",
    description:
      "ほかのサービスのアカウント (OAuth 2.0 / OpenID Connect) で、一般の利用者が Orbit にログインできるようにします。管理者のログインには使えません。",
    icon: KeyRoundIcon,
  },
  admins: {
    label: "管理者",
    summary: "管理画面にログインできるアカウント",
    description:
      "管理画面にログインできるアカウントです。管理者のアカウントでは、Orbit のメール・カレンダー・連絡先は使えません。追加と削除は、サーバー上のコマンド (admin create / admin delete) で行います。",
    icon: UserCogIcon,
  },
  account: {
    label: "自分のアカウント",
    summary: "パスワード・2 段階認証・パスキー",
    description:
      "ログイン中の管理者アカウントの名前、パスワード、2 段階認証、パスキーを設定します。一般の利用者のアカウントとは別です。",
    icon: ShieldCheckIcon,
  },
};

function loadMessageOf(error: unknown): string {
  if (error instanceof NetworkError) {
    return "サーバーに接続できませんでした。ネットワークの状態を確認してください。";
  }
  return "読み込めませんでした。時間をおいてもう一度お試しください。";
}

/** 管理画面 (/admin)。一般の利用者とは別の、管理者のアカウントでログインする。 */
export function AdminConsole() {
  // 同梱アプリ (Desktop / Android) には管理画面を入れず、ブラウザーで開いてもらう。
  const [bundled, setBundled] = useState<boolean | null>(null);
  useEffect(() => setBundled(isBundledApp()), []);
  if (bundled === null) return null;
  if (bundled) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <h1 className="font-semibold text-xl">
          管理画面はブラウザーで開いてください
        </h1>
        <p className="max-w-md text-muted-foreground text-sm">
          管理画面はアプリには入っていません。ブラウザーで Orbit
          のサーバーのアドレスに /admin を付けて開いてください。
        </p>
      </main>
    );
  }
  return (
    <AdminAuthProvider>
      <AdminGate />
    </AdminAuthProvider>
  );
}

function AdminGate() {
  const auth = useAdminAuth();
  if (auth.status === "loading") {
    return (
      <main
        className="flex flex-1 items-center justify-center p-8"
        aria-busy="true"
      >
        <output className="text-muted-foreground text-sm">読み込み中…</output>
      </main>
    );
  }
  if (auth.status === "unreachable") {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
        <h1 className="font-semibold text-xl">サーバーに接続できません</h1>
        <p className="text-muted-foreground text-sm">
          ネットワークの状態を確認して、もう一度お試しください。
        </p>
        <Button variant="outline" onClick={auth.retry}>
          再試行
        </Button>
      </main>
    );
  }
  if (auth.status === "signed-out") return <AdminLogin />;
  return <AdminShell admin={auth.admin} />;
}

/** 履歴の state に付ける印。一覧 (/admin) からページを開いたとき、戻るで一覧へ戻せるように。 */
type HistoryState = { orbitAdminFromList?: boolean } | null;

/** いまの URL のページ。以前の形 (?section=…) や知らないページなら、URL も書き換える。 */
function pageFromLocation(): AdminPage | null {
  const { page, canonical } = parseAdminUrl(
    `${window.location.pathname}${window.location.search}${window.location.hash}`,
  );
  if (canonical) window.history.replaceState(null, "", canonical);
  return page;
}

function AdminShell({ admin }: { admin: Admin }) {
  const { signOut, refresh } = useAdminAuth();
  /** 選んでいるページ。null は選んでいない (/admin)。読み込み前は undefined。 */
  const [page, setPage] = useState<AdminPage | null | undefined>(undefined);
  useEffect(() => {
    setPage(pageFromLocation());
    const onPop = () => setPage(pageFromLocation());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const open = (next: AdminPage) => {
    if (next === page) return;
    const state: HistoryState = { orbitAdminFromList: page === null };
    window.history.pushState(state, "", adminPagePath(next));
    setPage(next);
  };

  /** 狭い画面で、ページの一覧へ戻る。 */
  const backToList = () => {
    const state = window.history.state as HistoryState;
    if (state?.orbitAdminFromList) {
      window.history.back();
      return;
    }
    window.history.pushState(null, "", adminPagePath(null));
    setPage(null);
  };

  if (page === undefined) return null;
  const shown = page ?? DEFAULT_ADMIN_PAGE;
  const info = PAGES[shown];

  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b px-4">
        <OrbitLogo className="h-7" product="orbit" />
        <Badge variant="secondary">管理画面</Badge>
        <div className="ml-auto flex items-center gap-2">
          <span className="hidden truncate text-muted-foreground text-sm sm:inline">
            {admin.name} ({admin.username})
          </span>
          <ThemeToggle />
          <Button variant="outline" size="sm" onClick={() => void signOut()}>
            <LogOutIcon />
            <span className="max-sm:sr-only">ログアウト</span>
          </Button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <nav
          aria-label="管理画面のページ"
          className={cn(
            "min-h-0 w-full overflow-y-auto p-2 @3xl:w-60 @3xl:shrink-0 @3xl:border-r",
            page && "@max-3xl:hidden",
          )}
        >
          {ADMIN_GROUPS.map((group) => (
            <section
              key={group}
              aria-labelledby={`admin-group-${group}`}
              data-admin-group={group}
              className="mb-2 last:mb-0"
            >
              <h2
                id={`admin-group-${group}`}
                className="px-3 pt-2 pb-1 font-medium text-muted-foreground text-xs"
              >
                {GROUP_LABELS[group]}
              </h2>
              <ul className="flex flex-col gap-0.5">
                {ADMIN_PAGES[group].map((id: AdminPage) => {
                  const item = PAGES[id];
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        aria-current={shown === id ? "page" : undefined}
                        data-admin-page-link={id}
                        onClick={() => open(id)}
                        className={cn(
                          "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 @3xl:py-1.5",
                          page === id && "bg-muted font-medium",
                          // ページを選んでいなくても、広い画面では最初のページが出ている。
                          page === null &&
                            id === DEFAULT_ADMIN_PAGE &&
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
        <main
          // ページを切り替えたら、先頭から表示する。
          key={shown}
          data-admin-page={shown}
          className={cn(
            "min-h-0 min-w-0 flex-1 overflow-y-auto",
            !page && "@max-3xl:hidden",
          )}
        >
          <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 sm:p-6">
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="管理画面のページの一覧へ戻る"
                  onClick={backToList}
                  className="-ml-2 @3xl:hidden"
                >
                  <ArrowLeftIcon />
                </Button>
                <h1 className="font-semibold text-lg">{info.label}</h1>
              </div>
              <p className="text-muted-foreground text-sm">
                {info.description}
              </p>
            </div>
            {shown === "users" && <MemberList onOpenPage={open} />}
            {shown === "invitations" && <InvitationSettings />}
            {shown === "registration" && (
              <RegistrationSettings onOpenPage={open} />
            )}
            {shown === "password" && <PasswordLoginSettings />}
            {shown === "sso" && <SsoSettings />}
            {shown === "admins" && <AdminList self={admin} />}
            {shown === "account" && (
              <AdminSecurity admin={admin} refresh={refresh} />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

/** 読み込みと失敗の表示をまとめた、一覧の取得。 */
function useList<T>(load: (signal?: AbortSignal) => Promise<T[]>) {
  const [items, setItems] = useState<T[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setItems(await load(signal));
        setError(null);
      } catch (cause) {
        if (signal?.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) return;
        setError(loadMessageOf(cause));
      }
    },
    [load],
  );
  useEffect(() => {
    const controller = new AbortController();
    void reload(controller.signal);
    return () => controller.abort();
  }, [reload]);
  return { items, error, reload };
}

function ListState(props: {
  error: string | null;
  loading: boolean;
  empty: boolean;
  emptyText: ReactNode;
  onRetry: () => void;
}) {
  if (props.error) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {props.error}{" "}
        <button
          type="button"
          className="underline underline-offset-4"
          onClick={props.onRetry}
        >
          再試行
        </button>
      </p>
    );
  }
  if (props.loading) {
    return <p className="text-muted-foreground text-sm">読み込み中…</p>;
  }
  if (props.empty) {
    return (
      <p className="rounded-lg border px-3 py-2.5 text-muted-foreground text-sm">
        {props.emptyText}
      </p>
    );
  }
  return null;
}

function MemberList({ onOpenPage }: { onOpenPage: (page: AdminPage) => void }) {
  const dateStyle = useDateStyle();
  const { items, error, reload } = useList<Member>(listMembers);
  /** 無効にする・戻す確認の相手。 */
  const [target, setTarget] = useState<Member | null>(null);
  /** 削除の確認の相手。 */
  const [deleteTarget, setDeleteTarget] = useState<Member | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function toggle(member: Member) {
    const disabling = !member.disabledAt;
    setBusy(member.id);
    try {
      if (disabling) await disableMember(member.id);
      else await enableMember(member.id);
      showNotice(
        disabling
          ? `${member.name} さんを無効にしました。すべての端末からログアウトしました。`
          : `${member.name} さんを有効に戻しました。`,
        "info",
      );
    } catch (cause) {
      showNotice(
        cause instanceof ApiError && cause.status === 404
          ? "この利用者は、すでに削除されています。"
          : cause instanceof NetworkError
            ? "サーバーに接続できませんでした。ネットワークの状態を確認してください。"
            : "変更できませんでした。時間をおいてもう一度お試しください。",
      );
    } finally {
      setBusy(null);
      void reload();
    }
  }

  async function remove(member: Member) {
    setBusy(member.id);
    try {
      await deleteMember(member.id);
      showNotice(`${member.name} さんを削除しました。`, "info");
    } catch (cause) {
      showNotice(
        cause instanceof ApiError && cause.status === 404
          ? "この利用者は、すでに削除されています。"
          : cause instanceof NetworkError
            ? "サーバーに接続できませんでした。ネットワークの状態を確認してください。"
            : "削除できませんでした。時間をおいてもう一度お試しください。",
      );
    } finally {
      setBusy(null);
      void reload();
    }
  }

  return (
    <section className="flex flex-col gap-3">
      <ListState
        error={error}
        loading={items === null}
        empty={items?.length === 0}
        emptyText={
          <>
            まだ利用者はいません。
            <button
              type="button"
              className="text-foreground underline underline-offset-4"
              onClick={() => onOpenPage("invitations")}
            >
              招待リンクを作成
            </button>
            して、使う人に渡してください。
          </>
        }
        onRetry={() => void reload()}
      />
      {items && items.length > 0 && (
        <ul className="flex flex-col divide-y rounded-lg border" data-members>
          {items.map((member) => (
            <li key={member.id} className="flex items-center gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 font-medium text-sm">
                  <span className="truncate">{member.name}</span>
                  {member.disabledAt && (
                    <Badge variant="secondary" className="shrink-0">
                      無効
                    </Badge>
                  )}
                  {member.twoFactorEnabled && (
                    <Badge variant="outline" className="shrink-0">
                      2 段階認証
                    </Badge>
                  )}
                </p>
                <p className="truncate text-muted-foreground text-xs">
                  {member.email} ・{" "}
                  {formatShortDate(member.createdAt, dateStyle)} に登録
                  {member.disabledAt &&
                    ` ・ ${formatShortDate(member.disabledAt, dateStyle)} に無効化`}
                </p>
              </div>
              {member.disabledAt !== undefined && (
                <Button
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                  disabled={busy === member.id}
                  onClick={() => {
                    if (member.disabledAt) void toggle(member);
                    else setTarget(member);
                  }}
                >
                  {member.disabledAt ? "有効に戻す" : "無効にする"}
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                className="shrink-0 text-destructive hover:text-destructive"
                aria-label={`${member.name} さんを削除`}
                title="削除"
                disabled={busy === member.id}
                onClick={() => setDeleteTarget(member)}
              >
                <Trash2Icon />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <AlertDialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open) setTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {target?.name} さんを無効にしますか？
            </AlertDialogTitle>
            <AlertDialogDescription>
              すべての端末からログアウトし、パスワード・パスキー・シングルサインオンのどの方法でもログインできなくなります。端末への通知も止まります。メールなどのデータは消えず、あとで有効に戻せます。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>キャンセル</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const member = target;
                setTarget(null);
                if (member) void toggle(member);
              }}
            >
              無効にする
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {deleteTarget?.name} さんを削除しますか？
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget?.email} の Orbit
              のアカウントと、追加したメールアカウント・カレンダー・連絡先・設定をすべて削除し、すべての端末からログアウトさせます。元に戻せません。メールサーバーなどにあるメールや予定は削除されません。データを残したまま止めるときは「無効にする」を使ってください。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>キャンセル</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const member = deleteTarget;
                setDeleteTarget(null);
                if (member) void remove(member);
              }}
            >
              削除する
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function AdminList({ self }: { self: Admin }) {
  const dateStyle = useDateStyle();
  const { items, error, reload } = useList<AdminMember>(listAdmins);
  return (
    <section className="flex flex-col gap-3">
      <ListState
        error={error}
        loading={items === null}
        empty={items?.length === 0}
        emptyText="管理者はいません。"
        onRetry={() => void reload()}
      />
      {items && items.length > 0 && (
        <ul className="flex flex-col divide-y rounded-lg border" data-admins>
          {items.map((member) => (
            <li key={member.id} className="px-3 py-2">
              <p className="flex items-center gap-2 font-medium text-sm">
                <span className="truncate">{member.name}</span>
                {member.id === self.id && (
                  <Badge variant="outline" className="shrink-0">
                    自分
                  </Badge>
                )}
                {!member.twoFactorEnabled && (
                  <Badge variant="secondary" className="shrink-0">
                    2 段階認証なし
                  </Badge>
                )}
              </p>
              <p className="truncate text-muted-foreground text-xs">
                {member.username} ・{" "}
                {formatShortDate(member.createdAt, dateStyle)} に作成
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AdminSecurity({
  admin,
  refresh,
}: {
  admin: Admin;
  refresh: () => Promise<void>;
}) {
  const client = useMemo<SecurityClient>(
    () => ({
      fetchStatus: fetchAdminSecurity,
      changeName: changeAdminName,
      requestEmailChange: null,
      changePassword: changeAdminPassword,
      startTwoFactor: startAdminTwoFactor,
      confirmTwoFactor: confirmAdminTwoFactor,
      disableTwoFactor: disableAdminTwoFactor,
      regenerateBackupCodes: regenerateAdminBackupCodes,
      listPasskeys: listAdminPasskeys,
      registerPasskey: (name) => registerPasskey(name, adminPasskeyApi),
      renamePasskey: renameAdminPasskey,
      deletePasskey: deleteAdminPasskey,
      refreshUser: refresh,
    }),
    [refresh],
  );
  return (
    <SecurityPanel
      client={client}
      name={admin.name}
      email={null}
      loginName={admin.username}
    />
  );
}
